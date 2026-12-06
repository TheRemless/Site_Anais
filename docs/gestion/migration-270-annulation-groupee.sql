-- Gestion : migration 270 (06.12.2026), l'annulation groupée de l'Assistant et le défaire.
-- À exécuter une seule fois, AVANT de déployer la fonction « agent » et de publier l'écran qui s'en servent (ajout seulement). Idempotente.
-- Ordre : 263 d'abord (colonne agent_cartes.resultat, trigger figer_agent_resultat). Retour : retour-270-annulation-groupee.sql. Contrôle : verif-annulation-groupee.mjs.
--
-- « Annule Koh Rok » sur un dossier à plusieurs services : UNE carte, un clic, UNE transaction. Au clic, le dossier est verrouillé, chaque service et
-- chaque document comparés à ce que la carte a montré, puis : services annulés, lignes de facture retirées si la personne l'a choisi, dates du dossier
-- recalculées, dossier annulé quand plus aucun service n'est actif. Tout passe ou rien. Les écrans ne changent pas : ils écrivent toujours ligne à ligne.
--   * double clic, deux onglets, deux personnes, réponse perdue : la seconde demande trouve la carte validée et n'écrit rien ;
--   * un service, un document ou le dossier a bougé depuis l'affichage : « annulation_change », rien n'est écrit, la carte reste à décider ;
--   * « Annuler » (dans l'heure, tant que le message au client n'est pas ouvert) remet services, facture et dossier comme avant, si personne n'y a touché depuis.
-- AUCUNE règle de calcul ici : le contenu des documents (lignes retirées) et les dates du dossier viennent de l'écran, qui les calcule avec les fonctions
-- de la fiche (contenuSansReservation, datesDepuisReservations) et les envoie avec ce qu'il a vu. La base compare et écrit.
-- SECURITY INVOKER : les politiques des tables décident, comme à l'écran. annuler_services est la fonction à PARTAGER avec la fenêtre d'annulation de
-- la fiche (lot Fiche) : même geste, même transaction, même refus.
begin;

do $$
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'agent_cartes' and column_name = 'resultat')
     or to_regprocedure('public.figer_agent_resultat()') is null then
    raise exception 'migration 270 : jouer d''abord la migration 263';
  end if;
end $$;

-- ---- 1. Les genres « annulation », « meteo » et « rappels » ---------------------------------------------------------------------------------------------------
do $$
declare
  c record;
  genres text[] := array['annulation', 'meteo', 'rappels'];
begin
  for c in
    select conname, pg_get_constraintdef(oid) as def from pg_constraint
    where conrelid = 'public.agent_cartes'::regclass and contype = 'c' and pg_get_constraintdef(oid) ~ '\mgenre\M'
  loop
    genres := genres || array(select m[1] from regexp_matches(c.def, '''([a-z_]+)''', 'g') as m);
    execute format('alter table public.agent_cartes drop constraint %I', c.conname);
  end loop;
  execute format('alter table public.agent_cartes add constraint agent_cartes_genre_check check (genre in (%s))',
    (select string_agg(quote_literal(g), ', ' order by g) from (select distinct unnest(genres) g) x));
end
$$;

-- ---- 2. Qui écrit « resultat » -------------------------------------------------------------------------------------------------------------------
-- La 263 réservait la colonne à agent_argent. Les fonctions de cette migration posent leur propre réglage local, et seulement elles.
create or replace function figer_agent_resultat() returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if coalesce(current_setting('gestion.agent_argent', true), '') <> '1' and coalesce(current_setting('gestion.agent_annulation', true), '') <> '1' then
    new.resultat := case when tg_op = 'INSERT' then null else old.resultat end;
  end if;
  return new;
end
$$;
revoke all on function figer_agent_resultat() from public, anon, authenticated;

