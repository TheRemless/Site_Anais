-- Retour en arrière de la migration 148 : l'écran cache l'attribution. Le journal des attributions est perdu.
begin;
drop function if exists whatsapp_attribuer(uuid, uuid);
drop function if exists whatsapp_equipe();
drop function if exists whatsapp_lit_pour(uuid, uuid);
drop table if exists whatsapp_attributions;
drop index if exists whatsapp_conversations_assigne;
alter table whatsapp_conversations drop column if exists assigne_le;
alter table whatsapp_conversations drop column if exists assigne_a;
commit;
