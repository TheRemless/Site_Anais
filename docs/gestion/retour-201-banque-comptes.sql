-- Retour en arrière de la migration 201 (module Banque) : comptes et mots de passe chiffrés supprimés. Après retour-202. Se rejoue sans effet.
begin;
drop function if exists banque_compte_enregistrer(jsonb);
drop table if exists banque_comptes_secrets;
drop table if exists banque_comptes;
commit;