-- ---- 3. Annuler plusieurs services d'un dossier, en une transaction -------------------------------------------------------------------------------
-- p_geste :
--   reservations : [{ id, vu: { updated_at } }]                    les services à annuler (aucun n'est déjà annulé) ;
--   documents    : [{ id, vu: { updated_at }, contenu }]            les documents dont le contenu change (lignes retirées), contenu complet d'après ;
--   dossier      : { annuler: bool, vu: { annule } }               marquer le dossier annulé (tous ses services actifs doivent être dans la liste) ;
--   dates        : { vu: { date_depart, date_retour }, date_depart, date_retour }   les dates du dossier suivent les services (mode excursions).
-- Rend { ok: true, defaire, apres } : defaire dit comment tout remettre, apres ce que la base a écrit (pour refuser un défaire si quelqu'un a écrit depuis).
create or replace function annuler_services(p_dossier uuid, p_geste jsonb) returns jsonb
language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  d dossiers;
  r reservations;
  doc documents;
  x jsonb;
  k text;
  v_ids uuid[] := '{}';
  v_ids_docs uuid[] := '{}';
  v_res jsonb := '[]'::jsonb;
  v_docs jsonb := '[]'::jsonb;
  v_dos jsonb := '{}'::jsonb;
  v_apres_res jsonb := '[]'::jsonb;
  v_apres_docs jsonb := '[]'::jsonb;
  v_ver timestamptz;
  v_dep date;
  v_ret date;
  v_change constant text := 'annulation_change';
begin
  if jsonb_typeof(p_geste) is distinct from 'object' or p_geste = '{}'::jsonb or octet_length(p_geste::text) > 400000 then raise exception 'Réponse invalide' using errcode = '22023'; end if;
  for k in select jsonb_object_keys(p_geste) loop
    if k not in ('reservations', 'documents', 'dossier', 'dates') then raise exception 'Réponse invalide' using errcode = '22023'; end if;
  end loop;
  if jsonb_typeof(coalesce(p_geste -> 'reservations', '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_geste -> 'reservations', '[]'::jsonb)) = 0
     or jsonb_array_length(p_geste -> 'reservations') > 40 or jsonb_typeof(coalesce(p_geste -> 'documents', '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_geste -> 'documents', '[]'::jsonb)) > 8 then
    raise exception 'Réponse invalide' using errcode = '22023';
  end if;

  select * into d from dossiers where id = p_dossier for update;
  if not found then raise exception '%', v_change using errcode = 'P0001'; end if;
  if not coalesce(a_permission(d.entite_id, 'dossiers.ecrire'), false) then raise exception 'Droit « dossiers.ecrire » manquant' using errcode = '42501'; end if;
  if d.annule then raise exception '%', v_change using errcode = 'P0001'; end if;

  -- Les services, dans l'ordre des identifiants : deux annulations simultanées s'attendent au lieu de s'interbloquer.
  for x in select y from jsonb_array_elements(p_geste -> 'reservations') y order by y ->> 'id' loop
    if x ->> 'id' = any (select unnest(v_ids)::text) then raise exception 'Réponse invalide' using errcode = '22023'; end if;
    select * into r from reservations where id = (x ->> 'id')::uuid and dossier_id = d.id for update;
    if not found or r.statut = 'annule' or r.updated_at is distinct from (x -> 'vu' ->> 'updated_at')::timestamptz then raise exception '%', v_change using errcode = 'P0001'; end if;
    v_ids := v_ids || r.id;
    update reservations set statut = 'annule' where id = r.id;
    v_res := v_res || jsonb_build_array(jsonb_build_object('id', r.id, 'statut', r.statut));
  end loop;

  -- Les documents : le contenu change seulement si la personne a choisi de retirer les lignes de la facture.
  for x in select y from jsonb_array_elements(coalesce(p_geste -> 'documents', '[]'::jsonb)) y order by y ->> 'id' loop
    if jsonb_typeof(x -> 'contenu') is distinct from 'object' then raise exception 'Réponse invalide' using errcode = '22023'; end if;
    select * into doc from documents where id = (x ->> 'id')::uuid and dossier_id = d.id for update;
    if not found then
      -- Sans le droit, la ligne reste invisible : le dire plutôt que de faire passer cela pour un changement.
      if not coalesce(a_permission(d.entite_id, 'documents.ecrire'), false) then raise exception 'Droit « documents.ecrire » manquant' using errcode = '42501'; end if;
      raise exception '%', v_change using errcode = 'P0001';
    end if;
    if not coalesce(a_permission(doc.entite_id, 'documents.ecrire'), false) then raise exception 'Droit « documents.ecrire » manquant' using errcode = '42501'; end if;
    if doc.updated_at is distinct from (x -> 'vu' ->> 'updated_at')::timestamptz then raise exception '%', v_change using errcode = 'P0001'; end if;
    update documents set contenu = x -> 'contenu' where id = doc.id;
    v_docs := v_docs || jsonb_build_array(jsonb_build_object('id', doc.id, 'contenu', doc.contenu));
    v_ids_docs := v_ids_docs || doc.id;
  end loop;

  -- Le dossier : annulé seulement si plus aucun service n'est actif.
  if p_geste ? 'dates' then
    x := p_geste -> 'dates';
    if d.date_depart is distinct from nullif(x -> 'vu' ->> 'date_depart', '')::date or d.date_retour is distinct from nullif(x -> 'vu' ->> 'date_retour', '')::date then raise exception '%', v_change using errcode = 'P0001'; end if;
    -- Les dates que l'écran a calculées doivent être celles que les services restants donnent maintenant (première date, dernière date si elle diffère) : un service
    -- déplacé par une collègue depuis l'affichage ferait écrire des dates fausses.
    select min(date_service), case when count(distinct date_service) > 1 then max(date_service) end into v_dep, v_ret from reservations where dossier_id = d.id and statut <> 'annule' and date_service is not null;
    if v_dep is distinct from nullif(x ->> 'date_depart', '')::date or v_ret is distinct from nullif(x ->> 'date_retour', '')::date then raise exception '%', v_change using errcode = 'P0001'; end if;
    v_dos := v_dos || jsonb_build_object('date_depart', d.date_depart, 'date_retour', d.date_retour);
    update dossiers set date_depart = v_dep, date_retour = v_ret where id = d.id;
  end if;
  if coalesce((p_geste -> 'dossier' ->> 'annuler')::boolean, false) then
    if coalesce((p_geste -> 'dossier' -> 'vu' ->> 'annule')::boolean, true) is distinct from false then raise exception '%', v_change using errcode = 'P0001'; end if;
    if exists (select 1 from reservations where dossier_id = d.id and statut <> 'annule') then raise exception '%', v_change using errcode = 'P0001'; end if;
    update dossiers set annule = true where id = d.id;
    v_dos := v_dos || jsonb_build_object('annule', false);
  end if;
  -- Les versions telles qu'elles sont en fin de transaction (un déclencheur a pu réécrire une ligne après notre écriture).
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'updated_at', updated_at) order by id), '[]'::jsonb) into v_apres_res from reservations where id = any (v_ids);
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'updated_at', updated_at) order by id), '[]'::jsonb) into v_apres_docs from documents where id = any (v_ids_docs);
  select updated_at into v_ver from dossiers where id = d.id;

  return jsonb_build_object('ok', true, 'dossier_id', d.id,
    'defaire', jsonb_build_object('dossier_id', d.id, 'reservations', v_res, 'documents', v_docs, 'dossier', v_dos),
    'apres', jsonb_build_object('reservations', v_apres_res, 'documents', v_apres_docs, 'dossier_updated_at', v_ver));
