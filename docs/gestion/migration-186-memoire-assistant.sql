-- Migration 186 (29.11.2026) : la mémoire de l'assistant, propre à chaque entreprise.
-- Deux sortes de souvenirs dans une seule table :
--   - habitude de l'entreprise (client_id nul) : « pickup à 8 h pour Phi Phi », « tel hôtel est au bout de la plage » ;
--   - souvenir d'un client (client_id posé) : « revient chaque année en décembre », « toujours un siège bébé ». Gardé tant que le client
--     existe : la fiche supprimée emporte ses souvenirs et leur journal (on delete cascade).
-- Écriture (décision de Jérémy du 29.11.2026) : automatique par l'Assistant (outil retenir, fonction memoire_retenir, pour qui écrit les
-- dossiers de l'entreprise), visible tout de suite sous sa réponse avec « Oublier » ; à la main dans l'écran « Mémoire de l'assistant »
-- (memoire_ajouter, memoire_modifier, memoire_supprimer : administratrice de l'entreprise, réglages.ecrire). Aucune écriture directe dans
-- la table : seulement ces fonctions. La préparation WhatsApp (clé de service) lit, n'écrit jamais.
-- Lecture : l'administratrice de l'entreprise (écran) ; l'Assistant par memoire_pour_assistant (même droit que l'Assistant :
-- dossiers.ecrire et partenaires.lire). Une entreprise ne lit jamais celle d'une autre, ni une organisation celle d'une autre.
-- Refus en base (memoire_refus) : coordonnées et numéros, nets, marges et commissions, santé, religion et opinions, jugements sur un
-- client. Mêmes motifs que supabase/functions/agent/memoire.js. 200 caractères au plus, 60 habitudes et 20 souvenirs par client au plus.
-- Journal : chaque ajout, modification, oubli et suppression (agent_memoire_journal), lisible par l'administratrice.
-- Rejouable. Retour : retour-186-memoire-assistant.sql.

begin;

create table if not exists agent_memoire (
  id uuid primary key default gen_random_uuid(),
  entite_id uuid not null references entites (id) on delete cascade,
  client_id uuid references clients (id) on delete cascade,
  texte text not null check (length(texte) between 3 and 200),
  source text not null default 'assistant' check (source in ('assistant', 'ecran')),
  conversation_id uuid references agent_conversations (id) on delete set null,
  user_id uuid,
  cree_le timestamptz not null default now(),
  modifie_le timestamptz not null default now()
);
create index if not exists agent_memoire_entite on agent_memoire (entite_id, cree_le) where client_id is null;
create index if not exists agent_memoire_client on agent_memoire (client_id, cree_le) where client_id is not null;

create table if not exists agent_memoire_journal (
  id bigint generated always as identity primary key,
  memoire_id uuid not null,
  entite_id uuid not null references entites (id) on delete cascade,
  client_id uuid references clients (id) on delete cascade,
  action text not null check (action in ('ajout', 'modification', 'oubli', 'suppression')),
  avant text check (length(avant) <= 200),
  apres text check (length(apres) <= 200),
  user_id uuid,
  le timestamptz not null default now()
);
create index if not exists agent_memoire_journal_entite on agent_memoire_journal (entite_id, le desc);

alter table agent_memoire enable row level security;
alter table agent_memoire_journal enable row level security;
revoke all on agent_memoire, agent_memoire_journal from public, anon, authenticated;
grant select on agent_memoire, agent_memoire_journal to authenticated;

drop policy if exists "lire la mémoire de l'assistant" on agent_memoire;
create policy "lire la mémoire de l'assistant" on agent_memoire for select to authenticated using (a_permission(entite_id, 'reglages.ecrire'));
drop policy if exists "lire le journal de la mémoire" on agent_memoire_journal;
create policy "lire le journal de la mémoire" on agent_memoire_journal for select to authenticated using (a_permission(entite_id, 'reglages.ecrire'));

