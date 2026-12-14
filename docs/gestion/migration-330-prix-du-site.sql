-- Migration 330 (10.12.2026) : « Prix du site ». Une administratrice choisit, ligne par ligne, ce que le site public de l'organisation montre
-- (le prix du tarif de Gestion, un autre montant, « On request », ou rien), puis publie. La publication lance le build du site, qui lit
-- prix_site_publies(). Rien ne change sur le site sans le geste « Publier » : un prix changé dans Gestion ne part jamais seul.
--
--   1. prix_sites : le site dont les prix se publient (une ligne par site, posée ici pour le site qui publie sa liste de lignes de prix),
--      avec l'adresse de cette liste, le nom du secret Vault du build hook, le numéro de version du brouillon et la publication en cours.
--      entites.prix_du_site marque les entreprises (Secret et Taxi) qui voient l'écran.
--   2. prix_site_choix et prix_site_phrases : le brouillon, partagé entre les administratrices (« modifié par »). Une ligne du site sans choix
--      montre le prix des fichiers du site.
--   3. prix_site_publications : l'historique (qui, quand, quoi). Les montants y sont figés.
--   4. Aucune de ces tables n'est lisible ni écrivable par l'API : tout passe par les fonctions ci-dessous, qui contrôlent le droit (celui du
--      bandeau du site, « Modifier les réglages », sur chaque entreprise du site), verrouillent la ligne du site et vérifient l'état que la
--      personne a lu. prix_site_publier lit lui-même le prix des tarifs (jamais celui envoyé par l'écran).
--   5. prix_site_publies() est ouverte à la clé publique : elle ne rend que ce que le site montre (mode, montant, « About », phrases).
--      Ni tarif, ni net, ni nom de personne.
--
-- Le build hook est le seul secret : il vit dans Vault (nom netlify_build_hook_stt), jamais ici. Sans lui, la publication est enregistrée et
-- l'écran dit que la construction n'est pas branchée. La requête part par pg_net après la validation de la transaction.
-- Se rejoue sans erreur. Retour : retour-330-prix-du-site.sql. Contrôle : verif-prix-du-site.mjs (PGlite). Demande la migration 159 (sites).

begin;

-- 1. Le site et ses entreprises --------------------------------------------------------------------------------------------------------
alter table entites add column if not exists prix_du_site boolean not null default false;

create table if not exists prix_sites (
  site_id uuid primary key references sites (id) on delete cascade,
  organisation_id uuid not null references organisations (id) on delete cascade,
  liste_url text not null check (liste_url ~ '^https://[a-z0-9.-]+\.[a-z]{2,}(:[0-9]{1,5})?/[A-Za-z0-9._/-]+\.json$'),
  hook_secret text not null default 'netlify_build_hook_stt' check (hook_secret ~ '^[a-z0-9_]{1,64}$'),
  -- Monte à chaque écriture du brouillon et à chaque publication : « un collègue a changé un choix ».
  rev bigint not null default 0,
  publication_id uuid,
  created_at timestamptz not null default now()
);
create index if not exists prix_sites_organisation on prix_sites (organisation_id);

-- 2. Le brouillon -----------------------------------------------------------------------------------------------------------------------
create table if not exists prix_site_choix (
  site_id uuid not null references prix_sites (site_id) on delete cascade,
  organisation_id uuid not null references organisations (id) on delete cascade,
  -- La clé de la ligne telle que le site l'écrit (« produit|option|ligne », « taxi|trajet|from »).
  cle text not null check (length(cle) between 3 and 200 and cle !~ '[[:cntrl:]]' and position('|' in cle) > 1),
  mode text not null check (mode in ('gestion', 'autre', 'demande', 'masque')),
  montant integer check (montant between 1 and 10000000),
  about boolean not null default false,
  -- Le tarif que la liste du site rattache à la ligne. Sans clé étrangère : un tarif effacé reste noté (« à regarder »).
  prestation_id uuid,
  -- Ce que Gestion disait quand le choix a été fait : l'écran ne signale la ligne que si cela a changé depuis.
  vu_gestion numeric(12, 2),
  vu_actif boolean,
  version bigint not null,
  modifie_par uuid,
  modifie_le timestamptz not null default now(),
  primary key (site_id, cle),
  check ((mode in ('gestion', 'autre')) = (montant is not null))
);

create table if not exists prix_site_phrases (
  site_id uuid not null references prix_sites (site_id) on delete cascade,
  organisation_id uuid not null references organisations (id) on delete cascade,
  phrase_id text not null check (length(phrase_id) between 1 and 200 and phrase_id !~ '[[:cntrl:]]'),
  -- Au-delà de 1 000 caractères, le site écarte la réécriture.
  texte text not null check (length(btrim(texte)) between 1 and 1000 and length(texte) <= 1000),
  -- Le texte des fichiers au moment de la réécriture : le site ignore une réécriture dont le texte d'origine a changé.
  source text not null check (length(source) between 1 and 4000),
  version bigint not null,
  modifie_par uuid,
  modifie_le timestamptz not null default now(),
  primary key (site_id, phrase_id)
);

-- 3. L'historique -------------------------------------------------------------------------------------------------------------------------
create table if not exists prix_site_publications (
  id uuid primary key default gen_random_uuid(),
  site_id uuid not null references prix_sites (site_id) on delete cascade,
  organisation_id uuid not null references organisations (id) on delete cascade,
  -- Identifiant tiré par l'écran à l'ouverture de « Revoir » : un double clic ne publie qu'une fois.
  demande uuid not null,
  publie_le timestamptz not null default now(),
  publie_par uuid,
  lignes jsonb not null default '{}',
  phrases jsonb not null default '{}',
  changements jsonb not null default '[]',
  build text check (build in ('demande', 'non_branche', 'echec')),
  requete bigint,
  demande_le timestamptz,
  unique (site_id, demande)
);
create index if not exists prix_site_publications_date on prix_site_publications (site_id, publie_le desc);

alter table prix_sites enable row level security;
alter table prix_site_choix enable row level security;
alter table prix_site_phrases enable row level security;
alter table prix_site_publications enable row level security;
revoke all on prix_sites, prix_site_choix, prix_site_phrases, prix_site_publications from public, anon, authenticated;

-- Le site qui publie sa liste (rien sur une base sans lui) et les entreprises de ses marques. Zwald (sur mesure) n'en est pas une.
insert into prix_sites (site_id, organisation_id, liste_url)
select s.id, s.organisation_id, 'https://secrettravelandtour.com/prix-site.json'
from sites s
where 'https://secrettravelandtour.com' = any (s.origines)
on conflict (site_id) do nothing;

update entites e set prix_du_site = true
from prix_sites p join sites s on s.id = p.site_id
where e.organisation_id = p.organisation_id and e.slug = any (s.marques) and not e.prix_du_site;

-- 4. Les droits ----------------------------------------------------------------------------------------------------------------------------
-- Les entreprises dont le site publie les prix.
create or replace function prix_site_entites(p_site uuid) returns uuid[] language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(array_agg(e.id order by e.ordre, e.id), '{}')
  from prix_sites p
  join sites s on s.id = p.site_id and s.organisation_id = p.organisation_id
  join entites e on e.organisation_id = p.organisation_id and e.slug = any (s.marques) and e.prix_du_site
  where p.site_id = p_site
$$;
revoke all on function prix_site_entites(uuid) from public, anon, authenticated;

-- Qui règle les prix du site : celle qui publie le bandeau (publie_sur_le_site) et lit les tarifs, dans CHAQUE entreprise du site : une
-- publication reconstruit tout le site. Jamais un rôle de saisie ni celui qui prépare la fiduciaire.
create or replace function prix_site_gere(p_site uuid) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(cardinality(prix_site_entites(p_site)) > 0, false)
    and exists (select 1 from prix_sites p where p.site_id = p_site and p.organisation_id = mon_organisation())
    and not exists (select 1 from unnest(prix_site_entites(p_site)) e
                    where not coalesce(publie_sur_le_site(e) and a_permission(e, 'partenaires.lire'), false))
$$;
revoke all on function prix_site_gere(uuid) from public, anon, authenticated;

-- Le secret du build hook est-il posé et bien formé ? (jamais sa valeur)
create or replace function prix_site_hook(p_nom text) returns text language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  h text;
begin
  select s.decrypted_secret into h from vault.decrypted_secrets s where s.name = p_nom limit 1;
  if h is null or h !~ '^https://api\.netlify\.com/build_hooks/[A-Za-z0-9]+$' then return null; end if;
  return h;
exception when others then
  return null;
end
$$;
revoke all on function prix_site_hook(text) from public, anon, authenticated;

-- La réponse de Netlify, que pg_net garde quelques heures. Null : pas encore, ou plus là.
create or replace function prix_site_reponse(p_requete bigint) returns integer language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  code integer;
begin
  if p_requete is null then return null; end if;
  select r.status_code into code from net._http_response r where r.id = p_requete;
  return code;
exception when others then
  return null;
end
$$;
revoke all on function prix_site_reponse(bigint) from public, anon, authenticated;

-- 5. Lire l'état -------------------------------------------------------------------------------------------------------------------------------
create or replace function prix_site_nom(p_user uuid) returns text language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select coalesce(nullif(btrim(nom), ''), email) from profils where user_id = p_user), '')
$$;
revoke all on function prix_site_nom(uuid) from public, anon, authenticated;

