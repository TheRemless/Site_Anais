-- Gestion : migration 343 (14.12.2026), modifier plusieurs tarifs en une fois (hausse, arrondi, genre, groupe, masquer) et revenir en arrière.
-- À exécuter une seule fois, quand on veut. Idempotente. Ne modifie aucune donnée. Retour : retour-343-tarifs-en-lot.sql.
-- Contrôle : verif-340-corrections.mjs.
--
--   * « security invoker » : aucun droit de plus. Chaque écriture passe par les politiques et les gardes habituelles (dont « partenaires.prix »
--     et « partenaires.nets »), comme si la personne modifiait les tarifs un à un.
--   * Tout ou rien. Chaque ligne dit les valeurs que la personne a vues (`attendu`) : une ligne changée entre-temps n'est jamais écrasée.
--     `p_strict` : elle annule tout (appliquer) ; sinon elle est sautée et rendue (annuler une modification).
--   * Jamais une réservation ni un document.
begin;

create or replace function tarifs_en_lot(p_entite uuid, p_lignes jsonb, p_strict boolean default true) returns jsonb
language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  l jsonb;
  a jsonb;
  v jsonb;
  x prestations%rowtype;
  n prestations_nets%rowtype;
  actuel jsonb;
  k text;
  d jsonb;
  fait integer := 0;
  sautes jsonb := '[]'::jsonb;
  c integer;
begin
  if jsonb_typeof(p_lignes) <> 'array' or jsonb_array_length(p_lignes) > 2000 then raise exception 'lot:invalide'; end if;
  -- Sans le droit des nets, ils ne se lisent pas : le refus le dit, au lieu de « ce tarif a changé ».
  if exists (select 1 from jsonb_array_elements(p_lignes) e where e -> 'valeurs' ?| array['net', 'net_enfant']) and not coalesce(a_permission(p_entite, 'partenaires.nets'), false) then
    raise exception 'lot:droit' using errcode = '42501';
  end if;
  for l in select * from jsonb_array_elements(p_lignes) loop
    a := coalesce(l -> 'attendu', '{}'::jsonb);
    v := coalesce(l -> 'valeurs', '{}'::jsonb);
    select * into x from prestations where id = (l ->> 'id')::uuid and entite_id = p_entite for update;
    if x.id is null then
      if p_strict then raise exception 'lot:introuvable' using errcode = '42501'; end if;
      sautes := sautes || to_jsonb(l ->> 'id');
      continue;
    end if;
    n := null;
    if v ? 'net' or v ? 'net_enfant' then
      select * into n from prestations_nets where prestation_id = x.id;
    end if;
    actuel := jsonb_build_object('prix_vente', x.prix_vente, 'enfant', x.details -> 'enfant', 'genre', x.details -> 'genre', 'groupe', x.groupe,
      'actif', x.actif, 'net', n.net, 'net_enfant', n.net_enfant);
    c := 0;
    for k in select jsonb_object_keys(v) loop
      if (jsonb_typeof(coalesce(a -> k, 'null'::jsonb)) = 'number' and jsonb_typeof(coalesce(actuel -> k, 'null'::jsonb)) = 'number')
        then
          if (a ->> k)::numeric <> (actuel ->> k)::numeric then c := c + 1; end if;
        elsif coalesce(a -> k, 'null'::jsonb) <> coalesce(actuel -> k, 'null'::jsonb) then c := c + 1;
      end if;
    end loop;
    if c > 0 then
      if p_strict then raise exception 'lot:change:%', x.libelle; end if;
      sautes := sautes || to_jsonb(x.id::text);
      continue;
    end if;

    if v ?| array['prix_vente', 'enfant', 'genre', 'groupe', 'actif'] then
      d := x.details;
      foreach k in array array['enfant', 'genre'] loop
        if v ? k then
          d := case when v -> k = 'null'::jsonb then d - k else jsonb_set(d, array[k], v -> k) end;
        end if;
      end loop;
      update prestations set
        prix_vente = case when v ? 'prix_vente' then (v ->> 'prix_vente')::numeric else prix_vente end,
        groupe = case when v ? 'groupe' then coalesce(v ->> 'groupe', '') else groupe end,
        actif = case when v ? 'actif' then (v ->> 'actif')::boolean else actif end,
        details = d, updated_at = now()
        where id = x.id;
      get diagnostics c = row_count;
      if c <> 1 then raise exception 'lot:droit' using errcode = '42501'; end if;
    end if;
    if v ? 'net' or v ? 'net_enfant' then
      if n.id is null then
        insert into prestations_nets (entite_id, prestation_id, net, net_enfant)
        values (p_entite, x.id, (v ->> 'net')::numeric, (v ->> 'net_enfant')::numeric);
      else
        update prestations_nets set net = case when v ? 'net' then (v ->> 'net')::numeric else net end,
          net_enfant = case when v ? 'net_enfant' then (v ->> 'net_enfant')::numeric else net_enfant end
          where id = n.id;
        get diagnostics c = row_count;
        if c <> 1 then raise exception 'lot:droit' using errcode = '42501'; end if;
      end if;
    end if;
    fait := fait + 1;
  end loop;
  return jsonb_build_object('modifies', fait, 'sautes', sautes);
end
$$;
revoke all on function tarifs_en_lot(uuid, jsonb, boolean) from public, anon;
grant execute on function tarifs_en_lot(uuid, jsonb, boolean) to authenticated;

commit;
