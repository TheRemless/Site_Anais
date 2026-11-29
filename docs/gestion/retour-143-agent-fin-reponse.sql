-- Retour en arrière de la migration 143. La fonction « agent » retombe sans erreur (appel ignoré) ; la pastille ne vient plus que de la visite.
begin;
do $$
begin
  if exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'agent_reponses_non_vues') then
    execute 'alter publication supabase_realtime drop table agent_reponses_non_vues';
  end if;
end
$$;
drop function if exists agent_reponse_vue(uuid);
drop function if exists assistant_signaler_fin(uuid, uuid, text);
drop table if exists agent_reponses_non_vues;
commit;
