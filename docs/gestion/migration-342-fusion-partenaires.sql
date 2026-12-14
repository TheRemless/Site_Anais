-- Gestion : migration 342 (14.12.2026), fusion de deux fiches partenaire en double, sur le modèle de la fusion des clients (35).
-- À exécuter une seule fois, après la migration 340. Idempotente. Ne modifie aucune donnée. Retour : retour-342-fusion-partenaires.sql.
-- Contrôle : verif-340-corrections.mjs. Mêmes règles de reprise que fusionFiches (src/gestion/js/catalogue-corrections-calc.mjs).
--
--   * Les services, tarifs, trajets, tâches, conversations, dossiers apportés (ceux de la corbeille compris), lignes de devis et de
--     factures, contreparties bancaires et comptes chauffeur de l'autre fiche passent sur la fiche gardée. Les montants, nets et commissions des services ne changent pas.
--   * Rien ne se perd : les champs vides de la fiche gardée prennent ceux de l'autre, les listes s'ajoutent, ce qui diffère est recopié
--     dans les notes (et dans les indications bancaires pour la banque).
--   * L'autre fiche va dans la corbeille avec la liste de ce qui a bougé : la récupérer annule la fusion (migration 340).
--   * Droits : « partenaires.ecrire » et « partenaires.supprimer » ; « partenaires.nets » dès qu'une des deux fiches a des coordonnées
--     bancaires ou des commissions ; les deux fiches de la même entreprise.
begin;

do $$
begin
  if to_regprocedure('public.changer_partenaire_services(uuid[],uuid)') is null then raise exception 'migration 342 : jouer d''abord la migration 340'; end if;
end $$;

create or replace function fusion_vide(v jsonb) returns boolean language sql immutable as $$
  select v is null or v = 'null'::jsonb or v = '""'::jsonb or v = '[]'::jsonb or v = '{}'::jsonb
$$;

