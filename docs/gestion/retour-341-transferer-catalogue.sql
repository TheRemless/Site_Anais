-- Retour de la migration 341. Les fiches déjà déplacées ou copiées restent où elles sont.
begin;
drop function if exists transferer_partenaire(uuid, uuid, boolean, text, jsonb, boolean, boolean);
drop function if exists transferer_tarifs(uuid[], uuid, boolean, jsonb, boolean, boolean);
commit;
