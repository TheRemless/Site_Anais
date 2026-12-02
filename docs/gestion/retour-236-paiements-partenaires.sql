-- Gestion : retour de la migration 236. À lancer seulement après être revenu à la version de l'outil d'avant (elle n'écrit pas ces colonnes).
-- Perd le moyen, la référence et le lot des paiements aux partenaires saisis depuis. Le montant payé et sa date restent.
begin;
-- La table de la Banque peut déjà avoir été retirée (retour-205 joué avant) : son déclencheur est alors parti avec elle.
do $$ begin if to_regclass('public.banque_rapprochements') is not null then execute 'drop trigger if exists suivre_net on banque_rapprochements'; end if; end $$;
drop function if exists nets_suivre_rapprochement();
drop function if exists nets_retirer_rapprochement(uuid, uuid);
drop function if exists nets_noter_rapprochement(uuid, uuid, uuid, numeric);
drop function if exists nets_annuler_paiement(uuid[], uuid);
drop function if exists nets_annuler_paiement(jsonb);
drop function if exists nets_payer(jsonb, uuid, date, text, text);
drop function if exists nets_versements(reservations_nets);
drop trigger if exists garde_suppression on reservations_nets;
drop function if exists nets_garde_suppression();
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
