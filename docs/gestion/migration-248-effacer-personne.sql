-- Gestion : migration 248, effacer une personne (client ou contact WhatsApp), file des fichiers à effacer, registre des effacements.
-- Retour en arrière : retour-248-effacer-personne.sql. Idempotente. N'efface et ne modifie aucune ligne quand on la joue.
-- Contrôle : verif-effacement.mjs (la carte des données personnelles est dans donnees-personnelles.json, vérifiée contre le schéma réel).
--
--   * effacer_personne(clients, conversations, distincts, essai, jeton) : l'administration générale seule, dans son organisation. Toujours en deux
--     temps. « essai » fait TOUT l'effacement puis l'annule et rend le compte exact avec un jeton ; l'exécution refait le même compte et s'annule
--     d'elle-même si le jeton ne correspond plus (un message vient d'arriver, une fiche a changé) ;
--   * ce que la comptabilité oblige à garder (facture émise, paiement, net payé) reste : le dossier est vidé de ses textes, la fiche devient
--     « Personne effacée », la facture garde le nom et l'adresse imprimés dessus (contenu.client_fige) ;
--   * le journal garde ses événements, sans nom ni téléphone ;
--   * les fichiers du stockage ne s'effacent pas en SQL (storage.protect_delete) : ils entrent dans fichiers_a_effacer. Dès ce moment aucune session ne les
--     lit ni ne crée de lien (politique restrictive). L'écran de l'administration les efface par l'API du stockage, puis fichiers_vides() le vérifie ;
--   * effacements : le registre, sans nom ni coordonnées (identifiants internes, empreintes salées, comptes). rejouer_effacements() refait ces
--     effacements après la restauration d'une sauvegarde plus ancienne. Fermée aux comptes : SQL de maintenance et clé de service.

begin;

do $$
begin
  if to_regprocedure('public.suivre_profil()') is null then raise exception 'migration 248 : jouer d''abord la migration 242'; end if;
  -- Les numéros WhatsApp par organisation : l'effacement refuse de travailler sans eux (effacer_personne_interne).
  if to_regprocedure('public.whatsapp_numero_evenement(text,jsonb)') is null then raise warning 'migration 248 : la 233 manque, aucun effacement ne sera possible avant elle'; end if;
end
$$;

-- ---- 1. Registre et file -------------------------------------------------------------------------------------------------------------------------------------
-- Sans clé étrangère : le registre survit à l'organisation effacée.
create table if not exists effacements (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null,
  genre text not null check (genre in ('personne', 'organisation')),
  fait_le timestamptz not null default now(),
  fait_par uuid,
  cibles uuid[] not null default '{}',      -- fiches, conversations et demandes effacées
  distincts uuid[] not null default '{}',   -- fiches déclarées « une autre personne »
  sel text not null default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  empreintes text[] not null default '{}',  -- téléphones et adresses e-mail, salés et hachés
  perimetre jsonb not null default '{}',    -- comptes par table
  rejoue_le timestamptz
);
create index if not exists effacements_org on effacements (organisation_id, fait_le desc);
alter table effacements enable row level security;
revoke all on effacements from public, anon, authenticated;

create table if not exists fichiers_a_effacer (
  id bigint generated always as identity primary key,
  organisation_id uuid not null,
  seau text not null,
  chemin text not null,
  ajoute_le timestamptz not null default now(),
  essais integer not null default 0,
  unique (seau, chemin)
);
create index if not exists fichiers_a_effacer_org on fichiers_a_effacer (organisation_id, ajoute_le);
alter table fichiers_a_effacer enable row level security;
revoke all on fichiers_a_effacer from public, anon, authenticated;

-- ---- 2. À qui est une ligne ----------------------------------------------------------------------------------------------------------------------------------
-- La même règle que sauvegarde/organisation-lib.mjs (PARENTS, PLATEFORME, SANS_ENTREPRISE), en SQL : verif-effacement.mjs compare les deux table par table.
-- Rend une condition sur l'alias « x », l'organisation en $1 ; null pour une table de la plateforme.
create or replace function filtre_organisation(p_table text, p_alias text default 'x') returns text
language plpgsql stable set search_path = public, pg_temp as $$
declare
  p record;
  parts text[] := '{}';
  suivant text := p_alias || 'p';
begin
  if p_table = 'organisations' then return format('%s.id = $1', p_alias); end if;
  select * into p from (values
    ('abonnements_push', 'user_id', 'profils', 'user_id'), ('agent_arrets', 'conversation_id', 'agent_conversations', 'id'),
    ('agent_cartes', 'conversation_id', 'agent_conversations', 'id'), ('agent_fichiers', 'conversation_id', 'agent_conversations', 'id'),
    ('agent_messages', 'conversation_id', 'agent_conversations', 'id'), ('notifications_envois', 'notification_id', 'notifications', 'id'),
    ('notifications_presence', 'user_id', 'profils', 'user_id'), ('partenaires_acces', 'user_id', 'profils', 'user_id'),
    ('partenaires_notifs_courses', 'user_id', 'partenaires_acces', 'user_id'), ('partenaires_notifs_envois', 'user_id', 'partenaires_acces', 'user_id'),
    ('partenaires_notifs_etat', 'user_id', 'partenaires_acces', 'user_id'), ('prix_site_publies', 'prestation_id', 'prestations', 'id'),
    ('rappels_depart_envois', 'dossier_id', 'dossiers', 'id'), ('rappels_h1_envois', 'reservation_id', 'reservations', 'id'),
    ('whatsapp_messages', 'conversation_id', 'whatsapp_conversations', 'id'), ('whatsapp_compte_entites', 'compte_id', 'whatsapp_comptes', 'id'),
    ('whatsapp_propositions', 'conversation_id', 'whatsapp_conversations', 'id'),
    ('langues_avant_237', 'user_id', 'profils', 'user_id')
  ) v(enfant, col, mere, cible) where v.enfant = p_table;
  if found then
    return format('%s.%I in (select %s.%I from public.%I %s where %s)', p_alias, p.col, suivant, p.cible, p.mere, suivant, filtre_organisation(p.mere, suivant));
  end if;
  if exists (select 1 from pg_attribute where attrelid = format('public.%I', p_table)::regclass and attname = 'organisation_id' and not attisdropped) then
    parts := parts || format('%s.organisation_id = $1', p_alias);
  end if;
  if exists (select 1 from pg_attribute where attrelid = format('public.%I', p_table)::regclass and attname = 'entite_id' and not attisdropped) then
    parts := parts || format('%s.entite_id in (select id from public.entites where organisation_id = $1)', p_alias);
  end if;
  if p_table = 'assistant_journal' then
    parts := parts || format('(%s.entite_id is null and %s.user_id in (select user_id from public.profils where organisation_id = $1))', p_alias, p_alias);
  end if;
  if p_table = 'assistant_alertes' then return format('%s.cle like $1::text || '':%%''', p_alias); end if;
  return nullif(array_to_string(parts, ' or '), '');
end
$$;
revoke all on function filtre_organisation(text, text) from public, anon, authenticated;

-- ---- 3. Reconnaître une personne dans un texte ---------------------------------------------------------------------------------------------------------------
-- Les motifs sont construits à partir des valeurs de la fiche, caractère par caractère : rien de saisi n'est interprété comme une expression.
create or replace function eff_motif_nom(p text) returns text language plpgsql immutable set search_path = public, pg_temp as $$
declare
  t text := btrim(regexp_replace(coalesce(p, ''), '\s+', ' ', 'g'));
  c text;
  sortie text := '';
  classes constant text[] := array['aàáâãäåāăąAÀÁÂÃÄÅĀĂĄ', 'cçćčCÇĆČ', 'dďđDĎĐ', 'eèéêëēėęěEÈÉÊËĒĖĘĚ', 'gğGĞ', 'iìíîïīįıIÌÍÎÏĪĮİ', 'lłLŁ', 'nñńňNÑŃŇ', 'oòóôõöøōőOÒÓÔÕÖØŌŐ', 'rřRŘ', 'sśšşșSŚŠŞȘ', 'tťţțTŤŢȚ', 'uùúûüūůűUÙÚÛÜŪŮŰ', 'yýÿYÝŸ', 'zźżžZŹŻŽ'];
  k text;
  vu boolean;
begin
  if length(t) < 2 then return null; end if;
  foreach c in array string_to_array(t, null) loop
    vu := false;
    foreach k in array classes loop
      if position(c in k) > 0 then sortie := sortie || '[' || k || ']'; vu := true; exit; end if;
    end loop;
    if vu then continue; end if;
    if c ~ '[[:space:]''’.-]' then sortie := sortie || '[[:space:]''’.-]+';
    elsif c ~ '[A-Za-z]' then sortie := sortie || '[' || lower(c) || upper(c) || ']';
    elsif c ~ '[0-9]' or ascii(c) > 127 then sortie := sortie || c;
    else sortie := sortie || '\' || c;
    end if;
  end loop;
  sortie := regexp_replace(sortie, '(\[\[:space:\]''’\.-\]\+)+', '[[:space:]''’.-]+', 'g');
  -- Un nom en écriture latine s'arrête aux lettres voisines. En thaï ou en chinois, les mots se touchent : pas de frontière.
  if t ~ '[A-Za-zÀ-ž]' then sortie := '(?<![[:alnum:]À-ž])' || sortie || '(?![[:alnum:]À-ž])'; end if;
  return sortie;
