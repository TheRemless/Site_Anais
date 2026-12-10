-- Gestion : migration 275 (06.12.2026), « Signaler » : les retours de l'équipe à l'éditeur, leur fil de réponses, l'image jointe et les trois notifications
-- (refonte, lot Signaler, maquette D-reunie validée). À exécuter une seule fois, après les migrations 42, 156 et 177. Idempotente.
-- Retour : retour-275-signaler.sql. Contrôle : verif-signaler.mjs (Postgres en mémoire), puis verif-retours.mjs (tous les retours ensemble).
--
-- Qui voit quoi (contrôlé ICI, jamais seulement à l'écran) :
--   * l'auteur lit les siens et rien des autres (une personne de l'équipe ne voit que ses retours) ;
--   * l'éditeur (peut_voir_retours() : le compte « plateforme » de l'organisation éditrice, lui seul) lit tous les retours, de toutes les organisations :
--     c'est le produit de l'éditeur. Une administration générale, celle de l'organisation éditrice comprise, ne lit que les siens (décision du 06.12.2026,
--     assemblage de la refonte : une administratrice d'agence ne voit ni les retours des autres ni la liste de leurs noms).
--   * personne n'écrit une table directement : tout passe par les fonctions ci-dessous (security definer, search_path fixé, fermées à anon).
-- Notifications : retour.recu (l'éditeur), retour.precision (l'éditeur), retour.reponse (l'auteur). Aucun mot du retour ne part dans un push :
-- « Retour de <prénom>, <gravité> » à l'éditeur, « Réponse de <prénom> » à l'auteur. Le centre (la cloche) porte le titre du retour, lu par son destinataire seul.
-- L'image : bucket privé « retours-images », chemin « <user_id>/<retour_id>.<jpg|png|webp> », 3 Mo, ajoutée par son auteur, lue par lui et par l'éditeur.
begin;

do $$
begin
  if to_regprocedure('public.mon_organisation()') is null or to_regprocedure('public.organisation_editrice()') is null or to_regprocedure('public.notifier_sans_echec(uuid,text,jsonb,jsonb,text,text)') is null then
    raise exception 'migration 275 : jouer d''abord les migrations 42, 156 et 177';
  end if;
end $$;

-- ---- 1. Qui peut lire tous les retours ---------------------------------------------------------------------------------------------------------------------
create or replace function peut_voir_retours() returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(est_plateforme() and mon_organisation() is not null and mon_organisation() = organisation_editrice(), false)
$$;
revoke all on function peut_voir_retours() from public, anon;
grant execute on function peut_voir_retours() to authenticated;

-- ---- 2. Les tables ------------------------------------------------------------------------------------------------------------------------------------------
create table if not exists retours (
  id uuid primary key,
  organisation_id uuid not null references organisations (id) on delete cascade,
  entite_id uuid not null references entites (id) on delete cascade,
  user_id uuid not null references profils (user_id) on delete cascade,
  auteur text not null default '' check (length(auteur) <= 80),
  envoye_le timestamptz not null default now(),
  maj_le timestamptz not null default now(),
  etat text not null default 'nouveau' check (etat in ('nouveau', 'encours', 'fait')),
  regle boolean not null default false,
  gravite text check (gravite in ('bloquant', 'genant', 'detail')),
  titre text not null check (length(titre) between 1 and 90),
  passe text not null check (length(passe) between 1 and 1200),
  attendu text not null default '' check (length(attendu) <= 1200),
  ou text not null default '' check (length(ou) <= 140),
  mots text[] not null check (cardinality(mots) between 1 and 10 and array_ndims(mots) = 1),
  contexte jsonb not null default '{}' check (jsonb_typeof(contexte) = 'object' and pg_column_size(contexte) <= 4096),
  etapes jsonb not null default '[]' check (jsonb_typeof(etapes) = 'array' and jsonb_array_length(etapes) <= 5 and pg_column_size(etapes) <= 4096),
  image_chemin text check (image_chemin ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(jpg|png|webp)$'),
  sans_questions boolean not null default false,
  ticket_numero integer check (ticket_numero > 0),
  ticket_url text check (ticket_url ~ '^https://[a-z0-9.-]+/[^ ]+$'),
  lu_par_auteur boolean not null default true
);
create index if not exists retours_auteur on retours (user_id, envoye_le desc);
create index if not exists retours_etat on retours (etat, envoye_le desc);
create index if not exists retours_entite on retours (entite_id);

create table if not exists retours_fil (
  id uuid primary key default gen_random_uuid(),
  retour_id uuid not null references retours (id) on delete cascade,
  organisation_id uuid not null references organisations (id) on delete cascade,
  entite_id uuid not null references entites (id) on delete cascade,
  de text not null check (de in ('editeur', 'auteur')),
  texte text not null check (length(texte) between 1 and 600),
  cree_le timestamptz not null default now()
);
create index if not exists retours_fil_retour on retours_fil (retour_id, cree_le);

alter table retours enable row level security;
alter table retours_fil enable row level security;
revoke all on retours, retours_fil from public, anon, authenticated;
grant select on retours, retours_fil to authenticated;
drop policy if exists "retours : l'auteur et l'éditeur lisent" on retours;
create policy "retours : l'auteur et l'éditeur lisent" on retours for select to authenticated
  using (user_id = (select auth.uid()) or (select peut_voir_retours()));
drop policy if exists "retours : le fil suit le retour" on retours_fil;
create policy "retours : le fil suit le retour" on retours_fil for select to authenticated
  using (exists (select 1 from retours r where r.id = retour_id and (r.user_id = (select auth.uid()) or (select peut_voir_retours()))));

-- Ce qu'une personne a fait envoyer ou préciser, compté pour les limites (20 retours en 10 minutes, 10 précisions par heure et par retour, 30 par heure et par
-- personne). Cette petite table survit au retrait d'un retour : envoyer puis retirer en boucle ne contourne rien. Purgée au bout de 2 heures (purger_usage, 277).
create table if not exists retours_actes (
  id bigint generated always as identity primary key,
  user_id uuid not null references profils (user_id) on delete cascade,
  organisation_id uuid not null references organisations (id) on delete cascade,
  genre text not null check (genre in ('envoi', 'precision')),
  retour_id uuid,
  cree_le timestamptz not null default now()
);
create index if not exists retours_actes_user on retours_actes (user_id, genre, cree_le desc);
create index if not exists retours_actes_cree on retours_actes (cree_le);
alter table retours_actes enable row level security;
revoke all on retours_actes from public, anon, authenticated;

-- La liste des écrans, gestes et tâches connus (copie de src/gestion/js/retours-codes.mjs, comparée par tests/gestion-retours-codes.test.js). Elle sert au contexte
-- et aux gestes joints d'un retour (ici) comme au journal d'usage (migration 276) : aucun texte libre ne passe, seulement ces codes.
create table if not exists usage_codes (
  genre text not null check (genre in ('ecran', 'geste', 'tache')),
  code text not null check (code ~ '^[a-z0-9-]{1,40}$'),
  primary key (genre, code)
);
alter table usage_codes enable row level security;
revoke all on usage_codes from public, anon, authenticated;
grant select on usage_codes to authenticated;
drop policy if exists "usage : lire la liste des codes" on usage_codes;
create policy "usage : lire la liste des codes" on usage_codes for select to authenticated using (true);
-- Une ligne par code, sous cette forme exacte (le test de parité la relit).
insert into usage_codes (genre, code) values
  ('ecran', 'tableau'),
  ('ecran', 'reservations'),
  ('ecran', 'reservation'),
  ('ecran', 'temps-trajets'),
  ('ecran', 'agent'),
  ('ecran', 'messages'),
  ('ecran', 'comptabilite'),
  ('ecran', 'salaires'),
  ('ecran', 'demandes'),
  ('ecran', 'whatsapp'),
  ('ecran', 'bandeau'),
  ('ecran', 'a-verifier'),
  ('ecran', 'partenaires'),
  ('ecran', 'tarifs'),
  ('ecran', 'trajets'),
  ('ecran', 'regles'),
  ('ecran', 'dossiers'),
  ('ecran', 'dossier'),
  ('ecran', 'nouveau'),
  ('ecran', 'clients'),
  ('ecran', 'catalogue'),
  ('ecran', 'reglages'),
  ('ecran', 'assistant'),
  ('ecran', 'memoire'),
  ('ecran', 'admin'),
  ('ecran', 'journal'),
  ('ecran', 'analyses'),
  ('ecran', 'groupe'),
  ('ecran', 'taches'),
  ('ecran', 'soir'),
  ('ecran', 'import'),
  ('ecran', 'champs'),
  ('ecran', 'retours'),
  ('ecran', 'dire'),
  ('ecran', 'autre'),
  ('geste', 'bouton'),
  ('geste', 'lien'),
  ('geste', 'onglet'),
  ('geste', 'choix'),
  ('geste', 'champ'),
  ('geste', 'envoyer'),
  ('geste', 'fermer'),
  ('geste', 'menu'),
  ('geste', 'dire'),
  ('geste', 'defaire'),
  ('geste', 'ouvrir'),
  ('geste', 'enregistrer'),
  ('geste', 'annuler'),
  ('geste', 'recherche'),
  ('geste', 'as-envoyer'),
  ('geste', 'as-valider'),
  ('geste', 'as-verifier'),
  ('geste', 'as-ecarter'),
  ('tache', 'nouveau'),
  ('tache', 'chercher'),
  ('tache', 'encaisser'),
  ('tache', 'voucher'),
  ('tache', 'devis'),
  ('tache', 'confirmation'),
  ('tache', 'commission'),
  ('tache', 'soir'),
  ('tache', 'assistant')
on conflict do nothing;

-- ---- 3. L'image : bucket privé -------------------------------------------------------------------------------------------------------------------------------
insert into storage.buckets (id, name, public) values ('retours-images', 'retours-images', false) on conflict (id) do nothing;
update storage.buckets set public = false, file_size_limit = 3145728 where id = 'retours-images';
do $$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'storage' and table_name = 'buckets' and column_name = 'allowed_mime_types') then
    execute $q$update storage.buckets set allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'] where id = 'retours-images'$q$;
  end if;
