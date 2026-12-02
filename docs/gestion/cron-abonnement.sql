-- Abonnements : les passages datés (fin d'essai, échéance, fin de grâce) et les avis à 7, 3 et 1 jour (lot V6, 02.12.2026).
-- À exécuter à la main APRÈS les migrations 250 à 253 et la mise en ligne de l'écran. Tant qu'il n'est pas posé, aucun statut ne change seul.
-- Quatre tâches, pour qu'une erreur de l'une n'arrête pas les autres. « abonnement-verrous » verrouille une table créée depuis sans y penser ; sans table
-- oubliée, elle ne fait rien. Chaque nuit, « abonnement-alerte » prévient l'éditeur si une table reste sans verrou (une alerte par jour au plus), puis
-- « abonnement-controle » échoue et nomme la table, pour que la trace reste dans cron.job_run_details.
-- SQL direct : ni adresse, ni secret. Chaque heure, parce que minuit ne tombe pas à la même heure dans chaque agence.
-- L'organisation éditrice n'est jamais dans la boucle (hors_cycle, migration 250).

-- 1. Avant de poser : ce qui changerait au premier passage. Zéro ligne attendue tant qu'il n'y a pas de client.
select o.nom, o.statut, a.essai_fin, a.prochaine_echeance, a.grace_fin, jour_organisation(o.id) as jour
from organisations o join abonnements_organisation a on a.organisation_id = o.id
where not o.hors_cycle and ((o.statut = 'essai' and a.essai_fin < jour_organisation(o.id)) or (o.statut = 'actif' and a.prochaine_echeance < jour_organisation(o.id)) or (o.statut = 'impaye' and a.grace_fin < jour_organisation(o.id)));

-- 2. Les quatre tâches.
do $$
begin
  if to_regprocedure('public.abonnement_echeances(boolean)') is null then raise exception 'migration 250 absente : rien n''est changé'; end if;
  if exists (select 1 from cron.job where jobname in ('abonnement-echeances', 'abonnement-verrous', 'abonnement-alerte', 'abonnement-controle')) then raise exception 'un job abonnement existe déjà : rien n''est changé'; end if;
  perform cron.schedule('abonnement-echeances', '7 * * * *', 'select public.abonnement_echeances()');
  perform cron.schedule('abonnement-verrous', '37 * * * *', 'select public.poser_verrou_abonnement()');
  perform cron.schedule('abonnement-alerte', '42 3 * * *', 'select public.abonnement_alerter_verrou()');
  perform cron.schedule('abonnement-controle', '47 3 * * *', 'select public.verifier_verrou_abonnement()');
end $$;

-- 3. Contrôle, après les minutes 7 et 37, puis le lendemain : status « succeeded ». Un échec d'abonnement-controle nomme la table dans return_message.
select j.jobname, d.status, d.return_message, d.start_time from cron.job j join cron.job_run_details d on d.jobid = j.jobid where j.jobname like 'abonnement-%' order by d.start_time desc limit 5;

-- Retour en arrière : select cron.unschedule('abonnement-echeances'); select cron.unschedule('abonnement-verrous'); select cron.unschedule('abonnement-alerte'); select cron.unschedule('abonnement-controle');