end
$$;
revoke all on function annuler_services(uuid, jsonb) from public, anon;
grant execute on function annuler_services(uuid, jsonb) to authenticated;

-- ---- 4. Tout remettre comme avant ---------------------------------------------------------------------------------------------------------------
-- p_defaire et p_apres : ce que annuler_services a rendu. Refusé (« annulation_change ») si un service, un document ou le dossier a été touché depuis.
create or replace function annuler_services_defaire(p_defaire jsonb, p_apres jsonb) returns jsonb
language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  d dossiers;
  r reservations;
  doc documents;
  x jsonb;
  a jsonb;
  v_change constant text := 'annulation_change';
begin
  if jsonb_typeof(p_defaire) is distinct from 'object' or jsonb_typeof(p_apres) is distinct from 'object' then raise exception 'Réponse invalide' using errcode = '22023'; end if;
  select * into d from dossiers where id = (p_defaire ->> 'dossier_id')::uuid for update;
  if not found then raise exception '%', v_change using errcode = 'P0001'; end if;
  if not coalesce(a_permission(d.entite_id, 'dossiers.ecrire'), false) then raise exception 'Droit « dossiers.ecrire » manquant' using errcode = '42501'; end if;
  -- Le dossier n'a pas changé depuis l'annulation (sa version vaut celle que la base a rendue ; un recalcul du résumé ne la change pas).
  if d.updated_at is distinct from (p_apres ->> 'dossier_updated_at')::timestamptz then raise exception '%', v_change using errcode = 'P0001'; end if;

  -- 1. Tout est verrouillé et comparé avant la moindre écriture : un service ou un document retouché depuis ne laisse rien à moitié défait.
  for x in select y from jsonb_array_elements(coalesce(p_defaire -> 'reservations', '[]'::jsonb)) y order by y ->> 'id' loop
    select * into r from reservations where id = (x ->> 'id')::uuid and dossier_id = d.id for update;
    select y into a from jsonb_array_elements(coalesce(p_apres -> 'reservations', '[]'::jsonb)) y where y ->> 'id' = x ->> 'id';
    if not found or r.id is null or r.statut <> 'annule' or r.updated_at is distinct from (a ->> 'updated_at')::timestamptz then raise exception '%', v_change using errcode = 'P0001'; end if;
  end loop;
  for x in select y from jsonb_array_elements(coalesce(p_defaire -> 'documents', '[]'::jsonb)) y order by y ->> 'id' loop
    select * into doc from documents where id = (x ->> 'id')::uuid and dossier_id = d.id for update;
    select y into a from jsonb_array_elements(coalesce(p_apres -> 'documents', '[]'::jsonb)) y where y ->> 'id' = x ->> 'id';
    if not found or doc.id is null then raise exception '%', v_change using errcode = 'P0001'; end if;
    if not coalesce(a_permission(doc.entite_id, 'documents.ecrire'), false) then raise exception 'Droit « documents.ecrire » manquant' using errcode = '42501'; end if;
    -- Une facture envoyée ou corrigée depuis ne revient pas en arrière sous les pieds de la personne.
    if doc.updated_at is distinct from (a ->> 'updated_at')::timestamptz then raise exception '%', v_change using errcode = 'P0001'; end if;
  end loop;

  -- 2. Puis les écritures, dans l'ordre inverse de l'annulation : la facture d'abord (les nets prévus d'un service se recalculent d'après elle quand il redevient actif),
  -- le dossier, les services en dernier.
  for x in select y from jsonb_array_elements(coalesce(p_defaire -> 'documents', '[]'::jsonb)) y order by y ->> 'id' loop
    update documents set contenu = x -> 'contenu' where id = (x ->> 'id')::uuid;
  end loop;
  if p_defaire -> 'dossier' ? 'date_depart' then
    update dossiers set date_depart = nullif(p_defaire -> 'dossier' ->> 'date_depart', '')::date, date_retour = nullif(p_defaire -> 'dossier' ->> 'date_retour', '')::date where id = d.id;
  end if;
  if p_defaire -> 'dossier' ? 'annule' then
    update dossiers set annule = coalesce((p_defaire -> 'dossier' ->> 'annule')::boolean, false) where id = d.id;
  end if;
  for x in select y from jsonb_array_elements(coalesce(p_defaire -> 'reservations', '[]'::jsonb)) y order by y ->> 'id' loop
    update reservations set statut = x ->> 'statut' where id = (x ->> 'id')::uuid;
  end loop;
  return jsonb_build_object('ok', true, 'dossier_id', d.id);
