-- Gestion : retour de la migration 216 (02.12.2026). Remet la contrainte des natures, banque_cible_visible et banque_valider_ligne de la
-- migration 206, banque_rapprochements_import de la 213, mot pour mot.
-- Refusé tant qu'un rapprochement proposé ou validé porte une nature de la 216 : les reclasser d'abord (« Rouvrir » puis expliquer
-- autrement) ; le nombre est donné. Les propositions refusées (historique) de ces natures passent en « autre », sans fiche. Rejouable.
begin;

do $$
declare n integer;
begin
  select count(*) into n from banque_rapprochements where cible in ('rembourse_recu', 'rembourse_client', 'retrait', 'pret_recu', 'pret_rembourse', 'erreur') and statut in ('propose', 'valide');
  if n > 0 then
    raise exception 'retour 216 : % rapprochement(s) portent une nature de la migration 216 : les reclasser d''abord', n;
  end if;
end $$;

update banque_rapprochements set cible = 'autre', cible_id = null, cible_entite_id = null
 where cible in ('rembourse_recu', 'rembourse_client', 'retrait', 'pret_recu', 'pret_rembourse', 'erreur') and statut = 'refuse';
alter table banque_rapprochements drop constraint if exists banque_rapprochements_cible_check;
alter table banque_rapprochements add constraint banque_rapprochements_cible_check check (cible in ('paiement', 'net', 'commission', 'depense', 'salaire', 'transfert', 'apport', 'autre'));

create or replace function banque_cible_visible(p_org uuid, p_cible text, p_id uuid) returns uuid
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  e uuid;
begin
  if p_id is null then return null; end if;
  if p_cible = 'paiement' then
    select entite_id into e from paiements where id = p_id;
    if e is null or organisation_de(e) is distinct from p_org or not a_permission(e, 'finances.voir') then raise exception 'Paiement introuvable' using errcode = '42501'; end if;
  elsif p_cible in ('net', 'commission') then
    select entite_id into e from reservations_nets where id = p_id;
    if e is null or organisation_de(e) is distinct from p_org or not a_permission(e, 'partenaires.nets') then raise exception 'Service introuvable' using errcode = '42501'; end if;
  elsif p_cible = 'depense' then
    select entite_id into e from banque_depenses where id = p_id and annule_le is null;
    if e is null or organisation_de(e) is distinct from p_org or not banque_peut(e, 'banque.voir') then raise exception 'Dépense introuvable' using errcode = '42501'; end if;
  else
    raise exception 'Cette sorte de rapprochement ne prend pas de fiche' using errcode = '22023';
  end if;
  return e;
end
$$;
revoke all on function banque_cible_visible(uuid, text, uuid) from public, anon, authenticated;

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
  if (r.cible in ('paiement', 'commission', 'apport') and m.montant < 0) or (r.cible in ('net', 'depense', 'salaire') and m.montant > 0) then
    raise exception 'Cette sorte de rapprochement ne va pas dans le sens du mouvement' using errcode = '22023';
  end if;
  -- Une fiche ne s'explique pas au-delà de son montant, tous mouvements confondus. Le droit de la voir est vérifié d'abord : le montant
  -- d'une fiche qu'on ne voit pas ne se devine pas par le message d'erreur.
  -- Une dépense existante aussi : une dépense de 5 n'explique pas plusieurs mouvements (relecture R407-03).
  if r.cible in ('paiement', 'net', 'commission', 'depense') and v_cible is not null then
    v_entite := banque_cible_visible(m.organisation_id, r.cible, v_cible);
    v_total := case r.cible
      when 'paiement' then (select montant from paiements where id = v_cible)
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
  elsif r.cible in ('paiement', 'net', 'commission', 'depense') then
    v_entite := banque_cible_visible(m.organisation_id, r.cible, v_cible);
  end if;
  update banque_rapprochements set statut = 'valide', cible_id = v_cible, cible_entite_id = coalesce(v_entite, cible_entite_id), decide_le = now(), decide_par = auth.uid()
   where id = r.id;
  perform banque_apprendre(m, r.apprendre);
end
$$;
revoke all on function banque_valider_ligne(banque_rapprochements) from public, anon, authenticated;

create or replace function banque_rapprochements_import(p_import uuid)
returns table (id uuid, mouvement_id uuid, lot uuid, cible text, cible_id uuid, cible_entite_id uuid, montant numeric, categorie text,
               libelle text, apprendre jsonb, origine text, confiance smallint, raison text, statut text, propose_le timestamptz, decide_le timestamptz,
               libelle_masque boolean)
language sql stable security definer set search_path = public, pg_temp as $$
  with masques as (select x as id from banque_mouvements_masques() x),
       depenses as (select x as id from banque_depenses_masquees() x)
  select r.id, r.mouvement_id, r.lot, r.cible, case when s.cache then null else r.cible_id end,
         case when s.cache then null else r.cible_entite_id end, r.montant, r.categorie,
         case when v.voit then r.libelle else '' end, case when s.cache then '{}'::jsonb else r.apprendre end, r.origine, r.confiance,
         -- La raison est écrite par l'IA et peut nommer quelqu'un : pour les sortes sans fiche, elle demande « finances.voir » dans
         -- l'entreprise du compte.
         case when v.voit and (r.cible in ('paiement', 'net', 'commission') or a_permission(i.entite_id, 'finances.voir')) then r.raison else '' end, r.statut, r.propose_le, r.decide_le, not v.voit
    from banque_imports i
    join banque_mouvements m on m.import_id = i.id
    join banque_rapprochements r on r.mouvement_id = m.id
    cross join lateral (select
      m.id in (select masques.id from masques)
      or ((r.cible = 'salaire' or r.categorie = 'salaires') and not coalesce(a_permission(r.entite_id, 'salaires.voir'), false))
      or (r.cible = 'depense' and r.cible_id is not null and r.cible_id in (select depenses.id from depenses)) as cache) s
    cross join lateral (select not s.cache and case
      when r.cible = 'paiement' then coalesce(r.cible_entite_id is not null and organisation_de(r.cible_entite_id) = i.organisation_id and a_permission(r.cible_entite_id, 'finances.voir'), false)
      when r.cible in ('net', 'commission') then coalesce(r.cible_entite_id is not null and organisation_de(r.cible_entite_id) = i.organisation_id and a_permission(r.cible_entite_id, 'partenaires.nets'), false)
      else true end as voit) v
   where i.id = p_import and r.statut in ('propose', 'valide') and coalesce(banque_peut(i.entite_id, 'banque.voir'), false)
$$;
revoke all on function banque_rapprochements_import(uuid) from public, anon;
grant execute on function banque_rapprochements_import(uuid) to authenticated;

commit;
