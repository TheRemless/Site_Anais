-- Gestion : migration 244, profils : alertes des comptes, suite de la 242.
-- Retour en arrière : retour-244-profils-alertes.sql. Idempotente : la rejouer ne change rien.
--
--   * suivre_profil (242) suit aussi la suppression d'un profil, quelle que soit la voie ;
--   * alerter_compte (242) : quatre événements de plus (administration retirée, compte supprimé, tous les droits accordés, second facteur
--     retiré ; ce dernier n'est encore émis par rien), la personne dont
--     l'administration est retirée est prévenue elle aussi, et un même événement sur un même compte ne prévient qu'une fois par tranche de dix
--     minutes. p_compte : le compte concerné. L'appel de la fonction « invitation » d'avant (trois paramètres nommés) marche encore ;
--   * suivre_tous_droits : un accès « tous droits » donné ou transféré à une personne, ou un rôle qui le devient, alerte l'administration ;
--   * journaliser() : les nouvelles lignes d'accès portent le nom de la personne, plus son adresse (greffe) ;
--   * notification_fin_silence_type : pour la catégorie « compte », seule la plage de silence de la personne compte, jamais celle de
--     l'organisation. notifier() et notifications_distribuees() l'appellent (greffe dans leur définition en place) ;
--   * garder_une_administration (242) : deux gestes croisés ne se bloquent plus, le second renonce au bout d'une demi-seconde.
-- Aucune ligne existante n'est modifiée.

begin;

do $$
begin
  if to_regprocedure('public.suivre_profil()') is null or to_regprocedure('public.alerter_compte(uuid,text,uuid[])') is null and to_regprocedure('public.alerter_compte(uuid,text,uuid[],uuid)') is null then
    raise exception 'migration 244 : jouer d''abord la migration 242';
  end if;
end
$$;

create or replace function garder_une_administration() returns trigger language plpgsql security definer set search_path = public, pg_temp set lock_timeout = '500ms' as $$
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
  -- Un geste à la fois par organisation. Deux gestes croisés (chacun vise le compte de l'autre) se bloqueraient l'un l'autre : le second
  -- renonce vite, sans rien écrire, et le premier finit, alerte comprise.
  begin
    perform 1 from organisations where id = org for no key update;
  exception when lock_not_available then
    raise exception 'geste_simultane' using errcode = '55P03', hint = 'Un autre changement de compte est en cours. Réessayez.';
  end;
  if not exists (select 1 from profils p where p.organisation_id = org and p.super_admin and p.actif and p.user_id <> old.user_id) then
    raise exception 'derniere_administratrice' using errcode = '42501', hint = 'Donnez d''abord le rôle d''administration à une autre personne.';
  end if;
  return coalesce(new, old);
end
$$;

drop function if exists alerter_compte(uuid, text, uuid[]);
create or replace function alerter_compte(p_org uuid, p_evenement text, p_sauf uuid[] default '{}', p_compte uuid default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_nom text;
  v_textes jsonb;
  v_cible jsonb;
  -- « …_personne » : le même événement dit à la personne concernée (p_compte) et à elle seule, avec un lien qu'elle peut ouvrir.
  v_personne boolean := p_evenement like '%\_personne';
  v_cle text;
  -- Un instant, pas un jour : les tranches de dix minutes se comptent en temps absolu, le fuseau n'y change rien.
  v_instant timestamptz := now();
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
    when 'retrait' then jsonb_build_object(
      'fr', jsonb_build_object('titre', 'Administration générale retirée', 'corps', v_nom || ' : une personne n''administre plus l''organisation. Si ce n''est pas prévu, vérifiez les comptes dans Administration.'),
      'en', jsonb_build_object('titre', 'Full administration removed', 'corps', v_nom || ': one person no longer manages the organisation. If you did not expect this, check the accounts in Administration.'))
    when 'suppression' then jsonb_build_object(
      'fr', jsonb_build_object('titre', 'Compte supprimé', 'corps', v_nom || ' : un compte vient d''être supprimé. Si ce n''est pas prévu, vérifiez les comptes dans Administration.'),
      'en', jsonb_build_object('titre', 'Account deleted', 'corps', v_nom || ': an account has just been deleted. If you did not expect this, check the accounts in Administration.'))
    when 'tous_droits' then jsonb_build_object(
      'fr', jsonb_build_object('titre', 'Tous les droits accordés', 'corps', v_nom || ' : un compte a reçu tous les droits dans une entreprise. Si ce n''est pas prévu, vérifiez les comptes dans Administration.'),
      'en', jsonb_build_object('titre', 'All rights granted', 'corps', v_nom || ': an account was given all rights in a company. If you did not expect this, check the accounts in Administration.'))
    when 'retrait_personne' then jsonb_build_object(
      'fr', jsonb_build_object('titre', 'Votre administration a été retirée', 'corps', v_nom || ' : vous n''administrez plus l''organisation. Si ce n''est pas prévu, parlez-en à une personne qui l''administre ou à l''éditeur de l''outil.'),
      'en', jsonb_build_object('titre', 'Your administration was removed', 'corps', v_nom || ': you no longer manage the organisation. If you did not expect this, ask someone who manages it or the software publisher.'))
    when 'second_facteur' then jsonb_build_object(
      'fr', jsonb_build_object('titre', 'Second facteur retiré', 'corps', v_nom || ' : le second facteur de connexion d''un compte vient d''être retiré. Si ce n''est pas prévu, vérifiez les comptes dans Administration.'),
      'en', jsonb_build_object('titre', 'Second factor removed', 'corps', v_nom || ': the second sign-in factor of an account has just been removed. If you did not expect this, check the accounts in Administration.'))
    when 'second_facteur_personne' then jsonb_build_object(
      'fr', jsonb_build_object('titre', 'Votre second facteur a été retiré', 'corps', v_nom || ' : une autre personne a retiré le second facteur de connexion de votre compte. Si ce n''est pas prévu, changez votre mot de passe et parlez-en à l''éditeur de l''outil.'),
      'en', jsonb_build_object('titre', 'Your second factor was removed', 'corps', v_nom || ': someone else removed the second sign-in factor of your account. If you did not expect this, change your password and tell the software publisher.'))
  end;
  if v_textes is null then raise exception 'événement de compte inconnu' using errcode = '22023'; end if;
  v_textes := jsonb_build_object(
    'fr', (v_textes -> 'fr') || jsonb_build_object('titre_push', v_textes -> 'fr' ->> 'titre', 'corps_push', 'Ouvrez Gestion pour vérifier.'),
    'en', (v_textes -> 'en') || jsonb_build_object('titre_push', v_textes -> 'en' ->> 'titre', 'corps_push', 'Open Gestion to check.'));
  v_cible := case when v_personne then jsonb_build_object('personnes', jsonb_build_array(p_compte))
    else jsonb_build_object('plateforme', true, 'administrateurs', true, 'sauf', to_jsonb(array_remove(coalesce(p_sauf, '{}'), null))) end;
  -- Une alerte au plus par personne prévenue pour un même événement sur un même compte, par tranche de dix minutes. Le journal garde tout.
  v_cle := p_org || ':' || p_evenement || ':' || md5(p_compte::text) || ':' || floor(extract(epoch from v_instant) / 600)::bigint;
  -- Un destinataire supprimé au même moment fait échouer l'écriture pour tous : on recommence sans lui.
  for essai in 1..3 loop
    begin
      return notifier(p_org, 'compte.acces_modifie', v_cible,
        jsonb_build_object('textes', v_textes, 'evenement', p_evenement, 'lien', case when v_personne then '#/' else '#/admin' end), v_cle);
    exception when foreign_key_violation then
      if essai = 3 then raise; end if;
    end;
  end loop;
  return null;
exception when others then
  raise warning 'alerte de compte non envoyée (%)', sqlstate;
  return null;
end
$$;
revoke all on function alerter_compte(uuid, text, uuid[], uuid) from public, anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then grant execute on function alerter_compte(uuid, text, uuid[], uuid) to service_role; end if;
end
$$;

create or replace function suivre_profil() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_details jsonb := '{}';
  v_org uuid;
  v_sauf uuid[];
begin
  if tg_op = 'DELETE' then
    insert into journal (entite_id, organisation_id, user_id, table_name, action, cible, libelle, details)
    values (null, old.organisation_id, auth.uid(), 'profils', 'delete', old.user_id::text, coalesce(btrim(old.nom), ''),
      jsonb_build_object('super_admin', jsonb_build_object('avant', old.super_admin), 'actif', jsonb_build_object('avant', old.actif), 'plateforme', jsonb_build_object('avant', old.plateforme)));
    if old.organisation_id is not null then perform alerter_compte(old.organisation_id, 'suppression', array[auth.uid(), old.user_id], old.user_id); end if;
    return null;
  end if;
  v_org := coalesce(new.organisation_id, old.organisation_id);
  v_sauf := array[auth.uid(), new.user_id];
  if new.super_admin is distinct from old.super_admin then v_details := v_details || jsonb_build_object('super_admin', jsonb_build_object('avant', old.super_admin, 'apres', new.super_admin)); end if;
  if new.actif is distinct from old.actif then v_details := v_details || jsonb_build_object('actif', jsonb_build_object('avant', old.actif, 'apres', new.actif)); end if;
  if new.plateforme is distinct from old.plateforme then v_details := v_details || jsonb_build_object('plateforme', jsonb_build_object('avant', old.plateforme, 'apres', new.plateforme)); end if;
  if new.email is distinct from old.email then v_details := v_details || jsonb_build_object('email', 'modifié'); end if;
  insert into journal (entite_id, organisation_id, user_id, table_name, action, cible, libelle, details)
  values (null, v_org, auth.uid(), 'profils', 'update', new.user_id::text, coalesce(nullif(btrim(new.nom), ''), ''), v_details);
  if v_org is null then return null; end if;
  if new.super_admin and not old.super_admin then perform alerter_compte(v_org, 'promotion', v_sauf, new.user_id); end if;
  if old.super_admin and not new.super_admin then
    perform alerter_compte(v_org, 'retrait', v_sauf, new.user_id);
    -- La personne écartée, quand ce n'est pas elle qui agit : un texte et un lien qu'elle peut encore ouvrir.
    if auth.uid() is distinct from new.user_id then perform alerter_compte(v_org, 'retrait_personne', '{}', new.user_id); end if;
  end if;
  if old.actif and not new.actif then perform alerter_compte(v_org, 'desactivation', v_sauf, new.user_id); end if;
  if new.actif and not old.actif then perform alerter_compte(v_org, 'reactivation', v_sauf, new.user_id); end if;
  return null;
end
$$;
revoke all on function suivre_profil() from public, anon, authenticated;
drop trigger if exists suivre_profil_suppression on profils;
create trigger suivre_profil_suppression after delete on profils for each row execute function suivre_profil();

-- Les accès (membres) et les rôles sont déjà au journal (journaliser). Ici, l'alerte seule : une personne reçoit un rôle « tous droits » (accès
-- créé, changé ou passé d'une autre personne ou d'une autre entreprise), ou un rôle qu'elle porte le devient. Une personne qui administre déjà l'organisation n'y gagne rien : pas d'alerte.
create or replace function suivre_tous_droits() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_org uuid := organisation_de(new.entite_id);
  m record;
begin
  if v_org is null then return null; end if;
  for m in
    select x.user_id from membres x join profils p on p.user_id = x.user_id and p.actif and not p.super_admin
    where case when tg_table_name = 'membres' then x.user_id = (to_jsonb(new) ->> 'user_id')::uuid and x.entite_id = new.entite_id
                 and exists (select 1 from roles r where r.id = x.role_id and r.tous_droits)
                 and (tg_op = 'INSERT' or (to_jsonb(old) ->> 'user_id')::uuid <> x.user_id or (to_jsonb(old) ->> 'entite_id')::uuid <> x.entite_id
                      or not exists (select 1 from roles r where r.id = (to_jsonb(old) ->> 'role_id')::uuid and r.tous_droits))
               else x.role_id = (to_jsonb(new) ->> 'id')::uuid end
  loop
    perform alerter_compte(v_org, 'tous_droits', array[auth.uid(), m.user_id], m.user_id);
  end loop;
  return null;
end
$$;
revoke all on function suivre_tous_droits() from public, anon, authenticated;
drop trigger if exists suivre_tous_droits on membres;
create trigger suivre_tous_droits after insert or update on membres for each row execute function suivre_tous_droits();
drop trigger if exists suivre_tous_droits on roles;
create trigger suivre_tous_droits after update of tous_droits on roles for each row when (new.tous_droits and not old.tous_droits) execute function suivre_tous_droits();

-- Heures de silence : pour une alerte de compte, celles de la personne seule. Une alerte urgente passe, sauf si la personne a choisi le contraire.
create or replace function notification_fin_silence_type(p_user uuid, p_org uuid, p_a timestamptz, p_urgence text, p_type text) returns timestamptz
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_silence boolean;
  v_urgent boolean;
begin
  if not exists (select 1 from notifications_types where type = p_type and categorie = 'compte') then return notification_fin_silence(p_user, p_org, p_a, p_urgence); end if;
  select silence_debut is not null, coalesce(laisser_urgent, true) into v_silence, v_urgent from preferences_notifications
  where organisation_id = p_org and portee = 'personne' and portee_id = p_user and type is null and categorie is null and canal is null;
  if not coalesce(v_silence, false) or (p_urgence = 'urgente' and v_urgent) then return p_a; end if;
  -- La plage de la personne passe avant celle de l'organisation ; « normale » : l'urgence vient d'être jugée sur son seul choix.
  return notification_fin_silence(p_user, p_org, p_a, 'normale');
end
$$;
revoke all on function notification_fin_silence_type(uuid, uuid, timestamptz, text, text) from public, anon, authenticated;

do $do$
declare
  g record;
  def text;
begin
  for g in select * from (values
    -- Le journal des accès nomme la personne, jamais son adresse. Les lignes déjà écrites ne changent pas.
    ('journaliser()', '(select email from profils where user_id', '(select nom from profils where user_id'),
    ('notifier(uuid,text,jsonb,jsonb,text,text)', 'notification_fin_silence(d.user_id, v_org_pref, v_prevu, t.urgence)', 'notification_fin_silence_type(d.user_id, v_org_pref, v_prevu, t.urgence, p_type)'),
    ('notifications_distribuees(jsonb)', 'prevu_le = notification_fin_silence(e.user_id', 'prevu_le = notification_fin_silence_type(e.user_id'),
    ('notifications_distribuees(jsonb)', 'now() + make_interval(mins => e.tentatives), n.urgence)', 'now() + make_interval(mins => e.tentatives), n.urgence, n.type)')) v(fn, ancre, greffe)
  loop
    def := pg_get_functiondef(to_regprocedure(g.fn));
    continue when position(g.greffe in def) > 0;
    if def is null or position(g.ancre in def) = 0 then raise exception 'migration 244 : ancre introuvable dans %', g.fn; end if;
    execute replace(def, g.ancre, g.greffe);
  end loop;
end
$do$;

commit;
