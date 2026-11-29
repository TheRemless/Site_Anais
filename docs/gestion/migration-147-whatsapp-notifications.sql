-- Gestion : migration 147 (29.11.2026), point de passage unique des notifications WhatsApp côté serveur (vague 2, décision du 29.11.2026).
-- À exécuter une seule fois, APRÈS la migration 146. Idempotente. N'envoie rien, ne rallume aucun push.
-- Retour : retour-147-whatsapp-notifications.sql. Vérification : verif-whatsapp-notifications.mjs (Postgres en mémoire).
--
-- Le système de notifications de tout l'outil sera conçu à part (session socle). Il trouvera ici, en un seul endroit, les trois événements
-- de WhatsApp, déjà écrits par la base au moment où ils se produisent :
--   whatsapp.message_recu            un message du client est rangé (déclencheur sur whatsapp_messages, sens « entrant ») ;
--   whatsapp.conversation_attribuee  une conversation change de personne (whatsapp_attribuer, migration 148) ;
--   whatsapp.envoi_echoue            un envoi depuis Gestion passe en échec (déclencheur sur statut_envoi).
-- notifications_evenements est une boîte d'envoi (« outbox ») : une ligne par événement, traite_le vide tant que le futur système ne l'a pas
-- prise. Aucun texte de message n'y est copié (seulement des identifiants et le type) : la préférence par personne et le contenu à montrer
-- se décideront au moment de notifier, avec les droits de chacun. Seule la clé de service lit et écrit cette table.
-- Une seule fonction écrit : whatsapp_signaler. Toute nouvelle source d'événement WhatsApp passe par elle.
begin;

create table if not exists notifications_evenements (
  id bigint generated always as identity primary key,
  type text not null check (type in ('whatsapp.message_recu', 'whatsapp.conversation_attribuee', 'whatsapp.envoi_echoue')),
  organisation_id uuid not null,
  conversation_id uuid,
  message_id uuid,
  details jsonb not null default '{}'::jsonb,
  cree_le timestamptz not null default now(),
  traite_le timestamptz
);
create index if not exists notifications_evenements_a_traiter on notifications_evenements (cree_le) where traite_le is null;
alter table notifications_evenements enable row level security;
revoke all on notifications_evenements from public, anon, authenticated;

create or replace function whatsapp_signaler(p_type text, p_org uuid, p_conversation uuid, p_message uuid, p_details jsonb default '{}'::jsonb) returns void
language sql security definer set search_path = public, pg_temp as $$
  insert into notifications_evenements (type, organisation_id, conversation_id, message_id, details)
  select p_type, p_org, p_conversation, p_message, coalesce(p_details, '{}'::jsonb)
  where p_org is not null
$$;
revoke all on function whatsapp_signaler(text, uuid, uuid, uuid, jsonb) from public, anon, authenticated;

create or replace function whatsapp_signaler_message() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare org uuid;
begin
  select organisation_id into org from whatsapp_conversations where id = new.conversation_id;
  if tg_op = 'INSERT' and new.sens = 'entrant' then
    perform whatsapp_signaler('whatsapp.message_recu', org, new.conversation_id, new.id, jsonb_build_object('type', new.type));
  elsif tg_op = 'UPDATE' and new.statut_envoi = 'echec' and old.statut_envoi is distinct from 'echec' and new.sens = 'sortant' then
    perform whatsapp_signaler('whatsapp.envoi_echoue', org, new.conversation_id, new.id, jsonb_build_object('origine', new.origine, 'erreur', new.erreur_envoi));
  end if;
  return new;
end
$$;
revoke all on function whatsapp_signaler_message() from public, anon, authenticated;
drop trigger if exists whatsapp_signaler_recu on whatsapp_messages;
create trigger whatsapp_signaler_recu after insert on whatsapp_messages for each row execute function whatsapp_signaler_message();
drop trigger if exists whatsapp_signaler_echec on whatsapp_messages;
create trigger whatsapp_signaler_echec after update of statut_envoi on whatsapp_messages for each row execute function whatsapp_signaler_message();

commit;
