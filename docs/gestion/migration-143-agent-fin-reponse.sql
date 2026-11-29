-- Gestion : migration 143 (29.11.2026), fin d'une réponse de l'Assistant : un seul point de passage côté serveur (décision de Jérémy, vague 2).
-- À exécuter une seule fois, APRÈS la migration 133, avant ou après la 147 (boîte d'envoi notifications_evenements, créée ici à l'identique si elle manque). Idempotente. N'envoie rien, aucun push.
-- Retour : retour-143-agent-fin-reponse.sql. Vérification : verif-agent-brouillons.mjs (Postgres en mémoire).
--
-- Même contrat que la migration 147 (WhatsApp) : une ligne par événement dans notifications_evenements, sans aucun texte de message, et une
-- seule fonction qui écrit. Le futur système de notifications (session socle) y trouvera le type assistant.reponse_terminee.
-- 1. Le type assistant.reponse_terminee est ajouté à la liste permise de notifications_evenements.
-- 2. assistant_signaler_fin(conversation, resultat) : appelée une fois par la fonction « agent » à la fin de chaque réponse (succès, arrêt,
--    échec, limite de durée). Destinataire : la personne qui a demandé la réponse (auth.uid()), qui doit lire la conversation. Écrit
--    l'événement et la pastille de cette personne.
-- 3. agent_reponses_non_vues : la pastille de l'onglet Assistant, par personne et par conversation. Lue et effacée par sa seule personne
--    (RLS) ; agent_reponse_vue(conversation) l'efface à l'ouverture de la conversation. Supprimée avec la conversation.
begin;

-- La boîte d'envoi de la migration 147, à l'identique, si la 143 passe avant elle (ordre des numéros) : la 147 la trouve alors en place.
create table if not exists notifications_evenements (
  id bigint generated always as identity primary key,
  type text not null,
  organisation_id uuid not null,
  conversation_id uuid,
  message_id uuid,
  details jsonb not null default '{}'::jsonb,
  cree_le timestamptz not null default now(),
  traite_le timestamptz
);
create index if not exists notifications_evenements_a_traiter on notifications_evenements (cree_le) where traite_le is null;
alter table notifications_evenements enable row level security;
revoke all on notifications_evenements from public, anon, authenticated;

alter table notifications_evenements drop constraint if exists notifications_evenements_type_check;
alter table notifications_evenements add constraint notifications_evenements_type_check
  check (type in ('whatsapp.message_recu', 'whatsapp.conversation_attribuee', 'whatsapp.envoi_echoue', 'assistant.reponse_terminee'));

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

create or replace function assistant_signaler_fin(p_conversation uuid, p_resultat text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  moi uuid := auth.uid();
  c record;
  r text := case when p_resultat in ('ok', 'arret', 'echec', 'trop_long') then p_resultat else 'echec' end;
begin
  if moi is null or p_conversation is null or not agent_ma_conversation(p_conversation) then return; end if;
  select a.id, a.entite_id, e.organisation_id into c from agent_conversations a join entites e on e.id = a.entite_id where a.id = p_conversation;
  if not found then return; end if;
  -- La boîte d'envoi retirée (retour de la 147) : la pastille s'écrit quand même.
  begin
    insert into notifications_evenements (type, organisation_id, conversation_id, message_id, details)
    select 'assistant.reponse_terminee', c.organisation_id, c.id, null, jsonb_build_object('destinataire', moi, 'entite_id', c.entite_id, 'resultat', r)
    where c.organisation_id is not null;
  exception when undefined_table or check_violation then
    null;
  end;
  insert into agent_reponses_non_vues (user_id, conversation_id, entite_id, resultat, fini_le) values (moi, c.id, c.entite_id, r, now())
  on conflict (user_id, conversation_id) do update set resultat = excluded.resultat, fini_le = excluded.fini_le;
end
$$;
revoke all on function assistant_signaler_fin(uuid, text) from public, anon;
grant execute on function assistant_signaler_fin(uuid, text) to authenticated;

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
