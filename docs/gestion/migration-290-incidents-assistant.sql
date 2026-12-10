-- Gestion : migration 290 (10.12.2026), les problèmes de l'Assistant : ce qui n'allait pas, gardé pour être corrigé (lot A du plan Assistant).
-- À exécuter une seule fois, après les migrations 133, 177, 275 et 278. Idempotente. Ne modifie aucune donnée existante.
-- Retour : retour-290-incidents-assistant.sql. Contrôle : verif-incidents-assistant.mjs (Postgres en mémoire).
-- À appliquer AVANT de déployer la fonction « agent » et de publier l'outil.
--
-- Trois entrées, toutes dans la base, jamais une écriture directe d'une table :
--   * l'outil « noter_probleme » de l'Assistant (noter_incident_assistant, source « outil ») ;
--   * la fonction « agent », quand le message de la personne conteste clairement une carte (même fonction, source « desaccord ») ;
--   * une carte écartée, quel que soit le chemin (déclencheur sur agent_cartes, source « ecartee »).
-- Une carte déjà validée puis contestée prend la source « validee_contestee ». Les signaux d'une même conversation à moins de 2 heures
-- les uns des autres forment UN incident : l'outil et la capture du serveur ne font jamais de doublon.
--
-- Qui voit quoi : l'éditeur (peut_voir_retours()) lit tout, comme les retours de Signaler ; les autres lisent un incident seulement s'ils
-- lisent sa conversation (la politique repasse par agent_conversations : mêmes droits, mêmes discussions réservées, mêmes options).
-- La copie d'une carte ne garde ni net, ni commission, ni marge, ni note interne ; d'une carte d'argent, seulement le titre. Aucune coordonnée
-- bancaire : les suites de chiffres et les IBAN des textes sont masqués. D'une AUTRE organisation que l'éditeur, rien qui désigne un client :
-- ni message, ni constat, ni contenu de carte, seulement son genre, son statut et les codes relevés. Conservation : un incident part avec sa conversation (90 jours sans message,
-- effacement d'un client, suppression de la discussion). Ce qui doit durer devient un cas du banc de rejeu (fictif, dans le dépôt).
begin;

do $$
begin
  if to_regprocedure('public.peut_voir_retours()') is null or to_regprocedure('public.agent_voit_equipe(uuid)') is null
     or to_regprocedure('public.agent_conversations_fermees()') is null or to_regprocedure('public.carte_effacement()') is null or to_regprocedure('public.notifier_sans_echec(uuid,text,jsonb,jsonb,text,text)') is null then
    raise exception 'migration 290 : jouer d''abord les migrations 133, 177, 262, 275 et 278';
  end if;
end $$;

-- ---- 1. La table ---------------------------------------------------------------------------------------------------------------------
create table if not exists assistant_incidents (
  id uuid primary key default gen_random_uuid(),
  entite_id uuid not null references entites (id) on delete cascade,
  conversation_id uuid not null references agent_conversations (id) on delete cascade,
  -- La carte contestée (la première) : « cartes » garde la copie de toutes celles du même incident.
  carte_id uuid references agent_cartes (id) on delete set null,
  user_id uuid not null,
  auteur text not null default '' check (length(auteur) <= 80),
  entreprise text not null default '' check (length(entreprise) <= 120),
  source text not null check (source in ('outil', 'desaccord', 'ecartee', 'validee_contestee')),
  -- Les premiers mots de la personne, et ce que l'Assistant a compris du problème (outil noter_probleme).
  message text not null default '' check (length(message) <= 2000),
  constat text not null default '' check (length(constat) <= 1200),
  cartes jsonb not null default '[]' check (jsonb_typeof(cartes) = 'array'),
  signaux jsonb not null default '[]' check (jsonb_typeof(signaux) = 'array'),
  etat text not null default 'nouveau' check (etat in ('nouveau', 'analyse', 'corrige', 'verifie', 'sans_suite')),
  cause text not null default '' check (length(cause) <= 2000),
  pr text not null default '' check (pr = '' or pr ~ '^https://[a-z0-9.-]+/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+/pull/[0-9]+$'),
  -- Le cas du banc de rejeu qui prouve la correction (tests/assistant-rejeu/cas/<cas>.json).
  cas text not null default '' check (cas ~ '^[a-z0-9-]{0,80}$'),
  cree_le timestamptz not null default now(),
  maj_le timestamptz not null default now(),
  analyse_le timestamptz,
  corrige_le timestamptz,
  verifie_le timestamptz,
  -- « Vérifié » ne se dit que d'une correction publiée dont un cas passe (scripts/verifier-incident.mjs).
  constraint assistant_incidents_verifie check (etat <> 'verifie' or (cas <> '' and pr <> ''))
);
create index if not exists assistant_incidents_etat on assistant_incidents (etat, cree_le desc);
create index if not exists assistant_incidents_conversation on assistant_incidents (conversation_id, maj_le desc);
create index if not exists assistant_incidents_entite on assistant_incidents (entite_id);
create index if not exists assistant_incidents_user on assistant_incidents (user_id, cree_le desc);

alter table assistant_incidents enable row level security;
revoke all on assistant_incidents from public, anon, authenticated;
grant select on assistant_incidents to authenticated;
drop policy if exists "incidents : l'éditeur, ou qui lit la conversation" on assistant_incidents;
create policy "incidents : l'éditeur, ou qui lit la conversation" on assistant_incidents for select to authenticated
  using ((select peut_voir_retours()) or exists (select 1 from agent_conversations c where c.id = assistant_incidents.conversation_id));

-- ---- 2. Ce qu'un incident ne garde jamais -------------------------------------------------------------------------------------------
-- Les clés de net, de commission, de marge, de gain, de coût et la note interne partent, à toute profondeur ; les numéros des textes restants
-- sont masqués (jamais les identifiants).
create or replace function assistant_incident_filtrer(p jsonb) returns jsonb language plpgsql immutable set search_path = public, pg_temp as $$
begin
  if p is null then return null; end if;
  if jsonb_typeof(p) = 'object' then
    return coalesce((select jsonb_object_agg(k, case when k ~* '(^|_)ids?$' then v else assistant_incident_filtrer(v) end) from jsonb_each(p) e(k, v)
      where k !~* '(^|_)(net|nets|commission|commissions|marge|marges|gain|gains|cout|couts)($|_)|^note_interne$'), '{}'::jsonb);
  elsif jsonb_typeof(p) = 'array' then
    return coalesce((select jsonb_agg(assistant_incident_filtrer(v) order by n) from jsonb_array_elements(p) with ordinality t(v, n)), '[]'::jsonb);
  elsif jsonb_typeof(p) = 'string' then
    return to_jsonb(assistant_incident_masquer(p #>> '{}'));
  end if;
  return p;
end
$$;
-- IBAN, numéros de compte ou de carte (10 chiffres ou plus d'un bloc, avec espaces ou tirets) : masqués. Un numéro de téléphone commençant par « + » reste.
create or replace function assistant_incident_masquer(p text) returns text language sql immutable set search_path = public, pg_temp as $$
  select regexp_replace(
    regexp_replace(coalesce(p, ''), '\m[A-Z]{2}[0-9]{2}( ?[A-Z0-9]{4}){3,7}( ?[A-Z0-9]{1,3})?\M', '[compte masqué]', 'g'),
    -- Jamais une date (« 2026-12-27 09:00 ») : la suite commence ailleurs qu'après un chiffre ou un tiret.
    '(^|[^+0-9-])(?!(19|20)[0-9]{2}-[0-9]{2}-[0-9]{2})([0-9]([ -]?[0-9]){9,})', '\1[numéro masqué]', 'g')
$$;
-- La discussion est-elle d'une autre organisation que celle de l'éditeur ?
create or replace function assistant_incident_ailleurs(p_entite uuid) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select (select organisation_id from entites where id = p_entite) is distinct from organisation_editrice()
$$;
create or replace function assistant_incident_copie(c agent_cartes, p_ailleurs boolean) returns jsonb language sql stable set search_path = public, pg_temp as $$
  select jsonb_build_object('id', c.id, 'genre', c.genre, 'titre', case when p_ailleurs then '' else assistant_incident_masquer(c.titre) end, 'statut', c.statut, 'cree_le', c.cree_le,
    -- Un avertissement peut porter une phrase ou un montant après « : » : d'ailleurs, seul son code reste.
    'avertissements', case when p_ailleurs then coalesce((select jsonb_agg(split_part(a, ':', 1)) from jsonb_array_elements_text(to_jsonb(c.avertissements)) a), '[]'::jsonb)
      else assistant_incident_filtrer(to_jsonb(c.avertissements)) end,
    'donnees', case when p_ailleurs or c.genre = 'argent' or pg_column_size(c.donnees) > 24000 then '{}'::jsonb else assistant_incident_filtrer(c.donnees) end)
$$;
revoke all on function assistant_incident_filtrer(jsonb), assistant_incident_masquer(text), assistant_incident_ailleurs(uuid), assistant_incident_copie(agent_cartes, boolean) from public, anon, authenticated;

-- ---- 3. La notification à l'éditeur -------------------------------------------------------------------------------------------------
insert into notifications_types (type, categorie, urgence, push, email, fenetre, ttl, absence, groupe_type) values
  ('retour.assistant', 'retour', 'normale', true, false, 120, 86400, 0, false)
on conflict (type) do nothing;

-- Ni le message, ni un nom de client, ni un montant : ni dans le push, ni dans le centre. L'entreprise et la façon dont le problème a été vu.
create or replace function assistant_incident_notifier(p assistant_incidents) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_editrice uuid := organisation_editrice();
  v_dest jsonb;
begin
  select coalesce(jsonb_agg(user_id), '[]'::jsonb) into v_dest from profils where actif and organisation_id = v_editrice and plateforme and user_id <> p.user_id;
  if v_dest = '[]'::jsonb then return; end if;
  perform notifier_sans_echec(v_editrice, 'retour.assistant', jsonb_build_object('personnes', v_dest, 'raison', 'plateforme'),
    jsonb_build_object('textes', jsonb_build_object(
        'fr', jsonb_build_object('titre', 'Un problème de l''Assistant à regarder', 'corps', left(p.entreprise, 120), 'titre_push', 'Un problème de l''Assistant à regarder', 'corps_push', left(p.entreprise, 120)),
        'en', jsonb_build_object('titre', 'An Assistant problem to look at', 'corps', left(p.entreprise, 120), 'titre_push', 'An Assistant problem to look at', 'corps_push', left(p.entreprise, 120))),
      'lien', '#/retours/assistant', 'incident', p.id),
    'retour.assistant:' || p.id, 'retours-assistant');
end
$$;
revoke all on function assistant_incident_notifier(assistant_incidents) from public, anon, authenticated;

-- ---- 4. Noter (fonction interne, la seule qui écrit) --------------------------------------------------------------------------------
create or replace function assistant_incident_ecrire(p_conversation uuid, p_user uuid, p_source text, p_message text, p_constat text, p_carte uuid)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare
  conv agent_conversations;
  carte agent_cartes;
  v assistant_incidents;
  v_message text := left(assistant_incident_masquer(btrim(coalesce(p_message, ''))), 2000);
  v_constat text := left(assistant_incident_masquer(btrim(coalesce(p_constat, ''))), 1200);
  v_signal jsonb;
  v_ailleurs boolean;
begin
  select * into conv from agent_conversations where id = p_conversation;
  if not found then return null; end if;
  v_ailleurs := assistant_incident_ailleurs(conv.entite_id);
  if v_ailleurs then v_message := ''; v_constat := ''; end if;
  if p_carte is not null then select * into carte from agent_cartes where id = p_carte and conversation_id = p_conversation; end if;
  v_signal := jsonb_build_object('source', p_source, 'le', now(), 'user_id', p_user, 'carte_id', carte.id, 'carte_statut', carte.statut, 'message', v_message, 'constat', v_constat);
  -- Deux appareils, ou l'outil pendant la capture : un seul incident.
  perform pg_advisory_xact_lock(hashtext('assistant_incident:' || p_conversation::text));
  select * into v from assistant_incidents where conversation_id = p_conversation and etat in ('nouveau', 'analyse') and maj_le > now() - interval '2 hours' order by maj_le desc limit 1 for update;
  if found then
    update assistant_incidents set
      signaux = case when jsonb_array_length(signaux) < 30 then signaux || v_signal else signaux end,
      -- La source la plus parlante l'emporte : validée puis contestée, puis l'outil, puis le message, puis la carte écartée.
      source = case when array_position(array['ecartee', 'desaccord', 'outil', 'validee_contestee'], p_source) > array_position(array['ecartee', 'desaccord', 'outil', 'validee_contestee'], source) then p_source else source end,
      message = case when message = '' then v_message else message end,
      constat = case when v_constat <> '' then v_constat else constat end,
      carte_id = coalesce(carte_id, carte.id),
      -- La copie la plus fraîche de chaque carte (statut compris), cinq cartes au plus.
      cartes = case when carte.id is null then cartes
        when exists (select 1 from jsonb_array_elements(cartes) x where x ->> 'id' = carte.id::text)
          then (select jsonb_agg(case when x ->> 'id' = carte.id::text then assistant_incident_copie(carte, v_ailleurs) else x end order by n) from jsonb_array_elements(cartes) with ordinality t(x, n))
        when jsonb_array_length(cartes) < 5 then cartes || assistant_incident_copie(carte, v_ailleurs)
        else cartes end,
      maj_le = now()
    where id = v.id;
    return v.id;
  end if;
  -- Une borne par personne : jamais des centaines d'incidents d'un écran en boucle.
  if (select count(*) from assistant_incidents where user_id = p_user and cree_le > now() - interval '24 hours') >= 40 then return null; end if;
  insert into assistant_incidents (entite_id, conversation_id, carte_id, user_id, auteur, entreprise, source, message, constat, cartes, signaux)
  values (conv.entite_id, conv.id, carte.id, p_user,
    case when v_ailleurs then '' else left(coalesce(nullif(split_part(btrim(coalesce((select nom from profils where user_id = p_user), '')), ' ', 1), ''), ''), 80) end,
    left(coalesce((select nom from entites where id = conv.entite_id), ''), 120),
    p_source, v_message, v_constat,
    case when carte.id is null then '[]'::jsonb else jsonb_build_array(assistant_incident_copie(carte, v_ailleurs)) end,
    jsonb_build_array(v_signal))
  returning * into v;
  perform assistant_incident_notifier(v);
  return v.id;
end
$$;
revoke all on function assistant_incident_ecrire(uuid, uuid, text, text, text, uuid) from public, anon, authenticated;

-- ---- 5. Ce que la fonction « agent » appelle, avec la session de la personne -------------------------------------------------------
-- Rend { ok: true, id } ou { ok: false, erreur } : conversation_refusee, source_invalide, sans_carte, trop_d_incidents.
create or replace function noter_incident_assistant(p_conversation uuid, p_source text, p_message text default '', p_constat text default '')
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_carte agent_cartes;
  v_source text := p_source;
  v_id uuid;
begin
  if v_uid is null then raise exception 'Connexion requise' using errcode = '42501'; end if;
  if p_source is null or p_source not in ('outil', 'desaccord') then return jsonb_build_object('ok', false, 'erreur', 'source_invalide'); end if;
  -- La conversation telle que la personne peut y écrire (migration 133) et la lire (discussions réservées, migration 262).
  if not exists (select 1 from agent_conversations c where c.id = p_conversation and a_permission(c.entite_id, 'dossiers.ecrire')
       and (c.user_id = v_uid or agent_voit_equipe(c.entite_id)) and c.id <> all (agent_conversations_fermees())) then
    return jsonb_build_object('ok', false, 'erreur', 'conversation_refusee');
  end if;
  -- La carte contestée est la dernière proposée AVANT ce que la personne vient d'écrire : jamais la correction que le modèle propose ensuite.
  select * into v_carte from agent_cartes where conversation_id = p_conversation and cree_le > now() - interval '7 days'
    and cree_le <= coalesce((select max(m.cree_le) from agent_messages m where m.conversation_id = p_conversation and m.role = 'user'
      and not (case when jsonb_typeof(m.contenu) = 'array' then m.contenu @> '[{"type":"tool_result"}]' else false end)), now())
    order by cree_le desc, id limit 1;
  if p_source = 'desaccord' and v_carte.id is null then return jsonb_build_object('ok', false, 'erreur', 'sans_carte'); end if;
  if v_carte.statut = 'validee' then v_source := 'validee_contestee'; end if;
  v_id := assistant_incident_ecrire(p_conversation, v_uid, v_source, p_message, p_constat, v_carte.id);
  if v_id is null then return jsonb_build_object('ok', false, 'erreur', 'trop_d_incidents'); end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end
$$;
revoke all on function noter_incident_assistant(uuid, text, text, text) from public, anon;
grant execute on function noter_incident_assistant(uuid, text, text, text) to authenticated;

-- ---- 6. Une carte écartée -----------------------------------------------------------------------------------------------------------
-- Quel que soit le chemin (Écarter, Réessayer, ancien écran). Jamais bloquant : une panne de ce carnet n'empêche pas d'écarter.
create or replace function noter_carte_ecartee() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  begin
    if auth.uid() is not null then
      perform assistant_incident_ecrire(new.conversation_id, auth.uid(), 'ecartee', '', '', new.id);
    end if;
  exception when others then
    raise warning 'incident de carte écartée non noté : %', sqlerrm;
  end;
  return null;
end
$$;
revoke all on function noter_carte_ecartee() from public, anon, authenticated;
drop trigger if exists noter_carte_ecartee on agent_cartes;
create trigger noter_carte_ecartee after update of statut on agent_cartes for each row
  when (old.statut = 'proposee' and new.statut = 'ecartee') execute function noter_carte_ecartee();

-- ---- 7. L'éditeur -------------------------------------------------------------------------------------------------------------------
-- L'état, la cause présumée et la PR. « Vérifié » ne se pose pas d'ici : seulement par scripts/verifier-incident.mjs, quand le cas passe.
create or replace function incident_assistant_noter(p_id uuid, p_etat text default null, p_cause text default null, p_pr text default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v assistant_incidents;
begin
  if auth.uid() is null or not peut_voir_retours() then raise exception 'Réservé à l''éditeur' using errcode = '42501'; end if;
  if p_etat = 'verifie' then return jsonb_build_object('ok', false, 'erreur', 'verifie_par_le_banc'); end if;
  if p_etat is not null and p_etat not in ('nouveau', 'analyse', 'corrige', 'sans_suite') then return jsonb_build_object('ok', false, 'erreur', 'etat_invalide'); end if;
  if length(coalesce(p_cause, '')) > 2000 then return jsonb_build_object('ok', false, 'erreur', 'cause_trop_longue'); end if;
  if p_pr is not null and btrim(p_pr) <> '' and btrim(p_pr) !~ '^https://[a-z0-9.-]+/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+/pull/[0-9]+$' then
    return jsonb_build_object('ok', false, 'erreur', 'pr_invalide');
  end if;
  select * into v from assistant_incidents where id = p_id for update;
  if not found then return jsonb_build_object('ok', false, 'erreur', 'introuvable'); end if;
  update assistant_incidents set
    etat = coalesce(p_etat, etat),
    cause = case when p_cause is null then cause else btrim(p_cause) end,
    pr = case when p_pr is null then pr else btrim(p_pr) end,
    analyse_le = case when p_etat = 'analyse' then now() else analyse_le end,
    corrige_le = case when p_etat = 'corrige' then now() when p_etat in ('nouveau', 'analyse') then null else corrige_le end,
    verifie_le = case when p_etat is not null then null else verifie_le end,
    maj_le = case when p_etat in ('nouveau', 'analyse') then now() else maj_le end
  where id = p_id;
  return jsonb_build_object('ok', true);
end
$$;
revoke all on function incident_assistant_noter(uuid, text, text, text) from public, anon;
grant execute on function incident_assistant_noter(uuid, text, text, text) to authenticated;

create or replace function incident_assistant_supprimer(p_id uuid) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null or not peut_voir_retours() then raise exception 'Réservé à l''éditeur' using errcode = '42501'; end if;
  delete from notifications where type = 'retour.assistant' and donnees ->> 'incident' = p_id::text;
  delete from assistant_incidents where id = p_id;
  if not found then return jsonb_build_object('ok', false, 'erreur', 'introuvable'); end if;
  return jsonb_build_object('ok', true);
end
$$;
revoke all on function incident_assistant_supprimer(uuid) from public, anon;
grant execute on function incident_assistant_supprimer(uuid) to authenticated;

-- ---- 8. Effacer une personne ---------------------------------------------------------------------------------------------------------
-- La carte de l'effacement (migration 278) avec une ligne de plus : un incident qui cite la personne part, comme sa carte. Seule
-- carte_effacement change.
-- Les tables des migrations 300 et 310 y sont déjà, et ne comptent qu'une fois créées : l'ordre des migrations et leurs retours ne changent rien.
create or replace function carte_effacement() returns table (rang integer, nom_table text, colonnes text[], sort text, condition text)
language sql stable set search_path = public, pg_temp as $$
  select * from (values
    (1, 'agent_memoire', array['texte'], 'ligne', null),
    (2, 'agent_memoire_journal', array['avant', 'apres'], 'ligne', null),
    (3, 'agent_apprentissages', array['contexte', 'avant', 'apres'], 'ligne', null),
    (4, 'agent_cartes', array['titre', 'donnees', 'avertissements'], 'ligne', null),
    (5, 'agent_brouillons', array['texte'], 'ligne', null),
    (6, 'whatsapp_brouillons', array['texte'], 'ligne', null),
    (7, 'demandes_site', array['nom', 'telephone', 'telephone_saisi'], 'ligne', null),
    (8, 'whatsapp_evenements', array['brut', 'erreur'], 'ligne', 'x.traite_le is not null or x.essais >= 5'),
    (9, 'whatsapp_evenements_ignores', array['brut'], 'ligne', null),
    -- Lieux calculés par l'outil : une villa au nom de la personne. La ligne se recalcule.
    (10, 'hotels_lieux', array['cle', 'nom', 'lieu'], 'ligne', null),
    (11, 'lieux_geo', array['cle', 'nom', 'label'], 'ligne', null),
    (12, 'temps_trajets', array['de', 'vers', 'cle'], 'ligne', null),
    (13, 'trajets_ors', array['cle', 'de_trouve', 'vers_trouve'], 'ligne', null),
    (20, 'demandes_site', array['message', 'pickup', 'decision', 'page_url'], 'mots', null),
    (21, 'agent_fichiers', array['nom'], 'mots', null),
    (22, 'agent_messages', array['contenu'], 'mots', null),
    (23, 'agent_conversations', array['titre', 'apercu'], 'mots', null),
    (24, 'ameliorations', array['titre', 'texte'], 'mots', null),
    (25, 'whatsapp_messages', array['texte', 'medias'], 'mots', null),
    (26, 'whatsapp_notes', array['texte'], 'mots', null),
    (27, 'whatsapp_propositions', array['texte', 'avertissements', 'erreur'], 'mots', null),
    (28, 'whatsapp_conversations', array['tri', 'resume', 'paiement_signale', 'dernier_texte', 'pret_reserver', 'avancee', 'type_avis', 'type_signaux'], 'mots', null),
    (29, 'clients', array['notes', 'champs', 'adresse'], 'mots', null),
    (30, 'dossiers', array['notes', 'bandeau', 'sans_suite_motif', 'champs'], 'mots', null),
    (31, 'reservations', array['libelle', 'lieu_pickup', 'notes', 'details', 'champs', 'reference_partenaire'], 'mots', null),
    -- Une facture émise ne se réécrit pas, celle d'un autre client non plus.
    (32, 'documents', array['contenu'], 'mots', 'x.type = ''devis'' and not x.contenu ? ''client_fige'''),
    (33, 'paiements', array['note'], 'mots', null),
    (33, 'reservations_nets', array['commission_ecart_note', 'commission_corrigee_note', 'paye_note', 'paye_versements'], 'mots', null),
    (34, 'taches', array['titre', 'description'], 'mots', null),
    (35, 'pieces_jointes', array['nom'], 'mots', null),
    (36, 'imports', array['fichier'], 'mots', null),
    (37, 'imports_lignes', array['valeurs', 'raison'], 'mots', null),
    (38, 'bandeaux_site', array['texte', 'valeurs'], 'mots', null),
    (39, 'banque_contreparties', array['nom', 'nom_cle', 'libelle'], 'ligne', null),
    (40, 'banque_questions', array['question', 'choix', 'reponse'], 'mots', null),
    (44, 'comptabilite_reponses', array['motif'], 'mots', null),
    (45, 'paiements_retires', array['note', 'motif'], 'mots', null),
    (46, 'dossiers_gardes', array['motif'], 'mots', null),
    (47, 'dossier_annulations', array['motif', 'avant', 'apres'], 'mots', null),
    (48, 'dossier_annulations_documents', array['contenu'], 'mots', null),
    -- Signaler (migration 275) : le texte d'un retour peut citer un client (« le dossier de Mme X ne s'ouvre pas »). L'image est masquée avant la photo (squelette).
    (49, 'retours', array['titre', 'passe', 'attendu', 'ou', 'mots'], 'mots', null),
    (50, 'retours_fil', array['texte'], 'mots', null),
    -- Les problèmes de l'Assistant (migration 290) : des copies d'une discussion, la ligne part.
    (51, 'assistant_incidents', array['message', 'constat', 'cartes', 'signaux', 'cause'], 'ligne', null),
    (41, 'banque_rapprochements', array['libelle', 'raison', 'apprendre'], 'mots', null),
    (42, 'partenaires_notifs_courses', array['apercu', 'apercu_envoye'], 'mots', null),
    (60, 'notifications', array['titre', 'corps', 'donnees', 'lien', 'titre_push', 'corps_push', 'cle_unique', 'cle_groupe'], 'ligne', null),
    (61, 'notifications_evenements', array['details'], 'ligne', null),
    (62, 'documents_historique', array['ligne'], 'mots', 'not historique_comptable(x.document_id, x.ligne)'),
    (63, 'corbeille', array['ligne', 'liees'], 'mots', null),
    (64, 'journal', array['libelle', 'details'], 'mots', null),
    -- Les valeurs d'avant d'une correction de l'Assistant (migration 300) : la ligne part, la correction ne se défait plus.
    (52, 'agent_corrections', array['avant', 'apres'], 'ligne', null),
    -- Une procédure de l'Assistant (migration 310) qui nomme la personne part entière : réécrite, elle ne tiendrait plus ses limites.
    (53, 'agent_procedures', array['titre', 'quand', 'corps'], 'ligne', null)
  ) t(rang, nom_table, colonnes, sort, condition)
  where to_regclass('public.' || t.nom_table) is not null
$$;
revoke all on function carte_effacement() from public, anon, authenticated;

commit;
