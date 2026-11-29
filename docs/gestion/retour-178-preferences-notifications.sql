-- Retour arrière de la migration 178 (préférences de notifications, lot L19). À passer avant retour-177 si les deux sont défaites.
-- Les préférences écrites sont perdues ; notifier() revient aux défauts du catalogue et ignore les heures de silence (version de la 177).

begin;

drop table if exists preferences_notifications;
drop function if exists controler_preference_notification();
-- Contrôle du fuseau d'une version précédente de la 178 (remplacé par celui de la 157, qui reste en place).
drop trigger if exists controler_fuseau_organisation on organisations;
drop function if exists controler_fuseau_organisation();

create or replace function notification_canal_actif(p_user uuid, p_org uuid, p_entite uuid, p_type text, p_canal text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select case p_canal when 'centre' then true when 'push' then t.push when 'email' then t.email else false end
                   from notifications_types t where t.type = p_type), false)
$$;
create or replace function notification_fin_silence(p_user uuid, p_org uuid, p_a timestamptz, p_urgence text) returns timestamptz
language sql stable security definer set search_path = public as $$
  select p_a
$$;
revoke all on function notification_canal_actif(uuid, uuid, uuid, text, text) from public, anon, authenticated;
revoke all on function notification_fin_silence(uuid, uuid, timestamptz, text) from public, anon, authenticated;

commit;
