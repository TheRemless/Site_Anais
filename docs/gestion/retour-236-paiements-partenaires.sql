-- Gestion : retour de la migration 236. À lancer seulement après être revenu à la version de l'outil d'avant (elle n'écrit pas ces colonnes).
-- Perd le moyen, la référence et le lot des paiements aux partenaires saisis depuis. Le montant payé et sa date restent.
begin;
-- La table de la Banque peut déjà avoir été retirée (retour-205 joué avant) : son déclencheur est alors parti avec elle.
do $$ begin if to_regclass('public.banque_rapprochements') is not null then execute 'drop trigger if exists suivre_net on banque_rapprochements'; end if; end $$;
drop function if exists nets_suivre_rapprochement();
drop function if exists nets_retirer_rapprochement(uuid, uuid);
drop function if exists nets_noter_rapprochement(uuid, uuid, uuid, numeric);
drop function if exists nets_trancher_sorties(uuid, numeric, boolean);
drop function if exists nets_versements_main(jsonb, jsonb);
drop function if exists nets_annuler_paiement(uuid[], uuid);
drop function if exists nets_annuler_paiement(jsonb);
drop function if exists nets_payer(jsonb, uuid, date, text, text);
drop function if exists nets_sorties_a_trancher(uuid);
drop function if exists nets_versements(reservations_nets);
drop trigger if exists garde_suppression on reservations_nets;
drop function if exists nets_garde_suppression();
drop trigger if exists garde_rapprochement on reservations_nets;
drop function if exists nets_garde_rapprochement();
drop index if exists reservations_nets_paye_lot_idx;
alter table reservations_nets drop constraint if exists reservations_nets_paye_note_check;
alter table reservations_nets drop constraint if exists reservations_nets_paye_moyen_check;
alter table reservations_nets drop constraint if exists reservations_nets_paye_versements_check;
alter table reservations_nets drop constraint if exists reservations_nets_paye_liens_check;
alter table reservations_nets drop column if exists paye_liens;
alter table reservations_nets drop column if exists paye_versements;
alter table reservations_nets drop column if exists paye_lot;
alter table reservations_nets drop column if exists paye_note;
alter table reservations_nets drop column if exists paye_moyen;
-- fiduciaire_cible perd la règle « prestataire_partiel » et rien d'autre : ce qu'une autre migration y a mis reste (R404-23).
do $$
declare
  v_def text := pg_get_functiondef('public.fiduciaire_cible(uuid)'::regprocedure);
  v_avant constant text := $l$    if n.net_paye is null or n.paye_le is null then manque := array_append(manque, 'prestataire_non_paye'); end if;$l$;
  v_apres constant text := $l$    if n.net_paye is null or n.paye_le is null then manque := array_append(manque, 'prestataire_non_paye');
    elsif n.net_prevu is not null and n.net_paye < n.net_prevu then manque := array_append(manque, 'prestataire_partiel'); -- migration 236
    end if;$l$;
begin
  if position(v_apres in v_def) > 0 then execute replace(v_def, v_apres, v_avant); end if;
end $$;

commit;
