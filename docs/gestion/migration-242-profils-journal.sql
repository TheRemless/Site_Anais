-- Gestion : migration 242, profils : journal et alertes des comptes.
-- Retour en arrière : retour-242-profils-journal.sql. Idempotente : la rejouer ne change rien. Après la 240.
--
--   * suivre_profil : une ligne au journal pour chaque changement de super_admin, actif, plateforme (avant et après) ou email (le fait seul) ;
--   * alerter_compte : une notification « compte.acces_modifie » à l'éditeur et aux administrateurs de l'organisation, sauf la personne qui
--     agit. Appelée par suivre_profil et par la fonction « invitation » (lien de mot de passe créé pour une autre personne) ;
--   * notification_canal_actif (définition de la migration 178) : pour la catégorie « compte », la notification va toujours au centre, et seul
--     le choix de la personne elle-même règle les autres canaux ;
--   * proteger_profil (définition de la migration 240) : un compte éditeur ne se désactive pas et ne change pas d'administration depuis une
--     organisation. L'éditeur garde la main sur son compte ;
--   * garder_une_administration (définition de la migration 230) : vaut aussi pour un éditeur connecté et pour la suppression d'un compte ;
--   * le rôle authenticated n'a plus « update » que sur les colonnes envoyées par Administration, « Gérer l'accès » (views/admin.mjs) : nom,
--     actif, super_admin, langue. La langue et le rappel qu'une personne règle pour elle-même passent par des fonctions security definer
--     (definir_ma_langue, choisir_ma_langue, definir_rappel_h1). Une colonne que l'écran écrirait plus tard demande son propre grant.
-- Aucune ligne existante n'est modifiée.

begin;

do $$
begin
  if to_regprocedure('public.proteger_profil()') is null or to_regprocedure('public.garder_une_administration()') is null
     or pg_get_functiondef(to_regprocedure('public.proteger_profil()')) !~ 'new\.email is distinct from old\.email' then
    raise exception 'migration 242 : jouer d''abord les migrations 230 et 240';
  end if;
  if to_regprocedure('public.notifier(uuid,text,jsonb,jsonb,text,text)') is null or to_regclass('public.preferences_notifications') is null then
    raise exception 'migration 242 : jouer d''abord les migrations 177 et 178';
  end if;
end
$$;

create or replace function proteger_profil() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  -- Un compte éditeur ne se désactive pas et ne change pas d'administration depuis une organisation.
  if old.plateforme and (new.actif is distinct from old.actif or new.super_admin is distinct from old.super_admin) and auth.uid() is not null and pg_trigger_depth() <= 1 and not est_plateforme() then
    raise exception 'Compte de l''éditeur non modifiable' using errcode = '42501';
  end if;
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
  -- Tout compte connecté est concerné, éditeur compris, ainsi que la suppression d'un compte par le service d'authentification : deux
  -- administrateurs supprimés au même moment laissent toujours l'un des deux. Le SQL de maintenance garde la main.
  -- Le service d'authentification se reconnaît à son rôle de connexion : le propriétaire de auth.users, distinct de celui de cette fonction.
  if auth.uid() is null and not (tg_op = 'DELETE' and session_user <> current_user
    and session_user = (select tableowner from pg_catalog.pg_tables where schemaname = 'auth' and tablename = 'users')) then
    return coalesce(new, old);
  end if;
  perform 1 from organisations where id = org for update;
  if not exists (select 1 from profils p where p.organisation_id = org and p.super_admin and p.actif and p.user_id <> old.user_id) then
    raise exception 'derniere_administratrice' using errcode = '42501', hint = 'Donnez d''abord le rôle d''administration à une autre personne.';
  end if;
  return coalesce(new, old);
end
$$;

-- Un droit de table retiré emporte les droits de colonne : ils sont rendus sur les seules colonnes de l'écran.
revoke update on profils from authenticated;
grant update (nom, actif, super_admin, langue) on profils to authenticated;

-- Le type de notification (copie de _socle/notifications-catalogue.js, comparée par tests/gestion-notifications.test.js).
insert into notifications_types (type, categorie, urgence, push, email, fenetre, ttl, absence, groupe_type) values
  ('compte.acces_modifie', 'compte', 'urgente', true, true, 0, 86400, 0, false)
on conflict (type) do update set categorie = excluded.categorie, urgence = excluded.urgence, push = excluded.push, email = excluded.email,
  fenetre = excluded.fenetre, ttl = excluded.ttl, absence = excluded.absence, groupe_type = excluded.groupe_type;

-- Définition de la migration 178, avec la règle de la catégorie « compte ».
create or replace function notification_canal_actif(p_user uuid, p_org uuid, p_entite uuid, p_type text, p_canal text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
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
      -- Les alertes de compte ne se coupent ni pour un rôle ni pour l'organisation.
      and (t.categorie <> 'compte' or pn.portee = 'personne')
      and (pn.portee = 'organisation'
           or (pn.portee = 'personne' and pn.portee_id = p_user)
           or (pn.portee = 'role' and p_entite is not null
               and pn.portee_id in (select m.role_id from membres m where m.user_id = p_user and m.entite_id = p_entite)))
      and (pn.type = p_type or (pn.type is null and (pn.categorie is null or pn.categorie = t.categorie)))
      and (pn.canal is null or pn.canal = p_canal)
  )
  select coalesce(
    (select true from t where categorie = 'compte' and p_canal = 'centre'),
    (select actif from candidats order by niveau, precision, actif limit 1),
    (select case p_canal when 'centre' then true when 'push' then t.push when 'email' then t.email else false end from t),
    false)
$$;

