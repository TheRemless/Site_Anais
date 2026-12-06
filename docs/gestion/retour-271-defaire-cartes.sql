-- Retour de la migration 271. À lancer APRÈS être revenu à l'écran d'avant. Rejouable.
-- Les cartes déjà validées restent validées : seul ce qui permettait de les défaire d'un clic disparaît.
begin;
drop function if exists agent_marquer_defait(uuid);
drop function if exists agent_noter_defaire(uuid, jsonb);
select set_config('gestion.agent_annulation', '1', true);
update agent_cartes set resultat = null where genre in ('modification', 'dossier') and resultat is not null;
select set_config('gestion.agent_annulation', '', true);
commit;