end
$$;
revoke all on function annuler_services_defaire(jsonb, jsonb) from public, anon;
grant execute on function annuler_services_defaire(jsonb, jsonb) to authenticated;

-- Les services d'une carte tels que la base les a après l'écriture (statut et version) : l'écran les remet en mémoire sans relire tout le dossier.
create or replace function agent_annulation_lignes(p_carte uuid) returns jsonb
language sql security invoker set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'statut', r.statut, 'updated_at', r.updated_at) order by r.id), '[]'::jsonb)
  from reservations r join agent_cartes c on c.id = p_carte
  where r.dossier_id = (c.donnees ->> 'dossier_id')::uuid and c.donnees -> 'reservation_ids' @> to_jsonb(r.id::text)
$$;
revoke all on function agent_annulation_lignes(uuid) from public, anon;
grant execute on function agent_annulation_lignes(uuid) to authenticated;

-- ---- 5. La carte : écrire, ou défaire ------------------------------------------------------------------------------------------------------------
-- p_geste : le geste de annuler_services ; null, et sur une carte validée, défaire ce qu'elle a écrit.
-- Écrire : seulement une carte proposée et prise par moi ; les services, documents et le dossier du geste sont ceux de la carte (donnees.dossier_id,
-- donnees.reservation_ids), jamais autre chose. Rend { ok: true, deja?, defait?, resultat } ou { ok: false, raison, statut?, par? } comme controler_agent_carte.
-- Défaire : dans l'heure qui suit, et tant que la personne n'a pas ouvert le message au client (agent_annulation_message).
create or replace function agent_annulation(p_carte uuid, p_geste jsonb default null) returns jsonb
language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  c agent_cartes;
  r jsonb;
  v_res jsonb;
  v_delai constant interval := interval '60 minutes';
