-- Gestion : migration 261 (03.12.2026), les réponses aux questions de la comptabilité.
-- À exécuter une seule fois, AVANT de publier la version de l'outil qui l'utilise (ajout seulement). Idempotente. Ordre : 222, 255, 261. Contrôlé en tête :
-- sans la 255 (la Banque note le paiement du partenaire), elle s'arrête sans rien laisser.
-- Retour : retour-261-comptabilite-reponses.sql.
--
-- L'écran Comptabilité demande pourquoi une commission, un paiement ou un net noté par virement n'est rattaché à aucun mouvement de la banque
-- (controles-compta-calc.mjs). Deux réponses n'écrivent rien sur la fiche et doivent quand même se garder, sinon la question revient à chaque ouverture :
--   * « normal »   : c'est normal, avec un motif ;
--   * « attendre » : pas encore, la question revient après `jusqua`.
-- Une ligne par fiche (`cle` : commission, net ou paiement, et l'identifiant de la ligne). `empreinte` : ce que disait la fiche au moment de la réponse
-- (montants, date, moyen, part rattachée en banque). L'outil ne tient compte de la réponse que si la fiche dit encore la même chose.
-- Aucune table existante ne convient : banque_questions porte les questions de l'IA sur les mouvements d'UN relevé, jamais sur une fiche.
--
-- Étanchéité : `entite_id` est l'entreprise de la FICHE. Les politiques le vérifient en lisant la fiche avec les droits de la personne (les politiques de
-- reservations_nets et de paiements s'appliquent dans la sous-requête) : une réponse ne peut ni se lire ni s'écrire sans voir la fiche, ni se ranger sous une
-- autre entreprise qu'elle. Écrire demande en plus « dossiers.ecrire ».
--
-- Les réponses qui touchent à un mouvement ou à un versement s'exécutent ici, en une transaction, jamais par une suite d'appels de l'écran (relectures RC-A01 à
-- RC-A08). Tout est relu sous verrou et comparé à ce que la personne avait sous les yeux ; au moindre écart, rien ne s'écrit (« compta_change »).
--   * banque_redecouper(mouvement, vu, parts) : met des fiches dans un mouvement. La part libre sert d'abord, puis les parts « autre » que la personne a vues,
--     diminuées d'autant sans toucher à leur texte, même masqué. Les vraies parts ne bougent jamais : la réponse « le même argent » de la 255 reste ;
--   * compta_repondre(réponse) : avec les droits de la personne (security invoker), les mouvements, puis les fiches, puis les réponses gardées. Un net déjà noté
--     à la main et rattaché d'ici reçoit aussitôt sa réponse « le même argent », sinon la même question attendrait dans Dû et bloquerait la facture ;
--   * banque_parts_disparues(organisation) : les parts validées dont la fiche n'existe plus, pour qui voit la Banque ;
--   * banque_devises_cachees(organisation) : les devises où un compte échappe à la personne, donc où rien n'est « introuvable » à ses yeux ;
--   * une fiche supprimée emporte ses réponses (le motif est un texte libre).
begin;

do $$
begin
  if to_regprocedure('public.nets_trancher_sorties(uuid, numeric, boolean, uuid)') is null or to_regprocedure('public.nets_sorties_a_trancher(uuid)') is null then
    raise exception 'migration 261 : jouer d''abord la migration 255';
  end if;
end $$;

