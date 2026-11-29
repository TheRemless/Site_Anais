-- Gestion : migration 141 (29.11.2026), un message envoyé à l'Assistant n'est gardé qu'une fois. À exécuter une seule fois, APRÈS les
-- migrations 133 et 140. Idempotente. Ne modifie aucune donnée existante. Retour : retour-141-agent-envoi-unique.sql. Vérification :
-- verif-agent-etape.mjs (Postgres en mémoire, avec la 140).
--
-- Un message peut partir deux fois : « Pas de connexion » alors que la requête était arrivée au serveur, puis « Renvoyer » ; un double appui
-- d'un autre onglet. L'écran donne à chaque message un identifiant d'envoi (envoi_id, tiré dans le navigateur) et le garde pour le renvoi.
-- 1. agent_messages.envoi_id : posé sur le message de la personne ; unique par conversation (index partiel). Les messages d'avant restent sans.
-- 2. prendre_agent_conversation_envoi(c, envoi) : la prise de la migration 133, plus, sous le même « for update », le refus « deja_recu »
--    si ce message est déjà gardé dans la conversation. Rien n'est écrit, aucune réponse n'est refaite.
-- 3. agent_envoi_connu(envoi) : pour une conversation pas encore créée, la conversation où ce message est déjà gardé (celles que la
--    personne lit, RLS), ou null : un renvoi ne crée pas une seconde conversation.
begin;

alter table agent_messages add column if not exists envoi_id uuid;
create unique index if not exists agent_messages_envoi_unique on agent_messages (conversation_id, envoi_id) where envoi_id is not null;
create index if not exists agent_messages_envoi on agent_messages (envoi_id) where envoi_id is not null;

create or replace function prendre_agent_conversation_envoi(p_conversation uuid, p_envoi uuid) returns jsonb language plpgsql security invoker set search_path = public as $$
declare
  c record;
  j uuid := gen_random_uuid();
begin
  select id, reponse_par, reponse_le into c from agent_conversations where id = p_conversation for update;
  if not found then
    return jsonb_build_object('ok', false, 'raison', 'introuvable');
  end if;
  if p_envoi is not null and exists (select 1 from agent_messages where conversation_id = p_conversation and envoi_id = p_envoi) then
    return jsonb_build_object('ok', false, 'raison', 'deja_recu');
  end if;
  if c.reponse_le is not null and c.reponse_le > now() - interval '3 minutes' then
    return jsonb_build_object('ok', false, 'raison', 'occupee', 'par', c.reponse_par, 'depuis', c.reponse_le);
  end if;
  perform set_config('gestion.agent_verrou', '1', true);
  update agent_conversations set reponse_par = auth.uid(), reponse_le = now(), reponse_jeton = j where id = p_conversation;
  perform set_config('gestion.agent_verrou', '', true);
  return jsonb_build_object('ok', true, 'jeton', j);
end
$$;
revoke all on function prendre_agent_conversation_envoi(uuid, uuid) from public, anon;
grant execute on function prendre_agent_conversation_envoi(uuid, uuid) to authenticated;

-- 4. agent_conversations.envoi_id (relecture de la PR 372, R372-05) : posé à la création d'une conversation neuve, unique par personne. Un
--    renvoi qui arrive avant que le message soit gardé ne crée pas une seconde conversation (ni un second appel au modèle).
alter table agent_conversations add column if not exists envoi_id uuid;
create unique index if not exists agent_conversations_envoi_unique on agent_conversations (user_id, envoi_id) where envoi_id is not null;

create or replace function agent_envoi_connu(p_envoi uuid) returns uuid language sql stable security invoker set search_path = public as $$
  select coalesce(
    (select conversation_id from agent_messages where envoi_id = p_envoi limit 1),
    (select id from agent_conversations where envoi_id = p_envoi and user_id = auth.uid() limit 1)
  );
$$;
revoke all on function agent_envoi_connu(uuid) from public, anon;
grant execute on function agent_envoi_connu(uuid) to authenticated;

commit;