-- Deux listes à la suite, sans répéter ce que la première a déjà (`p_cle` : le champ qui identifie un élément, vide pour l'élément entier).
create or replace function fusion_listes(a jsonb, b jsonb, p_cle text default '') returns jsonb language sql immutable as $$
  with t as (
    select e as v, o, 1 as cote from jsonb_array_elements(case when jsonb_typeof(a) = 'array' then a else '[]'::jsonb end) with ordinality x(e, o)
    union all
    select e, o, 2 from jsonb_array_elements(case when jsonb_typeof(b) = 'array' then b else '[]'::jsonb end) with ordinality y(e, o)),
  k as (
    select v, o, cote, case p_cle
      when 'numero' then regexp_replace(coalesce(v ->> 'numero', ''), '\D', '', 'g')
      when '' then lower(btrim(v #>> '{}'))
      else lower(btrim(coalesce(v ->> p_cle, ''))) end as cle
    from t)
  select coalesce(jsonb_agg(v order by cote, o), '[]'::jsonb) from (select distinct on (cle) v, o, cote from k order by cle, cote, o) u
$$;

-- Les informations de `b` ajoutées à celles de `a`. Rend { nom_thai, role, contact, regles, contrat, notes }.
create or replace function fusion_fiches(a jsonb, b jsonb) returns jsonb language plpgsql immutable set search_path = public, pg_temp as $$
declare
  r jsonb := '{}'::jsonb;
  bloc text;
  x jsonb;
  y jsonb;
  k text;
  v jsonb;
  perdus text := '';
  notes text;
  nb text := btrim(coalesce(b ->> 'notes', ''));
begin
  r := jsonb_build_object(
    'nom_thai', case when btrim(coalesce(a ->> 'nom_thai', '')) = '' then coalesce(b ->> 'nom_thai', '') else a ->> 'nom_thai' end,
    'role', case when btrim(coalesce(a ->> 'role', '')) = '' then coalesce(b ->> 'role', '') else a ->> 'role' end);
  foreach bloc in array array['contact', 'regles', 'contrat'] loop
    x := coalesce(a -> bloc, '{}'::jsonb);
    y := coalesce(b -> bloc, '{}'::jsonb);
    for k, v in select * from jsonb_each(y) loop
      if fusion_vide(v) then continue; end if;
      if fusion_vide(x -> k) then x := jsonb_set(x, array[k], v);
      elsif jsonb_typeof(x -> k) = 'array' then
        x := jsonb_set(x, array[k], fusion_listes(x -> k, v, case k when 'telephones' then 'numero' when 'points_embarquement' then 'lieu' when 'pickups' then 'titre' else '' end));
      elsif jsonb_typeof(v) = 'string' and lower(btrim(x ->> k)) <> lower(btrim(v #>> '{}')) then
        perdus := perdus || E'\n' || k || ' : ' || btrim(v #>> '{}');
      end if;
    end loop;
    r := r || jsonb_build_object(bloc, x);
  end loop;
  notes := btrim(coalesce(a ->> 'notes', ''));
  if nb <> '' and nb <> notes then notes := case when notes = '' then nb else notes || E'\n' || nb end; end if;
  if perdus <> '' then notes := btrim(notes || E'\n' || '(' || coalesce(b ->> 'nom', '') || ')' || perdus, E'\n'); end if;
  return r || jsonb_build_object('notes', notes);
end
$$;

create or replace function fusionner_partenaires(p_garder uuid, p_absorbe uuid, p_apercu boolean default false) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  g partenaires;
  a partenaires;
  pg_ partenaires_prives;
  pa partenaires_prives;
  f jsonb;
  res jsonb;
  bloquants jsonb := '[]'::jsonb;
  relier jsonb;
  opts jsonb;
  b_banque jsonb;
  k text;
  v jsonb;
  autre text := '';
  avant jsonb;
  prive_avant jsonb;
  trace uuid;
  dans_corbeille jsonb;
  documents_lus jsonb := '[]'::jsonb;
  d record;
  citees jsonb;
  chauffeur boolean;
begin
  select * into g from partenaires where id = p_garder for update;
  select * into a from partenaires where id = p_absorbe for update;
  if g.id is null or a.id is null or g.id = a.id or g.entite_id <> a.entite_id or not coalesce(a_permission(g.entite_id, 'partenaires.lire'), false) then
    raise exception 'fusion:introuvable' using errcode = '42501';
  end if;
  if not coalesce(a_permission(g.entite_id, 'partenaires.ecrire') and a_permission(g.entite_id, 'partenaires.supprimer'), false) then
    bloquants := bloquants || '[{"code":"droit_fusion"}]'::jsonb;
  end if;
  if (coalesce(g.categorie, '') = 'apporteur') <> (coalesce(a.categorie, '') = 'apporteur') then bloquants := bloquants || '[{"code":"apporteur_melange"}]'::jsonb; end if;
  if exists (select 1 from partenaires_prives where partenaire_id in (g.id, a.id)) and not coalesce(a_permission(g.entite_id, 'partenaires.nets'), false) then
    bloquants := bloquants || '[{"code":"droit_nets"}]'::jsonb;
  end if;
  relier := jsonb_build_object(
    'acces', coalesce((select jsonb_agg(user_id) from partenaires_acces where partenaire_id = a.id), '[]'::jsonb),
    'reservations', coalesce((select jsonb_agg(id) from reservations where partenaire_id = a.id), '[]'::jsonb),
    'prestations', coalesce((select jsonb_agg(id) from prestations where partenaire_id = a.id), '[]'::jsonb),
    'trajets', coalesce((select jsonb_agg(id) from trajets where partenaire_id = a.id), '[]'::jsonb),
    'taches', coalesce((select jsonb_agg(id) from taches where partenaire_id = a.id), '[]'::jsonb),
    'conversations', coalesce((select jsonb_agg(id) from whatsapp_conversations where partenaire_id = a.id), '[]'::jsonb),
    'apporteurs', coalesce((select jsonb_agg(id) from dossiers where apporteur_id = a.id), '[]'::jsonb),
    'contreparties', coalesce((select jsonb_agg(id) from banque_contreparties where partenaire_id = a.id), '[]'::jsonb));
  res := jsonb_build_object('services', jsonb_array_length(relier -> 'reservations'), 'tarifs', jsonb_array_length(relier -> 'prestations'),
    'trajets', jsonb_array_length(relier -> 'trajets'), 'taches', jsonb_array_length(relier -> 'taches'), 'conversations', jsonb_array_length(relier -> 'conversations'),
    'dossiers', jsonb_array_length(relier -> 'apporteurs'),
    'releves', (select count(*) from fiduciaire_releves where entite_id = a.entite_id and partenaire_cle = a.id::text),
    'bloquants', bloquants);
  if p_apercu then return res; end if;
  if jsonb_array_length(bloquants) > 0 then raise exception 'fusion:%', bloquants -> 0 ->> 'code' using errcode = '42501'; end if;

  avant := jsonb_build_object('nom_thai', g.nom_thai, 'role', g.role, 'contact', g.contact, 'regles', g.regles, 'contrat', g.contrat, 'notes', g.notes,
    'payer_avant_veille', g.payer_avant_veille, 'payer_avant_veille_sauf', g.payer_avant_veille_sauf, 'checkin_passeport', g.checkin_passeport,
    'tarif_zone', g.tarif_zone, 'taxi_defaut', g.taxi_defaut);
  select * into pg_ from partenaires_prives where partenaire_id = g.id for update;
  select * into pa from partenaires_prives where partenaire_id = a.id for update;
  prive_avant := case when pg_.id is null then 'null'::jsonb else to_jsonb(pg_) end;

  -- Les services changent de fiche sans que leurs montants bougent (migration 340).
  perform changer_partenaire_services(array(select t.val::uuid from jsonb_array_elements_text(relier -> 'reservations') t(val)), g.id);
  opts := coalesce((select jsonb_object_agg(id, to_jsonb(option_de)) from prestations where partenaire_id = a.id and cardinality(option_de) > 0), '{}'::jsonb);
  update prestations set option_de = '{}' where partenaire_id = a.id and cardinality(option_de) > 0;
  update prestations set partenaire_id = g.id where partenaire_id = a.id;
  perform remettre_options(opts);
  update trajets set partenaire_id = g.id where partenaire_id = a.id;
  update taches set partenaire_id = g.id where partenaire_id = a.id;
  update whatsapp_conversations set partenaire_id = g.id where partenaire_id = a.id;
  update dossiers set apporteur_id = g.id where apporteur_id = a.id;
  update banque_contreparties set partenaire_id = g.id where partenaire_id = a.id;
  update partenaires_acces set partenaire_id = g.id where partenaire_id = a.id;
  -- Les dossiers restés dans la corbeille pointent aussi vers la fiche gardée : ils restent restaurables avec leur prestataire.
  dans_corbeille := changer_partenaire_corbeille(g.entite_id, a.id, g.id);
  relier := relier || jsonb_build_object('reservations', (relier -> 'reservations') || (dans_corbeille -> 'reservations'),
    'taches', (relier -> 'taches') || (dans_corbeille -> 'taches'), 'apporteurs', (relier -> 'apporteurs') || (dans_corbeille -> 'apporteurs'));
  -- Les lignes de devis et de factures qui citent la fiche retirée : un service créé ensuite doit désigner la fiche gardée.
  -- Sauf, sur un document envoyé, celles qui ont déjà leur service : les récrire le ferait ressortir « à renvoyer » sans rien de visible.
  for d in select id, dossier_id, envoye_le, contenu from documents where entite_id = g.entite_id and contenu -> 'lignes' @> jsonb_build_array(jsonb_build_object('partenaire_id', a.id)) for update loop
    select jsonb_agg(l -> 'id') into citees from jsonb_array_elements(d.contenu -> 'lignes') l where l ->> 'partenaire_id' = a.id::text
      and (d.envoye_le is null or not exists (select 1 from reservations r where r.dossier_id = d.dossier_id
        and (r.ligne_id::text = l ->> 'id' or coalesce(r.details -> 'lignes_ids', '[]'::jsonb) ? (l ->> 'id'))));
    if citees is null then continue; end if;
    documents_lus := documents_lus || jsonb_build_object('id', d.id, 'lignes', citees);
    update documents set contenu = jsonb_set(d.contenu, '{lignes}', (select jsonb_agg(case when x.l ->> 'partenaire_id' = a.id::text and citees ? (x.l ->> 'id') then jsonb_set(x.l, '{partenaire_id}', to_jsonb(g.id::text)) else x.l end order by x.o)
      from jsonb_array_elements(d.contenu -> 'lignes') with ordinality x(l, o))) where id = d.id;
  end loop;
  update reglages set valeur = jsonb_set(valeur, '{taxi,chauffeur_id}', to_jsonb(g.id::text)) where entite_id = g.entite_id and valeur #>> '{taxi,chauffeur_id}' = a.id::text;
  chauffeur := found;

  -- Les informations de la fiche.
  f := fusion_fiches(to_jsonb(g), to_jsonb(a));
  update partenaires set nom_thai = f ->> 'nom_thai', role = f ->> 'role', contact = f -> 'contact', regles = f -> 'regles', contrat = f -> 'contrat', notes = f ->> 'notes',
    payer_avant_veille = g.payer_avant_veille or a.payer_avant_veille,
    payer_avant_veille_sauf = case when btrim(g.payer_avant_veille_sauf) = '' then a.payer_avant_veille_sauf else g.payer_avant_veille_sauf end,
    checkin_passeport = case when btrim(g.checkin_passeport) = '' then a.checkin_passeport else g.checkin_passeport end,
    tarif_zone = g.tarif_zone or a.tarif_zone, taxi_defaut = g.taxi_defaut or a.taxi_defaut
    where id = g.id;

  if pa.id is not null then
    if pg_.id is null then
      insert into partenaires_prives select * from jsonb_populate_record(null::partenaires_prives, to_jsonb(pa) || jsonb_build_object('id', gen_random_uuid(), 'partenaire_id', g.id));
    else
      b_banque := coalesce(pg_.banque, '{}'::jsonb);
      for k, v in select * from jsonb_each(coalesce(pa.banque, '{}'::jsonb)) loop
        if fusion_vide(v) then continue; end if;
        if fusion_vide(b_banque -> k) then b_banque := jsonb_set(b_banque, array[k], v);
        elsif lower(btrim(b_banque ->> k)) <> lower(btrim(v #>> '{}')) then autre := autre || case when autre = '' then '' else ', ' end || btrim(v #>> '{}');
        end if;
      end loop;
      -- Une autre banque ou un autre compte ne s'écrase jamais : ils sont notés à part.
      if autre <> '' then b_banque := jsonb_set(b_banque, '{autre}', to_jsonb(btrim(coalesce(b_banque ->> 'autre', '') || E'\n' || '(' || a.nom || ') ' || autre, E'\n'))); end if;
      update partenaires_prives set banque = b_banque,
        paiement = case when btrim(paiement) = '' then pa.paiement when btrim(pa.paiement) = '' or btrim(pa.paiement) = btrim(paiement) then paiement else paiement || E'\n' || pa.paiement end,
        commissions = fusion_listes(commissions, pa.commissions),
        commission_regle = coalesce(commission_regle, pa.commission_regle)
        where partenaire_id = g.id;
    end if;
  end if;

  delete from partenaires where id = a.id;
  -- La ligne de corbeille que la suppression vient d'écrire reçoit ce qui a bougé : la récupérer annule la fusion.
  select id into trace from corbeille where table_name = 'partenaires' and entite_id = g.entite_id and ligne ->> 'id' = a.id::text order by supprime_le desc, id limit 1;
  update corbeille set liees = liees || jsonb_build_object('relier', relier, 'fusion_dans', g.id, 'fusion_nom', g.nom, 'garde_avant', avant,
    'documents', documents_lus, 'chauffeur', chauffeur,
    'garde_apres', (select jsonb_build_object('nom_thai', p.nom_thai, 'role', p.role, 'contact', p.contact, 'regles', p.regles, 'contrat', p.contrat, 'notes', p.notes,
      'payer_avant_veille', p.payer_avant_veille, 'payer_avant_veille_sauf', p.payer_avant_veille_sauf, 'checkin_passeport', p.checkin_passeport,
      'tarif_zone', p.tarif_zone, 'taxi_defaut', p.taxi_defaut) from partenaires p where p.id = g.id),
    'prive_avant', prive_avant, 'prive_apres', coalesce((select to_jsonb(x) from partenaires_prives x where x.partenaire_id = g.id), 'null'::jsonb))
    where id = trace;
  return res || jsonb_build_object('id', g.id, 'corbeille', trace);
end
$$;
revoke all on function fusion_vide(jsonb) from public, anon, authenticated;
revoke all on function fusion_listes(jsonb, jsonb, text) from public, anon, authenticated;
revoke all on function fusion_fiches(jsonb, jsonb) from public, anon, authenticated;
revoke all on function fusionner_partenaires(uuid, uuid, boolean) from public, anon;
grant execute on function fusionner_partenaires(uuid, uuid, boolean) to authenticated;

commit;
