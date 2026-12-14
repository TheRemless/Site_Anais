-- Gestion : migration 360 (14.12.2026), module Banque : remplacer un relevé garde ce qui a été fait.
-- Demande de Jérémy du 14.12.2026 : importer une partie du mois puis le mois complet ne doit plus faire refaire les validations.
-- Jusqu'ici banque_import_remplacer (migration 206) annulait tous les rapprochements de l'ancien relevé.
-- Maintenant, pour chaque ligne qui se retrouve dans le nouveau relevé :
--   * les parts validées, les propositions en attente et les refus passent sur la nouvelle ligne (mêmes identifiants : un net noté payé
--     par la banque, une dépense au registre et sa pièce ne bougent pas) ;
--   * l'état « ignoré » et la note suivent ; les questions de l'IA dont toutes les lignes se retrouvent aussi.
-- Une ligne se retrouve par son empreinte (date, heure, code, montant, solde, description) ; sinon par la date, l'heure, le code, le
-- montant et la description (une opération ajoutée plus haut décale les soldes) ; sinon par la date, le montant et le solde (le même
-- relevé en Excel puis en PDF n'écrit pas la description pareil). Toujours seulement si la paire est unique des deux côtés.
-- Et les comptes connus (banque_contreparties, migration 203) retiennent désormais QUEL client ou partenaire, pas seulement le genre,
-- avec un rattrapage des validations passées.
-- Ce qui ne se retrouve pas suit la règle d'avant (banque_import_annuler_interne, migration 206, inchangée).
-- À jouer après la 213 et la 255. Rejouer la 206, la 212 ou la 213 ensuite remettrait leurs fonctions : rejouer alors la 360.
-- Rejouable. Retour : retour-360-banque-reprise-rapprochements.sql.
begin;

do $$
begin
  if to_regprocedure('public.banque_import_annuler_interne(uuid, uuid)') is null or to_regprocedure('public.banque_en_annulation()') is null then
    raise exception 'Migration 360 : jouer d''abord les migrations 206, 213 et 216 (module Banque)';
  end if;
end
$$;

-- Les paires (ligne de l'ancien relevé, ligne du nouveau). La fonction « banque » applique la même règle pour annoncer le résultat avant
-- l'import (supabase/functions/banque/releve.js, repriseAttendue) : les deux se changent ensemble.
create or replace function banque_lignes_reprises(p_ancien uuid, p_nouveau uuid) returns table (ancien uuid, nouveau uuid)
language sql stable security definer set search_path = public, pg_temp as $$
  with a as (select id, empreinte, date, heure, code, description, montant, solde, regexp_replace(coalesce(contrepartie ->> 'compte', ''), '[^0-9]', '', 'g') as cpt, count(*) over (partition by empreinte) n from banque_mouvements where import_id = p_ancien),
       b as (select id, empreinte, date, heure, code, description, montant, solde, regexp_replace(coalesce(contrepartie ->> 'compte', ''), '[^0-9]', '', 'g') as cpt, count(*) over (partition by empreinte) n from banque_mouvements where import_id = p_nouveau),
       -- 1. La même ligne, à la lettre.
       un as (select a.id as ancien, b.id as nouveau from a join b on a.empreinte = b.empreinte where a.n = 1 and b.n = 1),
       -- 2. Même date, heure, code, montant et description (une opération ajoutée plus haut dans le mois décale tous les soldes).
       sa as (select *, count(*) over (partition by date, heure, code, montant, upper(description)) k from a where id not in (select u.ancien from un u)),
       sb as (select *, count(*) over (partition by date, heure, code, montant, upper(description)) k from b where id not in (select u.nouveau from un u)),
       deux as (select sa.id as ancien, sb.id as nouveau from sa join sb on sa.date = sb.date and sa.heure = sb.heure and sa.code = sb.code and sa.montant = sb.montant and upper(sa.description) = upper(sb.description)
                 where sa.k = 1 and sb.k = 1 and sa.heure <> ''),
       -- 3. Même date, montant et solde (le relevé en Excel puis en PDF n'écrit pas la description pareil).
       ra as (select *, count(*) over (partition by date, montant, solde) k from a where id not in (select u.ancien from un u union all select d.ancien from deux d)),
       rb as (select *, count(*) over (partition by date, montant, solde) k from b where id not in (select u.nouveau from un u union all select d.nouveau from deux d))
  select u.ancien, u.nouveau from un u
  union all
  select d.ancien, d.nouveau from deux d
  union all
  select ra.id, rb.id from ra join rb on ra.date = rb.date and ra.montant = rb.montant and ra.solde = rb.solde
   where ra.k = 1 and rb.k = 1 and (ra.heure = rb.heure or ra.heure = '' or rb.heure = '')
     -- Pas deux comptes différents, et pas une description qui désigne une autre ligne (soldes décalés : le solde tomberait juste à tort).
     and (ra.cpt = rb.cpt or ra.cpt = '' or rb.cpt = '')
     and not exists (select 1 from b x where x.id <> rb.id and x.date = ra.date and x.code = ra.code and x.montant = ra.montant and upper(x.description) = upper(ra.description))
     and not exists (select 1 from a x where x.id <> ra.id and x.date = rb.date and x.code = rb.code and x.montant = rb.montant and upper(x.description) = upper(rb.description))
$$;
revoke all on function banque_lignes_reprises(uuid, uuid) from public, anon, authenticated;
-- La fonction « banque » l'appelle (à vide) pour savoir si la base garde ce qui est fait, avant de le promettre.
do $$
begin
  -- Certaines bases d'essai n'ont pas ce rôle : la migration passe quand même.
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function banque_lignes_reprises(uuid, uuid) to service_role;
  end if;
end
$$;

-- Appelée par banque_import_remplacer seule (droits vérifiés par elle), tant que le nouveau relevé est encore à l'écart.
create or replace function banque_reprendre(p_ancien uuid, p_nouveau uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  p record;
  v banque_mouvements;
begin
  -- Les mêmes verrous qu'une validation, dans le même ordre : un collègue qui valide au même instant passe avant, ou après.
  perform 1 from banque_rapprochements r join banque_mouvements m on m.id = r.mouvement_id where m.import_id = p_ancien order by r.id for update of r;
  perform 1 from banque_mouvements where import_id = p_ancien order by id for update;
  -- Recopier l'état d'une ligne de salaire n'est pas un geste sur elle : la garde de la 213 le laisse passer.
  perform set_config('gestion.banque_reprise', 'on', true);
  for p in select * from banque_lignes_reprises(p_ancien, p_nouveau) loop
    select * into v from banque_mouvements where id = p.ancien;
    update banque_mouvements set statut = v.statut, note = v.note where id = p.nouveau;
    -- La fiche de salaire qui cite la ligne la suit : sinon une seconde fiche s'émettait pour le même versement.
    update paie_fiches set mouvement_bancaire_id = p.nouveau where mouvement_bancaire_id = p.ancien;
    -- Un rapprochement défait qui avait créé une dépense reste sur l'ancienne ligne : sa dépense est annulée avec elle (R409-05).
    update banque_rapprochements r set mouvement_id = p.nouveau
     where r.mouvement_id = p.ancien
       and not (r.statut = 'refuse' and exists (select 1 from banque_depenses d where d.rapprochement_id = r.id));
    perform banque_mouvement_recalculer(p.nouveau);
  end loop;
  -- Les questions (ouvertes ou répondues) suivent quand toutes leurs lignes sont reprises.
  update banque_questions q set import_id = p_nouveau, mouvements = x.ids
    from (select q2.id, array_agg(l.nouveau order by t.rang) as ids
            from banque_questions q2
           cross join lateral unnest(q2.mouvements) with ordinality t(mouvement, rang)
            left join banque_lignes_reprises(p_ancien, p_nouveau) l on l.ancien = t.mouvement
           where q2.import_id = p_ancien and q2.statut <> 'close'
           group by q2.id
          having count(*) = count(l.nouveau)) x
   where q.id = x.id;
  perform set_config('gestion.banque_reprise', '', true);
end
$$;
revoke all on function banque_reprendre(uuid, uuid) from public, anon, authenticated;

-- Une fiche émise reste figée ; seule la reprise d'un relevé remplacé peut changer la ligne de banque qu'elle cite.
create or replace function paie_figer_fiche() returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if coalesce(current_setting('gestion.banque_reprise', true), '') = 'on' and (to_jsonb(new) - 'mouvement_bancaire_id') = (to_jsonb(old) - 'mouvement_bancaire_id') then return new; end if;
  if old.statut = 'annulee'
     or (to_jsonb(new) - array['statut', 'annulee_le', 'annulee_jour', 'annulee_par', 'motif_annulation']) is distinct from (to_jsonb(old) - array['statut', 'annulee_le', 'annulee_jour', 'annulee_par', 'motif_annulation']) then
    raise exception 'paie_refus:figee' using errcode = '42501', hint = 'Une fiche émise ne se modifie pas : annulez-la, puis émettez-en une nouvelle.';
  end if;
  return new;
end
$$;

create or replace function banque_salaires_garde_mouvement() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null or coalesce(a_permission(old.entite_id, 'salaires.voir'), false) then return new; end if;
  if coalesce(current_setting('gestion.banque_reprise', true), '') = 'on' then return new; end if;
  if banque_en_annulation() and new.note is not distinct from old.note then return new; end if;
  if banque_ligne_interdite(old.id) then perform banque_salaires_refus(); end if;
  return new;
end
$$;

create or replace function banque_import_remplacer(p_ancien uuid, p_nouveau uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  a banque_imports;
  n banque_imports;
  v_salaires uuid[];
begin
  select * into a from banque_imports where id = p_ancien for update;
  if not found then raise exception 'Import introuvable' using errcode = 'P0002'; end if;
  if not coalesce(banque_peut(a.entite_id, 'banque.rapprocher'), false) then raise exception 'Droit « banque.rapprocher » manquant' using errcode = '42501'; end if;
  select * into n from banque_imports where id = p_nouveau for update;
  if not found or n.compte_id <> a.compte_id or n.periode <> a.periode or n.statut <> 'annule' or n.annule_le is not null or a.statut <> 'garde' then
    raise exception 'Remplacement impossible' using errcode = '22023';
  end if;
  perform set_config('gestion.banque_annulation', 'on', true);
  -- Les lignes de salaire de l'ancien relevé, relevées avant que leurs parts ne partent sur les nouvelles lignes.
  select coalesce(array_agg(x.id), '{}') into v_salaires from banque_salaire_directs(a.organisation_id) x(id) join banque_mouvements m on m.id = x.id where m.import_id = a.id;
  perform banque_reprendre(a.id, n.id);
  perform banque_import_annuler_interne(a.id, n.id);
  update banque_imports set statut = 'garde' where id = n.id;
  update banque_imports set statut = 'remplace', remplace_par = n.id where id = a.id;
  -- L'ancienne ligne de salaire reste masquée (migration 213) : une trace refusée, comme celle que laisse l'annulation d'un relevé.
  insert into banque_rapprochements (organisation_id, entite_id, mouvement_id, lot, cible, montant, origine, raison, statut)
  select m.organisation_id, m.entite_id, m.id, gen_random_uuid(), 'salaire', abs(m.montant), 'regle', 'Ligne reprise par le relevé qui remplace (import annulé)', 'refuse'
    from banque_mouvements m
   where m.id = any (v_salaires)
     and not exists (select 1 from banque_rapprochements r where r.mouvement_id = m.id and (r.cible = 'salaire' or r.categorie = 'salaires') and r.raison like '%(import annulé)');
end
$$;

-- Le client, ou le partenaire, que désignent les parts validées d'un mouvement : un seul, sinon personne.
create or replace function banque_client_du_mouvement(p_mouvement uuid) returns uuid language sql stable security definer set search_path = public, pg_temp as $$
  select case when count(distinct d.client_id) = 1 then min(d.client_id::text)::uuid end
    from banque_rapprochements r join paiements p on p.id = r.cible_id join dossiers d on d.id = p.dossier_id
   where r.mouvement_id = p_mouvement and r.statut = 'valide' and r.cible in ('paiement', 'rembourse_client')
$$;
revoke all on function banque_client_du_mouvement(uuid) from public, anon, authenticated;

create or replace function banque_partenaire_du_mouvement(p_mouvement uuid) returns uuid language sql stable security definer set search_path = public, pg_temp as $$
  select case when count(distinct s.partenaire_id) = 1 then min(s.partenaire_id::text)::uuid end
    from banque_rapprochements r join reservations_nets n on n.id = r.cible_id join reservations s on s.id = n.reservation_id
   where r.mouvement_id = p_mouvement and r.statut = 'valide' and r.cible in ('net', 'commission', 'rembourse_recu')
$$;
revoke all on function banque_partenaire_du_mouvement(uuid) from public, anon, authenticated;

create or replace function banque_apprendre(m banque_mouvements, apprendre jsonb) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_banque text := coalesce(m.contrepartie ->> 'banque', '');
  v_compte text := regexp_replace(coalesce(m.contrepartie ->> 'compte', ''), '[^0-9]', '', 'g');
  v_nom text := left(btrim(coalesce(nullif(apprendre ->> 'nom', ''), m.contrepartie ->> 'nom', '')), 120);
  v_genre text := apprendre ->> 'genre';
  v_client uuid := nullif(apprendre ->> 'client_id', '')::uuid;
  v_partenaire uuid := nullif(apprendre ->> 'partenaire_id', '')::uuid;
  v_categorie text := left(coalesce(apprendre ->> 'categorie', ''), 40);
  v_plusieurs boolean := false;
begin
  -- Migration 360 : qui, exactement. L'écran envoie souvent le genre seul (« client », « partenaire ») : la personne se lit sur les fiches
  -- des parts validées de ce mouvement, quand elles désignent toutes la même. Sinon rien n'est deviné.
  if v_genre = 'client' and v_client is null then
    v_client := banque_client_du_mouvement(m.id);
    -- Deux clients différents sur le même versement : le compte n'est à aucun des deux, ce qui était retenu s'efface.
    v_plusieurs := (select count(distinct d.client_id) from banque_rapprochements r join paiements p on p.id = r.cible_id join dossiers d on d.id = p.dossier_id
                     where r.mouvement_id = m.id and r.statut = 'valide' and r.cible in ('paiement', 'rembourse_client')) > 1;
  end if;
  if v_genre = 'partenaire' and v_partenaire is null then
    v_partenaire := banque_partenaire_du_mouvement(m.id);
    v_plusieurs := (select count(distinct x.partenaire_id) from banque_rapprochements r join reservations_nets n on n.id = r.cible_id join reservations x on x.id = n.reservation_id
                     where r.mouvement_id = m.id and r.statut = 'valide' and r.cible in ('net', 'commission', 'rembourse_recu')) > 1;
  end if;
  -- Un client, un partenaire ou une catégorie d'une autre organisation (ou inconnus) ne s'apprennent pas (relecture R407-05).
  if v_client is not null and not exists (select 1 from clients c where c.id = v_client and organisation_de(c.entite_id) = m.organisation_id) then v_client := null; end if;
  if v_partenaire is not null and not exists (select 1 from partenaires p where p.id = v_partenaire and organisation_de(p.entite_id) = m.organisation_id) then v_partenaire := null; end if;
  if v_categorie <> '' and not exists (select 1 from banque_categories c where c.organisation_id = m.organisation_id and c.cle = v_categorie) then v_categorie := ''; end if;
  if v_genre is null or v_genre not in ('client', 'partenaire', 'associe', 'personne', 'fournisseur', 'fiduciaire', 'interne', 'autre') then return; end if;
  if v_compte = '' and coalesce(m.contrepartie ->> 'nom', '') = '' then return; end if;
  if v_banque !~ '^\d{0,3}$' then v_banque := ''; end if;
  if v_compte <> '' then
    insert into banque_contreparties (organisation_id, banque, compte, nom, genre, client_id, partenaire_id, categorie, libelle, maj_par)
    values (m.organisation_id, v_banque, left(v_compte, 20), v_nom, v_genre, v_client, v_partenaire,
            v_categorie, left(coalesce(apprendre ->> 'libelle', ''), 120), auth.uid())
    on conflict (organisation_id, banque, compte) where compte <> '' do update set
      genre = excluded.genre,
      client_id = case when v_plusieurs then null else coalesce(excluded.client_id, case when banque_contreparties.genre = excluded.genre then banque_contreparties.client_id end) end,
      partenaire_id = case when v_plusieurs then null else coalesce(excluded.partenaire_id, case when banque_contreparties.genre = excluded.genre then banque_contreparties.partenaire_id end) end, categorie = excluded.categorie,
      libelle = case when excluded.libelle <> '' then excluded.libelle else banque_contreparties.libelle end,
      nom = case when excluded.nom <> '' then excluded.nom else banque_contreparties.nom end,
      vu_fois = banque_contreparties.vu_fois + 1, dernier_le = now(), maj_par = auth.uid();
  else
    insert into banque_contreparties (organisation_id, nom_cle, nom, genre, client_id, partenaire_id, categorie, libelle, maj_par)
    values (m.organisation_id, upper(left(btrim(m.contrepartie ->> 'nom'), 120)), v_nom, v_genre, v_client, v_partenaire,
            v_categorie, left(coalesce(apprendre ->> 'libelle', ''), 120), auth.uid())
    on conflict (organisation_id, nom_cle) where compte = '' do update set
      genre = excluded.genre,
      client_id = case when v_plusieurs then null else coalesce(excluded.client_id, case when banque_contreparties.genre = excluded.genre then banque_contreparties.client_id end) end,
      partenaire_id = case when v_plusieurs then null else coalesce(excluded.partenaire_id, case when banque_contreparties.genre = excluded.genre then banque_contreparties.partenaire_id end) end, categorie = excluded.categorie,
      libelle = case when excluded.libelle <> '' then excluded.libelle else banque_contreparties.libelle end,
      vu_fois = banque_contreparties.vu_fois + 1, dernier_le = now(), maj_par = auth.uid();
  end if;
end
$$;
revoke all on function banque_apprendre(banque_mouvements, jsonb) from public, anon, authenticated;

-- Rattrapage : les comptes déjà retenus sans la personne la retrouvent dans les validations passées (la plus récente qui en désigne une).
-- Seules les lignes sans personne changent ; rien n'est effacé.
with vus as (
  select distinct on (k.id) k.id,
         case when k.genre = 'client' then banque_client_du_mouvement(m.id) end as client_id,
         case when k.genre = 'partenaire' then banque_partenaire_du_mouvement(m.id) end as partenaire_id
    from banque_contreparties k
    join banque_mouvements m on m.organisation_id = k.organisation_id
     and ((k.compte <> '' and regexp_replace(coalesce(m.contrepartie ->> 'compte', ''), '[^0-9]', '', 'g') = k.compte and coalesce(m.contrepartie ->> 'banque', '') = k.banque)
       or (k.compte = '' and coalesce(m.contrepartie ->> 'compte', '') = '' and upper(btrim(coalesce(m.contrepartie ->> 'nom', ''))) = k.nom_cle))
   where (k.genre = 'client' and k.client_id is null and banque_client_du_mouvement(m.id) is not null)
      or (k.genre = 'partenaire' and k.partenaire_id is null and banque_partenaire_du_mouvement(m.id) is not null)
   order by k.id, m.date desc, m.id
)
update banque_contreparties k set client_id = coalesce(vus.client_id, k.client_id), partenaire_id = coalesce(vus.partenaire_id, k.partenaire_id)
  from vus where k.id = vus.id;

-- Un relevé remplacé ou annulé ne reçoit plus de geste : un écran en retard répondait « fait » sans rien changer sur la ligne gardée.
create or replace function banque_ignorer(p_mouvement uuid, p_note text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  m banque_mouvements;
begin
  select * into m from banque_mouvements where id = p_mouvement for update;
  if not found then raise exception 'Mouvement introuvable' using errcode = 'P0002'; end if;
  if not coalesce(banque_peut(m.entite_id, 'banque.rapprocher'), false) then raise exception 'Droit « banque.rapprocher » manquant' using errcode = '42501'; end if;
  if (select statut from banque_imports where id = m.import_id) <> 'garde' then raise exception 'Relevé annulé ou remplacé' using errcode = '22023'; end if;
  if exists (select 1 from banque_rapprochements where mouvement_id = m.id and statut = 'valide') then raise exception 'Mouvement déjà rapproché' using errcode = '22023'; end if;
  update banque_mouvements set statut = 'ignore', note = left(btrim(coalesce(p_note, '')), 500) where id = m.id;
  update banque_rapprochements set statut = 'refuse', decide_le = now(), decide_par = auth.uid() where mouvement_id = m.id and statut = 'propose';
end
$$;

create or replace function banque_rouvrir(p_mouvement uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  m banque_mouvements;
begin
  select * into m from banque_mouvements where id = p_mouvement for update;
  if not found then raise exception 'Mouvement introuvable' using errcode = 'P0002'; end if;
  if not coalesce(banque_peut(m.entite_id, 'banque.rapprocher'), false) then raise exception 'Droit « banque.rapprocher » manquant' using errcode = '42501'; end if;
  if (select statut from banque_imports where id = m.import_id) <> 'garde' then raise exception 'Relevé annulé ou remplacé' using errcode = '22023'; end if;
  update banque_rapprochements set statut = 'refuse', decide_le = now(), decide_par = auth.uid(), raison = left(raison || ' (rouvert)', 500)
   where mouvement_id = m.id and statut = 'valide';
  update banque_mouvements set statut = 'a_expliquer', note = '' where id = m.id;
  perform banque_mouvement_recalculer(m.id);
end
$$;

-- Annuler un relevé (206), avec la condition de la 360 sur la dépense reproposée.
create or replace function banque_import_annuler_interne(p_import uuid, p_nouveau uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  i banque_imports;
  x record;
  cible banque_mouvements;
begin
  select * into i from banque_imports where id = p_import for update;
  if not found or i.statut <> 'garde' then return; end if;
  -- Réglage de transaction lu par les gardes d'écriture des dépenses (migration 213, masquage des salaires) : une annulation de relevé
  -- touche des dépenses que la personne ne voit pas forcément, elle passe quand même (relecture R409-01).
  perform set_config('gestion.banque_annulation', 'on', true);
  update banque_imports set statut = 'annule', annule_le = now(), annule_par = auth.uid() where id = i.id;
  for x in
    select dep.id, dep.entite_id, dep.categorie, dep.libelle, r.montant, m.empreinte,
           p_nouveau is not null and (dep.piece is not null or btrim(dep.note) <> '') as garder
      from banque_depenses dep
      join banque_rapprochements r on r.id = dep.rapprochement_id
      join banque_mouvements m on m.id = r.mouvement_id
     where m.import_id = i.id and dep.annule_le is null
       and not exists (select 1 from banque_rapprochements y join banque_mouvements my on my.id = y.mouvement_id
                        where y.cible = 'depense' and y.cible_id = dep.id and y.statut = 'valide' and my.import_id <> i.id)
     for update of dep
  loop
    if not x.garder then
      update banque_depenses set annule_le = now() where id = x.id;
      continue;
    end if;
    select * into cible from banque_mouvements where import_id = p_nouveau and empreinte = x.empreinte and montant < 0 order by rang limit 1;
    -- Migration 360 : la ligne retrouvée garde son état ; ignorée ou déjà expliquée, elle ne reçoit plus de proposition.
    if found and cible.statut not in ('ignore', 'rapproche') and least(x.montant, abs(cible.montant)) <= abs(cible.montant)
         - (select coalesce(sum(z.montant), 0) from banque_rapprochements z where z.mouvement_id = cible.id and z.statut = 'valide') then
      insert into banque_rapprochements (organisation_id, entite_id, mouvement_id, lot, cible, cible_id, cible_entite_id, montant, categorie, libelle, origine, confiance, raison, statut)
      values (cible.organisation_id, cible.entite_id, cible.id, gen_random_uuid(), 'depense', x.id, x.entite_id, least(x.montant, abs(cible.montant)), x.categorie,
              left(x.libelle, 200), 'regle', 90, 'Dépense du relevé remplacé, avec sa pièce ou sa note.', 'propose');
      update banque_mouvements set statut = 'propose' where id = cible.id and statut = 'a_expliquer';
    end if;
  end loop;
  update banque_rapprochements r set statut = 'refuse', decide_le = now(), decide_par = auth.uid(), raison = left(r.raison || ' (import annulé)', 500)
    from banque_mouvements m where m.id = r.mouvement_id and m.import_id = i.id and r.statut in ('propose', 'valide');
  update banque_questions set statut = 'close' where import_id = i.id and statut = 'ouverte';
end
$$;
revoke all on function banque_import_annuler_interne(uuid, uuid) from public, anon, authenticated;

commit;
