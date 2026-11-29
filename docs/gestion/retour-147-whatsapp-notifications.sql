-- Retour en arrière de la migration 147. À jouer APRÈS retour-148 (whatsapp_attribuer appelle whatsapp_signaler). Les événements gardés sont perdus.
begin;
drop trigger if exists whatsapp_signaler_recu on whatsapp_messages;
drop trigger if exists whatsapp_signaler_echec on whatsapp_messages;
drop function if exists whatsapp_signaler_message();
drop function if exists whatsapp_signaler(text, uuid, uuid, uuid, jsonb);
drop table if exists notifications_evenements;
commit;