end
$$;

-- Un téléphone sous toutes ses formes : +41 79 …, 0041…, 079…, avec ou sans séparateurs. Les 9 derniers chiffres font foi (meme_telephone).
create or replace function eff_motif_telephone(p text) returns text language plpgsql immutable set search_path = public, pg_temp as $$
declare
  n text := regexp_replace(coalesce(p, ''), '[^0-9]', '', 'g');
  s constant text := '[[:space:]().\/-]{0,3}';
  noyau text;
  debut text;
  pre text := '';
  i integer;
begin
  if left(n, 2) = '00' then n := substr(n, 3); end if;
  if length(n) < 7 then return null; end if;
  noyau := right(n, 9);
  debut := regexp_replace(left(n, greatest(length(n) - 9, 0)), '^0+', '');
  for i in 1..length(debut) loop pre := '(?:' || pre || substr(debut, i, 1) || s || '(?:\(0\)' || s || ')?)?'; end loop;
  return '(?<![[:alnum:]])(?:\+|00|0)?' || s || pre || '(?:\(?0\)?' || s || ')?' || array_to_string(string_to_array(noyau, null), s) || '(?![[:alnum:]])';
end
$$;

create or replace function eff_motif_exact(p text) returns text language sql immutable set search_path = public, pg_temp as $$
  select case when length(btrim(coalesce(p, ''))) >= 5 then '(?<![[:alnum:]._+-])' || regexp_replace(btrim(p), '([^[:alnum:]@_-])', '\\\1', 'g') || '(?![[:alnum:]_-])' end
$$;

-- Remplacer dans un texte. Jamais plus long que l'original : les limites de longueur des colonnes tiennent.
create or replace function eff_texte(p text, p_motif text, p_mot text) returns text language sql immutable set search_path = public, pg_temp as $$
  select case when p is null or p_motif is null or p !~* p_motif then p
    when length(regexp_replace(p, p_motif, p_mot, 'gi')) <= length(p) then regexp_replace(p, p_motif, p_mot, 'gi')
    else regexp_replace(p, p_motif, '…', 'gi') end
$$;

