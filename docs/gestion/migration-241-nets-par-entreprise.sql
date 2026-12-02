-- Gestion : migration 241 (02.12.2026), nets : lecture du catalogue par entreprise. Le net, la commission et les noms du catalogue
-- affichés pour une réservation se lisent dans le catalogue de l'entreprise de cette réservation.
-- À exécuter une seule fois, sans ordre à respecter avec l'outil (aucun écran n'appelle ces fonctions autrement). Idempotente.
-- Ne modifie aucune donnée : un net ou une commission déjà écrits restent.
-- Retour en arrière : retour-241-nets-par-entreprise.sql. Contrôle : verif-nets-par-entreprise.mjs et verif-etancheite.mjs.
--
--   net_catalogue_ligne        reçoit l'entreprise (l'ancienne signature est retirée)
--   net_reservation_calcule    document, trajet, prestation et options de l'entreprise de la réservation (texte de la 130)
--   calculer_nets_reservation  règle de commission d'un partenaire de l'entreprise de la réservation (texte de la 32)
--   analyse_faits, partenaire_courses_de, partenaire_notif_courses  libellés du catalogue, même règle (textes des 174, 131 et 128)
-- Même règle pour la démo : src/gestion/js/nets-base-local.mjs.
begin;

drop function if exists net_catalogue_ligne(text, text, boolean);

create or replace function net_catalogue_ligne(p_entite uuid, p_prestation text, p_trajet text, p_enfant boolean) returns numeric
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  uuid_re constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  res numeric;
begin
  if p_trajet ~ uuid_re then
    select case when p_enfant then n.net_enfant else n.net_adulte end into res from trajets_nets n where n.trajet_id = p_trajet::uuid and n.entite_id = p_entite;
    return res;
  end if;
  if p_prestation ~ uuid_re then
    select case when p_enfant then coalesce(n.net_enfant, n.net) else n.net end into res
    from prestations p join prestations_nets n on n.prestation_id = p.id where p.id = p_prestation::uuid and p.entite_id = p_entite and not p.sur_place;
    return res;
  end if;
  return null;
end
$$;

create or replace function net_reservation_calcule(r reservations, out net numeric, out complet boolean)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  ids text[];
  doc_contenu jsonb;
  doc_nets jsonb;
  l jsonb;
  q numeric;
  brut numeric;
  ln numeric;
  enfant boolean;
  trouve boolean := false;
  a numeric := coalesce(nombre_json(r.personnes->'adultes'), 0);
  e numeric := coalesce(nombre_json(r.personnes->'enfants'), 0);
  p prestations%rowtype;
  pn prestations_nets%rowtype;
  t trajets%rowtype;
  tn trajets_nets%rowtype;