end $$;
drop policy if exists "retours : lire une image" on storage.objects;
drop policy if exists "retours : ajouter une image" on storage.objects;
drop policy if exists "retours : retirer une image" on storage.objects;
drop policy if exists "retours : supprimer une image (éditeur)" on storage.objects;
create policy "retours : lire une image" on storage.objects for select to authenticated
  using (bucket_id = 'retours-images' and (split_part(name, '/', 1) = (select auth.uid())::text or (select peut_voir_retours())));
create policy "retours : ajouter une image" on storage.objects for insert to authenticated
  with check (bucket_id = 'retours-images' and split_part(name, '/', 1) = (select auth.uid())::text
    and name ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(jpg|png|webp)$');
create policy "retours : retirer une image" on storage.objects for delete to authenticated
  using (bucket_id = 'retours-images' and split_part(name, '/', 1) = (select auth.uid())::text);
create policy "retours : supprimer une image (éditeur)" on storage.objects for delete to authenticated
  using (bucket_id = 'retours-images' and (select peut_voir_retours()));

-- ---- 4. Les types de notification (copie de supabase/functions/_socle/notifications-catalogue.js, comparée par le test) -----------------------------------
insert into notifications_types (type, categorie, urgence, push, email, fenetre, ttl, absence, groupe_type) values
  ('retour.recu', 'retour', 'normale', true, false, 0, 86400, 0, false),
  ('retour.precision', 'retour', 'normale', true, false, 0, 86400, 0, false),
  ('retour.reponse', 'retour', 'normale', true, false, 0, 86400, 0, false)
on conflict (type) do nothing;

-- ---- 4 bis. Le journal de l'assistant accepte l'usage « retours » (questions et résumé de la fonction « retours », même plafond que l'assistant) ---------------
-- Même méthode que la migration 205 : la liste en place est relue dans la contrainte et complétée, sans rien retirer.
do $$
declare
  def text;
  valeurs text[];
begin
  select pg_get_constraintdef(oid) into def from pg_constraint where conname = 'assistant_journal_usage_check' and conrelid = 'assistant_journal'::regclass;
  if def is null then return; end if;
  select array_agg(distinct v) into valeurs
    from regexp_matches(def, '''([^'']*)''', 'g') m, regexp_split_to_table(m[1], '[{},]') v where v ~ '^[a-z_]+$' and v <> 'text';
  valeurs := array(select distinct x from unnest(coalesce(valeurs, '{}') || array['retours']) x order by x);
  alter table assistant_journal drop constraint assistant_journal_usage_check;
  execute format('alter table assistant_journal add constraint assistant_journal_usage_check check (usage in (%s))', (select string_agg(quote_literal(x), ', ') from unnest(valeurs) x));
end $$;

-- ---- 5. Fonctions internes ----------------------------------------------------------------------------------------------------------------------------------
-- Le prénom affiché : le premier mot du nom du profil, sinon « Une personne » (jamais le début de l'adresse : le push de l'écran verrouillé l'affiche). 80 caractères au plus.
create or replace function retour_prenom(p_user uuid) returns text language sql stable security definer set search_path = public, pg_temp as $$
  select left(coalesce(nullif(split_part(btrim(coalesce((select nom from profils where user_id = p_user), '')), ' ', 1), ''), 'Une personne'), 80)
$$;
revoke all on function retour_prenom(uuid) from public, anon, authenticated;

create or replace function retour_gravite_mot(p_gravite text, p_langue text) returns text language sql immutable set search_path = public, pg_temp as $$
  select case when p_langue = 'en'
    then case p_gravite when 'bloquant' then 'blocking' when 'genant' then 'annoying' when 'detail' then 'minor' else 'severity not given' end
    else case p_gravite when 'bloquant' then 'bloquant' when 'genant' then 'gênant' when 'detail' then 'détail' else 'gravité non précisée' end end
$$;
revoke all on function retour_gravite_mot(text, text) from public, anon, authenticated;

-- Les trois notifications. Sans titre ni mots du retour dans le push (titre_push, corps_push) : le titre du retour est l'écriture de la personne et peut citer un
-- client ; il ne se lit que dans le centre de notifications, par son seul destinataire.
create or replace function retour_notifier(p_retour retours, p_type text, p_extrait text, p_de uuid default null) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_prenom text := retour_prenom(coalesce(p_de, p_retour.user_id));
  v_entreprise text := coalesce((select nom from entites where id = p_retour.entite_id), '');
  v_editrice uuid := organisation_editrice();
  v_textes jsonb;
  v_destinataires jsonb;
begin
  if p_type in ('retour.recu', 'retour.precision') then
    v_textes := jsonb_build_object(
      'fr', jsonb_build_object('titre', case p_type when 'retour.recu' then 'Retour de ' || v_prenom || ', ' || retour_gravite_mot(p_retour.gravite, 'fr') else v_prenom || ' précise son retour' end,
        'corps', left(coalesce(p_retour.titre, ''), 200), 'titre_push', case p_type when 'retour.recu' then 'Retour de ' || v_prenom || ', ' || retour_gravite_mot(p_retour.gravite, 'fr') else v_prenom || ' précise son retour' end, 'corps_push', v_entreprise),
      'en', jsonb_build_object('titre', case p_type when 'retour.recu' then 'Report from ' || v_prenom || ', ' || retour_gravite_mot(p_retour.gravite, 'en') else v_prenom || ' added a detail' end,
        'corps', left(coalesce(p_retour.titre, ''), 200), 'titre_push', case p_type when 'retour.recu' then 'Report from ' || v_prenom || ', ' || retour_gravite_mot(p_retour.gravite, 'en') else v_prenom || ' added a detail' end, 'corps_push', v_entreprise));
    -- Exactement les personnes pour qui peut_voir_retours() est vrai : comptes plateforme actifs de l'organisation éditrice. Pas l'auteur.
    select coalesce(jsonb_agg(user_id), '[]'::jsonb) into v_destinataires from profils
      where actif and organisation_id = v_editrice and plateforme and user_id <> p_retour.user_id;
    -- Émise dans l'organisation éditrice (celle des destinataires) ; l'entreprise n'est nommée que si elle en est.
    perform notifier_sans_echec(v_editrice, p_type, jsonb_build_object('personnes', v_destinataires, 'raison', 'plateforme'),
      jsonb_build_object('textes', v_textes, 'lien', '#/retours/boite', 'retour', p_retour.id) || case when p_retour.organisation_id = v_editrice then jsonb_build_object('entite', p_retour.entite_id) else '{}'::jsonb end,
      p_type || ':' || p_retour.id || ':' || coalesce(p_extrait, ''), 'retours');
  else
    v_textes := jsonb_build_object(
      'fr', jsonb_build_object('titre', 'Réponse de ' || v_prenom, 'corps', left(coalesce(p_extrait, ''), 300), 'titre_push', 'Réponse de ' || v_prenom, 'corps_push', 'Ouvrez Mes retours'),
      'en', jsonb_build_object('titre', v_prenom || ' answered', 'corps', left(coalesce(p_extrait, ''), 300), 'titre_push', v_prenom || ' answered', 'corps_push', 'Open My reports'));
    perform notifier_sans_echec(p_retour.organisation_id, p_type, jsonb_build_object('personnes', jsonb_build_array(p_retour.user_id), 'raison', 'auteur'),
      jsonb_build_object('textes', v_textes, 'lien', '#/retours', 'entite', p_retour.entite_id, 'retour', p_retour.id),
      p_type || ':' || p_retour.id || ':' || md5(coalesce(p_extrait, '') || clock_timestamp()::text), 'retours');
  end if;
end
$$;
revoke all on function retour_notifier(retours, text, text, uuid) from public, anon, authenticated;

create or replace function retour_en_json(p_id uuid) returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select to_jsonb(r) || jsonb_build_object('fil', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'de', f.de, 'texte', f.texte, 'cree_le', f.cree_le) order by f.cree_le, f.id) from retours_fil f where f.retour_id = r.id), '[]'::jsonb))
  from retours r where r.id = p_id