create or replace function eff_json(p jsonb, p_motif text, p_mot text) returns jsonb language plpgsql immutable set search_path = public, pg_temp as $$
begin
  if p is null or p_motif is null then return p; end if;
  case jsonb_typeof(p)
    when 'string' then return to_jsonb(eff_texte(p #>> '{}', p_motif, p_mot));
    when 'number' then return case when (p #>> '{}') ~* p_motif then to_jsonb(p_mot) else p end;
    when 'array' then return coalesce((select jsonb_agg(eff_json(e, p_motif, p_mot) order by n) from jsonb_array_elements(p) with ordinality x(e, n)), '[]'::jsonb);
    when 'object' then return coalesce((select jsonb_object_agg(eff_texte(k, p_motif, p_mot), eff_json(v, p_motif, p_mot)) from jsonb_each(p) x(k, v)), '{}'::jsonb);
    else return p;
  end case;
end
$$;

create or replace function eff_liste(p text[], p_motif text, p_mot text) returns text[] language sql immutable set search_path = public, pg_temp as $$
  select case when p is null then null else coalesce((select array_agg(eff_texte(e, p_motif, p_mot) order by n) from unnest(p) with ordinality x(e, n)), '{}') end
$$;

-- Le détail d'une ligne du journal qui concerne la personne : les montants, les dates, les oui ou non et les identifiants restent, tout texte devient « modifié ».
create or replace function eff_details(p jsonb) returns jsonb language sql immutable set search_path = public, pg_temp as $$
  select case when jsonb_typeof(p) <> 'object' then '{}'::jsonb else coalesce((select jsonb_object_agg(k, case
    when jsonb_typeof(v) = 'object' and v ? 'avant' and v ? 'apres'
      and not exists (select 1 from jsonb_each(v) y(a, b) where not (jsonb_typeof(b) in ('null', 'boolean')
        or (jsonb_typeof(b) = 'number' and k !~ 'telephone|numero')
        or (jsonb_typeof(b) = 'string' and (b #>> '{}') ~ '^(\d{4}-\d{2}-\d{2}([T ][0-9:.+Z-]*)?|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})$')
        or (k in ('statut', 'type', 'devise', 'etat') and jsonb_typeof(b) = 'string')))
      then v else to_jsonb('modifié'::text) end) from jsonb_each(p) x(k, v)), '{}'::jsonb) end
$$;

create or replace function eff_empreinte(p_sel text, p_valeur text) returns text language sql immutable set search_path = public, pg_temp as $$
  select encode(sha256(convert_to(p_sel || ':' || p_valeur, 'UTF8')), 'hex')
$$;
revoke all on function eff_motif_nom(text), eff_motif_telephone(text), eff_motif_exact(text), eff_texte(text, text, text), eff_json(jsonb, text, text),
  eff_liste(text[], text, text), eff_details(jsonb), eff_empreinte(text, text) from public, anon, authenticated;

-- ---- 4. Où un texte libre peut citer la personne -------------------------------------------------------------------------------------------------------------
-- « ligne » : la ligne part. « mots » : seuls le nom et les coordonnées partent, le reste de la ligne est celui de quelqu'un d'autre. L'ordre compte : les copies
-- (historique, corbeille, journal) passent après ce qui les alimente. Le même relevé est dans donnees-personnelles.json, comparé par le contrôle.
create or replace function carte_effacement() returns table (rang integer, nom_table text, colonnes text[], sort text, condition text)
language sql immutable set search_path = public, pg_temp as $$
  values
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
    (28, 'whatsapp_conversations', array['tri', 'resume', 'paiement_signale', 'dernier_texte', 'pret_reserver', 'avancee', 'etape_manuelle', 'type_avis', 'type_signaux'], 'mots', null),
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
    (41, 'banque_rapprochements', array['libelle', 'raison', 'apprendre'], 'mots', null),
    (42, 'partenaires_notifs_courses', array['apercu', 'apercu_envoye'], 'mots', null),
    (60, 'notifications', array['titre', 'corps', 'donnees', 'lien', 'titre_push', 'corps_push', 'cle_unique', 'cle_groupe'], 'ligne', null),
    (61, 'notifications_evenements', array['details'], 'ligne', null),
    (62, 'documents_historique', array['ligne'], 'mots', null),
    (63, 'corbeille', array['ligne', 'liees'], 'mots', null),
    (64, 'journal', array['libelle', 'details'], 'mots', null)
$$;
revoke all on function carte_effacement() from public, anon, authenticated;

-- Ce qui reste volontairement, avec la raison dite à l'écran.
create or replace function carte_gardee() returns table (nom_table text, raison text) language sql immutable set search_path = public, pg_temp as $$
  values ('documents', 'facture'), ('documents_nets', 'facture'), ('fiduciaire_factures', 'facture'), ('fiduciaire_releves', 'releve'), ('banque_mouvements', 'banque'), ('banque_depenses', 'banque'),
    ('partenaires', 'partenaire'), ('partenaires_prives', 'partenaire'), ('profils', 'equipe'), ('paie_employes', 'equipe'), ('paie_fiches', 'equipe'),
    ('membres', 'equipe'), ('options_journal', 'equipe'), ('journaux_archives', 'equipe'), ('reglages', 'reglage'), ('reglages_historique', 'reglage'), ('entites', 'reglage'), ('organisations', 'reglage')
$$;
revoke all on function carte_gardee() from public, anon, authenticated;

-- La passe sur les textes libres d'une organisation. Rend le nombre de lignes touchées par table.
create or replace function eff_passer(p_org uuid, p_motif text, p_mot text, p_exclure_clients uuid[]) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  r record;
  c text;
  ty text;
  colonnes_ok text[];
  affectations text[];
  tests text[];
  n integer;
  qui text := coalesce(current_setting('request.jwt.claim.sub', true), '');
  jeton text := coalesce(current_setting('request.jwt.claims', true), '');
  sortie jsonb := '{}';
  ajout text;
begin
  if p_motif is null then return sortie; end if;
  for r in select * from carte_effacement() order by rang loop
    if to_regclass('public.' || quote_ident(r.nom_table)) is null then continue; end if;
    affectations := '{}'; tests := '{}';
    foreach c in array r.colonnes loop
      select format_type(atttypid, null) into ty from pg_attribute where attrelid = to_regclass('public.' || quote_ident(r.nom_table)) and attname = c and not attisdropped;
      if ty is null then continue; end if;
      tests := tests || format('x.%I::text ~* $2', c);
      affectations := affectations || format('%I = %s(x.%I, $2, $3)', c, case ty when 'jsonb' then 'eff_json' when 'text[]' then 'eff_liste' else 'eff_texte' end, c);
    end loop;
    if cardinality(tests) = 0 then continue; end if;
    ajout := '(' || filtre_organisation(r.nom_table) || ') and (' || array_to_string(tests, ' or ') || ')' || coalesce(' and (' || r.condition || ')', '')
      || case when r.nom_table = 'clients' then ' and x.id <> all ($4)' else '' end;
    -- Le tri d'une conversation ne se réécrit que sans compte (whatsapp_proteger_classement).
    if r.nom_table = 'whatsapp_conversations' then perform set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claims', '', true); end if;
    if r.sort = 'ligne' then execute format('delete from public.%I x where $3 is not null and $4 is not null and %s', r.nom_table, ajout) using p_org, p_motif, p_mot, p_exclure_clients;
    else execute format('update public.%I x set %s where $4 is not null and %s', r.nom_table, array_to_string(affectations, ', '), ajout) using p_org, p_motif, p_mot, p_exclure_clients;
    end if;
    get diagnostics n = row_count;
    if r.nom_table = 'whatsapp_conversations' then perform set_config('request.jwt.claim.sub', qui, true), set_config('request.jwt.claims', jeton, true); end if;
    if n > 0 then sortie := sortie || jsonb_build_object(r.nom_table, coalesce((sortie ->> r.nom_table)::integer, 0) + n); end if;
  end loop;
  return sortie;
end
$$;
revoke all on function eff_passer(uuid, text, text, uuid[]) from public, anon, authenticated;

-- Le balayage final : le motif, dans TOUTES les colonnes texte et JSON de TOUTES les tables de l'organisation, celles qu'une migration future ajoutera comprises.
create or replace function eff_balayer(p_org uuid, p_motif text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  r record;
  f text;
  n integer;
  sortie jsonb := '{}';
begin
  if p_motif is null then return sortie; end if;
  for r in
    select c.relname::text t, string_agg(format('coalesce(x.%I::text, '''')', a.attname), ' || '' '' || ' order by a.attnum) cols
    from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and c.relname not in ('effacements', 'fichiers_a_effacer')
      and format_type(a.atttypid, null) in ('text', 'jsonb', 'json', 'text[]', 'character varying', 'jsonb[]')
      and not (c.relname = 'agent_fichiers' and a.attname = 'data')  -- contenu du fichier en base64 : rien à y chercher, la ligne part avec son fil
    group by 1 order by 1
  loop
    f := filtre_organisation(r.t);
    if f is null then continue; end if;
    execute format('select count(*) from public.%I x where (%s) and (%s) ~* $2', r.t, f, r.cols) into n using p_org, p_motif;
    if n > 0 then sortie := sortie || jsonb_build_object(r.t, n); end if;
  end loop;
  return sortie;
end
$$;
revoke all on function eff_balayer(uuid, text) from public, anon, authenticated;

-- ---- 5. Le stockage ------------------------------------------------------------------------------------------------------------------------------------------
create or replace function fichier_en_effacement(p_seau text, p_chemin text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from fichiers_a_effacer f where f.seau = p_seau and f.chemin = p_chemin and (f.organisation_id = mon_organisation() or est_plateforme()))
$$;
-- Qui vide la file : l'administration générale de l'organisation, ou l'éditeur (agence partie).
create or replace function peut_vider_fichier(p_seau text, p_chemin text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from fichiers_a_effacer f where f.seau = p_seau and f.chemin = p_chemin
    and ((f.organisation_id = mon_organisation() and est_super_admin()) or est_plateforme()))
$$;
revoke all on function fichier_en_effacement(text, text), peut_vider_fichier(text, text) from public, anon;
grant execute on function fichier_en_effacement(text, text), peut_vider_fichier(text, text) to authenticated;
-- La politique vaut aussi pour un visiteur : sans ce droit, sa lecture du stockage tomberait en erreur au lieu de ne rien rendre. Il reçoit toujours « non ».
grant execute on function fichier_en_effacement(text, text) to anon;

-- L'API du stockage annonce son geste (storage.operation) et relit la ligne qu'elle efface : la lecture n'est ouverte qu'à l'effacement. Toute autre lecture
-- (télécharger, créer un lien signé, lister) d'un fichier de la file est refusée à tout le monde. Sans cette annonce, rien ne se lit ni ne s'efface.
drop policy if exists "effacement : jamais lu" on storage.objects;
create policy "effacement : jamais lu" on storage.objects as restrictive for select to public
  using (not fichier_en_effacement(bucket_id, name) or coalesce(current_setting('storage.operation', true), '') ~ '^(storage\.)?object\.delete(_many)?$');
drop policy if exists "effacement : relire pour effacer" on storage.objects;
create policy "effacement : relire pour effacer" on storage.objects for select to authenticated
  using (coalesce(current_setting('storage.operation', true), '') ~ '^(storage\.)?object\.delete(_many)?$' and peut_vider_fichier(bucket_id, name));
drop policy if exists "effacement : effacer" on storage.objects;
create policy "effacement : effacer" on storage.objects for delete to authenticated using (peut_vider_fichier(bucket_id, name));

-- Les fichiers à effacer maintenant. Ajoute ceux qu'un message reçu pendant un effacement a pu déposer après coup : un fichier du dossier WhatsApp de
-- l'organisation dont la conversation n'existe plus ne peut plus servir à personne.
create or replace function fichiers_a_vider(p_org uuid default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  org uuid := coalesce(p_org, mon_organisation());
begin
  if org is null or not ((org = mon_organisation() and est_super_admin()) or est_plateforme()) then raise exception 'Réservé à l''administration générale' using errcode = '42501'; end if;
  perform set_config('gestion.effacement', 'oui', true);
  insert into fichiers_a_effacer (organisation_id, seau, chemin)
    select org, o.bucket_id, o.name from storage.objects o
    where o.bucket_id = 'whatsapp' and split_part(o.name, '/', 1) = org::text
      and not exists (select 1 from whatsapp_conversations c where c.id::text = split_part(o.name, '/', 2))
    on conflict do nothing;
  perform set_config('gestion.effacement', '', true);
  return (select coalesce(jsonb_agg(jsonb_build_object('seau', f.seau, 'chemin', f.chemin) order by f.essais, f.id), '[]'::jsonb)
    from (select * from fichiers_a_effacer where organisation_id = org order by essais, id limit 500) f);
end
$$;
-- L'écran annonce ce qu'il a effacé ; la base regarde elle-même s'il en reste quelque chose.
create or replace function fichiers_vides(p_fichiers jsonb, p_org uuid default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  org uuid := coalesce(p_org, mon_organisation());
  n integer;
begin
  if org is null or not ((org = mon_organisation() and est_super_admin()) or est_plateforme()) then raise exception 'Réservé à l''administration générale' using errcode = '42501'; end if;
  if jsonb_typeof(p_fichiers) is distinct from 'array' or jsonb_array_length(p_fichiers) > 1000 then raise exception 'Liste de fichiers invalide' using errcode = '22023'; end if;
  perform set_config('gestion.effacement', 'oui', true);
  delete from fichiers_a_effacer f using jsonb_to_recordset(p_fichiers) as x(seau text, chemin text)
    where f.organisation_id = org and f.seau = x.seau and f.chemin = x.chemin
      and not exists (select 1 from storage.objects o where o.bucket_id = f.seau and o.name = f.chemin);
  get diagnostics n = row_count;
  update fichiers_a_effacer f set essais = f.essais + 1 from jsonb_to_recordset(p_fichiers) as x(seau text, chemin text)
    where f.organisation_id = org and f.seau = x.seau and f.chemin = x.chemin;
  perform set_config('gestion.effacement', '', true);
  return jsonb_build_object('effaces', n, 'restent', (select count(*) from fichiers_a_effacer where organisation_id = org));
end
$$;
revoke all on function fichiers_a_vider(uuid), fichiers_vides(jsonb, uuid) from public, anon;
grant execute on function fichiers_a_vider(uuid), fichiers_vides(jsonb, uuid) to authenticated;

-- Une pièce jointe désigne un fichier de SON dossier, rangé sous « entreprise/dossier/ » : sans cela, effacer un dossier pourrait effacer le fichier d'un autre.
-- Posée sur les nouvelles lignes seulement ; l'effacement ignore de son côté un chemin qui n'est pas celui du dossier.
create or replace function controler_chemin_piece() returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if split_part(new.chemin, '/', 1) is distinct from new.entite_id::text or split_part(new.chemin, '/', 2) is distinct from new.dossier_id::text then
    raise exception 'Le fichier n''est pas rangé dans ce dossier' using errcode = '42501';
  end if;
  return new;
end
$$;
revoke all on function controler_chemin_piece() from public, anon, authenticated;
drop trigger if exists controler_chemin_piece on pieces_jointes;
create trigger controler_chemin_piece before insert or update of chemin on pieces_jointes for each row execute function controler_chemin_piece();

-- Une demande du site ne se modifie pas (migration 39 et suivantes), sauf pour en retirer le nom d'une personne effacée. La variable ne suffit pas : il faut aussi
-- tourner dans une fonction de la base (une session connectée a le rôle authenticated ici).
create or replace function demandes_site_figer() returns trigger language plpgsql as $$
begin
  if current_user not in ('authenticated', 'anon') and current_setting('gestion.effacement', true) = 'oui' then return new; end if;
  if (to_jsonb(new) - array['statut', 'dossier_id', 'decision', 'traitee_le', 'traitee_par', 'updated_at']) is distinct from (to_jsonb(old) - array['statut', 'dossier_id', 'decision', 'traitee_le', 'traitee_par', 'updated_at']) then
    raise exception 'Une demande du site ne se modifie pas : seul son traitement change.' using errcode = '42501';
  end if;
  if new.statut <> old.statut then
    new.traitee_le := now();
    new.traitee_par := auth.uid();
  end if;
  return new;
end
$$;

-- ---- 6. Effacer --------------------------------------------------------------------------------------------------------------------------------------------
-- Le travail lui-même, sans contrôle de droits : appelé par effacer_personne (écran) et par rejouer_effacements (maintenance).
-- Rend { refus: code, … } sans rien toucher, ou le compte de ce qui a été fait.
create or replace function effacer_personne_interne(p_org uuid, p_clients uuid[], p_conversations uuid[], p_distincts uuid[], p_demandes uuid[], p_rejeu boolean) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  mot text := case when (select langue from organisations where id = p_org) = 'fr' then '[effacé]' else '[erased]' end;
  nom_vide text := case when (select langue from organisations where id = p_org) = 'fr' then 'Personne effacée' else 'Erased person' end;
  jour date := jour_organisation(p_org);
  cs uuid[] := coalesce(p_clients, '{}');
  vs uuid[] := coalesce(p_conversations, '{}');
  distincts uuid[] := coalesce(p_distincts, '{}');
  ss uuid[] := coalesce(p_demandes, '{}');
  ds uuid[]; dk uuid[]; dt uuid[]; docs_gardes uuid[]; rs uuid[]; fils uuid[]; liees text[];
  noms text[] := '{}'; dits text[] := '{}'; nom_affiche text; seuls text[] := '{}'; tels text[] := '{}'; mails text[] := '{}'; ids_wa text[] := '{}';
  tels_partages text[] := '{}';
  v2 uuid[];
  motifs text[] := '{}';
  motif text; motif_lie text; motif_ids text; motif_seul text;
  r record;
  n integer;
  liste jsonb;
  efface jsonb := '{}'; remplace jsonb := '{}'; garde jsonb := '[]'; reste jsonb := '{}';
  refs_supprimes jsonb; refs_gardes jsonb; entreprises jsonb;
  homonymes integer := 0; noms_publics integer := 0; nom_seul integer := 0; relies integer := 0; fichiers integer := 0;
  qui text; jeton_jwt text;
begin
  if to_regprocedure('public.whatsapp_numero_evenement(text,jsonb)') is null then raise exception 'Effacement indisponible : la migration 233 manque' using errcode = '0A000'; end if;
  -- Un seul effacement à la fois par organisation. Les lignes sont prises dans le même ordre que whatsapp_ranger (la conversation d'abord) : un message entrant
  -- attend, puis ouvre une conversation neuve qui ne contient que lui.
  perform pg_advisory_xact_lock(hashtextextended('effacement:' || p_org::text, 248));

  cs := array(select c.id from clients c join entites e on e.id = c.entite_id where c.id = any (cs) and e.organisation_id = p_org);
  -- Une conversation ou une demande d'une autre organisation ne sert pas à retrouver un numéro dans celle-ci.
  vs := array(select id from whatsapp_conversations where id = any (vs) and organisation_id = p_org);
  ss := array(select s.id from demandes_site s join entites e on e.id = s.entite_id where s.id = any (ss) and e.organisation_id = p_org);
  distincts := array(select distinct x from unnest(distincts) x where x <> all (cs) and x <> all (vs));
  -- Conversations : celles qu'on désigne, celles reliées aux fiches, celles du même numéro, celles que WhatsApp dit être de la même personne.
  for i in 1..6 loop
    tels := array(select distinct regexp_replace(t, '\s', '', 'g') from (
      select telephone t from clients where id = any (cs) union select telephone from whatsapp_conversations where id = any (vs)
      union select telephone from demandes_site where id = any (ss) union select telephone_saisi from demandes_site where id = any (ss)) x where eff_motif_telephone(t) is not null);
    v2 := array(select distinct c.id from whatsapp_conversations c where c.organisation_id = p_org and c.id <> all (distincts) and (c.client_id is null or c.client_id <> all (distincts))
      and (c.id = any (vs) or c.client_id = any (cs) or exists (select 1 from unnest(tels) t where meme_telephone(t, c.telephone))
        or c.meme_client_que = any (vs) or exists (select 1 from whatsapp_conversations o where o.id = any (vs) and o.meme_client_que = c.id))
      -- Numéro partagé avec une fiche gardée : la conversation est aussi la sienne.
      and not exists (select 1 from clients k where k.id = any (distincts) and meme_telephone(k.telephone, c.telephone)));
    exit when v2 @> vs and vs @> v2;
    vs := v2;
  end loop;
  perform 1 from whatsapp_conversations where id = any (vs) order by id for update;
  perform 1 from clients where id = any (cs) order by id for update;
  vs := array(select id from whatsapp_conversations where id = any (vs));
  cs := array(select id from clients where id = any (cs));
  if cardinality(cs) = 0 and cardinality(vs) = 0 and cardinality(ss) = 0 then
    return jsonb_build_object('refus', case when exists (select 1 from whatsapp_conversations where id = any (p_conversations) and organisation_id = p_org) then 'numero_partage' else 'introuvable' end);
  end if;

  nom_affiche := coalesce((select btrim(coalesce(prenom, '') || ' ' || nom) from clients where id = any (cs) order by array_position(p_clients, id) limit 1), (select coalesce(nom, telephone) from whatsapp_conversations where id = any (vs) order by array_position(p_conversations, id) limit 1), '');

  -- Ce qui la désigne : valeurs d'aujourd'hui et anciennes valeurs (journal, corbeille n'y ajoute rien : elle ne garde que des dossiers).
  select array_agg(distinct btrim(m)) filter (where btrim(coalesce(m, '')) <> '') into mails from (
    select email m from clients where id = any (cs)
    union select v from journal j, lateral (values (j.details #>> '{email,avant}'), (j.details #>> '{email,apres}')) x(v) where j.table_name = 'clients' and j.cible = any (cs::text[])) x;
  mails := coalesce(mails, '{}');
  tels := array(select distinct t from (
    select unnest(tels) t
    union select v from journal j, lateral (values (j.details #>> '{telephone,avant}'), (j.details #>> '{telephone,apres}')) x(v) where j.table_name = 'clients' and j.cible = any (cs::text[])) x where eff_motif_telephone(t) is not null);
  ids_wa := array(select distinct bsuid from whatsapp_conversations where id = any (vs) and bsuid is not null);

  -- Fiche ou conversation d'un partenaire : ce n'est pas un client.
  if not p_rejeu then
    select jsonb_agg(distinct coalesce(p.nom, c.nom, c.telephone)) into liste from whatsapp_conversations c left join partenaires p on p.id = c.partenaire_id
      where c.id = any (vs) and (c.partenaire_id is not null or whatsapp_numero_partenaire(p_org, c.telephone));
    if liste is null then
      select jsonb_agg(distinct c.telephone) into liste from clients c where c.id = any (cs) and whatsapp_numero_partenaire(p_org, c.telephone);
    end if;
    if liste is not null then return jsonb_build_object('refus', 'partenaire', 'noms', liste); end if;
  end if;

  -- Les noms : « Prénom Nom » et « Nom Prénom » se cherchent partout ; un mot seul, seulement dans ce qui est relié à la personne.
  for r in select prenom p, nom n from clients where id = any (cs)
    union select null, nom from whatsapp_conversations where id = any (vs) and nom is not null
    union select null, nom from demandes_site where id = any (ss) and nom is not null
    union select null, j.libelle from journal j where j.table_name = 'clients' and j.cible = any (cs::text[]) and btrim(coalesce(j.libelle, '')) <> ''
    union select j.details #>> '{prenom,avant}', coalesce(j.details #>> '{nom,avant}', c.nom) from journal j join clients c on c.id::text = j.cible where j.table_name = 'clients' and c.id = any (cs) and (j.details ? 'prenom' or j.details ? 'nom')
  loop
    if eff_motif_nom(r.p) is not null and eff_motif_nom(r.n) is not null then
      noms := noms || array[btrim(r.p) || ' ' || btrim(r.n), btrim(r.n) || ' ' || btrim(r.p)]; dits := dits || (btrim(r.p) || ' ' || btrim(r.n));
    elsif btrim(coalesce(r.n, '')) ~ '\S\s+\S' and length(btrim(r.n)) >= 5 then
      noms := noms || btrim(r.n); dits := dits || btrim(r.n);
    end if;
    seuls := seuls || array[btrim(r.p), btrim(r.n)];
  end loop;
  noms := array(select distinct x from unnest(noms) x where x is not null and length(x) >= 5 and lower(x) not in (lower(nom_vide)));
  seuls := array(select distinct x from unnest(seuls) x where length(coalesce(x, '')) >= 2 and lower(x) not in (lower(nom_vide)));

  -- Un nom de profil « Koh Lanta » ou une société saisie comme client : le même mot sert à un partenaire, un service, un trajet ou une entreprise. Il ne se retire pas
  -- des textes des autres, sinon leurs lieux et leurs services disparaîtraient.
  n := cardinality(noms);
  noms := array(select x from unnest(noms) x where not exists (
    select 1 from (select p.nom v from partenaires p join entites e on e.id = p.entite_id where e.organisation_id = p_org union all select p.libelle from prestations p join entites e on e.id = p.entite_id where e.organisation_id = p_org
      union all select t.de from trajets t join entites e on e.id = t.entite_id where e.organisation_id = p_org union all select t.vers from trajets t join entites e on e.id = t.entite_id where e.organisation_id = p_org
      union all select nom from entites where organisation_id = p_org union all select nom from organisations where id = p_org) y where y.v ~* eff_motif_nom(x)));
  noms_publics := n - cardinality(noms);

  -- D'autres fiches ou conversations qui peuvent être la même personne : même téléphone, même e-mail, même nom. À trancher par la personne, jamais ici.
  with autres as (
    select c.id, 'client' genre, btrim(coalesce(c.prenom, '') || ' ' || c.nom) nom, e.nom entreprise,
      array_remove(array[
        case when exists (select 1 from unnest(tels) t where meme_telephone(t, c.telephone)) then 'telephone' end,
        case when exists (select 1 from unnest(mails) m where lower(m) = lower(btrim(c.email))) then 'email' end,
        case when exists (select 1 from whatsapp_conversations w where w.id = any (vs) and w.client_id = c.id) then 'conversation' end,
        case when exists (select 1 from unnest(noms) x where btrim(coalesce(c.prenom, '') || ' ' || c.nom) ~* ('^' || eff_motif_nom(x) || '$')) then 'nom' end], null) raisons
    from clients c join entites e on e.id = c.entite_id where e.organisation_id = p_org and c.id <> all (cs)
    union all
    select w.id, 'conversation', coalesce(w.nom, w.telephone, ''), null, array['nom']
    from whatsapp_conversations w where w.organisation_id = p_org and w.id <> all (vs) and (w.client_id is null or (w.client_id <> all (distincts) and w.client_id <> all (cs)))
      and not exists (select 1 from clients k where k.id = any (distincts) and meme_telephone(k.telephone, w.telephone))
      and exists (select 1 from unnest(noms) x where w.nom ~* ('^' || eff_motif_nom(x) || '$')))
  select jsonb_agg(to_jsonb(a) order by a.nom, a.id) filter (where a.id <> all (distincts)), count(*) filter (where a.id = any (distincts) and 'nom' = any (a.raisons)),
    array_agg(a.id) filter (where a.id = any (distincts) and 'telephone' = any (a.raisons))
  into liste, homonymes, v2 from autres a where cardinality(a.raisons) > 0;
  if liste is not null and not p_rejeu then return jsonb_build_object('refus', 'autres_fiches', 'fiches', liste); end if;
  -- Un homonyme déclaré distinct : son nom est aussi le nom d'un autre, il ne se cherche plus dans les textes des autres.
  if homonymes > 0 then noms := '{}'; end if;
  -- Numéro partagé avec une fiche gardée : il reste le numéro de l'autre.
  if cardinality(v2) > 0 then
    tels_partages := array(select t from unnest(tels) t where exists (select 1 from clients c where c.id = any (v2) and meme_telephone(t, c.telephone)));
    tels := array(select t from unnest(tels) t where t <> all (tels_partages));
  end if;
  mails := array(select m from unnest(mails) m where not exists (select 1 from clients c where c.id = any (distincts) and lower(btrim(c.email)) = lower(m)));

  -- Les dossiers.
  ds := array(select id from dossiers where client_id = any (cs) order by id);
  perform 1 from dossiers where id = any (ds) order by id for update;
  if not p_rejeu then
    select jsonb_agg(jsonb_build_object('ref', d.ref, 'fin', f.fin) order by d.ref) into liste
      from dossiers d cross join lateral (select greatest(d.date_retour, d.date_depart, (select max(x.date_service) from reservations x where x.dossier_id = d.id and x.statut <> 'annule')) fin) f
      where d.id = any (ds) and not d.annule and d.sans_suite_le is null and (f.fin >= jour or (f.fin is null and d.accepte_le is not null));
    if liste is not null then return jsonb_build_object('refus', 'en_cours', 'dossiers', liste); end if;
    select jsonb_agg(jsonb_build_object('ref', d.ref, 'reste', case when s.a_rembourser > 0.005 then -s.a_rembourser else s.total - s.recu - s.sur_place end, 'devise', s.devise) order by d.ref) into liste
      from dossiers d join dossiers_resume s on s.dossier_id = d.id
      where d.id = any (ds) and (s.a_rembourser > 0.005 or (not d.annule and d.sans_suite_le is null and (d.a_facture or d.accepte_le is not null) and s.total - s.recu - s.sur_place > 0.005));
    if liste is not null then return jsonb_build_object('refus', 'solde', 'dossiers', liste); end if;
  end if;

  -- Ce qui la désigne sans équivoque, et (motif_lie) tout mot de son nom dans ce qui lui est relié.
  motifs := array(select eff_motif_telephone(t) from unnest(tels) t) || array(select eff_motif_exact(m) from unnest(mails) m)
    || array(select eff_motif_exact(b) from unnest(ids_wa) b) || array(select eff_motif_nom(x) from unnest(noms) x);
  motif := nullif(array_to_string(array(select distinct x from unnest(motifs) x where x is not null order by 1), '|'), '');
  motif_seul := nullif(array_to_string(array(select distinct eff_motif_nom(x) from unnest(seuls) x where eff_motif_nom(x) is not null order by 1), '|'), '');
  motif_lie := nullif(concat_ws('|', motif, motif_seul), '');

  -- Citée dans le voyage en cours d'un autre client (accompagnante) : son nom y sert encore.
  if not p_rejeu and motif is not null then
    select jsonb_agg(distinct d.ref) into liste from dossiers d join entites e on e.id = d.entite_id
      where e.organisation_id = p_org and d.id <> all (ds) and not d.annule and d.sans_suite_le is null
        and greatest(d.date_retour, d.date_depart, (select max(x.date_service) from reservations x where x.dossier_id = d.id and x.statut <> 'annule')) >= jour
        and (concat_ws(' ', d.notes, d.bandeau, d.champs::text) ~* motif
          or exists (select 1 from reservations x where x.dossier_id = d.id and concat_ws(' ', x.libelle, x.lieu_pickup, x.notes, x.details::text, x.champs::text) ~* motif)
          or exists (select 1 from documents x where x.dossier_id = d.id and x.type = 'devis' and x.contenu::text ~* motif));
    if liste is not null then return jsonb_build_object('refus', 'cite_ailleurs', 'dossiers', liste); end if;
  end if;

  -- Demandes du site : celles de ses dossiers, de son numéro ou à son nom exact.
  ss := array(select s.id from demandes_site s join entites e on e.id = s.entite_id where e.organisation_id = p_org
    and (s.id = any (ss) or s.dossier_id = any (ds) or exists (select 1 from unnest(tels) t where meme_telephone(t, s.telephone) or meme_telephone(t, s.telephone_saisi))
      or exists (select 1 from unnest(noms) x where s.nom ~* ('^' || eff_motif_nom(x) || '$'))));

  -- Dossiers à garder : une facture, un paiement, un net payé, une commission reçue ou une facture pour la fiduciaire.
  dk := array(select d.id from dossiers d where d.id = any (ds) and (
    exists (select 1 from documents x where x.dossier_id = d.id and x.type in ('facture', 'facture_locale'))
    or exists (select 1 from paiements x where x.dossier_id = d.id)
    or exists (select 1 from reservations x join reservations_nets y on y.reservation_id = x.id where x.dossier_id = d.id and (coalesce(y.net_paye, 0) <> 0 or coalesce(y.commission_recue, 0) <> 0))
    or exists (select 1 from reservations x join fiduciaire_factures y on y.reservation_id = x.id where x.dossier_id = d.id)));
  dt := array(select distinct (c.ligne ->> 'id')::uuid from corbeille c join entites e on e.id = c.entite_id where e.organisation_id = p_org and c.table_name = 'dossiers' and c.ligne ->> 'client_id' = any (cs::text[]));
  -- La pièce qui justifie un dossier payé : ses factures ou, sans facture, son dernier devis.
  docs_gardes := array(select id from documents where dossier_id = any (dk) and type in ('facture', 'facture_locale'))
    || array(select distinct on (x.dossier_id) x.id from documents x where x.dossier_id = any (dk) and x.type = 'devis'
      and not exists (select 1 from documents y where y.dossier_id = x.dossier_id and y.type in ('facture', 'facture_locale')) order by x.dossier_id, x.date_emission desc, x.created_at desc);
  rs := array(select id from reservations where dossier_id = any (ds));
  fils := array(select a.id from agent_conversations a join entites e on e.id = a.entite_id where e.organisation_id = p_org and (a.dossier_id = any (ds) or a.whatsapp_conversation_id = any (vs)));
  select jsonb_agg(ref order by ref) into refs_supprimes from dossiers where id = any (ds) and id <> all (dk);
  select jsonb_agg(ref order by ref) into refs_gardes from dossiers where id = any (dk);
  select jsonb_agg(distinct e.nom) into entreprises from entites e where e.id in (
    select entite_id from clients where id = any (cs) union select entite_id from dossiers where id = any (ds) union select entite_id from whatsapp_conversations where id = any (vs) union select entite_id from demandes_site where id = any (ss));
  -- Les identifiants par lesquels le journal, les notifications et les copies la désignent.
  liees := array(select distinct x from (select unnest(cs || vs || ss || ds || dt || rs)::text x union select id::text from documents where dossier_id = any (ds) union select id::text from paiements where dossier_id = any (ds)
    union select id::text from taches where dossier_id = any (ds) or whatsapp_conversation_id = any (vs) union select id::text from pieces_jointes where dossier_id = any (ds)
    union select document_id::text from documents_historique where dossier_id = any (ds || dt)
    union select y ->> 'id' from corbeille c, lateral jsonb_array_elements(case jsonb_typeof(c.liees -> 'reservations') when 'array' then c.liees -> 'reservations' else '[]'::jsonb end
      || case jsonb_typeof(c.liees -> 'taches') when 'array' then c.liees -> 'taches' else '[]'::jsonb end) y where c.table_name = 'dossiers' and (c.ligne ->> 'id')::uuid = any (dt)) z where x is not null);
  motif_ids := nullif(array_to_string(array(select x from unnest(liees) x where x ~ '^[0-9a-f-]{36}$'), '|'), '');

  -- « gestion.effacement » : posée seulement par les fonctions de cette migration. Elle ouvre les demandes du site figées et le verrou de l'abonnement (migration
  -- 251) : une agence en lecture seule doit pouvoir répondre à une personne qui demande son effacement.
  perform set_config('gestion.effacement', 'oui', true);

  -- Les fichiers, avant les lignes qui les nomment. Un chemin qui n'est pas celui du dossier n'est jamais suivi.
  insert into fichiers_a_effacer (organisation_id, seau, chemin)
    select distinct p_org, x.s, x.c from (
      select 'pieces' s, p.chemin c from pieces_jointes p where p.dossier_id = any (ds) and split_part(p.chemin, '/', 1) = p.entite_id::text and split_part(p.chemin, '/', 2) = p.dossier_id::text
      union select o.bucket_id, o.name from storage.objects o where o.bucket_id = 'pieces' and split_part(o.name, '/', 2) = any ((ds || dt)::text[]) and split_part(o.name, '/', 1) in (select id::text from entites where organisation_id = p_org)
      union select o.bucket_id, o.name from storage.objects o where o.bucket_id = 'whatsapp' and split_part(o.name, '/', 1) = p_org::text and split_part(o.name, '/', 2) = any (vs::text[])
      union select 'whatsapp', m ->> 'chemin' from whatsapp_messages w, jsonb_array_elements(w.medias) m where w.conversation_id = any (vs) and m ->> 'chemin' like p_org::text || '/' || w.conversation_id::text || '/%'
      union select o.bucket_id, o.name from storage.objects o where o.bucket_id = 'whatsapp-sortant' and split_part(o.name, '/', 1) = p_org::text
        and exists (select 1 from whatsapp_messages w where w.conversation_id = any (vs) and w.medias::text like '%' || o.name || '%')
    ) x where x.c is not null on conflict do nothing;
  get diagnostics fichiers = row_count;

  -- Numéro partagé : la conversation reste à l'autre fiche. Déclarée par une personne connectée (whatsapp_proteger_classement remet le client sans cela).
  qui := coalesce(current_setting('request.jwt.claim.sub', true), ''); jeton_jwt := coalesce(current_setting('request.jwt.claims', true), '');
  if auth.uid() is null then perform set_config('request.jwt.claim.sub', gen_random_uuid()::text, true); end if;
  update whatsapp_conversations w set client_id = (select c.id from clients c where c.id = any (distincts) and c.entite_id = w.entite_id and meme_telephone(c.telephone, w.telephone) limit 1), dossier_id = null
    where w.organisation_id = p_org and w.id <> all (vs) and (w.client_id = any (cs) or w.dossier_id = any (ds));
  get diagnostics relies = row_count;
  perform set_config('request.jwt.claim.sub', qui, true), set_config('request.jwt.claims', jeton_jwt, true);

  -- L'assistant : ses fils, sa mémoire, les fichiers des autres fils qui parlent d'elle.
  delete from agent_fichiers f where f.conversation_id = any (fils) or (motif is not null and f.conversation_id in (
    select a.id from agent_conversations a join entites e on e.id = a.entite_id where e.organisation_id = p_org and (a.titre ~* motif or a.apercu ~* motif or exists (select 1 from agent_messages m where m.conversation_id = a.id and m.contenu::text ~* motif))));
  get diagnostics n = row_count; efface := efface || jsonb_build_object('agent_fichiers', n);
  delete from agent_apprentissages where whatsapp_conversation_id = any (vs) or carte_id in (select id from agent_cartes where conversation_id = any (fils));
  get diagnostics n = row_count; efface := efface || jsonb_build_object('agent_apprentissages', n);
  delete from agent_memoire where client_id = any (cs) or conversation_id = any (fils);
  get diagnostics n = row_count; efface := efface || jsonb_build_object('agent_memoire', n);
  delete from agent_memoire_journal where client_id = any (cs);
  get diagnostics n = row_count; efface := efface || jsonb_build_object('agent_memoire_journal', n);
  select count(*) into n from agent_messages where conversation_id = any (fils); efface := efface || jsonb_build_object('agent_messages', n);
  delete from agent_conversations where id = any (fils);
  get diagnostics n = row_count; efface := efface || jsonb_build_object('agent_conversations', n);

  -- WhatsApp. Les événements bruts d'abord : un événement encore à traiter ne doit pas recréer la conversation avec un ancien message.
  delete from whatsapp_evenements v where v.organisation_id is not distinct from p_org and (v.id in (select evenement_id from whatsapp_messages where conversation_id = any (vs))
    or exists (select 1 from unnest(tels) t where meme_telephone(t, whatsapp_e164(whatsapp_numero_json(v.brut #> '{data,payload,from}'))) or meme_telephone(t, whatsapp_e164(whatsapp_numero_json(v.brut #> '{data,payload,to}'))))
    or exists (select 1 from unnest(ids_wa) b where position(b in v.brut::text) > 0));
  get diagnostics n = row_count; efface := efface || jsonb_build_object('whatsapp_evenements', n);
  -- Événement reçu avant le rattachement des numéros (migration 233) : sans organisation. Le sien seulement s'il vient d'un de ses messages ou d'un numéro de l'agence.
  delete from whatsapp_evenements v where v.organisation_id is null and (v.id in (select evenement_id from whatsapp_messages where conversation_id = any (vs))
    or (exists (select 1 from unnest(tels) t where v.brut::text ~ eff_motif_telephone(t)) and (exists (select 1 from whatsapp_comptes c where c.organisation_id = p_org and c.numero_e164 = whatsapp_numero_evenement(v.type, v.brut))
      or (select count(*) from whatsapp_reglages) <= 1)));
  get diagnostics n = row_count; efface := efface || jsonb_build_object('whatsapp_evenements', (efface ->> 'whatsapp_evenements')::integer + n);
  select count(*) into n from whatsapp_messages where conversation_id = any (vs); efface := efface || jsonb_build_object('whatsapp_messages', n);
  select count(*) into n from whatsapp_notes where conversation_id = any (vs); efface := efface || jsonb_build_object('whatsapp_notes', n);
  select count(*) into n from whatsapp_propositions where conversation_id = any (vs); efface := efface || jsonb_build_object('whatsapp_propositions', n);
  delete from taches where whatsapp_conversation_id = any (vs) or dossier_id = any (ds);
  get diagnostics n = row_count; efface := efface || jsonb_build_object('taches', n);
  delete from notifications_evenements where organisation_id = p_org and (conversation_id = any (vs) or details::text ~ motif_ids);
  get diagnostics n = row_count; efface := efface || jsonb_build_object('notifications_evenements', n);
  delete from whatsapp_conversations where id = any (vs);
  get diagnostics n = row_count; efface := efface || jsonb_build_object('whatsapp_conversations', n);
  delete from demandes_site where id = any (ss);
  get diagnostics n = row_count; efface := efface || jsonb_build_object('demandes_site', n);

  -- Les dossiers sans pièce comptable partent en entier (documents, réservations et pièces jointes avec eux).
  delete from pieces_jointes where dossier_id = any (ds);
  get diagnostics n = row_count; efface := efface || jsonb_build_object('pieces_jointes', n);
  delete from partenaires_notifs_courses where reservation_id = any (rs);
  get diagnostics n = row_count; efface := efface || jsonb_build_object('partenaires_notifs_courses', n);
  select count(*) into n from reservations where dossier_id = any (ds) and dossier_id <> all (dk); efface := efface || jsonb_build_object('reservations', n);
  select count(*) into n from documents where dossier_id = any (ds) and id <> all (docs_gardes); efface := efface || jsonb_build_object('documents', n);
  delete from dossiers where id = any (ds) and id <> all (dk);
  get diagnostics n = row_count; efface := efface || jsonb_build_object('dossiers', n);

  -- Les autres sont réduits à ce que la comptabilité demande.
  if cardinality(dk) > 0 then
    update documents d set contenu = d.contenu || jsonb_build_object('client_fige', (select jsonb_build_object('civilite', c.civilite, 'prenom', c.prenom, 'nom', c.nom, 'adresse', c.adresse) from clients c join dossiers x on x.client_id = c.id where x.id = d.dossier_id))
      where d.id = any (docs_gardes) and not d.contenu ? 'client_fige';
    delete from documents where dossier_id = any (dk) and id <> all (docs_gardes);
    update reservations rv set lieu_pickup = '', notes = '', champs = '{}', libelle = eff_texte(rv.libelle, motif_lie, mot), reference_partenaire = eff_texte(rv.reference_partenaire, motif_lie, mot),
      details = coalesce((select jsonb_object_agg(k, v) from jsonb_each(rv.details) x(k, v) where k in ('jours', 'lignes_ids', 'options', 'personnes_du_dossier')), '{}'::jsonb)
      where rv.dossier_id = any (dk);
    get diagnostics n = row_count; remplace := remplace || jsonb_build_object('reservations', n);
    update paiements set note = null where dossier_id = any (dk) and note is not null;
    get diagnostics n = row_count; remplace := remplace || jsonb_build_object('paiements', n);
    update dossiers set notes = null, bandeau = null, champs = '{}', sans_suite_motif = null where id = any (dk);
    get diagnostics n = row_count; remplace := remplace || jsonb_build_object('dossiers', n);
    garde := garde || jsonb_build_object('quoi', 'dossiers', 'n', cardinality(dk), 'raison', 'comptabilite');
    garde := garde || jsonb_build_object('quoi', 'documents', 'n', cardinality(docs_gardes), 'raison', 'facture');
    select count(*) into n from paiements where dossier_id = any (dk);
    if n > 0 then garde := garde || jsonb_build_object('quoi', 'paiements', 'n', n, 'raison', 'comptabilite'); end if;
  end if;

  -- Les copies : corbeille, historique des documents, imports, coordonnées bancaires apprises.
  delete from documents_historique where dossier_id = any (ds || dt);
  get diagnostics n = row_count; efface := efface || jsonb_build_object('documents_historique', n);
  delete from documents_nets_corbeille where document_id::text = any (liees);
  delete from corbeille where table_name = 'dossiers' and entite_id in (select id from entites where organisation_id = p_org) and ((ligne ->> 'id')::uuid = any (ds || dt) or ligne ->> 'client_id' = any (cs::text[]));
  get diagnostics n = row_count; efface := efface || jsonb_build_object('corbeille', n);
  delete from banque_contreparties where organisation_id = p_org and client_id = any (cs);
  get diagnostics n = row_count; efface := efface || jsonb_build_object('banque_contreparties', n);
  update imports_lignes set valeurs = '{}', raison = '', cle = md5(gen_random_uuid()::text), cible_id = null, statut = case statut when 'cree' then 'retiree' else statut end where cible_id = any (cs);
  get diagnostics n = row_count; remplace := remplace || jsonb_build_object('imports_lignes', n);

  -- La fiche : effacée, ou réduite à un numéro quand un dossier comptable la désigne encore.
  update clients c set civilite = null, prenom = null, nom = nom_vide || ' ' || left(c.id::text, 8), adresse = null, telephone = null, email = null, notes = null, champs = '{}'
    where c.id = any (cs) and exists (select 1 from dossiers d where d.client_id = c.id);
  get diagnostics n = row_count; remplace := remplace || jsonb_build_object('clients', n);
  delete from clients c where c.id = any (cs) and not exists (select 1 from dossiers d where d.client_id = c.id);
  get diagnostics n = row_count; efface := efface || jsonb_build_object('clients', n);

  -- Les textes des autres : seuls son nom complet et ses coordonnées en partent.
  remplace := (select jsonb_object_agg(k, v) from (select k, sum(v::integer) v from (select * from jsonb_each_text(remplace) union all select * from jsonb_each_text(eff_passer(p_org, motif, mot, cs))) x(k, v) group by k) y);
  if motif_ids is not null then
    delete from notifications where organisation_id = p_org and concat_ws(' ', lien, donnees::text, cle_unique, cle_groupe) ~ motif_ids;
    get diagnostics n = row_count; efface := efface || jsonb_build_object('notifications', n);
  end if;
  -- Le journal en dernier : les lignes que cet effacement vient d'écrire y passent aussi.
  update journal j set
      libelle = case when j.table_name in ('dossiers', 'documents', 'paiements') then eff_texte(j.libelle, motif_lie, mot) when j.table_name = 'reservations_nets' then eff_texte(j.libelle, motif_lie, mot) else mot end,
      details = eff_details(j.details)
    where j.cible = any (liees) and (j.entite_id in (select id from entites where organisation_id = p_org) or j.organisation_id = p_org);
  get diagnostics n = row_count; remplace := remplace || jsonb_build_object('journal', coalesce((remplace ->> 'journal')::integer, 0) + n);

  -- Le contrôle : tout relire. Ce qui reste est soit gardé pour une raison connue, soit signalé.
  for r in select k, v::integer v, (select raison from carte_gardee() g where g.nom_table = k) raison from jsonb_each_text(eff_balayer(p_org, motif)) x(k, v) loop
    if r.raison is null then reste := reste || jsonb_build_object(r.k, r.v);
    elsif r.k <> 'documents' then garde := garde || jsonb_build_object('quoi', r.k, 'n', r.v, 'raison', r.raison);
    else
      -- Un devis d'un autre qui la citerait encore est un oubli ; sa facture émise ne se réécrit pas.
      select count(*) into n from documents x join entites e on e.id = x.entite_id where e.organisation_id = p_org and x.id <> all (docs_gardes) and x.type = 'devis' and not x.contenu ? 'client_fige' and x.contenu::text ~* motif;
      if n > 0 then reste := reste || jsonb_build_object('documents', n); end if;
      select count(*) into n from documents x join entites e on e.id = x.entite_id where e.organisation_id = p_org and x.id <> all (docs_gardes) and x.type <> 'devis' and x.contenu::text ~* motif;
      if n > 0 then garde := garde || jsonb_build_object('quoi', 'documents_autres', 'n', n, 'raison', 'facture'); end if;
    end if;
  end loop;
  -- Un nom d'un seul mot ne se cherche pas dans les textes des autres (trop de faux) : dire combien de lignes sont à relire.
  if motif is null or cardinality(noms) = 0 then
    select coalesce(sum(v::integer), 0) into nom_seul from jsonb_each_text(eff_balayer(p_org, motif_seul)) x(k, v) where k in ('taches', 'clients', 'dossiers', 'agent_messages', 'whatsapp_messages', 'whatsapp_notes', 'agent_memoire');
  end if;

  return jsonb_strip_nulls(jsonb_build_object(
    'nom', nom_affiche, 'entreprises', coalesce(entreprises, '[]'::jsonb), 'dossiers_effaces', coalesce(refs_supprimes, '[]'::jsonb), 'dossiers_gardes', coalesce(refs_gardes, '[]'::jsonb),
    'efface', (select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) from jsonb_each(efface) x(k, v) where v <> '0'::jsonb),
    'remplace', (select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) from jsonb_each(remplace) x(k, v) where v <> '0'::jsonb),
    'garde', garde, 'reste', reste, 'fichiers', fichiers, 'homonymes', homonymes, 'nom_public', noms_publics > 0, 'cherches', to_jsonb(array(select distinct x from unnest(array(select d from unnest(dits) d where d = any (noms)) || mails || tels) x order by 1)), 'numeros_partages', cardinality(tels_partages), 'conversations_gardees', relies, 'nom_seul', nom_seul,
    'cibles', to_jsonb(array(select x from unnest(cs || vs || ss) x order by 1)), 'distincts', to_jsonb(distincts), '_tels', to_jsonb(tels || tels_partages), '_mails', to_jsonb(mails)));
end
$$;
revoke all on function effacer_personne_interne(uuid, uuid[], uuid[], uuid[], uuid[], boolean) from public, anon, authenticated;

-- Écrire au registre, sans rien qui désigne la personne hors de la base.
create or replace function noter_effacement(p_org uuid, p_genre text, p_bilan jsonb) returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v effacements;
begin
  insert into effacements (organisation_id, genre, fait_par, cibles, distincts, perimetre)
    values (p_org, p_genre, auth.uid(), array(select jsonb_array_elements_text(coalesce(p_bilan -> 'cibles', '[]'::jsonb))::uuid), array(select jsonb_array_elements_text(coalesce(p_bilan -> 'distincts', '[]'::jsonb))::uuid),
      jsonb_build_object('efface', coalesce(p_bilan -> 'efface', '{}'::jsonb), 'remplace', coalesce(p_bilan -> 'remplace', '{}'::jsonb), 'fichiers', coalesce(p_bilan -> 'fichiers', '0'::jsonb)))
    returning * into v;
  update effacements set empreintes = array(select eff_empreinte(v.sel, 't' || right(regexp_replace(t, '[^0-9]', '', 'g'), 9)) from jsonb_array_elements_text(coalesce(p_bilan -> '_tels', '[]'::jsonb)) t)
      || array(select eff_empreinte(v.sel, 'm' || lower(btrim(m))) from jsonb_array_elements_text(coalesce(p_bilan -> '_mails', '[]'::jsonb)) m) where id = v.id;
  return v.id;
end
$$;
revoke all on function noter_effacement(uuid, text, jsonb) from public, anon, authenticated;

create or replace function effacer_personne(p_clients uuid[], p_conversations uuid[] default '{}', p_distincts uuid[] default '{}', p_essai boolean default true, p_jeton text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  org uuid := mon_organisation();
  b jsonb;
  jeton text;
  recu uuid;
begin
  if org is null or not est_super_admin() then raise exception 'Réservé à l''administration générale' using errcode = '42501'; end if;
  if cardinality(coalesce(p_clients, '{}')) + cardinality(coalesce(p_conversations, '{}')) not between 1 and 20 or cardinality(coalesce(p_distincts, '{}')) > 200 then raise exception 'Une personne à la fois' using errcode = '22023'; end if;
  begin
    b := effacer_personne_interne(org, p_clients, p_conversations, p_distincts, '{}', false);
    if b ->> 'refus' = 'introuvable' then raise exception 'Personne introuvable dans votre agence' using errcode = '42501'; end if;
    -- Un refus ne touche rien (les contrôles passent avant la première écriture). L'exception le garantit même si un contrôle futur arrivait trop tard.
    if b ? 'refus' then raise exception 'refus' using errcode = 'GE250'; end if;
    jeton := md5((b - 'nom' - 'cherches')::text);
    -- L'essai a tout fait : il s'annule ici et ne garde que le compte.
    if coalesce(p_essai, true) then raise exception 'essai' using errcode = 'GE248'; end if;
    if p_jeton is distinct from jeton then raise exception 'perime' using errcode = 'GE249'; end if;
    recu := noter_effacement(org, 'personne', b);
    insert into journal (organisation_id, user_id, table_name, action, cible, libelle, details) values (org, auth.uid(), 'effacements', 'delete', recu::text, '', jsonb_build_object('lignes', (select coalesce(sum(v::integer), 0) from jsonb_each_text(b -> 'efface') x(k, v)), 'fichiers', b -> 'fichiers'));
  exception
    when sqlstate 'GE248' then return (b - '_tels' - '_mails' - 'cibles' - 'distincts') || jsonb_build_object('essai', true, 'jeton', jeton);
    when sqlstate 'GE249' then return jsonb_build_object('refus', 'perime');
    when sqlstate 'GE250' then return b;
  end;
  perform set_config('gestion.effacement', '', true);
  return (b - '_tels' - '_mails' - 'cibles' - 'distincts' - 'nom' - 'cherches') || jsonb_build_object('essai', false, 'recu', recu, 'fait_le', now());
end
$$;
revoke all on function effacer_personne(uuid[], uuid[], uuid[], boolean, text) from public, anon;
grant execute on function effacer_personne(uuid[], uuid[], uuid[], boolean, text) to authenticated;

-- Le registre de l'organisation, pour son administration générale : date, portée, comptes. Ni identifiants ni empreintes.
create or replace function effacements_faits(p_org uuid default null) returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if mon_organisation() is null or not est_super_admin() or coalesce(p_org, mon_organisation()) <> mon_organisation() then raise exception 'Réservé à l''administration générale' using errcode = '42501'; end if;
  return jsonb_build_object(
    'effacements', (select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'genre', e.genre, 'fait_le', e.fait_le, 'fait_par', e.fait_par, 'perimetre', e.perimetre, 'rejoue_le', e.rejoue_le) order by e.fait_le desc), '[]'::jsonb)
      from (select * from effacements where organisation_id = mon_organisation() order by fait_le desc limit 100) e),
    'fichiers_en_attente', (select count(*) from fichiers_a_effacer where organisation_id = mon_organisation()));
end
$$;
revoke all on function effacements_faits(uuid) from public, anon;
grant execute on function effacements_faits(uuid) to authenticated;

-- ---- 7. Après la restauration d'une sauvegarde ----------------------------------------------------------------------------------------------------------------
-- Le registre sort en JSON (registre_effacements) et revient en paramètre : celui de la base restaurée est aussi vieux que la sauvegarde.
create or replace function registre_effacements() returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(to_jsonb(e) order by e.fait_le, e.id), '[]'::jsonb) from effacements e
$$;
create or replace function rejouer_effacements(p_registre jsonb default '[]') returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  e effacements;
  c uuid[]; v uuid[]; s uuid[];
  b jsonb;
  faits integer := 0; vus integer := 0;
  reste jsonb := '{}';
begin
  if jsonb_typeof(coalesce(p_registre, '[]'::jsonb)) <> 'array' then raise exception 'Registre attendu : la liste rendue par registre_effacements()' using errcode = '22023'; end if;
  insert into effacements select * from jsonb_populate_recordset(null::effacements, coalesce(p_registre, '[]'::jsonb)) on conflict (id) do nothing;
  for e in select * from effacements order by fait_le, id loop
    vus := vus + 1;
    if not exists (select 1 from organisations where id = e.organisation_id) then continue; end if;
    if e.genre = 'organisation' then
      if to_regprocedure('public.effacer_organisation_interne(uuid)') is null then raise exception 'migration 249 absente : effacement d''une organisation non rejoué'; end if;
      execute 'select effacer_organisation_interne($1)' using e.organisation_id;
    else
      c := array(select x.id from clients x join entites n on n.id = x.entite_id where n.organisation_id = e.organisation_id and x.id <> all (e.distincts) and (x.id = any (e.cibles)
        or eff_empreinte(e.sel, 't' || right(regexp_replace(x.telephone, '[^0-9]', '', 'g'), 9)) = any (e.empreintes) or eff_empreinte(e.sel, 'm' || lower(btrim(x.email))) = any (e.empreintes)));
      -- Une fiche déjà réduite (elle garde un dossier comptable) n'a plus rien à effacer.
      c := array(select x.id from clients x where x.id = any (c) and not (x.telephone is null and x.email is null and x.prenom is null and x.nom in ('Personne effacée ' || left(x.id::text, 8), 'Erased person ' || left(x.id::text, 8))));
      v := array(select x.id from whatsapp_conversations x where x.organisation_id = e.organisation_id and x.id <> all (e.distincts) and (x.client_id is null or x.client_id <> all (e.distincts))
        and (x.id = any (e.cibles) or (eff_empreinte(e.sel, 't' || right(regexp_replace(x.telephone, '[^0-9]', '', 'g'), 9)) = any (e.empreintes) and coalesce(x.dernier_message_le, x.created_at) <= e.fait_le)));
      s := array(select x.id from demandes_site x join entites n on n.id = x.entite_id where n.organisation_id = e.organisation_id and (x.id = any (e.cibles)
        or (x.created_at <= e.fait_le and eff_empreinte(e.sel, 't' || right(regexp_replace(coalesce(x.telephone, x.telephone_saisi), '[^0-9]', '', 'g'), 9)) = any (e.empreintes))));
      if cardinality(c || v || s) = 0 then continue; end if;
      b := effacer_personne_interne(e.organisation_id, c, v, e.distincts, s, true);
      if b ? 'refus' then raise exception 'effacement % non rejoué : %', e.id, b ->> 'refus'; end if;
      if b -> 'reste' <> '{}'::jsonb then reste := reste || jsonb_build_object(e.id::text, b -> 'reste'); end if;
    end if;
    update effacements set rejoue_le = now() where id = e.id;
    faits := faits + 1;
  end loop;
  perform set_config('gestion.effacement', '', true);
  return jsonb_build_object('registre', vus, 'rejoues', faits, 'reste', reste, 'fichiers_en_attente', (select count(*) from fichiers_a_effacer));
end
$$;
revoke all on function registre_effacements(), rejouer_effacements(jsonb) from public, anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function registre_effacements(), rejouer_effacements(jsonb) to service_role;
    grant select on effacements, fichiers_a_effacer to service_role;
  end if;
end
$$;

commit;
