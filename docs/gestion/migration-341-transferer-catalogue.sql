-- Gestion : migration 341 (14.12.2026), déplacer ou copier un partenaire vers une autre entreprise, et des tarifs vers un autre partenaire.
-- Cas réel : un prestataire créé dans la mauvaise entreprise demandait du SQL. À exécuter une seule fois, après la migration 340.
-- Idempotente. Ne modifie aucune donnée. Retour : retour-341-transferer-catalogue.sql. Contrôle : verif-340-corrections.mjs.
--
--   * Déplacer : la fiche garde son identifiant ; ses tarifs, trajets, nets, coordonnées bancaires et tâches partent avec elle, en une seule
--     transaction. Refusé si quelque chose de l'ancienne entreprise s'en sert (service, dossier, relevé, compte chauffeur) : on copie alors,
--     et l'ancienne fiche est masquée. Rien de ce qui existe ne change. Un tarif pris en option par un service (details.options) est utilisé.
--   * `p_apercu` : rien n'est écrit, la fonction dit ce qui partirait et ce qui bloque (codes, traduits par l'écran).
--   * « Chauffeur par défaut » ne suit pas : chaque entreprise choisit le sien. Les comptes bancaires appris par la Banque ne désignent plus
--     la fiche ; un numéro de trajet déjà pris à l'arrivée est remplacé par le suivant.
--   * L'état d'avant est gardé (corbeille, « transfert ») : annuler_transfert rend genres, numéros, chauffeur et liens.
--   * Refusé aussi tant qu'un devis ou une facture cite la fiche ou le tarif sur une ligne qui n'a pas encore son service.
--   * Droits vérifiés sur les DEUX entreprises (même organisation) : voir les codes « droit_… ».
begin;

do $$
begin
  if to_regprocedure('public.remettre_options(jsonb)') is null then raise exception 'migration 341 : jouer d''abord la migration 340'; end if;
end $$;

-- Les devis et factures d'un dossier ouvert qui citent ces fiches, tarifs ou trajets sur une ligne sans service : le service créé plus tard
-- porterait un prestataire d'une autre entreprise. Interne.
create or replace function devis_en_attente(p_entite uuid, p_ids uuid[]) returns integer language sql stable security definer set search_path = public, pg_temp as $$
  select count(*)::int from documents d join dossiers x on x.id = d.dossier_id
  where d.entite_id = p_entite and d.type in ('devis', 'facture') and not coalesce(x.annule, false) and x.sans_suite_le is null
    and exists (select 1 from jsonb_array_elements(case when jsonb_typeof(d.contenu -> 'lignes') = 'array' then d.contenu -> 'lignes' else '[]'::jsonb end) l
      where coalesce(l ->> 'kind', '') not in ('texte', 'remise')
        and (l ->> 'partenaire_id' = any (p_ids::text[]) or l ->> 'prestation_id' = any (p_ids::text[]) or l ->> 'trajet_id' = any (p_ids::text[]))
        and not exists (select 1 from reservations r where r.dossier_id = d.dossier_id
          and (r.ligne_id::text = l ->> 'id' or coalesce(r.details -> 'lignes_ids', '[]'::jsonb) ? (l ->> 'id'))))
$$;
revoke all on function devis_en_attente(uuid, uuid[]) from public, anon, authenticated;

create or replace function transferer_partenaire(p_partenaire uuid, p_vers uuid, p_copier boolean default false, p_type text default null,
  p_genres jsonb default '{}'::jsonb, p_masquer boolean default true, p_apercu boolean default false)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  p partenaires;
  de uuid;
  n_tarifs integer;
  n_trajets integer;
  n_taches integer;
  n_services integer;
  n_conv integer;
  nets boolean;
  prive boolean;
  chiffre boolean;
  commun text[] := '{}';
  b_deplacer jsonb;
  b_copier jsonb;
  res jsonb;
  homonyme uuid;
  opts jsonb;
  cartes jsonb := '{}'::jsonb;
  nouveau uuid;
  x record;
  n integer;
  ordre_max integer;
  numero_max integer;
  n_banque integer;
  avant jsonb;
  annulation uuid;
