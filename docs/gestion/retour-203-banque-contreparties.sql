-- Retour en arrière de la migration 203 (module Banque) : la table des contreparties connues est supprimée. Se rejoue sans effet.
begin;
drop table if exists banque_contreparties;
commit;
