-- Retour en arrière de la migration 202 (module Banque) : imports et mouvements supprimés. Après retour-203. Se rejoue sans effet.
begin;
drop table if exists banque_mouvements;
drop table if exists banque_imports;
commit;
