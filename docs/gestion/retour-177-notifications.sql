-- Retour arrière de la migration 177 (socle des notifications, lot L19). Passer d'abord retour-178 si la 178 est en place.
-- Les notifications et leurs envois sont perdus. Les abonnements des appareils (abonnements_push, migration 17) restent.
-- Avant : retirer le job « notifications-distribuer » et « notifications-purge » (fin de cron-notifications.sql).

begin;

do $$
begin
  if exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'notifications') then
    alter publication supabase_realtime drop table public.notifications;
  end if;
end $$;

drop function if exists notifier_sans_echec(uuid, text, jsonb, jsonb, text, text);
drop function if exists notifier(uuid, text, jsonb, jsonb, text, text);
drop function if exists notifications_reveiller();
drop function if exists marquer_notifications_lues(uuid[]);
drop function if exists archiver_notifications(uuid[]);
drop function if exists marquer_notifications_lues_groupe(text);
drop function if exists signaler_presence();
drop function if exists notifications_a_distribuer(integer);
drop function if exists notifications_distribuees(jsonb);
drop function if exists purger_notifications();
drop table if exists notifications_envois;
drop table if exists notifications_presence;
drop table if exists notifications;
drop function if exists notification_encore_due(uuid, uuid, uuid[], text);
drop function if exists notification_toujours_due(uuid, uuid, uuid, uuid[], text);
drop function if exists notification_permet(uuid, uuid, text);
drop function if exists notification_canal_actif(uuid, uuid, uuid, text, text);
drop function if exists notification_fin_silence(uuid, uuid, timestamptz, text);
drop table if exists notifications_types;

commit;
