-- Gestion : retour de la migration 355. Les marques « fait » et « écarté » sont perdues : les choses déjà traitées reparaissent dans « À faire ».
-- Les règles (dans les réglages) et toutes les fiches restent. Rejouable.
begin;
drop table if exists automatismes_faits;
drop function if exists automatismes_faits_signer();
commit;