$$;
revoke all on function retour_en_json(uuid) from public, anon, authenticated;

-- ---- 6. L'auteur ---------------------------------------------------------------------------------------------------------------------------------------------
-- Envoi. Rejouable : le même identifiant ne crée rien et rend la ligne (la file locale de l'appareil renvoie ce qui n'est pas parti).
-- Rend { ok: true, retour } ou { ok: false, erreur } : id_invalide, entite_refusee, champ_invalide, contexte_invalide, etapes_invalides, gravite_invalide, image_invalide,
-- image_absente, trop_de_retours, id_pris.
-- Le contexte ne porte que ces clés, des chaînes courtes : ecran (code), feuille, dossier_id (identifiant), ref, entreprise, mode, appareil (tel ou bureau), taille,
-- langue (fr, en ou th), geste (code). Les gestes joints (etapes) : { h, genre, code, ecran }, des codes de la liste usage_codes seulement.
create or replace function retour_envoyer(p jsonb) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
  v_entite uuid;
  v_org uuid;
  v_titre text;
  v_passe text;
  v_attendu text;
  v_ou text;
  v_gravite text;
  v_mots text[];
  v_contexte jsonb;
  v_etapes jsonb;
  v_image text;
  v_sans boolean := false;
  v_ligne retours;
  k record;
