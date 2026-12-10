-- Retour de la migration 301 (ajout seul : les fonctions disparaissent, les corrections déjà faites restent faites).
begin;
drop function if exists agent_correction(uuid, jsonb);
drop function if exists agent_correction_colonnes(text, text[]);
drop function if exists agent_service_paye(uuid);
commit;
