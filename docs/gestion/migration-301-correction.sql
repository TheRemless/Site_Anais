-- Gestion : migration 301 (10.12.2026), valider et défaire une carte « correction » ou « rattachement » : une réservation, un dossier ou une
-- fiche cliente, sur une liste blanche de champs. Après la 300. Idempotente. Retour : retour-301-correction.sql. Contrôle : verif-agent-corrections.mjs.
--
-- SECURITY INVOKER : les politiques des tables décident, comme à l'écran. La fonction ajoute : la carte prise par moi, la cible et les colonnes
-- NOMMÉES PAR LA CARTE seulement, la version vue (updated_at) de chaque ligne écrite, le droit sur l'argent, et le journal pour défaire.
-- Aucun paiement n'est lu pour être écrit, aucun n'est supprimé.
begin;

do $$
begin
  if to_regclass('public.agent_corrections') is null then raise exception 'migration 301 : jouer d''abord la migration 300'; end if;
end $$;

-- Un net ou une commission déjà payés sur ce service ? Oui ou non seulement (la ligne des nets n'est pas lisible sans le droit).
create or replace function agent_service_paye(p_reservation uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from reservations r join reservations_nets n on n.reservation_id = r.id
    where r.id = p_reservation and a_permission(r.entite_id, 'dossiers.lire') and (coalesce(n.net_paye, 0) <> 0 or coalesce(n.commission_recue, 0) <> 0))
$$;
revoke all on function agent_service_paye(uuid) from public, anon;
grant execute on function agent_service_paye(uuid) to authenticated;

-- Les nets d'un service dont le partenaire ou le tarif change, en trois temps menés par agent_correction seule (le drapeau « gestion.agent_nets »
-- de la transaction : aucun appel direct) : « garder » les valeurs AVANT l'écriture (le déclencheur des nets les recalcule à l'écriture),
-- « vider » celles de l'ancien partenaire après (jamais un montant déjà payé ou reçu) et laisser la base les recalculer, « rendre » quand on
-- défait. SECURITY DEFINER : la personne qui corrige n'a pas toujours le droit de voir les nets ; les valeurs restent dans le journal, que
-- personne ne lit directement.
create or replace function agent_nets_partenaire(p_carte uuid, p_etape text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  c agent_cartes;
  j agent_corrections;
  r reservations;
  n reservations_nets;
  v_avant jsonb;
begin
  if coalesce(current_setting('gestion.agent_nets', true), '') <> p_carte::text or p_etape not in ('garder', 'vider', 'rendre') then
    raise exception 'Réponse invalide' using errcode = '42501';
  end if;
  select * into c from agent_cartes where id = p_carte and genre = 'correction' and donnees ->> 'cible' = 'reservation';
  if c.id is null or not agent_carte_visible(p_carte) then raise exception 'Réponse invalide' using errcode = '42501'; end if;
  select * into r from reservations where id = (c.donnees ->> 'cible_id')::uuid;
  if r.id is null or not a_permission(r.entite_id, 'dossiers.ecrire') then raise exception 'Réponse invalide' using errcode = '42501'; end if;
  if (p_etape = 'rendre' and (c.statut <> 'validee' or c.resultat ? 'defait_le'))
     or (p_etape <> 'rendre' and (c.statut <> 'proposee' or c.prise_par is distinct from auth.uid())) then
    raise exception 'Réponse invalide' using errcode = '42501';
  end if;
  select * into n from reservations_nets where reservation_id = r.id for update;
  if p_etape = 'garder' then
    if n.id is not null then
      insert into agent_corrections (carte_id, entite_id, avant, apres, nets, par)
      values (p_carte, r.entite_id, '{}'::jsonb, '{}'::jsonb, jsonb_build_object('net_prevu', n.net_prevu, 'net_prevu_auto', n.net_prevu_auto,
        'commission_prevue', n.commission_prevue, 'commission_prevue_auto', n.commission_prevue_auto), auth.uid())
      on conflict (carte_id) do update set nets = excluded.nets;
    end if;
    return;
  end if;
  select * into j from agent_corrections where carte_id = p_carte and entite_id = r.entite_id;
  v_avant := j.avant -> 'ligne';
  if j.carte_id is null then raise exception 'Réponse invalide' using errcode = '42501'; end if;
  if p_etape = 'vider' then
    if n.id is not null then
      update reservations_nets set
        net_prevu = case when net_paye is null and paye_le is null then null else net_prevu end,
        net_prevu_auto = case when net_paye is null and paye_le is null then null else net_prevu_auto end,
        commission_prevue = case when commission_recue is null and commission_recue_le is null then null else commission_prevue end,
        commission_prevue_auto = case when commission_recue is null and commission_recue_le is null then null else commission_prevue_auto end
      where id = n.id;
    end if;
    perform calculer_nets_reservation(r.id);
  elsif j.nets is not null then
    -- Seulement une fois le service revenu à son partenaire et à son tarif d'avant.
    if (v_avant ? 'partenaire_id' and r.partenaire_id is distinct from (v_avant ->> 'partenaire_id')::uuid)
       or (v_avant ? 'prestation_id' and r.prestation_id is distinct from (v_avant ->> 'prestation_id')::uuid)
       or (v_avant ? 'trajet_id' and r.trajet_id is distinct from (v_avant ->> 'trajet_id')::uuid) then
      raise exception 'Réponse invalide' using errcode = '42501';
    end if;
    update reservations_nets set
      net_prevu = case when net_paye is null and paye_le is null then (j.nets ->> 'net_prevu')::numeric else net_prevu end,
      net_prevu_auto = case when net_paye is null and paye_le is null then (j.nets ->> 'net_prevu_auto')::numeric else net_prevu_auto end,
      commission_prevue = case when commission_recue is null and commission_recue_le is null then (j.nets ->> 'commission_prevue')::numeric else commission_prevue end,
      commission_prevue_auto = case when commission_recue is null and commission_recue_le is null then (j.nets ->> 'commission_prevue_auto')::numeric else commission_prevue_auto end
    where reservation_id = r.id;
  end if;
end
$$;
revoke all on function agent_nets_partenaire(uuid, text) from public, anon;
grant execute on function agent_nets_partenaire(uuid, text) to authenticated;

create or replace function agent_correction(p_carte uuid, p_geste jsonb default null) returns jsonb
language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  c agent_cartes;
  v_cible text;
  v_id uuid;
  v_champs text[];
  v_permis text[];
  v jsonb;
  k text;
  r reservations;
  d dossiers;
  cl clients;
  doc documents;
  x jsonb;
  v_entite uuid;
  v_dossier uuid;
  v_client uuid;
  v_avant jsonb;
  v_avant_doc jsonb := '[]'::jsonb;
  v_apres_doc jsonb := '{}'::jsonb;
  v_apres timestamptz;
  v_res jsonb;
  v_journal jsonb;
  v_argent boolean;
  v_det_permis text[] := '{}';
begin
  select * into c from agent_cartes where id = p_carte and genre in ('correction', 'rattachement') for update;
  if not found then return jsonb_build_object('ok', false, 'raison', 'introuvable'); end if;
  v_cible := c.donnees ->> 'cible';
  v_id := (c.donnees ->> 'cible_id')::uuid;
  if v_cible not in ('reservation', 'dossier', 'client') or v_id is null then return jsonb_build_object('ok', false, 'raison', 'introuvable'); end if;

  -- ---- Défaire ------------------------------------------------------------------------------------------------------------------------------------
  if p_geste is null then
    if c.statut <> 'validee' or c.resultat is null then return jsonb_build_object('ok', false, 'raison', 'decidee', 'statut', c.statut, 'par', c.decide_par); end if;
    if c.resultat ? 'defait_le' then return jsonb_build_object('ok', true, 'deja', true, 'defait', true, 'resultat', c.resultat); end if;
    if (c.resultat ->> 'fait_le')::timestamptz < now() - interval '60 minutes' then return jsonb_build_object('ok', false, 'raison', 'delai'); end if;
    v_journal := agent_journal_lire(p_carte);
    if v_journal ? 'refus' then return jsonb_build_object('ok', false, 'raison', 'droit'); end if;
    if v_journal is null or v_journal -> 'avant' = '{}'::jsonb then return jsonb_build_object('ok', false, 'raison', 'ecran'); end if;
    v := v_journal -> 'avant' -> 'ligne';
    begin
      -- La ligne et les documents doivent être exactement ceux que la correction a laissés.
      for x in select e from jsonb_array_elements(coalesce(v_journal -> 'avant' -> 'documents', '[]'::jsonb)) e order by e ->> 'id' loop
        select * into doc from documents where id = (x ->> 'id')::uuid for update;
        if not found or doc.updated_at is distinct from ((v_journal -> 'apres' -> 'documents') ->> (x ->> 'id'))::timestamptz then return jsonb_build_object('ok', false, 'raison', 'change_document'); end if;
      end loop;
      if v_cible = 'reservation' then
        select * into r from reservations where id = v_id for update;
        if not found or r.updated_at is distinct from (v_journal -> 'apres' ->> 'vu')::timestamptz then return jsonb_build_object('ok', false, 'raison', 'change'); end if;
        v_entite := r.entite_id;
      elsif v_cible = 'dossier' then
        select * into d from dossiers where id = v_id for update;
        if not found or d.updated_at is distinct from (v_journal -> 'apres' ->> 'vu')::timestamptz then return jsonb_build_object('ok', false, 'raison', 'change'); end if;
        v_entite := d.entite_id;
      else
        select * into cl from clients where id = v_id for update;
        if not found or cl.updated_at is distinct from (v_journal -> 'apres' ->> 'vu')::timestamptz then return jsonb_build_object('ok', false, 'raison', 'change'); end if;
        v_entite := cl.entite_id;
      end if;
      if not a_permission(v_entite, case when v_cible = 'client' then 'clients.ecrire' else 'dossiers.ecrire' end) then return jsonb_build_object('ok', false, 'raison', 'droit'); end if;
      if (v ? 'montant_vente' or v ? 'paye_sur_place') and not a_permission(v_entite, 'finances.voir') then return jsonb_build_object('ok', false, 'raison', 'droit'); end if;
      -- Un net ou une commission payés depuis : le partenaire et le mode de règlement ne se remettent plus en arrière.
      if (v ? 'partenaire_id' or v ? 'paye_sur_place') and agent_service_paye(v_id) then return jsonb_build_object('ok', false, 'raison', 'paiement'); end if;
      -- Un paiement reçu depuis la correction d'un montant : le remettre en arrière laisserait un trop-perçu ou un reste faux.
      if (v ? 'montant_vente' or v ? 'paye_sur_place') and exists (select 1 from paiements p join reservations z on z.dossier_id = p.dossier_id
          where z.id = v_id and greatest(p.created_at, p.updated_at) > (c.resultat ->> 'fait_le')::timestamptz) then
        return jsonb_build_object('ok', false, 'raison', 'paiement');
      end if;
      for x in select e from jsonb_array_elements(coalesce(v_journal -> 'avant' -> 'documents', '[]'::jsonb)) e order by e ->> 'id' loop
        update documents set contenu = x -> 'contenu' where id = (x ->> 'id')::uuid;
        if not found then raise exception 'carte_refus:droit' using errcode = 'P0001'; end if;
      end loop;
      if v_cible = 'reservation' then
        update reservations set
          partenaire_id = case when v ? 'partenaire_id' then (v ->> 'partenaire_id')::uuid else partenaire_id end,
          prestation_id = case when v ? 'prestation_id' then (v ->> 'prestation_id')::uuid else prestation_id end,
          trajet_id = case when v ? 'trajet_id' then (v ->> 'trajet_id')::uuid else trajet_id end,
          paye_sur_place = case when v ? 'paye_sur_place' then (v ->> 'paye_sur_place')::boolean else paye_sur_place end,
          lieu_pickup = case when v ? 'lieu_pickup' then coalesce(v ->> 'lieu_pickup', '') else lieu_pickup end,
          heure_pickup = case when v ? 'heure_pickup' then coalesce(v ->> 'heure_pickup', '') else heure_pickup end,
          personnes = case when v ? 'personnes' then v -> 'personnes' else personnes end,
          montant_vente = case when v ? 'montant_vente' then (v ->> 'montant_vente')::numeric else montant_vente end,
          libelle = case when v ? 'libelle' then v ->> 'libelle' else libelle end,
          details = case when v ? 'details' then v -> 'details' else details end
        where id = v_id returning updated_at into v_apres;
      elsif v_cible = 'dossier' then
        update dossiers set
          notes = case when v ? 'notes' then v ->> 'notes' else notes end,
          date_depart = case when v ? 'date_depart' then (v ->> 'date_depart')::date else date_depart end,
          date_retour = case when v ? 'date_retour' then (v ->> 'date_retour')::date else date_retour end,
          client_id = case when v ? 'client_id' then (v ->> 'client_id')::uuid else client_id end
        where id = v_id returning updated_at into v_apres;
      else
        update clients set
          nom = case when v ? 'nom' then v ->> 'nom' else nom end,
          prenom = case when v ? 'prenom' then v ->> 'prenom' else prenom end,
          telephone = case when v ? 'telephone' then v ->> 'telephone' else telephone end,
          adresse = case when v ? 'adresse' then v ->> 'adresse' else adresse end
        where id = v_id returning updated_at into v_apres;
      end if;
      if v_apres is null then raise exception 'carte_refus:droit' using errcode = 'P0001'; end if;
      if v_cible = 'reservation' and (v ? 'partenaire_id' or v ? 'prestation_id' or v ? 'trajet_id') then
        perform set_config('gestion.agent_nets', p_carte::text, true);
        perform agent_nets_partenaire(p_carte, 'rendre');
        perform set_config('gestion.agent_nets', '', true);
      end if;
    exception when others then
      if sqlerrm like 'carte_refus:%' then return jsonb_build_object('ok', false, 'raison', substr(sqlerrm, 13)); end if;
      raise;
    end;
    perform set_config('gestion.agent_argent', '1', true);
    update agent_cartes set resultat = resultat || jsonb_build_object('defait_le', now(), 'defait_par', auth.uid()) where id = c.id returning resultat into v_res;
    perform set_config('gestion.agent_argent', '', true);
    return jsonb_build_object('ok', true, 'defait', true, 'resultat', v_res);
  end if;

  -- ---- Écrire -------------------------------------------------------------------------------------------------------------------------------------
  if c.statut = 'validee' and c.resultat is not null then return jsonb_build_object('ok', true, 'deja', true, 'resultat', c.resultat); end if;
  if c.statut <> 'proposee' then return jsonb_build_object('ok', false, 'raison', 'decidee', 'statut', c.statut, 'par', c.decide_par); end if;
  if c.prise_le is null or c.prise_par is distinct from auth.uid() then
    return jsonb_build_object('ok', false, 'raison', case when c.prise_le is null then 'libre' else 'reprise' end, 'par', c.prise_par);
  end if;
  v := p_geste -> 'valeurs';
  if jsonb_typeof(v) is distinct from 'object' or v = '{}'::jsonb or coalesce(p_geste ->> 'vu', '') = '' or jsonb_typeof(coalesce(p_geste -> 'documents', '[]'::jsonb)) is distinct from 'array' then
    raise exception 'Réponse invalide' using errcode = '22023';
  end if;
  select coalesce(array_agg(y ->> 'champ'), '{}') into v_champs from jsonb_array_elements(coalesce(c.donnees -> 'changements', '[]'::jsonb)) y;
  -- Les colonnes qu'une liste de champs permet d'écrire, par cible. Le geste de l'écran ne vise rien d'autre.
  select coalesce(array_agg(distinct col), '{}') into v_permis from (
    select unnest(case v_cible || '.' || f
      when 'reservation.partenaire' then array['partenaire_id', 'prestation_id', 'trajet_id', 'paye_sur_place', 'details', 'montant_vente']
      when 'reservation.reglement' then array['paye_sur_place']
      when 'reservation.modele_voucher' then array['details']
      when 'reservation.sens' then array['details']
      when 'reservation.lieu_pickup' then array['lieu_pickup']
      when 'reservation.drop_off' then array['details']
      when 'reservation.heure_pickup' then array['heure_pickup']
      when 'reservation.adultes' then array['personnes', 'details', 'montant_vente']
      when 'reservation.enfants' then array['personnes', 'details', 'montant_vente']
      when 'reservation.prix' then array['montant_vente']
      when 'reservation.libelle' then array['libelle']
      when 'dossier.notes' then array['notes']
      when 'dossier.date_depart' then array['date_depart']
      when 'dossier.date_retour' then array['date_retour']
      when 'dossier.client_id' then array['client_id']
      when 'client.nom' then array['nom']
      when 'client.prenom' then array['prenom']
      when 'client.telephone' then array['telephone']
      when 'client.hotel' then array['adresse']
      else array[]::text[] end) as col
    from unnest(v_champs) f) x;
  for k in select jsonb_object_keys(v) loop
    if not (k = any (v_permis)) then raise exception 'Réponse invalide' using errcode = '22023'; end if;
  end loop;
  begin
    if v_cible = 'reservation' then
      select * into r from reservations where id = v_id for update;
      if not found then return jsonb_build_object('ok', false, 'raison', 'introuvable'); end if;
      v_entite := r.entite_id; v_dossier := r.dossier_id;
      if not a_permission(v_entite, 'dossiers.ecrire') then return jsonb_build_object('ok', false, 'raison', 'droit'); end if;
      if r.statut = 'annule' then return jsonb_build_object('ok', false, 'raison', 'annule'); end if;
      if r.updated_at is distinct from (p_geste ->> 'vu')::timestamptz then return jsonb_build_object('ok', false, 'raison', 'change'); end if;
      -- Les clés de « details » changées doivent être celles des champs de la carte.
      select coalesce(array_agg(distinct cle), '{}') into v_det_permis from (
        select unnest(case f when 'modele_voucher' then array['modele_voucher'] when 'sens' then array['type_trajet', 'programme_trajet', 'duree_h', 'drop_off']
          when 'drop_off' then array['drop_off'] when 'partenaire' then array['pickup_zone', 'lignes_ids'] when 'adultes' then array['lignes_ids'] when 'enfants' then array['lignes_ids'] else array[]::text[] end) cle
        from unnest(v_champs) f) q;
      -- Un montant sans que la carte change le prix ou les personnes : seulement quand un autre partenaire retire des lignes d'option, jamais plus.
      if v ? 'montant_vente' and not (v_champs && array['prix', 'adultes', 'enfants'])
         and (v ->> 'montant_vente')::numeric is distinct from r.montant_vente
         and not coalesce(jsonb_typeof(v -> 'details' -> 'lignes_ids') = 'array' and jsonb_typeof(r.details -> 'lignes_ids') = 'array'
              and (r.details -> 'lignes_ids') @> (v -> 'details' -> 'lignes_ids')
              and jsonb_array_length(v -> 'details' -> 'lignes_ids') < jsonb_array_length(r.details -> 'lignes_ids')
              and (v ->> 'montant_vente')::numeric <= r.montant_vente, false) then
        raise exception 'Réponse invalide' using errcode = '22023';
      end if;
      if v ? 'details' then
        for k in select key from jsonb_each(coalesce(r.details, '{}'::jsonb)) union select key from jsonb_each(v -> 'details') loop
          if (r.details -> k) is distinct from (v -> 'details' -> k) and not (k = any (v_det_permis)) then raise exception 'Réponse invalide' using errcode = '22023'; end if;
        end loop;
      end if;
      -- Un autre partenaire ou un autre mode de règlement sur un service dont de l'argent est déjà noté payé : à reprendre à la main.
      if ((v ? 'partenaire_id' and (v ->> 'partenaire_id')::uuid is distinct from r.partenaire_id) or (v ? 'paye_sur_place' and (v ->> 'paye_sur_place')::boolean is distinct from r.paye_sur_place))
         and agent_service_paye(r.id) then return jsonb_build_object('ok', false, 'raison', 'paiement'); end if;
      v_argent := (v ? 'montant_vente' and (v ->> 'montant_vente')::numeric is distinct from r.montant_vente) or (v ? 'paye_sur_place' and (v ->> 'paye_sur_place')::boolean is distinct from r.paye_sur_place);
    elsif v_cible = 'dossier' then
      select * into d from dossiers where id = v_id for update;
      if not found then return jsonb_build_object('ok', false, 'raison', 'introuvable'); end if;
      v_entite := d.entite_id; v_dossier := d.id;
      if not a_permission(v_entite, 'dossiers.ecrire') then return jsonb_build_object('ok', false, 'raison', 'droit'); end if;
      if d.annule then return jsonb_build_object('ok', false, 'raison', 'annule'); end if;
      if d.updated_at is distinct from (p_geste ->> 'vu')::timestamptz then return jsonb_build_object('ok', false, 'raison', 'change'); end if;
      -- Un autre client : celui que la carte nomme, lisible par la personne.
      if v ? 'client_id' then
        if (v ->> 'client_id') is distinct from (select y ->> 'valeur' from jsonb_array_elements(c.donnees -> 'changements') y where y ->> 'champ' = 'client_id') then raise exception 'Réponse invalide' using errcode = '22023'; end if;
        if not exists (select 1 from clients where id = (v ->> 'client_id')::uuid) then return jsonb_build_object('ok', false, 'raison', 'droit'); end if;
      end if;
      v_argent := false;
    else
      select * into cl from clients where id = v_id for update;
      if not found then return jsonb_build_object('ok', false, 'raison', 'introuvable'); end if;
      v_entite := cl.entite_id; v_client := cl.id;
      if not a_permission(v_entite, 'clients.ecrire') then return jsonb_build_object('ok', false, 'raison', 'droit'); end if;
      if cl.updated_at is distinct from (p_geste ->> 'vu')::timestamptz then return jsonb_build_object('ok', false, 'raison', 'change'); end if;
      if v ? 'nom' and btrim(coalesce(v ->> 'nom', '')) = '' then raise exception 'Réponse invalide' using errcode = '22023'; end if;
      v_argent := false;
    end if;
    -- L'argent : le droit de le voir, et les documents avec le droit de les écrire.
    if (v_argent or jsonb_array_length(coalesce(p_geste -> 'documents', '[]'::jsonb)) > 0) and not a_permission(v_entite, 'finances.voir') then return jsonb_build_object('ok', false, 'raison', 'droit'); end if;
    if jsonb_array_length(coalesce(p_geste -> 'documents', '[]'::jsonb)) > 0 then
      if v_cible <> 'reservation' or not a_permission(v_entite, 'documents.ecrire') then return jsonb_build_object('ok', false, 'raison', 'droit'); end if;
    end if;
    for x in select e from jsonb_array_elements(coalesce(p_geste -> 'documents', '[]'::jsonb)) e order by e ->> 'id' loop
      select * into doc from documents where id = (x ->> 'id')::uuid and dossier_id = v_dossier for update;
      if not found then return jsonb_build_object('ok', false, 'raison', 'introuvable'); end if;
      if coalesce(x ->> 'vu', '') = '' or doc.updated_at is distinct from (x ->> 'vu')::timestamptz then return jsonb_build_object('ok', false, 'raison', 'change_document'); end if;
      if jsonb_typeof(x -> 'contenu') is distinct from 'object' then raise exception 'Réponse invalide' using errcode = '22023'; end if;
      v_avant_doc := v_avant_doc || jsonb_build_array(jsonb_build_object('id', doc.id, 'contenu', doc.contenu));
    end loop;
    -- Ce qu'il y avait, colonne par colonne écrite.
    v_avant := (select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) from jsonb_each(case v_cible when 'reservation' then to_jsonb(r) when 'dossier' then to_jsonb(d) else to_jsonb(cl) end) where v ? key);
    for x in select e from jsonb_array_elements(coalesce(p_geste -> 'documents', '[]'::jsonb)) e order by e ->> 'id' loop
      update documents set contenu = x -> 'contenu' where id = (x ->> 'id')::uuid and dossier_id = v_dossier returning * into doc;
      if not found then raise exception 'carte_refus:droit' using errcode = 'P0001'; end if;
      v_apres_doc := v_apres_doc || jsonb_build_object(doc.id::text, doc.updated_at);
    end loop;
    if v_cible = 'reservation' and (v ? 'partenaire_id' or v ? 'prestation_id' or v ? 'trajet_id') then
      perform set_config('gestion.agent_nets', c.id::text, true);
      perform agent_nets_partenaire(c.id, 'garder');
    end if;
    if v_cible = 'reservation' then
      update reservations set
        partenaire_id = case when v ? 'partenaire_id' then (v ->> 'partenaire_id')::uuid else partenaire_id end,
        prestation_id = case when v ? 'prestation_id' then (v ->> 'prestation_id')::uuid else prestation_id end,
        trajet_id = case when v ? 'trajet_id' then (v ->> 'trajet_id')::uuid else trajet_id end,
        paye_sur_place = case when v ? 'paye_sur_place' then (v ->> 'paye_sur_place')::boolean else paye_sur_place end,
        lieu_pickup = case when v ? 'lieu_pickup' then coalesce(v ->> 'lieu_pickup', '') else lieu_pickup end,
        heure_pickup = case when v ? 'heure_pickup' then coalesce(v ->> 'heure_pickup', '') else heure_pickup end,
        personnes = case when v ? 'personnes' then v -> 'personnes' else personnes end,
        montant_vente = case when v ? 'montant_vente' then (v ->> 'montant_vente')::numeric else montant_vente end,
        libelle = case when v ? 'libelle' then v ->> 'libelle' else libelle end,
        details = case when v ? 'details' then v -> 'details' else details end
      where id = v_id returning updated_at into v_apres;
    elsif v_cible = 'dossier' then
      update dossiers set
        notes = case when v ? 'notes' then v ->> 'notes' else notes end,
        date_depart = case when v ? 'date_depart' then (v ->> 'date_depart')::date else date_depart end,
        date_retour = case when v ? 'date_retour' then (v ->> 'date_retour')::date else date_retour end,
        client_id = case when v ? 'client_id' then (v ->> 'client_id')::uuid else client_id end
      where id = v_id returning updated_at into v_apres;
    else
      update clients set
        nom = case when v ? 'nom' then v ->> 'nom' else nom end,
        prenom = case when v ? 'prenom' then v ->> 'prenom' else prenom end,
        telephone = case when v ? 'telephone' then v ->> 'telephone' else telephone end,
        adresse = case when v ? 'adresse' then v ->> 'adresse' else adresse end
      where id = v_id returning updated_at into v_apres;
    end if;
    if v_apres is null then raise exception 'carte_refus:droit' using errcode = 'P0001'; end if;
    -- La ligne du journal suit la fiche cliente : effacée avec elle (effacement d'une personne).
    if v_client is null and v_dossier is not null then select client_id into v_client from dossiers where id = v_dossier; end if;
    perform agent_journal_ecrire(c.id, v_entite, v_client, v_dossier, jsonb_build_object('ligne', v_avant, 'documents', v_avant_doc), jsonb_build_object('vu', v_apres, 'documents', v_apres_doc));
    -- Partenaire ou tarif changé : le net et la commission de l'ancien ne le suivent pas (même règle que la fiche de la réservation).
    if v_cible = 'reservation' and (v ? 'partenaire_id' or v ? 'prestation_id' or v ? 'trajet_id') then
      perform agent_nets_partenaire(c.id, 'vider');
      perform set_config('gestion.agent_nets', '', true);
    end if;
  exception when others then
    if sqlerrm like 'carte_refus:%' then return jsonb_build_object('ok', false, 'raison', substr(sqlerrm, 13)); end if;
    raise;
  end;
  perform set_config('gestion.agent_argent', '1', true);
  update agent_cartes set statut = 'validee', resultat = jsonb_build_object('fait_le', now(), 'fait_par', auth.uid(), 'dossier_id', v_dossier, 'defaire', jsonb_build_object('journal', true))
   where id = c.id returning resultat into v_res;
  perform set_config('gestion.agent_argent', '', true);
  return jsonb_build_object('ok', true, 'resultat', v_res);
end
$$;
revoke all on function agent_correction(uuid, jsonb) from public, anon;
grant execute on function agent_correction(uuid, jsonb) to authenticated;

commit;
