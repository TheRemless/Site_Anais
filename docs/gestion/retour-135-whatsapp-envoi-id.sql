-- Retour en arrière de la migration 135. La fonction « whatsapp-envoi » retombe alors sur whatsapp_ranger et sur l'ancien garde-fou
-- (même texte dans la dernière minute) : tout marche, sans la protection par identifiant d'envoi.
begin;
-- Après la migration 136 : sa version à cinq arguments s'appuie sur celle-ci, elle part avec (jouer d'abord retour-136).
drop function if exists whatsapp_ranger_envoi(uuid, text, jsonb, uuid, uuid, uuid);
drop function if exists whatsapp_ranger_envoi(uuid, text, jsonb, uuid, uuid);
drop function if exists whatsapp_ranger_envoi(uuid, text, jsonb, uuid);
drop index if exists whatsapp_messages_envoi_unique;
alter table whatsapp_messages drop column if exists envoi_id;
commit;
