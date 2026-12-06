-- Gestion : migration 270 (06.12.2026), la carte d'annulation de l'Assistant et son « Défaire ».
-- À exécuter une seule fois, AVANT de déployer la fonction « agent » et de publier l'écran qui s'en servent (ajout seulement). Idempotente.
-- Ordre : 263 (colonne agent_cartes.resultat), puis 267 (fiche dossier : services_annuler, annulation_defaire, annulation_prevenue). Retour : retour-270-annulation-groupee.sql.
-- Contrôle : verif-annulation-groupee.mjs.
--
-- « Annule Koh Rok » sur un dossier à plusieurs services : UNE carte, un clic, UNE transaction. Cette migration n'écrit AUCUNE annulation elle-même : elle appelle
-- `services_annuler` de la 267 (la seule fonction qui annule des services : services, lignes de facture, dossier, trace dossier_annulations, versions comparées sous
-- verrou) et note la carte validée dans la même transaction. Un refus de la 267 laisse la carte à décider et n'écrit rien.
--   * double clic, deux onglets, deux personnes, réponse perdue : la seconde demande trouve la carte validée et n'écrit rien ;
--   * « Annuler » (dans l'heure, tant que le message au client n'est pas préparé) appelle `annulation_defaire` de la 267 : mêmes refus (service, document, dossier ou paiement touché depuis) ;
--   * « Préparer le message » ferme le défaire de la carte ET note `annulation_prevenue` sur la trace de la 267 : la fiche non plus ne propose plus « Défaire ».
-- La carte ne garde aucun contenu de facture : la trace (dossier_annulations et dossier_annulations_documents) est celle de la fiche, avec ses droits et son effacement.
-- SECURITY INVOKER : les politiques des tables décident, comme à l'écran.
begin;

do $$
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'agent_cartes' and column_name = 'resultat')
     or to_regprocedure('public.figer_agent_resultat()') is null then
    raise exception 'migration 270 : jouer d''abord la migration 263';
  end if;
  if to_regprocedure('public.services_annuler(uuid,jsonb,text,jsonb,boolean)') is null or to_regprocedure('public.annulation_defaire(uuid)') is null then
    raise exception 'migration 270 : jouer d''abord la migration 267 (fiche dossier : annuler des services)';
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

-- ---- 2. Qui écrit « resultat » ------------------------------------------------------------------------------------------------------------------------
-- Le déclencheur de la 263 (figer_agent_resultat) ne laisse écrire la colonne que sous le réglage local « gestion.agent_argent » ; les fonctions de cette migration le posent
-- elles aussi, le temps d'une écriture, et seulement elles. Aucune redéfinition du déclencheur : rejouer la 263 plus tard ne défait rien d'ici.

-- Les services d'une carte tels que la base les a après l'écriture (statut et version) : l'écran les remet en mémoire sans relire tout le dossier.
create or replace function agent_annulation_lignes(p_carte uuid) returns jsonb
language sql security invoker set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'statut', r.statut, 'updated_at', r.updated_at) order by r.id), '[]'::jsonb)
  from reservations r join agent_cartes c on c.id = p_carte
  where r.dossier_id = (c.donnees ->> 'dossier_id')::uuid and c.donnees -> 'reservation_ids' @> to_jsonb(r.id::text)
$$;
revoke all on function agent_annulation_lignes(uuid) from public, anon;
grant execute on function agent_annulation_lignes(uuid) to authenticated;

-- ---- 3. La carte : écrire, ou défaire ------------------------------------------------------------------------------------------------------------
-- p_geste : { services: [{ id, vu, lignes }], documents: [{ id, vu, contenu }], motif } : exactement ce que prend `services_annuler` (267) ; null, et sur une carte validée,
-- défaire ce qu'elle a écrit. Écrire : seulement une carte proposée et prise par moi ; les services du geste sont ceux de la carte (donnees.dossier_id,
-- donnees.reservation_ids), jamais d'autres. Rend { ok: true, deja?, defait?, resultat, reservations } ou { ok: false, raison, ... } :
-- les raisons de `services_annuler` telles quelles (« change », « change_document », « deja », « dossier_change », « droit », « motif »…), et celles de la carte
-- (« decidee », « libre », « reprise », « introuvable », « message », « delai », « paiement », « ecran »).
create or replace function agent_annulation(p_carte uuid, p_geste jsonb default null) returns jsonb
language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  c agent_cartes;
  v jsonb;
  v_res jsonb;
  v_motif text;
  v_delai constant interval := interval '60 minutes';
