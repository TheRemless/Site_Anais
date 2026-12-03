-- Gestion : les discussions de l'Assistant qui parlent d'argent ne se relisent que par qui tient les mêmes droits (03.12.2026).
-- NUMÉRO À DONNER par l'orchestration : renommer en migration-<numéro>-discussions-reservees.sql (et le retour en retour-…) avant la fusion.
-- À exécuter une seule fois, après la migration 145. Idempotente. Ne modifie aucune donnée. Retour : a-numeroter-retour-discussions-reservees.sql.
-- Vérification : verif-agent-discussions-reservees.mjs (Postgres en mémoire). À appliquer AVANT de déployer la fonction « agent » : sans la
-- colonne, elle ne propose aucun outil de Banque ni de comptabilité.
--
-- Une discussion est lisible par sa propriétaire et, pour l'équipe, par qui administre l'entreprise (migration 133). Une administratrice
-- n'a pas forcément « partenaires.nets », « banque.voir » ni « finances.voir » : elle lisait les chiffres écrits dans la réponse faite à une
-- autre. Désormais la fonction « agent » note sur la discussion, AVANT que le résultat d'un outil d'argent parte chez Claude, ce qu'il faut
-- tenir pour la relire (« <entreprise>:<droit> », « <entreprise>:voit_tout »). La discussion entière (titre, aperçu, messages, réflexion,
-- cartes, fichiers, recherche) n'est alors lisible que par qui tient TOUT cela, propriétaire comprise (un droit retiré referme aussi les
-- siennes). La liste ne fait que s'allonger, seulement par reserver_agent_conversation.
begin;

alter table agent_conversations add column if not exists droits_requis text[] not null default '{}';

-- Vrai quand la personne connectée tient chaque droit de la liste dans son entreprise (liste vide : vrai). Un élément illisible : faux.
create or replace function agent_droits_tenus(p_droits text[]) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(bool_and(coalesce(
    case
      when d !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[a-z_]+(\.[a-z_]+)?$' then false
      when split_part(d, ':', 2) = 'voit_tout' then voit_tout(split_part(d, ':', 1)::uuid)
      else a_permission(split_part(d, ':', 1)::uuid, split_part(d, ':', 2))
    end, false)), true)
  from unnest(coalesce(p_droits, '{}')) d;
$$;
revoke all on function agent_droits_tenus(text[]) from public, anon;
grant execute on function agent_droits_tenus(text[]) to authenticated;

-- Messages, cartes, fichiers et arrêt passent par cette fonction (migrations 52, 55, 133 et 144).
create or replace function agent_ma_conversation(c uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from agent_conversations a
    where a.id = c and a_permission(a.entite_id, 'dossiers.ecrire') and (a.user_id = auth.uid() or agent_voit_equipe(a.entite_id))
      and agent_droits_tenus(a.droits_requis)
  );
$$;
revoke all on function agent_ma_conversation(uuid) from public, anon;
grant execute on function agent_ma_conversation(uuid) to authenticated;

drop policy if exists "lire les conversations de l'assistant" on agent_conversations;
create policy "lire les conversations de l'assistant" on agent_conversations for select to authenticated
  using (a_permission(entite_id, 'dossiers.ecrire') and (user_id = auth.uid() or agent_voit_equipe(entite_id)) and agent_droits_tenus(droits_requis));

-- La liste ne s'écrit que par reserver_agent_conversation : ni à l'ouverture, ni par une mise à jour de l'écran.
create or replace function figer_agent_droits() returns trigger language plpgsql set search_path = public as $$
begin
  if coalesce(current_setting('gestion.agent_reserve', true), '') <> '1' then
    if tg_op = 'INSERT' then
      new.droits_requis := '{}';
    else
      new.droits_requis := old.droits_requis;
    end if;
  end if;
  return new;
end
$$;
drop trigger if exists figer_agent_droits on agent_conversations;
create trigger figer_agent_droits before insert or update on agent_conversations for each row execute function figer_agent_droits();

-- Ajoute des droits à la discussion. Il faut la lire et tenir soi-même ce qu'on exige. Rend faux sinon, sans rien écrire.
create or replace function reserver_agent_conversation(p_conversation uuid, p_droits text[]) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or p_droits is null or coalesce(array_length(p_droits, 1), 0) > 200
     or not agent_ma_conversation(p_conversation) or not agent_droits_tenus(p_droits) then
    return false;
  end if;
  perform set_config('gestion.agent_reserve', '1', true);
  update agent_conversations
    set droits_requis = array(select distinct x from unnest(droits_requis || p_droits) x order by x)
    where id = p_conversation and not (droits_requis @> p_droits);
  perform set_config('gestion.agent_reserve', '', true);
  return true;
end
$$;
revoke all on function reserver_agent_conversation(uuid, text[]) from public, anon;
grant execute on function reserver_agent_conversation(uuid, text[]) to authenticated;

commit;
