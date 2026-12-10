-- Retour arrière du journal d'usage (migration-276-usage.sql). ATTENTION : tout ce qui a été noté est perdu, avec l'accord de chaque personne (elle devra
-- accepter de nouveau). Défaire d'abord le retour 277. L'application doit être redéployée sans le journal AVANT (sinon ses envois échouent, sans rien casser).
begin;
drop function if exists usage_envoyer(uuid, jsonb, jsonb, jsonb);
drop function if exists usage_retirer();
drop function if exists usage_effacer();
drop function if exists usage_pause(boolean);
drop function if exists usage_accepter();
drop function if exists usage_etat();
drop table if exists usage_assistant;
drop table if exists usage_taches;
drop table if exists usage_evenements;
drop table if exists usage_paquets;
drop table if exists usage_pauses;
drop table if exists usage_accords;
commit;
