-- Retour en arrière de la migration 136. L'écran retombe sur ses brouillons locaux (onglet seulement) et la fonction « whatsapp-envoi » sur
-- whatsapp_ranger_envoi à quatre arguments (migration 135) : tout marche, sans le partage entre appareils. Les brouillons en base sont perdus.
begin;
do $$
begin
  if exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'whatsapp_brouillons') then
    alter publication supabase_realtime drop table public.whatsapp_brouillons;
  end if;
end $$;
drop function if exists whatsapp_ranger_envoi(uuid, text, jsonb, uuid, uuid, uuid);
drop function if exists whatsapp_ranger_envoi(uuid, text, jsonb, uuid, uuid);
drop trigger if exists whatsapp_brouillons_proposition on whatsapp_propositions;
drop function if exists whatsapp_brouillons_suivre_proposition();
drop function if exists whatsapp_garder_brouillon(uuid, uuid, text, uuid, bigint);
drop function if exists whatsapp_garder_brouillon(uuid, uuid, text, uuid, timestamptz);
drop function if exists whatsapp_garder_brouillon(uuid, uuid, text, uuid);
drop table if exists whatsapp_brouillons;
commit;
