-- Gestion : retour de la migration 217 (02.12.2026). Remet mot pour mot banque_valider_ligne de la migration 216, retire les deux fonctions ajoutées.
-- Aucune donnée touchée : ce qui a été rapproché reste. À savoir : un net rapproché au-delà du montant noté payé (solde d'un versement partiel)
-- reste validé, mais une fois rouvert il ne se revalide plus sous l'ancienne règle. Rejouable.
begin;

create or replace function banque_valider_ligne(r banque_rapprochements) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  m banque_mouvements;
  v_cible uuid := r.cible_id;
  v_entite uuid;
  v_devise text;
  v_total numeric;
  v_deja numeric;
begin
  select * into m from banque_mouvements where id = r.mouvement_id;
  -- Le sens : ce qui entre (paiement, commission, apport) ne s'attache qu'à une entrée ; ce qui sort (net, dépense, salaire) qu'à une sortie.
  -- 216 : remboursement reçu d'un partenaire et prêt reçu de l'associée sont des entrées ; remboursement fait à un client, retrait de
  -- l'associée et remboursement de son prêt, des sorties ; « erreur » (virement reçu par erreur, ou renvoyé) va dans les deux sens.
  if (r.cible in ('paiement', 'commission', 'apport', 'rembourse_recu', 'pret_recu') and m.montant < 0) or (r.cible in ('net', 'depense', 'salaire', 'rembourse_client', 'retrait', 'pret_rembourse') and m.montant > 0) then
    raise exception 'Cette sorte de rapprochement ne va pas dans le sens du mouvement' using errcode = '22023';
  end if;
  -- Une fiche ne s'explique pas au-delà de son montant, tous mouvements confondus. Le droit de la voir est vérifié d'abord : le montant
  -- d'une fiche qu'on ne voit pas ne se devine pas par le message d'erreur.
  -- Une dépense existante aussi : une dépense de 5 n'explique pas plusieurs mouvements (relecture R407-03).
  if r.cible in ('paiement', 'net', 'commission', 'depense', 'rembourse_client', 'rembourse_recu') and v_cible is not null then
    v_entite := banque_cible_visible(m.organisation_id, r.cible, v_cible);
    -- Un remboursement client vise un remboursement noté dans le dossier (montant négatif), jamais un paiement reçu ; il ne le dépasse pas.
    -- Un remboursement reçu d'un partenaire n'a pas de plafond, voulu : le montant reversé peut différer du prix du service.
    if r.cible = 'rembourse_client' and coalesce((select montant from paiements where id = v_cible), 0) >= 0 then
      raise exception 'Un remboursement client vise un remboursement noté dans le dossier' using errcode = '22023';
    end if;
    v_total := case r.cible
      when 'paiement' then (select montant from paiements where id = v_cible)
      when 'rembourse_client' then (select abs(montant) from paiements where id = v_cible)
      when 'rembourse_recu' then null
      when 'net' then (select coalesce(net_paye, net_prevu) from reservations_nets where id = v_cible)
      when 'depense' then (select montant from banque_depenses where id = v_cible)
      else (select coalesce(commission_recue, commission_prevue) from reservations_nets where id = v_cible) end;
    select coalesce(sum(x.montant), 0) into v_deja from banque_rapprochements x
     where x.cible = r.cible and x.cible_id = v_cible and x.statut = 'valide' and x.id <> r.id;
    if v_total is not null and v_deja + r.montant > abs(v_total) then
      raise exception 'Cette fiche est déjà rapprochée pour tout son montant' using errcode = '22023';
    end if;
  end if;
  if r.cible = 'depense' and v_cible is null then
    if m.montant > 0 then raise exception 'Une dépense est une sortie' using errcode = '22023'; end if;
    if not exists (select 1 from banque_categories c where c.organisation_id = m.organisation_id and c.cle = r.categorie and c.actif) then
      raise exception 'Catégorie inconnue' using errcode = '22023';
    end if;
    select devise into v_devise from banque_comptes where id = m.compte_id;
    insert into banque_depenses (organisation_id, entite_id, date, montant, devise, categorie, libelle, fournisseur, moyen, rapprochement_id)
    values (m.organisation_id, m.entite_id, m.date, r.montant, v_devise, r.categorie, left(coalesce(nullif(r.libelle, ''), m.description), 200),
            left(coalesce(m.contrepartie ->> 'nom', ''), 120), 'banque', r.id)
    returning id into v_cible;
    v_entite := m.entite_id;
  elsif r.cible in ('paiement', 'net', 'commission', 'depense') or (r.cible in ('rembourse_client', 'rembourse_recu') and v_cible is not null) then
    v_entite := banque_cible_visible(m.organisation_id, r.cible, v_cible);
  end if;
  update banque_rapprochements set statut = 'valide', cible_id = v_cible, cible_entite_id = coalesce(v_entite, cible_entite_id), decide_le = now(), decide_par = auth.uid()
   where id = r.id;
  perform banque_apprendre(m, r.apprendre);
end
$$;
revoke all on function banque_valider_ligne(banque_rapprochements) from public, anon, authenticated;

drop function if exists banque_nets_sortis(uuid);
drop function if exists banque_devise_fiche(text, uuid);

commit;
