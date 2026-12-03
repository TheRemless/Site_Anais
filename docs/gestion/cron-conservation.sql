-- Durées de conservation (migration 249) : la purge de chaque nuit. À exécuter à la main, APRÈS la migration 249 et après l'accord d'un juriste sur les durées.
-- Rien ne se purge pour une organisation tant que son administration n'a pas allumé la purge (Administration, Données et conservation) : poser ce job en
-- avance ne change rien. En SQL direct (pas d'appel réseau, aucun secret). Rejouable : le job est remplacé s'il existe.

-- 1. Lecture : les jobs actuels, et les organisations qui ont allumé la purge.
select jobname, schedule, active from cron.job order by jobname;
select o.nom, e.active, e.modifie_le, e.dernier_passage, e.dernier_bilan from conservation_etat e join organisations o on o.id = e.organisation_id;

-- 2. Le job, chaque nuit à 3 h 53 UTC (après notifications-purge à 3 h 17 et memoire-journal-purge à 3 h 41). Au plus 5 000 lignes par famille et par nuit.
do $$
begin
  if exists (select 1 from cron.job where jobname = 'conservation-purge') then perform cron.unschedule('conservation-purge'); end if;
  perform cron.schedule('conservation-purge', '53 3 * * *', 'select purger_conservation()');
end $$;

-- 3. Contrôle : le job, puis ses derniers passages (le lendemain).
select jobname, schedule, active, command from cron.job where jobname = 'conservation-purge';
-- select status, return_message, start_time from cron.job_run_details where jobid = (select jobid from cron.job where jobname = 'conservation-purge') order by start_time desc limit 3;

-- Retour en arrière : select cron.unschedule('conservation-purge');
