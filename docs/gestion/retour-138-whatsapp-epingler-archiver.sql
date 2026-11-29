-- Retour en arrière de la migration 138. L'écran relit sans les colonnes et cache Épingler, Archiver et le filtre « Archivées ».
begin;
drop trigger if exists whatsapp_desarchiver on whatsapp_messages;
drop function if exists whatsapp_desarchiver_au_message();
drop function if exists whatsapp_marquer(uuid, text, boolean);
alter table whatsapp_conversations drop column if exists archivee_le;
alter table whatsapp_conversations drop column if exists non_lu_manuel;
alter table whatsapp_conversations drop column if exists epinglee_le;
commit;
