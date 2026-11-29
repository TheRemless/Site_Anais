-- Mémoire de l'assistant (migration 186) : purge nocturne du journal à un an (R385-08). À exécuter APRÈS la migration 186.
-- Sans elle, la purge ne tourne qu'à la prochaine écriture dans le journal : une entreprise qui n'écrit plus garderait des lignes de plus
-- d'un an. En SQL direct (pas d'appel réseau, aucun secret). Rejouable : le job est remplacé s'il existe.

-- 1. Lecture : les jobs actuels.
select jobname, schedule, active from cron.job order by jobname;

-- 2. Le job, chaque nuit à 3 h 41 UTC (après notifications-purge à 3 h 17).
do $$
begin
  if exists (select 1 from cron.job where jobname = 'memoire-journal-purge') then perform cron.unschedule('memoire-journal-purge'); end if;
  perform cron.schedule('memoire-journal-purge', '41 3 * * *', 'select purger_journal_memoire()');
end $$;

-- 3. Contrôle : le job, puis ses derniers passages (le lendemain).
select jobname, schedule, active, command from cron.job where jobname = 'memoire-journal-purge';
-- select status, return_message, start_time from cron.job_run_details where jobid = (select jobid from cron.job where jobname = 'memoire-journal-purge') order by start_time desc limit 3;
