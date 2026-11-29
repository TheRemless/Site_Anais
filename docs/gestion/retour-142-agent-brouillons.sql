-- Retour en arrière de la migration 142. Le brouillon redevient local à l'appareil (sessionStorage) : l'écran retombe dessus tout seul.
-- prendre_agent_conversation_envoi reprend sa forme de la migration 141.
begin;
do $$
begin
  if exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'agent_brouillons') then
    execute 'alter publication supabase_realtime drop table agent_brouillons';
  end if;
end
$$;
drop function if exists garder_agent_brouillon(uuid, uuid, text, integer, bigint);
drop function if exists garder_agent_brouillon(uuid, uuid, text, integer, timestamptz);
drop function if exists agent_brouillon_parti(uuid);
drop function if exists garder_agent_brouillon(uuid, uuid, text, integer);
drop table if exists agent_brouillons;
create or replace function prendre_agent_conversation_envoi(p_conversation uuid, p_envoi uuid) returns jsonb language plpgsql security invoker set search_path = public as $$
declare
  c record;
  j uuid := gen_random_uuid();
begin
  select id, reponse_par, reponse_le into c from agent_conversations where id = p_conversation for update;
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
  return jsonb_build_object('ok', true, 'jeton', j);
end
$$;
revoke all on function prendre_agent_conversation_envoi(uuid, uuid) from public, anon;
grant execute on function prendre_agent_conversation_envoi(uuid, uuid) to authenticated;
commit;
