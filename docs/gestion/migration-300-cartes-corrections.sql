-- Gestion : migration 300 (10.12.2026), les cartes de correction de l'Assistant : genres « correction », « rattachement » et « fusion_clients »,
-- et le journal qui permet de les défaire. Ajout seulement, idempotente, jouable avant ou après les migrations qui ajoutent d'autres genres (la
-- contrainte existante est lue, jamais réécrite). Ordre : 263 puis 270, avant 301 et 302. Retour : retour-300-cartes-corrections.sql.
-- Contrôle : verif-agent-corrections.mjs.
begin;

do $$
begin
  if to_regprocedure('public.figer_agent_resultat()') is null or to_regprocedure('public.agent_conversations_fermees()') is null then
    raise exception 'migration 300 : jouer d''abord les migrations 262 et 263';
  end if;
end $$;

-- ---- 1. Les genres ----------------------------------------------------------------------------------------------------------------------------------
do $$
declare
  c record;
  genres text[] := array['correction', 'rattachement', 'fusion_clients'];
begin
  for c in
    select conname, pg_get_constraintdef(oid) as def from pg_constraint
    where conrelid = 'public.agent_cartes'::regclass and contype = 'c' and pg_get_constraintdef(oid) ~ '\mgenre\M'
  loop
    genres := genres || array(select m[1] from regexp_matches(c.def, '''([a-z_]+)''', 'g') as m);
    execute format('alter table public.agent_cartes drop constraint %I', c.conname);
  end loop;
  execute format('alter table public.agent_cartes add constraint agent_cartes_genre_check check (genre in (%s))',
    (select string_agg(quote_literal(g), ', ' order by g) from (select distinct unnest(genres) g) x));
end
$$;

-- ---- 2. Le journal : ce qu'il y avait avant, pour défaire ---------------------------------------------------------------------------------------------
-- Aucun droit direct : seules les fonctions ci-dessous y lisent et y écrivent. Les valeurs d'avant (des noms et des téléphones peuvent y être) sont vidées après 24 heures ; la ligne
-- part avec la carte, avec la fiche cliente ou avec le dossier (effacement d'une personne).
create table if not exists agent_corrections (
  carte_id uuid primary key references agent_cartes (id) on delete cascade,
  entite_id uuid not null references entites (id) on delete cascade,
  client_id uuid references clients (id) on delete cascade,
  dossier_id uuid references dossiers (id) on delete cascade,
  avant jsonb not null,
  apres jsonb not null,
  par uuid,
  cree_le timestamptz not null default now()
);
alter table agent_corrections enable row level security;
revoke all on agent_corrections from anon, authenticated;

-- La carte est-elle à moi ? Même règle que ses politiques (discussion visible et non fermée), pour les fonctions qui passent outre les politiques.
create or replace function agent_carte_visible(p_carte uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from agent_cartes c where c.id = p_carte and agent_ma_conversation(c.conversation_id) and c.conversation_id <> all (agent_conversations_fermees()))
$$;
revoke all on function agent_carte_visible(uuid) from public, anon;
grant execute on function agent_carte_visible(uuid) to authenticated;

create or replace function agent_journal_ecrire(p_carte uuid, p_entite uuid, p_client uuid, p_dossier uuid, p_avant jsonb, p_apres jsonb) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not agent_carte_visible(p_carte) or not exists (select 1 from agent_cartes where id = p_carte and genre in ('correction', 'rattachement') and statut = 'proposee' and prise_par = auth.uid()) then
    raise exception 'Réponse invalide' using errcode = '22023';
  end if;
  update agent_corrections set avant = '{}'::jsonb where cree_le < now() - interval '24 hours' and avant <> '{}'::jsonb;
  insert into agent_corrections (carte_id, entite_id, client_id, dossier_id, avant, apres, par) values (p_carte, p_entite, p_client, p_dossier, p_avant, p_apres, auth.uid());
end
$$;
revoke all on function agent_journal_ecrire(uuid, uuid, uuid, uuid, jsonb, jsonb) from public, anon;
grant execute on function agent_journal_ecrire(uuid, uuid, uuid, uuid, jsonb, jsonb) to authenticated;

create or replace function agent_journal_lire(p_carte uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('avant', j.avant, 'apres', j.apres) from agent_corrections j where j.carte_id = p_carte and agent_carte_visible(p_carte)
$$;
revoke all on function agent_journal_lire(uuid) from public, anon;
grant execute on function agent_journal_lire(uuid) to authenticated;

commit;
