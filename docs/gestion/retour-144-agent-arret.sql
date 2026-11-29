-- Retour en arrière de la migration 144. « Arrêter » répond alors « indisponible » et la réponse va au bout, comme avant.
begin;
drop function if exists arreter_agent_reponse(uuid);
drop table if exists agent_arrets;
commit;