begin
  select * into c from agent_cartes where id = p_carte and genre = 'annulation' for update;
  if not found then return jsonb_build_object('ok', false, 'raison', 'introuvable'); end if;
  if p_geste is null then
    if c.statut <> 'validee' or c.resultat is null then return jsonb_build_object('ok', false, 'raison', 'decidee', 'statut', c.statut, 'par', c.decide_par); end if;
    if c.resultat ? 'defait_le' then return jsonb_build_object('ok', true, 'deja', true, 'defait', true, 'resultat', c.resultat, 'reservations', agent_annulation_lignes(c.id)); end if;
    if jsonb_typeof(c.resultat -> 'defaire') is distinct from 'object' then return jsonb_build_object('ok', false, 'raison', 'ecran'); end if;
    if c.resultat ? 'message_ouvert_le' then return jsonb_build_object('ok', false, 'raison', 'message', 'resultat', c.resultat); end if;
    if (c.resultat ->> 'fait_le')::timestamptz < now() - v_delai then
      -- Plus de retour possible : le contenu de la facture gardé pour défaire (des noms de voyageurs) n'a plus de raison d'être là.
      perform set_config('gestion.agent_annulation', '1', true);
      update agent_cartes set resultat = resultat - 'defaire' - 'apres' where id = c.id returning resultat into v_res;
      perform set_config('gestion.agent_annulation', '', true);
      return jsonb_build_object('ok', false, 'raison', 'delai', 'resultat', v_res);
    end if;
    -- Un paiement noté depuis (le remboursement que la carte invite à noter, par exemple) : la facture pleine redonnerait un dossier faux.
    if exists (select 1 from paiements where dossier_id = (c.resultat -> 'defaire' ->> 'dossier_id')::uuid and created_at > (c.resultat ->> 'fait_le')::timestamptz) then return jsonb_build_object('ok', false, 'raison', 'paiement', 'resultat', c.resultat); end if;
    perform annuler_services_defaire(c.resultat -> 'defaire', c.resultat -> 'apres');
    perform set_config('gestion.agent_annulation', '1', true);
    update agent_cartes set resultat = resultat || jsonb_build_object('defait_le', now(), 'defait_par', auth.uid()) where id = c.id returning resultat into v_res;
    perform set_config('gestion.agent_annulation', '', true);
    return jsonb_build_object('ok', true, 'defait', true, 'resultat', v_res, 'reservations', agent_annulation_lignes(c.id));
  end if;
  if c.statut = 'validee' and c.resultat is not null then return jsonb_build_object('ok', true, 'deja', true, 'resultat', c.resultat, 'reservations', agent_annulation_lignes(c.id)); end if;
  if c.statut <> 'proposee' then return jsonb_build_object('ok', false, 'raison', 'decidee', 'statut', c.statut, 'par', c.decide_par); end if;
  if c.prise_le is null or c.prise_par is distinct from auth.uid() then
    return jsonb_build_object('ok', false, 'raison', case when c.prise_le is null then 'libre' else 'reprise' end, 'par', c.prise_par);
  end if;
  -- Ce que la carte propose : ce dossier, ces services. Le geste ne vise rien d'autre.
  if (c.donnees ->> 'dossier_id') is null or jsonb_typeof(c.donnees -> 'reservation_ids') is distinct from 'array' then raise exception 'Réponse invalide' using errcode = '22023'; end if;
  -- (la personne peut décocher un service sur la carte : le geste en vise une partie, jamais un autre)
  if exists (select 1 from jsonb_array_elements(coalesce(p_geste -> 'reservations', '[]'::jsonb)) y where not (c.donnees -> 'reservation_ids') @> to_jsonb(y ->> 'id')) then
    raise exception 'Réponse invalide' using errcode = '22023';
  end if;
  v_res := annuler_services((c.donnees ->> 'dossier_id')::uuid, p_geste);
  perform set_config('gestion.agent_annulation', '1', true);
  update agent_cartes set statut = 'validee',
    resultat = jsonb_build_object('fait_le', now(), 'fait_par', auth.uid(), 'services', (select coalesce(jsonb_agg(y ->> 'id'), '[]'::jsonb) from jsonb_array_elements(v_res -> 'defaire' -> 'reservations') y), 'defaire', case when octet_length((v_res -> 'defaire')::text) <= 300000 then v_res -> 'defaire' else null end, 'apres', v_res -> 'apres')
   where id = c.id returning resultat into v_res;
  perform set_config('gestion.agent_annulation', '', true);
  return jsonb_build_object('ok', true, 'resultat', v_res, 'reservations', agent_annulation_lignes(c.id));