begin
  select * into p from partenaires where id = p_partenaire for update;
  if p.id is null or not coalesce(a_permission(p.entite_id, 'partenaires.lire'), false) then raise exception 'transfert:introuvable' using errcode = '42501'; end if;
  de := p.entite_id;
  if de = p_vers then raise exception 'transfert:meme_entreprise'; end if;
  if not exists (select 1 from entites a join entites b on a.organisation_id is not distinct from b.organisation_id where a.id = de and b.id = p_vers)
     or not coalesce(a_permission(p_vers, 'partenaires.lire'), false) then
    raise exception 'transfert:droit_cible' using errcode = '42501';
  end if;
  select count(*) into n_tarifs from prestations where partenaire_id = p.id;
  select count(*) into n_trajets from trajets where partenaire_id = p.id;
  select count(*) into n_taches from taches where partenaire_id = p.id and dossier_id is null;
  select count(*) into n_conv from whatsapp_conversations where partenaire_id = p.id and entite_id is distinct from p_vers and entite_id is not null;
  nets := exists (select 1 from prestations_nets a join prestations b on b.id = a.prestation_id where b.partenaire_id = p.id and (a.net is not null or a.net_enfant is not null))
    or exists (select 1 from trajets_nets a join trajets b on b.id = a.trajet_id where b.partenaire_id = p.id and (a.net_adulte is not null or a.net_enfant is not null));
  prive := exists (select 1 from partenaires_prives where partenaire_id = p.id);
  chiffre := exists (select 1 from prestations where partenaire_id = p.id and (prix_vente is not null or coalesce(details, '{}'::jsonb) ? 'enfant'))
    or exists (select 1 from trajets where partenaire_id = p.id and (prix_adulte is not null or prix_enfant is not null));

  -- Ce qui empêche les deux gestes.
  if not coalesce(a_permission(p_vers, 'partenaires.ecrire'), false) then commun := commun || 'droit_cible'::text; end if;
  if chiffre and not coalesce(a_permission(p_vers, 'partenaires.prix'), false) then commun := commun || 'droit_prix'::text; end if;
  if (nets or prive) and not coalesce(a_permission(de, 'partenaires.nets') and a_permission(p_vers, 'partenaires.nets'), false) then commun := commun || 'droit_nets'::text; end if;

  select count(*) into n_services from reservations r where r.partenaire_id = p.id
    or r.prestation_id in (select id from prestations where partenaire_id = p.id) or r.trajet_id in (select id from trajets where partenaire_id = p.id)
    or exists (select 1 from prestations o where o.partenaire_id = p.id and r.details -> 'options' @> jsonb_build_array(jsonb_build_object('prestation_id', o.id)));
  b_deplacer := coalesce((select jsonb_agg(jsonb_build_object('code', c)) from unnest(commun) c), '[]'::jsonb);
  b_copier := b_deplacer;
  if not coalesce(a_permission(de, 'partenaires.ecrire') and a_permission(de, 'partenaires.supprimer'), false) then b_deplacer := b_deplacer || '[{"code":"droit_deplacer"}]'::jsonb; end if;
  if p_masquer and not coalesce(a_permission(de, 'partenaires.ecrire'), false) then b_copier := b_copier || '[{"code":"droit_masquer"}]'::jsonb; end if;
  if n_services > 0 then b_deplacer := b_deplacer || jsonb_build_object('code', 'reservations', 'n', n_services); end if;
  select count(*) into n from dossiers where apporteur_id = p.id;
  if n > 0 then b_deplacer := b_deplacer || jsonb_build_object('code', 'apporteur', 'n', n); end if;
  select count(*) into n from taches where partenaire_id = p.id and dossier_id is not null;
  if n > 0 then b_deplacer := b_deplacer || jsonb_build_object('code', 'taches_dossier', 'n', n); end if;
  select count(*) into n from fiduciaire_releves where partenaire_cle = p.id::text;
  if n > 0 then b_deplacer := b_deplacer || jsonb_build_object('code', 'releves', 'n', n); end if;
  select count(*) into n from corbeille c where c.table_name = 'dossiers' and c.entite_id = de and exists (
    select 1 from jsonb_array_elements(case when jsonb_typeof(c.liees -> 'reservations') = 'array' then c.liees -> 'reservations' else '[]'::jsonb end) r
    where r ->> 'partenaire_id' = p.id::text or r ->> 'prestation_id' in (select id::text from prestations where partenaire_id = p.id)
      or r ->> 'trajet_id' in (select id::text from trajets where partenaire_id = p.id) or c.ligne ->> 'apporteur_id' = p.id::text
      or exists (select 1 from prestations o where o.partenaire_id = p.id and r #> '{details,options}' @> jsonb_build_array(jsonb_build_object('prestation_id', o.id))));
  if n > 0 then b_deplacer := b_deplacer || jsonb_build_object('code', 'corbeille', 'n', n); end if;
  n := devis_en_attente(de, array(select p.id union all select id from prestations where partenaire_id = p.id union all select id from trajets where partenaire_id = p.id));
  if n > 0 then b_deplacer := b_deplacer || jsonb_build_object('code', 'devis', 'n', n); end if;
  select count(*) into n_banque from banque_contreparties where partenaire_id = p.id;
  if exists (select 1 from partenaires_acces where partenaire_id = p.id) then b_deplacer := b_deplacer || '[{"code":"compte_chauffeur"}]'::jsonb; end if;

  select id into homonyme from partenaires where entite_id = p_vers and lower(btrim(nom)) = lower(btrim(p.nom)) order by actif desc, ordre limit 1;
  res := jsonb_build_object('tarifs', n_tarifs, 'trajets', n_trajets, 'taches', n_taches, 'conversations', n_conv, 'contreparties', n_banque, 'nets', nets, 'prive', prive,
    'deplacer', b_deplacer, 'copier', b_copier, 'homonyme', homonyme,
    'devise_de', coalesce((select g.valeur ->> 'devise' from reglages g where g.entite_id = de), ''),
    'devise_vers', coalesce((select g.valeur ->> 'devise' from reglages g where g.entite_id = p_vers), ''));
  if p_apercu then return res; end if;

  if (p_copier and jsonb_array_length(b_copier) > 0) or (not p_copier and jsonb_array_length(b_deplacer) > 0) then
    raise exception 'transfert:%', (case when p_copier then b_copier else b_deplacer end) -> 0 ->> 'code' using errcode = '42501';
  end if;
  select coalesce(max(ordre), 0) + 1 into ordre_max from partenaires where entite_id = p_vers;
  select coalesce(max(numero), 0) into numero_max from trajets where entite_id = p_vers;

  if not p_copier then
    -- Ce que le déplacement change et que le retour doit rendre.
    avant := jsonb_build_object(
      'fiche', jsonb_build_array(jsonb_build_object('groupe', p.groupe, 'ordre', p.ordre, 'taxi_defaut', p.taxi_defaut, 'vers', p_vers)),
      'genres', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'avant', details ->> 'genre', 'apres', p_genres ->> (details ->> 'genre'))) from prestations where partenaire_id = p.id and p_genres ? (details ->> 'genre')), '[]'::jsonb),
      'trajets', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'numero', numero)) from trajets where partenaire_id = p.id), '[]'::jsonb),
      'chauffeur', case when exists (select 1 from reglages where entite_id = de and valeur #>> '{taxi,chauffeur_id}' = p.id::text) then '[true]'::jsonb else '[]'::jsonb end,
      'conversations', coalesce((select jsonb_agg(id) from whatsapp_conversations where partenaire_id = p.id and entite_id is not null and entite_id <> p_vers), '[]'::jsonb),
      'contreparties', coalesce((select jsonb_agg(id) from banque_contreparties where partenaire_id = p.id), '[]'::jsonb));
    opts := coalesce((select jsonb_object_agg(id, to_jsonb(option_de)) from prestations where partenaire_id = p.id and cardinality(option_de) > 0), '{}'::jsonb);
    update prestations set option_de = '{}' where partenaire_id = p.id and cardinality(option_de) > 0;
    -- Une seule instruction : les clés étrangères (ligne, entreprise) sont contrôlées à sa fin, quand tout a changé d'entreprise ensemble.
    with a as (update partenaires set entite_id = p_vers, groupe = coalesce(p_type, groupe), ordre = ordre_max, taxi_defaut = false where id = p.id),
      b as (update partenaires_prives set entite_id = p_vers where partenaire_id = p.id),
      c as (update prestations_nets set entite_id = p_vers where prestation_id in (select id from prestations where partenaire_id = p.id)),
      d as (update prestations set entite_id = p_vers where partenaire_id = p.id),
      e as (update trajets_nets set entite_id = p_vers where trajet_id in (select id from trajets where partenaire_id = p.id)),
      f as (update trajets set entite_id = p_vers where partenaire_id = p.id),
      g as (update taches set entite_id = p_vers where partenaire_id = p.id and dossier_id is null)
    select 1 into n;
    perform remettre_options(opts);
    update prestations set details = case when p_genres ->> (details ->> 'genre') is null then details - 'genre' else jsonb_set(details, '{genre}', p_genres -> (details ->> 'genre')) end
      where partenaire_id = p.id and p_genres ? (details ->> 'genre');
    update whatsapp_conversations set partenaire_id = null where partenaire_id = p.id and entite_id is not null and entite_id <> p_vers;
    update banque_contreparties set partenaire_id = null where partenaire_id = p.id;
    -- Un numéro de trajet déjà pris à l'arrivée : le suivant.
    select coalesce(max(numero), 0) into numero_max from trajets where entite_id = p_vers;
    for x in select a.id from trajets a where a.partenaire_id = p.id and exists (select 1 from trajets b where b.entite_id = p_vers and b.partenaire_id is distinct from p.id and b.numero = a.numero) order by a.numero, a.id loop
      numero_max := numero_max + 1;
      update trajets set numero = numero_max where id = x.id;
    end loop;
    -- Les réglages de l'ancienne entreprise ne désignent plus un chauffeur parti.
    update reglages set valeur = valeur #- '{taxi,chauffeur_id}' where entite_id = de and valeur #>> '{taxi,chauffeur_id}' = p.id::text;
    delete from corbeille where table_name = 'transfert' and ligne ->> 'id' = p.id::text;
    insert into corbeille (entite_id, table_name, ligne, liees, supprime_par) values (de, 'transfert', jsonb_build_object('id', p.id), avant, auth.uid()) returning id into annulation;
    return res || jsonb_build_object('id', p.id, 'annulation', annulation);
  end if;

  nouveau := gen_random_uuid();
  insert into partenaires select * from jsonb_populate_record(null::partenaires, to_jsonb(p) || jsonb_build_object(
    'id', nouveau, 'entite_id', p_vers, 'groupe', coalesce(p_type, p.groupe), 'ordre', ordre_max, 'taxi_defaut', false,
    'created_at', now(), 'updated_at', now(), 'cree_par', auth.uid(), 'modifie_par', null, 'actif', true));
  insert into partenaires_prives select v.* from partenaires_prives a
    cross join lateral jsonb_populate_record(null::partenaires_prives, to_jsonb(a) || jsonb_build_object('id', gen_random_uuid(), 'entite_id', p_vers, 'partenaire_id', nouveau)) v
    where a.partenaire_id = p.id;
  for x in select id from prestations where partenaire_id = p.id loop
    cartes := cartes || jsonb_build_object(x.id::text, gen_random_uuid());
  end loop;
  for x in select a.* from prestations a where a.partenaire_id = p.id order by a.ordre, a.id loop
    insert into prestations select * from jsonb_populate_record(null::prestations, to_jsonb(x) || jsonb_build_object(
      'id', cartes ->> x.id::text, 'entite_id', p_vers, 'partenaire_id', nouveau, 'option_de', '[]'::jsonb, 'created_at', now(), 'updated_at', now(), 'cree_par', auth.uid(), 'modifie_par', null,
      'details', case when p_genres ? (x.details ->> 'genre') then (case when p_genres ->> (x.details ->> 'genre') is null then x.details - 'genre' else jsonb_set(x.details, '{genre}', p_genres -> (x.details ->> 'genre')) end) else x.details end));
  end loop;
  insert into prestations_nets select v.* from prestations_nets a
    cross join lateral jsonb_populate_record(null::prestations_nets, to_jsonb(a) || jsonb_build_object('id', gen_random_uuid(), 'entite_id', p_vers, 'prestation_id', cartes ->> a.prestation_id::text)) v
    where cartes ? a.prestation_id::text;
  opts := '{}'::jsonb;
  for x in select id, option_de from prestations where partenaire_id = p.id and cardinality(option_de) > 0 loop
    opts := opts || jsonb_build_object(cartes ->> x.id::text, (select coalesce(jsonb_agg(cartes -> y::text), '[]'::jsonb) from unnest(x.option_de) y where cartes ? y::text));
  end loop;
  perform remettre_options(opts);
  for x in select a.* from trajets a where a.partenaire_id = p.id order by a.numero nulls last, a.id loop
    numero_max := numero_max + 1;
    cartes := cartes || jsonb_build_object(x.id::text, gen_random_uuid());
    insert into trajets select * from jsonb_populate_record(null::trajets, to_jsonb(x) || jsonb_build_object(
      'id', cartes ->> x.id::text, 'entite_id', p_vers, 'partenaire_id', nouveau, 'numero', numero_max, 'created_at', now()));
  end loop;
  insert into trajets_nets select v.* from trajets_nets a
    cross join lateral jsonb_populate_record(null::trajets_nets, to_jsonb(a) || jsonb_build_object('id', gen_random_uuid(), 'entite_id', p_vers, 'trajet_id', cartes ->> a.trajet_id::text)) v
    where cartes ? a.trajet_id::text;
  if p_masquer then update partenaires set actif = false where id = p.id; end if;
  return res || jsonb_build_object('id', nouveau);
