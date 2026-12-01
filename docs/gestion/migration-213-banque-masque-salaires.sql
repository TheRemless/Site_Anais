-- Gestion : migration 213 (01.12.2026), module Banque : les lignes de salaire sans le droit « salaires.voir ».
-- Décision de Jérémy (01.12.2026) : sans « salaires.voir » dans l'entreprise du compte, une ligne de salaire montre son montant (l'équation
-- du mois reste juste), jamais la contrepartie (nom, compte), la description du mouvement, le libellé ni la raison du rapprochement.
-- À exécuter après les migrations 200 à 206 et 211, avant l'outil et la fonction « banque » du même commit. Idempotente.
-- La migration 205 rejouée n'écrase pas la fonction banque_rapprochements_import() de celle-ci.
-- Retour : retour-213-banque-masque-salaires.sql, AVANT les retours 212, 211 et 206 à 200.
--
-- Un mouvement est « de salaire » quand :
--   * il porte une part « salaire », ou « dépense » de catégorie « salaires », proposée ou validée ;
--   * il en a porté une et n'est pas entièrement expliqué autrement (refus, ligne ignorée ou rouverte ; un relevé annulé ou remplacé
--     garde ce qui était : la ligne expliquée autrement reste lisible, la ligne de salaire reste masquée) ;
--   * une fiche de salaire le cite ;
--   * c'est une sortie vers le compte écrit sur la fiche d'un salarié (dès le premier virement) ;
--   * c'est une sortie vers le compte ou le nom d'une personne payée en salaire (contrepartie apprise, ou autre mouvement de salaire),
--     ou la même ligne qu'un mouvement de salaire (relevé importé de nouveau).
-- En base : les lectures directes (API) ne rendent plus ces lignes (politiques restrictives, qui restent même si 202 à 205 sont rejouées) ;
-- l'écran les lit par des fonctions qui rendent le montant sans le détail ; et aucun geste ne s'y fait sans « salaires.voir »
-- (déclencheurs), sinon refuser une proposition ou rouvrir la ligne rendrait le nom. Seule l'annulation d'un relevé entier reste permise :
-- ses lignes de salaire restent masquées.
begin;

do $$
begin
  if to_regclass('public.banque_rapprochements') is null or to_regclass('public.paie_fiches') is null then
    raise exception 'migration 213 : jouer d''abord les migrations 200 à 206 et 211';
  end if;
end $$;

