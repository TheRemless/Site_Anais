-- Gestion : migration 217 (02.12.2026), module Banque : ce que la base accepte de rapprocher d'une fiche. Une fonction remplacée
-- (banque_valider_ligne), deux ajoutées : banque_devise_fiche (interne, fermée aux connectés) et banque_nets_sortis (lecture). Aucune table, aucune
-- politique, aucune donnée modifiée. Constats RB-01, RB-02 et RB-05 de la rencontre entre la PR 404 (payer les partenaires) et la Banque.
--   1. Plafond d'un net (RB-01) : le plus grand du net payé et du net prévu. Avant, dès que 250 étaient notés payés sur 600, la sortie du
--      solde de 350 était refusée avec « Cette fiche est déjà rapprochée pour tout son montant », alors que rien ne l'était. Même règle pour
--      une commission dont un acompte est noté ; une commission soldée garde le reçu pour plafond. Un paiement de client est une ligne par
--      versement : son plafond était juste, il ne change pas.
--   2. Devise (RB-05) : la fiche et le compte ont la même devise. L'écran le contrôlait seul, un appel direct rapprochait 600 CHF de 600 THB.
--      Devise d'un paiement : celle de son dossier (dossiers_resume, la devise de la facture), sinon celle de l'entreprise ; d'un net ou
--      d'une commission : celle de l'entreprise ; d'une dépense : la sienne.
--   3. Verrou de la fiche avant de lire son montant (validations simultanées, validation et annulation d'un paiement simultanées).
--   4. Message exact quand le montant dépasse la fiche sans que rien n'y soit déjà rapproché.
--   5. banque_nets_sortis(entreprise) (RB-02) : ce que la banque a déjà payé sur chaque net, pour le dire avant de payer un partenaire. Rendu à
--      qui lit déjà ce net dans Gestion, même sans droit Banque : mêmes conditions que les politiques de reservations_nets, reservations et
--      dossiers (« partenaires.nets », « dossiers.lire », et la portée du rôle : toute l'entreprise ou ses seuls dossiers). Identifiant du
--      net, total et date de la dernière sortie ; rien d'autre du relevé.
-- Ne dépend pas de la migration 236 (paiements des partenaires) et reste juste avant comme après elle.
-- À jouer après la 216. Rejouer la 206 ou la 216 ensuite remettrait leur banque_valider_ligne : rejouer alors la 217.
-- Rejouable. Retour : retour-217-banque-plafonds.sql. Contrôle : verif-banque-217.mjs.
begin;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'banque_rapprochements_cible_check' and pg_get_constraintdef(oid) like '%rembourse_recu%') then
    raise exception 'migration 217 : jouer d''abord la migration 216';
  end if;
end $$;

-- La devise d'une fiche, en majuscules ; nul si elle n'est réglée nulle part. Interne : l'appelant a déjà vérifié le droit de voir la fiche.
create or replace function banque_devise_fiche(p_cible text, p_id uuid) returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select upper(nullif(btrim(case
    when p_cible in ('paiement', 'rembourse_client') then (
      select coalesce(nullif(btrim(d.devise), ''), g.valeur ->> 'devise')
        from paiements p left join dossiers_resume d on d.dossier_id = p.dossier_id left join reglages g on g.entite_id = p.entite_id where p.id = p_id)
    when p_cible = 'depense' then (select devise from banque_depenses where id = p_id)
    else (select g.valeur ->> 'devise' from reservations_nets n join reglages g on g.entite_id = n.entite_id where n.id = p_id) end), ''))
$$;
revoke all on function banque_devise_fiche(text, uuid) from public, anon, authenticated;

create or replace function banque_valider_ligne(r banque_rapprochements) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  m banque_mouvements;
  v_cible uuid := r.cible_id;
  v_entite uuid;
  v_devise text;
  v_compte text;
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
    -- 217 : la fiche est verrouillée avant de lire son montant et ce qui est déjà validé sur elle. Deux validations sur la même fiche, ou une
    -- validation et l'annulation d'un paiement, passent l'une après l'autre : la seconde relit l'état laissé par la première.
    if r.cible in ('paiement', 'rembourse_client') then perform 1 from paiements where id = v_cible for update;
    elsif r.cible = 'depense' then perform 1 from banque_depenses where id = v_cible for update;
    else perform 1 from reservations_nets where id = v_cible for update; end if;
    -- 217 : la base compare des montants sans les convertir, donc la fiche et le compte ont la même devise. Un remboursement reçu d'un
    -- partenaire dit seulement de quel service il s'agit : son montant n'est comparé à rien. Une devise jamais réglée ne se juge pas.
    if r.cible <> 'rembourse_recu' then
      v_devise := banque_devise_fiche(r.cible, v_cible);
      select upper(nullif(btrim(devise), '')) into v_compte from banque_comptes where id = m.compte_id;
      if v_devise is not null and v_compte is not null and v_devise <> v_compte then
        raise exception 'Cette fiche est dans une autre devise que le compte' using errcode = '22023';
      end if;
    end if;
    -- Un remboursement client vise un remboursement noté dans le dossier (montant négatif), jamais un paiement reçu ; il ne le dépasse pas.
    -- Un remboursement reçu d'un partenaire n'a pas de plafond, voulu : le montant reversé peut différer du prix du service.
    if r.cible = 'rembourse_client' and coalesce((select montant from paiements where id = v_cible), 0) >= 0 then
      raise exception 'Un remboursement client vise un remboursement noté dans le dossier' using errcode = '22023';
    end if;
    v_total := case r.cible
      when 'paiement' then (select montant from paiements where id = v_cible)
      when 'rembourse_client' then (select abs(montant) from paiements where id = v_cible)
      when 'rembourse_recu' then null
      -- 217 : un net payé en partie (250 notés sur 600) se rapproche jusqu'au prévu ; payé plus que prévu, jusqu'au payé. greatest() ignore
      -- un montant absent ; les deux absents : aucun plafond, comme avant.
      when 'net' then (select greatest(net_paye, net_prevu) from reservations_nets where id = v_cible)
      when 'depense' then (select montant from banque_depenses where id = v_cible)
      -- 217 : même raisonnement pour une commission reçue en partie ; soldée (commission_recue_le), le reçu seul compte.
      else (select case when commission_recue_le is not null and commission_recue is not null then commission_recue else greatest(commission_recue, commission_prevue) end
              from reservations_nets where id = v_cible) end;
    select coalesce(sum(x.montant), 0) into v_deja from banque_rapprochements x
     where x.cible = r.cible and x.cible_id = v_cible and x.statut = 'valide' and x.id <> r.id;
    if v_total is not null and v_deja = 0 and r.montant > abs(v_total) then
      raise exception 'Ce montant dépasse celui de la fiche' using errcode = '22023';
    end if;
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

create or replace function banque_nets_sortis(p_entite uuid) returns table (net_id uuid, montant numeric, dernier date)
language sql stable security definer set search_path = public, pg_temp as $$
  select r.cible_id, sum(r.montant), max(m.date)
    from banque_rapprochements r
    join banque_mouvements m on m.id = r.mouvement_id
    join reservations_nets n on n.id = r.cible_id
    join reservations s on s.id = n.reservation_id
    join dossiers d on d.id = s.dossier_id
   where r.cible = 'net' and r.statut = 'valide' and n.entite_id = p_entite and d.entite_id = p_entite
     and coalesce(a_permission(p_entite, 'partenaires.nets') and a_permission(p_entite, 'dossiers.lire'), false)
     and (coalesce(voit_tout(p_entite), false) or d.responsable_id = auth.uid() or d.cree_par = auth.uid())
   group by r.cible_id
$$;
revoke all on function banque_nets_sortis(uuid) from public, anon;
grant execute on function banque_nets_sortis(uuid) to authenticated;

commit;
