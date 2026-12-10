-- Retour de la migration 302 (les fusions déjà faites restent faites).
begin;
drop function if exists agent_fusion(uuid, jsonb);
drop function if exists agent_fusion_droit(uuid, uuid);
commit;
