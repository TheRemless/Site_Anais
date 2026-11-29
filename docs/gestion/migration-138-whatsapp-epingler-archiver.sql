-- Gestion : migration 138 (29.11.2026), épingler, archiver et marquer non lue une conversation WhatsApp (lot C, point 3, vague 2).
-- À exécuter une seule fois, APRÈS la migration 136. Idempotente. Ne modifie aucune donnée existante.
-- Retour : retour-138-whatsapp-epingler-archiver.sql. Vérification : verif-whatsapp-epingler.mjs (Postgres en mémoire).
--
-- 1. whatsapp_conversations.epinglee_le et archivee_le : partagées par l'équipe (une boîte commune). Épinglée : en tête de liste. Archivée :
--    sortie de « Toutes » et « À faire », visible sous « Archivées ».
-- 2. whatsapp_marquer(conversation, quoi, oui) : « epingler », « archiver » ou « non_lu ». Seulement qui peut ranger la conversation
--    (whatsapp_ecrit, même droit que changer son entreprise ou son nom) ; verrou de la ligne. « non_lu » pose non_lu_manuel (la pastille
--    revient chez tous) ; à faux, il l'enlève et remet non_lus à zéro. Le compteur non_lus n'est jamais monté à la main : le garde-fou de
--    whatsapp_reclasser (« les non-lus ne remontent jamais ») reste entier. Aucune autre colonne ne bouge. Les colonnes ne sont pas ouvertes
--    à l'écriture directe (droits par colonne de la migration 59) : seule cette fonction les écrit.
-- 3. Un message reçu sort la conversation des archives (rien ne se perd dans « Archivées »). Le déclencheur ne touche pas l'épingle.
-- Les autres le voient en direct : whatsapp_conversations est déjà dans la publication Realtime (migration 58).
begin;

alter table whatsapp_conversations add column if not exists epinglee_le timestamptz;
alter table whatsapp_conversations add column if not exists archivee_le timestamptz;
alter table whatsapp_conversations add column if not exists non_lu_manuel boolean not null default false;

create or replace function whatsapp_marquer(p_conversation uuid, p_quoi text, p_oui boolean default true) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  c whatsapp_conversations%rowtype;
begin
  if auth.uid() is null then
    raise exception 'non_connecte' using errcode = '42501';
  end if;
  if p_quoi not in ('epingler', 'archiver', 'non_lu') then
    raise exception 'action_inconnue' using errcode = '22023';
  end if;
  select * into c from whatsapp_conversations where id = p_conversation for update;
  if c.id is null or not whatsapp_ecrit(c.entite_id, c.organisation_id) then
    raise exception 'droit_manquant' using errcode = '42501';
  end if;
  if p_quoi = 'epingler' then
    update whatsapp_conversations set epinglee_le = case when p_oui then coalesce(epinglee_le, now()) else null end where id = c.id;
  elsif p_quoi = 'archiver' then
    update whatsapp_conversations set archivee_le = case when p_oui then coalesce(archivee_le, now()) else null end where id = c.id;
  else
    update whatsapp_conversations set non_lu_manuel = p_oui, non_lus = case when p_oui then non_lus else 0 end where id = c.id;
  end if;
  select * into c from whatsapp_conversations where id = p_conversation;
  return jsonb_build_object('id', c.id, 'epinglee_le', c.epinglee_le, 'archivee_le', c.archivee_le, 'non_lus', c.non_lus, 'non_lu_manuel', c.non_lu_manuel);
end
$$;
revoke all on function whatsapp_marquer(uuid, text, boolean) from public, anon;
grant execute on function whatsapp_marquer(uuid, text, boolean) to authenticated;

create or replace function whatsapp_desarchiver_au_message() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.sens = 'entrant' then
    update whatsapp_conversations set archivee_le = null where id = new.conversation_id and archivee_le is not null;
  end if;
  return new;
end
$$;
revoke all on function whatsapp_desarchiver_au_message() from public, anon, authenticated;
drop trigger if exists whatsapp_desarchiver on whatsapp_messages;
create trigger whatsapp_desarchiver after insert on whatsapp_messages for each row execute function whatsapp_desarchiver_au_message();

commit;
