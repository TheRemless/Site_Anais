-- Gestion : migration 257, registre et verrou des mises en ligne (scripts/mettre-en-ligne.mjs, lot V13).
-- Retour en arrière : retour-257-mise-en-ligne.sql. Idempotente : la rejouer ne change rien. Ne dépend d'aucune autre migration.
--
--   * mise_en_ligne.registre : une ligne par migration jouée, écrite dans la transaction de la migration elle-même. Elle fait foi ;
--   * mise_en_ligne.verrou : une ligne au plus, la mise en ligne en cours ;
--   * mise_en_ligne.passages : une ligne par lancement (commit, geste, sauvegarde, accord du propriétaire, début et fin).
--     Chaque ligne du registre porte le jeton de son passage.
-- Schéma à part : l'API n'expose que « public ». Aucun rôle de l'outil ni de l'API n'y a de droit, et la sécurité par ligne est allumée sans
-- politique. Seuls le propriétaire de la base et la lecture seule de la CLI les lisent.

begin;

create schema if not exists mise_en_ligne;

create table if not exists mise_en_ligne.registre (
  numero integer primary key,
  nom text not null,
  empreinte text not null check (empreinte ~ '^[0-9a-f]{64}$'),
  commit text not null check (commit ~ '^[0-9a-f]{40}$'),
  qui text not null,
  origine text not null default 'commande' check (origine in ('commande', 'main', 'gel', 'montage', 'affirmee')),
  jeton uuid,
  le timestamptz not null default now(),
  annulee_le timestamptz
);

create table if not exists mise_en_ligne.verrou (
  seul boolean primary key default true check (seul),
  jeton uuid not null,
  qui text not null,
  commit text not null,
  depuis timestamptz not null default now()
);

create table if not exists mise_en_ligne.passages (
  jeton uuid primary key,
  commit text not null,
  qui text not null,
  geste text,
  sauvegarde text,
  accord text,
  signature text,
  commence_le timestamptz not null default now(),
  fini_le timestamptz
);

alter table mise_en_ligne.registre enable row level security;
alter table mise_en_ligne.verrou enable row level security;
alter table mise_en_ligne.passages enable row level security;

revoke all on schema mise_en_ligne from public;
revoke all on all tables in schema mise_en_ligne from public;
do $$
declare
  r text;
begin
  foreach r in array array['anon', 'authenticated', 'service_role'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on schema mise_en_ligne from %I', r);
      execute format('revoke all on all tables in schema mise_en_ligne from %I', r);
    end if;
  end loop;
end
$$;

comment on schema mise_en_ligne is 'Registre et verrou des mises en ligne (migration 257). Jamais exposé par l''API.';

commit;
