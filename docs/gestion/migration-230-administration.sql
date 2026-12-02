-- Gestion : migration 230, administration d'une agence sans aide (lot Administration, audit du 29.11.2026, MR-13 et MR-16).
-- Retour en arrière : retour-230-administration.sql. Idempotente : la rejouer ne change rien.
--
-- Ce que la migration crée :
--   * creer_entreprise(nom, code, réglages, rôles, catalogue, clé) : l'administration d'une organisation crée une entreprise d'un seul
--     geste, dans une transaction (entreprise, réglages, rôles, catalogue d'exemple). Avant, le navigateur écrivait ces lignes une par une :
--     une coupure au milieu laissait une entreprise sans rôle. La clé d'envoi rend le geste idempotent : un double clic, une touche Entrée
--     répétée ou un renvoi après une coupure rendent la même entreprise, jamais une seconde ;
--   * garder_une_administration : un compte connecté (même administrateur) ne peut plus retirer le rôle d'administration ni désactiver
--     le dernier compte qui administre son organisation, le sien compris. L'éditeur et le SQL sans connexion gardent la main ;
--   * invitations_en_attente() : les comptes de l'organisation qui ne se sont jamais connectés, avec la date du dernier lien envoyé et sa fin
--     de validité (écrite par la fonction « invitation » dans le journal). Lisible par l'administration de l'organisation seule.
-- Rien n'est écrit dans les données existantes : Zwald garde ses entreprises, ses comptes et ses droits tels quels.

begin;

-- 0. Prérequis (R398-15) : organisations (42), éditeur du logiciel (42), journal par organisation (42), permissions connues (3 et 200).
do $$
begin
  if to_regprocedure('public.mon_organisation()') is null or to_regprocedure('public.est_super_admin()') is null
     or to_regprocedure('public.est_plateforme()') is null or to_regprocedure('public.toutes_permissions()') is null
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'journal' and column_name = 'organisation_id') then
    raise exception 'migration 230 : jouer d''abord les migrations 42 (organisations) et suivantes';
  end if;
end
$$;

-- 1. Créer une entreprise d'un seul geste.
create or replace function creer_entreprise(
  p_nom text,
  p_slug text,
  p_reglages jsonb,
  p_roles jsonb,
  p_catalogue jsonb default '[]'::jsonb,
  p_cle uuid default null
) returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare
  org uuid := mon_organisation();
  e uuid;
  r jsonb;
  c jsonb;
  i integer := 0;
  premier boolean;