-- L'état complet du site que la personne règle (le premier), ou null si elle n'en règle aucun.
create or replace function prix_site_ouvrir() returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  p prix_sites;
  pub prix_site_publications;
  v_build text;
  v_code integer;
begin
  select s.* into p from prix_sites s where s.organisation_id = mon_organisation() and prix_site_gere(s.site_id) order by s.created_at, s.site_id limit 1;
  if not found then return null; end if;
  if p.publication_id is not null then
    select * into pub from prix_site_publications x where x.id = p.publication_id and x.site_id = p.site_id;
  end if;
  v_build := pub.build;
  if v_build = 'demande' then
    v_code := prix_site_reponse(pub.requete);
    if v_code is not null and v_code not between 200 and 299 then v_build := 'refuse'; end if;
  end if;
  return jsonb_build_object(
    'site', p.site_id,
    'liste_url', p.liste_url,
    'entites', to_jsonb(prix_site_entites(p.site_id)),
    'rev', p.rev,
    'branche', prix_site_hook(p.hook_secret) is not null,
    'publication', case when pub.id is null then null else jsonb_build_object(
      'id', pub.id, 'le', pub.publie_le, 'par', prix_site_nom(pub.publie_par), 'build', v_build, 'demande_le', pub.demande_le,
      'lignes', pub.lignes, 'phrases', pub.phrases) end,
    'choix', coalesce((select jsonb_agg(jsonb_build_object('cle', c.cle, 'mode', c.mode, 'montant', c.montant, 'about', c.about,
        'prestation', c.prestation_id, 'vu_gestion', c.vu_gestion, 'vu_actif', c.vu_actif, 'version', c.version,
        'par', prix_site_nom(c.modifie_par), 'a_moi', c.modifie_par = auth.uid(), 'le', c.modifie_le) order by c.cle)
      from prix_site_choix c where c.site_id = p.site_id), '[]'::jsonb),
    'phrases', coalesce((select jsonb_agg(jsonb_build_object('id', f.phrase_id, 'texte', f.texte, 'source', f.source, 'version', f.version,
        'par', prix_site_nom(f.modifie_par), 'le', f.modifie_le) order by f.phrase_id)
      from prix_site_phrases f where f.site_id = p.site_id), '[]'::jsonb),
    'historique', coalesce((select jsonb_agg(jsonb_build_object('id', h.id, 'le', h.publie_le, 'par', prix_site_nom(h.publie_par), 'changements', h.changements) order by h.publie_le desc, h.id)
      from (select * from prix_site_publications x where x.site_id = p.site_id order by x.publie_le desc, x.id limit 20) h), '[]'::jsonb)
  );
