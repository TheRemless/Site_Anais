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
-- Purge (relecture du 29.11.2026, R371-06) : purger_whatsapp (migration 64, reprise telle quelle) efface aussi les événements de plus de
-- 30 jours, traités ou non. Reprise par le socle des notifications (lot L21) : voir docs/gestion/whatsapp.md, « Pour le système de
-- notifications ».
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

-- Purge : le corps de la migration 64, plus une ligne. Les droits de la fonction (service_role seulement) ne changent pas.
create or replace function purger_whatsapp(org uuid) returns table (message_id uuid, chemins text[]) language plpgsql security definer set search_path = public as $$
begin
  delete from whatsapp_evenements where (organisation_id = org or organisation_id is null)
    and ((traite_le is not null and recu_le < now() - interval '30 days') or recu_le < now() - interval '90 days');
  delete from whatsapp_messages w using whatsapp_conversations c
    where c.id = w.conversation_id and c.organisation_id = org and w.envoye_le < now() - interval '365 days';
  delete from whatsapp_conversations where organisation_id = org and coalesce(dernier_message_le, created_at) < now() - interval '365 days';
  -- R371-06 : la boîte des événements de notification ne grossit pas sans limite (30 jours, traités ou non).
  delete from notifications_evenements where organisation_id = org and cree_le < now() - interval '30 days';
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
