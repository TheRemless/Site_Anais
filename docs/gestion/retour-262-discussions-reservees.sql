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

create or replace function agent_ma_conversation(c uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from agent_conversations a
    where a.id = c and a_permission(a.entite_id, 'dossiers.ecrire') and (a.user_id = auth.uid() or agent_voit_equipe(a.entite_id))
  );
$$;

drop policy if exists "lire les conversations de l'assistant" on agent_conversations;
create policy "lire les conversations de l'assistant" on agent_conversations for select to authenticated
  using (a_permission(entite_id, 'dossiers.ecrire') and (user_id = auth.uid() or agent_voit_equipe(entite_id)));

drop function if exists agent_droits_tenus(text[]);
alter table agent_conversations drop column if exists droits_requis;

commit;
