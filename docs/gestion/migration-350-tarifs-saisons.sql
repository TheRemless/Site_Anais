-- Gestion : migration 350 (14.12.2026), prix par saison et paliers de groupe d'un tarif.
-- L'écran écrit les périodes et les paliers dans `prestations.details` (prix de vente) et `prestations_nets.details` (nets) ; les nets prévus
-- que la base calcule elle-même (service sans ligne de facture, ligne sans net) suivent la date du service et le groupe, et le droit
-- « Modifier les prix de vente » protège aussi les prix des périodes et des paliers. La règle est celle de src/gestion/js/prix-calc.mjs.
-- Un net écrit sur une ligne de devis ou de facture qui venait du catalogue suit la nouvelle date et le nouveau groupe (réservation changée,
-- ou ligne changée sans réservation) ; un net tapé à la main ou déjà payé au partenaire reste.
-- À exécuter une seule fois, après la migration 310, avec l'outil du même commit. Idempotente. Ne modifie aucune donnée : un tarif sans
-- période ni palier se calcule comme avant, et aucun prix ni net déjà écrit ne change.
-- Sans elle, l'écran marche : les nets de ces services sont alors ceux du tarif hors période.
-- Retour en arrière : retour-350-tarifs-saisons.sql. Contrôle : verif-350-tarifs-saisons.mjs.
begin;

-- La date d'une période, ou null quand le texte n'en est pas une (une saisie abîmée ne bloque jamais une réservation).
create or replace function date_tarif(t text) returns date language plpgsql immutable set search_path = public, pg_temp as $$
begin
  if t is null or t !~ '^\d{4}-\d{2}-\d{2}$' then return null; end if;
  return t::date;
exception when others then
  return null;
end
$$;

-- La date tombe-t-elle dans la période ? Annuelle : « MM-JJ », qui peut passer le 31 décembre ; une fin au 28 février comprend le 29.
create or replace function saison_contient(s jsonb, d date) returns boolean language sql immutable set search_path = public, pg_temp as $$
  select case
    when d is null or jsonb_typeof(s->'du') is distinct from 'string' or jsonb_typeof(s->'au') is distinct from 'string' or s->>'du' = '' or s->>'au' = '' then false
    when s->'annuel' = 'true'::jsonb then (
      select case when x.du <= x.au then x.md >= x.du and x.md <= x.au else x.md >= x.du or x.md <= x.au end
      from (select to_char(d, 'MM-DD') collate "C" as md, right(s->>'du', 5) collate "C" as du, (case when right(s->>'au', 5) = '02-28' then '02-29' else right(s->>'au', 5) end) collate "C" as au) x)
    else to_char(d, 'YYYY-MM-DD') collate "C" >= (s->>'du') collate "C" and to_char(d, 'YYYY-MM-DD') collate "C" <= (s->>'au') collate "C"
  end
$$;

-- Le nombre de jours d'une période, pour dire laquelle est la plus précise (année bissextile pour une période annuelle).
create or replace function saison_jours(s jsonb) returns integer language sql immutable set search_path = public, pg_temp as $$
  select coalesce(case
    when s->'annuel' = 'true'::jsonb then ((date_tarif('2000-' || right(s->>'au', 5)) - date_tarif('2000-' || right(s->>'du', 5)) + 366) % 366) + 1
    else date_tarif(s->>'au') - date_tarif(s->>'du') + 1
  end, 100000)
$$;

-- La période qui vaut à cette date : une année précise avant une période annuelle, puis la plus courte, puis la première de la liste.
create or replace function saison_applicable(saisons jsonb, d date) returns jsonb language sql immutable set search_path = public, pg_temp as $$
  select x.s from jsonb_array_elements(case when jsonb_typeof(saisons) = 'array' then saisons else '[]'::jsonb end) with ordinality as x(s, i)
  where saison_contient(x.s, d)
  order by (x.s->'annuel' = 'true'::jsonb) is true, saison_jours(x.s), x.i
  limit 1
$$;

-- Le palier de groupe : le plus haut « à partir de » qui ne dépasse pas le nombre de personnes.
create or replace function palier_applicable(paliers jsonb, n numeric) returns jsonb language sql immutable set search_path = public, pg_temp as $$
  select x.t from jsonb_array_elements(case when jsonb_typeof(paliers) = 'array' then paliers else '[]'::jsonb end) with ordinality as x(t, i)
  where n is not null and nombre_json(x.t->'de') >= 1 and nombre_json(x.t->'de') <= n
  order by nombre_json(x.t->'de') desc, x.i
  limit 1
