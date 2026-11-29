-- Retour en arrière de la migration 144. « Arrêter » et « Réessayer » répondent alors « indisponible », comme avant.
begin;
drop function if exists reessayer_agent_reponse(uuid, uuid);
drop function if exists arreter_agent_reponse(uuid);
drop table if exists agent_arrets;
commit;
