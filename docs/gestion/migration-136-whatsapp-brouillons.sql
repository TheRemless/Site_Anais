-- Gestion : migration 136 (29.11.2026), le brouillon d'un message WhatsApp suit la personne sur ses appareils (vague 2, complément du 29.11).
-- À exécuter une seule fois, APRÈS la migration 135. Idempotente. Ne modifie aucune donnée existante.
-- Retour : retour-136-whatsapp-brouillons.sql. Vérification : verif-whatsapp-brouillons.mjs (Postgres en mémoire, deux personnes).
--
-- Même vocabulaire que l'Assistant (agent_brouillons) : une personne, une conversation. Le brouillon n'est jamais visible d'un collègue.
-- 1. whatsapp_brouillons : le texte en cours dans le champ de saisie d'une conversation, par personne. proposition_id renseigné : c'est une
--    réponse préparée retouchée (badge et avertissements gardés). Une ligne par personne, conversation et proposition (ou message libre).
--    maj_le est posé par la base : c'est lui qui départage deux appareils. frappe_le est l'heure de la frappe, sur l'horloge de la base (relecture du
--    29.11.2026, R371-10) : une version tapée avant celle qui est en base (appareil revenu en ligne après une frappe hors connexion) est
--    refusée, l'appareil garde son texte et le propose au lieu d'écraser le plus récent.
-- 2. RLS : lecture, écriture et effacement par la personne seule (user_id = auth.uid()), et seulement sur une conversation qu'elle lit encore
--    (whatsapp_lit). Perdre le droit de lire la conversation rend ses brouillons invisibles.
-- 3. whatsapp_garder_brouillon(conversation, proposition, texte, envoi, frappe_il_y_a_ms) : enregistre (ou efface si le texte est vide) et
--    rend maj_le. Contrôle le droit de lire la conversation et que la proposition est bien de cette conversation. Une frappe plus ancienne
--    que celle de la version en base est refusée (« plus_recent », avec la version gardée). L'appareil envoie l'âge de sa frappe (mesuré sur
--    sa seule horloge), la base en tire l'heure sur la sienne : un appareil dont l'horloge retarde ou avance n'est ni bloqué ni prioritaire
--    (revue de code du 29.11.2026). Un âge négatif compte pour zéro.
-- 4. Une proposition traitée, ignorée ou remplacée emporte ses brouillons (déclencheur), sur tous les appareils.
-- 5. whatsapp_ranger_envoi(org, tel, m, envoi, auteur, proposition) : comme la 135, et dans la même transaction efface le brouillon de
--    l'auteur pour ce qui vient de partir, et lui seul : le message libre (proposition nulle) ou la réponse préparée envoyée (relecture du
--    29.11.2026, R371-11 : une réponse préparée retouchée reste quand un message libre part, et inversement). Clé de service seulement.
--    La version à quatre arguments reste (fonction déjà déployée qui ne la connaît pas).
-- 6. Temps réel : la table entre dans la publication supabase_realtime ; Realtime applique la RLS, seul le propriétaire est prévenu.
begin;

create table if not exists whatsapp_brouillons (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  organisation_id uuid not null,
  conversation_id uuid not null references whatsapp_conversations (id) on delete cascade,
  proposition_id uuid references whatsapp_propositions (id) on delete cascade,
  texte text not null check (length(texte) between 1 and 8000),
  envoi_id uuid,
  maj_le timestamptz not null default now(),
  frappe_le timestamptz
);
alter table whatsapp_brouillons add column if not exists frappe_le timestamptz;
create unique index if not exists whatsapp_brouillons_unique on whatsapp_brouillons (user_id, conversation_id, coalesce(proposition_id, '00000000-0000-0000-0000-000000000000'::uuid));
create index if not exists whatsapp_brouillons_proposition on whatsapp_brouillons (proposition_id) where proposition_id is not null;
alter table whatsapp_brouillons enable row level security;

drop policy if exists "lire ses brouillons WhatsApp" on whatsapp_brouillons;
create policy "lire ses brouillons WhatsApp" on whatsapp_brouillons for select to authenticated
  using (user_id = auth.uid() and exists (select 1 from whatsapp_conversations c where c.id = conversation_id and whatsapp_lit(c.entite_id, c.organisation_id)));
drop policy if exists "effacer ses brouillons WhatsApp" on whatsapp_brouillons;
create policy "effacer ses brouillons WhatsApp" on whatsapp_brouillons for delete to authenticated
  using (user_id = auth.uid());
