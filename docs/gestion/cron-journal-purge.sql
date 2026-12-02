-- Journal des tâches planifiées (cron.job_run_details) : purge nocturne à sept jours (02.12.2026). Aucune migration requise.
-- pg_cron y écrit une ligne par passage et ne l'efface jamais. Avec le distributeur de notifications, chaque minute, cela fait environ
-- 2 200 lignes et 1 Mo par jour (9 890 lignes et 4,6 Mo le 02.12.2026), pris sur la taille de la base. Purgé, il se stabilise autour de 7 Mo.
-- Rien d'autre ne lit ce journal (vérifié dans le dépôt) : il sert à regarder les derniers passages à la main. Sept jours suffisent pour cela.
-- En SQL direct (pas d'appel réseau, aucun secret). Le rôle postgres, qui porte toutes les tâches, a le droit d'effacer ses lignes.
-- Rejouable : le job est remplacé s'il existe. Rien n'est effacé en le posant, la première purge passe la nuit suivante.

-- 1. Lecture : les jobs actuels, et ce que la première purge effacera.
select jobname, schedule, active from cron.job order by jobname;
select count(*) as lignes, count(*) filter (where coalesce(end_time, start_time) < now() - interval '7 days') as a_effacer,
  min(start_time)::date as depuis, pg_size_pretty(pg_total_relation_size('cron.job_run_details')) as taille
from cron.job_run_details;

-- 2. Le job, chaque nuit à 3 h 29 UTC (entre notifications-purge à 3 h 17 et memoire-journal-purge à 3 h 41).
do $$
begin
  if exists (select 1 from cron.job where jobname = 'cron-journal-purge') then perform cron.unschedule('cron-journal-purge'); end if;
  perform cron.schedule('cron-journal-purge', '29 3 * * *', $job$delete from cron.job_run_details where coalesce(end_time, start_time) < now() - interval '7 days'$job$);
end $$;

-- 3. Contrôle : le job, puis le lendemain son passage (« DELETE n ») et la plus ancienne ligne gardée. La place libérée est réutilisée par
-- les lignes suivantes, le fichier ne rétrécit pas.
select jobname, schedule, active, command from cron.job where jobname = 'cron-journal-purge';
-- select status, return_message, start_time from cron.job_run_details where jobid = (select jobid from cron.job where jobname = 'cron-journal-purge') order by start_time desc limit 3;
-- select min(start_time) from cron.job_run_details;

-- Retour en arrière (les lignes déjà effacées ne reviennent pas) :
-- select cron.unschedule('cron-journal-purge');
