-- Gestion : retour de la migration 236. À lancer seulement après être revenu à la version de l'outil d'avant (elle n'écrit pas ces colonnes).
-- Perd le moyen, la référence et le lot des paiements aux partenaires saisis depuis. Le montant payé et sa date restent.
begin;
drop trigger if exists garde_rapprochement on reservations_nets;
drop function if exists nets_garde_rapprochement();
drop index if exists reservations_nets_paye_lot_idx;
alter table reservations_nets drop constraint if exists reservations_nets_paye_note_check;
alter table reservations_nets drop constraint if exists reservations_nets_paye_moyen_check;
alter table reservations_nets drop constraint if exists reservations_nets_paye_versements_check;
alter table reservations_nets drop column if exists paye_versements;
alter table reservations_nets drop column if exists paye_lot;
alter table reservations_nets drop column if exists paye_note;
alter table reservations_nets drop column if exists paye_moyen;
commit;
