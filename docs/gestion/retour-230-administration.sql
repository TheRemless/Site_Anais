-- Retour en arrière de la migration 230 : l'outil revient de lui-même à la création d'entreprise ligne par ligne et cache les invitations
-- en attente (fonctions absentes reconnues). La base ne protège plus le dernier compte d'administration. Aucune donnée n'est perdue.
begin;

drop index if exists journal_cle_entreprise;
drop index if exists journal_comptes_cible;
drop trigger if exists garder_une_administration on profils;
drop function if exists garder_une_administration();
drop function if exists invitations_en_attente();
drop function if exists creer_entreprise(text, text, jsonb, jsonb, jsonb, uuid);

commit;
