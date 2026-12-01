-- Gestion : migration 206 (01.12.2026), module Banque, 7 sur 7 : les gestes de l'écran.
-- Toutes les écritures du module passent par ces fonctions (security definer), qui vérifient l'option et le droit (banque_peut) sur
-- l'entreprise du compte, et le droit de voir la cible quand elle est dans une autre entreprise de l'organisation :
--   banque_valider(lots)            valide des propositions (un clic ou en lot) ; crée la dépense d'une proposition « depense » sans fiche ;
--                                   apprend la contrepartie ; recalcule le statut des mouvements ;
--   banque_refuser(lots)            refuse des propositions (elles restent, l'IA ne les refait pas) ;
--   banque_classer(mouvement, parts) explique un mouvement à la main (une ou plusieurs parts), validé aussitôt ;
--   banque_ignorer(mouvement, note) / banque_rouvrir(mouvement) ;
--   banque_repondre(question, reponse) ;
--   banque_import_annuler(import)   l'import et ses rapprochements disparaissent de la vue ; les dépenses créées par ses validations sont annulées ;
--   banque_import_remplacer(ancien, nouveau) l'ancien relevé annulé et le nouveau gardé, en une transaction ; une dépense créée par
--                                   l'ancien qui a une pièce ou une note reste et se repropose sur la ligne de même empreinte ;
-- Réglage de transaction « gestion.banque_annulation » = 'on' : posé par l'annulation et le remplacement d'un relevé avant d'écrire dans
-- banque_depenses, pour que les gardes d'écriture de la migration 213 (masquage des salaires) laissent passer l'annulation de dépenses
-- que la personne ne voit pas. Il ne vaut que pour la transaction en cours (set_config(…, true)).
--   banque_depense_enregistrer(p) / banque_depense_annuler(id) ;
--   banque_categorie_enregistrer(p) (droit « banque.regler ») ;
--   banque_contrepartie_enregistrer(p) / banque_contrepartie_oublier(id).
-- Les montants d'un mouvement ne sont jamais écrits ici : ils viennent du relevé, lu par la fonction « banque ».
-- Rejouable. Retour : retour-206-banque-fonctions.sql.
begin;

-- ---- Outils internes (fermés aux comptes connectés) ----------------------------------------------------------------------------
-- Peut-on lier cette cible ? Dans l'organisation du mouvement, et avec le droit de la voir dans son entreprise.
create or replace function banque_cible_visible(p_org uuid, p_cible text, p_id uuid) returns uuid
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  e uuid;
begin
  if p_id is null then return null; end if;
  if p_cible = 'paiement' then
    select entite_id into e from paiements where id = p_id;
    if e is null or organisation_de(e) is distinct from p_org or not a_permission(e, 'finances.voir') then raise exception 'Paiement introuvable' using errcode = '42501'; end if;
  elsif p_cible in ('net', 'commission') then
    select entite_id into e from reservations_nets where id = p_id;
    if e is null or organisation_de(e) is distinct from p_org or not a_permission(e, 'partenaires.nets') then raise exception 'Service introuvable' using errcode = '42501'; end if;
  elsif p_cible = 'depense' then
    select entite_id into e from banque_depenses where id = p_id and annule_le is null;
    if e is null or organisation_de(e) is distinct from p_org or not banque_peut(e, 'banque.voir') then raise exception 'Dépense introuvable' using errcode = '42501'; end if;
  else
    raise exception 'Cette sorte de rapprochement ne prend pas de fiche' using errcode = '22023';
  end if;
  return e;
end
$$;
revoke all on function banque_cible_visible(uuid, text, uuid) from public, anon, authenticated;

create or replace function banque_mouvement_recalculer(p_mouvement uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  m banque_mouvements;
  explique numeric;
begin
  select * into m from banque_mouvements where id = p_mouvement for update;
  if not found then return; end if;
  -- Le dépassement se contrôle quel que soit le statut, « ignore » compris (relecture R407-01).
  select coalesce(sum(montant), 0) into explique from banque_rapprochements where mouvement_id = p_mouvement and statut = 'valide';
  if explique > abs(m.montant) then raise exception 'Les parts validées dépassent le montant du mouvement' using errcode = '22023'; end if;
  if m.statut = 'ignore' then return; end if;
  if explique = abs(m.montant) then
    update banque_mouvements set statut = 'rapproche' where id = p_mouvement;
    -- Le mouvement est expliqué : les autres propositions en attente sont retirées.
    update banque_rapprochements set statut = 'refuse', decide_le = now(), decide_par = auth.uid(), raison = left(raison || ' (mouvement déjà expliqué)', 500)
     where mouvement_id = p_mouvement and statut = 'propose';
  elsif exists (select 1 from banque_rapprochements where mouvement_id = p_mouvement and statut = 'propose') then
    update banque_mouvements set statut = 'propose' where id = p_mouvement;
  else
    update banque_mouvements set statut = 'a_expliquer' where id = p_mouvement;
  end if;
end
$$;
revoke all on function banque_mouvement_recalculer(uuid) from public, anon, authenticated;

-- Retenir la contrepartie d'un mouvement validé. apprendre : { genre, client_id?, partenaire_id?, categorie?, libelle?, nom? }.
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
begin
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
      genre = excluded.genre, client_id = excluded.client_id, partenaire_id = excluded.partenaire_id, categorie = excluded.categorie,
      libelle = case when excluded.libelle <> '' then excluded.libelle else banque_contreparties.libelle end,
      nom = case when excluded.nom <> '' then excluded.nom else banque_contreparties.nom end,
      vu_fois = banque_contreparties.vu_fois + 1, dernier_le = now(), maj_par = auth.uid();
  else
    insert into banque_contreparties (organisation_id, nom_cle, nom, genre, client_id, partenaire_id, categorie, libelle, maj_par)
    values (m.organisation_id, upper(left(btrim(m.contrepartie ->> 'nom'), 120)), v_nom, v_genre, v_client, v_partenaire,
            v_categorie, left(coalesce(apprendre ->> 'libelle', ''), 120), auth.uid())
    on conflict (organisation_id, nom_cle) where compte = '' do update set
      genre = excluded.genre, client_id = excluded.client_id, partenaire_id = excluded.partenaire_id, categorie = excluded.categorie,
      libelle = case when excluded.libelle <> '' then excluded.libelle else banque_contreparties.libelle end,
      vu_fois = banque_contreparties.vu_fois + 1, dernier_le = now(), maj_par = auth.uid();
  end if;
end
$$;
revoke all on function banque_apprendre(banque_mouvements, jsonb) from public, anon, authenticated;

-- Valider une ligne proposée (déjà verrouillée par l'appelant).
create or replace function banque_valider_ligne(r banque_rapprochements) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  m banque_mouvements;
  v_cible uuid := r.cible_id;
  v_entite uuid;
  v_devise text;
  v_total numeric;
  v_deja numeric;
begin
  select * into m from banque_mouvements where id = r.mouvement_id;
  -- Le sens : ce qui entre (paiement, commission, apport) ne s'attache qu'à une entrée ; ce qui sort (net, dépense, salaire) qu'à une sortie.
  if (r.cible in ('paiement', 'commission', 'apport') and m.montant < 0) or (r.cible in ('net', 'depense', 'salaire') and m.montant > 0) then
    raise exception 'Cette sorte de rapprochement ne va pas dans le sens du mouvement' using errcode = '22023';
  end if;
  -- Une fiche ne s'explique pas au-delà de son montant, tous mouvements confondus. Le droit de la voir est vérifié d'abord : le montant
  -- d'une fiche qu'on ne voit pas ne se devine pas par le message d'erreur.
  -- Une dépense existante aussi : une dépense de 5 n'explique pas plusieurs mouvements (relecture R407-03).
  if r.cible in ('paiement', 'net', 'commission', 'depense') and v_cible is not null then
    v_entite := banque_cible_visible(m.organisation_id, r.cible, v_cible);
    v_total := case r.cible
      when 'paiement' then (select montant from paiements where id = v_cible)
      when 'net' then (select coalesce(net_paye, net_prevu) from reservations_nets where id = v_cible)
      when 'depense' then (select montant from banque_depenses where id = v_cible)
      else (select coalesce(commission_recue, commission_prevue) from reservations_nets where id = v_cible) end;
    select coalesce(sum(x.montant), 0) into v_deja from banque_rapprochements x
     where x.cible = r.cible and x.cible_id = v_cible and x.statut = 'valide' and x.id <> r.id;
    if v_total is not null and v_deja + r.montant > abs(v_total) then
      raise exception 'Cette fiche est déjà rapprochée pour tout son montant' using errcode = '22023';
    end if;
  end if;
  if r.cible = 'depense' and v_cible is null then
    if m.montant > 0 then raise exception 'Une dépense est une sortie' using errcode = '22023'; end if;
    if not exists (select 1 from banque_categories c where c.organisation_id = m.organisation_id and c.cle = r.categorie and c.actif) then
      raise exception 'Catégorie inconnue' using errcode = '22023';
    end if;
    select devise into v_devise from banque_comptes where id = m.compte_id;
    insert into banque_depenses (organisation_id, entite_id, date, montant, devise, categorie, libelle, fournisseur, moyen, rapprochement_id)
    values (m.organisation_id, m.entite_id, m.date, r.montant, v_devise, r.categorie, left(coalesce(nullif(r.libelle, ''), m.description), 200),
            left(coalesce(m.contrepartie ->> 'nom', ''), 120), 'banque', r.id)
    returning id into v_cible;
    v_entite := m.entite_id;
  elsif r.cible in ('paiement', 'net', 'commission', 'depense') then
    v_entite := banque_cible_visible(m.organisation_id, r.cible, v_cible);
  end if;
  update banque_rapprochements set statut = 'valide', cible_id = v_cible, cible_entite_id = coalesce(v_entite, cible_entite_id), decide_le = now(), decide_par = auth.uid()
   where id = r.id;
  perform banque_apprendre(m, r.apprendre);
end
$$;
revoke all on function banque_valider_ligne(banque_rapprochements) from public, anon, authenticated;

-- ---- Gestes de l'écran -----------------------------------------------------------------------------------------------------------
create or replace function banque_valider(p_lots uuid[]) returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  r banque_rapprochements;
  n integer := 0;
  touches uuid[] := '{}';
begin
  if p_lots is null or cardinality(p_lots) = 0 or cardinality(p_lots) > 500 then raise exception 'Choix vide ou trop long' using errcode = '22023'; end if;
  for r in select * from banque_rapprochements where lot = any (p_lots) and statut = 'propose' order by mouvement_id, id for update loop
    if not coalesce(banque_peut(r.entite_id, 'banque.rapprocher'), false) then raise exception 'Droit « banque.rapprocher » manquant' using errcode = '42501'; end if;
    perform banque_valider_ligne(r);
    touches := touches || r.mouvement_id;
    n := n + 1;
  end loop;
  perform banque_mouvement_recalculer(x) from (select distinct unnest(touches) x) t;
  return n;
end
$$;

create or replace function banque_refuser(p_lots uuid[]) returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  r banque_rapprochements;
  n integer := 0;
  touches uuid[] := '{}';
begin
  if p_lots is null or cardinality(p_lots) = 0 or cardinality(p_lots) > 500 then raise exception 'Choix vide ou trop long' using errcode = '22023'; end if;
  for r in select * from banque_rapprochements where lot = any (p_lots) and statut = 'propose' for update loop
    if not coalesce(banque_peut(r.entite_id, 'banque.rapprocher'), false) then raise exception 'Droit « banque.rapprocher » manquant' using errcode = '42501'; end if;
    update banque_rapprochements set statut = 'refuse', decide_le = now(), decide_par = auth.uid() where id = r.id;
    touches := touches || r.mouvement_id;
    n := n + 1;
  end loop;
  perform banque_mouvement_recalculer(x) from (select distinct unnest(touches) x) t;
  return n;
end
$$;

-- parts : [{ cible, cible_id?, montant, categorie?, libelle?, apprendre? }], validées aussitôt. Sans montant sur une seule part : tout le mouvement.
create or replace function banque_classer(p_mouvement uuid, p_parts jsonb) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  m banque_mouvements;
  v_lot uuid := gen_random_uuid();
  part jsonb;
  r banque_rapprochements;
  v_montant numeric;
begin
  select * into m from banque_mouvements where id = p_mouvement for update;
  if not found then raise exception 'Mouvement introuvable' using errcode = 'P0002'; end if;
  if not coalesce(banque_peut(m.entite_id, 'banque.rapprocher'), false) then raise exception 'Droit « banque.rapprocher » manquant' using errcode = '42501'; end if;
  if jsonb_typeof(p_parts) <> 'array' or jsonb_array_length(p_parts) not between 1 and 50 then raise exception 'Parts invalides' using errcode = '22023'; end if;
  if (select statut from banque_imports where id = m.import_id) <> 'garde' then raise exception 'Relevé annulé ou remplacé' using errcode = '22023'; end if;
  -- Un mouvement ignoré se rouvre d'abord (relecture R407-01).
  if m.statut = 'ignore' then raise exception 'Mouvement ignoré : le rouvrir avant de le classer' using errcode = '22023'; end if;
  for part in select * from jsonb_array_elements(p_parts) loop
    v_montant := coalesce(nullif(part ->> 'montant', '')::numeric, case when jsonb_array_length(p_parts) = 1 then abs(m.montant) end);
    if v_montant is null or v_montant <= 0 then raise exception 'Montant manquant' using errcode = '22023'; end if;
    insert into banque_rapprochements (organisation_id, entite_id, mouvement_id, lot, cible, cible_id, montant, categorie, libelle, apprendre, origine, statut)
    values (m.organisation_id, m.entite_id, m.id, v_lot, part ->> 'cible', nullif(part ->> 'cible_id', '')::uuid, round(v_montant, 2),
            left(coalesce(part ->> 'categorie', ''), 40), left(coalesce(part ->> 'libelle', ''), 200),
            case when jsonb_typeof(part -> 'apprendre') = 'object' then part -> 'apprendre' else '{}'::jsonb end, 'personne', 'propose')
    returning * into r;
    perform banque_valider_ligne(r);
  end loop;
  perform banque_mouvement_recalculer(m.id);
  return v_lot;
end
$$;

create or replace function banque_ignorer(p_mouvement uuid, p_note text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  m banque_mouvements;
begin
  select * into m from banque_mouvements where id = p_mouvement for update;
  if not found then raise exception 'Mouvement introuvable' using errcode = 'P0002'; end if;
  if not coalesce(banque_peut(m.entite_id, 'banque.rapprocher'), false) then raise exception 'Droit « banque.rapprocher » manquant' using errcode = '42501'; end if;
  if exists (select 1 from banque_rapprochements where mouvement_id = m.id and statut = 'valide') then raise exception 'Mouvement déjà rapproché' using errcode = '22023'; end if;
  update banque_mouvements set statut = 'ignore', note = left(btrim(coalesce(p_note, '')), 500) where id = m.id;
  update banque_rapprochements set statut = 'refuse', decide_le = now(), decide_par = auth.uid() where mouvement_id = m.id and statut = 'propose';
end
$$;

-- Rouvrir : les validations du mouvement sont défaites (les dépenses qu'elles ont créées restent au registre, à annuler à part).
create or replace function banque_rouvrir(p_mouvement uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  m banque_mouvements;
begin
  select * into m from banque_mouvements where id = p_mouvement for update;
  if not found then raise exception 'Mouvement introuvable' using errcode = 'P0002'; end if;
  if not coalesce(banque_peut(m.entite_id, 'banque.rapprocher'), false) then raise exception 'Droit « banque.rapprocher » manquant' using errcode = '42501'; end if;
  update banque_rapprochements set statut = 'refuse', decide_le = now(), decide_par = auth.uid(), raison = left(raison || ' (rouvert)', 500)
   where mouvement_id = m.id and statut = 'valide';
  update banque_mouvements set statut = 'a_expliquer', note = '' where id = m.id;
  perform banque_mouvement_recalculer(m.id);
end
$$;

create or replace function banque_repondre(p_question uuid, p_reponse text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  q banque_questions;
begin
  select * into q from banque_questions where id = p_question for update;
  if not found then raise exception 'Question introuvable' using errcode = 'P0002'; end if;
  if not coalesce(banque_peut(q.entite_id, 'banque.rapprocher'), false) then raise exception 'Droit « banque.rapprocher » manquant' using errcode = '42501'; end if;
  -- Les mêmes droits que pour lire la question (politique de la migration 205), et une seule réponse (relecture R407-08).
  if not coalesce(a_permission(q.entite_id, 'finances.voir'), false) then raise exception 'Droit « finances.voir » manquant' using errcode = '42501'; end if;
  if q.statut <> 'ouverte' then raise exception 'Question déjà répondue ou close' using errcode = '22023'; end if;
  if length(btrim(coalesce(p_reponse, ''))) not between 1 and 600 then raise exception 'Réponse vide ou trop longue' using errcode = '22023'; end if;
  update banque_questions set statut = 'repondue', reponse = btrim(p_reponse), repondu_le = now(), repondu_par = auth.uid() where id = q.id;
end
$$;

-- Annuler un relevé, partie commune à banque_import_annuler et banque_import_remplacer (droits vérifiés par l'appelant, fermée aux
-- comptes connectés). Les dépenses créées par une validation de ce relevé (banque_depenses.rapprochement_id, quel que soit le statut du
-- rapprochement aujourd'hui) sont annulées avec lui, sauf si un rapprochement valide d'un autre relevé les cite (relectures R407-02 et
-- R409-05). Au remplacement (p_nouveau), une dépense qui a reçu depuis une pièce ou une note reste active et se repropose sur la ligne de
-- même empreinte du nouveau relevé (relecture R409-04).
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
    if found then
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

create or replace function banque_import_annuler(p_import uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  i banque_imports;
begin
  select * into i from banque_imports where id = p_import for update;
  if not found then raise exception 'Import introuvable' using errcode = 'P0002'; end if;
  if not coalesce(banque_peut(i.entite_id, 'banque.rapprocher'), false) then raise exception 'Droit « banque.rapprocher » manquant' using errcode = '42501'; end if;
  perform banque_import_annuler_interne(i.id, null);
end
$$;

-- Remplacer un relevé (relecture R407-09) : la fonction « banque » a écrit le nouveau relevé à l'écart (« annule », jamais annulé par
-- personne) ; ici, en une seule transaction, l'ancien est annulé (droits vérifiés ici), le nouveau devient le relevé
-- gardé et l'ancien est marqué remplacé. Un échec laisse l'ancien relevé tel quel.
create or replace function banque_import_remplacer(p_ancien uuid, p_nouveau uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  a banque_imports;
  n banque_imports;
begin
  select * into a from banque_imports where id = p_ancien for update;
  if not found then raise exception 'Import introuvable' using errcode = 'P0002'; end if;
  if not coalesce(banque_peut(a.entite_id, 'banque.rapprocher'), false) then raise exception 'Droit « banque.rapprocher » manquant' using errcode = '42501'; end if;
  select * into n from banque_imports where id = p_nouveau for update;
  if not found or n.compte_id <> a.compte_id or n.periode <> a.periode or n.statut <> 'annule' or n.annule_le is not null or a.statut <> 'garde' then
    raise exception 'Remplacement impossible' using errcode = '22023';
  end if;
  perform set_config('gestion.banque_annulation', 'on', true);
  perform banque_import_annuler_interne(a.id, n.id);
  update banque_imports set statut = 'garde' where id = n.id;
  update banque_imports set statut = 'remplace', remplace_par = n.id where id = a.id;
end
$$;

-- p : { id?, entite_id, date, montant, devise?, categorie, libelle, fournisseur, note, moyen, piece? }
create or replace function banque_depense_enregistrer(p jsonb) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_entite uuid := nullif(p ->> 'entite_id', '')::uuid;
  v_org uuid;
  v_devise text;
begin
  if v_id is not null then select entite_id into v_entite from banque_depenses where id = v_id and annule_le is null; end if;
  if v_entite is null then raise exception 'Dépense ou entreprise introuvable' using errcode = 'P0002'; end if;
  if not coalesce(banque_peut(v_entite, 'banque.rapprocher'), false) then raise exception 'Droit « banque.rapprocher » manquant' using errcode = '42501'; end if;
  v_org := organisation_de(v_entite);
  if not exists (select 1 from banque_categories c where c.organisation_id = v_org and c.cle = p ->> 'categorie' and c.actif) then raise exception 'Catégorie inconnue' using errcode = '22023'; end if;
  -- Devise : celle donnée, sinon celle du compte actif de l'entreprise, sinon celle de l'organisation.
  v_devise := upper(coalesce(nullif(p ->> 'devise', ''), (select devise from banque_comptes where entite_id = v_entite and actif order by cree_le limit 1),
                              nullif((select devise from organisations where id = v_org), ''), ''));
  if v_devise !~ '^[A-Z]{3}$' then raise exception 'Devise manquante' using errcode = '22023'; end if;
  -- La pièce se rattache à une dépense existante, sous son propre identifiant : « <entreprise>/<dépense>/<nom> ». À la création, aucune
  -- pièce (l'écran l'envoie ensuite, une fois l'identifiant connu).
  if p ? 'piece' and p -> 'piece' <> 'null'::jsonb and (v_id is null or coalesce(p #>> '{piece,chemin}', '') !~ ('^' || v_entite::text || '/' || v_id::text || '/[^/]{1,120}$')) then
    raise exception 'Pièce jointe invalide' using errcode = '22023';
  end if;
  -- Une dépense qui explique un mouvement validé garde son montant et sa date : rouvrir le mouvement d'abord (relecture R407-03).
  if v_id is not null
     and exists (select 1 from banque_rapprochements x where x.cible = 'depense' and x.cible_id = v_id and x.statut = 'valide')
     and exists (select 1 from banque_depenses d where d.id = v_id
                  and (d.date is distinct from (p ->> 'date')::date or d.montant is distinct from round((p ->> 'montant')::numeric, 2))) then
    raise exception 'Dépense rapprochée d''un mouvement : rouvrir le mouvement avant d''en changer le montant ou la date' using errcode = '22023';
  end if;
  if v_id is null then
    insert into banque_depenses (organisation_id, entite_id, date, montant, devise, categorie, libelle, fournisseur, note, moyen, piece)
    values (v_org, v_entite, (p ->> 'date')::date, round((p ->> 'montant')::numeric, 2), v_devise, p ->> 'categorie', left(btrim(coalesce(p ->> 'libelle', '')), 200),
            left(btrim(coalesce(p ->> 'fournisseur', '')), 120), left(btrim(coalesce(p ->> 'note', '')), 1000), coalesce(nullif(p ->> 'moyen', ''), 'especes'),
            case when jsonb_typeof(p -> 'piece') = 'object' then p -> 'piece' end)
    returning id into v_id;
  else
    update banque_depenses set date = (p ->> 'date')::date, montant = round((p ->> 'montant')::numeric, 2), categorie = p ->> 'categorie',
      libelle = left(btrim(coalesce(p ->> 'libelle', '')), 200), fournisseur = left(btrim(coalesce(p ->> 'fournisseur', '')), 120),
      note = left(btrim(coalesce(p ->> 'note', '')), 1000), moyen = coalesce(nullif(p ->> 'moyen', ''), moyen),
      piece = case when p ? 'piece' then case when jsonb_typeof(p -> 'piece') = 'object' then p -> 'piece' end else piece end, maj_le = now()
    where id = v_id;
  end if;
  return v_id;
end
$$;

create or replace function banque_depense_annuler(p_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  d banque_depenses;
  mv uuid;
begin
  select * into d from banque_depenses where id = p_id for update;
  if not found then raise exception 'Dépense introuvable' using errcode = 'P0002'; end if;
  if not coalesce(banque_peut(d.entite_id, 'banque.rapprocher'), false) then raise exception 'Droit « banque.rapprocher » manquant' using errcode = '42501'; end if;
  update banque_depenses set annule_le = now() where id = d.id and annule_le is null;
  for mv in update banque_rapprochements set statut = 'refuse', decide_le = now(), decide_par = auth.uid(), raison = left(raison || ' (dépense annulée)', 500)
             where cible = 'depense' and cible_id = d.id and statut = 'valide' returning mouvement_id loop
    perform banque_mouvement_recalculer(mv);
  end loop;
end
$$;

-- p : { id?, organisation via l'entreprise (entite_id), cle?, libelle, libelle_en, ordre, actif }
create or replace function banque_categorie_enregistrer(p jsonb) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_entite uuid := nullif(p ->> 'entite_id', '')::uuid;
  v_org uuid := organisation_de(v_entite);
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_cle text;
begin
  if not coalesce(banque_peut(v_entite, 'banque.regler'), false) then raise exception 'Droit « banque.regler » manquant' using errcode = '42501'; end if;
  if v_id is null then
    v_cle := left(trim(both '_' from regexp_replace(lower(coalesce(nullif(p ->> 'cle', ''), p ->> 'libelle')), '[^a-z0-9]+', '_', 'g')), 40);
    if length(v_cle) < 2 then v_cle := 'categorie_' || substr(md5(random()::text), 1, 6); end if;
    insert into banque_categories (organisation_id, cle, libelle, libelle_en, ordre, actif)
    values (v_org, v_cle, btrim(p ->> 'libelle'), btrim(coalesce(p ->> 'libelle_en', '')), coalesce((p ->> 'ordre')::int, 500), true)
    returning id into v_id;
  else
    update banque_categories set libelle = coalesce(btrim(p ->> 'libelle'), libelle), libelle_en = coalesce(btrim(p ->> 'libelle_en'), libelle_en),
      ordre = coalesce((p ->> 'ordre')::int, ordre), actif = case when systeme then true else coalesce((p ->> 'actif')::boolean, actif) end
    where id = v_id and organisation_id = v_org;
    if not found then raise exception 'Catégorie introuvable' using errcode = 'P0002'; end if;
  end if;
  return v_id;
end
$$;

create or replace function banque_contrepartie_oublier(p_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  c banque_contreparties;
begin
  select * into c from banque_contreparties where id = p_id for update;
  -- Absente ou d'une autre organisation : le même refus, sans dire si la ligne existe.
  if not found or c.organisation_id is distinct from mon_organisation() then raise exception 'Droit « banque.rapprocher » manquant' using errcode = '42501'; end if;
  if not exists (select 1 from entites e where e.organisation_id = c.organisation_id and banque_peut(e.id, 'banque.rapprocher')) then raise exception 'Droit « banque.rapprocher » manquant' using errcode = '42501'; end if;
  delete from banque_contreparties where id = c.id;
end
$$;

do $$
declare
  f text;
begin
  foreach f in array array['banque_valider(uuid[])', 'banque_refuser(uuid[])', 'banque_classer(uuid, jsonb)', 'banque_ignorer(uuid, text)', 'banque_rouvrir(uuid)',
    'banque_repondre(uuid, text)', 'banque_import_annuler(uuid)', 'banque_import_remplacer(uuid, uuid)', 'banque_depense_enregistrer(jsonb)', 'banque_depense_annuler(uuid)',
    'banque_categorie_enregistrer(jsonb)', 'banque_contrepartie_oublier(uuid)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

commit;
