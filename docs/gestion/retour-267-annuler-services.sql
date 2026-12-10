-- Gestion : retour de la migration 267. À lancer seulement après être revenu à la version de l'outil d'avant, APRÈS le retour de la 270 (agent_annulation appelle
-- services_annuler), du 269 et du 268, et AVANT le retour de la 266. Perd la trace des annulations (motif, ce qui
-- se défait). Les services restent annulés, les documents tels qu'ils sont. Les marques ajoutées aux réservations (details.annulation, annule_motif, lignes_retirees) restent sans effet. Rejouable.
begin;
drop function if exists services_retablir(uuid, jsonb, jsonb, boolean);
drop function if exists dossier_argent_bouge_depuis(uuid, timestamp with time zone);
drop function if exists dossier_argent_empreinte(uuid);
drop function if exists annulation_prevenue(uuid);
drop function if exists annulation_defaire(uuid);
drop function if exists services_annuler(uuid, jsonb, text, jsonb, boolean);
drop table if exists dossier_annulations_documents;
drop table if exists dossier_annulations;
drop function if exists dossier_annulations_signer();
commit;
