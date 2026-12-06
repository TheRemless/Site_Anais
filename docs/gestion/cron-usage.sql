-- Conservation du journal d'usage (migration 277) : la purge de chaque nuit, 90 jours. À exécuter à la main, APRÈS la migration 277.
-- Sans effet sur les retours (ils ne se purgent pas). En SQL direct (pas d'appel réseau, aucun secret). Rejouable : le job est remplacé s'il existe.

-- 1. Lecture : les jobs actuels.
select jobname, schedule, active from cron.job order by jobname;

-- 2. Le job, chaque nuit à 3 h 29 UTC (après notifications-purge à 3 h 17, avant memoire-journal-purge à 3 h 41).
do $$
begin
  if exists (select 1 from cron.job where jobname = 'usage-purge') then perform cron.unschedule('usage-purge'); end if;
  perform cron.schedule('usage-purge', '29 3 * * *', 'select purger_usage(90)');
end $$;

-- 3. Contrôle : le job, puis ses derniers passages (le lendemain).
select jobname, schedule, active, command from cron.job where jobname = 'usage-purge';
-- select status, return_message, start_time from cron.job_run_details where jobid = (select jobid from cron.job where jobname = 'usage-purge') order by start_time desc limit 3;

-- Retour en arrière : select cron.unschedule('usage-purge');
