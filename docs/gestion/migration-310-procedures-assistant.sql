-- Migration 310 (10.12.2026) : les procédures métier de l'Assistant, propres à chaque entreprise (lot C).
-- Une procédure dit comment l'équipe traite un cas (« tour à la journée avec un chauffeur »). L'Assistant n'en reçoit que le titre et la
-- ligne « quand l'utiliser » ; il lit le corps avec l'outil consulter_procedure. Il peut en proposer une ou en corriger une par une carte
-- (genre « procedure ») que l'administratrice valide : rien ne s'écrit sans son clic.
-- Lecture : qui utilise l'Assistant (dossiers.ecrire) et l'administratrice (reglages.ecrire) de CETTE entreprise. Écriture : l'administratrice
-- seule (reglages.ecrire), par les politiques ci-dessous. Une entreprise ne lit ni n'écrit jamais les procédures d'une autre.
-- Refus en base (procedure_refus) : numéros de compte ou de téléphone (9 chiffres ou plus), IBAN, mots de passe et jetons, nets, commissions
-- et marges chiffrés (une procédure est lue aussi par qui n'a pas le droit de les voir). Mêmes motifs que
-- supabase/functions/agent/procedures-regles.js. Limites : 80 caractères de titre, 160 de « quand », 2 000 de corps, 30 actives et
-- 100 au total par entreprise.
-- Rejouable. Retour : retour-310-procedures-assistant.sql. Contrôle : verif-procedures.mjs. Demande la migration 186 (memoire_plat).

begin;

create table if not exists agent_procedures (
  id uuid primary key default gen_random_uuid(),
  entite_id uuid not null references entites (id) on delete cascade,
  titre text not null check (length(btrim(titre)) between 3 and 80 and titre !~ '[\r\n]'),
  quand text not null check (length(btrim(quand)) between 3 and 160 and quand !~ '[\r\n]'),
  corps text not null check (length(btrim(corps)) >= 10 and length(corps) <= 2000),
  actif boolean not null default true,
  source text not null default 'ecran' check (source in ('ecran', 'assistant')),
  auteur uuid,
  modifie_par uuid,
  cree_le timestamptz not null default now(),
  modifie_le timestamptz not null default now()
);
create unique index if not exists agent_procedures_titre on agent_procedures (entite_id, lower(btrim(titre)));
create index if not exists agent_procedures_entite on agent_procedures (entite_id, actif);

-- La raison d'un refus, ou null. Les dates sont mises de côté avant de compter les chiffres (« 09.12.2026 14:00 » n'est pas un numéro).
create or replace function procedure_refus(p_texte text) returns text language plpgsql immutable set search_path = public as $$
declare
  t text := memoire_plat(p_texte);
  c text := regexp_replace(regexp_replace(memoire_plat(p_texte), '[0-9]{4}-[0-9]{2}-[0-9]{2}', ' ', 'g'), '[0-9]{1,2}[./][0-9]{1,2}[./]([0-9]{4}|[0-9]{2})', ' ', 'g');
begin
  if t ~ '(^|[^a-z0-9])[a-z]{2}[0-9]{2}( ?[a-z0-9]{4}){2,7}( ?[a-z0-9]{1,4})?($|[^a-z0-9])' then return 'coordonnees'; end if;
  if c ~ '([0-9][ ./()+-]?){8}[0-9]' then return 'coordonnees'; end if;
  if t ~ '(^|[^a-z0-9])(iban|swift|bic|mot de passe|password|code pin|pin code|api key|cle api|token|jeton d.acces)($|[^a-z0-9])' then return 'identifiant'; end if;
  if t ~ '(^|[^a-z0-9])(nets?|nett|netto|commissions?|marges?|margins?)($|[^a-z0-9])[^a-z0-9]{0,4}((de|of|is|a) )?[^a-z0-9]{0,3}([0-9]([ .,''’]?[0-9])+|[0-9]+ ?%)' then return 'montant_interne'; end if;
  if t ~ '([0-9]([ .,''’]?[0-9])+( ?%| ?[a-z]{3,4})?|[0-9]+ ?%) ?(de )?(nets?|nett|commissions?|marges?|margins?)($|[^a-z0-9])' then return 'montant_interne'; end if;
  return null;
