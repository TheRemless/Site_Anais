-- Gestion : migration 222 (02.12.2026), Fiduciaire : un versement partiel de commission se date par son dernier versement.
-- Une seule fonction remplacée (fiduciaire_cible). Aucune table, aucune politique, aucune donnée modifiée.
-- Défaut : l'encaissement partiel (migration 57) note commission_recue et commission_partielle_le ; commission_recue_le ne se remplit qu'au
-- solde. fiduciaire_cible exigeait commission_recue_le : un partiel sortait « La date de réception de la commission manque », alors que la
-- règle de Jérémy du 12.11.2026 dit qu'une commission partielle se facture pour ce qui est reçu, le complément plus tard. Le même défaut
-- bloquerait chaque virement partiel validé dans Banque.
-- Règle : date de réception = commission_recue_le (solde), sinon commission_partielle_le (dernier versement). Le reste est inchangé :
-- montant = commission reçue, écart avec le prévu, complément facturé au solde (aEmettre), date du solde pour le complément.
-- Même règle dans le code : fiduciaire-calc.mjs (cibleAgence). Contrôle : verif-fiduciaire.mjs (cas « partielleDate »).
-- Rejouable. Retour : retour-222-fiduciaire-commission-partielle.sql.
begin;

create or replace function fiduciaire_cible(p_res uuid)
returns table(cas text, cible numeric, date_cible date, pret boolean, manque text[], ecart numeric, a_revoir boolean, deja numeric, remise numeric, dossier_annule boolean, destinataire_id uuid)
language plpgsql stable security definer set search_path = public as $$
declare
  r reservations;
  n reservations_nets;
  p partenaires;
  reg boolean;
  dpaie date;
  marge numeric;
  vente numeric;
  recue_le date;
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
    -- Date de réception : celle du solde, sinon celle du dernier versement partiel (migration 222).
    recue_le := coalesce(n.commission_recue_le, n.commission_partielle_le);
    if coalesce(n.commission_recue, 0) <= 0 then
      manque := array['commission_non_recue'];
    elsif recue_le is null then
      manque := array['date_reception'];
    else
      cible := round(n.commission_recue, 2);
      date_cible := recue_le;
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