begin
  net := null;
  complet := true;
  -- 1. Les lignes de facture (ou du devis) qui ont donné la réservation.
  ids := array(select distinct x from unnest(array[nullif(r.ligne_id, '')] || array(select jsonb_array_elements_text(case when jsonb_typeof(r.details->'lignes_ids') = 'array' then r.details->'lignes_ids' else '[]'::jsonb end))) x where x is not null);
  if cardinality(ids) > 0 then
    select d.contenu, coalesce(dn.nets, '{}'::jsonb) into doc_contenu, doc_nets
    from documents d left join documents_nets dn on dn.document_id = d.id
    where d.dossier_id = r.dossier_id and d.entite_id = r.entite_id and d.type in ('facture', 'devis') and jsonb_typeof(d.contenu->'lignes') = 'array'
      and exists (select 1 from jsonb_array_elements(d.contenu->'lignes') x where x->>'id' = any (ids))
    order by (d.type = 'facture') desc, d.updated_at desc
    limit 1;
    if doc_contenu is not null then
      for l in select x from jsonb_array_elements(doc_contenu->'lignes') x where x->>'id' = any (ids) and coalesce(x->>'kind', 'ligne') not in ('texte', 'remise') loop
        trouve := true;
        q := coalesce(nombre_json(l->'qte'), 1);
        brut := case when nombre_json(l->'unite') is not null and nombre_json(l->'qte') is not null then nombre_json(l->'unite') * nombre_json(l->'qte') else nombre_json(l->'montant') end;
        enfant := coalesce(l->>'intro', '') ~* '(enfant|child)' or coalesce(nullif(l->>'titre', ''), l->>'libelle', '') ~* ',\s*(child|enfant)\M';
        ln := coalesce(nombre_json(doc_nets->(l->>'id')), net_catalogue_ligne(r.entite_id, l->>'prestation_id', l->>'trajet_id', enfant));
        if ln is not null then
          net := coalesce(net, 0) + round(ln * q, 2);
        elsif coalesce(brut, 0) > 0 then
          complet := false;
        end if;
      end loop;
    end if;
  end if;
  if trouve then
    if not complet then net := null; end if;
    return;
  end if;
  -- 2. Sans ligne trouvée : le tarif de la réservation et ses personnes.
  if r.trajet_id is not null then
    select * into t from trajets where id = r.trajet_id and entite_id = r.entite_id;
    if t.id is null then complet := false; return; end if;
    select * into tn from trajets_nets where trajet_id = t.id;
    if a > 0 then
      if tn.net_adulte is not null then net := round(tn.net_adulte * a, 2); else complet := false; end if;
    end if;
    if e > 0 and t.prix_enfant is not null then
      if tn.net_enfant is not null then net := coalesce(net, 0) + round(tn.net_enfant * e, 2); else complet := false; end if;
    end if;
    if not complet then net := null; end if;
    return;
  end if;
  if r.prestation_id is not null then
    select * into p from prestations where id = r.prestation_id and entite_id = r.entite_id;
    if p.id is null or p.sur_place then complet := false; return; end if;
    select * into pn from prestations_nets where prestation_id = p.id;
    q := case
      when p.unite = 'day' then greatest(1, coalesce(nullif(nombre_json(r.details->'jours'), 0), 1))
      when p.unite = 'sup' then greatest(0, a + e - 2)
      else coalesce(nullif(case p.unite when 'pp' then a + e when 'ad' then a when 'ch' then e else 1 end, 0), 1)
    end;
    if pn.net is not null then net := round(pn.net * q, 2); else complet := false; end if;
    -- Les options d'un service sans ligne de facture (service ajouté par carte, migration 130) : leur net compte aussi, pour leur quantité.
    for l in select x from jsonb_array_elements(case when jsonb_typeof(r.details->'options') = 'array' then r.details->'options' else '[]'::jsonb end) x loop
      ln := net_catalogue_ligne(r.entite_id, l->>'prestation_id', null, false);
      if ln is not null then net := coalesce(net, 0) + round(ln * coalesce(nombre_json(l->'qte'), 1), 2); else complet := false; end if;
    end loop;
    if not complet then net := null; end if;
    return;
  end if;
  -- Service hors catalogue : aucun net connu.
  complet := false;
end
$$;

create or replace function calculer_nets_reservation(p_id uuid, p_vides_seulement boolean default false, p_suivre_net boolean default true) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  r reservations%rowtype;
  n reservations_nets%rowtype;
  c record;
  regle jsonb;
  net_gere boolean;
  com_gere boolean;
  net_pour_com numeric;
  v_com numeric;
  n_net numeric;
  n_net_auto numeric;
  n_com numeric;
  n_com_auto numeric;