$$;

-- Le net d'un tarif à la date du service et pour le groupe (netAu) : sans période ni palier qui s'applique, le net habituel.
create or replace function net_du_jour(p_details jsonb, p_nets jsonb, p_net numeric, p_net_enfant numeric, p_date date, p_personnes numeric, out net numeric, out net_enfant numeric)
language plpgsql immutable set search_path = public, pg_temp as $$
declare
  s jsonb;
  t jsonb;
  sn jsonb;
  tn jsonb;
  de_saison boolean := false;
  paliers jsonb;
begin
  net := p_net;
  net_enfant := p_net_enfant;
  s := saison_applicable(p_details->'saisons', p_date);
  if s is not null and exists (select 1 from jsonb_array_elements(case when jsonb_typeof(s->'paliers') = 'array' then s->'paliers' else '[]'::jsonb end) x where nombre_json(x->'de') >= 1) then
    de_saison := true;
    paliers := s->'paliers';
  elsif s is not null and nombre_json(s->'prix') is not null then
    paliers := '[]'::jsonb;
  else
    paliers := p_details->'paliers';
  end if;
  t := palier_applicable(paliers, p_personnes);
  if s is null and t is null then return; end if;
  if s is not null then
    select x into sn from jsonb_array_elements(case when jsonb_typeof(p_nets->'saisons') = 'array' then p_nets->'saisons' else '[]'::jsonb end) with ordinality as y(x, i) where x->>'id' = s->>'id' order by i limit 1;
  end if;
  if t is not null then
    select x into tn from jsonb_array_elements(case when jsonb_typeof(case when de_saison then sn->'paliers' else p_nets->'paliers' end) = 'array' then (case when de_saison then sn->'paliers' else p_nets->'paliers' end) else '[]'::jsonb end) with ordinality as y(x, i)
    where nombre_json(x->'de') = nombre_json(t->'de') order by i limit 1;
  end if;
  if de_saison and t is not null then
    net := coalesce(nombre_json(tn->'net'), nombre_json(sn->'net'), p_net);
    net_enfant := coalesce(nombre_json(tn->'net_enfant'), nombre_json(sn->'net_enfant'), p_net_enfant);
  else
    net := coalesce(nombre_json(sn->'net'), nombre_json(tn->'net'), p_net);
    net_enfant := coalesce(nombre_json(sn->'net_enfant'), nombre_json(tn->'net_enfant'), p_net_enfant);
  end if;
end
$$;

-- La date change-t-elle la période d'un tarif du service (le sien ou ses options) ? Alors le net prévu se recalcule.
create or replace function periode_du_service_change(e uuid, p_prestation uuid, p_details jsonb, avant date, apres date) returns boolean
language sql stable set search_path = public, pg_temp as $$
  select exists (
    select 1 from prestations p
    where p.entite_id = e
      and (p.id = p_prestation or p.id::text in (select o->>'prestation_id' from jsonb_array_elements(case when jsonb_typeof(p_details->'options') = 'array' then p_details->'options' else '[]'::jsonb end) o))
      and saison_applicable(p.details->'saisons', avant)->>'id' is distinct from saison_applicable(p.details->'saisons', apres)->>'id')
$$;

drop function if exists net_catalogue_ligne(uuid, text, text, boolean);

create or replace function net_catalogue_ligne(p_entite uuid, p_prestation text, p_trajet text, p_enfant boolean, p_date date, p_personnes numeric) returns numeric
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
    -- Le net de la période et du palier (net_du_jour).
    select case when p_enfant then coalesce(j.net_enfant, j.net) else j.net end into res
    from prestations p join prestations_nets n on n.prestation_id = p.id cross join lateral net_du_jour(p.details, n.details, n.net, n.net_enfant, p_date, p_personnes) j
    where p.id = p_prestation::uuid and p.entite_id = p_entite and not p.sur_place;
    return res;
  end if;
  return null;
end
$$;

-- Ligne enfant : « (per child) » dans l'intro, ou « , child » à la fin du nom.
create or replace function ligne_enfant(l jsonb) returns boolean language sql immutable set search_path = public, pg_temp as $$
  select coalesce(l->>'intro', '') ~* '(enfant|child)' or coalesce(nullif(l->>'titre', ''), l->>'libelle', '') ~* ',\s*(child|enfant)\M'
$$;