create table if not exists comptabilite_reponses (
  id uuid primary key default gen_random_uuid(),
  entite_id uuid not null references entites (id) on delete cascade,
  -- « facture » : l'identifiant du service supprimé que ses factures nomment encore ; « part » : celui du rapprochement qui a perdu sa fiche.
  cle text not null check (cle ~ '^(commission|net|paiement|facture|part):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  empreinte text not null check (length(empreinte) between 1 and 200),
  reponse text not null check (reponse in ('normal', 'attendre')),
  jusqua date,
  motif text not null default '' check (length(motif) <= 300),
  cree_le timestamptz not null default now(),
  cree_par uuid,
  constraint comptabilite_reponses_jusqua check ((reponse = 'attendre') = (jusqua is not null)),
  constraint comptabilite_reponses_fiche unique (entite_id, cle)
);

-- Qui a répondu et quand : écrit par la base, jamais par le navigateur.
create or replace function comptabilite_reponse_signer() returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  new.cree_le := now();
  new.cree_par := auth.uid();
  return new;
end
$$;
revoke all on function comptabilite_reponse_signer() from public, anon, authenticated;
drop trigger if exists signer on comptabilite_reponses;
create trigger signer before insert or update on comptabilite_reponses for each row execute function comptabilite_reponse_signer();

-- La personne voit-elle la fiche de cette clé, dans cette entreprise ? Avec ses droits : les politiques de chaque table s'appliquent.
create or replace function comptabilite_fiche_visible(p_entite uuid, p_cle text) returns boolean language sql stable security invoker set search_path = public, pg_temp as $$
  select case split_part(p_cle, ':', 1)
    when 'paiement' then exists (select 1 from paiements p where p.id = split_part(p_cle, ':', 2)::uuid and p.entite_id = p_entite)
    when 'facture' then exists (select 1 from fiduciaire_factures f where f.reservation_id = split_part(p_cle, ':', 2)::uuid and f.entite_id = p_entite)
    when 'part' then exists (select 1 from banque_rapprochements b where b.id = split_part(p_cle, ':', 2)::uuid and coalesce(b.cible_entite_id, b.entite_id) = p_entite)
    else exists (select 1 from reservations_nets n where n.id = split_part(p_cle, ':', 2)::uuid and n.entite_id = p_entite)
  end
$$;
revoke all on function comptabilite_fiche_visible(uuid, text) from public, anon;
grant execute on function comptabilite_fiche_visible(uuid, text) to authenticated;

alter table comptabilite_reponses enable row level security;
revoke all on comptabilite_reponses from anon, authenticated;
grant select, insert, update, delete on comptabilite_reponses to authenticated;

drop policy if exists "lire les réponses de la comptabilité" on comptabilite_reponses;
create policy "lire les réponses de la comptabilité" on comptabilite_reponses for select to authenticated using (comptabilite_fiche_visible(entite_id, cle));
drop policy if exists "répondre aux questions de la comptabilité" on comptabilite_reponses;
create policy "répondre aux questions de la comptabilité" on comptabilite_reponses for all to authenticated
  using (a_permission(entite_id, 'dossiers.ecrire') and comptabilite_fiche_visible(entite_id, cle))
  with check (a_permission(entite_id, 'dossiers.ecrire') and comptabilite_fiche_visible(entite_id, cle));

-- Une fiche supprimée emporte ses réponses : leur motif peut nommer quelqu'un, et plus personne ne pourrait les lire ni les effacer (RC-A18).
create or replace function comptabilite_reponses_nettoyer() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_table_name = 'paiements' then delete from comptabilite_reponses where cle = 'paiement:' || old.id;
  elsif tg_table_name = 'banque_rapprochements' then delete from comptabilite_reponses where cle = 'part:' || old.id;
  else delete from comptabilite_reponses where cle in ('commission:' || old.id, 'net:' || old.id); end if;
  return null;
end
$$;
revoke all on function comptabilite_reponses_nettoyer() from public, anon, authenticated;
create index if not exists comptabilite_reponses_cle on comptabilite_reponses (cle);
drop trigger if exists nettoyer_reponses on paiements;
create trigger nettoyer_reponses after delete on paiements for each row execute function comptabilite_reponses_nettoyer();
drop trigger if exists nettoyer_reponses on reservations_nets;
create trigger nettoyer_reponses after delete on reservations_nets for each row execute function comptabilite_reponses_nettoyer();
drop trigger if exists nettoyer_reponses on banque_rapprochements;
create trigger nettoyer_reponses after delete on banque_rapprochements for each row execute function comptabilite_reponses_nettoyer();

-- ---- Une part a-t-elle perdu sa fiche ? ------------------------------------------------------------------------------------------------------
create or replace function banque_part_disparue(p_cible text, p_id uuid) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select p_id is not null and case
    when p_cible in ('paiement', 'rembourse_client') then not exists (select 1 from paiements where id = p_id)
    when p_cible in ('net', 'commission', 'rembourse_recu') then not exists (select 1 from reservations_nets where id = p_id)
    else false end
$$;
revoke all on function banque_part_disparue(text, uuid) from public, anon, authenticated;
create or replace function banque_parts_disparues(p_organisation uuid) returns setof uuid language sql stable security definer set search_path = public, pg_temp as $$
  select r.id from banque_rapprochements r
   where r.organisation_id = p_organisation and r.statut = 'valide' and r.cible_id is not null
     and coalesce(banque_peut(r.entite_id, 'banque.voir'), false) and banque_part_disparue(r.cible, r.cible_id)
$$;
revoke all on function banque_parts_disparues(uuid) from public, anon;
grant execute on function banque_parts_disparues(uuid) to authenticated;

-- Les devises où l'organisation a un compte bancaire que la personne ne lit pas (RD-06). Un compte est rangé sous une entreprise, et celui de l'Agence reçoit les
-- commissions d'Excursions : sans le lire, « introuvable en banque » serait faux. Seule la devise sort, jamais le compte, et seulement pour qui a la Banque dans
-- une entreprise de l'organisation au moins ; les autres sont refusés, l'écran dit alors qu'il ne peut rien vérifier.
create or replace function banque_devises_cachees(p_organisation uuid) returns text[] language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not exists (select 1 from entites e where e.organisation_id = p_organisation and coalesce(banque_peut(e.id, 'banque.voir'), false)) then
    raise exception 'Droit « banque.voir » manquant' using errcode = '42501';
  end if;
  return array(select distinct upper(c.devise) from banque_comptes c where c.organisation_id = p_organisation and c.actif and not coalesce(banque_peut(c.entite_id, 'banque.voir'), false) order by 1);
end
$$;
revoke all on function banque_devises_cachees(uuid) from public, anon;
grant execute on function banque_devises_cachees(uuid) to authenticated;

-- La personne a-t-elle le droit de voir CETTE fiche : le droit dans l'entreprise, et la portée de son rôle (« mes dossiers » : ceux qu'elle suit ou a créés).
-- Les fonctions de la Banque ne regardent que le droit dans l'entreprise ; ici la portée compte aussi, même en les appelant directement.
create or replace function banque_fiche_visible(p_cible text, p_id uuid) returns boolean language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  e uuid;
  d dossiers;
