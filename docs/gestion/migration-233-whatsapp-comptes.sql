-- Gestion : migration 233 (lot L10, 30.11.2026), comptes WhatsApp par organisation. Après la 162 (option_active) et la 146 (droits WhatsApp).
-- À exécuter une seule fois, rejouable sans effet. Retour : retour-233-whatsapp-comptes.sql. Contrôle : verif-whatsapp-comptes.mjs (PGlite).
--
-- Avant : le webhook « whatsapp » servait une seule organisation, lue dans WHATSAPP_ORGANISATION ; l'envoi prenait le profil de messagerie
-- dans TELNYX_MESSAGING_PROFILE_ID. Après : un compte par organisation (numéro E.164, profil de messagerie, état) et les entreprises que ce
-- numéro sert. Le webhook range un événement chez l'organisation dont le numéro est appelé (puis dont le profil de messagerie est cité) ;
-- l'envoi part du numéro et du profil du compte de la conversation.
--
-- Aucune valeur réelle ici : ni numéro, ni profil, ni identifiant de compte. La reprise crée pour chaque organisation qui a aujourd'hui la
-- boîte WhatsApp (entreprises reliées au numéro par la migration 58) un compte « a_connecter » SANS numéro, relié à ces entreprises. Tant
-- que le numéro n'est pas posé à la main (marche de mise en ligne, hors dépôt), les fonctions gardent le repli sur WHATSAPP_ORGANISATION
-- et TELNYX_MESSAGING_PROFILE_ID : rien ne change pour Zwald.
--
-- Une organisation, un compte actif au plus (index unique partiel) : une conversation appartient à l'organisation, donc au numéro. Deux
-- numéros pour une même agence demanderaient un compte par conversation (lot L15 ou après).
--
-- Droits : une agence lit son compte (sans le profil de messagerie, l'identifiant WABA ni la référence de secret : privilèges par colonne)
-- et la liste des entreprises du numéro. Aucune écriture pour les connectés : seul l'éditeur crée ou change un compte, par
-- whatsapp_regler_compte. La clé de service lit tout (fonctions edge).
--
-- Tables et verrous (R400-13) : quatre tables neuves (comptes, entreprises du numéro, quarantaine, témoin de version). Une table existante
-- est touchée : un déclencheur « before insert » est posé sur whatsapp_evenements (garde du retour arrière, section 7), par lequel passe
-- chaque événement reçu ; sa pose prend un verrou bref sur la table. Aucune donnée existante n'est réécrite.
begin;

-- 0. Garde : la boîte WhatsApp (migration 58). La 233 ne lit rien d'autre ; en production elle passe après la 162 et la 146.
do $$
begin
  if to_regclass('public.whatsapp_reglages') is null then
    raise exception 'Migration 233 refusée : whatsapp_reglages manque. Appliquer d''abord la migration 58.';
  end if;
end
$$;

-- 1. Numéro au format E.164, la même règle que e164() de supabase/functions/whatsapp/calc.js : espaces, points, tirets et parenthèses
--    retirés, « + » ajouté devant des chiffres seuls. Rend null si ce n'est pas un numéro.
create or replace function whatsapp_e164(p text) returns text language sql immutable set search_path = public, pg_temp as $$
  select case when x ~ '^\+[1-9][0-9]{6,15}$' then x end
  from (select case when n ~ '^\+' then n when n ~ '^[0-9]+$' then '+' || n else n end as x
        from (select regexp_replace(btrim(coalesce(p, '')), '[[:space:].()-]', '', 'g') as n) a) b
$$;
-- Calcul interne (déclencheur, fonction de l'éditeur, clé de service) : aucun rôle connecté ne l'appelle.
revoke all on function whatsapp_e164(text) from public, anon, authenticated;

-- 2. Les tables.
create table if not exists whatsapp_comptes (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references organisations (id) on delete cascade,
  numero_e164 text check (numero_e164 is null or numero_e164 ~ '^\+[1-9][0-9]{6,15}$'),
  -- Fournisseur du numéro, réservé au lot L15 (connexion en libre-service) : vide aujourd'hui, un seul fournisseur pour la plateforme.
  fournisseur text check (fournisseur is null or fournisseur ~ '^[a-z][a-z0-9_]{0,29}$'),
  profil_messagerie text check (profil_messagerie is null or profil_messagerie ~ '^[A-Za-z0-9-]{1,100}$'),
  compte_gere boolean not null default true,
  waba_id text check (waba_id is null or waba_id ~ '^[0-9]{1,40}$'),
  mode text not null default 'coexistence' check (mode in ('standard', 'coexistence')),
  statut text not null default 'a_connecter' check (statut in ('a_connecter', 'lien_envoye', 'en_synchro', 'actif', 'erreur', 'retire')),
  secret_id uuid,
  cree_le timestamptz not null default now(),
  maj_le timestamptz not null default now(),
  -- Un compte en service a son numéro.
  constraint whatsapp_comptes_numero_si_actif check (statut not in ('en_synchro', 'actif') or numero_e164 is not null)
);
-- Un compte en service par organisation ; un numéro et un profil n'appartiennent qu'à un compte en service.
create unique index if not exists whatsapp_comptes_un_par_organisation on whatsapp_comptes (organisation_id) where statut <> 'retire';
create unique index if not exists whatsapp_comptes_numero on whatsapp_comptes (numero_e164) where statut <> 'retire' and numero_e164 is not null;
create unique index if not exists whatsapp_comptes_profil on whatsapp_comptes (profil_messagerie) where statut <> 'retire' and profil_messagerie is not null;

create table if not exists whatsapp_compte_entites (
  compte_id uuid not null references whatsapp_comptes (id) on delete cascade,
  entite_id uuid not null references entites (id) on delete cascade,
  -- Nom court de l'entreprise dans l'écran WhatsApp (étiquette et filtre), posé par l'éditeur. Montré seulement quand le numéro sert
  -- plusieurs entreprises (décision de Jérémy du 01.12.2026) ; vide : le nom de l'entreprise.
  libelle text check (libelle is null or length(btrim(libelle)) between 1 and 30),
  primary key (compte_id, entite_id)
);
alter table whatsapp_compte_entites add column if not exists libelle text check (libelle is null or length(btrim(libelle)) between 1 and 30);
-- Une entreprise n'est servie que par un numéro.
create unique index if not exists whatsapp_compte_entites_une_fois on whatsapp_compte_entites (entite_id);

-- Événements reçus que le webhook n'a rangés chez personne (numéro inconnu, conflit numéro et profil, option absente) : mis en quarantaine
-- avec leur enveloppe (R400-02), lue par la clé de service seule, pour être rejoués par la reprise dès qu'un compte les reconnaît (numéro
-- posé ou corrigé, option rallumée). L'éditeur en voit le type, la raison et les 4 derniers chiffres, jamais le contenu. Purgé après 30 jours.
create table if not exists whatsapp_evenements_ignores (
  id text primary key check (id ~ '^[A-Za-z0-9._:-]{1,100}$'),
  recu_le timestamptz not null default now(),
  type text not null check (length(type) between 1 and 60),
  raison text not null check (raison in ('numero_inconnu', 'conflit', 'compte_retire', 'option_inactive', 'sans_numero')),
  numero_fin text check (numero_fin is null or numero_fin ~ '^[0-9]{1,4}$'),
  organisation_id uuid references organisations (id) on delete set null,
  brut jsonb check (brut is null or length(brut::text) <= 2000000)
);
alter table whatsapp_evenements_ignores add column if not exists brut jsonb check (brut is null or length(brut::text) <= 2000000);
create index if not exists whatsapp_evenements_ignores_recu on whatsapp_evenements_ignores (recu_le);

-- Témoin de version des fonctions edge : la fonction « whatsapp » du lot L10 s'y inscrit à chaque reprise (toutes les 5 minutes). L'ancienne
-- ne connaît pas cette table : tant qu'aucun témoin récent n'existe, aucun numéro ni profil ne se pose (déclencheur ci-dessous), parce que
-- l'ancienne fonction rangerait chez l'organisation de WHATSAPP_ORGANISATION tout message reçu, quel que soit le numéro appelé.
create table if not exists whatsapp_fonctions_vues (
  fonction text primary key check (fonction in ('whatsapp', 'whatsapp-envoi')),
  version text not null check (version ~ '^L[0-9]{1,3}$'),
  vu_le timestamptz not null default now()
);

-- Le témoin s'écrit par une fonction (clé de service seule), une ligne par fonction edge.
create or replace function whatsapp_temoin(p_fonction text, p_version text) returns void language sql security definer set search_path = public, pg_temp as $$
  insert into whatsapp_fonctions_vues (fonction, version, vu_le) values (p_fonction, p_version, now())
  on conflict (fonction) do update set version = excluded.version, vu_le = excluded.vu_le
$$;
revoke all on function whatsapp_temoin(text, text) from public, anon, authenticated;

-- 3. Cohérence : l'entreprise et le compte sont de la même organisation ; le numéro est rangé au format E.164.
create or replace function whatsapp_compte_entite_valide() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not exists (select 1 from whatsapp_comptes c join entites e on e.organisation_id = c.organisation_id where c.id = new.compte_id and e.id = new.entite_id) then
    raise exception 'Entreprise d''une autre organisation que le compte WhatsApp' using errcode = '23514';
  end if;
  return new;
end
$$;
revoke all on function whatsapp_compte_entite_valide() from public, anon, authenticated;
drop trigger if exists whatsapp_compte_entite_valide on whatsapp_compte_entites;
create trigger whatsapp_compte_entite_valide before insert or update on whatsapp_compte_entites for each row execute function whatsapp_compte_entite_valide();

create or replace function whatsapp_compte_normaliser() returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if new.numero_e164 is not null then
    new.numero_e164 := coalesce(whatsapp_e164(new.numero_e164), new.numero_e164);
  end if;
  new.profil_messagerie := nullif(btrim(new.profil_messagerie), '');
  -- Un compte ne change pas d'organisation : on en crée un autre.
  if tg_op = 'UPDATE' and new.organisation_id is distinct from old.organisation_id then
    raise exception 'Un compte WhatsApp ne change pas d''organisation' using errcode = '23514';
  end if;
  -- Poser un numéro ou un profil (ou remettre un compte en service) exige la fonction « whatsapp » du lot L10 en ligne (témoin de moins de
  -- 15 minutes, R400-07 : elle l'écrit à chaque reprise, toutes les 5 minutes) : l'ancienne rangerait les messages de ce numéro chez
  -- l'organisation de repli.
  if new.statut <> 'retire' and (new.numero_e164 is not null or new.profil_messagerie is not null)
     and (tg_op = 'INSERT' or new.numero_e164 is distinct from old.numero_e164 or new.profil_messagerie is distinct from old.profil_messagerie or old.statut = 'retire')
     and not exists (select 1 from whatsapp_fonctions_vues f where f.fonction = 'whatsapp' and f.version ~ '^L[0-9]+$' and substr(f.version, 2)::integer >= 10 and f.vu_le > now() - interval '15 minutes') then
    raise exception 'Numéro WhatsApp refusé : déployer d''abord la fonction « whatsapp » du lot L10 et attendre sa première reprise (5 minutes)' using errcode = '55000';
  end if;
  -- R400-08 : une agence qui n'a encore aucun numéro appris (pas l'organisation de repli) exige aussi « whatsapp-envoi » du lot L10, vue
  -- dans les 7 derniers jours (elle écrit son témoin à chaque appel) : l'ancienne enverrait ses réponses avec le profil de messagerie de
  -- l'organisation de repli.
  if new.statut <> 'retire' and new.numero_e164 is not null
     and (tg_op = 'INSERT' or new.numero_e164 is distinct from old.numero_e164 or old.statut = 'retire')
     and not exists (select 1 from whatsapp_reglages g where g.organisation_id = new.organisation_id and g.numero is not null)
     and not exists (select 1 from whatsapp_fonctions_vues f where f.fonction = 'whatsapp-envoi' and f.version ~ '^L[0-9]+$' and substr(f.version, 2)::integer >= 10 and f.vu_le > now() - interval '7 days') then
    raise exception 'Numéro WhatsApp refusé : déployer d''abord la fonction « whatsapp-envoi » du lot L10 et l''appeler une fois (envoi depuis Gestion)' using errcode = '55000';
  end if;
  -- R400-02 : un numéro posé différent de celui que le webhook a déjà appris pour cette organisation (faute de frappe) couperait ses
  -- messages : refusé, sauf choix explicite de l'éditeur (set local gestion.numero_force = 'oui').
  if new.numero_e164 is not null and (tg_op = 'INSERT' or new.numero_e164 is distinct from old.numero_e164)
     and coalesce(current_setting('gestion.numero_force', true), '') <> 'oui'
     and exists (select 1 from whatsapp_reglages g where g.organisation_id = new.organisation_id and g.numero is not null and whatsapp_e164(g.numero) is distinct from new.numero_e164) then
    raise exception 'Numéro différent de celui déjà reçu pour cette organisation : vérifier, ou poser avec set local gestion.numero_force = ''oui''' using errcode = '22023';
  end if;
  new.maj_le := now();
  return new;
end
$$;
drop trigger if exists whatsapp_compte_normaliser on whatsapp_comptes;
create trigger whatsapp_compte_normaliser before insert or update on whatsapp_comptes for each row execute function whatsapp_compte_normaliser();

-- R400-03 : un compte retiré rend ses entreprises (elles pourront être reliées au compte qui le remplace).
create or replace function whatsapp_compte_retire() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.statut = 'retire' and old.statut is distinct from 'retire' then
    delete from whatsapp_compte_entites where compte_id = new.id;
  end if;
  return new;
end
$$;
revoke all on function whatsapp_compte_retire() from public, anon, authenticated;
drop trigger if exists whatsapp_compte_retire on whatsapp_comptes;
create trigger whatsapp_compte_retire after update of statut on whatsapp_comptes for each row execute function whatsapp_compte_retire();
revoke all on function whatsapp_compte_normaliser() from public, anon, authenticated;

-- 4. Droits.
alter table whatsapp_comptes enable row level security;
alter table whatsapp_compte_entites enable row level security;
alter table whatsapp_evenements_ignores enable row level security;
alter table whatsapp_fonctions_vues enable row level security;
revoke all on whatsapp_comptes, whatsapp_compte_entites, whatsapp_evenements_ignores, whatsapp_fonctions_vues from public, anon, authenticated;
-- Le profil de messagerie, l'identifiant WABA, la référence de secret et « compte géré » ne sont lisibles par aucun connecté.
grant select (id, organisation_id, numero_e164, fournisseur, mode, statut, cree_le, maj_le) on whatsapp_comptes to authenticated;
grant select on whatsapp_compte_entites to authenticated;
grant select (id, recu_le, type, raison, numero_fin, organisation_id) on whatsapp_evenements_ignores to authenticated;

-- Visible : l'éditeur, ou une personne qui lit WhatsApp dans l'organisation du compte.
create or replace function whatsapp_compte_visible(p_org uuid) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select auth.uid() is not null and (est_plateforme() or (p_org = mon_organisation() and whatsapp_lit(null, p_org)))
$$;
revoke all on function whatsapp_compte_visible(uuid) from public, anon;
grant execute on function whatsapp_compte_visible(uuid) to authenticated;

drop policy if exists "lire son compte WhatsApp" on whatsapp_comptes;
create policy "lire son compte WhatsApp" on whatsapp_comptes for select to authenticated using (whatsapp_compte_visible(organisation_id));
drop policy if exists "lire les entreprises du numéro" on whatsapp_compte_entites;
create policy "lire les entreprises du numéro" on whatsapp_compte_entites for select to authenticated
  using (exists (select 1 from whatsapp_comptes c where c.id = compte_id and whatsapp_compte_visible(c.organisation_id)));
drop policy if exists "éditeur : événements ignorés" on whatsapp_evenements_ignores;
create policy "éditeur : événements ignorés" on whatsapp_evenements_ignores for select to authenticated using (est_plateforme());

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant all on whatsapp_comptes, whatsapp_compte_entites, whatsapp_evenements_ignores, whatsapp_fonctions_vues to service_role';
    execute 'grant execute on function whatsapp_e164(text), whatsapp_temoin(text, text) to service_role';
  end if;
end
$$;

-- 5. L'éditeur crée ou change le compte d'une organisation. p_numero et p_profil null : inchangés ; '' : effacés. p_entites null : inchangées ;
--    sinon la liste complète des entreprises servies. Rend l'id du compte.
create or replace function whatsapp_regler_compte(p_org uuid, p_numero text default null, p_profil text default null, p_statut text default null, p_entites uuid[] default null)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare
  c uuid;
  n text;
begin
  if not est_plateforme() then raise exception 'Réservé à l''éditeur du logiciel' using errcode = '42501'; end if;
  if not exists (select 1 from organisations where id = p_org) then raise exception 'Organisation introuvable' using errcode = 'P0002'; end if;
  if p_numero is not null and p_numero <> '' then
    n := whatsapp_e164(p_numero);
    if n is null then raise exception 'Numéro illisible : écrire +, l''indicatif et le numéro' using errcode = '22023'; end if;
  end if;
  select id into c from whatsapp_comptes where organisation_id = p_org and statut <> 'retire' for update;
  if c is null then
    insert into whatsapp_comptes (organisation_id) values (p_org) returning id into c;
  end if;
  update whatsapp_comptes set
    numero_e164 = case when p_numero is null then numero_e164 when p_numero = '' then null else n end,
    profil_messagerie = case when p_profil is null then profil_messagerie else nullif(p_profil, '') end,
    statut = coalesce(p_statut, statut)
  where id = c;
  if p_entites is not null then
    delete from whatsapp_compte_entites where compte_id = c and entite_id <> all (p_entites);
    insert into whatsapp_compte_entites (compte_id, entite_id) select c, x from unnest(p_entites) x on conflict do nothing;
    -- R400-03 : une entreprise déjà reliée à un autre compte n'est jamais avalée en silence.
    if exists (select 1 from unnest(p_entites) x where not exists (select 1 from whatsapp_compte_entites ce where ce.compte_id = c and ce.entite_id = x)) then
      raise exception 'Une entreprise est déjà reliée à un autre numéro WhatsApp' using errcode = '23505';
    end if;
  end if;
  return c;
end
$$;
revoke all on function whatsapp_regler_compte(uuid, text, text, text, uuid[]) from public, anon;
grant execute on function whatsapp_regler_compte(uuid, text, text, text, uuid[]) to authenticated;

-- L'éditeur pose le nom court d'une entreprise du numéro ('' l'efface).
create or replace function whatsapp_nommer_entite(p_entite uuid, p_libelle text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not est_plateforme() then raise exception 'Réservé à l''éditeur du logiciel' using errcode = '42501'; end if;
  update whatsapp_compte_entites set libelle = nullif(btrim(p_libelle), '') where entite_id = p_entite;
  if not found then raise exception 'Entreprise hors d''un numéro WhatsApp' using errcode = 'P0002'; end if;
end
$$;
revoke all on function whatsapp_nommer_entite(uuid, text) from public, anon;
grant execute on function whatsapp_nommer_entite(uuid, text) to authenticated;

-- 6. Reprise : un compte sans numéro pour chaque organisation qui a la boîte aujourd'hui, relié aux mêmes entreprises que la migration 58.
--    C'est la seule lecture de ces deux noms d'entreprise par une migration de ce lot ; la 234 n'en lit plus aucun.
insert into whatsapp_comptes (organisation_id)
select distinct e.organisation_id from entites e
where e.slug in ('secret', 'taxi') -- code-en-dur[slug en SQL,slug écrit]: reprise Zwald, les entreprises du numéro de la migration 58
  and not exists (select 1 from whatsapp_comptes c where c.organisation_id = e.organisation_id and c.statut <> 'retire');
insert into whatsapp_compte_entites (compte_id, entite_id)
select c.id, e.id from entites e join whatsapp_comptes c on c.organisation_id = e.organisation_id and c.statut <> 'retire'
where e.slug in ('secret', 'taxi') -- code-en-dur[slug en SQL,slug écrit]: reprise Zwald, les entreprises du numéro de la migration 58
on conflict do nothing;


-- 7. Retour arrière vers l'ancienne fonction « whatsapp » : elle range tout événement chez WHATSAPP_ORGANISATION, quel que soit le numéro
--    appelé. L'événement brut porte ce numéro : s'il est celui du compte en service d'une AUTRE organisation, l'événement est rangé chez
--    elle et mis de côté (essais = 5 : ni l'ancienne fonction ni la reprise ne le traitent), jamais rangé chez l'organisation de repli. La
--    fonction du lot L10 revenue le reprend à sa prochaine reprise (erreur « autre_organisation »). Sans effet sur la fonction du lot L10,
--    qui écrit déjà la bonne organisation. Le webhook du compte WhatsApp (lot de plusieurs numéros) n'est pas concerné : l'ancienne fonction
--    n'y range que le numéro appris de son organisation.
-- R400-04 : les mêmes formes que e164() de calc.js : objet { phone_number }, chaîne, liste d'objets ou de chaînes.
create or replace function whatsapp_numero_json(p jsonb) returns text language sql immutable set search_path = public, pg_temp as $$
  select case jsonb_typeof(p)
    when 'string' then p #>> '{}'
    when 'object' then p ->> 'phone_number'
    when 'array' then case jsonb_typeof(p -> 0) when 'string' then p ->> 0 when 'object' then p -> 0 ->> 'phone_number' end
  end
$$;
revoke all on function whatsapp_numero_json(jsonb) from public, anon, authenticated;
create or replace function whatsapp_numero_evenement(p_type text, p_brut jsonb) returns text language sql immutable set search_path = public, pg_temp as $$
  select whatsapp_e164(case
    when p_type = 'message.received' then whatsapp_numero_json(p_brut #> '{data,payload,to}')
    when p_type in ('message.echo', 'message.sent', 'message.finalized', 'message.read') then whatsapp_numero_json(p_brut #> '{data,payload,from}')
  end)
$$;
revoke all on function whatsapp_numero_evenement(text, jsonb) from public, anon, authenticated;

create or replace function whatsapp_evenement_garde() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  n text;
  autre uuid;
begin
  n := whatsapp_numero_evenement(new.type, new.brut);
  if n is null then return new; end if;
  select c.organisation_id into autre from whatsapp_comptes c
  where c.numero_e164 = n and c.statut <> 'retire' and c.organisation_id is distinct from new.organisation_id limit 1;
  if autre is null then return new; end if;
  new.organisation_id := autre;
  new.essais := 5;
  new.erreur := 'autre_organisation';
  return new;
end
$$;
revoke all on function whatsapp_evenement_garde() from public, anon, authenticated;
drop trigger if exists whatsapp_evenement_garde on whatsapp_evenements;
create trigger whatsapp_evenement_garde before insert on whatsapp_evenements for each row execute function whatsapp_evenement_garde();

commit;
