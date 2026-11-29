-- Retour en arrière de la migration 147. À jouer APRÈS retour-148 (whatsapp_attribuer appelle whatsapp_signaler). Les événements gardés sont perdus.
begin;
drop trigger if exists whatsapp_signaler_recu on whatsapp_messages;
drop trigger if exists whatsapp_signaler_echec on whatsapp_messages;
drop function if exists whatsapp_signaler_message();
drop function if exists whatsapp_signaler(text, uuid, uuid, uuid, jsonb);
drop table if exists notifications_evenements;
-- purger_whatsapp de la migration 64, telle quelle (sans la purge des événements, dont la table n'existe plus).
create or replace function purger_whatsapp(org uuid) returns table (message_id uuid, chemins text[]) language plpgsql security definer set search_path = public as $$
begin
  delete from whatsapp_evenements where (organisation_id = org or organisation_id is null)
    and ((traite_le is not null and recu_le < now() - interval '30 days') or recu_le < now() - interval '90 days');
  delete from whatsapp_messages w using whatsapp_conversations c
    where c.id = w.conversation_id and c.organisation_id = org and w.envoye_le < now() - interval '365 days';
  delete from whatsapp_conversations where organisation_id = org and coalesce(dernier_message_le, created_at) < now() - interval '365 days';
  update whatsapp_reglages set purge_le = now() where organisation_id = org;
  return query
    select w.id, array(select x->>'chemin' from jsonb_array_elements(w.medias) x where x->>'statut' = 'copie' and x->>'chemin' is not null)
    from whatsapp_messages w join whatsapp_conversations c on c.id = w.conversation_id
    where c.organisation_id = org and w.envoye_le < now() - interval '90 days'
      and exists (select 1 from jsonb_array_elements(w.medias) x where x->>'statut' = 'copie')
    limit 200;
end
$$;
commit;
