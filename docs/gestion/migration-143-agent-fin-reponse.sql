-- Gestion : migration 143 (29.11.2026), pastille de fin de réponse de l'Assistant (décision de Jérémy, vague 2 ; relecture de la PR 372,
-- R372-04). À exécuter une seule fois, APRÈS la migration 133. Idempotente. N'envoie rien.
-- Retour : retour-143-agent-fin-reponse.sql. Vérification : verif-agent-brouillons.mjs (Postgres en mémoire).
--
-- La notification elle-même passe par le socle (PR 382, migration 177) : la fonction « agent » appelle notifier() avec la clé de service, type
-- assistant.reponse_terminee, déjà au catalogue. Cette migration ne garde que la pastille de l'onglet Assistant :
-- 1. agent_reponses_non_vues : par personne et par conversation. Lue et effacée par sa seule personne (RLS) ; agent_reponse_vue(conversation)
--    l'efface à l'ouverture de la conversation ou quand la réponse est lue à l'écran. Supprimée avec la conversation.
-- 2. assistant_signaler_fin(conversation, personne, resultat) : appelée une fois par la fonction « agent », avec la clé de service seulement
--    (personne ne peut écrire de pastille pour soi ou pour une autre depuis l'écran). La personne est celle de la session de la demande.
begin;

create table if not exists agent_reponses_non_vues (
  user_id uuid not null,
  conversation_id uuid not null references agent_conversations (id) on delete cascade,
  entite_id uuid not null references entites (id) on delete cascade,
  resultat text not null check (resultat in ('ok', 'arret', 'echec', 'trop_long')),
  fini_le timestamptz not null default now(),
  primary key (user_id, conversation_id)
);
alter table agent_reponses_non_vues enable row level security;
revoke all on agent_reponses_non_vues from public, anon;
grant select, delete on agent_reponses_non_vues to authenticated;
drop policy if exists "pastille a soi" on agent_reponses_non_vues;
create policy "pastille a soi" on agent_reponses_non_vues for select to authenticated using (user_id = auth.uid());
drop policy if exists "pastille effacee par soi" on agent_reponses_non_vues;
create policy "pastille effacee par soi" on agent_reponses_non_vues for delete to authenticated using (user_id = auth.uid());

drop function if exists assistant_signaler_fin(uuid, text);
create or replace function assistant_signaler_fin(p_conversation uuid, p_user uuid, p_resultat text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  c record;
  r text := case when p_resultat in ('ok', 'arret', 'echec', 'trop_long') then p_resultat else 'echec' end;
begin
  if p_conversation is null or p_user is null then return; end if;
  select a.id, a.entite_id into c from agent_conversations a where a.id = p_conversation;
  if not found then return; end if;
  insert into agent_reponses_non_vues (user_id, conversation_id, entite_id, resultat, fini_le) values (p_user, c.id, c.entite_id, r, now())
  on conflict (user_id, conversation_id) do update set resultat = excluded.resultat, fini_le = excluded.fini_le;
end
$$;
revoke all on function assistant_signaler_fin(uuid, uuid, text) from public, anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function assistant_signaler_fin(uuid, uuid, text) to service_role';
  end if;
end
$$;

create or replace function agent_reponse_vue(p_conversation uuid) returns void language sql security invoker set search_path = public as $$
  delete from agent_reponses_non_vues where user_id = auth.uid() and conversation_id = p_conversation;
$$;
revoke all on function agent_reponse_vue(uuid) from public, anon;
grant execute on function agent_reponse_vue(uuid) to authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'agent_reponses_non_vues') then
    execute 'alter publication supabase_realtime add table agent_reponses_non_vues';
  end if;
end
$$;

commit;
