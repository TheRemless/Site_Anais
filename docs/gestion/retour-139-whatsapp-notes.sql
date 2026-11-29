-- Retour en arrière de la migration 139 : l'écran cache les notes internes. Les notes écrites sont perdues.
begin;
do $$
begin
  if exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'whatsapp_notes') then
    alter publication supabase_realtime drop table public.whatsapp_notes;
  end if;
end $$;
drop trigger if exists whatsapp_notes_poser on whatsapp_notes;
drop function if exists whatsapp_notes_poser();
drop table if exists whatsapp_notes;
commit;
