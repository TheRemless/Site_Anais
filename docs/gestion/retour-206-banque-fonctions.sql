-- Retour en arrière de la migration 206 (module Banque) : les gestes de l'écran disparaissent. Les données restent (retours 205 à 201).
-- Se rejoue sans effet.
begin;
drop function if exists banque_valider(uuid[]);
drop function if exists banque_refuser(uuid[]);
drop function if exists banque_classer(uuid, jsonb);
drop function if exists banque_ignorer(uuid, text);
drop function if exists banque_rouvrir(uuid);
drop function if exists banque_repondre(uuid, text);
drop function if exists banque_import_annuler(uuid);
drop function if exists banque_import_remplacer(uuid, uuid);
drop function if exists banque_import_annuler_interne(uuid, uuid);
drop function if exists banque_depense_enregistrer(jsonb);
drop function if exists banque_depense_annuler(uuid);
drop function if exists banque_categorie_enregistrer(jsonb);
drop function if exists banque_contrepartie_oublier(uuid);
drop function if exists banque_valider_ligne(banque_rapprochements);
drop function if exists banque_apprendre(banque_mouvements, jsonb);
drop function if exists banque_mouvement_recalculer(uuid);
drop function if exists banque_cible_visible(uuid, text, uuid);
commit;
