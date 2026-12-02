-- Gestion : migration 240, profils : adresse et identifiant non modifiables par l'écran.
-- Retour en arrière : retour-240-profils-adresse.sql. Idempotente : la rejouer ne change rien.
--
-- profils.user_id et profils.email recopient le compte d'authentification. Aucun écran ne les modifie : ils sont écrits à la création du
-- compte (creer_profil) et par la fonction « invitation », avec la clé de service. La base le garantit maintenant de deux façons :
--   * proteger_profil (définition de la migration 42, reprise telle quelle) garde aussi ces deux colonnes pour tout compte connecté ;
--   * le rôle authenticated n'a plus le droit « update » sur ces deux colonnes. Il le garde sur toutes les autres colonnes d'aujourd'hui
--     (la sécurité par ligne et les déclencheurs décident toujours). Une colonne ajoutée plus tard à profils et modifiée par l'écran
--     demande son propre « grant update (colonne) on profils to authenticated ».
-- Aucune ligne n'est modifiée.

begin;

do $$
begin
  if to_regprocedure('public.proteger_profil()') is null or to_regprocedure('public.est_plateforme()') is null
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'profils' and column_name = 'plateforme')
     or not exists (select 1 from pg_trigger where tgrelid = to_regclass('public.profils') and tgname = 'proteger_profil' and not tgisinternal) then
    raise exception 'migration 240 : jouer d''abord la migration 42';
  end if;
end
$$;

create or replace function proteger_profil() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  -- L'adresse et l'identifiant suivent le compte d'authentification : jamais modifiés par un compte connecté, éditeur compris.
  -- Sans connexion (clé de service, SQL de maintenance) ou depuis un autre déclencheur : autorisé.
  if (new.email is distinct from old.email or new.user_id is distinct from old.user_id) and auth.uid() is not null and pg_trigger_depth() <= 1 then
    raise exception 'Adresse et identifiant d''un compte non modifiables' using errcode = '42501';
  end if;
  -- Sans connexion (éditeur SQL de Supabase, clé de service), éditeur, ou mise à jour faite par un autre déclencheur : autorisé.
  -- Un compte déjà rattaché ne change jamais d'organisation, même avec la clé de service ou par un déclencheur : seul l'éditeur connecté
  -- le peut. Une fonction serveur trompée (invitation d'une adresse d'un autre client) ne déplace donc pas un compte (revue de sécurité, 17.11.2026).
  -- Un compte sans organisation reçoit la sienne (creer_organisation, controler_membre, invitation).
  if old.organisation_id is not null and new.organisation_id is distinct from old.organisation_id and not est_plateforme() then
    raise exception 'Organisation d''un compte non modifiable' using errcode = '42501';
  end if;
  if auth.uid() is null or est_plateforme() or pg_trigger_depth() > 1 then
    if new.plateforme is distinct from old.plateforme and auth.uid() is not null and not est_plateforme() then raise exception 'Statut d''éditeur non modifiable' using errcode = '42501'; end if;
    return new;
  end if;
  if new.plateforme is distinct from old.plateforme then raise exception 'Statut d''éditeur non modifiable' using errcode = '42501'; end if;
  if new.organisation_id is distinct from old.organisation_id then raise exception 'Organisation d''un compte non modifiable' using errcode = '42501'; end if;
  return new;
end
$$;

-- Un droit sur la table entière couvre toutes ses colonnes : il est retiré, puis rendu colonne par colonne.
revoke update on profils from authenticated;
do $$
declare
  colonnes text;
begin
  select string_agg(quote_ident(column_name), ', ' order by ordinal_position) into colonnes
  from information_schema.columns
  where table_schema = 'public' and table_name = 'profils' and column_name not in ('email', 'user_id') and is_generated = 'NEVER';
  execute format('grant update (%s) on profils to authenticated', colonnes);
  if has_column_privilege('authenticated', 'public.profils', 'email', 'update') or has_column_privilege('authenticated', 'public.profils', 'user_id', 'update') then
    raise exception 'migration 240 : authenticated garde un droit de modification sur l''adresse ou l''identifiant';
  end if;
end
$$;

commit;