begin
  if v_uid is null or mon_organisation() is null then raise exception 'Connexion requise' using errcode = '42501'; end if;
  if p is null or jsonb_typeof(p) <> 'object' then return jsonb_build_object('ok', false, 'erreur', 'champ_invalide'); end if;
  begin
    v_id := (p ->> 'id')::uuid;
    v_entite := (p ->> 'entite_id')::uuid;
  exception when others then
    return jsonb_build_object('ok', false, 'erreur', 'id_invalide');
  end;
  if v_id is null or v_entite is null then return jsonb_build_object('ok', false, 'erreur', 'id_invalide'); end if;
  select * into v_ligne from retours where id = v_id;
  if found then
    if v_ligne.user_id <> v_uid then return jsonb_build_object('ok', false, 'erreur', 'id_pris'); end if;
    return jsonb_build_object('ok', true, 'retour', retour_en_json(v_id), 'rejoue', true);
  end if;
  v_org := organisation_de(v_entite);
  if v_org is null or v_org <> mon_organisation() or not est_membre(v_entite) then return jsonb_build_object('ok', false, 'erreur', 'entite_refusee'); end if;
  -- Compté sur retours_actes, qui survit au retrait : envoyer puis retirer en boucle ne contourne rien.
  if (select count(*) from retours_actes where user_id = v_uid and genre = 'envoi' and cree_le > now() - interval '10 minutes') >= 20 then return jsonb_build_object('ok', false, 'erreur', 'trop_de_retours'); end if;
  if jsonb_typeof(p -> 'titre') is distinct from 'string' or jsonb_typeof(p -> 'passe') is distinct from 'string' then return jsonb_build_object('ok', false, 'erreur', 'champ_invalide'); end if;
  v_titre := btrim(p ->> 'titre');
  v_passe := btrim(p ->> 'passe');
  if p ? 'attendu' and jsonb_typeof(p -> 'attendu') not in ('string', 'null') or p ? 'ou' and jsonb_typeof(p -> 'ou') not in ('string', 'null') then return jsonb_build_object('ok', false, 'erreur', 'champ_invalide'); end if;
  v_attendu := btrim(coalesce(p ->> 'attendu', ''));
  v_ou := btrim(coalesce(p ->> 'ou', ''));
  if length(v_titre) not between 1 and 90 or length(v_passe) not between 1 and 1200 or length(v_attendu) > 1200 or length(v_ou) > 140 then return jsonb_build_object('ok', false, 'erreur', 'champ_invalide'); end if;
  if p ? 'gravite' and jsonb_typeof(p -> 'gravite') not in ('string', 'null') then return jsonb_build_object('ok', false, 'erreur', 'gravite_invalide'); end if;
  v_gravite := nullif(p ->> 'gravite', '');
  if v_gravite is not null and v_gravite not in ('bloquant', 'genant', 'detail') then return jsonb_build_object('ok', false, 'erreur', 'gravite_invalide'); end if;
  if jsonb_typeof(p -> 'mots') is distinct from 'array' or jsonb_array_length(p -> 'mots') not between 1 and 10
     or exists (select 1 from jsonb_array_elements(p -> 'mots') x where jsonb_typeof(x) <> 'string' or length(x #>> '{}') not between 1 and 2000) then
    return jsonb_build_object('ok', false, 'erreur', 'champ_invalide');
  end if;
  select array_agg(x #>> '{}' order by n) into v_mots from jsonb_array_elements(p -> 'mots') with ordinality t(x, n);
  if p ? 'sans_questions' then
    if jsonb_typeof(p -> 'sans_questions') <> 'boolean' then return jsonb_build_object('ok', false, 'erreur', 'champ_invalide'); end if;
    v_sans := (p ->> 'sans_questions')::boolean;
  end if;
  -- Le contexte : des clés connues, des chaînes courtes, des codes de la liste.
  v_contexte := coalesce(p -> 'contexte', '{}'::jsonb);
  if jsonb_typeof(v_contexte) <> 'object' or pg_column_size(v_contexte) > 4096 then return jsonb_build_object('ok', false, 'erreur', 'contexte_invalide'); end if;
  for k in select key, value from jsonb_each(v_contexte) loop
    if k.key not in ('ecran', 'feuille', 'dossier_id', 'ref', 'entreprise', 'mode', 'appareil', 'taille', 'langue', 'geste')
       or jsonb_typeof(k.value) <> 'string' or length(k.value #>> '{}') > 120
       or (k.key = 'ecran' and not exists (select 1 from usage_codes where genre = 'ecran' and code = k.value #>> '{}'))
       or (k.key = 'geste' and not exists (select 1 from usage_codes where genre = 'geste' and code = k.value #>> '{}'))
       or (k.key = 'dossier_id' and (k.value #>> '{}') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$')
       or (k.key = 'appareil' and (k.value #>> '{}') not in ('tel', 'bureau'))
       or (k.key = 'langue' and (k.value #>> '{}') not in ('fr', 'en', 'th')) then
      return jsonb_build_object('ok', false, 'erreur', 'contexte_invalide');
    end if;
  end loop;
  -- Les gestes joints : cinq au plus, { h, genre, code, ecran }.
  v_etapes := coalesce(p -> 'etapes', '[]'::jsonb);
  if jsonb_typeof(v_etapes) <> 'array' or jsonb_array_length(v_etapes) > 5 or pg_column_size(v_etapes) > 4096 then return jsonb_build_object('ok', false, 'erreur', 'etapes_invalides'); end if;
  if exists (
    select 1 from jsonb_array_elements(v_etapes) e where jsonb_typeof(e) <> 'object'
      or exists (select 1 from jsonb_object_keys(e) c where c not in ('h', 'genre', 'code', 'ecran'))
      or jsonb_typeof(e -> 'h') is distinct from 'string' or (e ->> 'h') !~ '^[0-9]{2}:[0-9]{2}$'
      or jsonb_typeof(e -> 'genre') is distinct from 'string' or (e ->> 'genre') not in ('ecran', 'geste', 'refus', 'abandon', 'fini', 'vide', 'allerretour')
      or jsonb_typeof(e -> 'ecran') is distinct from 'string' or not exists (select 1 from usage_codes where genre = 'ecran' and code = e ->> 'ecran')
      or ((e ->> 'genre') in ('geste', 'refus') and (jsonb_typeof(e -> 'code') is distinct from 'string' or not exists (select 1 from usage_codes where genre = 'geste' and code = e ->> 'code')))
      or ((e ->> 'genre') not in ('geste', 'refus') and e ? 'code' and jsonb_typeof(e -> 'code') <> 'null')
  ) then
    return jsonb_build_object('ok', false, 'erreur', 'etapes_invalides');
  end if;
  v_image := nullif(p ->> 'image_chemin', '');
  if v_image is not null then
    if v_image !~ ('^' || v_uid::text || '/' || v_id::text || '\.(jpg|png|webp)$') then return jsonb_build_object('ok', false, 'erreur', 'image_invalide'); end if;
    if not exists (select 1 from storage.objects where bucket_id = 'retours-images' and name = v_image) then return jsonb_build_object('ok', false, 'erreur', 'image_absente'); end if;
  end if;
  insert into retours (id, organisation_id, entite_id, user_id, auteur, gravite, titre, passe, attendu, ou, mots, contexte, etapes, image_chemin, sans_questions)
  values (v_id, v_org, v_entite, v_uid, retour_prenom(v_uid), v_gravite, v_titre, v_passe, v_attendu, v_ou, v_mots, v_contexte, v_etapes, v_image, v_sans)
  returning * into v_ligne;
  insert into retours_actes (user_id, organisation_id, genre, retour_id) values (v_uid, v_org, 'envoi', v_id);
  perform retour_notifier(v_ligne, 'retour.recu', '');
  return jsonb_build_object('ok', true, 'retour', retour_en_json(v_id));
end
$$;
revoke all on function retour_envoyer(jsonb) from public, anon;
grant execute on function retour_envoyer(jsonb) to authenticated;

-- Une précision, ou « toujours pareil » (le retour redevient nouveau, il n'est plus réglé). Seulement sur un retour à soi.
create or replace function retour_preciser(p_id uuid, p_texte text, p_toujours boolean default false) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_texte text := btrim(coalesce(p_texte, ''));
  v_ligne retours;
begin
  if v_uid is null or mon_organisation() is null then raise exception 'Connexion requise' using errcode = '42501'; end if;
  select * into v_ligne from retours where id = p_id and user_id = v_uid for update;
  if not found then return jsonb_build_object('ok', false, 'erreur', 'introuvable'); end if;
  if length(v_texte) not between 1 and 600 then return jsonb_build_object('ok', false, 'erreur', 'texte_invalide'); end if;
  -- 10 précisions par heure et par retour, 30 par heure et par personne (retours_actes survit au retrait d'un retour).
  if (select count(*) from retours_actes where user_id = v_uid and genre = 'precision' and retour_id = p_id and cree_le > now() - interval '1 hour') >= 10
     or (select count(*) from retours_actes where user_id = v_uid and genre = 'precision' and cree_le > now() - interval '1 hour') >= 30 then
    return jsonb_build_object('ok', false, 'erreur', 'trop_de_precisions');
  end if;
  insert into retours_actes (user_id, organisation_id, genre, retour_id) values (v_uid, v_ligne.organisation_id, 'precision', p_id);
  insert into retours_fil (retour_id, organisation_id, entite_id, de, texte) values (p_id, v_ligne.organisation_id, v_ligne.entite_id, 'auteur', v_texte);
  update retours set maj_le = now(), lu_par_auteur = true,
    etat = case when coalesce(p_toujours, false) then 'nouveau' else etat end, regle = case when coalesce(p_toujours, false) then false else regle end,
    ticket_numero = case when coalesce(p_toujours, false) then null else ticket_numero end, ticket_url = case when coalesce(p_toujours, false) then null else ticket_url end
    where id = p_id returning * into v_ligne;
  perform retour_notifier(v_ligne, 'retour.precision', md5(v_texte || clock_timestamp()::text));
  return jsonb_build_object('ok', true, 'retour', retour_en_json(p_id));
end
$$;
revoke all on function retour_preciser(uuid, text, boolean) from public, anon;
grant execute on function retour_preciser(uuid, text, boolean) to authenticated;

-- « C'est réglé » : seulement quand l'éditeur a mis le retour à « fait ».
create or replace function retour_regle(p_id uuid) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_ligne retours;
  v_en boolean;
begin
  if v_uid is null or mon_organisation() is null then raise exception 'Connexion requise' using errcode = '42501'; end if;
  select * into v_ligne from retours where id = p_id and user_id = v_uid for update;
  if not found then return jsonb_build_object('ok', false, 'erreur', 'introuvable'); end if;
  if v_ligne.etat <> 'fait' then return jsonb_build_object('ok', false, 'erreur', 'pas_fait'); end if;
  if not v_ligne.regle then
    v_en := coalesce((select langue = 'en' from profils where user_id = v_uid), false);
    update retours set regle = true, lu_par_auteur = true, maj_le = now() where id = p_id;
    insert into retours_fil (retour_id, organisation_id, entite_id, de, texte) values (p_id, v_ligne.organisation_id, v_ligne.entite_id, 'auteur', case when v_en then 'It''s sorted' else 'C''est réglé' end);
  end if;
  return jsonb_build_object('ok', true, 'retour', retour_en_json(p_id));
end
$$;
revoke all on function retour_regle(uuid) from public, anon;
grant execute on function retour_regle(uuid) to authenticated;

-- Retirer : tant que l'éditeur n'a rien répondu et que le retour est nouveau. La ligne part, ses notifications aussi. Rend le chemin de l'image
-- (l'appareil la retire du stockage avec sa propre session).
create or replace function retour_retirer(p_id uuid) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := auth.uid();
  v_ligne retours;
begin
  if v_uid is null or mon_organisation() is null then raise exception 'Connexion requise' using errcode = '42501'; end if;
  select * into v_ligne from retours where id = p_id and user_id = v_uid for update;
  if not found then return jsonb_build_object('ok', false, 'erreur', 'introuvable'); end if;
  if v_ligne.etat <> 'nouveau' or exists (select 1 from retours_fil where retour_id = p_id and de = 'editeur') then return jsonb_build_object('ok', false, 'erreur', 'deja_lu'); end if;
  delete from notifications where type in ('retour.recu', 'retour.precision') and donnees ->> 'retour' = p_id::text;
  delete from retours where id = p_id;
  return jsonb_build_object('ok', true, 'image_chemin', v_ligne.image_chemin);
end
$$;
revoke all on function retour_retirer(uuid) from public, anon;
grant execute on function retour_retirer(uuid) to authenticated;

-- La personne a lu les réponses : tous ses retours, ou ceux de la liste. Rend le nombre de lignes changées.
create or replace function retours_lus(p_ids uuid[] default null) returns integer language plpgsql security definer set search_path = public, pg_temp as $$
declare n integer;
begin
  if auth.uid() is null or mon_organisation() is null then raise exception 'Connexion requise' using errcode = '42501'; end if;
  update retours set lu_par_auteur = true where user_id = auth.uid() and not lu_par_auteur and (p_ids is null or id = any (p_ids));
  get diagnostics n = row_count;
  return n;
end
$$;
revoke all on function retours_lus(uuid[]) from public, anon;
grant execute on function retours_lus(uuid[]) to authenticated;

-- ---- 7. L'éditeur ---------------------------------------------------------------------------------------------------------------------------------------------
create or replace function retour_etat(p_id uuid, p_etat text) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_ligne retours;
begin
  if auth.uid() is null or not peut_voir_retours() then raise exception 'Réservé à l''éditeur' using errcode = '42501'; end if;
  if p_etat is null or p_etat not in ('nouveau', 'encours', 'fait') then return jsonb_build_object('ok', false, 'erreur', 'etat_invalide'); end if;
  select * into v_ligne from retours where id = p_id for update;
  if not found then return jsonb_build_object('ok', false, 'erreur', 'introuvable'); end if;
  if v_ligne.etat <> p_etat then
    update retours set etat = p_etat, regle = false, maj_le = now(), lu_par_auteur = case when p_etat = 'fait' then false else lu_par_auteur end where id = p_id;
  end if;
  return jsonb_build_object('ok', true, 'retour', retour_en_json(p_id));
end
$$;
revoke all on function retour_etat(uuid, text) from public, anon;
grant execute on function retour_etat(uuid, text) to authenticated;

create or replace function retour_repondre(p_id uuid, p_texte text, p_etat text default null) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_texte text := btrim(coalesce(p_texte, ''));
  v_ligne retours;
begin
  if auth.uid() is null or not peut_voir_retours() then raise exception 'Réservé à l''éditeur' using errcode = '42501'; end if;
  if length(v_texte) not between 1 and 600 then return jsonb_build_object('ok', false, 'erreur', 'texte_invalide'); end if;
  if p_etat is not null and p_etat not in ('nouveau', 'encours', 'fait') then return jsonb_build_object('ok', false, 'erreur', 'etat_invalide'); end if;
  select * into v_ligne from retours where id = p_id for update;
  if not found then return jsonb_build_object('ok', false, 'erreur', 'introuvable'); end if;
  insert into retours_fil (retour_id, organisation_id, entite_id, de, texte) values (p_id, v_ligne.organisation_id, v_ligne.entite_id, 'editeur', v_texte);
  update retours set lu_par_auteur = false, maj_le = now(), etat = coalesce(p_etat, etat), regle = case when p_etat is not null and p_etat <> etat then false else regle end where id = p_id returning * into v_ligne;
  perform retour_notifier(v_ligne, 'retour.reponse', v_texte, auth.uid());
  return jsonb_build_object('ok', true, 'retour', retour_en_json(p_id));
end
$$;
revoke all on function retour_repondre(uuid, text, text) from public, anon;
grant execute on function retour_repondre(uuid, text, text) to authenticated;

-- Supprimer un retour (l'éditeur seul) : la ligne, son fil, ses notifications. Rend le chemin de l'image : l'appareil retire le fichier par l'API du stockage
-- (la politique « retours : supprimer une image (éditeur) » le permet).
create or replace function retour_supprimer(p_id uuid) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_ligne retours;
begin
  if auth.uid() is null or not peut_voir_retours() then raise exception 'Réservé à l''éditeur' using errcode = '42501'; end if;
  select * into v_ligne from retours where id = p_id for update;
  if not found then return jsonb_build_object('ok', false, 'erreur', 'introuvable'); end if;
  delete from notifications where type in ('retour.recu', 'retour.precision', 'retour.reponse') and donnees ->> 'retour' = p_id::text;
  delete from retours where id = p_id;
  return jsonb_build_object('ok', true, 'image_chemin', v_ligne.image_chemin);
end
$$;
revoke all on function retour_supprimer(uuid) from public, anon;
grant execute on function retour_supprimer(uuid) to authenticated;

-- Le ticket ouvert par la fonction « retours » (clé de service seulement) : pose le numéro et l'adresse, passe le retour « en cours ».
create or replace function retour_ticket(p_id uuid, p_numero integer, p_url text) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_numero is null or p_numero <= 0 or p_url is null or p_url !~ '^https://[a-z0-9.-]+/[^ ]+$' then return jsonb_build_object('ok', false, 'erreur', 'ticket_invalide'); end if;
  update retours set ticket_numero = p_numero, ticket_url = left(p_url, 300), etat = 'encours', regle = false, maj_le = now() where id = p_id;
  if not found then return jsonb_build_object('ok', false, 'erreur', 'introuvable'); end if;
  return jsonb_build_object('ok', true, 'retour', retour_en_json(p_id));
end
$$;
revoke all on function retour_ticket(uuid, integer, text) from public, anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function retour_ticket(uuid, integer, text) to service_role';
  end if;
end
$$;

commit;
