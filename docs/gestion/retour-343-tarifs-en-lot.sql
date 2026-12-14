-- Retour de la migration 343. Les tarifs modifiés le restent.
begin;
drop function if exists tarifs_en_lot(uuid, jsonb, boolean);
commit;
