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

drop function if exists reserver_agent_conversation(uuid, text[]);
drop trigger if exists figer_agent_droits on agent_conversations;
drop function if exists figer_agent_droits();

-- Le texte greffé est retiré, rien d'autre : le verrou d'option de la 162 reste.
do $do$
begin
  execute replace(pg_get_functiondef('public.agent_ma_conversation(uuid)'::regprocedure), ' and agent_droits_tenus(a.droits_requis)', '');
end
$do$;
drop policy if exists "assistant : droits de la discussion" on agent_conversations;

drop function if exists agent_droits_tenus(text[]);
alter table agent_conversations drop column if exists droits_requis;

commit;