begin
  -- L'organisation vient de l'identité de l'appelant, jamais d'un paramètre.
  if not est_super_admin() or org is null then raise exception 'Réservé à l''administration de l''organisation' using errcode = '42501'; end if;
  -- Verrou sur l'organisation : deux envois simultanés (double clic, deux onglets) passent l'un après l'autre.
  perform 1 from organisations where id = org for update;
  if p_cle is not null then
    select j.cible::uuid into e from journal j
    where j.organisation_id = org and j.table_name = 'entites' and j.action = 'creer_entreprise' and j.details->>'cle' = p_cle::text
    order by j.id desc limit 1;
    if e is not null and exists (select 1 from entites where id = e and organisation_id = org) then return e; end if;
  end if;
  if length(trim(coalesce(p_nom, ''))) not between 1 and 120 then raise exception 'Nom d''entreprise invalide' using errcode = '22023'; end if;
  -- R398-07 : un nom s'imprime sur les devis. Ni caractère de contrôle, de direction ou de largeur nulle, au moins un caractère visible,
  -- et pas deux entreprises du même nom dans l'organisation (sans tenir compte de la casse ni des espaces autour).
  if p_nom ~ '[\x01-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]' or btrim(p_nom) !~ '[^[:space:]]' then raise exception 'nom_invalide' using errcode = '22023'; end if;
  if exists (select 1 from entites where organisation_id = org and lower(btrim(nom)) = lower(btrim(p_nom))) then raise exception 'nom_pris' using errcode = '23505'; end if;
  if coalesce(p_slug, '') !~ '^[a-z0-9][a-z0-9-]{0,39}$' then raise exception 'Code court invalide' using errcode = '22023'; end if;
  if exists (select 1 from entites where organisation_id = org and slug = p_slug) then raise exception 'code_pris' using errcode = '23505'; end if;
  if jsonb_typeof(p_reglages) is distinct from 'object' or octet_length(p_reglages::text) > 200000 then raise exception 'Réglages invalides' using errcode = '22023'; end if;
  -- R398-08 : la devise (code de trois lettres) et la façon de travailler sont lues, pas seulement stockées.
  if coalesce(p_reglages->>'devise', '') !~ '^[A-Z]{3}$' then raise exception 'devise_invalide' using errcode = '22023'; end if;
  -- La façon de travailler : un mot court en minuscules. La liste n'est pas écrite ici (garde-fou G2 : aucun nom d'entreprise en dur) ;
  -- une valeur inconnue est lue comme « sur mesure » par l'outil (modules.mjs, fonctionnementDe) et n'ouvre aucun écran de plus.
  if coalesce(p_reglages->>'fonctionnement', 'sur_mesure') !~ '^[a-z_]{1,30}$' then raise exception 'fonctionnement_invalide' using errcode = '22023'; end if;
  if jsonb_typeof(p_roles) is distinct from 'array' or jsonb_array_length(p_roles) not between 1 and 10 then raise exception 'Rôles invalides' using errcode = '22023'; end if;
  if jsonb_typeof(coalesce(p_catalogue, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_catalogue, '[]'::jsonb)) > 100 then raise exception 'Catalogue invalide' using errcode = '22023'; end if;
  if not coalesce((p_roles->0->>'tous_droits')::boolean, false) then raise exception 'Le premier rôle doit être l''Administrateur' using errcode = '22023'; end if;

  insert into entites (nom, slug, actif, ordre, organisation_id)
  values (trim(p_nom), p_slug, true, coalesce((select max(ordre) from entites where organisation_id = org), 0) + 1, org)
  returning id into e;
  insert into reglages (entite_id, valeur) values (e, p_reglages);

  for r in select * from jsonb_array_elements(p_roles) loop
    i := i + 1;
    premier := i = 1;
    if length(coalesce(r->>'nom', '')) not between 1 and 80
      or coalesce(r->>'portee', '') not in ('toute', 'mes_dossiers')
      or jsonb_typeof(r->'permissions') is distinct from 'array' then
      raise exception 'Rôle invalide : %', coalesce(r->>'nom', '?') using errcode = '22023';
    end if;
    -- Seul le premier rôle a tous les droits (calculés) ; les autres ne portent que des permissions connues.
    if not premier and (coalesce((r->>'tous_droits')::boolean, false) or not (array(select jsonb_array_elements_text(r->'permissions')) <@ toutes_permissions())) then
      raise exception 'Rôle invalide : %', r->>'nom' using errcode = '22023';
    end if;
    insert into roles (entite_id, nom, description, portee, permissions, systeme, tous_droits)
    -- Le premier rôle a tous les droits par calcul (tous_droits) : sa liste reste vide (R398-08), rien d'arbitraire n'y entre.
    values (e, r->>'nom', left(coalesce(r->>'description', ''), 300), r->>'portee', case when premier then '{}'::text[] else array(select jsonb_array_elements_text(r->'permissions')) end, true, premier);
  end loop;

  i := 0;
  for c in select * from jsonb_array_elements(coalesce(p_catalogue, '[]'::jsonb)) loop
    i := i + 1;
    if coalesce(c->>'kind', '') not in ('formule', 'region', 'supplement') or length(coalesce(c->>'libelle', '')) not between 1 and 200 then
      raise exception 'Ligne de catalogue invalide' using errcode = '22023';
    end if;
    insert into catalogue (entite_id, kind, libelle, intro, puces, prix, ordre)
    values (e, c->>'kind', c->>'libelle', left(coalesce(c->>'intro', ''), 300),
      case when jsonb_typeof(c->'puces') = 'array' then c->'puces' else '[]'::jsonb end,
      nullif(c->>'prix', '')::numeric, i);
  end loop;

  insert into journal (entite_id, organisation_id, user_id, table_name, action, cible, libelle, details)
  values (null, org, auth.uid(), 'entites', 'creer_entreprise', e::text, trim(p_nom),
    jsonb_build_object('cle', p_cle, 'fonctionnement', p_reglages->>'fonctionnement', 'devise', p_reglages->>'devise'));
  return e;