begin
  select * into c from agent_cartes where id = p_carte and genre = 'annulation' for update;
  if not found then return jsonb_build_object('ok', false, 'raison', 'introuvable'); end if;
  if p_geste is null then
    if c.statut <> 'validee' or c.resultat is null then return jsonb_build_object('ok', false, 'raison', 'decidee', 'statut', c.statut, 'par', c.decide_par); end if;
    if c.resultat ? 'defait_le' then return jsonb_build_object('ok', true, 'deja', true, 'defait', true, 'resultat', c.resultat, 'reservations', agent_annulation_lignes(c.id)); end if;
    if jsonb_typeof(c.resultat -> 'defaire') is distinct from 'object' or (c.resultat -> 'defaire' ->> 'annulation_id') is null then return jsonb_build_object('ok', false, 'raison', 'ecran'); end if;
    if c.resultat ? 'message_ouvert_le' then return jsonb_build_object('ok', false, 'raison', 'message', 'resultat', c.resultat); end if;
    if (c.resultat ->> 'fait_le')::timestamptz < now() - v_delai then return jsonb_build_object('ok', false, 'raison', 'delai', 'resultat', c.resultat); end if;
    -- Les contrôles de fond (service, document, dossier ou argent touché depuis, client prévenu) sont ceux de la fiche : annulation_defaire (267).
    v := annulation_defaire((c.resultat -> 'defaire' ->> 'annulation_id')::uuid);
    if coalesce((v ->> 'ok')::boolean, false) is not true then
      return jsonb_build_object('ok', false, 'raison', case when v ->> 'raison' = 'prevenu' then 'message' when v ->> 'quoi' = 'paiement' then 'paiement' when v ->> 'raison' = 'change' then 'change' else coalesce(v ->> 'raison', 'ecran') end, 'resultat', c.resultat);
    end if;
    perform set_config('gestion.agent_argent', '1', true);
    update agent_cartes set resultat = resultat || jsonb_build_object('defait_le', now(), 'defait_par', auth.uid()) where id = c.id returning resultat into v_res;
    perform set_config('gestion.agent_argent', '', true);
    return jsonb_build_object('ok', true, 'defait', true, 'resultat', v_res, 'reservations', agent_annulation_lignes(c.id), 'lignes', v -> 'lignes');
  end if;
  if c.statut = 'validee' and c.resultat is not null then return jsonb_build_object('ok', true, 'deja', true, 'resultat', c.resultat, 'reservations', agent_annulation_lignes(c.id)); end if;
  if c.statut <> 'proposee' then return jsonb_build_object('ok', false, 'raison', 'decidee', 'statut', c.statut, 'par', c.decide_par); end if;
  if c.prise_le is null or c.prise_par is distinct from auth.uid() then
    return jsonb_build_object('ok', false, 'raison', case when c.prise_le is null then 'libre' else 'reprise' end, 'par', c.prise_par);
  end if;
  -- Ce que la carte propose : ce dossier, ces services. Le geste ne vise rien d'autre.
  if (c.donnees ->> 'dossier_id') is null or jsonb_typeof(c.donnees -> 'reservation_ids') is distinct from 'array' or jsonb_typeof(p_geste -> 'services') is distinct from 'array' then raise exception 'Réponse invalide' using errcode = '22023'; end if;
  -- (la personne peut décocher un service sur la carte : le geste en vise une partie, jamais un autre)
  if exists (select 1 from jsonb_array_elements(p_geste -> 'services') y where not (c.donnees -> 'reservation_ids') @> to_jsonb(y ->> 'id')) then
    raise exception 'Réponse invalide' using errcode = '22023';
  end if;
  -- Chaque service et chaque document du geste dit la version qu'il a vue : sans elle, la fiche (267) ne comparerait rien et écraserait le travail d'une collègue.
  if exists (select 1 from jsonb_array_elements(p_geste -> 'services') y where coalesce(y ->> 'vu', '') = '')
     or exists (select 1 from jsonb_array_elements(coalesce(p_geste -> 'documents', '[]'::jsonb)) y where coalesce(y ->> 'vu', '') = '') then
    raise exception 'Réponse invalide' using errcode = '22023';
  end if;
  -- Le droit d'écrire le dossier se dit « droit » : sans lui la fiche ne peut pas même le verrouiller et répondrait « introuvable », qui se lirait comme « dossier changé ».
  if not a_permission(coalesce((select entite_id from dossiers where id = (c.donnees ->> 'dossier_id')::uuid), (c.donnees ->> 'entite_id')::uuid), 'dossiers.ecrire') then
    return jsonb_build_object('ok', false, 'raison', 'droit');
  end if;
  v_motif := left(coalesce(nullif(btrim(p_geste ->> 'motif'), ''), 'Annulé depuis l''Assistant'), 300);
  v := services_annuler((c.donnees ->> 'dossier_id')::uuid, p_geste -> 'services', v_motif, coalesce(p_geste -> 'documents', '[]'::jsonb), false);
  -- Un refus de la fiche : rien n'est écrit (la 267 défait ce qu'elle avait commencé), la carte reste à décider.
  if coalesce((v ->> 'ok')::boolean, false) is not true then return v || jsonb_build_object('ok', false); end if;
  perform set_config('gestion.agent_argent', '1', true);
  update agent_cartes set statut = 'validee',
    resultat = jsonb_build_object('fait_le', now(), 'fait_par', auth.uid(), 'dossier_id', c.donnees ->> 'dossier_id',
      'services', (select coalesce(jsonb_agg(y ->> 'id'), '[]'::jsonb) from jsonb_array_elements(p_geste -> 'services') y),
      'annulation_id', v -> 'annulation' ->> 'id', 'dossier_annule', coalesce((v -> 'annulation' ->> 'dossier_annule')::boolean, false),
      'defaire', jsonb_build_object('annulation_id', v -> 'annulation' ->> 'id'))
   where id = c.id returning resultat into v_res;
  perform set_config('gestion.agent_argent', '', true);
  return jsonb_build_object('ok', true, 'resultat', v_res, 'reservations', agent_annulation_lignes(c.id), 'lignes', v -> 'lignes', 'annulation', v -> 'annulation');
