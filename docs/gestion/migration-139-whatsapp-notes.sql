-- Gestion : migration 139 (29.11.2026), notes internes dans une conversation WhatsApp (lot C, point 4, vague 2).
-- À exécuter une seule fois, APRÈS la migration 138. Idempotente. Ne modifie aucune donnée existante.
-- Retour : retour-139-whatsapp-notes.sql. Vérification : verif-whatsapp-notes.mjs (Postgres en mémoire).
--
-- Une note est écrite par l'équipe pour l'équipe, à côté des messages, et n'en est jamais un :
--   - table à part (whatsapp_notes) : rien ne l'envoie (whatsapp-envoi ne lit que le texte de la demande), et ni l'IA (tri, réponse préparée,
--     résumé, Assistant) ni un export vers le client ne lisent cette table : ils lisent whatsapp_messages ;
--   - lue par qui lit la conversation (whatsapp_lit), écrite par qui peut la ranger (whatsapp_ecrit), en son nom seulement ; effacée par son
--     auteur seulement ; jamais modifiée (une note se refait) ;
--   - le nom de l'auteur est relevé à l'écriture (profils.nom, sinon le début de l'adresse) : la note reste lisible si le compte change.
-- Temps réel : la table entre dans la publication supabase_realtime (la RLS choisit qui est prévenu).
begin;

create table if not exists whatsapp_notes (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null,
  conversation_id uuid not null references whatsapp_conversations (id) on delete cascade,
  auteur uuid default auth.uid() references auth.users (id) on delete set null,
  auteur_nom text,
  texte text not null check (length(btrim(texte)) between 1 and 2000),
  cree_le timestamptz not null default now()
);
create index if not exists whatsapp_notes_conversation on whatsapp_notes (conversation_id, cree_le);
alter table whatsapp_notes enable row level security;

drop policy if exists "lire les notes WhatsApp" on whatsapp_notes;
create policy "lire les notes WhatsApp" on whatsapp_notes for select to authenticated
  using (exists (select 1 from whatsapp_conversations c where c.id = conversation_id and c.organisation_id = whatsapp_notes.organisation_id and whatsapp_lit(c.entite_id, c.organisation_id)));
drop policy if exists "écrire une note WhatsApp" on whatsapp_notes;
create policy "écrire une note WhatsApp" on whatsapp_notes for insert to authenticated
  with check (auteur = auth.uid() and exists (select 1 from whatsapp_conversations c where c.id = conversation_id and c.organisation_id = whatsapp_notes.organisation_id and whatsapp_ecrit(c.entite_id, c.organisation_id)));
drop policy if exists "effacer sa note WhatsApp" on whatsapp_notes;
create policy "effacer sa note WhatsApp" on whatsapp_notes for delete to authenticated
  using (auteur = auth.uid() and exists (select 1 from whatsapp_conversations c where c.id = conversation_id and whatsapp_ecrit(c.entite_id, c.organisation_id)));
revoke all on whatsapp_notes from public, anon, authenticated;
grant select, insert, delete on whatsapp_notes to authenticated;
-- Temps réel : « replica identity default » (jamais « full ») : un effacement n'annonce que l'identifiant de la note.

-- L'auteur, la date et le nom sont posés par la base, jamais par l'écran.
create or replace function whatsapp_notes_poser() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  new.auteur := auth.uid();
  new.cree_le := now();
  new.texte := btrim(new.texte);
  select coalesce(nullif(btrim(p.nom), ''), split_part(coalesce(p.email, ''), '@', 1)) into new.auteur_nom from profils p where p.user_id = new.auteur;
  return new;
end
$$;
revoke all on function whatsapp_notes_poser() from public, anon, authenticated;
drop trigger if exists whatsapp_notes_poser on whatsapp_notes;
create trigger whatsapp_notes_poser before insert on whatsapp_notes for each row execute function whatsapp_notes_poser();

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
    and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'whatsapp_notes') then
    alter publication supabase_realtime add table public.whatsapp_notes;
  end if;
end $$;

commit;