begin
  if p_cible = 'paiement' then
    select x.entite_id into e from paiements x where x.id = p_id;
    select y.* into d from paiements x join dossiers y on y.id = x.dossier_id where x.id = p_id;
  elsif p_cible in ('net', 'commission') then
    select x.entite_id into e from reservations_nets x where x.id = p_id;
    select y.* into d from reservations_nets x join reservations s on s.id = x.reservation_id join dossiers y on y.id = s.dossier_id where x.id = p_id;
  end if;
  if e is null or d.id is null then return false; end if;
  return coalesce(a_permission(e, case when p_cible = 'paiement' then 'finances.voir' else 'partenaires.nets' end), false)
     and coalesce(a_permission(e, 'dossiers.lire'), false)
     and (coalesce(voit_tout(e), false) or coalesce(d.responsable_id = auth.uid(), false) or coalesce(d.cree_par = auth.uid(), false));
end
$$;
revoke all on function banque_fiche_visible(text, uuid) from public, anon, authenticated;

-- Ce que la banque a déjà rattaché à une fiche, pour qui voit cette fiche (null sinon).
create or replace function banque_rattache(p_cible text, p_id uuid) returns numeric language sql stable security definer set search_path = public, pg_temp as $$
  select case when banque_fiche_visible(p_cible, p_id) then (select coalesce(sum(montant), 0) from banque_rapprochements where cible = p_cible and cible_id = p_id and statut = 'valide') end