end
$$;
revoke all on function transferer_partenaire(uuid, uuid, boolean, text, jsonb, boolean, boolean) from public, anon;
grant execute on function transferer_partenaire(uuid, uuid, boolean, text, jsonb, boolean, boolean) to authenticated;

-- « Annuler » un changement d'entreprise : le retour passe par les mêmes contrôles (droits, services ajoutés depuis), puis ce que
-- l'aller avait changé est rendu là où personne n'y a touché.
create or replace function annuler_transfert(p_id uuid) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  c corbeille;
  f jsonb;
  pid uuid;
  res jsonb;
begin
  select * into c from corbeille where id = p_id and table_name = 'transfert' for update;
  if c.id is null then raise exception 'transfert:annulation_perdue'; end if;
  if not coalesce(a_permission(c.entite_id, 'partenaires.lire'), false) then raise exception 'transfert:introuvable' using errcode = '42501'; end if;
  f := c.liees -> 'fiche' -> 0;
  pid := (c.ligne ->> 'id')::uuid;
  if not exists (select 1 from partenaires where id = pid and entite_id = (f ->> 'vers')::uuid) then raise exception 'transfert:annulation_perdue'; end if;
  res := transferer_partenaire(pid, c.entite_id, false, f ->> 'groupe', '{}'::jsonb, true, false);
  delete from corbeille where id = (res ->> 'annulation')::uuid;
  update partenaires set ordre = (f ->> 'ordre')::int, taxi_defaut = (f ->> 'taxi_defaut')::boolean, groupe = f ->> 'groupe' where id = pid;
  update prestations a set details = case when g.avant is null then a.details - 'genre' else jsonb_set(coalesce(a.details, '{}'::jsonb), '{genre}', to_jsonb(g.avant)) end
    from jsonb_to_recordset(c.liees -> 'genres') g(id uuid, avant text, apres text) where a.id = g.id and a.partenaire_id = pid and a.details ->> 'genre' is not distinct from g.apres;
  update trajets a set numero = t.numero from jsonb_to_recordset(c.liees -> 'trajets') t(id uuid, numero int) where a.id = t.id and a.partenaire_id = pid and a.numero is distinct from t.numero;
  if jsonb_array_length(c.liees -> 'chauffeur') > 0 then
    update reglages set valeur = jsonb_set(valeur, '{taxi,chauffeur_id}', to_jsonb(pid::text)) where entite_id = c.entite_id and coalesce(valeur #>> '{taxi,chauffeur_id}', '') = '' and jsonb_typeof(valeur #> '{taxi}') = 'object';
  end if;
  update whatsapp_conversations set partenaire_id = pid where partenaire_id is null and id in (select t.val::uuid from jsonb_array_elements_text(c.liees -> 'conversations') t(val));
  update banque_contreparties set partenaire_id = pid where partenaire_id is null and id in (select t.val::uuid from jsonb_array_elements_text(c.liees -> 'contreparties') t(val));
  delete from corbeille where id = p_id;
  return jsonb_build_object('id', pid);
end
$$;
revoke all on function annuler_transfert(uuid) from public, anon;
grant execute on function annuler_transfert(uuid) to authenticated;

-- Des tarifs vers un autre partenaire, de la même entreprise ou d'une autre. Les options d'un service le suivent ; un lien devenu impossible
-- est retiré. Déplacer un tarif utilisé par un service est refusé : on le copie, et l'ancien est masqué.
create or replace function transferer_tarifs(p_ids uuid[], p_vers uuid, p_copier boolean default false, p_genres jsonb default '{}'::jsonb,
  p_masquer boolean default true, p_apercu boolean default false)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  cible partenaires;
  de uuid;
  ids uuid[];
  ajoutes integer;
  detachees integer;
  nets boolean;
  chiffre boolean;
  utilises jsonb;
  commun text[] := '{}';
  b_deplacer jsonb;
  b_copier jsonb;
  res jsonb;
  opts jsonb;
  cartes jsonb := '{}'::jsonb;
  x record;
  n integer;
  ordre_max integer;
begin
  select * into cible from partenaires where id = p_vers for update;
  if cible.id is null or not coalesce(a_permission(cible.entite_id, 'partenaires.lire'), false) then raise exception 'transfert:droit_cible' using errcode = '42501'; end if;
  select count(distinct entite_id), min(entite_id::text)::uuid into n, de from prestations where id = any (p_ids);
  if n <> 1 or (select count(*) from prestations where id = any (p_ids)) <> cardinality(p_ids) then raise exception 'transfert:introuvable'; end if;
  if not coalesce(a_permission(de, 'partenaires.lire'), false)
     or not exists (select 1 from entites a join entites b on a.organisation_id is not distinct from b.organisation_id where a.id = de and b.id = cible.entite_id) then
    raise exception 'transfert:introuvable' using errcode = '42501';
  end if;
  perform 1 from prestations where id = any (p_ids) order by id for update;
  -- Les options de ces services suivent quand elles ne complètent que des services choisis. Un tarif déjà chez la cible reste où il est.
  ids := array(select id from prestations where id = any (p_ids) and partenaire_id is distinct from p_vers);
  if cardinality(ids) = 0 then raise exception 'transfert:meme_partenaire'; end if;
  select count(*) into ajoutes from prestations o where o.id <> all (ids) and cardinality(o.option_de) > 0 and o.option_de <@ ids;
  ids := ids || array(select o.id from prestations o where o.id <> all (ids) and cardinality(o.option_de) > 0 and o.option_de <@ ids);
  -- Liens retirés : une option partie sans son service, ou une option qui reste et complète un service parti.
  select count(*) into detachees from prestations o where cardinality(o.option_de) > 0 and (
    (o.id = any (ids) and not o.option_de <@ ids) or (o.id <> all (ids) and o.option_de && ids));

  nets := exists (select 1 from prestations_nets a where a.prestation_id = any (ids) and (a.net is not null or a.net_enfant is not null));
  chiffre := exists (select 1 from prestations where id = any (ids) and (prix_vente is not null or coalesce(details, '{}'::jsonb) ? 'enfant'));
  if not coalesce(a_permission(cible.entite_id, 'partenaires.ecrire'), false) then commun := commun || 'droit_cible'::text; end if;
  if (p_copier or cible.entite_id <> de) and chiffre and not coalesce(a_permission(cible.entite_id, 'partenaires.prix'), false) then commun := commun || 'droit_prix'::text; end if;
  if nets and not coalesce(a_permission(de, 'partenaires.nets') and a_permission(cible.entite_id, 'partenaires.nets'), false) then commun := commun || 'droit_nets'::text; end if;
  b_deplacer := coalesce((select jsonb_agg(jsonb_build_object('code', c)) from unnest(commun) c), '[]'::jsonb);
  b_copier := b_deplacer;
  if not coalesce(a_permission(de, 'partenaires.ecrire') and (cible.entite_id = de or a_permission(de, 'partenaires.supprimer')), false) then
    b_deplacer := b_deplacer || '[{"code":"droit_deplacer"}]'::jsonb;
  end if;
  if p_masquer and not coalesce(a_permission(de, 'partenaires.ecrire'), false) then b_copier := b_copier || '[{"code":"droit_masquer"}]'::jsonb; end if;
  utilises := coalesce((select jsonb_agg(a.libelle order by a.libelle) from prestations a where a.id = any (ids) and (
      exists (select 1 from reservations r where r.prestation_id = a.id or r.details -> 'options' @> jsonb_build_array(jsonb_build_object('prestation_id', a.id)))
      or exists (select 1 from corbeille c where c.table_name = 'dossiers' and c.entite_id = de and exists (
        select 1 from jsonb_array_elements(case when jsonb_typeof(c.liees -> 'reservations') = 'array' then c.liees -> 'reservations' else '[]'::jsonb end) r
        where r ->> 'prestation_id' = a.id::text or r #> '{details,options}' @> jsonb_build_array(jsonb_build_object('prestation_id', a.id)))))), '[]'::jsonb);
  if jsonb_array_length(utilises) > 0 then b_deplacer := b_deplacer || jsonb_build_object('code', 'reservations', 'n', jsonb_array_length(utilises)); end if;
  n := devis_en_attente(de, ids);
  if n > 0 then b_deplacer := b_deplacer || jsonb_build_object('code', 'devis', 'n', n); end if;
  res := jsonb_build_object('tarifs', cardinality(ids), 'options', ajoutes, 'detachees', detachees, 'utilises', utilises, 'nets', nets,
    'deplacer', b_deplacer, 'copier', b_copier,
    'devise_de', coalesce((select g.valeur ->> 'devise' from reglages g where g.entite_id = de), ''),
    'devise_vers', coalesce((select g.valeur ->> 'devise' from reglages g where g.entite_id = cible.entite_id), ''));
  if p_apercu then return res; end if;
  if (p_copier and jsonb_array_length(b_copier) > 0) or (not p_copier and jsonb_array_length(b_deplacer) > 0) then
    raise exception 'transfert:%', (case when p_copier then b_copier else b_deplacer end) -> 0 ->> 'code' using errcode = '42501';
  end if;
  select coalesce(max(ordre), 0) into ordre_max from prestations where entite_id = cible.entite_id;

  if not p_copier then
    -- Les liens gardés : entre tarifs qui partent ensemble.
    opts := coalesce((select jsonb_object_agg(id, to_jsonb(option_de)) from prestations where id = any (ids) and cardinality(option_de) > 0 and option_de <@ ids), '{}'::jsonb);
    update prestations set option_de = '{}' where id = any (ids) and cardinality(option_de) > 0;
    update prestations set option_de = coalesce((select array_agg(y) from unnest(option_de) y where y <> all (ids)), '{}') where id <> all (ids) and option_de && ids;
    with a as (update prestations_nets set entite_id = cible.entite_id where prestation_id = any (ids)),
      b as (update prestations set entite_id = cible.entite_id, partenaire_id = p_vers, ordre = ordre_max + ordre where id = any (ids))
    select 1 into n;
    perform remettre_options(opts);
    update prestations set details = case when p_genres ->> (details ->> 'genre') is null then details - 'genre' else jsonb_set(details, '{genre}', p_genres -> (details ->> 'genre')) end
      where id = any (ids) and p_genres ? (details ->> 'genre');
    return res || jsonb_build_object('ids', to_jsonb(ids));
  end if;

  for x in select id from prestations where id = any (ids) loop
    cartes := cartes || jsonb_build_object(x.id::text, gen_random_uuid());
  end loop;
  for x in select a.* from prestations a where a.id = any (ids) order by a.ordre, a.id loop
    insert into prestations select * from jsonb_populate_record(null::prestations, to_jsonb(x) || jsonb_build_object(
      'id', cartes ->> x.id::text, 'entite_id', cible.entite_id, 'partenaire_id', p_vers, 'ordre', ordre_max + x.ordre, 'option_de', '[]'::jsonb, 'actif', true,
      'created_at', now(), 'updated_at', now(), 'cree_par', auth.uid(), 'modifie_par', null,
      'details', case when p_genres ? (x.details ->> 'genre') then (case when p_genres ->> (x.details ->> 'genre') is null then x.details - 'genre' else jsonb_set(x.details, '{genre}', p_genres -> (x.details ->> 'genre')) end) else x.details end));
  end loop;
  insert into prestations_nets select v.* from prestations_nets a
    cross join lateral jsonb_populate_record(null::prestations_nets, to_jsonb(a) || jsonb_build_object('id', gen_random_uuid(), 'entite_id', cible.entite_id, 'prestation_id', cartes ->> a.prestation_id::text)) v
    where cartes ? a.prestation_id::text;
  opts := '{}'::jsonb;
  for x in select id, option_de from prestations where id = any (ids) and cardinality(option_de) > 0 loop
    opts := opts || jsonb_build_object(cartes ->> x.id::text, (select coalesce(jsonb_agg(cartes -> y::text), '[]'::jsonb) from unnest(x.option_de) y where cartes ? y::text));
  end loop;
  perform remettre_options(opts);
  if p_masquer then update prestations set actif = false where id = any (ids); end if;
  return res || jsonb_build_object('ids', (select jsonb_agg(v) from jsonb_each_text(cartes) e(k, v)));
end
$$;
revoke all on function transferer_tarifs(uuid[], uuid, boolean, jsonb, boolean, boolean) from public, anon;
grant execute on function transferer_tarifs(uuid[], uuid, boolean, jsonb, boolean, boolean) to authenticated;

commit;
