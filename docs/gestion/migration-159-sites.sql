-- Gestion : migration 159, un site public par organisation sans redéploiement (lot L12, premier temps, audit du 29.11.2026, SI-1 à SI-7, SE-19, SE-20, SE-26).
--
-- Avant : les fonctions demande-site et bandeau-site servaient UNE organisation par projet (secret SITE_ORGANISATION, sinon l'uuid de Zwald écrit dans le code),
-- avec ses adresses dans SITE_ORIGINES et une seule clé Cloudflare Turnstile (TURNSTILE_SECRET). Les pages privées du carnet de ZTP étaient admises
-- par une exception écrite dans le code pour la seule organisation Zwald.
-- Après : une ligne de « sites » par site public. La fonction reconnaît le site à l'origine de la requête (site_de_l_origine) et en tire l'organisation,
-- les marques, les sections du bandeau, les pages privées admises et la clé Turnstile. Un deuxième client avec un site = une ligne, aucun déploiement.
--
--   1. sites : organisation, nom, origines (https, sans chemin), marques (slugs d'entreprises de l'organisation qui publient), sections du bandeau,
--      pages privées (origines, chemin, marques admises, libellé de la notification), référence de la clé Turnstile, Turnstile obligatoire.
--      Une origine n'appartient qu'à un site (site ou page privée), contrôlé par controler_site.
--   2. Lecture et réglage par l'administrateur de l'organisation seulement (RLS) ; création et adresses (origines) par l'éditeur seulement. La clé Turnstile n'est jamais dans la table : elle est dans Vault,
--      posée par site_poser_turnstile, lue par site_turnstile (clé de service seulement). Choix de Vault plutôt qu'une table fermée : la clé reste
--      chiffrée au repos et dans chaque copie de la base (sauvegarde, export d'une organisation), la clé de chiffrement n'est pas dans la base.
--   3. bandeaux_site.sections : la liste fixe de la migration 30 (islands, activities, transfers, rental, taxi) est rouverte ; une section doit être
--      celle d'un site de l'organisation (controler_sections_bandeau). Une organisation sans site garde la liste de départ.
--   4. demandes_site.page_privee : la fonction y écrit le libellé de la page privée d'où vient la demande (null sinon). L'écran le montre et n'a plus
--      à recopier les adresses du carnet ; la notification le met en tête.
--   5. Reprise de Zwald (rejouable sans effet) : sa ligne « sites » reprend les adresses, les marques et l'exception du carnet ZTP d'aujourd'hui,
--      les demandes déjà reçues des pages du carnet sont marquées page_privee, et le réglage site_url de l'entreprise « secret » reprend l'adresse
--      que l'écran « Proposer une excursion » écrivait en dur (SITE_SECRET).
--
-- Secrets d'environnement : SITE_ORGANISATION, SITE_ORIGINES, TURNSTILE_SECRET et TURNSTILE_OBLIGATOIRE ne sont plus lus qu'en repli transitoire
-- (aucune ligne de « sites » pour l'origine reçue). Ils seront retirés au second temps du lot (migration 175), après une semaine sans repli dans les journaux.
-- Ordre de mise en ligne : cette migration AVANT le déploiement des deux fonctions.
-- Retour arrière : retour-159-sites.sql. Contrôle : verif-sites.mjs (PGlite, deux organisations).

begin;

-- 1. La table des sites -------------------------------------------------------------------------------------------------------------------------------
create table if not exists sites (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references organisations (id) on delete cascade,
  nom text not null check (length(trim(nom)) between 1 and 80),
  -- Adresses du site : https, nom d'hôte, port facultatif, rien après. « www. » s'écrit à part.
  origines text[] not null check (cardinality(origines) between 1 and 10
    and array_to_string(origines, ' ') ~ '^https://[a-z0-9.-]+\.[a-z]{2,}(:[0-9]{1,5})?( https://[a-z0-9.-]+\.[a-z]{2,}(:[0-9]{1,5})?)*$'),
  -- Les entreprises dont le site reçoit les demandes et montre les bandeaux (slug d'une entreprise de l'organisation qui publie, controler_site).
  marques text[] not null check (cardinality(marques) between 1 and 10 and array_to_string(marques, ',') ~ '^[a-z0-9-]{1,40}(,[a-z0-9-]{1,40})*$'),
  -- Les sections du site que vise un bandeau (« islands », « taxi »…), comme le site les nomme.
  sections text[] not null default '{}' check (cardinality(sections) <= 20 and (cardinality(sections) = 0 or array_to_string(sections, ',') ~ '^[a-z0-9-]{1,40}(,[a-z0-9-]{1,40})*$')),
  -- Pages privées admises (le carnet de ZTP chez Zwald) : [{ "origines": [...], "chemin": "/carnet/", "marques": ["..."], "libelle": "..." }].
  -- Une demande de ces origines doit venir d'une page sous le chemin et ne va qu'aux marques dites. Le dernier morceau du nom de la page est un code
  -- d'accès : la fonction ne l'écrit jamais. Forme contrôlée par controler_site.
  pages_privees jsonb not null default '[]'::jsonb check (jsonb_typeof(pages_privees) = 'array' and jsonb_array_length(pages_privees) <= 5 and length(pages_privees::text) <= 4000),
  -- Clé secrète Cloudflare Turnstile : identifiant d'un secret de Vault (jamais la clé). Posée par site_poser_turnstile.
  turnstile_secret_id uuid,
  -- Sans jeton Turnstile valide, une demande est refusée. Vrai par défaut (R378-03) : un nouveau site n'accepte rien tant que sa clé n'est pas posée
  -- et que son formulaire n'envoie pas de jeton. Zwald garde son régime d'avant (faux) jusqu'à la pose de sa clé.
  turnstile_obligatoire boolean not null default true,
  actif boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table sites alter column turnstile_obligatoire set default true;
create index if not exists sites_organisation on sites (organisation_id);
create index if not exists sites_origines on sites using gin (origines);

-- Contrôle d'une ligne : marques de l'organisation, pages privées bien formées, aucune origine prise par un autre site ni comptée deux fois dans ce site.
create or replace function controler_site() returns trigger language plpgsql security definer set search_path = public as $$
declare
  p jsonb;
  toutes text[] := new.origines;
  o text;
begin
  -- Les origines prouvent qu'un site appartient à l'organisation : seul l'éditeur les pose (mise en route, clé de service ou SQL, sans compte connecté).
  -- Un administrateur ne peut donc ni réserver l'adresse d'une autre agence, ni rediriger ses demandes ; il règle le reste (nom, marques, sections, Turnstile, actif).
  if auth.uid() is not null and (tg_op = 'INSERT' or new.origines is distinct from old.origines
    or (select array_agg(x order by x) from jsonb_array_elements(new.pages_privees) pp, jsonb_array_elements_text(pp->'origines') x)
       is distinct from (select array_agg(x order by x) from jsonb_array_elements(old.pages_privees) pp, jsonb_array_elements_text(pp->'origines') x)) then
    raise exception 'Les adresses d''un site sont posées par l''éditeur à la mise en route' using errcode = '42501';
  end if;
  if exists (select 1 from unnest(new.marques) x where not exists (select 1 from entites e where e.organisation_id = new.organisation_id and e.slug = x and e.publie_site)) then
    raise exception 'Marque inconnue pour ce site' using errcode = '23514';
  end if;
  for p in select * from jsonb_array_elements(new.pages_privees) loop
    if jsonb_typeof(p) <> 'object' or jsonb_typeof(p->'origines') <> 'array' or jsonb_typeof(p->'marques') <> 'array'
      or jsonb_array_length(p->'origines') not between 1 and 5 or jsonb_array_length(p->'marques') not between 1 and 10
      or coalesce(p->>'chemin', '') !~ '^/[a-z0-9-]{1,40}/$'
      or jsonb_typeof(p->'libelle') is distinct from 'string' or length(trim(p->>'libelle')) not between 1 and 40
      or exists (select 1 from jsonb_array_elements(p->'origines') x where jsonb_typeof(x) <> 'string' or x #>> '{}' !~ '^https://[a-z0-9.-]+\.[a-z]{2,}(:[0-9]{1,5})?$')
      or exists (select 1 from jsonb_array_elements(p->'marques') x where jsonb_typeof(x) <> 'string' or not ((x #>> '{}') = any (new.marques))) then
      raise exception 'Page privée mal formée (origines https, chemin « /nom/ », marques du site, libellé de 1 à 40 caractères)' using errcode = '23514';
    end if;
    toutes := toutes || array(select jsonb_array_elements_text(p->'origines'));
  end loop;
  -- Un navigateur n'envoie jamais le port par défaut : « :443 » écrirait une adresse qui ne reçoit rien (R378-12).
  if exists (select 1 from unnest(toutes) x where x ~ ':443$') then
    raise exception 'Origine avec le port 443 : l''écrire sans port' using errcode = '23514';
  end if;
  if (select count(*) from unnest(toutes)) <> (select count(distinct x) from unnest(toutes) x) then
    raise exception 'Une origine est écrite deux fois dans ce site' using errcode = '23505';
  end if;
  -- Une origine désigne un seul site : verrou pour que deux écritures simultanées ne prennent pas la même.
  perform pg_advisory_xact_lock(hashtext('sites_origines'));
  -- Comparée sans « www. » (R378-12) : www.exemple.com et exemple.com sont le même site, ils ne peuvent pas appartenir à deux organisations.
  foreach o in array toutes loop
    if exists (select 1 from sites s, lateral (select unnest(s.origines) union all select jsonb_array_elements_text(q->'origines') from jsonb_array_elements(s.pages_privees) q) a(x)
      where s.id <> new.id and regexp_replace(a.x, '^https://www\.', 'https://') = regexp_replace(o, '^https://www\.', 'https://')) then
      raise exception 'Cette origine appartient déjà à un autre site' using errcode = '23505';
    end if;
  end loop;
  new.updated_at := now();
  return new;
end
$$;
revoke all on function controler_site() from public, anon, authenticated;
drop trigger if exists controler_site on sites;
create trigger controler_site before insert or update on sites for each row execute function controler_site();

-- 2. Droits : l'administrateur de l'organisation lit et règle ses sites ; personne d'autre, et jamais le public (les fonctions passent par la clé de service).
alter table sites enable row level security;
revoke all on sites from anon, authenticated;
-- Lecture de toute la ligne (l'écran lit « * ») : turnstile_secret_id n'est qu'une référence, la clé ne se lit que par site_turnstile (clé de service).
grant select on sites to authenticated;
grant update (nom, origines, marques, sections, pages_privees, turnstile_obligatoire, actif) on sites to authenticated;
-- Pas de suppression par l'API (R378-04) : l'administrateur éteint son site (actif = false), qu'il ne pourrait pas recréer. L'éditeur supprime par SQL,
-- et sa clé Turnstile quitte Vault avec la ligne (site_effacer_cle).
create or replace function site_effacer_cle() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.turnstile_secret_id is not null then delete from vault.secrets where id = old.turnstile_secret_id; end if;
  return old;
end
$$;
revoke all on function site_effacer_cle() from public, anon, authenticated;
drop trigger if exists site_effacer_cle on sites;
create trigger site_effacer_cle after delete on sites for each row execute function site_effacer_cle();
drop policy if exists "sites de son organisation" on sites;
create policy "sites de son organisation" on sites for all to authenticated -- insert : aucun droit, l'éditeur crée la ligne
  using (est_super_admin() and organisation_id = mon_organisation())
  with check (est_super_admin() and organisation_id = mon_organisation());

-- Le site d'une origine, pour les fonctions publiques (clé de service seulement). `prive` : la page privée dont l'origine est celle-ci, sinon null.
-- Un site éteint (actif = false) n'est jamais rendu : ses demandes sont refusées et il n'a plus de bandeau.
create or replace function site_de_l_origine(p_origine text)
returns table (id uuid, organisation_id uuid, origines text[], marques text[], sections text[], pages_privees jsonb, turnstile_obligatoire boolean, turnstile boolean, prive jsonb)
language sql stable security definer set search_path = public as $$
  select s.id, s.organisation_id, s.origines, s.marques, s.sections, s.pages_privees, s.turnstile_obligatoire, s.turnstile_secret_id is not null,
    (select q from jsonb_array_elements(s.pages_privees) q where q->'origines' ? p_origine limit 1)
  from sites s
  where s.actif and (p_origine = any (s.origines) or exists (select 1 from jsonb_array_elements(s.pages_privees) q where q->'origines' ? p_origine))
  limit 1
$$;
-- Le site par son identifiant (bandeau-site ?site=…), mêmes colonnes, sans page privée.
create or replace function site_par_id(p_site uuid)
returns table (id uuid, organisation_id uuid, origines text[], marques text[], sections text[], pages_privees jsonb, turnstile_obligatoire boolean, turnstile boolean, prive jsonb)
language sql stable security definer set search_path = public as $$
  select s.id, s.organisation_id, s.origines, s.marques, s.sections, s.pages_privees, s.turnstile_obligatoire, s.turnstile_secret_id is not null, null::jsonb
  from sites s where s.actif and s.id = p_site
$$;

-- Clé Turnstile d'un site, en clair, pour la fonction demande-site seulement (clé de service).
create or replace function site_turnstile(p_site uuid) returns text language plpgsql stable security definer set search_path = public as $$
declare
  cle text;
begin
  select d.decrypted_secret into cle from sites s join vault.decrypted_secrets d on d.id = s.turnstile_secret_id where s.id = p_site;
  return cle;
end
$$;

-- Poser, changer ou retirer (texte vide ou null) la clé Turnstile d'un site : l'administrateur de son organisation seulement.
-- La clé ne repasse jamais par l'écran : la fonction rend seulement si une clé est posée.
create or replace function site_poser_turnstile(p_site uuid, p_cle text) returns boolean language plpgsql volatile security definer set search_path = public as $$
declare
  s sites;
  cle text := nullif(trim(coalesce(p_cle, '')), '');
begin
  select * into s from sites where id = p_site for update;
  if s.id is null or not (est_super_admin() and s.organisation_id = mon_organisation()) then
    raise exception 'Site introuvable' using errcode = '42501';
  end if;
  if cle is not null and cle !~ '^[A-Za-z0-9_.-]{10,200}$' then
    raise exception 'Clé Turnstile mal formée' using errcode = '22023';
  end if;
  if cle is null then
    if s.turnstile_secret_id is not null then
      update sites set turnstile_secret_id = null where id = p_site;
      delete from vault.secrets where id = s.turnstile_secret_id;
    end if;
    return false;
  end if;
  if s.turnstile_secret_id is not null and exists (select 1 from vault.secrets where id = s.turnstile_secret_id) then
    perform vault.update_secret(s.turnstile_secret_id, cle);
  else
    update sites set turnstile_secret_id = vault.create_secret(cle, 'turnstile-site-' || p_site::text, 'Clé Cloudflare Turnstile du site') where id = p_site;
  end if;
  return true;
end
$$;
revoke all on function site_de_l_origine(text), site_par_id(uuid), site_turnstile(uuid), site_poser_turnstile(uuid, text) from public, anon, authenticated;
grant execute on function site_poser_turnstile(uuid, text) to authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function site_de_l_origine(text), site_par_id(uuid), site_turnstile(uuid) to service_role';
  end if;
end
$$;

-- Si une organisation retire « publie_site » d'une entreprise, ou change son slug, ses sites gardent la marque : la fonction l'ignore
-- (seules les entreprises qui publient reçoivent). Rien à faire ici.

-- 3. Sections du bandeau rouvertes ------------------------------------------------------------------------------------------------------------------------
alter table bandeaux_site drop constraint if exists bandeaux_site_sections_check;
alter table bandeaux_site add constraint bandeaux_site_sections_check
  check (cardinality(sections) <= 20 and (cardinality(sections) = 0 or array_to_string(sections, ',') ~ '^[a-z0-9-]{1,40}(,[a-z0-9-]{1,40})*$'));

-- Une section est celle d'un site de l'organisation de l'entreprise ; sans site, la liste de départ de la migration 30.
create or replace function controler_sections_bandeau() returns trigger language plpgsql security definer set search_path = public as $$
declare
  org uuid := organisation_de(new.entite_id);
  admises text[];
begin
  if cardinality(new.sections) = 0 then return new; end if;
  select coalesce(array_agg(distinct x), '{}') into admises from sites s, unnest(s.sections) x where s.organisation_id = org;
  if not exists (select 1 from sites where organisation_id = org) then
    admises := array['islands', 'activities', 'transfers', 'rental', 'taxi'];
  end if;
  if not (new.sections <@ admises) then
    raise exception 'Section inconnue pour ce site' using errcode = '23514';
  end if;
  return new;
end
$$;
revoke all on function controler_sections_bandeau() from public, anon, authenticated;
drop trigger if exists controler_sections_bandeau on bandeaux_site;
create trigger controler_sections_bandeau before insert or update of sections, entite_id on bandeaux_site for each row execute function controler_sections_bandeau();

-- 4. Demande venue d'une page privée ----------------------------------------------------------------------------------------------------------------------
alter table demandes_site add column if not exists page_privee text check (page_privee is null or length(page_privee) between 1 and 40);

-- 4 bis. site_url ne se perd pas en silence (R378-13) : une restauration de réglages exportés avant cette migration, ou un écran qui réécrit toute
-- la valeur sans cette clé, la garde. Pour couper les liens, on écrit site_url à vide (la clé reste présente).
create or replace function reglages_garder_site_url() returns trigger language plpgsql as $$
begin
  if old.valeur ? 'site_url' and not (new.valeur ? 'site_url') then
    new.valeur := new.valeur || jsonb_build_object('site_url', old.valeur->'site_url');
  end if;
  return new;
end
$$;
revoke all on function reglages_garder_site_url() from public, anon, authenticated;
drop trigger if exists reglages_garder_site_url on reglages;
create trigger reglages_garder_site_url before update of valeur on reglages for each row execute function reglages_garder_site_url();

-- 5. Reprise de Zwald (rejouable : rien n'est écrit deux fois, une valeur réglée depuis n'est pas écrasée) --------------------------------------------------
do $$
declare
  zwald uuid := '00000000-0000-0000-0000-00000000a000'; -- code-en-dur: reprise Zwald
  ms text[];
begin
  if not exists (select 1 from organisations where id = zwald) then return; end if;
  select array_agg(slug order by slug) into ms from entites where organisation_id = zwald and publie_site;
  if ms is not null and not exists (select 1 from sites where organisation_id = zwald) then
    insert into sites (organisation_id, nom, origines, marques, sections, pages_privees, turnstile_obligatoire)
    values (zwald, 'Site public', array['https://secrettravelandtour.com', 'https://www.secrettravelandtour.com'], ms, -- code-en-dur: reprise Zwald
      array['islands', 'activities', 'transfers', 'rental', 'taxi'],
      case when 'secret' = any (ms) then jsonb_build_array(jsonb_build_object( -- code-en-dur: reprise Zwald
        'origines', jsonb_build_array('https://zwaldtravelplanner.com', 'https://www.zwaldtravelplanner.com'), -- code-en-dur: reprise Zwald
        'chemin', '/carnet/', 'marques', jsonb_build_array('secret'), 'libelle', 'Carnet ZTP')) else '[]'::jsonb end, -- code-en-dur: reprise Zwald
      false);
  end if;
  -- Une demande reçue ne se modifie jamais (déclencheur figer de la migration 30) : il est coupé le temps de cette seule écriture, dans la transaction.
  alter table demandes_site disable trigger figer;
  update demandes_site d set page_privee = 'Carnet ZTP' -- code-en-dur: reprise Zwald
  where d.page_privee is null and d.page_url ~ '^https://(www\.)?zwaldtravelplanner\.com/carnet/' -- code-en-dur: reprise Zwald
    and d.entite_id in (select id from entites where organisation_id = zwald);
  alter table demandes_site enable trigger figer;
  insert into reglages (entite_id, valeur) select id, '{}'::jsonb from entites where organisation_id = zwald and slug = 'secret' on conflict (entite_id) do nothing; -- code-en-dur: reprise Zwald
  update reglages r set valeur = r.valeur || jsonb_build_object('site_url', 'https://secrettravelandtour.com') -- code-en-dur: reprise Zwald
  where not (r.valeur ? 'site_url') and r.entite_id in (select id from entites where organisation_id = zwald and slug = 'secret'); -- code-en-dur: reprise Zwald
end
$$;

commit;
