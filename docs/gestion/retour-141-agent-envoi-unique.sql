-- Retour en arrière de la migration 141. La fonction « agent » de la PR retombe alors sur prendre_agent_conversation (migration 133) et
-- garde les messages sans identifiant d'envoi : tout marche, sans la protection contre un renvoi.
begin;
drop function if exists agent_envoi_connu(uuid);
drop function if exists prendre_agent_conversation_envoi(uuid, uuid);
drop index if exists agent_messages_envoi;
drop index if exists agent_messages_envoi_unique;
alter table agent_messages drop column if exists envoi_id;
drop index if exists agent_conversations_envoi_unique;
alter table agent_conversations drop column if exists envoi_id;
commit;