-- Prévenir l'éditeur et les administrateurs de l'organisation, sauf les personnes de p_sauf. Le texte ne nomme personne : l'organisation au
-- centre, rien sur l'écran verrouillé. Une alerte qui échoue n'empêche jamais le geste (le journal, lui, est écrit dans la même transaction).
create or replace function alerter_compte(p_org uuid, p_evenement text, p_sauf uuid[] default '{}') returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_nom text;
  v_textes jsonb;
begin
  select nom into v_nom from organisations where id = p_org;
  if not found then return null; end if;
  v_textes := case p_evenement
    when 'promotion' then jsonb_build_object(
      'fr', jsonb_build_object('titre', 'Administration générale accordée', 'corps', v_nom || ' : une personne de plus administre toute l''organisation. Si ce n''est pas prévu, vérifiez les comptes dans Administration.'),
      'en', jsonb_build_object('titre', 'Full administration granted', 'corps', v_nom || ': one more person now manages the whole organisation. If you did not expect this, check the accounts in Administration.'))
    when 'desactivation' then jsonb_build_object(
      'fr', jsonb_build_object('titre', 'Compte désactivé', 'corps', v_nom || ' : un compte vient d''être désactivé. Si ce n''est pas prévu, vérifiez les comptes dans Administration.'),
      'en', jsonb_build_object('titre', 'Account deactivated', 'corps', v_nom || ': an account has just been deactivated. If you did not expect this, check the accounts in Administration.'))
    when 'reactivation' then jsonb_build_object(
      'fr', jsonb_build_object('titre', 'Compte réactivé', 'corps', v_nom || ' : un compte vient d''être réactivé. Si ce n''est pas prévu, vérifiez les comptes dans Administration.'),
      'en', jsonb_build_object('titre', 'Account reactivated', 'corps', v_nom || ': an account has just been reactivated. If you did not expect this, check the accounts in Administration.'))
    when 'lien' then jsonb_build_object(
      'fr', jsonb_build_object('titre', 'Lien de mot de passe créé', 'corps', v_nom || ' : un lien pour choisir un mot de passe a été créé pour une autre personne. Si ce n''est pas prévu, vérifiez les comptes dans Administration.'),
      'en', jsonb_build_object('titre', 'Password link created', 'corps', v_nom || ': a link to choose a password was created for someone else. If you did not expect this, check the accounts in Administration.'))
  end;
  if v_textes is null then raise exception 'événement de compte inconnu' using errcode = '22023'; end if;
  v_textes := jsonb_build_object(
    'fr', (v_textes -> 'fr') || jsonb_build_object('titre_push', v_textes -> 'fr' ->> 'titre', 'corps_push', 'Ouvrez Gestion pour vérifier.'),
    'en', (v_textes -> 'en') || jsonb_build_object('titre_push', v_textes -> 'en' ->> 'titre', 'corps_push', 'Open Gestion to check.'));
  return notifier(p_org, 'compte.acces_modifie',
    jsonb_build_object('plateforme', true, 'administrateurs', true, 'sauf', to_jsonb(array_remove(coalesce(p_sauf, '{}'), null))),
    jsonb_build_object('textes', v_textes, 'evenement', p_evenement, 'lien', '#/admin'));
exception when others then
  raise warning 'alerte de compte non envoyée (%)', sqlstate;
  return null;
end
$$;
revoke all on function alerter_compte(uuid, text, uuid[]) from public, anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then grant execute on function alerter_compte(uuid, text, uuid[]) to service_role; end if;
end
$$;

-- Le journal des comptes. journaliser() recopie les valeurs et range par entreprise : ici la ligne porte l'organisation (migration 42, lue par
-- son administration seule) et l'adresse n'y entre jamais, ni l'ancienne ni la nouvelle.
create or replace function suivre_profil() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_details jsonb := '{}';
  v_org uuid := coalesce(new.organisation_id, old.organisation_id);
begin
  if new.super_admin is distinct from old.super_admin then v_details := v_details || jsonb_build_object('super_admin', jsonb_build_object('avant', old.super_admin, 'apres', new.super_admin)); end if;
  if new.actif is distinct from old.actif then v_details := v_details || jsonb_build_object('actif', jsonb_build_object('avant', old.actif, 'apres', new.actif)); end if;
  if new.plateforme is distinct from old.plateforme then v_details := v_details || jsonb_build_object('plateforme', jsonb_build_object('avant', old.plateforme, 'apres', new.plateforme)); end if;
  if new.email is distinct from old.email then v_details := v_details || jsonb_build_object('email', 'modifié'); end if;
  insert into journal (entite_id, organisation_id, user_id, table_name, action, cible, libelle, details)
  values (null, v_org, auth.uid(), 'profils', 'update', new.user_id::text, coalesce(nullif(btrim(new.nom), ''), ''), v_details);
  if v_org is null then return null; end if;
  if new.super_admin and not old.super_admin then perform alerter_compte(v_org, 'promotion', array[auth.uid(), new.user_id]); end if;
  if old.actif and not new.actif then perform alerter_compte(v_org, 'desactivation', array[auth.uid(), new.user_id]); end if;
  if new.actif and not old.actif then perform alerter_compte(v_org, 'reactivation', array[auth.uid(), new.user_id]); end if;
  return null;
end
$$;
revoke all on function suivre_profil() from public, anon, authenticated;
drop trigger if exists suivre_profil on profils;
create trigger suivre_profil after update on profils for each row
  when (old.super_admin is distinct from new.super_admin or old.actif is distinct from new.actif or old.plateforme is distinct from new.plateforme or old.email is distinct from new.email)
  execute function suivre_profil();

commit;