end
$$;
revoke all on function prix_site_ouvrir() from public, anon;
grant execute on function prix_site_ouvrir() to authenticated;

-- Verrouille la ligne du site après contrôle du droit : toutes les écritures d'un site passent l'une après l'autre.
create or replace function prix_site_verrou(p_site uuid) returns prix_sites language plpgsql security definer set search_path = public, pg_temp as $$
declare
  p prix_sites;
begin
  if not coalesce(prix_site_gere(p_site), false) then
    raise exception 'prix_site:droit' using errcode = '42501';
  end if;
  select * into p from prix_sites where site_id = p_site for update;
  return p;
end
$$;
revoke all on function prix_site_verrou(uuid) from public, anon, authenticated;

-- 6. Écrire le brouillon -------------------------------------------------------------------------------------------------------------------------
-- p_gestes : [{ cle, lu, geste, mode, montant, about, prestation, attendu }]. « lu » est la version du choix que la personne a sous les yeux
-- (0 : aucun choix). geste : « poser » (le choix donné), « annuler » (celui de la publication en cours, ou aucun) ou « oublier » (aucun).
-- Tout ou rien : un seul refus et rien n'est écrit.
create or replace function prix_site_ecrire(p_site uuid, p_gestes jsonb) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  p prix_sites;
  ents uuid[];
  g jsonb;
  v_cle text;
  v_geste text;
  v_mode text;
  v_lu bigint;
  v_version bigint;
  v_rev bigint;
  v_montant numeric;
  v_attendu numeric;
  v_about boolean;
  v_prest uuid;
  t_prix numeric;
  t_actif boolean;
  t_trouve boolean;
  avant jsonb;
  v_vu_gestion numeric;
  v_vu_actif boolean;
