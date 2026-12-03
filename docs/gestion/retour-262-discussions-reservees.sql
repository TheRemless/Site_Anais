-- Retour arrière de « discussions réservées » (migration-262-discussions-reservees.sql). Redéployer D'ABORD la fonction « agent » d'avant :
-- sans la colonne, la nouvelle ne propose plus ni Banque ni comptabilité.
-- ATTENTION : les discussions réservées redeviennent lisibles par l'administration de leur entreprise, chiffres compris. Elles sont donc
-- supprimées ici (messages, cartes et fichiers avec elles) plutôt que rouvertes.
begin;

do $$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'agent_conversations' and column_name = 'droits_requis') then
    execute $q$ delete from agent_conversations where droits_requis <> '{}' $q$;
  end if;
end $$;

alter function purger_agent_conversations(integer) security invoker set search_path = public;
alter function purger_agent_fichiers(integer) security invoker set search_path = public;
drop function if exists agent_banque_entiere(uuid);
drop function if exists reserver_agent_conversation(uuid, text[]);
drop trigger if exists figer_agent_droits on agent_conversations;
drop function if exists figer_agent_droits();
drop policy if exists "assistant : droits de la discussion" on agent_conversations;
drop policy if exists "assistant : droits de la discussion" on agent_messages;
drop policy if exists "assistant : droits de la discussion" on agent_cartes;
drop policy if exists "assistant : droits de la discussion" on agent_fichiers;
drop function if exists agent_conversations_fermees();
drop function if exists agent_mes_droits(uuid, boolean);
drop index if exists agent_conversations_reservees;
alter table agent_conversations drop column if exists droits_requis;

commit;
