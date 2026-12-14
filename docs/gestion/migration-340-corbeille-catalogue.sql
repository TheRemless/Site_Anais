-- Gestion : migration 340 (14.12.2026), corbeille des partenaires, des tarifs et des trajets. « Elle répare ses erreurs seule » :
-- jusqu'ici, un partenaire supprimé emportait ses tarifs, ses trajets, leurs nets et ses coordonnées bancaires sans retour.
-- À exécuter une seule fois, après la migration 310. Idempotente. Ne modifie aucune donnée. Retour : retour-340-corbeille-catalogue.sql.
-- Contrôle : verif-340-corrections.mjs.
--
--   * La table `corbeille` des dossiers sert aussi au catalogue (table_name : partenaires, prestations, trajets). `ligne` : la fiche telle
--     qu'elle était (rien que ce que « partenaires.lire » montre déjà). `liees` : ses nets, ses coordonnées et les liens à remettre ; personne
--     ne la lit (migration 21 : la colonne n'est pas accordée aux comptes).
--   * Tout ce qui est effacé par un geste passe par là, quel que soit l'écran. 90 jours, comme les dossiers.
--   * Lire la liste : « partenaires.lire » et « partenaires.supprimer ». Récupérer : « partenaires.ecrire » et « partenaires.supprimer ».
--     Les nets reviennent tels qu'ils étaient, sans être montrés à qui n'a pas le droit de les voir.
--   * Les services qui utilisaient l'élément (dossiers en corbeille compris) retrouvent leur lien et leur net prévu à la récupération, sauf
--     si autre chose a été choisi depuis.
--   * « Annuler » après la suppression d'un service ou d'un client : ce que la base efface avec eux (net payé, mémoire de l'assistant, liens
--     WhatsApp et banque) est gardé à part, sans lecture possible ; la même personne le reprend par rendre_retrait pendant cinq minutes, après
--     avoir remis la ligne. Un service modifié depuis sa remise (paiement noté ou annulé compris) ne reprend rien. Il n'y a pas d'effacement à
--     heure fixe : la copie expirée est effacée à la prochaine suppression d'un service ou d'un client, toutes entreprises confondues, et
--     celle d'une même ligne à chacune de ses suppressions.
begin;

do $$
begin
  if to_regclass('public.corbeille') is null or to_regclass('public.partenaires_acces') is null or to_regclass('public.banque_contreparties') is null
     or to_regclass('public.agent_memoire') is null or to_regprocedure('public.restaurer_lignes(text,jsonb)') is null then
    raise exception 'migration 340 : jouer d''abord les migrations jusqu''à 310';
  end if;
end $$;

-- La politique des dossiers (« dossiers.supprimer ») reste ; les lignes du catalogue demandent en plus de voir les partenaires.
drop policy if exists "corbeille du catalogue réservée" on corbeille;
create policy "corbeille du catalogue réservée" on corbeille as restrictive for select to authenticated using (table_name = 'dossiers' or a_permission(entite_id, 'partenaires.lire'));
create index if not exists corbeille_catalogue_fiche on corbeille ((ligne ->> 'id')) where table_name <> 'dossiers';

-- Les services (vivants ou dans un dossier de la corbeille) qui utilisent ce qui part : leurs liens et leur net, à remettre. Interne.
create or replace function services_lies(p_entite uuid, p_partenaire uuid, p_prestations uuid[], p_trajets uuid[]) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  with s as (
    select to_jsonb(r) as r, (select to_jsonb(n) from reservations_nets n where n.reservation_id = r.id) as n
    from reservations r where r.partenaire_id = p_partenaire or r.prestation_id = any (p_prestations) or r.trajet_id = any (p_trajets)
    union all
    select r, (select n from jsonb_array_elements(case when jsonb_typeof(c.liees -> 'reservations_nets') = 'array' then c.liees -> 'reservations_nets' else '[]'::jsonb end) n
      where n ->> 'reservation_id' = r ->> 'id' limit 1)
    from corbeille c cross join lateral jsonb_array_elements(case when jsonb_typeof(c.liees -> 'reservations') = 'array' then c.liees -> 'reservations' else '[]'::jsonb end) r
    where c.table_name = 'dossiers' and c.entite_id = p_entite
      and (r ->> 'partenaire_id' = p_partenaire::text or r ->> 'prestation_id' = any (p_prestations::text[]) or r ->> 'trajet_id' = any (p_trajets::text[])))
  select coalesce(jsonb_agg(jsonb_build_object('id', r ->> 'id',
    'partenaire_id', case when r ->> 'partenaire_id' = p_partenaire::text then r ->> 'partenaire_id' end,
    'prestation_id', case when r ->> 'prestation_id' = any (p_prestations::text[]) then r ->> 'prestation_id' end,
    'trajet_id', case when r ->> 'trajet_id' = any (p_trajets::text[]) then r ->> 'trajet_id' end,
    'nets', n)), '[]'::jsonb) from s
$$;
revoke all on function services_lies(uuid, uuid, uuid[], uuid[]) from public, anon, authenticated;

-- Remet les liens et le net prévu des services, là où rien d'autre n'a été choisi ni saisi depuis. Interne (récupération).
create or replace function relier_services(p_entite uuid, p_services jsonb) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  s jsonb;
  garde jsonb;
  r reservations;
  n reservations_nets;
  v reservations_nets;
  apres reservations_nets;
  p uuid;
  pr uuid;
  t uuid;
  pareil boolean;
begin
  for s in select * from jsonb_array_elements(case when jsonb_typeof(p_services) = 'array' then p_services else '[]'::jsonb end) loop
    p := (select a.id from partenaires a where a.id = (s ->> 'partenaire_id')::uuid and a.entite_id = p_entite);
    pr := (select a.id from prestations a where a.id = (s ->> 'prestation_id')::uuid and a.entite_id = p_entite);
    t := (select a.id from trajets a where a.id = (s ->> 'trajet_id')::uuid and a.entite_id = p_entite);
    if p is null and pr is null and t is null then continue; end if;
    garde := case when jsonb_typeof(s -> 'nets') = 'object' then s -> 'nets' end;
    v := jsonb_populate_record(null::reservations_nets, coalesce(garde, '{}'::jsonb));
    select * into r from reservations where id = (s ->> 'id')::uuid and entite_id = p_entite for update;
    if r.id is not null then
      if (p is null or r.partenaire_id is not null) and (pr is null or r.prestation_id is not null) and (t is null or r.trajet_id is not null) then continue; end if;
      select * into n from reservations_nets where reservation_id = r.id for update;
      update reservations set partenaire_id = coalesce(partenaire_id, p), prestation_id = coalesce(prestation_id, pr), trajet_id = coalesce(trajet_id, t)
        where id = r.id returning * into r;
      if n.id is null and garde is null then
        delete from reservations_nets where reservation_id = r.id;
        continue;
      end if;
      -- Le net d'avant seulement si le service est redevenu ce qu'il était, et seulement là où personne n'a saisi ou payé depuis.
      pareil := (p is null or r.partenaire_id = p) and (pr is null or r.prestation_id = pr) and (t is null or r.trajet_id = t) and garde is not null;
      -- Pas de net avant et un service différent : ce que la base vient de calculer reste.
      if n.id is null and not pareil then continue; end if;
      apres := n;
      if pareil and n.net_paye is null and n.paye_le is null and (n.net_prevu is null or n.net_prevu is not distinct from n.net_prevu_auto) then
        apres.net_prevu := v.net_prevu;
        apres.net_prevu_auto := v.net_prevu_auto;
      end if;
      if pareil and n.commission_recue is null and n.commission_recue_le is null and (n.commission_prevue is null or n.commission_prevue is not distinct from n.commission_prevue_auto) then
        apres.commission_prevue := v.commission_prevue;
        apres.commission_prevue_auto := v.commission_prevue_auto;
      end if;
      if exists (select 1 from reservations_nets where reservation_id = r.id) then
        update reservations_nets set net_prevu = apres.net_prevu, net_prevu_auto = apres.net_prevu_auto, commission_prevue = apres.commission_prevue, commission_prevue_auto = apres.commission_prevue_auto
          where reservation_id = r.id and (net_prevu, net_prevu_auto, commission_prevue, commission_prevue_auto) is distinct from (apres.net_prevu, apres.net_prevu_auto, apres.commission_prevue, apres.commission_prevue_auto);
      elsif garde is not null then
        perform restaurer_lignes('reservations_nets', jsonb_build_array(garde));
      end if;
    else
      -- Le dossier du service est dans la corbeille : c'est sa copie qui est complétée.
      update corbeille c set liees = jsonb_set(jsonb_set(c.liees, '{reservations}', (
          select jsonb_agg(case when e ->> 'id' = s ->> 'id' then e || jsonb_strip_nulls(jsonb_build_object(
            'partenaire_id', case when e ->> 'partenaire_id' is null then p end, 'prestation_id', case when e ->> 'prestation_id' is null then pr end,
            'trajet_id', case when e ->> 'trajet_id' is null then t end)) else e end order by o)
          from jsonb_array_elements(c.liees -> 'reservations') with ordinality x(e, o))), '{reservations_nets}',
        coalesce((select jsonb_agg(case when e ->> 'reservation_id' = s ->> 'id' and garde is not null and e ->> 'net_paye' is null and e ->> 'commission_recue' is null
              and (e ->> 'net_prevu' is null or e -> 'net_prevu' = e -> 'net_prevu_auto')
            then e || jsonb_build_object('net_prevu', garde -> 'net_prevu', 'net_prevu_auto', garde -> 'net_prevu_auto', 'commission_prevue', garde -> 'commission_prevue', 'commission_prevue_auto', garde -> 'commission_prevue_auto')
            else e end order by o)
          from jsonb_array_elements(c.liees -> 'reservations_nets') with ordinality x(e, o)), '[]'::jsonb)
        || case when garde is not null and not coalesce(c.liees -> 'reservations_nets' @> jsonb_build_array(jsonb_build_object('reservation_id', s ->> 'id')), false) then jsonb_build_array(garde) else '[]'::jsonb end)
      where c.table_name = 'dossiers' and c.entite_id = p_entite and c.liees -> 'reservations' @> jsonb_build_array(jsonb_build_object('id', s ->> 'id'));
    end if;
  end loop;
end
$$;
revoke all on function relier_services(uuid, jsonb) from public, anon, authenticated;

-- Les dossiers de la corbeille passent d'une fiche à une autre (fusion et son annulation) : services, tâches, apporteur. Listes nulles : tout.
-- Rend les identifiants réécrits. Interne.
create or replace function changer_partenaire_corbeille(p_entite uuid, p_de uuid, p_vers uuid, p_services jsonb default null, p_taches jsonb default null, p_dossiers jsonb default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  c corbeille;
  e jsonb;
  k text;
  liste jsonb;
  ids jsonb;
  faits jsonb := '{"reservations": [], "taches": [], "apporteurs": []}'::jsonb;
begin
  for c in select * from corbeille x where x.table_name = 'dossiers' and x.entite_id = p_entite
      and (x.ligne ->> 'apporteur_id' = p_de::text or x.liees -> 'reservations' @> jsonb_build_array(jsonb_build_object('partenaire_id', p_de))
        or x.liees -> 'taches' @> jsonb_build_array(jsonb_build_object('partenaire_id', p_de))) for update loop
    foreach k in array array['reservations', 'taches'] loop
      if jsonb_typeof(c.liees -> k) is distinct from 'array' then continue; end if;
      ids := case when k = 'taches' then p_taches else p_services end;
      liste := '[]'::jsonb;
      for e in select * from jsonb_array_elements(c.liees -> k) loop
        if e ->> 'partenaire_id' = p_de::text and (ids is null or ids ? (e ->> 'id')) then
          e := jsonb_set(e, '{partenaire_id}', to_jsonb(p_vers::text));
          faits := jsonb_set(faits, array[k], (faits -> k) || to_jsonb(e ->> 'id'));
        end if;
        liste := liste || jsonb_build_array(e);
      end loop;
      c.liees := jsonb_set(c.liees, array[k], liste);
    end loop;
    if c.ligne ->> 'apporteur_id' = p_de::text and (p_dossiers is null or p_dossiers ? (c.ligne ->> 'id')) then
      c.ligne := jsonb_set(c.ligne, '{apporteur_id}', to_jsonb(p_vers::text));
      faits := jsonb_set(faits, '{apporteurs}', (faits -> 'apporteurs') || to_jsonb(c.ligne ->> 'id'));
    end if;
    update corbeille set ligne = c.ligne, liees = c.liees where id = c.id;
  end loop;
  return faits;
end
$$;
revoke all on function changer_partenaire_corbeille(uuid, uuid, uuid, jsonb, jsonb, jsonb) from public, anon, authenticated;

create or replace function archiver_catalogue() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  pid uuid;
  x jsonb := '{}'::jsonb;
begin
  -- Effacement d'une personne ou d'une organisation (248) : rien ne doit survivre.
  if coalesce(current_setting('gestion.effacement', true), '') = 'oui' then return old; end if;
  if not exists (select 1 from entites where id = old.entite_id) then return old; end if;
  if tg_table_name <> 'partenaires' then
    pid := nullif(to_jsonb(old) ->> 'partenaire_id', '')::uuid;
    -- Parti avec son partenaire (cascade) : il est déjà dans la ligne du partenaire.
    if pid is not null and not exists (select 1 from partenaires where id = pid) then return old; end if;
  end if;
  if tg_table_name = 'partenaires' then
    x := jsonb_build_object(
      'partenaires_prives', coalesce((select jsonb_agg(to_jsonb(a)) from partenaires_prives a where a.partenaire_id = old.id), '[]'::jsonb),
      'prestations', coalesce((select jsonb_agg(to_jsonb(a)) from prestations a where a.partenaire_id = old.id), '[]'::jsonb),
      'prestations_nets', coalesce((select jsonb_agg(to_jsonb(n)) from prestations_nets n join prestations a on a.id = n.prestation_id where a.partenaire_id = old.id), '[]'::jsonb),
      'trajets', coalesce((select jsonb_agg(to_jsonb(a)) from trajets a where a.partenaire_id = old.id), '[]'::jsonb),
      'trajets_nets', coalesce((select jsonb_agg(to_jsonb(n)) from trajets_nets n join trajets a on a.id = n.trajet_id where a.partenaire_id = old.id), '[]'::jsonb),
      'partenaires_acces', coalesce((select jsonb_agg(to_jsonb(a)) from partenaires_acces a where a.partenaire_id = old.id), '[]'::jsonb),
      'services', services_lies(old.entite_id, old.id, array(select a.id from prestations a where a.partenaire_id = old.id), array(select a.id from trajets a where a.partenaire_id = old.id)),
      'relier', jsonb_build_object(
        'taches', coalesce((select jsonb_agg(a.id) from taches a where a.partenaire_id = old.id), '[]'::jsonb)
          || coalesce((select jsonb_agg(t ->> 'id') from corbeille c cross join lateral jsonb_array_elements(case when jsonb_typeof(c.liees -> 'taches') = 'array' then c.liees -> 'taches' else '[]'::jsonb end) t
             where c.table_name = 'dossiers' and c.entite_id = old.entite_id and t ->> 'partenaire_id' = old.id::text), '[]'::jsonb),
        'conversations', coalesce((select jsonb_agg(a.id) from whatsapp_conversations a where a.partenaire_id = old.id), '[]'::jsonb),
        'apporteurs', coalesce((select jsonb_agg(a.id) from dossiers a where a.apporteur_id = old.id), '[]'::jsonb),
        'contreparties', coalesce((select jsonb_agg(a.id) from banque_contreparties a where a.partenaire_id = old.id), '[]'::jsonb)));
  elsif tg_table_name = 'prestations' then
    x := jsonb_build_object(
      'prestations_nets', coalesce((select jsonb_agg(to_jsonb(n)) from prestations_nets n where n.prestation_id = old.id), '[]'::jsonb),
      'services', services_lies(old.entite_id, null, array[old.id], '{}'),
      'options_de_moi', coalesce((select jsonb_agg(a.id) from prestations a where old.id = any (a.option_de)), '[]'::jsonb));
  else
    x := jsonb_build_object('services', services_lies(old.entite_id, null, '{}', array[old.id]),
      'trajets_nets', coalesce((select jsonb_agg(to_jsonb(n)) from trajets_nets n where n.trajet_id = old.id), '[]'::jsonb));
  end if;
  insert into corbeille (entite_id, table_name, ligne, liees, supprime_par) values (old.entite_id, tg_table_name, to_jsonb(old), x, auth.uid());
  delete from corbeille where table_name in ('partenaires', 'prestations', 'trajets', 'transfert') and entite_id = old.entite_id and supprime_le < now() - interval '90 days';
  return old;
end
$$;
revoke all on function archiver_catalogue() from public, anon, authenticated;
drop trigger if exists archiver_catalogue on partenaires;
drop trigger if exists archiver_catalogue on prestations;
drop trigger if exists archiver_catalogue on trajets;
create trigger archiver_catalogue before delete on partenaires for each row execute function archiver_catalogue();
create trigger archiver_catalogue before delete on prestations for each row execute function archiver_catalogue();
create trigger archiver_catalogue before delete on trajets for each row execute function archiver_catalogue();

-- Remet des lignes telles qu'elles étaient (les colonnes connues de la base ET présentes dans toutes les lignes). Interne.
create or replace function remettre_catalogue(p_table text, p_lignes jsonb) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  cols text;
begin
  if p_table not in ('partenaires', 'partenaires_prives', 'prestations', 'prestations_nets', 'trajets', 'trajets_nets', 'partenaires_acces') then
    raise exception 'Table non restaurable : %', p_table;
  end if;
  if p_lignes is null or jsonb_typeof(p_lignes) <> 'array' or jsonb_array_length(p_lignes) = 0 then return; end if;
  select string_agg(quote_ident(c.column_name), ', ' order by c.ordinal_position) into cols
  from information_schema.columns c
  where c.table_schema = 'public' and c.table_name = p_table and not exists (select 1 from jsonb_array_elements(p_lignes) e where not (e ? c.column_name));
  execute format('insert into %I (%s) select %s from jsonb_populate_recordset(null::%I, $1)', p_table, cols, cols, p_table) using p_lignes;
end
$$;
revoke all on function remettre_catalogue(text, jsonb) from public, anon, authenticated;

-- Change le partenaire de services SANS toucher à leurs montants : la migration 32 recalculerait le net et la commission prévus sur le
-- catalogue du jour, ils reprennent exactement leur valeur d'avant. Interne (fusion et annulation d'une fusion).
create or replace function changer_partenaire_services(p_ids uuid[], p_vers uuid) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  avant jsonb;
begin
  if coalesce(cardinality(p_ids), 0) = 0 then return; end if;
  select coalesce(jsonb_agg(to_jsonb(n)), '[]'::jsonb) into avant from reservations_nets n where n.reservation_id = any (p_ids);
  update reservations set partenaire_id = p_vers where id = any (p_ids);
  delete from reservations_nets where reservation_id = any (p_ids) and not exists (select 1 from jsonb_array_elements(avant) a where (a ->> 'id')::uuid = reservations_nets.id);
  update reservations_nets n set net_prevu = a.net_prevu, net_prevu_auto = a.net_prevu_auto, commission_prevue = a.commission_prevue, commission_prevue_auto = a.commission_prevue_auto
  from jsonb_populate_recordset(null::reservations_nets, avant) a
  where n.id = a.id and (n.net_prevu, n.net_prevu_auto, n.commission_prevue, n.commission_prevue_auto) is distinct from (a.net_prevu, a.net_prevu_auto, a.commission_prevue, a.commission_prevue_auto);
end
$$;
revoke all on function changer_partenaire_services(uuid[], uuid) from public, anon, authenticated;

-- Remet les liens « une prestation complète telle autre » : seuls ceux qui restent permis (même partenaire, même entreprise, migration 130).
create or replace function remettre_options(p_options jsonb) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  k text;
  v jsonb;
begin
  for k, v in select * from jsonb_each(coalesce(p_options, '{}'::jsonb)) loop
    update prestations a set option_de = coalesce((
        select array_agg(b.id) from prestations b
        where b.id in (select t.val::uuid from jsonb_array_elements_text(v) t(val)) and b.id <> a.id and b.entite_id = a.entite_id
          and b.partenaire_id is not distinct from a.partenaire_id and cardinality(b.option_de) = 0 and not b.sur_place), '{}')
    where a.id = k::uuid and not a.sur_place and not exists (select 1 from prestations c where c.id <> a.id and a.id = any (c.option_de));
  end loop;
end
$$;
revoke all on function remettre_options(jsonb) from public, anon, authenticated;

create or replace function corbeille_catalogue(p_entite uuid) returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not coalesce(a_permission(p_entite, 'partenaires.lire') and a_permission(p_entite, 'partenaires.supprimer'), false) then
    raise exception 'corbeille:droit' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', c.id, 'type', c.table_name, 'ligne', c.ligne, 'supprime_le', c.supprime_le, 'supprime_par', c.supprime_par,
      'tarifs', coalesce(jsonb_array_length(c.liees -> 'prestations'), 0), 'trajets', coalesce(jsonb_array_length(c.liees -> 'trajets'), 0),
      'fusion', c.liees ->> 'fusion_nom',
      'partenaire', coalesce((select p.nom from partenaires p where p.id = nullif(c.ligne ->> 'partenaire_id', '')::uuid), '')) order by c.supprime_le desc, c.id)
    from corbeille c where c.entite_id = p_entite and c.table_name in ('partenaires', 'prestations', 'trajets') and c.supprime_le > now() - interval '90 days'), '[]'::jsonb);
