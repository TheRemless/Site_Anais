-- Gestion : migration 142 (29.11.2026), le brouillon de l'Assistant suit la personne sur ses appareils (décision de Jérémy, vague 2).
-- À exécuter une seule fois, APRÈS les migrations 133 et 141. Idempotente. Ne modifie aucune donnée existante.
-- Retour : retour-142-agent-brouillons.sql. Vérification : verif-agent-brouillons.mjs (Postgres en mémoire).
--
-- 1. agent_brouillons : un brouillon par personne, par entreprise et par conversation (conversation vide = conversation pas encore créée).
--    Lu et écrit par sa seule personne (RLS user_id = auth.uid()), jamais par un collègue, même administrateur, même en équipe (133).
--    Supprimé avec la conversation ou l'entreprise (on delete cascade). Les pièces jointes restent sur l'appareil : seul le texte est gardé.
-- 2. garder_agent_brouillon(entite, conversation, texte, pieces, frappe_il_y_a_ms) : enregistre (upsert) ou vide (texte vide) et rend maj_le,
--    l'heure du serveur. Même règle que WhatsApp (migration 136, R371-10 et revue de code du 29.11.2026) : l'appareil envoie l'âge de sa
--    frappe, mesuré sur sa seule horloge, et la base en tire l'heure de la frappe sur la sienne (frappe_le). Une horloge d'appareil en avance
--    ou en retard n'est ni bloquée ni prioritaire. Une version tapée avant celle qui est en base (appareil revenu en ligne après une frappe
--    hors connexion) est refusée (« plus_recent », avec la version gardée) ; l'appareil garde son texte et le propose. Un âge négatif compte
--    pour zéro.
-- 3. Un brouillon vidé ou envoyé laisse une ligne au texte vide (une trace) avec l'heure de ce geste : une version tapée avant, arrivée après
--    (écriture en vol, appareil revenu en ligne), est refusée et ne fait pas revenir le texte parti. L'écran ne montre jamais une trace
--    (store-supabase.mjs ne lit que les textes non vides). Les traces de plus de 30 jours sont effacées à l'écriture suivante.
-- 4. prendre_agent_conversation_envoi (141) pose cette trace (agent_brouillon_parti) sur le brouillon de la conversation, et sur celui d'une
--    conversation neuve encore sans message, dans la même transaction que la prise : un second appareil ne garde pas un texte parti.
-- 5. Le direct (supabase_realtime) porte la table : le second appareil voit le brouillon arriver. RLS : chacun ne reçoit que les siens.
begin;

create table if not exists agent_brouillons (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid(),
  entite_id uuid not null references entites (id) on delete cascade,
  conversation_id uuid references agent_conversations (id) on delete cascade,
  -- Texte vide : la trace d'un brouillon vidé ou envoyé (point 3).
  texte text not null check (length(texte) <= 8000),
  -- Le nombre de pièces jointes choisies sur l'appareil (elles y restent) : l'autre appareil le dit, sans les fichiers.
  pieces smallint not null default 0 check (pieces between 0 and 20),
  maj_le timestamptz not null default now(),
  frappe_le timestamptz
);
alter table agent_brouillons add column if not exists frappe_le timestamptz;
-- Une première version refusait un texte vide : la trace en a besoin.
alter table agent_brouillons drop constraint if exists agent_brouillons_texte_check;
alter table agent_brouillons add constraint agent_brouillons_texte_check check (length(texte) <= 8000);
create unique index if not exists agent_brouillons_cle on agent_brouillons (user_id, entite_id, coalesce(conversation_id, '00000000-0000-0000-0000-000000000000'::uuid));
alter table agent_brouillons enable row level security;
revoke all on agent_brouillons from public, anon;
grant select, delete on agent_brouillons to authenticated;

drop policy if exists "brouillon a soi" on agent_brouillons;
create policy "brouillon a soi" on agent_brouillons for select to authenticated using (user_id = auth.uid());
drop policy if exists "brouillon efface par soi" on agent_brouillons;
create policy "brouillon efface par soi" on agent_brouillons for delete to authenticated using (user_id = auth.uid());

