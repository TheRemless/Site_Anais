-- Retour en arrière de la migration 244 : les définitions de la 242 reviennent (suivre_profil, alerter_compte, garder_une_administration), les
-- heures de silence de l'organisation valent de nouveau pour les alertes de compte. Les lignes du journal et les notifications restent.
-- La fonction « invitation » de la 244 marche encore : son alerte porte un paramètre de plus, refusé ; elle rend ses liens sans alerte.
begin;

do $do$
declare
  g record;
  def text;
begin
  for g in select * from (values
    ('journaliser()', '(select nom from profils where user_id', '(select email from profils where user_id'),
    ('notifier(uuid,text,jsonb,jsonb,text,text)', 'notification_fin_silence_type(d.user_id, v_org_pref, v_prevu, t.urgence, p_type)', 'notification_fin_silence(d.user_id, v_org_pref, v_prevu, t.urgence)'),
    ('notifications_distribuees(jsonb)', 'prevu_le = notification_fin_silence_type(e.user_id', 'prevu_le = notification_fin_silence(e.user_id'),
    ('notifications_distribuees(jsonb)', 'now() + make_interval(mins => e.tentatives), n.urgence, n.type)', 'now() + make_interval(mins => e.tentatives), n.urgence)')) v(fn, ancre, greffe)
  loop
    def := pg_get_functiondef(to_regprocedure(g.fn));
    continue when def is null or position(g.ancre in def) = 0;
    execute replace(def, g.ancre, g.greffe);
  end loop;
end
$do$;
drop function if exists notification_fin_silence_type(uuid, uuid, timestamptz, text, text);

drop trigger if exists suivre_acces on membres;
drop trigger if exists suivre_role on roles;
drop function if exists suivre_acces();
drop function if exists suivre_role();
drop function if exists permissions_sensibles(boolean);
drop trigger if exists suivre_profil_suppression on profils;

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

drop function if exists alerter_compte(uuid, text, uuid[], uuid);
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

commit;