end
$$;
revoke all on function corbeille_catalogue(uuid) from public, anon;
grant execute on function corbeille_catalogue(uuid) to authenticated;

create or replace function restaurer_catalogue(p_id uuid) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  c corbeille;
  fid uuid;
  pid uuid;
  garde uuid;
  p partenaires;
  l jsonb;
  opts jsonb := '{}'::jsonb;
  o record;
  k text;
  v jsonb;
  remis jsonb := '{}'::jsonb;
  q partenaires;
  garde_modifiee boolean := false;
begin
  select * into c from corbeille where id = p_id and table_name in ('partenaires', 'prestations', 'trajets') for update;
  if not found then raise exception 'corbeille:introuvable'; end if;
  if not coalesce(a_permission(c.entite_id, 'partenaires.ecrire') and a_permission(c.entite_id, 'partenaires.supprimer'), false) then
    raise exception 'corbeille:droit' using errcode = '42501';
  end if;
  fid := (c.ligne ->> 'id')::uuid;

  if c.table_name <> 'partenaires' then
    pid := nullif(c.ligne ->> 'partenaire_id', '')::uuid;
    if pid is not null then
      select * into p from partenaires where id = pid for update;
      if p.id is null then raise exception 'corbeille:partenaire_absent'; end if;
      if p.entite_id <> c.entite_id then raise exception 'corbeille:partenaire_ailleurs'; end if;
    end if;
    if c.table_name = 'prestations' then
      if exists (select 1 from prestations where id = fid) then raise exception 'corbeille:deja'; end if;
      perform remettre_catalogue('prestations', jsonb_build_array(c.ligne || '{"option_de":[]}'::jsonb));
      perform remettre_catalogue('prestations_nets', c.liees -> 'prestations_nets');
      opts := jsonb_build_object(fid::text, coalesce(c.ligne -> 'option_de', '[]'::jsonb));
      for o in select a.id, a.option_de from prestations a where a.id in (select t.val::uuid from jsonb_array_elements_text(coalesce(c.liees -> 'options_de_moi', '[]'::jsonb)) t(val)) loop
        opts := opts || jsonb_build_object(o.id::text, to_jsonb(array_append(o.option_de, fid)));
      end loop;
      perform remettre_options(opts);
    else
      if exists (select 1 from trajets where id = fid) then raise exception 'corbeille:deja'; end if;
      perform remettre_catalogue('trajets', jsonb_build_array(c.ligne));
      perform remettre_catalogue('trajets_nets', c.liees -> 'trajets_nets');
    end if;
    perform relier_services(c.entite_id, c.liees -> 'services');
    delete from corbeille where id = p_id;
    return jsonb_build_object('type', c.table_name, 'id', fid, 'partenaire_id', pid);
  end if;

  if exists (select 1 from partenaires where id = fid) then raise exception 'corbeille:deja'; end if;
  garde := nullif(c.liees ->> 'fusion_dans', '')::uuid;
  if garde is not null then
    -- La fiche gardée a été fusionnée à son tour, supprimée ou déplacée : rien n'est consommé, ce geste-là s'annule d'abord.
    select * into p from partenaires where id = garde for update;
    if p.id is null or p.entite_id <> c.entite_id then raise exception 'corbeille:fusion_suite:%', coalesce(c.liees ->> 'fusion_nom', ''); end if;
    if (jsonb_typeof(c.liees -> 'prive_avant') = 'object' or jsonb_typeof(c.liees -> 'prive_apres') = 'object') and not coalesce(a_permission(c.entite_id, 'partenaires.nets'), false) then
      raise exception 'corbeille:droit_nets' using errcode = '42501';
    end if;
  end if;
  perform remettre_catalogue('partenaires', jsonb_build_array(c.ligne));
  perform remettre_catalogue('partenaires_prives', c.liees -> 'partenaires_prives');
  for l in select * from jsonb_array_elements(coalesce(c.liees -> 'prestations', '[]'::jsonb)) loop
    opts := opts || jsonb_build_object(l ->> 'id', coalesce(l -> 'option_de', '[]'::jsonb));
  end loop;
  perform remettre_catalogue('prestations', (select coalesce(jsonb_agg(e || '{"option_de":[]}'::jsonb), '[]'::jsonb) from jsonb_array_elements(coalesce(c.liees -> 'prestations', '[]'::jsonb)) e));
  perform remettre_catalogue('prestations_nets', c.liees -> 'prestations_nets');
  perform remettre_options(opts);
  perform remettre_catalogue('trajets', c.liees -> 'trajets');
  perform remettre_catalogue('trajets_nets', c.liees -> 'trajets_nets');
  -- L'accès d'un chauffeur revient seulement si la base l'accepte encore (le compte existe et n'est pas devenu membre).
  for l in select * from jsonb_array_elements(coalesce(c.liees -> 'partenaires_acces', '[]'::jsonb)) loop
    begin
      perform remettre_catalogue('partenaires_acces', jsonb_build_array(l));
    exception when others then null;
    end;
  end loop;

  -- Les liens : remis là où rien d'autre n'a été choisi depuis (ou, après une fusion, là où ils pointent encore vers la fiche gardée).
  perform relier_services(c.entite_id, c.liees -> 'services');
  perform changer_partenaire_services(array(select a.id from reservations a
    where garde is not null and a.partenaire_id = garde and a.id in (select t.val::uuid from jsonb_array_elements_text(coalesce(c.liees #> '{relier,reservations}', '[]'::jsonb)) t(val))), fid);
  if garde is not null then
    opts := coalesce((select jsonb_object_agg(a.id, to_jsonb(a.option_de)) from prestations a where a.partenaire_id = garde and cardinality(a.option_de) > 0
      and a.id in (select t.val::uuid from jsonb_array_elements_text(coalesce(c.liees #> '{relier,prestations}', '[]'::jsonb)) t(val))), '{}'::jsonb);
    update prestations set option_de = '{}' where partenaire_id = garde and cardinality(option_de) > 0
      and id in (select t.val::uuid from jsonb_array_elements_text(coalesce(c.liees #> '{relier,prestations}', '[]'::jsonb)) t(val));
    -- Une option ajoutée depuis sur un de ces tarifs, restée chez la fiche gardée, perd ce lien.
    update prestations a set option_de = coalesce((select array_agg(x) from unnest(a.option_de) x
        where x not in (select t.val::uuid from jsonb_array_elements_text(coalesce(c.liees #> '{relier,prestations}', '[]'::jsonb)) t(val))), '{}')
      where a.partenaire_id = garde and cardinality(a.option_de) > 0;
    update prestations set partenaire_id = fid where partenaire_id = garde
      and id in (select t.val::uuid from jsonb_array_elements_text(coalesce(c.liees #> '{relier,prestations}', '[]'::jsonb)) t(val));
    perform remettre_options(opts);
    update trajets set partenaire_id = fid where partenaire_id = garde
      and id in (select t.val::uuid from jsonb_array_elements_text(coalesce(c.liees #> '{relier,trajets}', '[]'::jsonb)) t(val));
  end if;
  update taches a set partenaire_id = fid where a.entite_id = c.entite_id and a.partenaire_id is not distinct from garde
    and a.id in (select t.val::uuid from jsonb_array_elements_text(coalesce(c.liees #> '{relier,taches}', '[]'::jsonb)) t(val));
  update whatsapp_conversations a set partenaire_id = fid where a.partenaire_id is not distinct from garde
    and a.id in (select t.val::uuid from jsonb_array_elements_text(coalesce(c.liees #> '{relier,conversations}', '[]'::jsonb)) t(val));
  update dossiers a set apporteur_id = fid where a.entite_id = c.entite_id and a.apporteur_id is not distinct from garde
    and a.id in (select t.val::uuid from jsonb_array_elements_text(coalesce(c.liees #> '{relier,apporteurs}', '[]'::jsonb)) t(val));
  update banque_contreparties a set partenaire_id = fid where a.partenaire_id is not distinct from garde
    and a.id in (select t.val::uuid from jsonb_array_elements_text(coalesce(c.liees #> '{relier,contreparties}', '[]'::jsonb)) t(val));
  -- Un dossier parti dans la corbeille depuis la suppression : sa copie retrouve ses tâches et son apporteur.
  if garde is null then
    update corbeille x set liees = jsonb_set(x.liees, '{taches}', (select jsonb_agg(case when e ->> 'partenaire_id' is null and coalesce(c.liees #> '{relier,taches}', '[]'::jsonb) ? (e ->> 'id')
          then jsonb_set(e, '{partenaire_id}', to_jsonb(fid::text)) else e end order by rang) from jsonb_array_elements(x.liees -> 'taches') with ordinality y(e, rang)))
      where x.table_name = 'dossiers' and x.entite_id = c.entite_id and exists (select 1 from jsonb_array_elements(case when jsonb_typeof(x.liees -> 'taches') = 'array' then x.liees -> 'taches' else '[]'::jsonb end) e
        where coalesce(c.liees #> '{relier,taches}', '[]'::jsonb) ? (e ->> 'id'));
    update corbeille x set ligne = jsonb_set(x.ligne, '{apporteur_id}', to_jsonb(fid::text))
      where x.table_name = 'dossiers' and x.entite_id = c.entite_id and x.ligne ->> 'apporteur_id' is null and coalesce(c.liees #> '{relier,apporteurs}', '[]'::jsonb) ? (x.ligne ->> 'id');
  end if;

  if garde is not null then
    update partenaires_acces set partenaire_id = fid where partenaire_id = garde
      and user_id in (select t.val::uuid from jsonb_array_elements_text(coalesce(c.liees #> '{relier,acces}', '[]'::jsonb)) t(val));
    perform changer_partenaire_corbeille(c.entite_id, garde, fid, coalesce(c.liees #> '{relier,reservations}', '[]'::jsonb),
      coalesce(c.liees #> '{relier,taches}', '[]'::jsonb), coalesce(c.liees #> '{relier,apporteurs}', '[]'::jsonb));
    update reglages set valeur = jsonb_set(valeur, '{taxi,chauffeur_id}', to_jsonb(fid::text))
      where entite_id = c.entite_id and c.liees ->> 'chauffeur' = 'true' and valeur #>> '{taxi,chauffeur_id}' = garde::text;
    -- Les lignes des devis et des factures qui citaient la fiche retirée la citent de nouveau.
    update documents d set contenu = jsonb_set(d.contenu, '{lignes}', (
        select jsonb_agg(case when x.l ->> 'partenaire_id' = garde::text and m.lignes ? (x.l ->> 'id') then jsonb_set(x.l, '{partenaire_id}', to_jsonb(fid::text)) else x.l end order by x.rang)
        from jsonb_array_elements(d.contenu -> 'lignes') with ordinality x(l, rang)))
      from jsonb_to_recordset(coalesce(c.liees -> 'documents', '[]'::jsonb)) m(id uuid, lignes jsonb)
      where d.id = m.id and d.entite_id = c.entite_id and jsonb_typeof(d.contenu -> 'lignes') = 'array';
  end if;

  -- Après une fusion : la fiche gardée reprend, champ par champ, ses informations d'avant, sauf là où quelqu'un les a changées depuis.
  if garde is not null and c.liees ? 'garde_avant' then
    select * into p from partenaires where id = garde for update;
    for k, v in select * from jsonb_each(c.liees -> 'garde_avant') loop
      if to_jsonb(p) -> k = c.liees -> 'garde_apres' -> k then remis := remis || jsonb_build_object(k, v);
      elsif v is distinct from c.liees -> 'garde_apres' -> k then garde_modifiee := true;
      end if;
    end loop;
    q := jsonb_populate_record(p, remis);
    update partenaires set nom_thai = q.nom_thai, role = q.role, contact = q.contact, regles = q.regles, contrat = q.contrat, notes = q.notes,
      payer_avant_veille = q.payer_avant_veille, payer_avant_veille_sauf = q.payer_avant_veille_sauf, checkin_passeport = q.checkin_passeport,
      tarif_zone = q.tarif_zone, taxi_defaut = q.taxi_defaut where id = garde;
    if c.liees ? 'prive_apres' and coalesce((select to_jsonb(a) from partenaires_prives a where a.partenaire_id = garde), 'null'::jsonb) = c.liees -> 'prive_apres' then
      delete from partenaires_prives where partenaire_id = garde;
      if jsonb_typeof(c.liees -> 'prive_avant') = 'object' then perform remettre_catalogue('partenaires_prives', jsonb_build_array(c.liees -> 'prive_avant')); end if;
    elsif c.liees ? 'prive_apres' then
      garde_modifiee := true;
    end if;
  end if;
  delete from corbeille where id = p_id;
  return jsonb_build_object('type', 'partenaires', 'id', fid, 'garde_modifiee', garde_modifiee);
end
$$;
revoke all on function restaurer_catalogue(uuid) from public, anon;
grant execute on function restaurer_catalogue(uuid) to authenticated;

-- « Annuler » après la suppression d'un service : son net (payé, prévu, commission) part avec lui en cascade, et la personne qui annule n'a
-- pas forcément le droit de le voir ni de le récrire. Gardé dans la corbeille (personne ne lit `liees`), remis quand elle remet la même
-- ligne dans les cinq minutes. Un dossier supprimé a sa propre corbeille : rien à garder ici.
create or replace function garder_retrait_service() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  n jsonb;
begin
  -- Toute suppression oublie les instantanés d'avant de cette ligne, et ceux de tous qui ont expiré.
  delete from corbeille where table_name in ('retrait_service', 'retrait_client') and (ligne ->> 'id' = old.id::text or supprime_le < now() - interval '5 minutes');
  if coalesce(current_setting('gestion.effacement', true), '') = 'oui' or not exists (select 1 from dossiers where id = old.dossier_id) then return old; end if;
  select to_jsonb(x) into n from reservations_nets x where x.reservation_id = old.id;
  if n is not null then
    insert into corbeille (entite_id, table_name, ligne, liees, supprime_par) values (old.entite_id, 'retrait_service',
      jsonb_build_object('id', old.id, 'dossier_id', old.dossier_id, 'partenaire_id', old.partenaire_id, 'prestation_id', old.prestation_id, 'trajet_id', old.trajet_id),
      jsonb_build_object('reservations_nets', jsonb_build_array(n)), auth.uid());
  end if;
  return old;
end
$$;
revoke all on function garder_retrait_service() from public, anon, authenticated;
drop trigger if exists garder_retrait_service on reservations;
create trigger garder_retrait_service before delete on reservations for each row execute function garder_retrait_service();

-- De même pour un client : la mémoire de l'assistant et son journal partent en cascade, les conversations et les comptes bancaires appris
-- ne le désignent plus. L'effacement d'une personne (248) ne garde rien.
create or replace function garder_retrait_client() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  x jsonb;
begin
  delete from corbeille where table_name in ('retrait_service', 'retrait_client') and (ligne ->> 'id' = old.id::text or supprime_le < now() - interval '5 minutes');
  if coalesce(current_setting('gestion.effacement', true), '') = 'oui' or not exists (select 1 from entites where id = old.entite_id) then return old; end if;
  x := jsonb_build_object(
    'memoire', coalesce((select jsonb_agg(to_jsonb(a)) from agent_memoire a where a.client_id = old.id), '[]'::jsonb),
    'journal', coalesce((select jsonb_agg(to_jsonb(a)) from agent_memoire_journal a where a.client_id = old.id), '[]'::jsonb),
    'corrections', '[]'::jsonb,
    'conversations', coalesce((select jsonb_agg(a.id) from whatsapp_conversations a where a.client_id = old.id), '[]'::jsonb),
    'contreparties', coalesce((select jsonb_agg(a.id) from banque_contreparties a where a.client_id = old.id), '[]'::jsonb));
  -- Le journal des cartes de correction (migration 300) peut ne pas être là.
  if to_regclass('public.agent_corrections') is not null then
    x := jsonb_set(x, '{corrections}', coalesce((select jsonb_agg(to_jsonb(a)) from agent_corrections a where a.client_id = old.id), '[]'::jsonb));
  end if;
  if exists (select 1 from jsonb_each(x) e where jsonb_array_length(e.value) > 0) then
    insert into corbeille (entite_id, table_name, ligne, liees, supprime_par) values (old.entite_id, 'retrait_client', jsonb_build_object('id', old.id), x, auth.uid());
  end if;
  return old;
end
$$;
revoke all on function garder_retrait_client() from public, anon, authenticated;
drop trigger if exists garder_retrait_client on clients;
create trigger garder_retrait_client before delete on clients for each row execute function garder_retrait_client();

-- À la remise d'un service, l'état de la ligne et de ses nets est noté (xmin : toute réécriture le change, même vers les mêmes valeurs).
-- Le nom « zz_ » le fait passer après remplir_nets.
create or replace function temoigner_retrait() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update corbeille set liees = liees || jsonb_build_object('temoin', jsonb_build_object(
      'ligne', (select x.xmin::text from reservations x where x.id = new.id), 'nets', (select x.xmin::text from reservations_nets x where x.reservation_id = new.id)))
    where table_name = 'retrait_service' and ligne ->> 'id' = new.id::text and not liees ? 'temoin';
  return null;
end
$$;
revoke all on function temoigner_retrait() from public, anon, authenticated;
drop trigger if exists zz_temoigner_retrait on reservations;
create trigger zz_temoigner_retrait after insert on reservations for each row execute function temoigner_retrait();

-- La remise est un geste voulu (le bouton « Annuler », après que la ligne a été recréée) : une autre fonction qui réinsère le même
-- identifiant (l'annulation d'une fusion de clients par l'assistant) remet elle-même ce qu'elle avait pris. Seulement pour la personne
-- qui a supprimé, dans les cinq minutes, et avec son droit d'écrire. Rend vrai si quelque chose a été remis.
create or replace function rendre_retrait(p_id uuid) returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare
  c corbeille;
  r reservations;
  l jsonb;
begin
  select * into c from corbeille x where x.table_name in ('retrait_service', 'retrait_client') and x.ligne ->> 'id' = p_id::text
    and x.supprime_par is not distinct from auth.uid() and x.supprime_le > now() - interval '5 minutes' order by x.supprime_le desc limit 1 for update;
  if c.id is null then return false; end if;
  if not coalesce(a_permission(c.entite_id, case when c.table_name = 'retrait_service' then 'dossiers.ecrire' else 'clients.ecrire' end), false) then
    raise exception 'corbeille:droit' using errcode = '42501';
  end if;
  if c.table_name = 'retrait_service' then
    select * into r from reservations where id = p_id and entite_id = c.entite_id for update;
    if r.id is null then return false; end if;
    -- La même ligne, pour le même dossier, le même prestataire et le même tarif : sinon son ancien net n'est pas le sien.
    if (c.ligne ->> 'dossier_id', c.ligne ->> 'partenaire_id', c.ligne ->> 'prestation_id', c.ligne ->> 'trajet_id')
       is distinct from (r.dossier_id::text, r.partenaire_id::text, r.prestation_id::text, r.trajet_id::text) then
      return false;
    end if;
    -- Récrite depuis sa remise (paiement noté ou annulé, service modifié) : l'ancien net ne passe pas par-dessus.
    if c.liees -> 'temoin' is distinct from jsonb_build_object('ligne', (select x.xmin::text from reservations x where x.id = r.id),
        'nets', (select x.xmin::text from reservations_nets x where x.reservation_id = r.id)) then
      raise exception 'corbeille:change';
    end if;
    delete from reservations_nets where reservation_id = r.id;
    perform restaurer_lignes('reservations_nets', c.liees -> 'reservations_nets');
  else
    if not exists (select 1 from clients where id = p_id and entite_id = c.entite_id) then return false; end if;
    for l in select * from jsonb_array_elements(c.liees -> 'memoire') loop
      begin
        insert into agent_memoire select * from jsonb_populate_record(null::agent_memoire, l);
      exception when others then null;
      end;
    end loop;
    -- Le journal d'avant remplace les « ajouts » que la remise vient d'écrire.
    delete from agent_memoire_journal where client_id = p_id;
    insert into agent_memoire_journal overriding system value select * from jsonb_populate_recordset(null::agent_memoire_journal, c.liees -> 'journal');
    for l in select * from jsonb_array_elements(c.liees -> 'corrections') loop
      begin
        insert into agent_corrections select * from jsonb_populate_record(null::agent_corrections, l);
      exception when others then null;
      end;
    end loop;
    update whatsapp_conversations set client_id = p_id where client_id is null and id in (select t.val::uuid from jsonb_array_elements_text(c.liees -> 'conversations') t(val));
    update banque_contreparties set client_id = p_id where client_id is null and id in (select t.val::uuid from jsonb_array_elements_text(c.liees -> 'contreparties') t(val));
  end if;
  delete from corbeille where id = c.id;
  return true;
end
$$;
revoke all on function rendre_retrait(uuid) from public, anon;
grant execute on function rendre_retrait(uuid) to authenticated;

commit;