begin
  select * into r from reservations where id = p_id;
  if r.id is null or r.statut = 'annule' then return false; end if;
  if not exists (select 1 from reglages g where g.entite_id = r.entite_id and g.valeur @> '{"fonctionnement":"excursions"}') then return false; end if;
  if exists (select 1 from dossiers d where d.id = r.dossier_id and d.annule) then return false; end if;
  select * into n from reservations_nets where reservation_id = r.id for update;
  net_gere := n.id is null or (n.net_paye is null and n.paye_le is null and (n.net_prevu is null or (p_suivre_net and not p_vides_seulement and n.net_prevu = n.net_prevu_auto)));
  com_gere := n.id is null or (n.commission_recue is null and n.commission_recue_le is null and (n.commission_prevue is null or (not p_vides_seulement and n.commission_prevue = n.commission_prevue_auto)));
  if not net_gere and not com_gere then return false; end if;
  select * into c from net_reservation_calcule(r);
  n_net := case when net_gere then c.net else n.net_prevu end;
  n_net_auto := case when net_gere then c.net else n.net_prevu_auto end;
  if com_gere then
    if r.paye_sur_place and r.partenaire_id is not null then
      select pp.commission_regle into regle from partenaires_prives pp where pp.partenaire_id = r.partenaire_id and pp.entite_id = r.entite_id;
      net_pour_com := case when net_gere then (case when c.complet then c.net end) else n.net_prevu end;
      v_com := commission_calculee(regle, r.montant_vente, net_pour_com, coalesce(nombre_json(r.personnes->'adultes'), 0), coalesce(nombre_json(r.personnes->'enfants'), 0));
    end if;
    n_com := v_com;
    n_com_auto := v_com;
  else
    n_com := n.commission_prevue;
    n_com_auto := n.commission_prevue_auto;
  end if;
  -- Rattrapage : une valeur vide reste vide si rien ne se calcule, sans toucher à la valeur auto.
  if p_vides_seulement then
    if n_net is null then n_net_auto := n.net_prevu_auto; end if;
    if n_com is null then n_com_auto := n.commission_prevue_auto; end if;
  end if;
  if n.id is null then
    if n_net is null and n_com is null then return false; end if;
    insert into reservations_nets (entite_id, reservation_id, net_prevu, net_prevu_auto, commission_prevue, commission_prevue_auto)
    values (r.entite_id, r.id, n_net, n_net_auto, n_com, n_com_auto);
    return true;
  end if;
  if (n_net, n_net_auto, n_com, n_com_auto) is not distinct from (n.net_prevu, n.net_prevu_auto, n.commission_prevue, n.commission_prevue_auto) then return false; end if;
  update reservations_nets set net_prevu = n_net, net_prevu_auto = n_net_auto, commission_prevue = n_com, commission_prevue_auto = n_com_auto where id = n.id;
  return true;
end
$$;

