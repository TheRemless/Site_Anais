-- Retour en arrière de la migration 253 : la liste et la fiche de l'éditeur disparaissent. Aucune donnée touchée.
begin;
drop function if exists editeur_agence(uuid);
drop function if exists editeur_agences(jsonb);
drop function if exists editeur_agences_lignes(uuid);
drop function if exists agence_effacable_le(uuid);
commit;