begin
  if p_gestes is null or jsonb_typeof(p_gestes) <> 'array' or jsonb_array_length(p_gestes) not between 1 and 600 then
    raise exception 'prix_site:demande' using errcode = 'P0001';
  end if;
  p := prix_site_verrou(p_site);
  ents := prix_site_entites(p_site);
  v_rev := p.rev + 1;
  select x.lignes into avant from prix_site_publications x where x.id = p.publication_id and x.site_id = p_site;
  for g in select * from jsonb_array_elements(p_gestes) loop
    v_cle := g->>'cle';
    v_geste := coalesce(g->>'geste', 'poser');
    if v_cle is null or length(v_cle) not between 3 and 200 or v_cle ~ '[[:cntrl:]]' or position('|' in v_cle) < 2 or v_geste not in ('poser', 'annuler', 'oublier') then
      raise exception 'prix_site:demande' using errcode = 'P0001';
    end if;
    v_lu := coalesce(nullif(g->>'lu', '')::bigint, 0);
    -- Deux gestes sur la même ligne dans un envoi : le second lit ce que le premier vient d'écrire (version de cet envoi).
    select version into v_version from prix_site_choix where site_id = p_site and cle = v_cle;
    if coalesce(v_version, 0) <> v_lu and coalesce(v_version, 0) <> v_rev then
      raise exception 'prix_site:collegue:%', v_cle using errcode = 'P0001';
    end if;

    if v_geste = 'oublier' then
      delete from prix_site_choix where site_id = p_site and cle = v_cle;
      continue;
    end if;

    if v_geste = 'annuler' then
      delete from prix_site_choix where site_id = p_site and cle = v_cle;
      if avant ? v_cle then
        insert into prix_site_choix (site_id, organisation_id, cle, mode, montant, about, prestation_id, vu_gestion, vu_actif, version, modifie_par)
        values (p_site, p.organisation_id, v_cle, avant->v_cle->>'mode', (avant->v_cle->>'montant')::integer, coalesce((avant->v_cle->>'about')::boolean, false),
          (avant->v_cle->>'prestation')::uuid, (avant->v_cle->>'vu_gestion')::numeric, (avant->v_cle->>'vu_actif')::boolean, v_rev, auth.uid());
      end if;
      continue;
    end if;

    v_mode := g->>'mode';
    if v_mode is null or v_mode not in ('gestion', 'autre', 'demande', 'masque') then
      raise exception 'prix_site:demande' using errcode = 'P0001';
    end if;
    v_prest := null;
    if nullif(g->>'prestation', '') is not null then
      if (g->>'prestation') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then
        raise exception 'prix_site:demande' using errcode = 'P0001';
      end if;
      v_prest := (g->>'prestation')::uuid;
    end if;
    -- Le tarif tel que la base le lit maintenant, seulement dans les entreprises du site.
    t_prix := null; t_actif := null; t_trouve := false;
    if v_prest is not null then
      select x.prix_vente, x.actif, true into t_prix, t_actif, t_trouve from prestations x where x.id = v_prest and x.entite_id = any (ents);
      t_trouve := coalesce(t_trouve, false);
      if not t_trouve then t_actif := false; end if;
    end if;
    v_about := false;
    v_montant := null;
    v_vu_gestion := t_prix;
    v_vu_actif := t_actif;

    if v_mode = 'gestion' then
      if not t_trouve then raise exception 'prix_site:tarif_absent:%', v_cle using errcode = 'P0001'; end if;
      if not t_actif then raise exception 'prix_site:tarif_inactif:%', v_cle using errcode = 'P0001'; end if;
      if t_prix is null or t_prix <= 0 then raise exception 'prix_site:tarif_sans_prix:%', v_cle using errcode = 'P0001'; end if;
      if t_prix <> trunc(t_prix) or t_prix > 10000000 then raise exception 'prix_site:tarif_centimes:%', v_cle using errcode = 'P0001'; end if;
      v_attendu := case when jsonb_typeof(g->'attendu') = 'number' then (g->>'attendu')::numeric end;
      if v_attendu is distinct from t_prix then raise exception 'prix_site:tarif_bouge:%', v_cle using errcode = 'P0001'; end if;
      v_montant := t_prix;
    elsif v_mode = 'autre' then
      v_montant := case when jsonb_typeof(g->'montant') = 'number' then (g->>'montant')::numeric end;
      if v_montant is null or v_montant <= 0 or v_montant <> trunc(v_montant) or v_montant > 10000000 then
        raise exception 'prix_site:montant:%', v_cle using errcode = 'P0001';
      end if;
      v_about := coalesce((g->'about') = 'true'::jsonb, false);
    end if;

    insert into prix_site_choix as c (site_id, organisation_id, cle, mode, montant, about, prestation_id, vu_gestion, vu_actif, version, modifie_par, modifie_le)
    values (p_site, p.organisation_id, v_cle, v_mode, v_montant::integer, v_about, v_prest, v_vu_gestion, v_vu_actif, v_rev, auth.uid(), now())
    on conflict (site_id, cle) do update set mode = excluded.mode, montant = excluded.montant, about = excluded.about, prestation_id = excluded.prestation_id,
      vu_gestion = excluded.vu_gestion, vu_actif = excluded.vu_actif, version = excluded.version, modifie_par = excluded.modifie_par, modifie_le = excluded.modifie_le;
  end loop;
  if (select count(*) from prix_site_choix where site_id = p_site) > 2000 then raise exception 'prix_site:demande' using errcode = 'P0001'; end if;
  update prix_sites set rev = v_rev where site_id = p_site;
  return prix_site_ouvrir() || jsonb_build_object('rev_avant', p.rev);