end
$$;
revoke all on function agent_annulation(uuid, jsonb) from public, anon;
grant execute on function agent_annulation(uuid, jsonb) to authenticated;

-- Le message au client est ouvert (WhatsApp ouvert, texte copié) : l'annulation ne se défait plus d'un clic, le client peut l'avoir reçu.
create or replace function agent_annulation_message(p_carte uuid) returns jsonb
language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  c agent_cartes;
  v_res jsonb;
begin
  select * into c from agent_cartes where id = p_carte and genre = 'annulation' for update;
  if not found or c.statut <> 'validee' or c.resultat is null then return jsonb_build_object('ok', false, 'raison', 'introuvable'); end if;
  if c.resultat ? 'message_ouvert_le' then return jsonb_build_object('ok', true, 'deja', true, 'resultat', c.resultat); end if;
  perform set_config('gestion.agent_annulation', '1', true);
  update agent_cartes set resultat = resultat || jsonb_build_object('message_ouvert_le', now()) where id = c.id returning resultat into v_res;
  perform set_config('gestion.agent_annulation', '', true);
  return jsonb_build_object('ok', true, 'resultat', v_res);
end
$$;
revoke all on function agent_annulation_message(uuid) from public, anon;
grant execute on function agent_annulation_message(uuid) to authenticated;

commit;
