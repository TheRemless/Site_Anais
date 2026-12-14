-- Gestion : retour de la migration 350. Rend les calculs des migrations 241 (nets), 130 (déclencheur) et 38 (droit des prix).
-- Les périodes et les paliers restent dans les tarifs : l'écran les lit toujours, la base ne les lit plus et ne les protège plus.
-- Aucun net ni prix déjà écrit ne change.
begin;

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

create or replace function remplir_nets_reservation() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_op = 'UPDATE'
    and new.prestation_id is not distinct from old.prestation_id and new.trajet_id is not distinct from old.trajet_id
    and new.partenaire_id is not distinct from old.partenaire_id and new.personnes is not distinct from old.personnes
    and new.paye_sur_place is not distinct from old.paye_sur_place and new.montant_vente is not distinct from old.montant_vente
    and new.ligne_id is not distinct from old.ligne_id and new.statut is not distinct from old.statut
    and (new.details->'jours') is not distinct from (old.details->'jours') and (new.details->'lignes_ids') is not distinct from (old.details->'lignes_ids')
    and (new.details->'options') is not distinct from (old.details->'options') then
    return null;
  end if;
  -- Le net ne dépend que du tarif, des personnes, des jours et des lignes (et revient avec un service réactivé).
  perform calculer_nets_reservation(new.id, false, tg_op = 'INSERT'
    or new.prestation_id is distinct from old.prestation_id or new.trajet_id is distinct from old.trajet_id
    or new.personnes is distinct from old.personnes or new.ligne_id is distinct from old.ligne_id or new.statut is distinct from old.statut
    or (new.details->'jours') is distinct from (old.details->'jours') or (new.details->'lignes_ids') is distinct from (old.details->'lignes_ids')
    or (new.details->'options') is distinct from (old.details->'options'));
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
      change := new.prix_vente is not null or coalesce(new.details, '{}'::jsonb) ? 'enfant';
    else
      change := new.prix_vente is distinct from old.prix_vente or new.unite is distinct from old.unite
        or coalesce(new.details, '{}'::jsonb) -> 'enfant' is distinct from coalesce(old.details, '{}'::jsonb) -> 'enfant';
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

drop trigger if exists suivre_nets_lignes_document on documents;
drop function if exists suivre_nets_lignes_document();
drop function if exists suivre_nets_reservation(reservations, date, numeric);
drop function if exists net_suivi(uuid, jsonb, numeric, date, numeric, date, numeric);
drop function if exists groupe_ligne(uuid, jsonb, jsonb);
drop function if exists ligne_enfant(jsonb);
drop function if exists net_catalogue_ligne(uuid, text, text, boolean, date, numeric);
drop function if exists periode_du_service_change(uuid, uuid, jsonb, date, date);
drop function if exists net_du_jour(jsonb, jsonb, numeric, numeric, date, numeric);
drop function if exists palier_applicable(jsonb, numeric);
drop function if exists saison_applicable(jsonb, date);
drop function if exists saison_jours(jsonb);
drop function if exists saison_contient(jsonb, date);
drop function if exists date_tarif(text);

revoke all on function net_catalogue_ligne(uuid, text, text, boolean) from public, anon, authenticated;
revoke all on function net_reservation_calcule(reservations) from public, anon, authenticated;
revoke all on function remplir_nets_reservation() from public, anon, authenticated;

commit;
