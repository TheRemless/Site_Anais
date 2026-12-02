-- Retour en arrière de la migration 252 (après retour-253). Les encaissements notés sont supprimés : les relever avant.
begin;
do $$ begin if to_regprocedure('public.editeur_agence(uuid)') is not null then raise exception 'Jouer d''abord retour-253'; end if; end $$;
drop function if exists mon_abonnement();
drop function if exists editeur_annuler_encaissement(uuid, text);
drop function if exists editeur_noter_encaissement(uuid, uuid, jsonb);
drop function if exists editeur_abonnement_defauts(integer, integer);
drop function if exists editeur_regler_abonnement(uuid, jsonb);
drop function if exists editeur_retablir(uuid, text);
drop function if exists editeur_changer_statut(uuid, text, text, date);
drop function if exists abonnement_echeance(uuid);
drop function if exists abonnement_instant(uuid);
drop function if exists abonnement_noter(uuid, text, text, jsonb);
drop function if exists editeur_agence_verrouiller(uuid);
drop table if exists abonnements_encaissements;
commit;