-- Le net écrit sur une ligne (documents_nets) passe avant le catalogue. Égal au net catalogue d'avant (ancienne date, ancien groupe), il prend
-- le nouveau ; un net tapé à la main reste (netSuivi).
create or replace function net_suivi(p_entite uuid, l jsonb, p_ecrit numeric, p_avant date, p_avant_n numeric, p_apres date, p_apres_n numeric) returns numeric
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  avant numeric;
  apres numeric;
begin
  if p_ecrit is null or l->>'prestation_id' is null then return p_ecrit; end if;
  avant := net_catalogue_ligne(p_entite, l->>'prestation_id', null, ligne_enfant(l), p_avant, p_avant_n);
  if avant is distinct from p_ecrit then return p_ecrit; end if;
  apres := net_catalogue_ligne(p_entite, l->>'prestation_id', null, ligne_enfant(l), p_apres, p_apres_n);
  return coalesce(apres, p_ecrit);
end
$$;

-- La date ou le groupe d'une réservation changent : les nets écrits sur ses lignes suivent, pour tous les rôles (l'écran sans droit sur les
-- nets ne peut pas le faire). Un net déjà payé au partenaire ne bouge jamais. Rend true quand une ligne a changé.
create or replace function suivre_nets_reservation(r reservations, p_avant date, p_avant_n numeric) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  ids text[];
  d record;
  l jsonb;
  valeurs jsonb;
  ecrit numeric;
  nouveau numeric;
  apres_n numeric := nullif(coalesce(nombre_json(r.personnes->'adultes'), 0) + coalesce(nombre_json(r.personnes->'enfants'), 0), 0);
  change boolean := false;
begin
  if r.statut = 'annule' or (p_avant is not distinct from r.date_service and p_avant_n is not distinct from apres_n) then return false; end if;
  if exists (select 1 from reservations_nets n where n.reservation_id = r.id and (n.net_paye is not null or n.paye_le is not null)) then return false; end if;
  ids := array(select distinct x from unnest(array[nullif(r.ligne_id, '')] || array(select jsonb_array_elements_text(case when jsonb_typeof(r.details->'lignes_ids') = 'array' then r.details->'lignes_ids' else '[]'::jsonb end))) x where x is not null);
  if cardinality(ids) = 0 then return false; end if;
  for d in select doc.id, doc.contenu, dn.nets from documents doc join documents_nets dn on dn.document_id = doc.id
           where doc.dossier_id = r.dossier_id and doc.entite_id = r.entite_id and doc.type in ('facture', 'devis') and jsonb_typeof(doc.contenu->'lignes') = 'array' loop
    valeurs := d.nets;
    for l in select x from jsonb_array_elements(d.contenu->'lignes') x where x->>'id' = any (ids) and coalesce(x->>'kind', 'ligne') not in ('texte', 'remise') loop
      ecrit := nombre_json(valeurs->(l->>'id'));
      nouveau := net_suivi(r.entite_id, l, ecrit, p_avant, p_avant_n, r.date_service, apres_n);
      if nouveau is distinct from ecrit then valeurs := jsonb_set(valeurs, array[l->>'id'], to_jsonb(nouveau)); end if;
    end loop;
    if valeurs is distinct from d.nets then
      update documents_nets set nets = valeurs where document_id = d.id;
      change := true;
    end if;
  end loop;
  return change;
end
$$;

-- Le groupe d'une ligne de document (groupeDeLigne) : par personne, les quantités du même tarif à la même date ; sinon ses participants.
create or replace function groupe_ligne(p_entite uuid, lignes jsonb, l jsonb) returns numeric
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  u text := (select p.unite from prestations p where p.id::text = l->>'prestation_id' and p.entite_id = p_entite);
  n numeric := coalesce(nombre_json(l->'personnes'->'adultes'), 0) + coalesce(nombre_json(l->'personnes'->'enfants'), 0);
begin
  if u is distinct from 'pp' and n > 0 then return n; end if;
  if u is distinct from 'pp' and u is distinct from 'ad' then return null; end if;
  select sum(nombre_json(x->'qte')) into n from jsonb_array_elements(lignes) x
  where coalesce(x->>'kind', 'ligne') not in ('texte', 'remise') and x->>'prestation_id' = l->>'prestation_id' and x->>'date_service' is not distinct from l->>'date_service';
  return nullif(coalesce(n, 0), 0);
end
$$;