-- Écriture par whatsapp_garder_brouillon seulement (aucune politique d'insertion ni de mise à jour).
revoke all on whatsapp_brouillons from public, anon, authenticated;
grant select, delete on whatsapp_brouillons to authenticated;
-- Temps réel : la table garde « replica identity default » (jamais « full ») : un effacement n'annonce que l'identifiant de la ligne.

-- Les premières versions de cette migration avaient quatre arguments, puis l'heure de frappe de l'appareil : retirées, pour qu'un appel
-- sans l'âge de la frappe trouve celle-ci.
drop function if exists whatsapp_garder_brouillon(uuid, uuid, text, uuid);
drop function if exists whatsapp_garder_brouillon(uuid, uuid, text, uuid, timestamptz);
create or replace function whatsapp_garder_brouillon(p_conversation uuid, p_proposition uuid, p_texte text, p_envoi uuid default null, p_frappe_il_y_a_ms bigint default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  moi uuid := auth.uid();
  conv whatsapp_conversations%rowtype;
  t text := left(coalesce(p_texte, ''), 8000);
  r whatsapp_brouillons%rowtype;
  avant whatsapp_brouillons%rowtype;
  vide constant uuid := '00000000-0000-0000-0000-000000000000';
  frappe timestamptz := clock_timestamp() - make_interval(secs => greatest(coalesce(p_frappe_il_y_a_ms, 0), 0) / 1000.0);
begin
  if moi is null then
    raise exception 'non_connecte' using errcode = '42501';
  end if;
  select * into conv from whatsapp_conversations where id = p_conversation;
  if conv.id is null or not whatsapp_lit(conv.entite_id, conv.organisation_id) then
    raise exception 'droit_manquant' using errcode = '42501';
  end if;
  if p_proposition is not null and not exists (select 1 from whatsapp_propositions where id = p_proposition and conversation_id = p_conversation) then
    raise exception 'proposition_inconnue' using errcode = '22023';
  end if;
  -- R371-10 : la version en base a été tapée après celle-ci (autre appareil) : rien n'est écrasé, l'appareil reçoit la version gardée.
  select * into avant from whatsapp_brouillons
    where user_id = moi and conversation_id = p_conversation and coalesce(proposition_id, vide) = coalesce(p_proposition, vide) for update;
  if avant.id is not null and avant.frappe_le is not null and avant.frappe_le > frappe then
    return jsonb_build_object('efface', false, 'refuse', 'plus_recent', 'id', avant.id, 'texte', avant.texte, 'envoi_id', avant.envoi_id, 'maj_le', avant.maj_le);
  end if;
  if btrim(t) = '' then
    delete from whatsapp_brouillons where user_id = moi and conversation_id = p_conversation and coalesce(proposition_id, vide) = coalesce(p_proposition, vide);
    return jsonb_build_object('efface', true, 'maj_le', now());
  end if;
  insert into whatsapp_brouillons (user_id, organisation_id, conversation_id, proposition_id, texte, envoi_id, maj_le, frappe_le)
    values (moi, conv.organisation_id, p_conversation, p_proposition, t, p_envoi, clock_timestamp(), frappe)
  on conflict (user_id, conversation_id, coalesce(proposition_id, '00000000-0000-0000-0000-000000000000'::uuid))
    do update set texte = excluded.texte, envoi_id = excluded.envoi_id, maj_le = excluded.maj_le, frappe_le = excluded.frappe_le
  returning * into r;
  return jsonb_build_object('efface', false, 'id', r.id, 'maj_le', r.maj_le);
end
$$;
revoke all on function whatsapp_garder_brouillon(uuid, uuid, text, uuid, bigint) from public, anon;
grant execute on function whatsapp_garder_brouillon(uuid, uuid, text, uuid, bigint) to authenticated;

-- Une proposition qui n'est plus à faire (traitée, ignorée, remplacée, échec) emporte ses brouillons. « envoi » les garde : un refus sûr
-- remet la proposition à faire et le texte doit encore être là.
create or replace function whatsapp_brouillons_suivre_proposition() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.statut not in ('a_faire', 'envoi') and old.statut is distinct from new.statut then
    delete from whatsapp_brouillons where proposition_id = new.id;
  end if;
  return new;
end
$$;
revoke all on function whatsapp_brouillons_suivre_proposition() from public, anon, authenticated;
drop trigger if exists whatsapp_brouillons_proposition on whatsapp_propositions;
create trigger whatsapp_brouillons_proposition after update of statut on whatsapp_propositions
  for each row execute function whatsapp_brouillons_suivre_proposition();

-- Une première version de cette migration avait cinq arguments : retirée, pour qu'un appel à cinq arguments nommés trouve celle-ci.
drop function if exists whatsapp_ranger_envoi(uuid, text, jsonb, uuid, uuid);
create or replace function whatsapp_ranger_envoi(org uuid, tel text, m jsonb, envoi uuid, auteur uuid, proposition uuid default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  r jsonb;
begin
  r := whatsapp_ranger_envoi(org, tel, m, envoi);
  -- Rangé (ou déjà rangé par un premier appui) : le brouillon de ce qui part n'a plus lieu d'être, sur aucun appareil de l'auteur.
  if auteur is not null and r->>'conversation_id' is not null then
    delete from whatsapp_brouillons where user_id = auteur and conversation_id = (r->>'conversation_id')::uuid
      and proposition_id is not distinct from proposition;
  end if;
  return r;
end
$$;
revoke all on function whatsapp_ranger_envoi(uuid, text, jsonb, uuid, uuid, uuid) from public, anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function whatsapp_ranger_envoi(uuid, text, jsonb, uuid, uuid, uuid) to service_role';
  end if;
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
    and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'whatsapp_brouillons') then
    alter publication supabase_realtime add table public.whatsapp_brouillons;
  end if;
end $$;

commit;