-- ---- Qu'est-ce qu'un salaire ----------------------------------------------------------------------------------------------------
-- Les mouvements « directs » d'une organisation : ceux qui portent un salaire, ou qu'une fiche de salaire cite (outil interne).
create or replace function banque_salaire_directs(p_org uuid) returns setof uuid
language sql stable security definer set search_path = public, pg_temp as $$
  with parts as materialized (
    select r.mouvement_id, r.statut,
           -- Suffixe posé par banque_import_annuler() (migration 206) sur les parts proposées ou validées d'un relevé annulé.
           r.raison like '%(import annulé)' as annulee,
           coalesce(r.cible = 'salaire' or r.categorie = 'salaires' or (r.cible = 'depense' and d.categorie = 'salaires'), false) as salaire
      from banque_rapprochements r
      left join banque_depenses d on r.cible = 'depense' and d.id = r.cible_id
     where r.organisation_id = p_org
  ),
  resume as materialized (
    select mouvement_id,
           bool_or(salaire) as salaire,
           bool_or(salaire and statut in ('propose', 'valide')) as en_cours,
           bool_or(salaire and annulee) as salaire_annule,
           bool_or(statut = 'valide' or annulee) as explique
      from parts group by mouvement_id
  )
  select m.id
    from resume r join banque_mouvements m on m.id = r.mouvement_id
   where m.organisation_id = p_org and r.salaire
     and (r.en_cours or r.salaire_annule or not (m.statut = 'rapproche' and r.explique))
  union
  -- Une fiche annulée marque encore la ligne, jusqu'à ce qu'elle soit entièrement expliquée autrement (une fiche rattachée par erreur ne
  -- la masque donc pas pour toujours, et l'annulation seule ne rend pas le nom).
  select f.mouvement_bancaire_id from paie_fiches f
   where f.organisation_id = p_org and f.mouvement_bancaire_id is not null
     and (f.statut = 'emise' or not exists (
           select 1 from banque_mouvements m join resume r on r.mouvement_id = m.id
            where m.id = f.mouvement_bancaire_id and m.statut = 'rapproche' and r.explique))
$$;
revoke all on function banque_salaire_directs(uuid) from public, anon, authenticated;

-- La contrepartie lue dans un mouvement, normalisée (outil interne).
create or replace function banque_tiers(p jsonb, out banque text, out compte text, out nom text)
language sql immutable set search_path = public, pg_temp as $$
  select coalesce(p ->> 'banque', ''), regexp_replace(coalesce(p ->> 'compte', ''), '[^0-9]', '', 'g'), upper(btrim(coalesce(p ->> 'nom', '')))
$$;
revoke all on function banque_tiers(jsonb) from public, anon, authenticated;

-- Tous les mouvements de salaire d'une organisation : les directs, puis les sorties vers les mêmes personnes et les mêmes lignes
-- (outil interne). Tables intermédiaires « materialized » et jointures par égalité : le calcul reste court sur des milliers de mouvements.
create or replace function banque_salaire_mouvements(p_org uuid) returns setof uuid
language sql stable security definer set search_path = public, pg_temp as $$
  with directs as materialized (select x as id from banque_salaire_directs(p_org) x),
  sorties as materialized (
    select m.id, m.compte_id, m.empreinte, t.banque, t.compte, t.nom
      from banque_mouvements m cross join lateral banque_tiers(m.contrepartie) t
     where m.organisation_id = p_org and m.montant < 0
  ),
  sources as materialized (select s.* from sorties s join directs d on d.id = s.id),
  personnes as materialized (
    select banque, compte, nom from sources
    union
    select k.banque, k.compte, upper(btrim(coalesce(nullif(k.nom_cle, ''), k.nom))) from banque_contreparties k
     where k.organisation_id = p_org and k.categorie = 'salaires'
  )
  select m.id from banque_mouvements m join directs d on d.id = m.id where m.organisation_id = p_org
  union
  select s.id from sorties s join personnes p on p.compte = s.compte
   where s.compte <> '' and (p.banque = '' or s.banque = '' or p.banque = s.banque)
  union
  select s.id from sorties s join personnes p on p.nom = s.nom where s.nom <> ''
  union
  -- Le compte de la fiche d'un salarié (module Salaires), chiffres seuls : avant tout classement.
  select s.id from sorties s
   where s.compte <> '' and s.compte in (
     select regexp_replace(e.compte, '[^0-9]', '', 'g') from paie_employes e join entites x on x.id = e.entite_id where x.organisation_id = p_org)
  union
  select s.id from sorties s join sources x on x.compte_id = s.compte_id and x.empreinte = s.empreinte
$$;
revoke all on function banque_salaire_mouvements(uuid) from public, anon, authenticated;

-- La personne connectée voit-elle les salaires de toutes les entreprises de son organisation, ou de toutes celles qui ont un compte
-- bancaire ? (outils internes : dans ce cas aucun calcul)
create or replace function banque_voit_tous_salaires() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select not exists (select 1 from entites e where e.organisation_id = mon_organisation() and not coalesce(a_permission(e.id, 'salaires.voir'), false))
$$;
revoke all on function banque_voit_tous_salaires() from public, anon, authenticated;

create or replace function banque_voit_salaires_comptes() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select not exists (select 1 from banque_comptes c where c.organisation_id = mon_organisation() and not coalesce(a_permission(c.entite_id, 'salaires.voir'), false))
$$;
revoke all on function banque_voit_salaires_comptes() from public, anon, authenticated;

-- ---- Ce qui est masqué à la personne connectée ----------------------------------------------------------------------------------
-- Les calculs (outils internes, aussi pour les gardes des gestes).
create or replace function banque_mouvements_caches() returns setof uuid
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if mon_organisation() is null or banque_voit_salaires_comptes() then return; end if;
  return query
    select m.id from banque_mouvements m
     where m.id in (select banque_salaire_mouvements(mon_organisation()))
       and not coalesce(a_permission(m.entite_id, 'salaires.voir'), false);
end
$$;

create or replace function banque_depenses_cachees() returns setof uuid
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if mon_organisation() is null or banque_voit_tous_salaires() then return; end if;
  return query
    select d.id from banque_depenses d
     where d.organisation_id = mon_organisation()
       and not coalesce(a_permission(d.entite_id, 'salaires.voir'), false)
       and (d.categorie = 'salaires'
            or d.id in (select r.cible_id from banque_rapprochements r
                         where r.organisation_id = mon_organisation() and r.cible = 'depense' and r.cible_id is not null
                           and r.mouvement_id in (select banque_salaire_mouvements(mon_organisation()))));
end
$$;

-- Les contreparties valent pour toute l'organisation. Celle d'un salaire se lit avec « salaires.voir » dans chaque entreprise des
-- mouvements de salaire qui la désignent (au compte, au nom sans compte) : jamais au nom écrit dans la fiche, que la personne peut choisir
-- en classant une ligne. Marquée « salaires » sans aucun mouvement : « salaires.voir » dans chaque entreprise qui a un compte bancaire.
create or replace function banque_contreparties_cachees() returns setof uuid
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if mon_organisation() is null or banque_voit_salaires_comptes() then return; end if;
  return query
    with s as materialized (
      select regexp_replace(coalesce(m.contrepartie ->> 'compte', ''), '[^0-9]', '', 'g') as compte,
             upper(btrim(coalesce(m.contrepartie ->> 'nom', ''))) as nom,
             coalesce(a_permission(m.entite_id, 'salaires.voir'), false) as vu
        from banque_mouvements m
       where m.montant < 0 and m.id in (select banque_salaire_mouvements(mon_organisation()))
    ),
    liens as materialized (
      select k.id, s.vu from banque_contreparties k join s on s.compte = k.compte
       where k.organisation_id = mon_organisation() and k.compte <> ''
      union all
      select k.id, s.vu from banque_contreparties k join s on s.nom = upper(btrim(k.nom_cle))
       where k.organisation_id = mon_organisation() and k.compte = '' and s.nom <> ''
    )
    select k.id from banque_contreparties k
     where k.organisation_id = mon_organisation()
       and (k.id in (select l.id from liens l where not l.vu)
            or (k.categorie = 'salaires' and k.id not in (select l.id from liens l)));
end
$$;

revoke all on function banque_mouvements_caches(), banque_depenses_cachees(), banque_contreparties_cachees() from public, anon, authenticated;

-- Les listes lues par les politiques et les écrans (des identifiants seulement) : rien pour qui n'a ni « banque.voir » ni
-- « banque.rapprocher » dans aucune entreprise. « rapprocher » compte : il ouvre les questions de l'IA, qui doivent rester fermées sur
-- les salaires, et la fonction « banque » lit cette liste.
create or replace function banque_a_la_banque() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from entites e where e.organisation_id = mon_organisation()
    and (coalesce(banque_peut(e.id, 'banque.voir'), false) or coalesce(banque_peut(e.id, 'banque.rapprocher'), false)))
