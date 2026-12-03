-- Gestion : retour de la migration 261. À lancer seulement après être revenu à la version de l'outil d'avant, et AVANT le retour de la 255. Perd les réponses
-- gardées : les questions se reposent. Aucune fiche ni aucun mouvement ne change. Rejouable.
begin;
drop function if exists compta_repondre(jsonb);
drop function if exists banque_redecouper(uuid, jsonb, jsonb);
drop function if exists banque_rattache(text, uuid);
drop function if exists banque_fiche_visible(text, uuid);
drop function if exists banque_devises_cachees(uuid);
drop function if exists banque_parts_disparues(uuid);
drop function if exists banque_part_disparue(text, uuid);
drop trigger if exists nettoyer_reponses on paiements;
drop trigger if exists nettoyer_reponses on reservations_nets;
drop trigger if exists nettoyer_reponses on banque_rapprochements;
drop table if exists comptabilite_reponses;
drop function if exists comptabilite_fiche_visible(uuid, text);
drop function if exists comptabilite_reponses_nettoyer();
drop function if exists comptabilite_reponse_signer();
commit;