-- La date ou le groupe d'une ligne changent sur un devis ou une facture : son net catalogue suit. Les lignes d'une réservation sont laissées
-- à la réservation, dont la date passe avant.
create or replace function suivre_nets_lignes_document() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  avant jsonb := case when jsonb_typeof(old.contenu->'lignes') = 'array' then old.contenu->'lignes' else '[]'::jsonb end;
  apres jsonb := case when jsonb_typeof(new.contenu->'lignes') = 'array' then new.contenu->'lignes' else '[]'::jsonb end;
  l jsonb;
  o jsonb;
  valeurs jsonb;
  depart jsonb;
  ecrit numeric;
  nouveau numeric;
begin
  select dn.nets into valeurs from documents_nets dn where dn.document_id = new.id;
  if valeurs is null then return null; end if;
  depart := valeurs;
  for l in select x from jsonb_array_elements(apres) x where coalesce(x->>'kind', 'ligne') not in ('texte', 'remise') loop
    ecrit := nombre_json(valeurs->(l->>'id'));
    if ecrit is null or l->>'prestation_id' is null then continue; end if;
    select x into o from jsonb_array_elements(avant) x where x->>'id' = l->>'id' limit 1;
    if o is null then continue; end if;
    if exists (select 1 from reservations r where r.dossier_id = new.dossier_id and r.statut <> 'annule'
               and (r.ligne_id = l->>'id' or (case when jsonb_typeof(r.details->'lignes_ids') = 'array' then r.details->'lignes_ids' else '[]'::jsonb end) ? (l->>'id'))) then continue; end if;
    nouveau := net_suivi(new.entite_id, l, ecrit, date_tarif(o->>'date_service'), groupe_ligne(new.entite_id, avant, o), date_tarif(l->>'date_service'), groupe_ligne(new.entite_id, apres, l));
    if nouveau is distinct from ecrit then valeurs := jsonb_set(valeurs, array[l->>'id'], to_jsonb(nouveau)); end if;
  end loop;
  if valeurs is distinct from depart then update documents_nets set nets = valeurs where document_id = new.id; end if;
  return null;
end
$$;
drop trigger if exists suivre_nets_lignes_document on documents;
create trigger suivre_nets_lignes_document after update of contenu on documents
  for each row when (new.type in ('facture', 'devis')) execute function suivre_nets_lignes_document();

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
  nj record;
  -- Le groupe qui choisit un palier : adultes et enfants.
  groupe numeric;
begin
  net := null;
  complet := true;
  groupe := nullif(a + e, 0);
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
        enfant := ligne_enfant(l);
        -- La date du service d'abord, celle de la ligne à défaut.
        ln := coalesce(nombre_json(doc_nets->(l->>'id')), net_catalogue_ligne(r.entite_id, l->>'prestation_id', l->>'trajet_id', enfant, coalesce(r.date_service, date_tarif(l->>'date_service')), groupe));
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
    select * into nj from net_du_jour(p.details, pn.details, pn.net, pn.net_enfant, r.date_service, groupe);
    if nj.net is not null then net := round(nj.net * q, 2); else complet := false; end if;
    -- Les options d'un service sans ligne de facture (service ajouté par carte, migration 130) : leur net compte aussi, pour leur quantité.
    for l in select x from jsonb_array_elements(case when jsonb_typeof(r.details->'options') = 'array' then r.details->'options' else '[]'::jsonb end) x loop
      ln := net_catalogue_ligne(r.entite_id, l->>'prestation_id', null, false, r.date_service, groupe);
      if ln is not null then net := coalesce(net, 0) + round(ln * coalesce(nombre_json(l->'qte'), 1), 2); else complet := false; end if;
    end loop;
    if not complet then net := null; end if;
    return;
  end if;
  -- Service hors catalogue : aucun net connu.
  complet := false;
end
$$;

