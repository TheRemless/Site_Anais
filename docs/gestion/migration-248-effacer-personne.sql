-- Gestion : migration 248, effacer une personne (client ou contact WhatsApp), file des fichiers à effacer, registre des effacements.
-- Retour en arrière : retour-248-effacer-personne.sql. Idempotente. N'efface et ne modifie aucune ligne quand on la joue.
-- Contrôle : verif-effacement.mjs (la carte des données personnelles est dans donnees-personnelles.json, vérifiée contre le schéma réel).
--
--   * effacer_personne(clients, conversations, distincts, essai, jeton, noms, saisi) : l'administration générale seule, dans son organisation. Toujours en deux
--     temps. « essai » fait TOUT l'effacement puis l'annule et rend le compte exact avec un jeton ; l'exécution refait le même compte et s'annule
--     d'elle-même si le jeton ne correspond plus (un message vient d'arriver, une fiche a changé) ;
--   * ce que la comptabilité oblige à garder (facture émise, paiement, net payé) reste : le dossier est vidé de ses textes, la fiche devient
--     « Personne effacée », la facture garde le nom et l'adresse imprimés dessus (contenu.client_fige) ;
--   * le journal garde ses événements, sans nom ni téléphone ;
--   * les fichiers du stockage ne s'effacent pas en SQL (storage.protect_delete) : ils entrent dans fichiers_a_effacer. Dès ce moment aucune session ne les
--     lit ni ne crée de lien (politique restrictive). L'écran de l'administration les efface par l'API du stockage, puis fichiers_vides() le vérifie ;
--   * un contrôle final, écrit autrement que la passe, relit toute la base. S'il trouve encore la personne hors de ce qui est gardé exprès, rien ne s'efface ;
--   * effacements : le registre, sans nom, coordonnées ni empreinte (identifiants internes et comptes). rejouer_effacements() refait ces effacements après la
--     restauration d'une sauvegarde plus ancienne, par identifiant et jamais sur ce qui est arrivé depuis, à blanc d'abord. Fermée aux comptes.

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
  cibles uuid[] not null default '{}',      -- fiches (déjà supprimées comprises), conversations et demandes effacées
  distincts uuid[] not null default '{}',   -- fiches déclarées « une autre personne »
  noms_de uuid[] not null default '{}',     -- conversations, demandes et anciennes fiches dont le nom a été confirmé pour toute l'agence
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
-- Les motifs sont construits à partir des valeurs de la fiche, caractère par caractère : rien de saisi n'est interprété comme une expression. Chaque lettre porte
-- ses deux casses et ses accents, composés ou non (les noms de fichiers du Mac écrivent « e » puis l'accent). Les espaces insécables sont nommées : [[:space:]] ne les prend pas partout.
create or replace function eff_motif_lettres(p text) returns text language plpgsql immutable set search_path = public, pg_temp as $$
declare
  t text := btrim(regexp_replace(normalize(coalesce(p, ''), NFC), '\s+', ' ', 'g'));
  c text;
  sortie text := '';
  sep constant text := '[[:space:]\u00a0\u2007\u2009\u202f''’.,;/_‐‑‒–—―−-]+';
  classes constant text[] := array['aàáâãäåāăąAÀÁÂÃÄÅĀĂĄ', 'cçćčCÇĆČ', 'dďđDĎĐ', 'eèéêëēėęěEÈÉÊËĒĖĘĚ', 'gğGĞ', 'iìíîïīįıIÌÍÎÏĪĮİ', 'lłLŁ', 'nñńňNÑŃŇ', 'oòóôõöøōőOÒÓÔÕÖØŌŐ', 'rřRŘ', 'sśšşșSŚŠŞȘ', 'tťţțTŤŢȚ', 'uùúûüūůűUÙÚÛÜŪŮŰ', 'yýÿYÝŸ', 'zźżžZŹŻŽ'];
  k text;
  vu boolean;
begin
  if length(t) < 2 then return null; end if;
  foreach c in array string_to_array(t, null) loop
    vu := false;
    foreach k in array classes loop
      if position(c in k) > 0 then sortie := sortie || '[' || k || '][̀-ͯ]*'; vu := true; exit; end if;
    end loop;
    if vu then continue; end if;
    if c ~ '[[:space:]\u00a0\u2007\u2009\u202f''’.,;/_‐‑‒–—―−-]' then sortie := sortie || sep;
    elsif c ~ '[A-Za-z]' then sortie := sortie || '[' || lower(c) || upper(c) || '][̀-ͯ]*';
    elsif ascii(c) > 127 then sortie := sortie || '(?:[' || lower(c) || upper(c) || ']|' || normalize(c, NFD) || ')';
    elsif c ~ '[0-9]' then sortie := sortie || c;
    else sortie := sortie || '\' || c;
    end if;
  end loop;
  return replace(sortie, sep || sep, sep);
end
$$;
-- Un nom en écriture latine s'arrête aux lettres voisines. En thaï ou en chinois, les mots se touchent : pas de frontière.
create or replace function eff_borner(p_motif text, p_nom text) returns text language sql immutable set search_path = public, pg_temp as $$
  select case when p_motif is null then null when p_nom ~ '[A-Za-zÀ-ž]' then '(?<![[:alnum:]À-ž])' || p_motif || '(?![[:alnum:]À-ž̀-ͯ])' else p_motif end
$$;
create or replace function eff_motif_nom(p text) returns text language sql immutable set search_path = public, pg_temp as $$
  select eff_borner(eff_motif_lettres(p), p)
$$;
-- Prénom et nom, avec jusqu'à deux autres prénoms entre les deux (« Zélie Marie Quartefeuille »), jamais par-dessus un mot de liaison (« Zélie et Marc »).
create or replace function eff_motif_personne(p_prenom text, p_nom text) returns text language sql immutable set search_path = public, pg_temp as $$
  select eff_borner(eff_motif_lettres(p_prenom) || '(?:[[:space:]\u00a0\u2007\u2009\u202f''’.,;/_‐‑‒–—―−-]+|(?:[[:space:]\u00a0\u2007\u2009\u202f._‐‑-]{1,2}(?!' || eff_motif_lettres(p_nom) || '|(?:[Ee][Tt]?|[Aa][Nn][Dd]|[Uu][Nn][Dd]|[Yy]|[Oo][UuRr]?|[Cc][Oo][Nn]|[Ww][Ii][Tt][Hh]|[Aa][Vv][Ee][Cc]|[Mm][Ii][Tt])[[:space:]\u00a0\u2007\u2009\u202f._-])'
    || '[A-ZÀ-Þ][[:alpha:]À-ž\u0300-\u036f]*){1,2}[[:space:]\u00a0\u2007\u2009\u202f._‐‑-]{1,2})' || eff_motif_lettres(p_nom), p_prenom || p_nom)
$$;

-- Un téléphone sous toutes ses formes : +41 79 …, 0041…, 079…, avec ou sans séparateurs. Les 9 derniers chiffres font foi (meme_telephone).
create or replace function eff_motif_telephone(p text) returns text language plpgsql immutable set search_path = public, pg_temp as $$
declare
  n text := regexp_replace(coalesce(p, ''), '[^0-9]', '', 'g');
  s constant text := '[[:space:]\u00a0\u2007\u2009\u202f()._/‐‑‒–—―−-]{0,3}';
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
  -- Un indicatif absent de la fiche : écrit avec + ou 00, ou collé au numéro.
  return '(?<![0-9])(?:(?:\+|00)' || s || '[0-9]{1,3}' || s || '|[1-9][0-9]{0,2}|(?:\+|00|0)' || s || ')?' || pre || '(?:\(?0\)?' || s || ')?' || array_to_string(string_to_array(noyau, null), s) || '(?![0-9])';
end
$$;

create or replace function eff_motif_exact(p text) returns text language sql immutable set search_path = public, pg_temp as $$
  select case when length(btrim(coalesce(p, ''))) >= 5 then '(?<![[:alnum:]._+-])' || (select string_agg(case when c ~ '[[:alpha:]]' then '[' || lower(c) || upper(c) || ']' when c ~ '[0-9@_-]' then c else '\' || c end, '' order by n) from unnest(string_to_array(btrim(p), null)) with ordinality x(c, n)) || '(?![[:alnum:]_-])' end
$$;

-- Le texte d'un JSON écrit « \n » pour un retour à la ligne : ce « n » collerait au mot suivant et le nom ne serait plus reconnu.
create or replace function eff_plat(p text) returns text language sql immutable set search_path = public, pg_temp as $$
  select case when position('\' in p) > 0 then regexp_replace(p, '\\(u[0-9a-fA-F]{4}|[nrtbf"\\/])', ' ', 'g') else p end
$$;

-- Remplacer dans un texte. Jamais plus long que l'original : les limites de longueur des colonnes tiennent.
create or replace function eff_texte(p text, p_motif text, p_mot text) returns text language sql immutable set search_path = public, pg_temp as $$
  select case when p is null or p_motif is null or p !~ p_motif then p
    when length(regexp_replace(p, p_motif, p_mot, 'g')) <= length(p) then regexp_replace(p, p_motif, p_mot, 'g')
    else regexp_replace(p, p_motif, '…', 'g') end
$$;

-- p_prenoms et p_noms : un objet qui range le prénom et le nom dans deux champs ({"prenom": …, "nom": …}) est vidé des deux.
create or replace function eff_json(p jsonb, p_motif text, p_mot text, p_prenoms text default null, p_noms text default null) returns jsonb language plpgsql immutable set search_path = public, pg_temp as $$
declare
  paire boolean;
begin
  if p is null then return p; end if;
  case jsonb_typeof(p)
    when 'string' then return to_jsonb(eff_texte(p #>> '{}', p_motif, p_mot));
    when 'number' then return case when (p #>> '{}') ~ p_motif then to_jsonb(p_mot) else p end;
    when 'array' then return coalesce((select jsonb_agg(eff_json(e, p_motif, p_mot, p_prenoms, p_noms) order by n) from jsonb_array_elements(p) with ordinality x(e, n)), '[]'::jsonb);
    when 'object' then
      paire := p_prenoms is not null and p_noms is not null and (select bool_or((v #>> '{}') ~ ('^\s*(?:' || p_prenoms || ')\s*$')) and bool_or((v #>> '{}') ~ ('^\s*(?:' || p_noms || ')\s*$')) from jsonb_each(p) x(k, v) where jsonb_typeof(v) = 'string');
      return coalesce((select jsonb_object_agg(eff_texte(k, p_motif, p_mot), case when paire and jsonb_typeof(v) = 'string' and (v #>> '{}') ~ ('^\s*(?:' || p_prenoms || '|' || p_noms || ')\s*$') then to_jsonb(p_mot) else eff_json(v, p_motif, p_mot, p_prenoms, p_noms) end) from jsonb_each(p) x(k, v)), '{}'::jsonb);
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

-- Le même travail, autrement, pour le contrôle final : accents, casse, échappements (sans eff_plat) et séparateurs disparaissent avant la comparaison.
create or replace function eff_fondre(p text) returns text language sql immutable set search_path = public, pg_temp as $$
  select lower(translate(regexp_replace(normalize(regexp_replace(coalesce(p, ''), '\\(?:u[0-9a-fA-F]{4}|.)', ' ', 'g'), NFKD), '[̀-ͯ]+', '', 'g'), 'ØøŁłĐđı', 'OoLlDdi'))
$$;
create or replace function eff_mots(p text) returns text language sql immutable set search_path = public, pg_temp as $$
  select btrim(regexp_replace(eff_fondre(p), '[^[:alnum:]]+', ' ', 'g'))
$$;
-- Un premier tri, large et rapide : sans lui, les motifs ci-dessus liraient chaque caractère de la base et l'aperçu dépasserait la durée d'un appel. Pour chaque nom
-- ou adresse, le début de son mot le plus long, où toute lettre accentuée vaut n'importe quelle lettre ; pour un téléphone, ses quatre derniers chiffres avec
-- n'importe quoi entre eux. Une ligne qui n'a rien de tout cela ne peut pas la citer ; une ligne qui l'a passe aux motifs.
create or replace function eff_crible(p_mots text[], p_tels text[]) returns text language sql immutable set search_path = public, pg_temp as $$
  select nullif(array_to_string(
    array(select distinct (select string_agg(case when c ~ '[a-z]' then '[' || c || upper(c) || '\u0080-￿]' when c ~ '[0-9]' then c else '[\u0080-￿]' end, '[̀-ͯ]*' order by n) from unnest(string_to_array(left(m, 8), null)) with ordinality l(c, n))
      from unnest(p_mots) x, lateral (select w m from unnest(string_to_array(eff_mots(x), ' ')) w order by length(w) desc, w limit 1) y where length(m) > 1)
    || array(select distinct array_to_string(string_to_array(right(d, 4), null), '[^0-9A-Za-z]*') from unnest(p_tels) x, lateral (select regexp_replace(x, '[^0-9]', '', 'g') d) y where length(d) >= 7), '|'), '')
$$;
-- Ce qu'on montre autour du mot trouvé : assez pour reconnaître la phrase, pas plus.
create or replace function eff_extrait(p text, p_motif text) returns text language sql immutable set search_path = public, pg_temp as $$
  select btrim(regexp_replace(substring(y.t from greatest(1, position(m in y.t) - 40) for length(m) + 80), '[[:space:]\u00a0\u2007\u2009\u202f"{}\[\]]+', ' ', 'g'))
  from (select eff_plat(p) t) y, lateral (select (regexp_match(y.t, '(' || p_motif || ')'))[1] m) z where m is not null
$$;
revoke all on function eff_motif_lettres(text), eff_borner(text, text), eff_motif_nom(text), eff_motif_personne(text, text), eff_motif_telephone(text), eff_motif_exact(text), eff_plat(text), eff_texte(text, text, text),
  eff_json(jsonb, text, text, text, text), eff_liste(text[], text, text), eff_details(jsonb), eff_fondre(text), eff_mots(text), eff_crible(text[], text[]), eff_extrait(text, text) from public, anon, authenticated;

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
    (41, 'banque_rapprochements', array['libelle', 'raison', 'apprendre'], 'mots', null),
    (42, 'partenaires_notifs_courses', array['apercu', 'apercu_envoye'], 'mots', null),
    (60, 'notifications', array['titre', 'corps', 'donnees', 'lien', 'titre_push', 'corps_push', 'cle_unique', 'cle_groupe'], 'ligne', null),
    (61, 'notifications_evenements', array['details'], 'ligne', null),
    (62, 'documents_historique', array['ligne'], 'mots', null),
    (63, 'corbeille', array['ligne', 'liees'], 'mots', null),
    (64, 'journal', array['libelle', 'details'], 'mots', null)
$$;
revoke all on function carte_effacement() from public, anon, authenticated;

-- Ce qui reste volontairement, avec la raison dite à l'écran. « colonnes » vide : toute la table.
create or replace function carte_gardee() returns table (nom_table text, raison text, colonnes text[]) language sql immutable set search_path = public, pg_temp as $$
  values ('documents', 'facture', null::text[]), ('documents_nets', 'facture', null), ('fiduciaire_factures', 'facture', null), ('fiduciaire_releves', 'releve', null), ('banque_mouvements', 'banque', null), ('banque_depenses', 'banque', null),
    ('partenaires', 'partenaire', null), ('partenaires_prives', 'partenaire', null), ('profils', 'equipe', null), ('paie_employes', 'equipe', null), ('paie_fiches', 'equipe', null),
    ('membres', 'equipe', null), ('options_journal', 'equipe', null), ('journaux_archives', 'equipe', null), ('reglages', 'reglage', null), ('reglages_historique', 'reglage', null), ('entites', 'reglage', null), ('organisations', 'reglage', null),
    -- Le fichier d'un autre dossier porte son nom : seul le nom affiché se corrige, l'adresse du fichier ne change pas sans le recopier.
    ('pieces_jointes', 'fichier', array['chemin'])
$$;
revoke all on function carte_gardee() from public, anon, authenticated;

-- La date d'arrivée d'une ligne, pour ne jamais toucher, au rejeu, ce qui est venu après l'effacement.
-- Les lignes que cet effacement écrit lui-même (journal, copies) y passent aussi. Rend la condition à ajouter (p_param : le numéro du paramètre qui porte la date), vide pour une table sans date.
create or replace function eff_avant(p_table text, p_param text) returns text language sql stable set search_path = public, pg_temp as $$
  select coalesce((select format(' and (%s is null or x.%I <= %s or x.%I >= now())', p_param, a.attname, p_param, a.attname) from unnest(array['created_at', 'cree_le', 'recu_le', 'envoye_le', 'propose_le', 'archive_le', 'supprime_le', 'le']) with ordinality d(n, r)
    join pg_attribute a on a.attrelid = to_regclass('public.' || quote_ident(p_table)) and a.attname = d.n and not a.attisdropped order by d.r limit 1), '')
$$;
-- Ce que l'administration générale lit déjà à l'écran. Les fils de l'assistant et les brouillons d'un collègue n'en font pas partie : un compte, jamais un extrait.
create or replace function eff_montrable(p_table text) returns boolean language sql immutable set search_path = public, pg_temp as $$
  select p_table in ('clients', 'dossiers', 'reservations', 'documents', 'documents_historique', 'taches', 'pieces_jointes', 'demandes_site', 'whatsapp_messages', 'whatsapp_notes', 'whatsapp_conversations', 'paiements', 'reservations_nets',
    'imports_lignes', 'hotels_lieux', 'lieux_geo', 'bandeaux_site', 'corbeille', 'journal', 'banque_rapprochements', 'banque_questions')
$$;
revoke all on function eff_avant(text, text), eff_montrable(text) from public, anon, authenticated;

-- Les colonnes d'une table en un seul texte (p_cols vide : toutes celles qui portent du texte).
create or replace function eff_colonnes(p_table text, p_cols text[], p_sauf text[] default '{}') returns text language sql stable set search_path = public, pg_temp as $$
  select string_agg(format(case when format_type(a.atttypid, null) = 'text[]' then 'coalesce(array_to_string(x.%I, '' ''), '''')' else 'coalesce(x.%I::text, '''')' end, a.attname), ' || '' '' || ' order by a.attnum)
  from pg_attribute a where a.attrelid = to_regclass('public.' || quote_ident(p_table)) and a.attnum > 0 and not a.attisdropped and a.attname <> all (p_sauf) and (p_cols is null or a.attname = any (p_cols))
    and format_type(a.atttypid, null) in ('text', 'jsonb', 'json', 'text[]', 'character varying', 'jsonb[]')
    and not (p_table = 'agent_fichiers' and a.attname = 'data')  -- contenu du fichier en base64 : rien à y chercher
$$;

-- Quelques phrases parmi des lignes déjà trouvées, avec la référence du dossier quand il y en a un.
create or replace function eff_extraits(p_table text, p_texte text, p_motif text, p_lignes tid[], p_max integer) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  ref text := case when p_table = 'dossiers' then 'x.ref' when p_table in ('reservations', 'documents', 'taches', 'pieces_jointes', 'paiements') then '(select d.ref from public.dossiers d where d.id = x.dossier_id)' else 'null::text' end;
  sortie jsonb;
begin
  if p_max < 1 or not eff_montrable(p_table) then return '[]'::jsonb; end if;
  execute format('select coalesce(jsonb_agg(jsonb_build_object(''table'', %L, ''ref'', z.ref, ''extrait'', z.e) order by z.ref, z.e), ''[]''::jsonb) from (select %s ref, eff_extrait(%s, $1) e from public.%I x where x.ctid = any ($2) order by 1, 2 limit $3) z where z.e is not null', p_table, ref, p_texte, p_table)
    into sortie using p_motif, p_lignes, p_max;
  return sortie;
end
$$;
revoke all on function eff_colonnes(text, text[], text[]), eff_extraits(text, text, text, tid[], integer) from public, anon, authenticated;

-- Compter un motif dans les textes libres de l'organisation, sans rien changer : { n, tables, extraits }. Pour un nom de famille seul ou un nom pas encore confirmé.
create or replace function eff_chercher(p_org uuid, p_crible text, p_motif text, p_sauf uuid[], p_avant timestamptz) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  r record;
  texte text;
  ou text;
  lignes tid[];
  n integer;
  total integer := 0;
  tables jsonb := '{}'; extraits jsonb := '[]';
begin
  if p_motif is null or p_crible is null then return jsonb_build_object('n', 0, 'tables', tables, 'extraits', extraits); end if;
  -- Les copies (journal, corbeille, versions) ne se relisent pas une à une.
  for r in select c.nom_table t, min(c.rang) rang, array_agg(distinct k) cols, min(c.condition) filter (where c.sort = 'mots') cond from carte_effacement() c, unnest(c.colonnes) k
      where to_regclass('public.' || quote_ident(c.nom_table)) is not null and c.rang < 60 and c.nom_table not like 'whatsapp\_evenements%' group by 1 order by 2 loop
    texte := eff_colonnes(r.t, r.cols);
    if texte is null then continue; end if;
    ou := format('(%s) and (%s) ~ $5 and eff_plat(%s) ~ $1', replace(filtre_organisation(r.t), '$1', '$2'), texte, texte) || coalesce(' and (' || r.cond || ')', '') || eff_avant(r.t, '$4')
      || case when r.t in ('clients', 'documents') then ' and x.id <> all ($3)' else '' end;
    execute format('select array(select x.ctid from public.%I x where %s)', r.t, ou) into lignes using p_motif, p_org, p_sauf, p_avant, p_crible;
    n := cardinality(lignes);
    if n = 0 then continue; end if;
    total := total + n;
    tables := tables || jsonb_build_object(r.t, n);
    extraits := extraits || eff_extraits(r.t, texte, p_motif, lignes, least(5, 20 - jsonb_array_length(extraits)));
  end loop;
  return jsonb_build_object('n', total, 'tables', tables, 'extraits', extraits);
end
$$;
revoke all on function eff_chercher(uuid, text, text, uuid[], timestamptz) from public, anon, authenticated;

-- La passe sur les textes libres d'une organisation. Rend { comptes: lignes touchées par table, extraits: ce qui change chez les autres }.
-- p_prenoms et p_noms : les deux moitiés du nom, pour un JSON qui les range à part. p_avant (rejeu) : rien de ce qui est arrivé après cette date.
create or replace function eff_passer(p_org uuid, p_crible text, p_motif text, p_prenoms text, p_noms text, p_mot text, p_exclure_clients uuid[], p_avant timestamptz) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  r record;
  c text;
  ty text;
  affectations text[];
  tests text[];
  n integer;
  qui text := coalesce(current_setting('request.jwt.claim.sub', true), '');
  jeton text := coalesce(current_setting('request.jwt.claims', true), '');
  comptes jsonb := '{}'; extraits jsonb := '[]';
  ou text;
  texte text;
  lignes tid[];
begin
  if p_motif is null or p_crible is null then return jsonb_build_object('comptes', comptes, 'extraits', extraits); end if;
  for r in select * from carte_effacement() order by rang loop
    if to_regclass('public.' || quote_ident(r.nom_table)) is null then continue; end if;
    affectations := '{}'; tests := '{}';
    foreach c in array r.colonnes loop
      select format_type(atttypid, null) into ty from pg_attribute where attrelid = to_regclass('public.' || quote_ident(r.nom_table)) and attname = c and not attisdropped;
      if ty is null then continue; end if;
      if ty = 'jsonb' then
        tests := tests || format('((eff_plat(x.%1$I::text) ~ $2 or ($5 is not null and x.%1$I::text ~ $5 and x.%1$I::text ~ $6)) and eff_json(x.%1$I, $2, $3, $5, $6) is distinct from x.%1$I)', c);
        affectations := affectations || format('%1$I = eff_json(x.%1$I, $2, $3, $5, $6)', c);
      elsif ty = 'text[]' then
        tests := tests || format('array_to_string(x.%I, '' | '') ~ $2', c);
        affectations := affectations || format('%1$I = eff_liste(x.%1$I, $2, $3)', c);
      else
        tests := tests || format('x.%I ~ $2', c);
        affectations := affectations || format('%1$I = eff_texte(x.%1$I, $2, $3)', c);
      end if;
    end loop;
    if cardinality(tests) = 0 then continue; end if;
    texte := eff_colonnes(r.nom_table, r.colonnes);
    ou := '(' || filtre_organisation(r.nom_table) || ') and (' || texte || ') ~ $8 and (' || array_to_string(tests, ' or ') || ')' || coalesce(' and (' || r.condition || ')', '')
      || case when r.nom_table = 'clients' then ' and x.id <> all ($4)' else '' end || eff_avant(r.nom_table, '$7');
    execute format('select array(select x.ctid from public.%I x where %s)', r.nom_table, ou) into lignes using p_org, p_motif, p_mot, p_exclure_clients, p_prenoms, p_noms, p_avant, p_crible;
    if cardinality(lignes) = 0 then continue; end if;
    if r.rang < 60 then extraits := extraits || eff_extraits(r.nom_table, texte, p_motif, lignes, least(4, 30 - jsonb_array_length(extraits))); end if;
    -- Le tri d'une conversation ne se réécrit que sans compte (whatsapp_proteger_classement).
    if r.nom_table = 'whatsapp_conversations' then perform set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claims', '', true); end if;
    if r.sort = 'ligne' then execute format('delete from public.%I x where x.ctid = any ($4)', r.nom_table) using null::uuid, p_motif, p_mot, lignes, p_prenoms, p_noms;
    else execute format('update public.%I x set %s where x.ctid = any ($4)', r.nom_table, array_to_string(affectations, ', ')) using null::uuid, p_motif, p_mot, lignes, p_prenoms, p_noms;
    end if;
    get diagnostics n = row_count;
    if r.nom_table = 'whatsapp_conversations' then perform set_config('request.jwt.claim.sub', qui, true), set_config('request.jwt.claims', jeton, true); end if;
    if n > 0 then comptes := comptes || jsonb_build_object(r.nom_table, coalesce((comptes ->> r.nom_table)::integer, 0) + n); end if;
  end loop;
  return jsonb_build_object('comptes', comptes, 'extraits', extraits);
end
$$;
revoke all on function eff_passer(uuid, text, text, text, text, text, uuid[], timestamptz) from public, anon, authenticated;

-- Le contrôle final, écrit autrement que la passe pour ne pas partager ses angles morts : accents, casse, échappements, guillemets et séparateurs disparaissent,
-- puis le nom, les numéros et les adresses sont cherchés dans TOUTES les colonnes texte et JSON de TOUTES les tables de l'organisation, celles qu'une migration
-- future ajoutera comprises. Ce qu'il trouve hors de carte_gardee() arrête l'effacement.
create or replace function eff_balayer(p_org uuid, p_crible text, p_noms text[], p_tels text[], p_exacts text[], p_docs_gardes uuid[], p_avant timestamptz) returns table (t text, raison text, n integer)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  r record;
  g record;
  f text;
  ou text;
  mots text;
  exacts text;
  un constant text := '(?: (?:prenom|nom|name|first|last|firstname|lastname|surname|first name|last name))? ';
begin
  mots := nullif(array_to_string(array(select distinct case when m ~ '[a-z]' then '(?:^| )' || replace(m, ' ', un) || '(?: |$)' else m end from unnest(p_noms) x, lateral (select eff_mots(x) m) y where length(m) > 1)
    || array(select distinct '(?<![0-9])(?:[0-9] ?){0,5}' || array_to_string(string_to_array(right(d, 9), null), ' ?') || '(?![0-9])' from unnest(p_tels) x, lateral (select regexp_replace(x, '[^0-9]', '', 'g') d) y where length(d) >= 7), '|'), '');
  exacts := nullif(array_to_string(array(select distinct '(?<![[:alnum:]._+-])' || regexp_replace(eff_fondre(btrim(x)), '([^[:alnum:]@_-])', '\\\1', 'g') || '(?![[:alnum:]_-])' from unnest(p_exacts) x where length(btrim(x)) >= 5), '|'), '');
  if (mots is null and exacts is null) or p_crible is null then return; end if;
  for r in select c.relname::text nom from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and c.relname not in ('effacements', 'fichiers_a_effacer') order by 1 loop
    f := filtre_organisation(r.nom);
    if f is null then continue; end if;
    ou := '(' || f || ')' || eff_avant(r.nom, '$5');
    for g in
      select k.raison r, eff_colonnes(r.nom, k.colonnes) cols, '' cond from carte_gardee() k where k.nom_table = r.nom and k.nom_table <> 'documents'
      union all select null, eff_colonnes(r.nom, null, coalesce((select k.colonnes from carte_gardee() k where k.nom_table = r.nom), '{}')), '' where not exists (select 1 from carte_gardee() k where k.nom_table = r.nom and k.colonnes is null)
      -- Un devis d'un autre qui la citerait encore est un oubli ; sa facture émise ne se réécrit pas.
      union all select null, eff_colonnes('documents', null), ' and x.id <> all ($4) and x.type = ''devis'' and not x.contenu ? ''client_fige''' where r.nom = 'documents'
      union all select 'facture', eff_colonnes('documents', null), ' and x.id <> all ($4) and (x.type <> ''devis'' or x.contenu ? ''client_fige'')' where r.nom = 'documents'
    loop
      if g.cols is null then continue; end if;
      execute format('select count(*) from (select eff_fondre(y.c) f from (select %s c from public.%I x where %s%s offset 0) y where y.c ~ $6 offset 0) z where ($3 is not null and z.f ~ $3) or ($2 is not null and regexp_replace(z.f, ''[^[:alnum:]]+'', '' '', ''g'') ~ $2)', g.cols, r.nom, ou, g.cond)
        into n using p_org, mots, exacts, p_docs_gardes, p_avant, p_crible;
      if n > 0 then t := r.nom; raison := g.r; return next; end if;
    end loop;
  end loop;
end
$$;
revoke all on function eff_balayer(uuid, text, text[], text[], text[], uuid[], timestamptz) from public, anon, authenticated;

-- Un nom qui est celui d'un hôtel ou d'un lieu connu de l'agence. « p_large » : le lieu peut aussi commencer par ce nom (« Pimalai Resort & Spa »).
create or replace function eff_est_lieu(p_org uuid, p_nom text, p_large boolean) returns boolean language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  r record;
  vu boolean;
begin
  for r in select * from (values ('hotels_lieux', 'nom'), ('lieux_geo', 'nom')) v(t, c) where to_regclass('public.' || v.t) is not null loop
    execute format('select exists (select 1 from public.%I x where (%s) and (eff_mots(x.%I) = $2 or ($3 and starts_with(eff_mots(x.%I), $2 || '' ''))))', r.t, filtre_organisation(r.t), r.c, r.c) into vu using p_org, eff_mots(p_nom), p_large;
    if vu then return true; end if;
  end loop;
  return false;
end
$$;
revoke all on function eff_est_lieu(uuid, text, boolean) from public, anon, authenticated;

-- ---- 5. Le stockage ------------------------------------------------------------------------------------------------------------------------------------------
-- La file, lue une fois par requête par les politiques (un sous-select sans lien avec la ligne), jamais une fonction par fichier listé.
-- Ce que personne ne lit plus : la file de l'organisation du compte, pas celle de mon_organisation(), vide pour une agence suspendue qui télécharge encore ses
-- fichiers (migration 251). Une session sans son second facteur (migration 247, si elle est là) ne reçoit rien ; ses autres droits sur le stockage sont déjà fermés.
create or replace function fichiers_caches() returns table (seau text, chemin text)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  admise boolean := true;
  org uuid := (select p.organisation_id from profils p where p.user_id = auth.uid() and p.actif);
begin
  if to_regprocedure('public.session_admise()') is not null then execute 'select public.session_admise()' into admise; end if;
  if not coalesce(admise, false) then return; end if;
  return query select f.seau, f.chemin from fichiers_a_effacer f where f.organisation_id = org or coalesce(est_plateforme(), false);
end
$$;
-- Ce que le compte peut vider : l'administration générale de l'organisation, ou l'éditeur (agence partie).
create or replace function fichiers_vidables() returns table (seau text, chemin text)
language sql stable security definer set search_path = public, pg_temp as $$
  select f.seau, f.chemin from fichiers_a_effacer f where coalesce((f.organisation_id = mon_organisation() and est_super_admin()) or est_plateforme(), false)
$$;
-- Les mêmes questions pour un seul fichier (l'export et la politique de la migration 251).
create or replace function fichier_en_effacement(p_seau text, p_chemin text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from fichiers_caches() f where f.seau = p_seau and f.chemin = p_chemin)
$$;
create or replace function peut_vider_fichier(p_seau text, p_chemin text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from fichiers_vidables() f where f.seau = p_seau and f.chemin = p_chemin)
$$;
revoke all on function fichiers_caches(), fichiers_vidables(), fichier_en_effacement(text, text), peut_vider_fichier(text, text) from public, anon;
grant execute on function fichiers_caches(), fichiers_vidables(), fichier_en_effacement(text, text), peut_vider_fichier(text, text) to authenticated;
-- La politique vaut aussi pour un visiteur : sans ce droit, sa lecture du stockage tomberait en erreur au lieu de ne rien rendre. Il reçoit toujours une file vide.
grant execute on function fichiers_caches() to anon;

-- L'API du stockage annonce son geste (storage.operation) et relit la ligne qu'elle efface : la lecture n'est ouverte qu'à l'effacement. Toute autre lecture
-- (télécharger, créer un lien signé, lister) d'un fichier de la file est refusée à tout le monde. Sans cette annonce, rien ne se lit ni ne s'efface.
drop policy if exists "effacement : jamais lu" on storage.objects;
create policy "effacement : jamais lu" on storage.objects as restrictive for select to public
  using ((bucket_id, name) not in (select f.seau, f.chemin from fichiers_caches() f) or coalesce(current_setting('storage.operation', true), '') ~ '^(storage\.)?object\.delete(_many)?$');
drop policy if exists "effacement : relire pour effacer" on storage.objects;
create policy "effacement : relire pour effacer" on storage.objects for select to authenticated
  using (coalesce(current_setting('storage.operation', true), '') ~ '^(storage\.)?object\.delete(_many)?$' and (bucket_id, name) in (select f.seau, f.chemin from fichiers_vidables() f));
drop policy if exists "effacement : effacer" on storage.objects;
create policy "effacement : effacer" on storage.objects for delete to authenticated using ((bucket_id, name) in (select f.seau, f.chemin from fichiers_vidables() f));

-- Les fichiers à effacer maintenant. Ajoute ceux qu'un message reçu pendant un effacement a pu déposer après coup : un fichier du dossier WhatsApp de
-- l'organisation dont la conversation n'existe plus ne peut plus servir à personne.
create or replace function fichiers_a_vider(p_org uuid default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  org uuid := coalesce(p_org, mon_organisation());
begin
  if org is null or not coalesce((org = mon_organisation() and est_super_admin()) or est_plateforme(), false) then raise exception 'Réservé à l''administration générale' using errcode = '42501'; end if;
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
  if org is null or not coalesce((org = mon_organisation() and est_super_admin()) or est_plateforme(), false) then raise exception 'Réservé à l''administration générale' using errcode = '42501'; end if;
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
-- Rend { refus: code, … } sans rien toucher, ou le compte de ce qui a été fait. « reste » non vide : l'appelant doit tout annuler.
--   p_noms    : les noms qui ne viennent pas d'une fiche (profil WhatsApp, demande du site, nom d'un seul tenant), confirmés un à un à l'écran. Un profil « Bonne
--               Journée » ou « Pimalai Resort » ne se cherche pas dans les dossiers des autres tant que personne ne l'a lu ;
--   p_saisi   : { prenom, nom, telephone, email } quand la fiche n'existe plus ;
--   p_rejeu   : la ligne du registre à refaire. Seuls comptent alors ses identifiants et ce qui existait à sa date : ni le téléphone ni le nom ne font trouver une
--               fiche créée depuis.
create or replace function effacer_personne_interne(p_org uuid, p_clients uuid[], p_conversations uuid[], p_distincts uuid[], p_demandes uuid[], p_noms text[], p_saisi jsonb, p_rejeu effacements) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  rejeu constant boolean := (p_rejeu).id is not null;
  avant constant timestamptz := (p_rejeu).fait_le;
  mot text := case when (select langue from organisations where id = p_org) = 'fr' then '[effacé]' else '[erased]' end;
  nom_vide text := case when (select langue from organisations where id = p_org) = 'fr' then 'Personne effacée' else 'Erased person' end;
  jour date := jour_organisation(p_org);
  cs uuid[] := coalesce(p_clients, '{}');
  vs uuid[] := coalesce(p_conversations, '{}');
  distincts uuid[] := coalesce(p_distincts, '{}');
  ss uuid[] := coalesce(p_demandes, '{}');
  anciens uuid[] := '{}';           -- fiches déjà supprimées, que le journal et la corbeille nomment encore
  s_prenom text := btrim(coalesce(p_saisi ->> 'prenom', ''));
  s_nom text := btrim(coalesce(p_saisi ->> 'nom', ''));
  s_tel text := regexp_replace(coalesce(p_saisi ->> 'telephone', ''), '\s', '', 'g');
  s_mail text := btrim(coalesce(p_saisi ->> 'email', ''));
  ds uuid[]; dk uuid[]; dt uuid[]; docs_gardes uuid[]; rs uuid[]; fils uuid[]; liees text[];
  noms text[] := '{}'; dits text[] := '{}'; nom_affiche text; seuls text[] := '{}'; tels text[] := '{}'; mails text[] := '{}'; ids_wa text[] := '{}';
  paires text[] := '{}'; prenoms text[] := '{}'; noms_f text[] := '{}';
  cand text[] := '{}'; cand_de uuid[] := '{}'; noms_de uuid[] := '{}'; attente text[] := '{}';
  familles text[]; tels_partages text[] := '{}'; ecartes jsonb := '[]';
  v2 uuid[];
  crible text; motif text; motif_lie text; motif_ids text; motif_seul text;
  r record;
  n integer; i integer;
  un_nom text;
  liste jsonb; passe jsonb;
  efface jsonb := '{}'; remplace jsonb := '{}'; garde jsonb := '[]'; reste jsonb := '{}'; candidats jsonb := '[]'; a_relire jsonb;
  refs_supprimes jsonb; refs_gardes jsonb; entreprises jsonb;
  homonymes integer := 0; relies integer := 0; fichiers integer := 0;
  qui text; jeton_jwt text;
begin
  if to_regprocedure('public.whatsapp_numero_evenement(text,jsonb)') is null then raise exception 'Effacement indisponible : la migration 233 manque' using errcode = '0A000'; end if;
  -- Un seul effacement à la fois par organisation. Les lignes sont prises dans le même ordre que whatsapp_ranger (la conversation d'abord) : un message entrant
  -- attend, puis ouvre une conversation neuve qui ne contient que lui.
  perform pg_advisory_xact_lock(hashtextextended('effacement:' || p_org::text, 248));

  -- Au rejeu : ce que le registre nomme et qui existe encore, jamais une fiche déjà réduite.
  if rejeu then
    cs := array(select c.id from clients c where c.id = any ((p_rejeu).cibles) and not (c.telephone is null and c.email is null and c.prenom is null and c.nom in ('Personne effacée ' || left(c.id::text, 8), 'Erased person ' || left(c.id::text, 8))));
    vs := (p_rejeu).cibles; ss := (p_rejeu).cibles; distincts := (p_rejeu).distincts;
  end if;
  cs := array(select c.id from clients c join entites e on e.id = c.entite_id where c.id = any (cs) and e.organisation_id = p_org);
  -- Une conversation ou une demande d'une autre organisation ne sert pas à retrouver un numéro dans celle-ci.
  vs := array(select id from whatsapp_conversations where id = any (vs) and organisation_id = p_org);
  ss := array(select s.id from demandes_site s join entites e on e.id = s.entite_id where s.id = any (ss) and e.organisation_id = p_org);
  distincts := array(select distinct y from unnest(distincts) y where y <> all (cs) and y <> all (vs));
  -- Conversations : celles qu'on désigne, celles reliées aux fiches, celles du même numéro, celles que WhatsApp dit être de la même personne.
  for i in 1..6 loop
    tels := array(select distinct regexp_replace(t, '\s', '', 'g') from (
      select telephone t from clients where id = any (cs) union select telephone from whatsapp_conversations where id = any (vs)
      union select telephone from demandes_site where id = any (ss) union select telephone_saisi from demandes_site where id = any (ss) union select s_tel) y where eff_motif_telephone(t) is not null);
    exit when rejeu and i > 1;
    v2 := array(select distinct c.id from whatsapp_conversations c where c.organisation_id = p_org and c.id <> all (distincts) and (c.client_id is null or c.client_id <> all (distincts))
      and (c.id = any (vs) or c.client_id = any (cs) or (not rejeu and (exists (select 1 from unnest(tels) t where meme_telephone(t, c.telephone))
        or c.meme_client_que = any (vs) or exists (select 1 from whatsapp_conversations o where o.id = any (vs) and o.meme_client_que = c.id))))
      and (not rejeu or c.created_at <= avant)
      -- Numéro partagé avec une fiche gardée : la conversation est aussi la sienne.
      and not exists (select 1 from clients k where k.id = any (distincts) and meme_telephone(k.telephone, c.telephone)));
    exit when v2 @> vs and vs @> v2 and not rejeu;
    vs := v2;
  end loop;
  perform 1 from whatsapp_conversations where id = any (vs) order by id for update;
  perform 1 from clients where id = any (cs) order by id for update;
  vs := array(select id from whatsapp_conversations where id = any (vs));
  cs := array(select id from clients where id = any (cs));
  if cardinality(cs) = 0 and cardinality(vs) = 0 and cardinality(ss) = 0 and p_saisi is null and not rejeu then
    return jsonb_build_object('refus', case when exists (select 1 from whatsapp_conversations where id = any (p_conversations) and organisation_id = p_org) then 'numero_partage' else 'introuvable' end);
  end if;

  nom_affiche := coalesce((select btrim(coalesce(prenom, '') || ' ' || nom) from clients where id = any (cs) order by array_position(p_clients, id) limit 1), nullif(btrim(s_prenom || ' ' || s_nom), ''),
    (select coalesce(nom, telephone) from whatsapp_conversations where id = any (vs) order by array_position(p_conversations, id) limit 1), nullif(s_tel, ''), s_mail, '');

  -- Les noms. Le prénom et le nom d'une fiche se cherchent dans toute l'agence. Le reste (profil WhatsApp, demande du site, nom d'un seul tenant) attend qu'on le
  -- confirme, et un mot seul ne se cherche que dans ce qui est relié à la personne.
  for r in select c.id de, prenom p, nom n from clients c where id = any (cs)
    union all select c.id, j.details #>> '{prenom,avant}', coalesce(j.details #>> '{nom,avant}', c.nom) from journal j join clients c on c.id::text = j.cible where j.table_name = 'clients' and c.id = any (cs) and j.details #>> '{prenom,avant}' is not null
    union all select c.id, c.prenom, j.details #>> '{nom,avant}' from journal j join clients c on c.id::text = j.cible where j.table_name = 'clients' and c.id = any (cs) and j.details #>> '{nom,avant}' is not null
    union all select null, nullif(s_prenom, ''), nullif(s_nom, '')
    union all select id, null, nom from whatsapp_conversations where id = any (vs) and nom is not null
    union all select id, null, nom from demandes_site where id = any (ss) and nom is not null
  loop
    if eff_motif_nom(r.p) is not null and eff_motif_nom(r.n) is not null and length(btrim(r.p) || btrim(r.n)) >= 5 then
      if not (btrim(r.p) || ' ' || btrim(r.n)) = any (dits) then
        dits := dits || (btrim(r.p) || ' ' || btrim(r.n)); prenoms := prenoms || btrim(r.p); noms_f := noms_f || btrim(r.n);
      end if;
    elsif btrim(coalesce(r.n, '')) ~ '\S\s+\S' and length(btrim(r.n)) >= 5 then
      cand := cand || btrim(r.n); cand_de := cand_de || r.de;
    end if;
    seuls := seuls || array[btrim(r.p), btrim(r.n)];
  end loop;

  -- Les fiches déjà supprimées de la même personne : le journal garde leur nom, la corbeille leurs dossiers. Reconnues au nom complet, au téléphone ou à l'adresse.
  mails := array(select distinct btrim(m) from (select email m from clients where id = any (cs) union select nullif(s_mail, '')
    union select v from journal j, lateral (values (j.details #>> '{email,avant}'), (j.details #>> '{email,apres}')) y(v) where j.table_name = 'clients' and j.cible = any (cs::text[])) z where btrim(coalesce(m, '')) <> '');
  tels := array(select distinct t from (select unnest(tels) t
    union select v from journal j, lateral (values (j.details #>> '{telephone,avant}'), (j.details #>> '{telephone,apres}')) y(v) where j.table_name = 'clients' and j.cible = any (cs::text[])) z where eff_motif_telephone(t) is not null);
  if rejeu then anciens := array(select a from unnest((p_rejeu).cibles) a where exists (select 1 from journal j where j.table_name = 'clients' and j.cible = a::text) and not exists (select 1 from clients c where c.id = a));
  else
    anciens := array(select distinct j.cible::uuid from journal j where j.table_name = 'clients' and (j.organisation_id = p_org or j.entite_id in (select id from entites where organisation_id = p_org)) and j.cible ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      and not exists (select 1 from clients c where c.id::text = j.cible)
      and (eff_mots(j.libelle) = any (array(select eff_mots(d) from unnest(dits) d))
        or exists (select 1 from unnest(tels) t where meme_telephone(t, j.details #>> '{telephone,avant}') or meme_telephone(t, j.details #>> '{telephone,apres}'))
        or exists (select 1 from unnest(mails) m where lower(m) in (lower(btrim(j.details #>> '{email,avant}')), lower(btrim(j.details #>> '{email,apres}'))))));
  end if;
  if cardinality(anciens) > 0 then
    tels := array(select distinct t from (select unnest(tels) t union select v from journal j, lateral (values (j.details #>> '{telephone,avant}'), (j.details #>> '{telephone,apres}')) y(v) where j.table_name = 'clients' and j.cible = any (anciens::text[])) z where eff_motif_telephone(t) is not null);
    mails := array(select distinct btrim(m) from (select unnest(mails) m union select v from journal j, lateral (values (j.details #>> '{email,avant}'), (j.details #>> '{email,apres}')) y(v) where j.table_name = 'clients' and j.cible = any (anciens::text[])) z where btrim(coalesce(m, '')) <> '');
    for r in select distinct j.cible::uuid de, btrim(j.libelle) n from journal j where j.table_name = 'clients' and j.cible = any (anciens::text[]) and btrim(coalesce(j.libelle, '')) ~ '\S\s+\S' loop
      cand := cand || r.n; cand_de := cand_de || r.de;
    end loop;
  end if;
  ids_wa := array(select distinct bsuid from whatsapp_conversations where id = any (vs) and bsuid is not null);

  -- Un nom d'un seul tenant qui est celui de la fiche n'apprend rien de plus ; un autre ne compte que confirmé. Le registre retient d'où viennent les confirmés.
  for i in 1..cardinality(cand) loop
    if eff_mots(cand[i]) = any (array(select eff_mots(d) from unnest(dits) d)) then noms_de := noms_de || cand_de[i];
    elsif (rejeu and cand_de[i] = any ((p_rejeu).noms_de)) or (not rejeu and cand[i] = any (coalesce(p_noms, '{}'))) then noms := noms || cand[i]; noms_de := noms_de || cand_de[i];
    elsif not cand[i] = any (attente) then attente := attente || cand[i];
    end if;
  end loop;
  seuls := array(select distinct y from unnest(seuls) y where length(coalesce(y, '')) >= 2 and lower(y) <> lower(nom_vide));

  -- Fiche ou conversation d'un partenaire : ce n'est pas un client.
  if not rejeu then
    select jsonb_agg(distinct coalesce(p.nom, c.nom, c.telephone)) into liste from whatsapp_conversations c left join partenaires p on p.id = c.partenaire_id
      where c.id = any (vs) and (c.partenaire_id is not null or whatsapp_numero_partenaire(p_org, c.telephone));
    if liste is null then
      select jsonb_agg(distinct y.t) into liste from (select telephone t from clients where id = any (cs) union select nullif(s_tel, '')) y where y.t is not null and whatsapp_numero_partenaire(p_org, y.t);
    end if;
    if liste is not null then return jsonb_build_object('refus', 'partenaire', 'noms', liste); end if;
  end if;

  -- D'autres fiches ou conversations qui peuvent être la même personne : même téléphone, même e-mail, même nom. À trancher par la personne, jamais ici.
  -- Au rejeu, une autre fiche n'est jamais touchée : elle compte comme une autre personne.
  with autres as (
    select c.id, 'client' genre, btrim(coalesce(c.prenom, '') || ' ' || c.nom) nom, e.nom entreprise,
      array_remove(array[
        case when exists (select 1 from unnest(tels) t where meme_telephone(t, c.telephone)) then 'telephone' end,
        case when exists (select 1 from unnest(mails) m where lower(m) = lower(btrim(c.email))) then 'email' end,
        case when exists (select 1 from whatsapp_conversations w where w.id = any (vs) and w.client_id = c.id) then 'conversation' end,
        case when eff_mots(coalesce(c.prenom, '') || ' ' || c.nom) in (select eff_mots(d) from unnest(dits || noms || attente) d union select eff_mots(prenoms[k] || ' ' || noms_f[k]) from generate_subscripts(noms_f, 1) k union select eff_mots(noms_f[k] || ' ' || prenoms[k]) from generate_subscripts(noms_f, 1) k) then 'nom' end], null) raisons
    from clients c join entites e on e.id = c.entite_id where e.organisation_id = p_org and c.id <> all (cs) and (not rejeu or c.created_at <= avant)
    union all
    select w.id, 'conversation', coalesce(w.nom, w.telephone, ''), null, array['nom']
    from whatsapp_conversations w where w.organisation_id = p_org and w.id <> all (vs) and (w.client_id is null or (w.client_id <> all (distincts) and w.client_id <> all (cs))) and (not rejeu or w.created_at <= avant)
      and not exists (select 1 from clients k where k.id = any (distincts) and meme_telephone(k.telephone, w.telephone))
      and eff_mots(w.nom) in (select eff_mots(d) from unnest(dits || noms || attente) d))
  select jsonb_agg(to_jsonb(a) order by a.nom, a.id) filter (where a.id <> all (distincts)), count(*) filter (where (rejeu or a.id = any (distincts)) and 'nom' = any (a.raisons)),
    array_agg(a.id) filter (where (rejeu or a.id = any (distincts)) and 'telephone' = any (a.raisons))
  into liste, homonymes, v2 from autres a where cardinality(a.raisons) > 0;
  if liste is not null and not rejeu then return jsonb_build_object('refus', 'autres_fiches', 'fiches', liste); end if;
  -- Numéro partagé avec une fiche gardée : il reste le numéro de l'autre.
  if cardinality(v2) > 0 then
    tels_partages := array(select t from unnest(tels) t where exists (select 1 from clients c where c.id = any (v2) and meme_telephone(t, c.telephone)));
    tels := array(select t from unnest(tels) t where t <> all (tels_partages));
  end if;
  mails := array(select m from unnest(mails) m where not exists (select 1 from clients c join entites e on e.id = c.entite_id where e.organisation_id = p_org and c.id <> all (cs) and lower(btrim(c.email)) = lower(m)));

  -- Ce qui ne se retire pas des textes des autres : le nom d'un lieu, d'un service ou d'un partenaire de l'agence, celui d'une personne de l'équipe (elle a aussi sa
  -- fiche, pour un essai ou un voyage privé), les numéros et les adresses de l'agence et de ses comptes. Un homonyme gardé : son nom est aussi celui d'un autre.
  if homonymes > 0 then dits := '{}'; prenoms := '{}'; noms_f := '{}'; noms := '{}'; attente := '{}'; end if;
  foreach un_nom in array dits || noms || attente loop
    if exists (select 1 from (select nom v from profils where organisation_id = p_org union all select p.nom from paie_employes p join entites e on e.id = p.entite_id where e.organisation_id = p_org) y
        where string_to_array(eff_mots(y.v), ' ') @> string_to_array(eff_mots(un_nom), ' ')) then
      ecartes := ecartes || jsonb_build_object('nom', un_nom, 'raison', 'equipe');
    elsif exists (select 1 from (select nom v from partenaires where entite_id in (select id from entites where organisation_id = p_org) union all select p.libelle from prestations p where p.entite_id in (select id from entites where organisation_id = p_org)
        union all select t.de from trajets t join entites e on e.id = t.entite_id where e.organisation_id = p_org union all select t.vers from trajets t join entites e on e.id = t.entite_id where e.organisation_id = p_org
        union all select nom from entites where organisation_id = p_org union all select nom from organisations where id = p_org) y where y.v ~ eff_motif_nom(un_nom)) or eff_est_lieu(p_org, un_nom, un_nom <> all (dits)) then
      ecartes := ecartes || jsonb_build_object('nom', un_nom, 'raison', 'lieu');
    end if;
  end loop;
  attente := array(select a from unnest(attente) a where not ecartes @> jsonb_build_array(jsonb_build_object('nom', a)));
  noms := array(select a from unnest(noms) a where not ecartes @> jsonb_build_array(jsonb_build_object('nom', a)));
  for i in reverse cardinality(dits)..1 loop
    if ecartes @> jsonb_build_array(jsonb_build_object('nom', dits[i])) then dits := dits[:i-1] || dits[i+1:]; prenoms := prenoms[:i-1] || prenoms[i+1:]; noms_f := noms_f[:i-1] || noms_f[i+1:]; end if;
  end loop;
  for r in select t v, 'telephone' g from unnest(tels) t where exists (select 1 from whatsapp_comptes c where c.organisation_id = p_org and meme_telephone(t, c.numero_e164))
      or exists (select 1 from reglages g join entites e on e.id = g.entite_id where e.organisation_id = p_org and eff_plat(g.valeur::text) ~ eff_motif_telephone(t))
    union all select m, 'email' from unnest(mails) m where exists (select 1 from profils p where p.organisation_id = p_org and lower(btrim(p.email)) = lower(m))
      or exists (select 1 from reglages g join entites e on e.id = g.entite_id where e.organisation_id = p_org and eff_plat(g.valeur::text) ~ eff_motif_exact(m)) loop
    ecartes := ecartes || jsonb_build_object('nom', r.v, 'raison', 'equipe');
    tels := array_remove(tels, r.v); mails := array_remove(mails, r.v);
  end loop;

  -- Les dossiers.
  ds := array(select id from dossiers where client_id = any (cs) order by id);
  perform 1 from dossiers where id = any (ds) order by id for update;
  select jsonb_agg(jsonb_build_object('ref', d.ref, 'fin', f.fin) order by d.ref) into liste
    from dossiers d cross join lateral (select greatest(d.date_retour, d.date_depart, (select max(y.date_service) from reservations y where y.dossier_id = d.id and y.statut <> 'annule')) fin) f
    where d.id = any (ds) and ((not d.annule and d.sans_suite_le is null and (f.fin >= jour or (f.fin is null and d.accepte_le is not null))) or (rejeu and d.created_at > avant));
  -- Au rejeu, un voyage en cours ou un dossier ouvert depuis : la personne est revenue. Rien n'est effacé, quelqu'un doit regarder.
  if rejeu and (liste is not null or exists (select 1 from whatsapp_messages m where m.conversation_id = any (vs) and m.envoye_le > avant)) then return jsonb_build_object('refus', 'a_revoir', 'dossiers', coalesce(liste, '[]'::jsonb)); end if;
  if liste is not null then return jsonb_build_object('refus', 'en_cours', 'dossiers', liste); end if;
  select jsonb_agg(jsonb_build_object('ref', d.ref, 'reste', case when s.a_rembourser > 0.005 then -s.a_rembourser else s.total - s.recu - s.sur_place end, 'devise', s.devise) order by d.ref) into liste
    from dossiers d join dossiers_resume s on s.dossier_id = d.id
    where d.id = any (ds) and (s.a_rembourser > 0.005 or (not d.annule and d.sans_suite_le is null and (d.a_facture or d.accepte_le is not null) and s.total - s.recu - s.sur_place > 0.005));
  if liste is not null then return jsonb_build_object('refus', case when rejeu then 'a_revoir' else 'solde' end, 'dossiers', liste); end if;

  -- Ce qui la désigne sans équivoque, et (motif_lie) tout mot de son nom dans ce qui lui est relié.
  motif := nullif(array_to_string(array(select distinct y from unnest(array(select eff_motif_telephone(t) from unnest(tels) t) || array(select eff_motif_exact(m) from unnest(mails) m)
    || array(select eff_motif_exact(b) from unnest(ids_wa) b) || array(select eff_motif_nom(d) from unnest(noms) d)
    || array(select eff_motif_personne(prenoms[k], noms_f[k]) from generate_subscripts(noms_f, 1) k) || array(select eff_motif_nom(noms_f[k] || ' ' || prenoms[k]) from generate_subscripts(noms_f, 1) k)) y where y is not null order by 1), '|'), '');
  motif_seul := nullif(array_to_string(array(select distinct eff_motif_nom(y) from unnest(seuls) y where eff_motif_nom(y) is not null order by 1), '|'), '');
  motif_lie := nullif(concat_ws('|', motif, motif_seul), '');

  crible := eff_crible(dits || noms || mails || ids_wa, tels);

  -- Citée dans le voyage en cours d'un autre client (accompagnante) : son nom y sert encore.
  if not rejeu and motif is not null then
    select jsonb_agg(distinct d.ref) into liste from dossiers d join entites e on e.id = d.entite_id
      where e.organisation_id = p_org and d.id <> all (ds) and not d.annule and d.sans_suite_le is null
        and greatest(d.date_retour, d.date_depart, (select max(y.date_service) from reservations y where y.dossier_id = d.id and y.statut <> 'annule')) >= jour
        and (eff_plat(concat_ws(' ', d.notes, d.bandeau, d.champs::text)) ~ motif
          or exists (select 1 from reservations y where y.dossier_id = d.id and eff_plat(concat_ws(' ', y.libelle, y.lieu_pickup, y.notes, y.details::text, y.champs::text)) ~ motif)
          or exists (select 1 from documents y where y.dossier_id = d.id and y.type = 'devis' and eff_plat(y.contenu::text) ~ motif));
    if liste is not null then return jsonb_build_object('refus', 'cite_ailleurs', 'dossiers', liste); end if;
  end if;

  -- Demandes du site : celles de ses dossiers, de son numéro ou à son nom exact.
  ss := array(select s.id from demandes_site s join entites e on e.id = s.entite_id where e.organisation_id = p_org
    and (s.id = any (ss) or s.dossier_id = any (ds) or (not rejeu and (exists (select 1 from unnest(tels) t where meme_telephone(t, s.telephone) or meme_telephone(t, s.telephone_saisi))
      or eff_mots(s.nom) in (select eff_mots(d) from unnest(dits || noms) d)))));

  -- Dossiers à garder : une facture, un paiement, un net payé, une commission reçue, une facture pour la fiduciaire ou une ligne de banque. La Banque rapproche un net
  -- sans le noter payé au dossier : sans cette dernière règle, la sortie d'argent perdrait son justificatif.
  dk := array(select d.id from dossiers d where d.id = any (ds) and (
    exists (select 1 from documents y where y.dossier_id = d.id and y.type in ('facture', 'facture_locale'))
    or exists (select 1 from paiements y where y.dossier_id = d.id)
    or exists (select 1 from reservations y join reservations_nets z on z.reservation_id = y.id where y.dossier_id = d.id and (coalesce(z.net_paye, 0) <> 0 or coalesce(z.commission_recue, 0) <> 0))
    or exists (select 1 from reservations y join fiduciaire_factures z on z.reservation_id = y.id where y.dossier_id = d.id)
    or exists (select 1 from banque_rapprochements b where b.statut <> 'refuse' and b.cible_id in (select d.id union select y.id from reservations y where y.dossier_id = d.id
      union select z.id from reservations y join reservations_nets z on z.reservation_id = y.id where y.dossier_id = d.id))));
  dt := array(select distinct (c.ligne ->> 'id')::uuid from corbeille c join entites e on e.id = c.entite_id where e.organisation_id = p_org and c.table_name = 'dossiers' and c.ligne ->> 'client_id' = any ((cs || anciens)::text[]));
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
  liees := array(select distinct x from (select unnest(cs || anciens || vs || ss || ds || dt || rs)::text x union select id::text from documents where dossier_id = any (ds) union select id::text from paiements where dossier_id = any (ds)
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

  -- L'assistant : ses fils et sa mémoire. Les fichiers d'un autre fil qui la cite sont peut-être ceux d'un autre client : ils restent, et l'aperçu les compte.
  if motif is not null then
    select count(*) into n from agent_fichiers f where f.conversation_id <> all (fils) and (not rejeu or f.cree_le <= avant) and f.conversation_id in (
      select a.id from agent_conversations a join entites e on e.id = a.entite_id where e.organisation_id = p_org and (a.titre ~ motif or a.apercu ~ motif or exists (select 1 from agent_messages m where m.conversation_id = a.id and eff_plat(m.contenu::text) ~ motif)));
    if n > 0 then garde := garde || jsonb_build_object('quoi', 'agent_fichiers', 'n', n, 'raison', 'fil_cite'); end if;
  end if;
  delete from agent_fichiers f where f.conversation_id = any (fils);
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
  delete from whatsapp_evenements v where v.organisation_id is not distinct from p_org and (not rejeu or v.recu_le <= avant) and (v.id in (select evenement_id from whatsapp_messages where conversation_id = any (vs))
    or exists (select 1 from unnest(tels) t where meme_telephone(t, whatsapp_e164(whatsapp_numero_json(v.brut #> '{data,payload,from}'))) or meme_telephone(t, whatsapp_e164(whatsapp_numero_json(v.brut #> '{data,payload,to}'))))
    or exists (select 1 from unnest(ids_wa) b where position(b in v.brut::text) > 0));
  get diagnostics n = row_count; efface := efface || jsonb_build_object('whatsapp_evenements', n);
  -- Événement reçu avant le rattachement des numéros (migration 233) : sans organisation. Le sien seulement s'il vient d'un de ses messages ou d'un numéro de l'agence.
  delete from whatsapp_evenements v where v.organisation_id is null and (not rejeu or v.recu_le <= avant) and (v.id in (select evenement_id from whatsapp_messages where conversation_id = any (vs))
    or (exists (select 1 from unnest(tels) t where eff_plat(v.brut::text) ~ eff_motif_telephone(t)) and (exists (select 1 from whatsapp_comptes c where c.organisation_id = p_org and c.numero_e164 = whatsapp_numero_evenement(v.type, v.brut))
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
  delete from corbeille where table_name = 'dossiers' and entite_id in (select id from entites where organisation_id = p_org) and ((ligne ->> 'id')::uuid = any (ds || dt) or ligne ->> 'client_id' = any ((cs || anciens)::text[]));
  get diagnostics n = row_count; efface := efface || jsonb_build_object('corbeille', n);
  delete from banque_contreparties where organisation_id = p_org and client_id = any (cs || anciens);
  get diagnostics n = row_count; efface := efface || jsonb_build_object('banque_contreparties', n);
  update imports_lignes set valeurs = '{}', raison = '', cle = md5(gen_random_uuid()::text), cible_id = null, statut = case statut when 'cree' then 'retiree' else statut end where cible_id = any (cs || anciens);
  get diagnostics n = row_count; remplace := remplace || jsonb_build_object('imports_lignes', n);

  -- La fiche : effacée, ou réduite à un numéro quand un dossier comptable la désigne encore.
  update clients c set civilite = null, prenom = null, nom = nom_vide || ' ' || left(c.id::text, 8), adresse = null, telephone = null, email = null, notes = null, champs = '{}'
    where c.id = any (cs) and exists (select 1 from dossiers d where d.client_id = c.id);
  get diagnostics n = row_count; remplace := remplace || jsonb_build_object('clients', n);
  delete from clients c where c.id = any (cs) and not exists (select 1 from dossiers d where d.client_id = c.id);
  get diagnostics n = row_count; efface := efface || jsonb_build_object('clients', n);

  -- Les textes des autres : seuls son nom complet et ses coordonnées en partent.
  passe := eff_passer(p_org, crible, motif, nullif(array_to_string(array(select distinct eff_motif_nom(y) from unnest(prenoms) y order by 1), '|'), ''), nullif(array_to_string(array(select distinct eff_motif_nom(y) from unnest(noms_f) y order by 1), '|'), ''), mot, cs, avant);
  remplace := (select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) from (select k, sum(v::integer) v from (select * from jsonb_each_text(remplace) union all select * from jsonb_each_text(passe -> 'comptes')) z(k, v) group by k) y);
  -- Numéro partagé : son nom de profil était resté sur la conversation de l'autre. Le nom de l'autre fiche le remplace (posé par une personne, migration 70).
  if cardinality(tels_partages) > 0 then
    if auth.uid() is null then perform set_config('request.jwt.claim.sub', gen_random_uuid()::text, true); end if;
    update whatsapp_conversations w set nom = (select btrim(coalesce(c.prenom, '') || ' ' || c.nom) from clients c where c.id = w.client_id)
      where w.organisation_id = p_org and w.id <> all (vs) and exists (select 1 from unnest(tels_partages) t where meme_telephone(t, w.telephone)) and eff_mots(w.nom) in (select eff_mots(d) from unnest(dits || noms) d);
    perform set_config('request.jwt.claim.sub', qui, true), set_config('request.jwt.claims', jeton_jwt, true);
  end if;
  if motif_ids is not null then
    delete from notifications where organisation_id = p_org and concat_ws(' ', lien, donnees::text, cle_unique, cle_groupe) ~ motif_ids;
    get diagnostics n = row_count; efface := efface || jsonb_build_object('notifications', n);
  end if;
  -- Le journal en dernier : les lignes que cet effacement vient d'écrire y passent aussi.
  update journal j set libelle = y.libelle, details = y.details
    from (select k.id, case when k.table_name in ('dossiers', 'documents', 'paiements', 'reservations_nets') then eff_texte(k.libelle, motif_lie, mot) else mot end libelle, eff_details(k.details) details from journal k
      where k.cible = any (liees) and (k.entite_id in (select id from entites where organisation_id = p_org) or k.organisation_id = p_org)) y
    where y.id = j.id and (j.libelle, j.details) is distinct from (y.libelle, y.details);
  get diagnostics n = row_count; remplace := remplace || jsonb_build_object('journal', coalesce((remplace ->> 'journal')::integer, 0) + n);

  -- Le contrôle : tout relire. Ce qui reste est gardé pour une raison connue, sinon l'effacement s'arrête.
  for r in select * from eff_balayer(p_org, crible, noms || dits || array(select noms_f[k] || ' ' || prenoms[k] from generate_subscripts(noms_f, 1) k), tels, mails || ids_wa, docs_gardes, avant) loop
    if r.raison is null then reste := reste || jsonb_build_object(r.t, r.n);
    else garde := garde || jsonb_build_object('quoi', case when r.t = 'documents' then 'documents_autres' else r.t end, 'n', r.n, 'raison', r.raison);
    end if;
  end loop;
  -- Son nom de famille seul (« Mme Quartefeuille », « Z. Quartefeuille ») est peut-être celui d'un proche : jamais retiré tout seul, toujours compté et montré.
  familles := array(select distinct y from unnest(noms_f || array(select regexp_replace(a, '^.*\s', '') from unnest(noms) a)) y where length(y) >= 3);
  a_relire := eff_chercher(p_org, eff_crible(familles, '{}'), (select string_agg(eff_motif_nom(y), '|') from unnest(familles) y), cs || docs_gardes, avant);
  -- Un nom qui n'est pas celui d'une fiche attend un oui : combien de lignes le portent, et lesquelles.
  foreach un_nom in array attente loop
    candidats := candidats || (jsonb_build_object('nom', un_nom) || eff_chercher(p_org, eff_crible(array[un_nom], '{}'), eff_motif_nom(un_nom), cs || docs_gardes, avant));
  end loop;

  return jsonb_strip_nulls(jsonb_build_object(
    'nom', nom_affiche, 'entreprises', coalesce(entreprises, '[]'::jsonb), 'dossiers_effaces', coalesce(refs_supprimes, '[]'::jsonb), 'dossiers_gardes', coalesce(refs_gardes, '[]'::jsonb),
    'efface', (select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) from jsonb_each(efface) z(k, v) where v <> '0'::jsonb),
    'remplace', (select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) from jsonb_each(remplace) z(k, v) where v <> '0'::jsonb),
    'garde', garde, 'reste', reste, 'fichiers', fichiers, 'homonymes', homonymes, 'ecartes', ecartes, 'extraits', passe -> 'extraits', 'a_relire', a_relire, 'candidats', candidats, 'anciennes', cardinality(anciens),
    'cherches', to_jsonb(array(select distinct y from unnest(dits || noms || mails || tels) y order by 1)), 'numeros_partages', cardinality(tels_partages), 'conversations_gardees', relies,
    'cibles', to_jsonb(array(select distinct y from unnest(cs || anciens || vs || ss) y order by 1)), 'distincts', to_jsonb(distincts), 'noms_de', to_jsonb(array(select distinct y from unnest(noms_de) y where y is not null order by 1))));
end
$$;
revoke all on function effacer_personne_interne(uuid, uuid[], uuid[], uuid[], uuid[], text[], jsonb, effacements) from public, anon, authenticated;

-- Écrire au registre : des identifiants internes et des comptes, rien qui désigne la personne hors de la base, pas même une empreinte (un numéro de téléphone haché
-- se retrouve en essayant tous les numéros).
create or replace function noter_effacement(p_org uuid, p_genre text, p_bilan jsonb) returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare
  recu uuid;
begin
  insert into effacements (organisation_id, genre, fait_par, cibles, distincts, noms_de, perimetre)
    values (p_org, p_genre, auth.uid(), array(select jsonb_array_elements_text(coalesce(p_bilan -> 'cibles', '[]'::jsonb))::uuid), array(select jsonb_array_elements_text(coalesce(p_bilan -> 'distincts', '[]'::jsonb))::uuid),
      array(select jsonb_array_elements_text(coalesce(p_bilan -> 'noms_de', '[]'::jsonb))::uuid),
      jsonb_build_object('efface', coalesce(p_bilan -> 'efface', '{}'::jsonb), 'remplace', coalesce(p_bilan -> 'remplace', '{}'::jsonb), 'fichiers', coalesce(p_bilan -> 'fichiers', '0'::jsonb)))
    returning id into recu;
  return recu;
end
$$;
revoke all on function noter_effacement(uuid, text, jsonb) from public, anon, authenticated;

-- « statement_timeout » : PostgREST le lit sur la fonction et l'applique à l'appel (8 secondes sinon). Relire toute l'agence peut demander plus.
create or replace function effacer_personne(p_clients uuid[] default '{}', p_conversations uuid[] default '{}', p_distincts uuid[] default '{}', p_essai boolean default true, p_jeton text default null, p_noms text[] default '{}', p_saisi jsonb default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp set statement_timeout = '60s' as $$
declare
  org uuid := mon_organisation();
  b jsonb;
  jeton text;
  recu uuid;
begin
  if org is null or not coalesce(est_super_admin(), false) then raise exception 'Réservé à l''administration générale' using errcode = '42501'; end if;
  if cardinality(coalesce(p_clients, '{}')) + cardinality(coalesce(p_conversations, '{}')) > 20 or cardinality(coalesce(p_distincts, '{}')) > 200 or cardinality(coalesce(p_noms, '{}')) > 50 then raise exception 'Une personne à la fois' using errcode = '22023'; end if;
  if p_saisi is not null then
    -- Un nom de famille seul effacerait des inconnus : il faut le prénom avec, un numéro entier ou une adresse.
    if jsonb_typeof(p_saisi) <> 'object' or length(p_saisi::text) > 1000 then raise exception 'Saisie invalide' using errcode = '22023'; end if;
    if not (length(btrim(coalesce(p_saisi ->> 'prenom', ''))) >= 2 and length(btrim(coalesce(p_saisi ->> 'nom', ''))) >= 2) and (coalesce(btrim(p_saisi ->> 'prenom'), '') || coalesce(btrim(p_saisi ->> 'nom'), '') <> ''
        or (eff_motif_telephone(p_saisi ->> 'telephone') is null and coalesce(p_saisi ->> 'email', '') !~ '^\s*[^@\s]+@[^@\s]+\.[^@\s]+\s*$')) then return jsonb_build_object('refus', 'saisie'); end if;
  elsif cardinality(coalesce(p_clients, '{}')) + cardinality(coalesce(p_conversations, '{}')) = 0 then raise exception 'Une personne à la fois' using errcode = '22023';
  end if;
  begin
    b := effacer_personne_interne(org, p_clients, p_conversations, p_distincts, '{}', p_noms, p_saisi, null);
    if b ->> 'refus' = 'introuvable' then raise exception 'Personne introuvable dans votre agence' using errcode = '42501'; end if;
    -- Saisie sans la moindre trace : le dire, sans écrire au registre.
    if not b ? 'refus' and b -> 'efface' = '{}' and b -> 'remplace' = '{}' and jsonb_array_length(b -> 'garde') = 0 and (b #>> '{a_relire,n}')::integer = 0 and p_saisi is not null then b := jsonb_build_object('refus', 'aucune_trace'); end if;
    -- Le contrôle final a trouvé quelque chose que la passe n'a pas su retirer : rien ne s'efface, jamais « plus rien » quand il reste quelque chose.
    if b -> 'reste' <> '{}'::jsonb then b := jsonb_build_object('refus', 'reste', 'reste', b -> 'reste', 'nom', b -> 'nom'); end if;
    -- Un refus ne touche rien (les contrôles passent avant la première écriture). L'exception le garantit même si un contrôle futur arrivait trop tard.
    if b ? 'refus' then raise exception 'refus' using errcode = 'GE250'; end if;
    jeton := md5((b - 'nom' - 'cherches')::text);
    -- L'essai a tout fait : il s'annule ici et ne garde que le compte.
    if coalesce(p_essai, true) then raise exception 'essai' using errcode = 'GE248'; end if;
    if p_jeton is distinct from jeton then raise exception 'perime' using errcode = 'GE249'; end if;
    recu := noter_effacement(org, 'personne', b);
    insert into journal (organisation_id, user_id, table_name, action, cible, libelle, details) values (org, auth.uid(), 'effacements', 'delete', recu::text, '', jsonb_build_object('lignes', (select coalesce(sum(v::integer), 0) from jsonb_each_text(b -> 'efface') x(k, v)), 'fichiers', b -> 'fichiers'));
  exception
    when sqlstate 'GE248' then return (b - 'cibles' - 'distincts' - 'noms_de') || jsonb_build_object('essai', true, 'jeton', jeton);
    when sqlstate 'GE249' then return jsonb_build_object('refus', 'perime');
    when sqlstate 'GE250' then return b;
  end;
  perform set_config('gestion.effacement', '', true);
  return (b - 'cibles' - 'distincts' - 'noms_de' - 'nom' - 'cherches' - 'extraits') || jsonb_build_object('essai', false, 'recu', recu, 'fait_le', now());
end
$$;
revoke all on function effacer_personne(uuid[], uuid[], uuid[], boolean, text, text[], jsonb) from public, anon;
grant execute on function effacer_personne(uuid[], uuid[], uuid[], boolean, text, text[], jsonb) to authenticated;

-- Le registre de l'organisation, pour son administration générale : date, portée, comptes. Pas les identifiants.
create or replace function effacements_faits(p_org uuid default null) returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if mon_organisation() is null or not coalesce(est_super_admin(), false) or coalesce(p_org, mon_organisation()) <> mon_organisation() then raise exception 'Réservé à l''administration générale' using errcode = '42501'; end if;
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
-- À blanc d'abord : la liste de ce qui serait refait, ligne par ligne du registre, et un jeton. Puis le même appel avec p_essai = false et ce jeton.
--   a_refaire : la personne ou l'agence est revenue avec la sauvegarde ;      deja_fait : rien à reprendre ;
--   a_revoir  : elle a un voyage en cours, un solde, un dossier ou un message d'après l'effacement. Rien n'est touché : à décider depuis l'écran ;
--   sans_cible: effacement fait sur un nom saisi, sans fiche. Le registre ne garde pas les noms : à refaire depuis l'écran avec la demande reçue.
-- « ok » est faux dès qu'il reste quelque chose à faire à la main.
create or replace function rejouer_effacements(p_registre jsonb default '[]', p_essai boolean default true, p_jeton text default null) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  e effacements;
  b jsonb;
  liste jsonb := '[]';
  etat text;
  jeton text;
  sortie jsonb;
begin
  if jsonb_typeof(coalesce(p_registre, '[]'::jsonb)) <> 'array' then raise exception 'Registre attendu : la liste rendue par registre_effacements()' using errcode = '22023'; end if;
  begin
    insert into effacements select * from jsonb_populate_recordset(null::effacements, coalesce(p_registre, '[]'::jsonb)) on conflict (id) do nothing;
    for e in select * from effacements order by fait_le, id loop
      b := '{}';
      if not exists (select 1 from organisations where id = e.organisation_id) then etat := 'deja_fait';
      elsif e.genre = 'organisation' then
        if to_regprocedure('public.effacer_organisation_interne(uuid)') is null then raise exception 'migration 249 absente : effacement d''une organisation non rejoué'; end if;
        execute 'select effacer_organisation_interne($1)' into b using e.organisation_id;
        if b ? 'refus' then raise exception 'effacement % (agence) non rejoué : %', e.id, b ->> 'refus'; end if;
        etat := 'a_refaire';
      elsif cardinality(e.cibles) = 0 then etat := 'sans_cible';
      else
        b := effacer_personne_interne(e.organisation_id, '{}', '{}', '{}', '{}', '{}', null, e);
        etat := case when b ->> 'refus' = 'a_revoir' then 'a_revoir' when b ? 'refus' then null when b -> 'efface' = '{}' and b -> 'remplace' = '{}' then 'deja_fait' else 'a_refaire' end;
        if etat is null then raise exception 'effacement % non rejoué : %', e.id, b ->> 'refus'; end if;
      end if;
      if etat = 'a_refaire' then update effacements set rejoue_le = now() where id = e.id; end if;
      liste := liste || jsonb_strip_nulls(jsonb_build_object('id', e.id, 'genre', e.genre, 'organisation_id', e.organisation_id, 'fait_le', e.fait_le, 'etat', etat, 'efface', b -> 'efface', 'remplace', b -> 'remplace', 'dossiers', coalesce(b -> 'dossiers', b -> 'dossiers_effaces'),
        'reste', nullif(b -> 'reste', '{}'::jsonb), 'fichiers', b -> 'fichiers'));
    end loop;
    jeton := md5(liste::text);
    sortie := jsonb_build_object('ok', not exists (select 1 from jsonb_array_elements(liste) l where l ->> 'etat' in ('a_revoir', 'sans_cible') or l ? 'reste'), 'essai', coalesce(p_essai, true), 'registre', jsonb_array_length(liste),
      'rejoues', (select count(*) from jsonb_array_elements(liste) l where l ->> 'etat' = 'a_refaire'), 'liste', liste);
    if coalesce(p_essai, true) then raise exception 'essai' using errcode = 'GE248'; end if;
    if p_jeton is distinct from jeton then raise exception 'perime' using errcode = 'GE249'; end if;
  exception
    when sqlstate 'GE248' then return sortie || jsonb_build_object('jeton', jeton);
    when sqlstate 'GE249' then raise exception 'La base ou le registre a changé depuis le passage à blanc : relancer rejouer_effacements(registre), relire la liste, puis donner son jeton' using errcode = '22023';
  end;
  perform set_config('gestion.effacement', '', true);
  return sortie || jsonb_build_object('fichiers_en_attente', (select count(*) from fichiers_a_effacer));
end
$$;
revoke all on function registre_effacements(), rejouer_effacements(jsonb, boolean, text) from public, anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function registre_effacements(), rejouer_effacements(jsonb, boolean, text) to service_role;
    grant select on effacements, fichiers_a_effacer to service_role;
  end if;
end
$$;

commit;
