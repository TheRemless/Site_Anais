-- Retour arrière de « lecture du journal d'usage par l'éditeur » (migration-277-usage-lecture.sql). Ne touche à aucune donnée : seules deux fonctions partent.
-- Défaire aussi le job : select cron.unschedule('usage-purge'); (cron-usage.sql). Sans la purge, le journal garde tout jusqu'à son effacement par la personne.
begin;
drop function if exists usage_synthese(uuid, timestamptz);
drop function if exists purger_usage(integer);
commit;
