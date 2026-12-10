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
  -- Nets et commission d'avant un changement de partenaire (migration 301) : jamais rendus à l'écran.
  nets jsonb,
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
declare
  v_org uuid;
begin
  if not agent_carte_visible(p_carte) or not exists (select 1 from agent_cartes where id = p_carte and genre in ('correction', 'rattachement') and statut = 'proposee' and prise_par = auth.uid()) then
    raise exception 'Réponse invalide' using errcode = '42501';
  end if;
  -- La ligne reste dans l'organisation de la discussion, dans une entreprise où la personne écrit ; sa fiche cliente et son dossier aussi.
  select e.organisation_id into v_org from agent_cartes k join agent_conversations c on c.id = k.conversation_id join entites e on e.id = c.entite_id where k.id = p_carte;
  if not exists (select 1 from entites where id = p_entite and organisation_id = v_org)
     or not (a_permission(p_entite, 'dossiers.ecrire') or a_permission(p_entite, 'clients.ecrire'))
     or (p_client is not null and not exists (select 1 from clients x join entites e on e.id = x.entite_id where x.id = p_client and e.organisation_id = v_org))
     or (p_dossier is not null and not exists (select 1 from dossiers x where x.id = p_dossier and x.entite_id = p_entite)) then
    raise exception 'Réponse invalide' using errcode = '42501';
  end if;
  perform agent_journal_purger();
  -- La ligne peut déjà tenir les nets d'avant (migration 301, avant l'écriture) : ils restent.
  insert into agent_corrections (carte_id, entite_id, client_id, dossier_id, avant, apres, par) values (p_carte, p_entite, p_client, p_dossier, p_avant, p_apres, auth.uid())
  on conflict (carte_id) do update set entite_id = excluded.entite_id, client_id = excluded.client_id, dossier_id = excluded.dossier_id, avant = excluded.avant, apres = excluded.apres, par = excluded.par, cree_le = now();
end
$$;

-- Les valeurs d'avant ne servent qu'à défaire dans l'heure : vidées après 24 heures, à chaque correction et à chaque message de l'Assistant
-- (déclencheur). Aucun compte ne l'appelle directement.
create or replace function agent_journal_purger() returns void
language sql security definer set search_path = public, pg_temp as $$
  update agent_corrections set avant = '{}'::jsonb, nets = null where cree_le < now() - interval '24 hours' and (avant <> '{}'::jsonb or nets is not null)
$$;
revoke all on function agent_journal_purger() from public, anon, authenticated;
create or replace function agent_journal_purger_message() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform agent_journal_purger();
  return null;
end
$$;
revoke all on function agent_journal_purger_message() from public, anon, authenticated;
drop trigger if exists agent_journal_purger on agent_messages;
create trigger agent_journal_purger after insert on agent_messages for each statement execute function agent_journal_purger_message();
revoke all on function agent_journal_ecrire(uuid, uuid, uuid, uuid, jsonb, jsonb) from public, anon;
grant execute on function agent_journal_ecrire(uuid, uuid, uuid, uuid, jsonb, jsonb) to authenticated;

-- Ce qu'il faut pour défaire, rendu seulement à qui pourrait le faire, et dans l'heure : écrire les dossiers (ou les clients), voir les
-- montants quand la correction en portait, lire les fiches clientes des deux entreprises d'une fusion.
create or replace function agent_journal_lire(p_carte uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select case when
      case
        when k.genre = 'fusion_clients' then not exists (
          select 1 from (select j.entite_id as entite union select (x ->> 'entite_id')::uuid from jsonb_each(j.avant) e(cle, x) where jsonb_typeof(x) = 'object' and x ? 'entite_id') q
          where not (a_permission(q.entite, 'clients.lire') and a_permission(q.entite, 'clients.ecrire')))
        when k.donnees ->> 'cible' = 'client' then a_permission(j.entite_id, 'clients.ecrire')
        else a_permission(j.entite_id, 'dossiers.ecrire')
          and (not (coalesce(j.avant -> 'ligne', '{}'::jsonb) ?| array['montant_vente', 'paye_sur_place'] or jsonb_array_length(coalesce(j.avant -> 'documents', '[]'::jsonb)) > 0)
               or a_permission(j.entite_id, 'finances.voir'))
      end
    then jsonb_build_object('avant', j.avant, 'apres', j.apres) else jsonb_build_object('refus', 'droit') end
  from agent_corrections j join agent_cartes k on k.id = j.carte_id
  where j.carte_id = p_carte and agent_carte_visible(p_carte) and j.cree_le > now() - interval '60 minutes'
$$;
revoke all on function agent_journal_lire(uuid) from public, anon;
grant execute on function agent_journal_lire(uuid) to authenticated;

commit;
