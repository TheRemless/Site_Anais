-- Demandes d'essai : purge chaque nuit (migration 192). À exécuter APRÈS la migration 192, dans SQL Editor.
-- La purge tourne déjà à chaque nouvelle demande (deposer_demande_essai) ; ce job la fait aussi les jours où personne ne demande d'essai.
-- Règle : une demande traitée (essai ouvert, sans suite) part 90 jours après son dernier changement d'état, toute demande au plus 180 jours
-- après son arrivée. SQL direct, aucun appel réseau, aucun secret.

-- 1. Lecture : les jobs actuels.
select jobname, schedule, active from cron.job order by jobname;

-- 2. Le job, une seule fois.
do $$
begin
  if exists (select 1 from cron.job where jobname = 'demandes-essai-purge') then
    raise notice 'job demandes-essai-purge déjà posé : rien n''est changé';
  else
    -- Chaque nuit à 3 h 41 UTC.
    perform cron.schedule('demandes-essai-purge', '41 3 * * *', 'select purger_demandes_essai()');
  end if;
end
$$;

-- Retour : select cron.unschedule('demandes-essai-purge');
