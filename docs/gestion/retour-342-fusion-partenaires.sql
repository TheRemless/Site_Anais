-- Retour de la migration 342. Les fiches déjà fusionnées restent fusionnées (la corbeille de la 340 peut encore annuler).
begin;
drop function if exists fusionner_partenaires(uuid, uuid, boolean);
drop function if exists fusion_fiches(jsonb, jsonb);
drop function if exists fusion_listes(jsonb, jsonb, text);
drop function if exists fusion_vide(jsonb);
commit;