end
$$;
revoke all on function agent_annulation(uuid, jsonb) from public, anon;
grant execute on function agent_annulation(uuid, jsonb) to authenticated;

-- Le message au client est préparé (WhatsApp ouvert, texte copié) : l'annulation ne se défait plus d'un clic, le client peut l'avoir reçu.
create or replace function agent_annulation_message(p_carte uuid) returns jsonb
language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  c agent_cartes;
  v_res jsonb;
begin
  select * into c from agent_cartes where id = p_carte and genre = 'annulation' for update;
  if not found or c.statut <> 'validee' or c.resultat is null then return jsonb_build_object('ok', false, 'raison', 'introuvable'); end if;
  if c.resultat ? 'message_ouvert_le' then return jsonb_build_object('ok', true, 'deja', true, 'resultat', c.resultat); end if;
  -- La trace de la fiche aussi : le client peut recevoir le message, « Défaire » n'y est plus proposé non plus (annulation_prevenue, 267).
  if (c.resultat -> 'defaire' ->> 'annulation_id') is not null then perform annulation_prevenue((c.resultat -> 'defaire' ->> 'annulation_id')::uuid); end if;
  perform set_config('gestion.agent_argent', '1', true);
  update agent_cartes set resultat = resultat || jsonb_build_object('message_ouvert_le', now()) where id = c.id returning resultat into v_res;
  perform set_config('gestion.agent_argent', '', true);
  return jsonb_build_object('ok', true, 'resultat', v_res);
end
$$;
revoke all on function agent_annulation_message(uuid) from public, anon;
grant execute on function agent_annulation_message(uuid) to authenticated;

commit;
