-- Gestion : migration 135 (29.11.2026), un message écrit dans Gestion ne part qu'une fois (WA-01, champ de saisie libre).
-- À exécuter une seule fois, APRÈS la migration 100. Idempotente. Ne modifie aucune donnée existante.
-- Retour : retour-135-whatsapp-envoi-id.sql. Vérification : verif-whatsapp-envoi-id.mjs (Postgres en mémoire).
--
-- Avant, un envoi sans réponse préparée n'était protégé que par « même texte dans la dernière minute » : deux « ok » de suite étaient
-- refusés, et un double appui lent (plus d'une minute) repartait. L'écran donne maintenant à chaque message un identifiant d'envoi
-- (envoi_id, tiré dans le navigateur, gardé pour le renvoi), comme l'Assistant (migration 141, même vocabulaire).
-- 1. whatsapp_messages.envoi_id : posé sur le message rangé par la fonction « whatsapp-envoi » ; unique par conversation (index partiel).
--    Les messages d'avant et ceux reçus restent sans.
-- 2. whatsapp_ranger_envoi(org, tel, m, envoi) : sous le verrou de la conversation (« for update »), refuse « deja_recu » si ce message est
--    déjà rangé, sinon range par whatsapp_ranger et pose l'identifiant, dans la même transaction. Deux demandes simultanées : la seconde
--    attend le verrou puis voit la première. Clé de service seulement, comme whatsapp_ranger.
-- Un message retiré par « Pas parti » ou un refus sûr de Telnyx (whatsapp_retirer_envoi) libère son identifiant : le renvoi repart.
begin;

alter table whatsapp_messages add column if not exists envoi_id uuid;
create unique index if not exists whatsapp_messages_envoi_unique on whatsapp_messages (conversation_id, envoi_id) where envoi_id is not null;

create or replace function whatsapp_ranger_envoi(org uuid, tel text, m jsonb, envoi uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  conv uuid;
  deja uuid;
  r jsonb;
begin
  if envoi is null then
    raise exception 'sans_envoi_id' using errcode = '22023';
  end if;
  select id into conv from whatsapp_conversations where organisation_id = org and telephone = tel for update;
  if conv is not null then
    select id into deja from whatsapp_messages where conversation_id = conv and envoi_id = envoi limit 1;
    if deja is not null then
      return jsonb_build_object('conversation_id', conv, 'message_id', deja, 'nouveau', false, 'deja_recu', true);
    end if;
  end if;
  r := whatsapp_ranger(org, tel, null, m);
  if (r->>'nouveau')::boolean is true and r->>'message_id' is not null then
    update whatsapp_messages set envoi_id = envoi where id = (r->>'message_id')::uuid;
  end if;
  return r;
end
$$;
revoke all on function whatsapp_ranger_envoi(uuid, text, jsonb, uuid) from public, anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function whatsapp_ranger_envoi(uuid, text, jsonb, uuid) to service_role';
  end if;
end $$;

commit;