-- L'écriture passe par la fonction : l'entreprise et la conversation doivent être lisibles par la personne (RLS des tables appelées).
-- Les premières versions avaient quatre arguments, puis l'heure de frappe de l'appareil : retirées, pour qu'un appel sans l'âge de la
-- frappe trouve celle-ci.
drop function if exists garder_agent_brouillon(uuid, uuid, text, integer);
drop function if exists garder_agent_brouillon(uuid, uuid, text, integer, timestamptz);
create or replace function garder_agent_brouillon(p_entite uuid, p_conversation uuid, p_texte text, p_pieces integer default 0, p_frappe_il_y_a_ms bigint default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  moi uuid := auth.uid();
  t text := left(coalesce(p_texte, ''), 8000);
  frappe timestamptz := clock_timestamp() - make_interval(secs => greatest(coalesce(p_frappe_il_y_a_ms, 0), 0) / 1000.0);
  avant agent_brouillons%rowtype;
  quand timestamptz;
begin
  if moi is null then raise exception 'Connexion requise' using errcode = '42501'; end if;
  if not a_permission(p_entite, 'dossiers.ecrire') then raise exception 'Entreprise non permise' using errcode = '42501'; end if;
  if p_conversation is not null and not agent_ma_conversation(p_conversation) then
    return jsonb_build_object('ok', false, 'raison', 'introuvable');
  end if;
  if p_conversation is not null and not exists (select 1 from agent_conversations where id = p_conversation and entite_id = p_entite) then
    return jsonb_build_object('ok', false, 'raison', 'introuvable');
  end if;
  select * into avant from agent_brouillons
    where user_id = moi and entite_id = p_entite and conversation_id is not distinct from p_conversation for update;
  -- La version en base (texte, ou trace d'un brouillon vidé ou envoyé) a été tapée après celle-ci : rien n'est écrasé, l'appareil reçoit
  -- la version gardée (texte vide pour une trace).
  if avant.id is not null and avant.frappe_le is not null and avant.frappe_le > frappe then
    return jsonb_build_object('ok', false, 'refuse', 'plus_recent', 'texte', avant.texte, 'pieces', avant.pieces, 'maj_le', avant.maj_le);
  end if;
  if btrim(t) = '' then t := ''; end if;
  insert into agent_brouillons (user_id, entite_id, conversation_id, texte, pieces, maj_le, frappe_le)
  values (moi, p_entite, p_conversation, t, case when t = '' then 0 else least(greatest(coalesce(p_pieces, 0), 0), 20) end, clock_timestamp(), frappe)
  on conflict (user_id, entite_id, coalesce(conversation_id, '00000000-0000-0000-0000-000000000000'::uuid))
  do update set texte = excluded.texte, pieces = excluded.pieces, maj_le = excluded.maj_le, frappe_le = excluded.frappe_le
  returning maj_le into quand;
  delete from agent_brouillons where user_id = moi and texte = '' and maj_le < now() - interval '30 days';
  return case when t = '' then jsonb_build_object('ok', true, 'maj_le', quand, 'vide', true) else jsonb_build_object('ok', true, 'maj_le', quand) end;
end
$$;
revoke all on function garder_agent_brouillon(uuid, uuid, text, integer, bigint) from public, anon;
grant execute on function garder_agent_brouillon(uuid, uuid, text, integer, bigint) to authenticated;

-- La trace de l'envoi (point 4), à l'heure du serveur : le brouillon de la conversation de la personne, et celui de sa conversation neuve
-- si la conversation n'a encore aucun message. N'agit que pour la personne connectée et sur une conversation qu'elle tient.
create or replace function agent_brouillon_parti(p_conversation uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  moi uuid := auth.uid();
  e uuid;
begin
  if moi is null or p_conversation is null or not agent_ma_conversation(p_conversation) then return; end if;
  select entite_id into e from agent_conversations where id = p_conversation;
  if e is null then return; end if;
  insert into agent_brouillons (user_id, entite_id, conversation_id, texte, pieces, maj_le, frappe_le)
  values (moi, e, p_conversation, '', 0, clock_timestamp(), clock_timestamp())
  on conflict (user_id, entite_id, coalesce(conversation_id, '00000000-0000-0000-0000-000000000000'::uuid))
  do update set texte = '', pieces = 0, maj_le = excluded.maj_le, frappe_le = excluded.frappe_le;
  if not exists (select 1 from agent_messages where conversation_id = p_conversation) then
    update agent_brouillons set texte = '', pieces = 0, maj_le = clock_timestamp(), frappe_le = clock_timestamp()
      where user_id = moi and entite_id = e and conversation_id is null and texte <> '';
  end if;
end
$$;
revoke all on function agent_brouillon_parti(uuid) from public, anon;
grant execute on function agent_brouillon_parti(uuid) to authenticated;

-- 141, plus : le brouillon part avec l'envoi, sous la même prise (une trace, point 3).
create or replace function prendre_agent_conversation_envoi(p_conversation uuid, p_envoi uuid) returns jsonb language plpgsql security invoker set search_path = public as $$
declare
  c record;
  j uuid := gen_random_uuid();
begin
  select id, entite_id, reponse_par, reponse_le into c from agent_conversations where id = p_conversation for update;
  if not found then
    return jsonb_build_object('ok', false, 'raison', 'introuvable');
  end if;
  if p_envoi is not null and exists (select 1 from agent_messages where conversation_id = p_conversation and envoi_id = p_envoi) then
    return jsonb_build_object('ok', false, 'raison', 'deja_recu');
  end if;
  if c.reponse_le is not null and c.reponse_le > now() - interval '3 minutes' then
    return jsonb_build_object('ok', false, 'raison', 'occupee', 'par', c.reponse_par, 'depuis', c.reponse_le);
  end if;
  perform set_config('gestion.agent_verrou', '1', true);
  update agent_conversations set reponse_par = auth.uid(), reponse_le = now(), reponse_jeton = j where id = p_conversation;
  perform set_config('gestion.agent_verrou', '', true);
  perform agent_brouillon_parti(p_conversation);
  return jsonb_build_object('ok', true, 'jeton', j);
end
$$;
revoke all on function prendre_agent_conversation_envoi(uuid, uuid) from public, anon;
grant execute on function prendre_agent_conversation_envoi(uuid, uuid) to authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'agent_brouillons') then
    execute 'alter publication supabase_realtime add table agent_brouillons';
  end if;
end
$$;

commit;