$$;
revoke all on function banque_a_la_banque() from public, anon, authenticated;

create or replace function banque_mouvements_masques() returns setof uuid
language sql stable security definer set search_path = public, pg_temp as $$
  select x from banque_mouvements_caches() x where banque_a_la_banque()
$$;
create or replace function banque_depenses_masquees() returns setof uuid
language sql stable security definer set search_path = public, pg_temp as $$
  select x from banque_depenses_cachees() x where banque_a_la_banque()
$$;
create or replace function banque_contreparties_masquees() returns setof uuid
language sql stable security definer set search_path = public, pg_temp as $$
  select x from banque_contreparties_cachees() x where banque_a_la_banque()
$$;

-- La pièce jointe « <entreprise>/<dépense>/<nom> » d'une dépense masquée. « case » : rien n'est calculé, fichier par fichier, pour qui
-- voit les salaires de la dépense.
create or replace function banque_piece_masquee(p_chemin text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select case
    when exists (select 1 from banque_depenses d where d.id::text = split_part(p_chemin, '/', 2) and coalesce(a_permission(d.entite_id, 'salaires.voir'), false)) then false
    else exists (select 1 from banque_depenses_cachees() x where x::text = split_part(p_chemin, '/', 2))
  end
$$;

-- Les mouvements masqués en un seul tableau, pour la fonction « banque » (une liste de lignes serait coupée à mille par l'API).
create or replace function banque_masques_liste() returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(x), '[]'::jsonb) from banque_mouvements_masques() x
$$;

-- ---- Lectures directes : les lignes masquées ne sortent pas ---------------------------------------------------------------------
drop policy if exists "banque : salaires, mouvements" on banque_mouvements;
create policy "banque : salaires, mouvements" on banque_mouvements as restrictive for select to authenticated
  using (id not in (select banque_mouvements_masques()));
drop policy if exists "banque : salaires, rapprochements" on banque_rapprochements;
create policy "banque : salaires, rapprochements" on banque_rapprochements as restrictive for select to authenticated
  using (mouvement_id not in (select banque_mouvements_masques())
         and ((cible <> 'salaire' and categorie <> 'salaires') or a_permission(entite_id, 'salaires.voir'))
         and (cible <> 'depense' or cible_id is null or cible_id not in (select banque_depenses_masquees())));
drop policy if exists "banque : salaires, dépenses" on banque_depenses;
create policy "banque : salaires, dépenses" on banque_depenses as restrictive for select to authenticated
  using (id not in (select banque_depenses_masquees()));
drop policy if exists "banque : salaires, contreparties" on banque_contreparties;
create policy "banque : salaires, contreparties" on banque_contreparties as restrictive for select to authenticated
  using (id not in (select banque_contreparties_masquees()));
-- Une question de l'IA qui porte sur une ligne masquée (elle peut citer la personne) ne se lit pas.
drop policy if exists "banque : salaires, questions" on banque_questions;
create policy "banque : salaires, questions" on banque_questions as restrictive for select to authenticated
  using (not exists (select 1 from banque_mouvements_masques() x where x = any (mouvements)));
-- « case » : la fonction n'est appelée que pour les fichiers de la banque.
drop policy if exists "banque : salaires, pièces" on storage.objects;
create policy "banque : salaires, pièces" on storage.objects as restrictive for all to authenticated
  using (case when bucket_id = 'banque-pieces' then not banque_piece_masquee(name) else true end)
  with check (case when bucket_id = 'banque-pieces' then not banque_piece_masquee(name) else true end);

-- ---- Lectures de l'écran : le montant, sans le détail ---------------------------------------------------------------------------
create or replace function banque_mouvements_import(p_import uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  with masques as (select x as id from banque_mouvements_masques() x)
  select coalesce(jsonb_agg(
           case when x.id is null then to_jsonb(m) || jsonb_build_object('masque', false)
           else to_jsonb(m) || jsonb_build_object('masque', true, 'description', '', 'cheque', '', 'contrepartie', '{}'::jsonb, 'empreinte', '', 'note', '') end
           order by m.rang), '[]'::jsonb)
    from banque_imports i
    join banque_mouvements m on m.import_id = i.id
    left join masques x on x.id = m.id
   where i.id = p_import and coalesce(banque_peut(i.entite_id, 'banque.voir'), false)
$$;

create or replace function banque_depenses_mois(p_entite uuid, p_debut date, p_fin date) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  with masquees as (select x as id from banque_depenses_masquees() x)
  select coalesce(jsonb_agg(
           case when x.id is null then to_jsonb(d) || jsonb_build_object('masque', false)
           else to_jsonb(d) || jsonb_build_object('masque', true, 'libelle', '', 'fournisseur', '', 'note', '', 'piece', null) end
           order by d.date, d.cree_le), '[]'::jsonb)
    from banque_depenses d
    left join masquees x on x.id = d.id
   where d.entite_id = p_entite and d.date between p_debut and p_fin and coalesce(banque_peut(p_entite, 'banque.voir'), false)
$$;

-- La fonction de la migration 205, avec le masquage des salaires : libellé, raison et « apprendre » vides, aucune fiche visée.
create or replace function banque_rapprochements_import(p_import uuid)
returns table (id uuid, mouvement_id uuid, lot uuid, cible text, cible_id uuid, cible_entite_id uuid, montant numeric, categorie text,
               libelle text, apprendre jsonb, origine text, confiance smallint, raison text, statut text, propose_le timestamptz, decide_le timestamptz,
               libelle_masque boolean)
language sql stable security definer set search_path = public, pg_temp as $$
  with masques as (select x as id from banque_mouvements_masques() x),
       depenses as (select x as id from banque_depenses_masquees() x)
  select r.id, r.mouvement_id, r.lot, r.cible, case when s.cache then null else r.cible_id end,
         case when s.cache then null else r.cible_entite_id end, r.montant, r.categorie,
         case when v.voit then r.libelle else '' end, case when s.cache then '{}'::jsonb else r.apprendre end, r.origine, r.confiance,
         -- La raison est écrite par l'IA et peut nommer quelqu'un : pour les sortes sans fiche, elle demande « finances.voir » dans
         -- l'entreprise du compte.
         case when v.voit and (r.cible in ('paiement', 'net', 'commission') or a_permission(i.entite_id, 'finances.voir')) then r.raison else '' end, r.statut, r.propose_le, r.decide_le, not v.voit
    from banque_imports i
    join banque_mouvements m on m.import_id = i.id
    join banque_rapprochements r on r.mouvement_id = m.id
    cross join lateral (select
      m.id in (select masques.id from masques)
      or ((r.cible = 'salaire' or r.categorie = 'salaires') and not coalesce(a_permission(r.entite_id, 'salaires.voir'), false))
      or (r.cible = 'depense' and r.cible_id is not null and r.cible_id in (select depenses.id from depenses)) as cache) s
    cross join lateral (select not s.cache and case
      when r.cible = 'paiement' then coalesce(r.cible_entite_id is not null and organisation_de(r.cible_entite_id) = i.organisation_id and a_permission(r.cible_entite_id, 'finances.voir'), false)
      when r.cible in ('net', 'commission') then coalesce(r.cible_entite_id is not null and organisation_de(r.cible_entite_id) = i.organisation_id and a_permission(r.cible_entite_id, 'partenaires.nets'), false)
      else true end as voit) v
   where i.id = p_import and r.statut in ('propose', 'valide') and coalesce(banque_peut(i.entite_id, 'banque.voir'), false)
$$;

-- ---- Gestes : aucun sur une ligne masquée ---------------------------------------------------------------------------------------
-- La clé de service (fonction « banque ») n'a pas de personne connectée : elle passe.
create or replace function banque_salaires_refus() returns void language plpgsql set search_path = public, pg_temp as $$
begin
  raise exception 'Droit « salaires.voir » manquant' using errcode = '42501';
end
$$;
revoke all on function banque_salaires_refus() from public, anon, authenticated;

-- Un seul calcul par geste (par transaction) : sans cela, chaque ligne touchée recalculait tous les salaires de l'organisation. Gardé
-- dans un réglage local à la transaction, marqué de son numéro et de la personne. Calculé à la première ligne touchée, avant que le geste
-- ne change un statut ; qui n'a pas le droit ne peut de toute façon rien démasquer. p_quoi : « mouvements » (tous les mouvements de
-- salaire) ou « contreparties » (celles qui lui sont cachées).
create or replace function banque_calcul_du_geste(p_quoi text) returns uuid[]
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  marque text := txid_current()::text || ':' || coalesce(auth.uid()::text, '') || ':';
  garde text := current_setting('gestion.banque_' || p_quoi, true);
  liste uuid[];
begin
  if left(garde, length(marque)) = marque then return substr(garde, length(marque) + 1)::uuid[]; end if;
  if p_quoi = 'mouvements' then liste := array(select banque_salaire_mouvements(mon_organisation()));
  else liste := array(select banque_contreparties_cachees()); end if;
  perform set_config('gestion.banque_' || p_quoi, marque || liste::text, true);
  return liste;
end
$$;

-- Un mouvement, une dépense : interdits à la personne connectée ? Le droit sur l'entreprise de la ligne évite tout calcul.
create or replace function banque_ligne_interdite(p_mouvement uuid) returns boolean
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  e uuid;
begin
  select entite_id into e from banque_mouvements where id = p_mouvement;
  if e is null or coalesce(a_permission(e, 'salaires.voir'), false) then return false; end if;
  return p_mouvement = any (banque_calcul_du_geste('mouvements'));
end
$$;
create or replace function banque_depense_interdite(p_depense uuid) returns boolean
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  d banque_depenses;
begin
  select * into d from banque_depenses where id = p_depense;
  if not found or coalesce(a_permission(d.entite_id, 'salaires.voir'), false) then return false; end if;
  return d.categorie = 'salaires'
    or exists (select 1 from banque_rapprochements r
                where r.cible = 'depense' and r.cible_id = d.id and r.mouvement_id = any (banque_calcul_du_geste('mouvements')));
end
$$;
revoke all on function banque_calcul_du_geste(text), banque_ligne_interdite(uuid), banque_depense_interdite(uuid) from public, anon, authenticated;

-- L'annulation d'un relevé (PR 409) annule ses dépenses créées par rapprochement et recalcule les mouvements d'autres relevés qui les
-- citaient : permis sans « salaires.voir ». La fonction d'annulation, après avoir vérifié le droit, pose le réglage
-- « gestion.banque_annulation » pour sa transaction (l'API n'expose aucun moyen de l'écrire). Seules ses écritures passent : annuler une
-- dépense, retirer une part, remettre à jour un statut. Les lignes de salaire restent masquées.
create or replace function banque_en_annulation() returns boolean
language sql stable set search_path = public, pg_temp as $$
  select coalesce(current_setting('gestion.banque_annulation', true), '') = 'on'
$$;
revoke all on function banque_en_annulation() from public, anon, authenticated;

create or replace function banque_salaires_garde_mouvement() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null or coalesce(a_permission(old.entite_id, 'salaires.voir'), false) then return new; end if;
  if banque_en_annulation() and new.note is not distinct from old.note then return new; end if;
  if banque_ligne_interdite(old.id) then perform banque_salaires_refus(); end if;
  return new;
end
$$;

create or replace function banque_salaires_garde_rapprochement() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then return new; end if;
  if tg_op = 'UPDATE' and banque_en_annulation() then
    if new.statut = 'refuse' and (new.cible, new.cible_id, new.categorie, new.montant) is not distinct from (old.cible, old.cible_id, old.categorie, old.montant) then return new; end if;
  end if;
  -- Annuler un relevé entier : permis, ses lignes de salaire restent masquées.
  if exists (select 1 from banque_mouvements m join banque_imports i on i.id = m.import_id where m.id = new.mouvement_id and i.statut <> 'garde') then return new; end if;
  if (new.cible = 'salaire' or new.categorie = 'salaires') and not coalesce(a_permission(new.entite_id, 'salaires.voir'), false) then perform banque_salaires_refus(); end if;
  if banque_ligne_interdite(new.mouvement_id) then perform banque_salaires_refus(); end if;
  if new.cible = 'depense' and new.cible_id is not null and banque_depense_interdite(new.cible_id) then perform banque_salaires_refus(); end if;
  return new;
end
$$;

create or replace function banque_salaires_garde_depense() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then return new; end if;
  if tg_op = 'UPDATE' and banque_en_annulation() then
    if new.annule_le is not null and to_jsonb(new) - array['annule_le', 'maj_le'] = to_jsonb(old) - array['annule_le', 'maj_le'] then return new; end if;
  end if;
  if new.categorie = 'salaires' and not coalesce(a_permission(new.entite_id, 'salaires.voir'), false) then perform banque_salaires_refus(); end if;
  if tg_op = 'UPDATE' then
    if banque_depense_interdite(old.id) then perform banque_salaires_refus(); end if;
    -- Retirer la catégorie « salaires » démasquerait les lignes liées : il faut voir les salaires de leurs entreprises aussi.
    if old.categorie = 'salaires' and new.categorie <> 'salaires' and exists (
      select 1 from banque_rapprochements r join banque_mouvements m on m.id = r.mouvement_id
       where r.cible = 'depense' and r.cible_id = old.id and not coalesce(a_permission(m.entite_id, 'salaires.voir'), false)
    ) then perform banque_salaires_refus(); end if;
  end if;
  return new;
end
$$;

create or replace function banque_salaires_garde_question() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null or coalesce(a_permission(old.entite_id, 'salaires.voir'), false) then return new; end if;
  if exists (select 1 from banque_imports i where i.id = old.import_id and i.statut = 'garde')
     and exists (select 1 from unnest(old.mouvements) x where banque_ligne_interdite(x)) then perform banque_salaires_refus(); end if;
  return new;
end
$$;

-- Contreparties : l'apprentissage d'une autre ligne n'écrase pas en silence ce qu'on sait d'une personne salariée ; l'oubli est refusé.
create or replace function banque_salaires_garde_contrepartie() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
  -- Marquer une personne « salaires » demande de voir les salaires d'une entreprise qui a un compte.
  if tg_op = 'INSERT' then
    if new.categorie = 'salaires' and not exists (
      select 1 from banque_comptes c where c.organisation_id = new.organisation_id and coalesce(a_permission(c.entite_id, 'salaires.voir'), false)
    ) then return null; end if;
    return new;
  end if;
  -- Ce que la personne ne peut pas lire, elle ne l'écrit pas : la même règle que la lecture (rien n'est calculé pour qui voit tout).
  if old.organisation_id = mon_organisation() and not banque_voit_salaires_comptes() then
    if old.id = any (banque_calcul_du_geste('contreparties')) then
      if tg_op = 'DELETE' then perform banque_salaires_refus(); end if;
      return null;
    end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end
$$;

drop trigger if exists banque_salaires_garde on banque_mouvements;
create trigger banque_salaires_garde before update of statut, note on banque_mouvements for each row execute function banque_salaires_garde_mouvement();
drop trigger if exists banque_salaires_garde on banque_rapprochements;
create trigger banque_salaires_garde before insert or update of statut, cible, cible_id, categorie, libelle, raison, montant on banque_rapprochements for each row execute function banque_salaires_garde_rapprochement();
drop trigger if exists banque_salaires_garde on banque_depenses;
create trigger banque_salaires_garde before insert or update on banque_depenses for each row execute function banque_salaires_garde_depense();
drop trigger if exists banque_salaires_garde on banque_questions;
create trigger banque_salaires_garde before update of statut, reponse on banque_questions for each row execute function banque_salaires_garde_question();
drop trigger if exists banque_salaires_garde on banque_contreparties;
create trigger banque_salaires_garde before insert or delete or update of genre, categorie, nom, libelle on banque_contreparties for each row execute function banque_salaires_garde_contrepartie();

revoke all on function banque_salaires_garde_mouvement(), banque_salaires_garde_rapprochement(), banque_salaires_garde_depense(),
  banque_salaires_garde_question(), banque_salaires_garde_contrepartie() from public, anon, authenticated;

do $$
declare
  f text;
begin
  foreach f in array array['banque_mouvements_masques()', 'banque_depenses_masquees()', 'banque_contreparties_masquees()', 'banque_piece_masquee(text)', 'banque_masques_liste()',
    'banque_mouvements_import(uuid)', 'banque_depenses_mois(uuid, date, date)', 'banque_rapprochements_import(uuid)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

commit;