end
$$;
revoke all on function creer_entreprise(text, text, jsonb, jsonb, jsonb, uuid) from public, anon;
grant execute on function creer_entreprise(text, text, jsonb, jsonb, jsonb, uuid) to authenticated;

-- 2. Toujours au moins un compte qui administre l'organisation.
create or replace function garder_une_administration() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  org uuid := old.organisation_id;
begin
  if org is null or not (old.super_admin and old.actif) then return coalesce(new, old); end if;
  if tg_op = 'UPDATE' and new.super_admin and new.actif and new.organisation_id is not distinct from org then return new; end if;
  -- SQL sans connexion (clé de service : la fonction « invitation » vérifie elle-même avant de supprimer) et éditeur : autorisés.
  if auth.uid() is null or est_plateforme() then return coalesce(new, old); end if;
  perform 1 from organisations where id = org for update;
  if not exists (select 1 from profils p where p.organisation_id = org and p.super_admin and p.actif and p.user_id <> old.user_id) then
    raise exception 'derniere_administratrice' using errcode = '42501', hint = 'Donnez d''abord le rôle d''administration à une autre personne.';
  end if;
  return coalesce(new, old);
end
$$;
revoke all on function garder_une_administration() from public, anon, authenticated;
drop trigger if exists garder_une_administration on profils;
create trigger garder_une_administration before update of super_admin, actif or delete on profils
  for each row execute function garder_une_administration();

-- 3. Invitations en attente : comptes jamais connectés, dernier lien et fin de validité (journal de la fonction « invitation »).
-- auth.users est lu en JSON : la colonne last_sign_in_at existe sur Supabase, pas forcément sur une base d'essai.
create or replace function invitations_en_attente() returns table (user_id uuid, envoye_le timestamptz, expire_le timestamptz)
language sql stable security definer set search_path = public, pg_temp as $$
  select p.user_id,
    coalesce((select max(j.created_at) from journal j where j.organisation_id = p.organisation_id and j.table_name = 'comptes' and j.action in ('invite', 'lien_mot_de_passe') and j.cible = p.user_id::text), u.created_at),
    (select (j.details->>'expire_le')::timestamptz from journal j where j.organisation_id = p.organisation_id and j.table_name = 'comptes' and j.action in ('invite', 'lien_mot_de_passe') and j.cible = p.user_id::text and j.details ? 'expire_le' order by j.id desc limit 1)
  from profils p join auth.users u on u.id = p.user_id
  where est_super_admin() and p.organisation_id = mon_organisation() and nullif(to_jsonb(u)->>'last_sign_in_at', '') is null
$$;
revoke all on function invitations_en_attente() from public, anon;
grant execute on function invitations_en_attente() to authenticated;

-- 4. Index des deux lectures du journal (R398-06) : sans eux, chaque compte en attente et chaque création balaient tout le journal.
create index if not exists journal_comptes_cible on journal (organisation_id, cible) where table_name = 'comptes';
create index if not exists journal_cle_entreprise on journal (organisation_id, (details->>'cle')) where action = 'creer_entreprise';

commit;
