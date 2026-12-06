-- Gestion : retour de la migration 280. Les demandes déjà remises en attente le restent (leur trace « rouverte » reste dans decision, sans effet). Rejouable.
begin;
drop function if exists demande_site_rouvrir(uuid);
commit;
