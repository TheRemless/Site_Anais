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
begin;

do $$
begin
  if to_regclass('public.corbeille') is null or to_regclass('public.partenaires_acces') is null or to_regclass('public.banque_contreparties') is null then
    raise exception 'migration 340 : jouer d''abord les migrations jusqu''à 310';
  end if;
end $$;

-- La politique des dossiers (« dossiers.supprimer ») reste ; les lignes du catalogue demandent en plus de voir les partenaires.
drop policy if exists "corbeille du catalogue réservée" on corbeille;
create policy "corbeille du catalogue réservée" on corbeille as restrictive for select to authenticated using (table_name = 'dossiers' or a_permission(entite_id, 'partenaires.lire'));
create index if not exists corbeille_catalogue_fiche on corbeille ((ligne ->> 'id')) where table_name <> 'dossiers';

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
      'relier', jsonb_build_object(
        'taches', coalesce((select jsonb_agg(a.id) from taches a where a.partenaire_id = old.id), '[]'::jsonb),
        'conversations', coalesce((select jsonb_agg(a.id) from whatsapp_conversations a where a.partenaire_id = old.id), '[]'::jsonb),
        'apporteurs', coalesce((select jsonb_agg(a.id) from dossiers a where a.apporteur_id = old.id), '[]'::jsonb),
        'contreparties', coalesce((select jsonb_agg(a.id) from banque_contreparties a where a.partenaire_id = old.id), '[]'::jsonb)));
  elsif tg_table_name = 'prestations' then
    x := jsonb_build_object(
      'prestations_nets', coalesce((select jsonb_agg(to_jsonb(n)) from prestations_nets n where n.prestation_id = old.id), '[]'::jsonb),
      'options_de_moi', coalesce((select jsonb_agg(a.id) from prestations a where old.id = any (a.option_de)), '[]'::jsonb));
  else
    x := jsonb_build_object('trajets_nets', coalesce((select jsonb_agg(to_jsonb(n)) from trajets_nets n where n.trajet_id = old.id), '[]'::jsonb));
  end if;
  insert into corbeille (entite_id, table_name, ligne, liees, supprime_par) values (old.entite_id, tg_table_name, to_jsonb(old), x, auth.uid());
  delete from corbeille where table_name <> 'dossiers' and entite_id = old.entite_id and supprime_le < now() - interval '90 days';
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
    delete from corbeille where id = p_id;
    return jsonb_build_object('type', c.table_name, 'id', fid, 'partenaire_id', pid);
  end if;

  if exists (select 1 from partenaires where id = fid) then raise exception 'corbeille:deja'; end if;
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
  garde := nullif(c.liees ->> 'fusion_dans', '')::uuid;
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

  -- Après une fusion : la fiche gardée reprend ses informations d'avant, sauf si quelqu'un les a changées depuis.
  if garde is not null and c.liees ? 'garde_avant' then
    select * into p from partenaires where id = garde for update;
    if p.id is not null then
      if jsonb_build_object('nom_thai', p.nom_thai, 'role', p.role, 'contact', p.contact, 'regles', p.regles, 'contrat', p.contrat, 'notes', p.notes) = c.liees -> 'garde_apres' then
        update partenaires set nom_thai = c.liees #>> '{garde_avant,nom_thai}', role = c.liees #>> '{garde_avant,role}', contact = c.liees #> '{garde_avant,contact}',
          regles = c.liees #> '{garde_avant,regles}', contrat = c.liees #> '{garde_avant,contrat}', notes = c.liees #>> '{garde_avant,notes}' where id = garde;
      else
        garde_modifiee := true;
      end if;
      if c.liees ? 'prive_apres' and coalesce((select to_jsonb(a) from partenaires_prives a where a.partenaire_id = garde), 'null'::jsonb) = c.liees -> 'prive_apres' then
        delete from partenaires_prives where partenaire_id = garde;
        if jsonb_typeof(c.liees -> 'prive_avant') = 'object' then perform remettre_catalogue('partenaires_prives', jsonb_build_array(c.liees -> 'prive_avant')); end if;
      elsif c.liees ? 'prive_apres' then
        garde_modifiee := true;
      end if;
    end if;
  end if;
  delete from corbeille where id = p_id;
  return jsonb_build_object('type', 'partenaires', 'id', fid, 'garde_modifiee', garde_modifiee);
end
$$;
revoke all on function restaurer_catalogue(uuid) from public, anon;
grant execute on function restaurer_catalogue(uuid) to authenticated;

commit;
