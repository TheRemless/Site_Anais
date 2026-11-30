-- Gestion : retour en arrière de la migration 189 (écriture des imports). Rejouable. Les fiches déjà importées restent.
begin;
drop function if exists importer_clients(uuid, uuid, jsonb);
drop function if exists importer_partenaires(uuid, uuid, jsonb);
drop function if exists importer_tarifs(uuid, uuid, jsonb);
drop function if exists ouvrir_lot_import(uuid, text, uuid, jsonb);
drop function if exists champs_import(uuid, text, jsonb);
drop function if exists ligne_deja_recue(uuid, integer);
drop function if exists ligne_deja_importee(uuid, text, text, uuid);
drop function if exists texte_import(jsonb, boolean);
drop function if exists cle_nom_import(text);
drop function if exists erreur_telephone_import(text);
drop function if exists erreur_email_import(text);
drop function if exists erreur_montant_import(jsonb);
drop function if exists montant_import(jsonb);
drop function if exists cellules_non_texte(jsonb, text[], text[]);
commit;