$$;
revoke all on function banque_rattache(text, uuid) from public, anon;
grant execute on function banque_rattache(text, uuid) to authenticated;

-- ---- Mettre des fiches dans un mouvement -----------------------------------------------------------------------------------------------------
-- p_vu    : [{ id, montant, prendre }], TOUTES les parts validées du mouvement telles que la personne les voyait, et ce qu'on prend sur chacune.
-- p_parts : [{ cible: commission | net | paiement, cible_id, montant }], ce qui s'ajoute.
-- Tout ou rien. Les contrôles d'une validation (fiche visible, devise, plafond, sens) sont ceux de banque_valider_ligne.
create or replace function banque_redecouper(p_mouvement uuid, p_vu jsonb, p_parts jsonb) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  m banque_mouvements;
  r banque_rapprochements;
  x jsonb;
  v_lot uuid := gen_random_uuid();
  v_explique numeric;
  v_besoin numeric := 0;
  v_pris numeric := 0;
  v_prendre numeric;
begin
  if jsonb_typeof(p_vu) is distinct from 'array' or jsonb_typeof(p_parts) is distinct from 'array' or jsonb_array_length(p_parts) not between 1 and 50 or jsonb_array_length(p_vu) > 200 then
    raise exception 'Parts invalides' using errcode = '22023';
  end if;
  select * into m from banque_mouvements where id = p_mouvement for update;
  if not found then raise exception 'Mouvement introuvable' using errcode = 'P0002'; end if;
  if not coalesce(banque_peut(m.entite_id, 'banque.rapprocher'), false) then raise exception 'Droit « banque.rapprocher » manquant' using errcode = '42501'; end if;
  if m.id in (select z from banque_mouvements_masques() z) then raise exception 'Droit « salaires.voir » manquant' using errcode = '42501'; end if;
  if m.statut = 'ignore' or (select statut from banque_imports where id = m.import_id) <> 'garde' then raise exception 'compta_change' using errcode = 'P0001'; end if;
  perform 1 from banque_rapprochements where mouvement_id = m.id and statut = 'valide' order by id for update;
  select coalesce(sum(montant), 0) into v_explique from banque_rapprochements where mouvement_id = m.id and statut = 'valide';
  if (select count(*) from banque_rapprochements where mouvement_id = m.id and statut = 'valide') <> jsonb_array_length(p_vu)
     or (select count(distinct y ->> 'id') from jsonb_array_elements(p_vu) y) <> jsonb_array_length(p_vu) then
    raise exception 'compta_change' using errcode = 'P0001';
  end if;
  for x in select y from jsonb_array_elements(p_vu) y loop
    select * into r from banque_rapprochements where id = (x ->> 'id')::uuid and mouvement_id = m.id and statut = 'valide';
    if not found or r.montant is distinct from (x ->> 'montant')::numeric then raise exception 'compta_change' using errcode = 'P0001'; end if;
    v_prendre := round(coalesce((x ->> 'prendre')::numeric, 0), 2);
    if v_prendre < 0 or v_prendre > r.montant then raise exception 'Parts invalides' using errcode = '22023'; end if;
    if v_prendre > 0 and not ((r.cible in ('autre', 'rembourse_recu', 'erreur') and r.cible_id is null) or banque_part_disparue(r.cible, r.cible_id)) then
      raise exception 'Cette part explique déjà une fiche : elle ne se redécoupe pas' using errcode = '22023';
    end if;
    v_pris := v_pris + v_prendre;
  end loop;
  for x in select y from jsonb_array_elements(p_parts) y loop
    if x ->> 'cible' is null or x ->> 'cible' not in ('commission', 'net', 'paiement') or nullif(x ->> 'cible_id', '') is null or coalesce(round((x ->> 'montant')::numeric, 2), 0) <= 0 then
      raise exception 'Parts invalides' using errcode = '22023';
    end if;
    if not banque_fiche_visible(x ->> 'cible', (x ->> 'cible_id')::uuid) then raise exception 'Fiche introuvable' using errcode = '42501'; end if;
    v_besoin := v_besoin + round((x ->> 'montant')::numeric, 2);
  end loop;
  -- Ce qui est libre sert d'abord ; on ne prend aux explications que ce qui manque, au centime.
  if v_pris <> greatest(0, v_besoin - (abs(m.montant) - v_explique)) then raise exception 'compta_change' using errcode = 'P0001'; end if;
  for x in select y from jsonb_array_elements(p_vu) y where round(coalesce((y ->> 'prendre')::numeric, 0), 2) > 0 loop
    v_prendre := round((x ->> 'prendre')::numeric, 2);
    update banque_rapprochements set
      statut = case when montant = v_prendre then 'refuse' else statut end,
      raison = case when montant = v_prendre then left(raison || ' (redécoupé)', 500) else raison end,
      decide_le = case when montant = v_prendre then now() else decide_le end,
      decide_par = case when montant = v_prendre then auth.uid() else decide_par end,
      montant = case when montant = v_prendre then montant else montant - v_prendre end
     where id = (x ->> 'id')::uuid;
  end loop;
  for x in select y from jsonb_array_elements(p_parts) y order by y ->> 'cible_id' loop
    insert into banque_rapprochements (organisation_id, entite_id, mouvement_id, lot, cible, cible_id, montant, origine, statut)
    values (m.organisation_id, m.entite_id, m.id, v_lot, x ->> 'cible', (x ->> 'cible_id')::uuid, round((x ->> 'montant')::numeric, 2), 'personne', 'propose')
    returning * into r;
    perform banque_valider_ligne(r);
  end loop;
  perform banque_mouvement_recalculer(m.id);
  return v_lot;