create or replace function public.analyse_faits(e uuid, debut date, fin date, jour date DEFAULT NULL::date, parties text[] DEFAULT NULL::text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  dev text;
  nets boolean;
  res jsonb;
begin
  if not (a_permission(e, 'analytics.voir') and a_permission(e, 'finances.voir')) then
    raise exception 'Droit insuffisant pour voir les analyses' using errcode = '42501';
  end if;
  jour := coalesce(jour, jour_organisation(organisation_de(e)));
  nets := a_permission(e, 'partenaires.nets');
  select coalesce(valeur->>'devise', '') into dev from reglages where entite_id = e;
  dev := coalesce(dev, '');
  with dos as (
    select d.id, d.ref, d.client_id, d.pays, d.responsable_id, d.accepte_le, d.annule, d.date_depart, d.date_retour,
      f.contenu as fc, f.date_emission as f_date, v.contenu as dc, v.date_emission as v_date
    from dossiers d
    left join lateral (select contenu, date_emission from documents x where x.dossier_id = d.id and x.type = 'facture' order by x.date_emission desc, x.created_at desc limit 1) f on true
    left join lateral (select contenu, date_emission from documents x where x.dossier_id = d.id and x.type = 'devis' order by x.date_emission desc, x.created_at desc limit 1) v on true
    where d.entite_id = e and (voit_tout(e) or d.responsable_id = auth.uid() or d.cree_par = auth.uid())
  ), tot as (
    select dos.*,
      coalesce(nullif(coalesce(fc, dc)->>'devise', ''), dev) as devise,
      case when coalesce(fc, dc) is null then 0 else total_document(coalesce(fc, dc)) end as total,
      case when coalesce(fc, dc) is null then 0 else montant_sur_place(coalesce(fc, dc)) end as sur_place,
      coalesce((select sum(p.montant) from paiements p where p.dossier_id = dos.id), 0) as recu,
      trim(coalesce(c.prenom, '') || ' ' || coalesce(c.nom, '')) as client,
      coalesce(nullif(trim(coalesce(pr.nom, '')), ''), nullif(trim(coalesce(pr.email, '')), '')) as responsable
    from dos
    left join clients c on c.id = dos.client_id
    left join profils pr on pr.user_id = dos.responsable_id
  ), depuis as (
    select client_id, min(coalesce(f_date, accepte_le, v_date)) as premier
    from tot where (fc is not null or dc is not null) and not annule and (accepte_le is not null or fc is not null) group by client_id
  ), pertinents as (
    select t.*, d.premier from tot t left join depuis d on d.client_id = t.client_id
    where (fc is not null or dc is not null) and (
      coalesce(f_date, accepte_le, v_date) between debut and fin or v_date between debut and fin or accepte_le between debut and fin or f_date between debut and fin
      or (not annule and fc is not null and round(total - recu, 2) > 0)
      or (not annule and accepte_le is null and fc is null and dc is not null and v_date <= jour)
      or date_depart >= jour)
  )
  select jsonb_build_object(
    'nets', nets,
    'devise_defaut', dev,
    'dossiers', case when parties is null or 'dossiers' = any (parties) then coalesce((select jsonb_agg(jsonb_build_object(
        'id', id, 'ref', coalesce(ref, ''), 'client_id', client_id, 'client', client, 'pays', nullif(pays, ''), 'responsable', responsable,
        'accepte_le', to_char(accepte_le, 'YYYY-MM-DD'), 'annule', annule, 'date_depart', to_char(date_depart, 'YYYY-MM-DD'), 'date_retour', to_char(date_retour, 'YYYY-MM-DD'),
        'f_date', to_char(f_date, 'YYYY-MM-DD'), 'v_date', to_char(v_date, 'YYYY-MM-DD'), 'devise', devise,
        'total', total, 'sur_place', sur_place, 'recu', recu, 'client_depuis', to_char(premier, 'YYYY-MM-DD')) order by id) from pertinents), '[]'::jsonb) else '[]'::jsonb end,
    'paiements', case when parties is null or 'paiements' = any (parties) then coalesce((select jsonb_agg(jsonb_build_object(
        'id', p.id, 'dossier_id', p.dossier_id, 'ref', t.ref, 'client', t.client, 'date', to_char(p.date, 'YYYY-MM-DD'), 'montant', p.montant,
        'moyen', nullif(p.moyen, ''), 'type', nullif(p.type, ''), 'devise', t.devise) order by p.id)
        from paiements p join tot t on t.id = p.dossier_id where p.entite_id = e and p.date between debut and fin), '[]'::jsonb) else '[]'::jsonb end,
    'reservations', case when parties is null or 'reservations' = any (parties) then coalesce((select jsonb_agg(jsonb_build_object(
        'id', x.id, 'dossier_id', x.dossier_id, 'ref', x.ref, 'client', x.client, 'devise', x.devise, 'dossier_annule', x.annule,
        'libelle', coalesce(x.libelle, ''), 'partenaire_id', x.partenaire_id, 'partenaire', x.partenaire, 'famille', x.famille,
        'date_service', to_char(x.date_service, 'YYYY-MM-DD'), 'date_fin', x.date_fin, 'statut', x.statut, 'montant_vente', x.montant_vente, 'paye_sur_place', x.paye_sur_place,
        'adultes', x.adultes, 'enfants', x.enfants, 'bebes', x.bebes,
        'net_prevu', x.net_prevu, 'net_paye', x.net_paye, 'paye_le', to_char(x.paye_le, 'YYYY-MM-DD'),
        'commission_prevue', x.commission_prevue, 'commission_recue', x.commission_recue, 'commission_recue_le', to_char(x.commission_recue_le, 'YYYY-MM-DD')) order by x.id)
      from (
        select r.id, r.dossier_id, t.ref, t.client, t.devise, t.annule, r.libelle, r.partenaire_id, pa.nom as partenaire,
          coalesce(pr.famille, case when r.trajet_id is not null then 'billet' else 'autre' end) as famille,
          r.date_service, r.statut, r.montant_vente, r.paye_sur_place,
          case when r.details->>'retour_date' ~ '^\d{4}-\d{2}-\d{2}$' and (r.details->>'retour_date') collate "C" > to_char(r.date_service, 'YYYY-MM-DD') collate "C"
            then r.details->>'retour_date' else to_char(r.date_service, 'YYYY-MM-DD') end as date_fin,
          case when r.personnes->>'adultes' ~ '^[0-9]+(\.[0-9]+)?$' then (r.personnes->>'adultes')::numeric else 0 end as adultes,
          case when r.personnes->>'enfants' ~ '^[0-9]+(\.[0-9]+)?$' then (r.personnes->>'enfants')::numeric else 0 end as enfants,
          case when r.personnes->>'bebes' ~ '^[0-9]+(\.[0-9]+)?$' then (r.personnes->>'bebes')::numeric else 0 end as bebes,
          case when nets then n.net_prevu end as net_prevu, case when nets then n.net_paye end as net_paye, case when nets then n.paye_le end as paye_le,
          case when nets then n.commission_prevue end as commission_prevue, case when nets then n.commission_recue end as commission_recue,
          case when nets then n.commission_recue_le end as commission_recue_le
        from reservations r
        join tot t on t.id = r.dossier_id
        left join reservations_nets n on n.reservation_id = r.id
        left join prestations pr on pr.id = r.prestation_id and pr.entite_id = r.entite_id
        left join partenaires pa on pa.id = r.partenaire_id and pa.entite_id = r.entite_id
        where r.entite_id = e
      ) x
      where x.date_service is null or x.date_service between debut and fin or x.date_service >= jour
        or (nets and (x.commission_recue_le between debut and fin or x.paye_le between debut and fin))
        or (nets and x.statut <> 'annule' and not x.annule and x.paye_sur_place and x.commission_recue_le is null and (x.commission_prevue is null or round(x.commission_prevue - coalesce(x.commission_recue, 0), 2) > 0))
        or (nets and x.statut <> 'annule' and not x.annule and not x.paye_sur_place and x.net_prevu is not null and round(x.net_prevu - coalesce(x.net_paye, 0), 2) > 0)
      ), '[]'::jsonb) else '[]'::jsonb end
  ) into res;
  return res;
end
$function$;

create or replace function partenaire_courses_de(p_user uuid) returns table (
  id uuid, date_service date, heure text, pickup text, dropoff text, retour boolean, programme text,
  adultes integer, enfants integer, bebes integer, client text, telephone text, vol text, prix numeric,
  commission numeric, commission_payee numeric, reglee boolean, par_moi boolean, modifiable boolean,
  ref text, reference_partenaire text, libelle text, service text, vehicules numeric, adresse_client text, details jsonb,
  paiement text, a_encaisser numeric
)
language sql stable security definer set search_path = public as $$
  select r.id, r.date_service, r.heure_pickup, r.lieu_pickup,
    coalesce(r.details->>'drop_off', ''), coalesce(r.details->>'type_trajet', '') = 'retour_depart', coalesce(r.details->>'programme_trajet', ''),
    coalesce(nombre_json(r.personnes->'adultes'), 0)::integer, coalesce(nombre_json(r.personnes->'enfants'), 0)::integer, coalesce(nombre_json(r.personnes->'bebes'), 0)::integer,
    trim(coalesce(c.prenom, '') || ' ' || coalesce(c.nom, '')), coalesce(c.telephone, ''), coalesce(r.details->>'vol', ''), r.montant_vente,
    n.commission_prevue, n.commission_recue, n.commission_recue_le is not null,
    coalesce(n.commission_prevue = n.commission_partenaire, false),
    -- Modifiable : rien de payé, aucune commission posée par l'équipe, et aucune correction de Nani (migration 119).
    n.commission_recue_le is null and coalesce(n.commission_recue, 0) = 0 and n.commission_corrigee_le is null
      and (n.commission_prevue is null or coalesce(n.commission_prevue = n.commission_partenaire, false)),
    d.ref,
    -- Sa référence : seulement sur une course qui lui est confiée (jamais celle d'un autre prestataire).
    case when r.partenaire_id = a.partenaire_id then coalesce(r.reference_partenaire, '') else '' end,
    r.libelle, coalesce(p.groupe, ''),
    -- Le nombre de véhicules : sur le seul document qui fait foi (la dernière facture, sinon le dernier devis, comme recalculer_dossier de la
    -- migration 19), jamais la somme du devis et de la facture.
    coalesce((
      select sum(coalesce(nombre_json(l->'qte'), 1))
      from jsonb_array_elements(case when jsonb_typeof(doc.contenu->'lignes') = 'array' then doc.contenu->'lignes' else '[]'::jsonb end) l
      where (l->>'id' = r.ligne_id or coalesce(r.details->'lignes_ids', '[]'::jsonb) ? (l->>'id'))
        and coalesce(nullif(l->>'par', ''), p.unite, '') = 'veh'
    ), 1),
    case when c.entite_id = r.entite_id then split_part(coalesce(c.adresse, ''), E'\n', 1) else '' end,
    -- La zone de prise en charge est gardée comme { zone, grille, depart } (pickup-calc.mjs) : seul le nom de la zone sort, jamais la grille
    -- (tarifs d'un prestataire). Une valeur ni texte ni objet ne sort pas.
    (select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) from (
       select e.k, case when e.k <> 'pickup_zone' then e.v
                        when jsonb_typeof(e.v) = 'object' and jsonb_typeof(e.v->'zone') = 'string' then e.v->'zone'
                        when jsonb_typeof(e.v) = 'string' then e.v end as v
       from jsonb_each(coalesce(r.details, '{}'::jsonb)) as e(k, v) where e.k = any (partenaire_champs_details())
     ) x where x.v is not null),
    -- Ce que le chauffeur encaisse (revue de sécurité, puis migration 131) : un montant seulement quand il est sûr.
    --   Payé sur place : le prix, moins la part du reçu imputée à CETTE course (dossiers_resume.parts, recalculer_dossier).
    --   Réglée d'avance : comme avant, le reçu du dossier contre le total des courses réglées d'avance.
    case when r.paye_sur_place and coalesce(nombre_json(s.parts->(r.id::text)->'verse'), 0) > 0
           then case when coalesce(nombre_json(s.parts->(r.id::text)->'reste'), 0) > 0 then 'acompte' else 'paye' end
         when r.paye_sur_place then 'sur_place'
         when coalesce(s.total, 0) > 0 and coalesce(s.recu, 0) >= s.total then 'paye'
         when coalesce(s.recu, 0) > 0 and av.n > 1 then 'acompte_partage'
         when coalesce(s.recu, 0) > 0 then 'acompte'
         else 'en_attente' end,
    case when r.paye_sur_place and coalesce(nombre_json(s.parts->(r.id::text)->'verse'), 0) > 0 then greatest(coalesce(nombre_json(s.parts->(r.id::text)->'reste'), 0), 0)
         when r.paye_sur_place then r.montant_vente
         when coalesce(s.total, 0) > 0 and coalesce(s.recu, 0) >= s.total then 0
         when coalesce(s.recu, 0) > 0 and av.n > 1 then null
         -- dossiers_resume.total ne compte pas les services payés sur place (total_document) : rien à retirer de plus (avant : - sur_place).
         when coalesce(s.recu, 0) > 0 then greatest(s.total - s.recu, 0)
         else null end
  from partenaire_acces_de(p_user) a
  join reservations r on r.entite_id = a.entite_id and (r.partenaire_id is null or r.partenaire_id = a.partenaire_id)
  join dossiers d on d.id = r.dossier_id and d.entite_id = r.entite_id
  -- Le client peut être une fiche partagée d'une autre entreprise (migration 46) : seuls son nom et son téléphone sortent.
  join clients c on c.id = d.client_id
  left join prestations p on p.id = r.prestation_id and p.entite_id = r.entite_id
  left join dossiers_resume s on s.dossier_id = d.id
  -- Le document qui fait foi pour le dossier : la dernière facture, sinon le dernier devis.
  left join lateral (
    select x.contenu from documents x where x.dossier_id = d.id and x.type in ('facture', 'devis')
    order by (x.type = 'facture') desc, x.date_emission desc, x.created_at desc limit 1
  ) doc on true
  -- Les courses du dossier réglées d'avance (ni annulées, ni payées sur place) : l'acompte se partage entre elles.
  cross join lateral (
    select count(*) as n from reservations y where y.dossier_id = d.id and y.statut <> 'annule' and not y.paye_sur_place
  ) av
  left join reservations_nets n on n.reservation_id = r.id
  where r.statut <> 'annule' and not d.annule and r.date_service is not null
    and ((r.date_service >= a.jour and r.date_service <= a.jour + 60)
      or (r.date_service < a.jour and n.commission_recue_le is null
          and (n.commission_prevue is null or n.commission_prevue - coalesce(n.commission_recue, 0) > 0)))
  order by r.date_service, r.heure_pickup, r.created_at
$$;

create or replace function partenaire_notif_courses(p_user uuid) returns table (
  id uuid, date_service date, heure text, pickup text, dropoff text, retour boolean, programme text,
  adultes integer, enfants integer, bebes integer, client text, libelle text, jour date, entite_id uuid
)
language sql stable security definer set search_path = public as $$
  select c.id, c.date_service, coalesce(c.heure, ''), coalesce(c.pickup, ''), c.dropoff, c.retour, c.programme,
    c.adultes, c.enfants, c.bebes, c.client, coalesce(c.libelle, ''), a.jour, a.entite_id
  from partenaire_acces_de(p_user) a
  cross join lateral partenaire_courses_de(p_user) c
  join reservations r on r.id = c.id
  left join prestations p on p.id = r.prestation_id and p.entite_id = r.entite_id
  where c.date_service >= a.jour
    -- Frais de parc (une somme payée sur l'île, pas une course) : une prestation de la famille « frais », ou, sans partenaire, un libellé qui
    -- EST un frais (frais_de_parc_libelle, migration 128). Une mention entre parenthèses, après une flèche ou après « incl. », « with »… ne
    -- compte pas : « Private taxi: Hotel → Tiger Cave Temple (entrance fee not included) » reste une course notifiée.
    and coalesce(p.famille, '') <> 'frais'
    and not (r.partenaire_id is null and frais_de_parc_libelle(r.libelle))
  order by c.date_service, c.heure
$$;

-- Mêmes droits qu'avant : fonctions internes fermées à l'API, « analyse_faits » ouverte aux comptes connectés.
revoke all on function net_catalogue_ligne(uuid, text, text, boolean) from public, anon, authenticated;
revoke all on function net_reservation_calcule(reservations) from public, anon, authenticated;
revoke all on function calculer_nets_reservation(uuid, boolean, boolean) from public, anon, authenticated;
revoke all on function partenaire_courses_de(uuid) from public, anon, authenticated;
revoke all on function partenaire_notif_courses(uuid) from public, anon, authenticated;

commit;
