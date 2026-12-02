-- Retour en arrière de la migration 242 : proteger_profil et les droits de colonne reviennent à la 240, garder_une_administration à la 230 et
-- notification_canal_actif à la 178 ; le suivi des comptes s'arrête. Les lignes du journal restent. Les notifications déjà écrites aussi, avec
-- leur type ; sans elles, le type est retiré. La fonction « invitation » marche encore : sans alerter_compte, elle rend ses liens sans alerte.
begin;

drop trigger if exists suivre_profil on profils;
drop function if exists suivre_profil();
drop function if exists alerter_compte(uuid, text, uuid[]);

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

create or replace function notification_canal_actif(p_user uuid, p_org uuid, p_entite uuid, p_type text, p_canal text) returns boolean
language sql stable security definer set search_path = public as $$
  with t as (select categorie, push, email from notifications_types where type = p_type),
  candidats as (
    select pn.actif,
           case pn.portee when 'personne' then 1 when 'role' then 2 else 3 end as niveau,
           case when pn.type is not null and pn.canal is not null then 1
                when pn.type is not null then 2
                when pn.categorie is not null and pn.canal is not null then 3
                when pn.categorie is not null then 4
                when pn.canal is not null then 5
                else 6 end as precision
    from preferences_notifications pn cross join t
    where pn.organisation_id = p_org and pn.actif is not null
      and (pn.portee = 'organisation'
           or (pn.portee = 'personne' and pn.portee_id = p_user)
           or (pn.portee = 'role' and p_entite is not null
               and pn.portee_id in (select m.role_id from membres m where m.user_id = p_user and m.entite_id = p_entite)))
      and (pn.type = p_type or (pn.type is null and (pn.categorie is null or pn.categorie = t.categorie)))
      and (pn.canal is null or pn.canal = p_canal)
  )
  select coalesce(
    (select actif from candidats order by niveau, precision, actif limit 1),
    (select case p_canal when 'centre' then true when 'push' then t.push when 'email' then t.email else false end from t),
    false)
$$;

delete from notifications_types t where t.type = 'compte.acces_modifie' and not exists (select 1 from notifications n where n.type = t.type);

commit;