end
$$;
-- Appelée par le déclencheur seul (qui s'exécute avec les droits de son propriétaire) : aucun compte ne l'appelle directement.
revoke all on function procedure_refus(text) from public, anon, authenticated;

-- Date, auteur, entreprise figée, refus et limites. Deux écritures en même temps pour la même entreprise passent l'une après l'autre.
create or replace function noter_agent_procedure() returns trigger language plpgsql security definer set search_path = public as $$
declare
  r text;
begin
  if tg_op = 'UPDATE' then
    new.entite_id := old.entite_id;
    new.auteur := old.auteur;
    new.source := old.source;
    new.cree_le := old.cree_le;
  else
    new.auteur := auth.uid();
    new.cree_le := clock_timestamp();
  end if;
  new.modifie_par := auth.uid();
  new.modifie_le := clock_timestamp();
  -- Sans le droit d'écrire dans cette entreprise : la politique refuse, sans rien compter ni dire de ses procédures.
  if auth.uid() is not null and not a_permission(new.entite_id, 'reglages.ecrire') then return new; end if;
  r := procedure_refus(new.titre || E'\n' || new.quand || E'\n' || new.corps);
  if r is not null then raise exception 'procedure_refusee:%', r using errcode = '23514'; end if;
  perform pg_advisory_xact_lock(hashtext('agent_procedures:' || new.entite_id::text));
  if tg_op = 'INSERT' and (select count(*) from agent_procedures where entite_id = new.entite_id) >= 100 then
    raise exception 'procedure_refusee:plein' using errcode = '23514';
  end if;
  if new.actif and (tg_op = 'INSERT' or not old.actif) and (select count(*) from agent_procedures where entite_id = new.entite_id and actif and id <> new.id) >= 30 then
    raise exception 'procedure_refusee:trop_actives' using errcode = '23514';
  end if;
  return new;
end
$$;
revoke all on function noter_agent_procedure() from public, anon, authenticated;
drop trigger if exists noter_agent_procedure on agent_procedures;
create trigger noter_agent_procedure before insert or update on agent_procedures for each row execute function noter_agent_procedure();
drop trigger if exists journaliser on agent_procedures;
create trigger journaliser after insert or update or delete on agent_procedures for each row execute function journaliser();

alter table agent_procedures enable row level security;
revoke all on agent_procedures from public, anon, authenticated;
grant select, insert, update, delete on agent_procedures to authenticated;

drop policy if exists "lire les procédures" on agent_procedures;
create policy "lire les procédures" on agent_procedures for select to authenticated using (a_permission(entite_id, 'dossiers.ecrire') or a_permission(entite_id, 'reglages.ecrire'));
drop policy if exists "créer des procédures" on agent_procedures;
create policy "créer des procédures" on agent_procedures for insert to authenticated with check (a_permission(entite_id, 'reglages.ecrire'));
drop policy if exists "modifier des procédures" on agent_procedures;
create policy "modifier des procédures" on agent_procedures for update to authenticated using (a_permission(entite_id, 'reglages.ecrire')) with check (a_permission(entite_id, 'reglages.ecrire'));
drop policy if exists "supprimer des procédures" on agent_procedures;
create policy "supprimer des procédures" on agent_procedures for delete to authenticated using (a_permission(entite_id, 'reglages.ecrire'));

-- La carte « procedure » : ajoutée à la contrainte des genres sans retirer ceux que d'autres migrations ont posés (lot D compris).
do $$
declare
  c record;
  genres text[] := array[]::text[];
begin
  for c in
    select conname, pg_get_constraintdef(oid) as def from pg_constraint
    where conrelid = 'public.agent_cartes'::regclass and contype = 'c' and pg_get_constraintdef(oid) ~ '\mgenre\M'
  loop
    genres := genres || array(select m[1] from regexp_matches(c.def, '''([a-z_]+)''', 'g') as m);
    execute format('alter table public.agent_cartes drop constraint %I', c.conname);
  end loop;
  genres := array(select distinct g from unnest(genres || array['procedure']) as g order by g);
  execute format('alter table public.agent_cartes add constraint agent_cartes_genre_check check (genre in (%s))', (select string_agg(quote_literal(g), ', ' order by g) from unnest(genres) as g));
end
$$;

commit;