end
$$;
revoke all on function banque_redecouper(uuid, jsonb, jsonb) from public, anon;
grant execute on function banque_redecouper(uuid, jsonb, jsonb) to authenticated;

-- ---- Répondre à une question, en une transaction ------------------------------------------------------------------------------------------------
-- p_reponse : {
--   mouvements : [{ id, vu, parts }]                       voir banque_redecouper ;
--   fiches     : [{ cle, vu, rattache, valeurs?, supprimer? }]  `vu` : les colonnes telles que la personne les a vues, `rattache` : ce que la banque y rattachait ;
--                `valeurs` : les colonnes à écrire (liste fermée) ; `supprimer` (paiement) : la fiche en trop, que rien ne prouve ;
--   reponses   : [{ entite_id, cle, empreinte, reponse, jusqua, motif }]
-- }
-- Avec les droits de la personne : les politiques des tables décident de ce qu'elle peut verrouiller et écrire.
create or replace function compta_repondre(p_reponse jsonb) returns jsonb language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  x jsonb;
  v jsonb;
  w jsonb;
  k text;
  v_cible text;
  v_id uuid;
  v_ajoute numeric;
  p paiements;
  n reservations_nets;
  s record;
  v_nets jsonb := '[]'::jsonb;
begin
  if jsonb_typeof(p_reponse) is distinct from 'object' or jsonb_array_length(coalesce(p_reponse -> 'mouvements', '[]')) > 10
     or jsonb_array_length(coalesce(p_reponse -> 'fiches', '[]')) > 60 or jsonb_array_length(coalesce(p_reponse -> 'reponses', '[]')) > 60 then
    raise exception 'Réponse invalide' using errcode = '22023';
  end if;
  for x in select y from jsonb_array_elements(coalesce(p_reponse -> 'mouvements', '[]')) y order by y ->> 'id' loop
    -- Une part ne s'ajoute qu'à une fiche décrite dans la même réponse : sinon elle échapperait à la comparaison.
    if exists (select 1 from jsonb_array_elements(x -> 'parts') q where not exists (select 1 from jsonb_array_elements(coalesce(p_reponse -> 'fiches', '[]')) f where f ->> 'cle' = (q ->> 'cible') || ':' || (q ->> 'cible_id'))) then
      raise exception 'Réponse invalide' using errcode = '22023';
    end if;
    perform banque_redecouper((x ->> 'id')::uuid, x -> 'vu', x -> 'parts');
  end loop;

  for x in select y from jsonb_array_elements(coalesce(p_reponse -> 'fiches', '[]')) y order by y ->> 'cle' loop
    v_cible := split_part(x ->> 'cle', ':', 1);
    v_id := split_part(x ->> 'cle', ':', 2)::uuid;
    v := x -> 'vu';
    w := case when jsonb_typeof(x -> 'valeurs') = 'object' then x -> 'valeurs' else '{}'::jsonb end;
    select coalesce(sum(round((q ->> 'montant')::numeric, 2)), 0) into v_ajoute
      from jsonb_array_elements(coalesce(p_reponse -> 'mouvements', '[]')) y cross join jsonb_array_elements(y -> 'parts') q where (q ->> 'cible') || ':' || (q ->> 'cible_id') = x ->> 'cle';

    if v_cible = 'paiement' then
      for k in select jsonb_object_keys(w) loop if k <> 'moyen' then raise exception 'Colonne refusée : %', k using errcode = '22023'; end if; end loop;
      select * into p from paiements where id = v_id for update;
      if not found or p.montant is distinct from (v ->> 'montant')::numeric or p.date is distinct from (v ->> 'date')::date or coalesce(p.moyen, '') <> coalesce(v ->> 'moyen', '')
         or p.dossier_id is distinct from (v ->> 'dossier_id')::uuid or coalesce(banque_rattache('paiement', p.id), -1) - v_ajoute is distinct from (x ->> 'rattache')::numeric then
        raise exception 'compta_change' using errcode = 'P0001';
      end if;
      if coalesce((x ->> 'supprimer')::boolean, false) then
        -- Retirer un versement noté deux fois : l'autre est encore là (une fiche de la même réponse, comparée aussi), et la banque ne prouve pas celui-ci.
        if banque_rattache('paiement', p.id) <> 0 or not exists (select 1 from jsonb_array_elements(p_reponse -> 'fiches') f where f ->> 'cle' like 'paiement:%' and f ->> 'cle' <> x ->> 'cle' and not coalesce((f ->> 'supprimer')::boolean, false)
             and (f -> 'vu' ->> 'montant')::numeric = p.montant and f -> 'vu' ->> 'dossier_id' = p.dossier_id::text) then
          raise exception 'compta_change' using errcode = 'P0001';
        end if;
        delete from paiements where id = p.id;
        if not found then raise exception 'Droit « paiements.ecrire » manquant' using errcode = '42501'; end if;
      elsif w ? 'moyen' then
        update paiements set moyen = w ->> 'moyen' where id = p.id;
      end if;

    elsif v_cible in ('commission', 'net') then
      select * into n from reservations_nets where id = v_id for update;
      if not found or coalesce(banque_rattache(v_cible, n.id), -1) - v_ajoute is distinct from (x ->> 'rattache')::numeric then raise exception 'compta_change' using errcode = 'P0001'; end if;
      if v_cible = 'commission' then
        for k in select jsonb_object_keys(w) loop
          if k not in ('commission_prevue', 'commission_recue', 'commission_recue_le', 'commission_partielle_le', 'commission_recue_moyen', 'commission_ecart_motif', 'commission_ecart_note') then raise exception 'Colonne refusée : %', k using errcode = '22023'; end if;
        end loop;
        if n.commission_prevue is distinct from (v ->> 'commission_prevue')::numeric or n.commission_recue is distinct from (v ->> 'commission_recue')::numeric
           or n.commission_recue_le is distinct from (v ->> 'commission_recue_le')::date or n.commission_partielle_le is distinct from (v ->> 'commission_partielle_le')::date
           or coalesce(n.commission_recue_moyen, '') <> coalesce(v ->> 'commission_recue_moyen', '') then
          raise exception 'compta_change' using errcode = 'P0001';
        end if;
        -- Annuler une réception que la banque prouve laisserait la preuve sans rien en face.
        if w ? 'commission_recue' and w ->> 'commission_recue' is null and banque_rattache('commission', n.id) <> 0 then raise exception 'compta_change' using errcode = 'P0001'; end if;
        if w <> '{}'::jsonb then
          update reservations_nets set
            commission_prevue = case when w ? 'commission_prevue' then (w ->> 'commission_prevue')::numeric else commission_prevue end,
            commission_recue = case when w ? 'commission_recue' then (w ->> 'commission_recue')::numeric else commission_recue end,
            commission_recue_le = case when w ? 'commission_recue_le' then (w ->> 'commission_recue_le')::date else commission_recue_le end,
            commission_partielle_le = case when w ? 'commission_partielle_le' then (w ->> 'commission_partielle_le')::date else commission_partielle_le end,
            commission_recue_moyen = case when w ? 'commission_recue_moyen' then w ->> 'commission_recue_moyen' else commission_recue_moyen end,
            commission_ecart_motif = case when w ? 'commission_ecart_motif' then w ->> 'commission_ecart_motif' else commission_ecart_motif end,
            commission_ecart_note = case when w ? 'commission_ecart_note' then w ->> 'commission_ecart_note' else commission_ecart_note end
           where id = n.id returning * into n;
        end if;
      else
        for k in select jsonb_object_keys(w) loop if k <> 'paye_moyen' then raise exception 'Colonne refusée : %', k using errcode = '22023'; end if; end loop;
        if n.net_prevu is distinct from (v ->> 'net_prevu')::numeric or n.net_paye is distinct from (v ->> 'net_paye')::numeric or n.paye_le is distinct from (v ->> 'paye_le')::date or coalesce(n.paye_moyen, '') <> coalesce(v ->> 'paye_moyen', '') then
          raise exception 'compta_change' using errcode = 'P0001';
        end if;
        if w ? 'paye_moyen' then
          -- Un seul versement, que la banque ne prouve pas : son moyen se corrige, son montant et sa date restent.
          if banque_rattache('net', n.id) <> 0 or jsonb_array_length(case when jsonb_typeof(n.paye_versements) = 'array' then n.paye_versements else '[]'::jsonb end) > 1 then raise exception 'compta_change' using errcode = 'P0001'; end if;
          update reservations_nets set paye_moyen = w ->> 'paye_moyen',
            paye_versements = case when jsonb_typeof(paye_versements) = 'array' and jsonb_array_length(paye_versements) = 1 then jsonb_set(paye_versements, '{0,moyen}', w -> 'paye_moyen') else paye_versements end
           where id = n.id returning * into n;
        end if;
        -- Le paiement était déjà noté à la main : la sortie qu'on vient de rattacher EST ce paiement (migration 255).
        if v_ajoute > 0 then
          for s in select t.rapprochement from nets_sorties_a_trancher(n.reservation_id) t where t.mouvement in (select (y ->> 'id')::uuid from jsonb_array_elements(p_reponse -> 'mouvements') y) loop
            select * into n from nets_trancher_sorties(n.reservation_id, n.net_paye, true, s.rapprochement);
          end loop;
        end if;
      end if;
      v_nets := v_nets || jsonb_build_array(to_jsonb(n));
    else
      raise exception 'Réponse invalide' using errcode = '22023';
    end if;
  end loop;

  for x in select y from jsonb_array_elements(coalesce(p_reponse -> 'reponses', '[]')) y order by y ->> 'cle' loop
    insert into comptabilite_reponses (entite_id, cle, empreinte, reponse, jusqua, motif)
    values ((x ->> 'entite_id')::uuid, x ->> 'cle', x ->> 'empreinte', x ->> 'reponse', (x ->> 'jusqua')::date, left(coalesce(x ->> 'motif', ''), 300))
    on conflict (entite_id, cle) do update set empreinte = excluded.empreinte, reponse = excluded.reponse, jusqua = excluded.jusqua, motif = excluded.motif;
  end loop;
  return jsonb_build_object('nets', v_nets);
end
$$;
revoke all on function compta_repondre(jsonb) from public, anon;
grant execute on function compta_repondre(jsonb) to authenticated;

commit;
