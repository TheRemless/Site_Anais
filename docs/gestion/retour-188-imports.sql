-- Gestion : retour en arrière de la migration 188 (suivi des imports). Rejouable. À passer après retour-189-importer.sql.
-- Les fiches créées par des imports restent : ce retour n'efface que le suivi (qui a importé quoi) et la correspondance retenue des colonnes.
begin;
drop function if exists annuler_import(uuid);
drop function if exists annuler_import(uuid, boolean);
drop function if exists terminer_import(uuid);
drop function if exists commencer_import(uuid, text, text, text, integer);
drop function if exists memoriser_correspondance(uuid, text, jsonb);
drop table if exists imports_lignes;
drop table if exists imports;
drop table if exists imports_correspondances;
drop function if exists exiger_droit_import(uuid, text, text);
drop function if exists souvenirs_client(uuid);
drop function if exists fiche_liee(regclass, uuid, regclass[]);
drop function if exists raison_lien(text);
drop function if exists droit_import(text, text);
commit;
