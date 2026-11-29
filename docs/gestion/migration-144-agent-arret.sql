-- Gestion : migration 144 (29.11.2026), « Arrêter » et « Réessayer » une réponse de l'Assistant (audit produit AS-05, vague 2).
-- À exécuter une seule fois, APRÈS les migrations 133 et 140. Idempotente. Ne modifie aucune donnée existante.
-- Retour : retour-144-agent-arret.sql. Vérification : verif-agent-brouillons.mjs (Postgres en mémoire).
--
-- La réponse tourne côté serveur même si l'écran part (vague 1) : couper le flux ne l'arrête pas. La personne qui l'a demandée pose un arrêt
-- sur le jeton de la réponse en cours ; la fonction « agent » le lit entre deux morceaux et s'arrête proprement (conversation rendue, fin
-- signalée « arret »). Un arrêt ne vaut que pour ce jeton : la réponse suivante n'en hérite pas.
-- 1. agent_arrets : un arrêt par jeton. Lu par sa personne (RLS), écrit seulement par arreter_agent_reponse.
-- 2. arreter_agent_reponse(conversation) : seulement par la personne dont la réponse est en cours (reponse_par = auth.uid()).
-- 3. reessayer_agent_reponse(conversation) : la dernière réponse est remplacée (décision de Jérémy du 29.11.2026). Les messages après le
--    dernier message de la personne sont effacés et ses cartes encore proposées sont écartées ; la fonction « agent » refait ensuite la
--    réponse depuis ce message (comme « Relancer »). Appelée sous la prise de cette nouvelle réponse (jeton), par la propriétaire de la
--    conversation seulement : rien n'est effacé si la réponse ne peut pas repartir. Refusé si une carte de cette réponse est validée ou en
--    cours de validation : un dossier déjà créé ne perd jamais la conversation qui l'explique.
begin;

create table if not exists agent_arrets (
  jeton uuid primary key,
  conversation_id uuid not null references agent_conversations (id) on delete cascade,
  demande_par uuid not null,
  demande_le timestamptz not null default now()
);
alter table agent_arrets enable row level security;
revoke all on agent_arrets from public, anon;
grant select on agent_arrets to authenticated;
drop policy if exists "arret a soi" on agent_arrets;
create policy "arret a soi" on agent_arrets for select to authenticated using (demande_par = auth.uid());

create or replace function arreter_agent_reponse(p_conversation uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  c record;
begin
  if auth.uid() is null or not agent_ma_conversation(p_conversation) then return jsonb_build_object('ok', false, 'raison', 'introuvable'); end if;
  select reponse_par, reponse_jeton, reponse_le into c from agent_conversations where id = p_conversation;
  if c.reponse_jeton is null or c.reponse_le < now() - interval '3 minutes' then return jsonb_build_object('ok', false, 'raison', 'rien_en_cours'); end if;
  if c.reponse_par is distinct from auth.uid() then return jsonb_build_object('ok', false, 'raison', 'pas_a_moi'); end if;
  insert into agent_arrets (jeton, conversation_id, demande_par) values (c.reponse_jeton, p_conversation, auth.uid()) on conflict (jeton) do nothing;
  delete from agent_arrets where demande_le < now() - interval '1 day';
  return jsonb_build_object('ok', true);
end
$$;
revoke all on function arreter_agent_reponse(uuid) from public, anon;
grant execute on function arreter_agent_reponse(uuid) to authenticated;

drop function if exists reessayer_agent_reponse(uuid);
create or replace function reessayer_agent_reponse(p_conversation uuid, p_jeton uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  c record;
  m record;
  n integer;
begin
  if auth.uid() is null or p_jeton is null then return jsonb_build_object('ok', false, 'raison', 'introuvable'); end if;
  -- Appelée sous la prise de la réponse qui va refaire celle-ci (le jeton), par la propriétaire de la conversation seulement (comme Arrêter).
  select user_id, reponse_par, reponse_jeton into c from agent_conversations where id = p_conversation for update;
  if not found or c.reponse_jeton is distinct from p_jeton or c.reponse_par is distinct from auth.uid() then return jsonb_build_object('ok', false, 'raison', 'conversation_occupee'); end if;
  if c.user_id is distinct from auth.uid() then return jsonb_build_object('ok', false, 'raison', 'pas_a_moi'); end if;
  -- Le dernier message écrit par la personne (texte, photo ou PDF), pas un résultat d'outil.
  select id, cree_le into m from agent_messages
  where conversation_id = p_conversation and role = 'user'
    and exists (select 1 from jsonb_array_elements(case when jsonb_typeof(contenu) = 'array' then contenu else '[]'::jsonb end) b where b ->> 'type' in ('text', 'image', 'document'))
  order by id desc limit 1;
  if not found or not exists (select 1 from agent_messages where conversation_id = p_conversation and id > m.id) then
    return jsonb_build_object('ok', false, 'raison', 'rien_a_reessayer');
  end if;
  -- Les cartes de la réponse verrouillées avant le contrôle : une validation ailleurs attend, ou a déjà eu lieu et refuse le réessai.
  perform 1 from agent_cartes where conversation_id = p_conversation and cree_le >= m.cree_le for update;
  if exists (select 1 from agent_cartes where conversation_id = p_conversation and cree_le >= m.cree_le and (statut = 'validee' or (prise_le is not null and prise_le > now() - interval '2 minutes'))) then
    return jsonb_build_object('ok', false, 'raison', 'carte_validee');
  end if;
  update agent_cartes set statut = 'ecartee' where conversation_id = p_conversation and cree_le >= m.cree_le and statut = 'proposee';
  get diagnostics n = row_count;
  delete from agent_messages where conversation_id = p_conversation and id > m.id;
  return jsonb_build_object('ok', true, 'ecartees', n);
end
$$;
revoke all on function reessayer_agent_reponse(uuid, uuid) from public, anon;
grant execute on function reessayer_agent_reponse(uuid, uuid) to authenticated;

commit;