end
$$;
revoke all on function prix_site_ecrire(uuid, jsonb) from public, anon;
grant execute on function prix_site_ecrire(uuid, jsonb) to authenticated;

-- Les phrases réécrites. p_phrases : [{ id, texte, source, lu }] ; un texte vide (ou égal au texte d'origine) retire la réécriture.
create or replace function prix_site_reecrire(p_site uuid, p_phrases jsonb) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  p prix_sites;
  g jsonb;
  v_id text;
  v_texte text;
  v_source text;
  v_lu bigint;
  v_version bigint;
  v_rev bigint;
begin
  if p_phrases is null or jsonb_typeof(p_phrases) <> 'array' or jsonb_array_length(p_phrases) not between 1 and 300 then
    raise exception 'prix_site:demande' using errcode = 'P0001';
  end if;
  p := prix_site_verrou(p_site);
  v_rev := p.rev + 1;
  for g in select * from jsonb_array_elements(p_phrases) loop
    v_id := g->>'id';
    if v_id is null or length(v_id) not between 1 and 200 or v_id ~ '[[:cntrl:]]' then raise exception 'prix_site:demande' using errcode = 'P0001'; end if;
    v_texte := btrim(coalesce(g->>'texte', ''), E' \t\r\n');
    v_source := coalesce(g->>'source', '');
    if length(v_texte) > 1000 or length(v_source) > 4000 then raise exception 'prix_site:phrase_longue:%', v_id using errcode = 'P0001'; end if;
    v_lu := coalesce(nullif(g->>'lu', '')::bigint, 0);
    select version into v_version from prix_site_phrases where site_id = p_site and phrase_id = v_id;
    if coalesce(v_version, 0) <> v_lu and coalesce(v_version, 0) <> v_rev then
      raise exception 'prix_site:collegue:%', v_id using errcode = 'P0001';
    end if;
    if v_texte = '' or v_texte = btrim(v_source, E' \t\r\n') then
      delete from prix_site_phrases where site_id = p_site and phrase_id = v_id;
      continue;
    end if;
    if v_source = '' then raise exception 'prix_site:demande' using errcode = 'P0001'; end if;
    insert into prix_site_phrases (site_id, organisation_id, phrase_id, texte, source, version, modifie_par, modifie_le)
    values (p_site, p.organisation_id, v_id, v_texte, v_source, v_rev, auth.uid(), now())
    on conflict (site_id, phrase_id) do update set texte = excluded.texte, source = excluded.source, version = excluded.version,
      modifie_par = excluded.modifie_par, modifie_le = excluded.modifie_le;
  end loop;
  if (select count(*) from prix_site_phrases where site_id = p_site) > 1000 then raise exception 'prix_site:demande' using errcode = 'P0001'; end if;
  update prix_sites set rev = v_rev where site_id = p_site;
  return prix_site_ouvrir() || jsonb_build_object('rev_avant', p.rev);
end
$$;
revoke all on function prix_site_reecrire(uuid, jsonb) from public, anon;
grant execute on function prix_site_reecrire(uuid, jsonb) to authenticated;

-- Revenir à une publication précédente : elle redevient le brouillon, à publier. p_publication null : avant la première publication
-- (le site montre les prix de ses fichiers). Un prix « Gestion » qui a bougé depuis est repris tel qu'il était sur le site (« autre »).
create or replace function prix_site_revenir(p_site uuid, p_publication uuid, p_rev bigint) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  p prix_sites;
  ents uuid[];
  pub prix_site_publications;
  k text;
  l jsonb;
  v_mode text;
  v_montant integer;
  v_prest uuid;
  t_prix numeric;
  t_actif boolean;
begin
  p := prix_site_verrou(p_site);
  if p_rev is distinct from p.rev then raise exception 'prix_site:collegue' using errcode = 'P0001'; end if;
  ents := prix_site_entites(p_site);
  if p_publication is not null then
    select * into pub from prix_site_publications x where x.id = p_publication and x.site_id = p_site;
    if not found then raise exception 'prix_site:publication' using errcode = 'P0001'; end if;
  end if;
  delete from prix_site_choix where site_id = p_site;
  delete from prix_site_phrases where site_id = p_site;
  if p_publication is not null then
    for k, l in select * from jsonb_each(pub.lignes) loop
      v_mode := l->>'mode';
      v_montant := (l->>'montant')::integer;
      v_prest := (l->>'prestation')::uuid;
      t_prix := null; t_actif := null;
      if v_prest is not null then
        select x.prix_vente, x.actif into t_prix, t_actif from prestations x where x.id = v_prest and x.entite_id = any (ents);
        t_actif := coalesce(t_actif, false);
      end if;
      if v_mode = 'gestion' and (not coalesce(t_actif, false) or t_prix is distinct from v_montant::numeric) then v_mode := 'autre'; end if;
      -- « vu » reste celui de la publication : un tarif qui a bougé depuis se signale encore.
      insert into prix_site_choix (site_id, organisation_id, cle, mode, montant, about, prestation_id, vu_gestion, vu_actif, version, modifie_par)
      values (p_site, p.organisation_id, k, v_mode, v_montant, coalesce((l->>'about')::boolean, false), v_prest, (l->>'vu_gestion')::numeric, (l->>'vu_actif')::boolean, p.rev + 1, auth.uid());
    end loop;
    insert into prix_site_phrases (site_id, organisation_id, phrase_id, texte, source, version, modifie_par)
    select p_site, p.organisation_id, e.key, e.value->>'texte', e.value->>'source', p.rev + 1, auth.uid() from jsonb_each(pub.phrases) e;
  end if;
  update prix_sites set rev = p.rev + 1 where site_id = p_site;
  return prix_site_ouvrir() || jsonb_build_object('rev_avant', p.rev);
end
$$;
revoke all on function prix_site_revenir(uuid, uuid, bigint) from public, anon;
grant execute on function prix_site_revenir(uuid, uuid, bigint) to authenticated;

-- 7. Publier ------------------------------------------------------------------------------------------------------------------------------------
-- Ce que le site reçoit d'une ligne : le reste (tarif, version vue) reste dans Gestion.
create or replace function prix_site_montre(l jsonb) returns jsonb language sql immutable set search_path = public, pg_temp as $$
  select case when l is null then null else jsonb_build_object('mode', l->'mode', 'montant', coalesce(l->'montant', 'null'::jsonb), 'about', coalesce(l->'about', 'false'::jsonb)) end
$$;
revoke all on function prix_site_montre(jsonb) from public, anon, authenticated;

-- Appelle le build hook (pg_net envoie la requête après la validation de la transaction). Une panne n'annule jamais la publication.
create or replace function prix_site_lancer(p_publication uuid) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  hook text;
  req bigint;
  etat text := 'non_branche';
begin
  select prix_site_hook(s.hook_secret) into hook from prix_site_publications x join prix_sites s on s.site_id = x.site_id where x.id = p_publication;
  if hook is not null then
    begin
      select net.http_post(url := hook, body := '{}'::jsonb, params := jsonb_build_object('trigger_title', 'Prix du site (Gestion)'), timeout_milliseconds := 10000) into req;
      etat := 'demande';
    exception when others then
      raise warning 'prix_site_lancer : %', sqlerrm;
      etat := 'echec';
    end;
  end if;
  update prix_site_publications set build = etat, requete = req, demande_le = now() where id = p_publication;
end
$$;
revoke all on function prix_site_lancer(uuid) from public, anon, authenticated;

-- p_rev et p_publication : l'état que la personne a revu. p_demande : un identifiant tiré par l'écran (double clic). p_phrases : les phrases
-- dont le montant disparaît, chacune réécrite dans le brouillon ; seules celles-là partent.
create or replace function prix_site_publier(p_site uuid, p_rev bigint, p_publication uuid, p_demande uuid, p_phrases text[]) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  p prix_sites;
  ents uuid[];
  avant jsonb := '{}';
  phrases_avant jsonb := '{}';
  c record;
  t_prix numeric;
  t_actif boolean;
  t_trouve boolean;
  lignes jsonb;
  textes jsonb;
  chg jsonb;
  v_id uuid;
  f text;
begin
  p := prix_site_verrou(p_site);
  if p_demande is null then raise exception 'prix_site:demande' using errcode = 'P0001'; end if;
  -- Le même geste envoyé deux fois (double clic, réseau qui répète) : une seule publication, un seul build.
  if exists (select 1 from prix_site_publications where site_id = p_site and demande = p_demande) then
    return prix_site_ouvrir() || jsonb_build_object('rev_avant', p.rev);
  end if;
  if p_rev is distinct from p.rev or p_publication is distinct from p.publication_id then
    raise exception 'prix_site:collegue' using errcode = 'P0001';
  end if;
  ents := prix_site_entites(p_site);
  select x.lignes, x.phrases into avant, phrases_avant from prix_site_publications x where x.id = p.publication_id and x.site_id = p_site;
  avant := coalesce(avant, '{}'::jsonb);
  phrases_avant := coalesce(phrases_avant, '{}'::jsonb);

  -- Un choix « Gestion » qui part (nouveau ou changé) : le tarif est relu ici, et il doit dire ce que la personne a vu. Un choix déjà
  -- publié et inchangé garde son montant : un prix changé dans Gestion ne part jamais seul.
  for c in select * from prix_site_choix where site_id = p_site and mode = 'gestion' order by cle loop
    continue when prix_site_montre(avant->c.cle) is not distinct from jsonb_build_object('mode', c.mode, 'montant', c.montant, 'about', c.about);
    t_prix := null; t_actif := null; t_trouve := false;
    select x.prix_vente, x.actif, true into t_prix, t_actif, t_trouve from prestations x where x.id = c.prestation_id and x.entite_id = any (ents);
    if not coalesce(t_trouve, false) then raise exception 'prix_site:tarif_absent:%', c.cle using errcode = 'P0001'; end if;
    if not t_actif then raise exception 'prix_site:tarif_inactif:%', c.cle using errcode = 'P0001'; end if;
    if t_prix is distinct from c.montant::numeric then raise exception 'prix_site:tarif_bouge:%', c.cle using errcode = 'P0001'; end if;
  end loop;

  textes := '{}';
  if cardinality(coalesce(p_phrases, '{}'::text[])) > 300 then raise exception 'prix_site:demande' using errcode = 'P0001'; end if;
  foreach f in array coalesce(p_phrases, '{}'::text[]) loop
    select textes || jsonb_build_object(x.phrase_id, jsonb_build_object('texte', x.texte, 'source', x.source)) into textes
    from prix_site_phrases x where x.site_id = p_site and x.phrase_id = f;
    if textes is null or not textes ? f then raise exception 'prix_site:phrase:%', f using errcode = 'P0001'; end if;
  end loop;

  select coalesce(jsonb_object_agg(x.cle, jsonb_build_object('mode', x.mode, 'montant', x.montant, 'about', x.about, 'prestation', x.prestation_id, 'vu_gestion', x.vu_gestion, 'vu_actif', x.vu_actif)), '{}'::jsonb)
  into lignes from prix_site_choix x where x.site_id = p_site;

  select coalesce(jsonb_agg(jsonb_build_object('cle', k, 'avant', prix_site_montre(avant->k), 'apres', prix_site_montre(lignes->k)) order by k), '[]'::jsonb)
  into chg
  from (select jsonb_object_keys(avant) as k union select jsonb_object_keys(lignes)) u
  where prix_site_montre(avant->k) is distinct from prix_site_montre(lignes->k);
  if textes is distinct from phrases_avant then
    chg := chg || (select coalesce(jsonb_agg(jsonb_build_object('phrase', k) order by k), '[]'::jsonb)
      from (select jsonb_object_keys(textes) as k union select jsonb_object_keys(phrases_avant)) u where textes->k is distinct from phrases_avant->k);
  end if;
  if jsonb_array_length(chg) = 0 then raise exception 'prix_site:rien' using errcode = 'P0001'; end if;

  insert into prix_site_publications (site_id, organisation_id, demande, publie_par, lignes, phrases, changements)
  values (p_site, p.organisation_id, p_demande, auth.uid(), lignes, textes, chg)
  returning id into v_id;
  update prix_sites set publication_id = v_id, rev = p.rev + 1 where site_id = p_site;
  perform prix_site_lancer(v_id);
  return prix_site_ouvrir() || jsonb_build_object('rev_avant', p.rev);
end
$$;
revoke all on function prix_site_publier(uuid, bigint, uuid, uuid, text[]) from public, anon;
grant execute on function prix_site_publier(uuid, bigint, uuid, uuid, text[]) to authenticated;

-- Relancer la construction du site pour la publication en cours (au plus une fois toutes les deux minutes).
create or replace function prix_site_reconstruire(p_site uuid) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  p prix_sites;
  v_le timestamptz;
begin
  p := prix_site_verrou(p_site);
  if p.publication_id is null then raise exception 'prix_site:publication' using errcode = 'P0001'; end if;
  select demande_le into v_le from prix_site_publications where id = p.publication_id;
  if v_le > now() - interval '2 minutes' then raise exception 'prix_site:trop_tot' using errcode = 'P0001'; end if;
  perform prix_site_lancer(p.publication_id);
  return prix_site_ouvrir() || jsonb_build_object('rev_avant', p.rev);
end
$$;
revoke all on function prix_site_reconstruire(uuid) from public, anon;
grant execute on function prix_site_reconstruire(uuid) to authenticated;

-- 8. Ce que le site lit au build (clé publique). Jamais publié : une publication vide, le site garde les prix de ses fichiers.
create or replace function prix_site_publies(p_site uuid default null) returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  pub prix_site_publications;
begin
  -- Le build du site appelle avec la clé publique, sans compte : le site configuré en premier. Une personne connectée ne lit que celui de
  -- son organisation (rien du tout si elle n'en a pas).
  if auth.uid() is not null and not exists (select 1 from prix_sites s where (p_site is null or s.site_id = p_site) and s.organisation_id = mon_organisation()) then
    return null;
  end if;
  select x.* into pub from prix_site_publications x
  where x.id = (select s.publication_id from prix_sites s
                where (p_site is null or s.site_id = p_site) and (auth.uid() is null or s.organisation_id = mon_organisation())
                order by s.created_at, s.site_id limit 1);
  if pub.id is null then
    return jsonb_build_object('version', 1, 'publication', null, 'lignes', '{}'::jsonb, 'phrases', '{}'::jsonb);
  end if;
  return jsonb_build_object('version', 1, 'publication', pub.id, 'publie_le', pub.publie_le,
    'lignes', coalesce((select jsonb_object_agg(e.key, prix_site_montre(e.value)) from jsonb_each(pub.lignes) e), '{}'::jsonb),
    'phrases', pub.phrases);
end
$$;
revoke all on function prix_site_publies(uuid) from public;
grant execute on function prix_site_publies(uuid) to anon, authenticated;

commit;