create or replace function remplir_nets_reservation() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  lignes_suivies boolean := false;
begin
  -- Les nets écrits sur les lignes d'abord : un net qui a suivi fait recalculer celui du service.
  if tg_op = 'UPDATE' and (new.date_service is distinct from old.date_service or new.personnes is distinct from old.personnes) then
    lignes_suivies := suivre_nets_reservation(new, old.date_service, nullif(coalesce(nombre_json(old.personnes->'adultes'), 0) + coalesce(nombre_json(old.personnes->'enfants'), 0), 0));
  end if;
  if tg_op = 'UPDATE' and not lignes_suivies
    and new.prestation_id is not distinct from old.prestation_id and new.trajet_id is not distinct from old.trajet_id
    and new.partenaire_id is not distinct from old.partenaire_id and new.personnes is not distinct from old.personnes
    and new.paye_sur_place is not distinct from old.paye_sur_place and new.montant_vente is not distinct from old.montant_vente
    and new.ligne_id is not distinct from old.ligne_id and new.statut is not distinct from old.statut
    and (new.details->'jours') is not distinct from (old.details->'jours') and (new.details->'lignes_ids') is not distinct from (old.details->'lignes_ids')
    and (new.details->'options') is not distinct from (old.details->'options')
    -- La date seule ne recalcule que si elle change de période de prix.
    and not (new.date_service is distinct from old.date_service and periode_du_service_change(new.entite_id, new.prestation_id, new.details, old.date_service, new.date_service)) then
    return null;
  end if;
  -- Le net ne dépend que du tarif, des personnes, des jours et des lignes (et revient avec un service réactivé).
  perform calculer_nets_reservation(new.id, false, tg_op = 'INSERT' or lignes_suivies
    or new.prestation_id is distinct from old.prestation_id or new.trajet_id is distinct from old.trajet_id
    or new.personnes is distinct from old.personnes or new.ligne_id is distinct from old.ligne_id or new.statut is distinct from old.statut
    or (new.details->'jours') is distinct from (old.details->'jours') or (new.details->'lignes_ids') is distinct from (old.details->'lignes_ids')
    or (new.details->'options') is distinct from (old.details->'options')
    or (new.date_service is distinct from old.date_service and periode_du_service_change(new.entite_id, new.prestation_id, new.details, old.date_service, new.date_service)));
  return null;
end
$$;

create or replace function garder_prix_vente() returns trigger language plpgsql set search_path = public as $$
declare
  change boolean;
begin
  if current_user not in ('authenticated', 'anon') or a_permission(new.entite_id, 'partenaires.prix') then return new; end if;
  if tg_table_name = 'prestations' then
    if tg_op = 'INSERT' then
      change := new.prix_vente is not null or coalesce(new.details, '{}'::jsonb) ?| array['enfant', 'saisons', 'paliers'];
    else
      change := new.prix_vente is distinct from old.prix_vente or new.unite is distinct from old.unite
        or coalesce(new.details, '{}'::jsonb) -> 'enfant' is distinct from coalesce(old.details, '{}'::jsonb) -> 'enfant'
        -- Les prix des périodes et des paliers sont des prix de vente.
        or coalesce(new.details, '{}'::jsonb) -> 'saisons' is distinct from coalesce(old.details, '{}'::jsonb) -> 'saisons'
        or coalesce(new.details, '{}'::jsonb) -> 'paliers' is distinct from coalesce(old.details, '{}'::jsonb) -> 'paliers';
    end if;
  else
    if tg_op = 'INSERT' then
      change := new.prix_adulte is not null or new.prix_enfant is not null;
    else
      change := new.prix_adulte is distinct from old.prix_adulte or new.prix_enfant is distinct from old.prix_enfant;
    end if;
  end if;
  if change then
    raise exception using errcode = '42501', message = 'Le prix de vente est réservé aux personnes qui ont le droit « Modifier les prix de vente ». Laissez le prix tel quel, ou demandez à l''administratrice.';
  end if;
  return new;
end
$$;

-- Fonctions internes : personne ne les appelle par l'API.
revoke all on function date_tarif(text) from public, anon, authenticated;
revoke all on function saison_contient(jsonb, date) from public, anon, authenticated;
revoke all on function saison_jours(jsonb) from public, anon, authenticated;
revoke all on function saison_applicable(jsonb, date) from public, anon, authenticated;
revoke all on function palier_applicable(jsonb, numeric) from public, anon, authenticated;
revoke all on function net_du_jour(jsonb, jsonb, numeric, numeric, date, numeric) from public, anon, authenticated;
revoke all on function periode_du_service_change(uuid, uuid, jsonb, date, date) from public, anon, authenticated;
revoke all on function net_catalogue_ligne(uuid, text, text, boolean, date, numeric) from public, anon, authenticated;
revoke all on function ligne_enfant(jsonb) from public, anon, authenticated;
revoke all on function net_suivi(uuid, jsonb, numeric, date, numeric, date, numeric) from public, anon, authenticated;
revoke all on function suivre_nets_reservation(reservations, date, numeric) from public, anon, authenticated;
revoke all on function groupe_ligne(uuid, jsonb, jsonb) from public, anon, authenticated;
revoke all on function suivre_nets_lignes_document() from public, anon, authenticated;
revoke all on function net_reservation_calcule(reservations) from public, anon, authenticated;
revoke all on function remplir_nets_reservation() from public, anon, authenticated;

commit;