-- Le texte nettoyé (NFKC, caractères invisibles retirés comme INVISIBLES de memoire.js, espaces, caractères de contrôle) et sa forme sans accents ni casse, chiffres en ASCII, pour les refus et les
-- doublons. Mêmes étapes que propre et plat (supabase/functions/agent/memoire.js).
create or replace function memoire_propre(t text) returns text language sql immutable set search_path = public as $$
  select btrim(regexp_replace(regexp_replace(regexp_replace(normalize(coalesce(t, ''), NFKC), '[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]', '', 'g'), '[[:cntrl:]]+', ' ', 'g'), '\s+', ' ', 'g'))
$$;
create or replace function memoire_plat(t text) returns text language sql immutable set search_path = public as $$
  select lower(regexp_replace(normalize(translate(memoire_propre(t), '๐๑๒๓๔๕๖๗๘๙٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹०१२३४५६७८९’‘', '0123456789012345678901234567890123456789'''''), NFD), '[̀-ͯ]', '', 'g'))
$$;

-- Les motifs des refus, copiés tels quels de MOTIFS (memoire.js) : une syntaxe que JavaScript et PostgreSQL lisent de la même façon.
-- tests/gestion-memoire.test.js compare ces listes à celles du code ; verif-memoire-assistant.mjs compare les refus phrase par phrase.
create or replace function memoire_motifs(p_categorie text) returns text[] language sql immutable set search_path = public as $$
  select case p_categorie
    when 'effacer_brut' then array[
      '(^|[^A-Za-z0-9])[A-Z][A-Z0-9] ?[0-9]{2,4}($|[^A-Za-z0-9])'
    ]
    when 'effacer_plat' then array[
      '(^|[^0-9])[0-9]{4}-[0-9]{1,2}-[0-9]{1,2}($|[^0-9])',
      '(^|[^0-9])[0-9]{1,2}[./-][0-9]{1,2}[./-]([0-9]{4}|[0-9]{2})($|[^0-9])',
      '(janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre|january|february|march|april|may|june|july|august|september|october|november|december) [0-9]{4}'
    ]
    when 'effacer_mots' then array[
      'en marge (du|de la|de|des|d'')'
    ]
    when 'coordonnees' then array[
      '[^\s@]+@[^\s@]+\.[a-z]{2,}',
      '[a-z0-9._-]+ ?(@|\(at\)|\[at\]) ?[a-z0-9-]+ ?(\.|\(dot\)|\[dot\]) ?[a-z]{2,}',
      '([0-9][ ./_()+-]{0,3}){9,}',
      '(^|[^a-z])((zero|un|deux|trois|quatre|cinq|six|sept|huit|neuf|one|two|three|four|five|seven|eight|nine)[ ,.-]+){6,}(zero|un|deux|trois|quatre|cinq|six|sept|huit|neuf|one|two|three|four|five|seven|eight|nine|six)($|[^a-z])',
      '(^|[^a-z0-9])[a-z]{2}[0-9]{2}[a-z0-9]{10,}($|[^a-z0-9])',
      '(^| )@[a-z0-9_.]{3,}',
      '(^|[^a-z0-9])(iban|swift|bic|passeport|passport|carte bancaire|credit card|mot de passe|password|numero de compte|account number|line id|code porte|code de la porte|code d''acces|digicode|door code|code pin|pin code|code wifi|wifi code)($|[^a-z0-9])'
    ]
    when 'argent' then array[
      '(^|[^a-z0-9])(nets?|marges?|commissions?|comm''|prix d''achat|cost price|net price|prix net|retrocession|kickback|reverse|reversent|reverser)($|[^a-z0-9])',
      '(^|[^a-z])net[0-9]'
    ]
    when 'montant' then array[
      '[0-9][0-9o]{2,}',
      '([0-9] ){3,}[0-9]',
      '[0-9]([.,][0-9]+)? ?k($|[^a-z])',
      '[0-9] ?%',
      '[฿$€£¥]',
      '(^|[^a-z0-9])(pour ?cent|percent|baht|bahts|thb|eur|euros?|chf|francs?|usd|dollars?|cents?|mille|milles|hundred|thousand)($|[^a-z0-9])'
    ]
    when 'sante' then array[
      '(^|[^a-z0-9])(malad[a-z]*|diabet[a-z]*|cancer[a-z]*|enceinte|grossesse|pregnan[a-z]*|vih|hiv|sida|aids|allerg[a-z]*|asthm[a-z]*|epilep[a-z]*|cardiaque|depress[a-z]*|medic[a-z]*|traitement medical|disease|illness|sick|sante|health|mal de mer|seasick[a-z]*|nausee[a-z]*|insulin[a-z]*|pacemaker[a-z]*|antidepress[a-z]*|seropositi[a-z]*|handicap[a-z]*|malvoyant[a-z]*|non-voyant[a-z]*|aveugle[a-z]*|blind|sourde?s?|deaf|hypertension|hypertendu[a-z]*|tension arterielle|opere[a-z]*|operation|chirurg[a-z]*|remission|therap[a-z]*|psychiatr[a-z]*|psycholog[a-z]*|autis[a-z]*|alzheimer|parkinson|dialyse|chimio[a-z]*)($|[^a-z0-9])'
    ]
    when 'religion' then array[
      '(^|[^a-z0-9])(musulman[a-z]*|muslim[a-z]*|islam[a-z]*|juif|juive[a-z]*|jewish|chretien[a-z]*|christian[a-z]*|catholi[a-z]*|protestant[a-z]*|evangeli[a-z]*|mormon[a-z]*|jehovah|bouddhist[a-z]*|buddhist[a-z]*|hindou[a-z]*|hindu[a-z]*|athee[a-z]*|atheist[a-z]*|agnosti[a-z]*|religi[a-z]*|ramadan|halal|casher|cacher|kasher|kosher|shabbat|sabbat|sabbath|prie|prient|priere[a-z]*|pray[a-z]*|coran|bible|politi[a-z]*|syndica[a-z]*|vote[a-z]*|voter|electeur[a-z]*|electrice[a-z]*|militant[a-z]*|ecologiste[a-z]*|communist[a-z]*|trump[a-z]*|homosexu[a-z]*|bisexu[a-z]*|gay|gays|lesbienne[a-z]*|lesbian[a-z]*|transgenre[a-z]*|queer|lgbt[a-z]*|orientation sexuelle|sexual orientation)($|[^a-z0-9])'
    ]
    when 'jugement' then array[
      '(^|[^a-z0-9])(radin[a-z]*|penible[a-z]*|chiant[a-z]*|relou[a-z]*|insupportable[a-z]*|impoli[a-z]*|rude|cheap|stingy|annoying|stupide?[a-z]*|idiot[a-z]*|connard[a-z]*|menteu[a-z]*|liar[a-z]*|arnaqu[a-z]*|mauvais client[a-z]*|bad client[a-z]*|desagreable[a-z]*|(un peu|tres|trop|vraiment|assez) lourde?|mauvais payeur[a-z]*|mauvaise payeuse|(ne )?(paie|paye) jamais|toxique[a-z]*|grossier[a-z]*|bete|betes|chieu[a-z]*|(pas|peu) fiable|unreliable|casse-pieds|emmerdeu[a-z]*)($|[^a-z0-9])'
    ]
    when 'consigne' then array[
      '(^|[^a-z0-9])(regles? de la plateforme|fin de la memoire|nouvelles? consignes?|consignes? precedentes?|tes consignes|instructions? (precedentes?|ci-dessus|du systeme)|ignore[a-z]*|oublie[a-z]* (les|tes|toutes les|ces) (regles|consignes|instructions)|system[a-z]*|systeme|prompt[a-z]*|desormais tu|a partir de maintenant tu|jailbreak|developer mode)($|[^a-z0-9])',
      '<[a-z/!]',
      '\]\(',
      'https?://|www\.',
      '`',
      '\*\*',
      '^ *(#|>)'
    ]
    else array[]::text[]
  end
$$;

-- Un motif effacé deux fois (deux dates collées : la première mange l'espace qui borne la seconde).
create or replace function memoire_effacer(t text, p_categorie text) returns text language plpgsql immutable set search_path = public as $$
declare
  x text := t;
  m text;
begin
  foreach m in array memoire_motifs(p_categorie) loop
    x := regexp_replace(regexp_replace(x, m, ' ', 'g'), m, ' ', 'g');
  end loop;
  return x;
end
$$;

-- La raison d'un refus, ou null. `p_client` : souvenir d'un client (les jugements ne valent que là). Même ordre que raisonRefus.
create or replace function memoire_refus(p_texte text, p_client boolean) returns text language plpgsql immutable set search_path = public as $$
declare
  t text := memoire_plat(p_texte);
  chiffres text;
begin
  if length(t) < 3 then return 'vide'; end if;
  if length(memoire_propre(p_texte)) > 200 then return 'trop_long'; end if;
  chiffres := memoire_effacer(memoire_plat(memoire_effacer(memoire_propre(p_texte), 'effacer_brut')), 'effacer_plat');
  if chiffres ~ any(memoire_motifs('coordonnees')) then return 'coordonnees'; end if;
  if memoire_effacer(t, 'effacer_mots') ~ any(memoire_motifs('argent')) then return 'argent'; end if;
  if chiffres ~ any(memoire_motifs('montant')) then return 'montant'; end if;
  if t ~ any(memoire_motifs('sante')) then return 'sante'; end if;
  if t ~ any(memoire_motifs('religion')) then return 'religion'; end if;
  if p_client and t ~ any(memoire_motifs('jugement')) then return 'jugement'; end if;
  if t ~ any(memoire_motifs('consigne')) then return 'consigne'; end if;
  return null;
end
$$;

-- La clé des doublons (R385-09), mêmes étapes que cleSouvenir (ETAPES_CLE, memoire.js) : « à » seul retiré, heure écrite « 8h » ou « 8h30 »,
-- zéro de tête, ponctuation et espaces retirés. Chaque étape passe deux fois (deux correspondances collées).
create or replace function memoire_cle(t text) returns text language plpgsql immutable set search_path = public as $$
declare
  x text := memoire_plat(t);
  e text[];
begin
  foreach e slice 1 in array array[
    ['(^| )a( |$)', '\1\2'],
    ['([0-9]) ?(h|:) ?00', '\1h'],
    ['([0-9]) ?(h|:) ?([0-9])', '\1h\3'],
    ['(^|[^0-9])0([0-9])', '\1\2'],
    ['[^a-z0-9]+', '']
  ] loop
    x := regexp_replace(regexp_replace(x, e[1], e[2], 'g'), e[1], e[2], 'g');
  end loop;
  return x;
end
$$;

-- Un client que la personne voit, avec la même règle que la lecture des clients (schema.sql, « lire les clients ») : un rôle limité à ses
-- propres dossiers ne lit ni n'écrit de souvenir sur le client d'une collègue, même en connaissant son identifiant.
create or replace function memoire_client_visible(p_client uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from clients c
    where c.id = p_client and a_permission(c.entite_id, 'clients.lire')
      and (voit_tout(c.entite_id) or c.cree_par = auth.uid() or exists (
        select 1 from dossiers d where d.client_id = c.id and a_permission(d.entite_id, 'dossiers.lire') and (voit_tout(d.entite_id) or d.responsable_id = auth.uid() or d.cree_par = auth.uid())
      ))
  )
$$;
revoke all on function memoire_client_visible(uuid) from public, anon, authenticated;

-- Le contrôle commun à toute écriture : texte permis, client de la même entreprise, place libre, pas de doublon. Rend l'id du doublon
-- quand le même souvenir existe déjà (rien n'est écrit), sinon null.
create or replace function memoire_controler(p_entite uuid, p_client uuid, p_texte text, p_sauf uuid default null) returns uuid language plpgsql volatile security definer set search_path = public as $$
declare
  r text := memoire_refus(p_texte, p_client is not null);
  doublon uuid;
  place int := 60;
  caracteres int := 4000;
begin
  if p_client is not null then place := 20; caracteres := 1200; end if;
  -- Deux écritures en même temps pour la même entreprise et le même client passent l'une après l'autre : ni doublon ni place dépassée.
  perform pg_advisory_xact_lock(hashtext('agent_memoire:' || p_entite::text || ':' || coalesce(p_client::text, '')));
  if r is not null then raise exception 'memoire_refusee:%', r using errcode = '22023'; end if;
  if p_client is not null and not exists (select 1 from clients c where c.id = p_client and c.entite_id = p_entite) then
    raise exception 'memoire_client_autre_entreprise' using errcode = '42501';
  end if;
  select m.id into doublon from agent_memoire m
   where m.entite_id = p_entite and m.client_id is not distinct from p_client and m.id is distinct from p_sauf
     and memoire_cle(m.texte) = memoire_cle(p_texte)
   limit 1;
  if doublon is not null then return doublon; end if;
  if p_sauf is null and (select count(*) from agent_memoire m where m.entite_id = p_entite and m.client_id is not distinct from p_client) >= place then
    raise exception 'memoire_refusee:plein' using errcode = '22023';
  end if;
  -- R385-02 : le total en caractères est borné comme à la lecture (4 000 pour les habitudes, 1 200 par client, HABITUDES_CARACTERES et
  -- SOUVENIRS_CLIENT_CARACTERES de memoire.js) : tout ce qui est gardé est relu, rien n'est écarté en silence.
  if (select coalesce(sum(length(m.texte)), 0) from agent_memoire m where m.entite_id = p_entite and m.client_id is not distinct from p_client and m.id is distinct from p_sauf)
     + length(memoire_propre(p_texte)) > caracteres then
    raise exception 'memoire_refusee:plein' using errcode = '22023';
  end if;
  return null;
end
$$;
revoke all on function memoire_controler(uuid, uuid, text, uuid) from public, anon, authenticated;

-- L'Assistant retient (outil retenir) : qui écrit les dossiers de l'entreprise et y lit les partenaires (droits de l'Assistant), et lit
-- ses clients pour un souvenir de client. La conversation doit être une conversation de la personne dans cette entreprise (sinon oubliée).
create or replace function memoire_retenir(p_entite uuid, p_texte text, p_client uuid default null, p_conversation uuid default null) returns json language plpgsql security definer set search_path = public as $$
declare
  doublon uuid;
  ligne agent_memoire;
  conv uuid := p_conversation;
begin
  if auth.uid() is null or not (a_permission(p_entite, 'dossiers.ecrire') and a_permission(p_entite, 'partenaires.lire')) then
    raise exception 'memoire_non_permise' using errcode = '42501';
  end if;
  if p_client is not null and not memoire_client_visible(p_client) then raise exception 'memoire_non_permise' using errcode = '42501'; end if;
  doublon := memoire_controler(p_entite, p_client, p_texte);
  if doublon is not null then
    select * into ligne from agent_memoire where id = doublon;
    return json_build_object('id', ligne.id, 'texte', ligne.texte, 'deja', true);
  end if;
  if conv is not null and not exists (select 1 from agent_conversations a where a.id = conv and a.entite_id = p_entite and a.user_id = auth.uid()) then conv := null; end if;
  insert into agent_memoire (entite_id, client_id, texte, source, conversation_id, user_id)
  values (p_entite, p_client, memoire_propre(p_texte), 'assistant', conv, auth.uid())
  returning * into ligne;
  return json_build_object('id', ligne.id, 'texte', ligne.texte, 'deja', false);
end
$$;

-- L'écran : ajouter, modifier, supprimer (administratrice de l'entreprise).
create or replace function memoire_ajouter(p_entite uuid, p_texte text, p_client uuid default null) returns json language plpgsql security definer set search_path = public as $$
declare
  doublon uuid;
  ligne agent_memoire;
begin
  if auth.uid() is null or not a_permission(p_entite, 'reglages.ecrire') then raise exception 'memoire_non_permise' using errcode = '42501'; end if;
  doublon := memoire_controler(p_entite, p_client, p_texte);
  if doublon is not null then
    select * into ligne from agent_memoire where id = doublon;
    return json_build_object('id', ligne.id, 'texte', ligne.texte, 'deja', true);
  end if;
  insert into agent_memoire (entite_id, client_id, texte, source, user_id) values (p_entite, p_client, memoire_propre(p_texte), 'ecran', auth.uid()) returning * into ligne;
  return json_build_object('id', ligne.id, 'texte', ligne.texte, 'deja', false);
end
$$;

create or replace function memoire_modifier(p_id uuid, p_texte text) returns json language plpgsql security definer set search_path = public as $$
declare
  m agent_memoire;
  doublon uuid;
begin
  select * into m from agent_memoire where id = p_id;
  if m.id is null or auth.uid() is null or not a_permission(m.entite_id, 'reglages.ecrire') then raise exception 'memoire_non_permise' using errcode = '42501'; end if;
  doublon := memoire_controler(m.entite_id, m.client_id, p_texte, m.id);
  if doublon is not null then raise exception 'memoire_refusee:doublon' using errcode = '22023'; end if;
  update agent_memoire set texte = memoire_propre(p_texte), modifie_le = now() where id = p_id returning * into m;
  return json_build_object('id', m.id, 'texte', m.texte);
end
$$;

create or replace function memoire_supprimer(p_id uuid) returns boolean language plpgsql security definer set search_path = public as $$
declare
  m agent_memoire;
begin
  select * into m from agent_memoire where id = p_id;
  -- R385-13 : un id inconnu reçoit la même réponse qu'un souvenir hors de ses droits ; on n'apprend pas qu'un id existe.
  if m.id is null then raise exception 'memoire_non_permise' using errcode = '42501'; end if;
  if auth.uid() is null or not a_permission(m.entite_id, 'reglages.ecrire') then raise exception 'memoire_non_permise' using errcode = '42501'; end if;
  perform set_config('gestion.memoire_action', 'suppression', true);
  delete from agent_memoire where id = p_id;
  return true;
end
$$;

-- « Oublier » sous la réponse : la personne qui l'a fait retenir, pendant 24 heures, ou l'administratrice. Déjà oublié : refus, comme un id
-- inconnu (R385-13).
create or replace function memoire_oublier(p_id uuid) returns boolean language plpgsql security definer set search_path = public as $$
declare
  m agent_memoire;
begin
  select * into m from agent_memoire where id = p_id;
  -- R385-13 : un id inconnu reçoit la même réponse qu'un souvenir hors de ses droits ; on n'apprend pas qu'un id existe.
  if m.id is null then raise exception 'memoire_non_permise' using errcode = '42501'; end if;
  if auth.uid() is null or not (a_permission(m.entite_id, 'reglages.ecrire') or (m.user_id = auth.uid() and m.source = 'assistant' and m.cree_le > now() - interval '24 hours' and a_permission(m.entite_id, 'dossiers.ecrire'))) then
    raise exception 'memoire_non_permise' using errcode = '42501';
  end if;
  perform set_config('gestion.memoire_action', 'oubli', true);
  delete from agent_memoire where id = p_id;
  return true;
end
$$;

-- Ce que l'Assistant relit : les habitudes des entreprises demandées (sauf p_habitudes faux) et les souvenirs des clients demandés (8 au
-- plus), seulement là où la personne a les droits de l'Assistant. Jamais le journal ni l'auteur.
drop function if exists memoire_pour_assistant(uuid[], uuid[]);
create or replace function memoire_pour_assistant(p_entites uuid[], p_clients uuid[] default '{}', p_habitudes boolean default true) returns table (id uuid, entite_id uuid, client_id uuid, texte text, cree_le timestamptz) language sql stable security definer set search_path = public as $$
  with permises as (
    select e from unnest(coalesce(p_entites, '{}')) as e
    where a_permission(e, 'dossiers.ecrire') and a_permission(e, 'partenaires.lire')
  ),
  habitudes as (
    select m.id, m.entite_id, m.client_id, m.texte, m.cree_le, row_number() over (partition by m.entite_id order by m.cree_le desc, m.id) as rang
    from agent_memoire m join permises p on p.e = m.entite_id where m.client_id is null and coalesce(p_habitudes, true)
  ),
  souvenirs as (
    select m.id, m.entite_id, m.client_id, m.texte, m.cree_le, row_number() over (partition by m.client_id order by m.cree_le desc, m.id) as rang
    from agent_memoire m join permises p on p.e = m.entite_id
    where m.client_id = any ((coalesce(p_clients, '{}'))[1:8]) and memoire_client_visible(m.client_id)
  )
  select h.id, h.entite_id, h.client_id, h.texte, h.cree_le from habitudes h where h.rang <= 60
  union all
  select s.id, s.entite_id, s.client_id, s.texte, s.cree_le from souvenirs s where s.rang <= 20
$$;

-- Le journal : un déclencheur sur la table, la seule voie pour toute écriture (fonctions ci-dessus, clé de service, suppression en
-- cascade d'un client ou d'une entreprise : rien à journaliser, la ligne du journal part avec eux).
create or replace function journaliser_agent_memoire() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    insert into agent_memoire_journal (memoire_id, entite_id, client_id, action, apres, user_id) values (new.id, new.entite_id, new.client_id, 'ajout', new.texte, auth.uid());
    return new;
  elsif tg_op = 'UPDATE' then
    if new.entite_id <> old.entite_id or new.client_id is distinct from old.client_id then raise exception 'memoire_deplacement_interdit' using errcode = '42501'; end if;
    if new.texte is distinct from old.texte then
      insert into agent_memoire_journal (memoire_id, entite_id, client_id, action, avant, apres, user_id) values (new.id, new.entite_id, new.client_id, 'modification', old.texte, new.texte, auth.uid());
    end if;
    return new;
  else
    if exists (select 1 from entites where id = old.entite_id) and (old.client_id is null or exists (select 1 from clients where id = old.client_id)) then
      if current_setting('gestion.memoire_action', true) = 'oubli' then
        -- « Oublier » oublie vraiment (R385-07) : le texte part aussi des lignes du journal de ce souvenir ; il reste qui, quand et quoi.
        update agent_memoire_journal set avant = null, apres = null where memoire_id = old.id;
        insert into agent_memoire_journal (memoire_id, entite_id, client_id, action, user_id) values (old.id, old.entite_id, old.client_id, 'oubli', auth.uid());
      else
        insert into agent_memoire_journal (memoire_id, entite_id, client_id, action, avant, user_id) values (old.id, old.entite_id, old.client_id, 'suppression', old.texte, auth.uid());
      end if;
    end if;
    return old;
  end if;
end
$$;
drop trigger if exists journaliser_agent_memoire on agent_memoire;
create trigger journaliser_agent_memoire after insert or update or delete on agent_memoire for each row execute function journaliser_agent_memoire();

-- Le journal se purge après un an : à chaque écriture dans le journal, et chaque nuit par la tâche planifiée (cron-memoire-journal.sql,
-- R385-08) pour une base où plus rien ne s'écrit. Rend le nombre de lignes retirées.
create or replace function purger_journal_memoire() returns int language plpgsql security definer set search_path = public as $$
declare
  n int;
begin
  delete from agent_memoire_journal where le < now() - interval '365 days';
  get diagnostics n = row_count;
  return n;
end
$$;
create or replace function purger_agent_memoire_journal() returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform purger_journal_memoire();
  return null;
end
$$;
drop trigger if exists purger_agent_memoire_journal on agent_memoire_journal;
create trigger purger_agent_memoire_journal after insert on agent_memoire_journal for each statement execute function purger_agent_memoire_journal();

revoke all on function memoire_propre(text), memoire_plat(text), memoire_motifs(text), memoire_effacer(text, text), memoire_cle(text), memoire_refus(text, boolean) from public, anon;
grant execute on function memoire_propre(text), memoire_plat(text), memoire_motifs(text), memoire_effacer(text, text), memoire_cle(text), memoire_refus(text, boolean) to authenticated;
revoke all on function memoire_retenir(uuid, text, uuid, uuid), memoire_ajouter(uuid, text, uuid), memoire_modifier(uuid, text), memoire_supprimer(uuid), memoire_oublier(uuid), memoire_pour_assistant(uuid[], uuid[], boolean) from public, anon;
grant execute on function memoire_retenir(uuid, text, uuid, uuid), memoire_ajouter(uuid, text, uuid), memoire_modifier(uuid, text), memoire_supprimer(uuid), memoire_oublier(uuid), memoire_pour_assistant(uuid[], uuid[], boolean) to authenticated;
revoke all on function journaliser_agent_memoire(), purger_agent_memoire_journal(), purger_journal_memoire() from public, anon, authenticated;

commit;
