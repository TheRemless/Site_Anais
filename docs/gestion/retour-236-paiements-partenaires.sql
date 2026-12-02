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
-- fiduciaire_cible redevient celle de la migration 36 (sans le motif « prestataire_partiel »).
create or replace function fiduciaire_cible(p_res uuid)
returns table (cas text, cible numeric, date_cible date, pret boolean, manque text[], ecart numeric, a_revoir boolean, deja numeric, remise numeric, dossier_annule boolean, destinataire_id uuid)
language plpgsql stable security definer set search_path = public as $$
declare
  r reservations;
  n reservations_nets;
  p partenaires;
  reg boolean;
  dpaie date;
  marge numeric;
  vente numeric;
begin
  select * into r from reservations where id = p_res;
  if not found then return; end if;
  select * into n from reservations_nets where reservation_id = p_res;
  select * into p from partenaires where id = r.partenaire_id and entite_id = r.entite_id;
  destinataire_id := p.id;
  select coalesce(sum(f.montant), 0) into deja from fiduciaire_factures f
    where f.reservation_id = p_res and p.id is not null and (f.destinataire_id = p.id or (f.destinataire_id is null and f.destinataire->>'nom' = p.nom));
  select coalesce(d.annule, false) into dossier_annule from dossiers d where d.id = r.dossier_id;
  dossier_annule := coalesce(dossier_annule, false);
  remise := 0;
  cas := case when r.paye_sur_place then 'sur_place' else 'chez_nous' end;
  cible := 0;
  date_cible := null;
  pret := false;
  manque := '{}';
  ecart := null;
  if r.paye_sur_place then
    -- Ce que le prestataire a reversé fait foi, même si le service ou le dossier a été annulé ensuite.
    if coalesce(n.commission_recue, 0) <= 0 then
      manque := array['commission_non_recue'];
    elsif n.commission_recue_le is null then
      manque := array['date_reception'];
    else
      cible := round(n.commission_recue, 2);
      date_cible := n.commission_recue_le;
      pret := true;
      if n.commission_prevue is not null then ecart := round(n.commission_recue - n.commission_prevue, 2); end if;
    end if;
  elsif r.statut = 'annule' or dossier_annule then
    pret := deja > 0;
  else
    remise := remise_reservation(p_res);
    vente := case when r.montant_vente is null then null else round(r.montant_vente - remise, 2) end;
    if vente is null then manque := array_append(manque, 'prix_vente'); end if;
    select (coalesce(rs.total, 0) > 0 and rs.recu >= rs.total), (select max(pa.date) from paiements pa where pa.dossier_id = r.dossier_id)
      into reg, dpaie from dossiers_resume rs where rs.dossier_id = r.dossier_id;
    if not coalesce(reg, false) then manque := array_append(manque, 'client_non_solde'); end if;
    if n.net_paye is null or n.paye_le is null then manque := array_append(manque, 'prestataire_non_paye'); end if;
    if cardinality(manque) = 0 then
      marge := round(vente - n.net_paye, 2);
      if marge <= 0 then
        manque := array['marge_nulle'];
      else
        cible := marge;
        date_cible := greatest(dpaie, n.paye_le);
        pret := true;
      end if;
    end if;
  end if;
  a_revoir := not pret and deja > 0;
  return next;
end
$$;
revoke all on function fiduciaire_cible(uuid) from public, anon, authenticated;
commit;
