-- Gestion : les discussions de l'Assistant qui parlent d'argent ne se relisent que par qui tient les mêmes droits (03.12.2026).
-- Migration 262.
-- À exécuter une seule fois, après la migration 145. Idempotente. Ne modifie aucune donnée. Retour : retour-262-discussions-reservees.sql.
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

-- Messages, cartes, fichiers et arrêt passent par agent_ma_conversation (migrations 52 et 133). GREFFE ET NON RECOPIE : la 162 a ajouté en
-- place le verrou d'option « assistant » à cette fonction. La recopier depuis un ancien texte l'enlèverait. La définition en place reçoit
-- une condition de plus, rien d'autre ne change, et les ancres de la 162 restent intactes. Une ancre perdue arrête la migration.
do $do$
declare
  def text := pg_get_functiondef('public.agent_ma_conversation(uuid)'::regprocedure);
  ancre constant text := 'agent_voit_equipe(a.entite_id))';
begin
  if position('agent_droits_tenus' in def) = 0 then
    if position(ancre in def) = 0 then raise exception 'discussions réservées : ancre introuvable dans agent_ma_conversation'; end if;
    execute replace(def, ancre, ancre || ' and agent_droits_tenus(a.droits_requis)');
  end if;
end
$do$;

-- La lecture de la discussion elle-même : une politique restrictive de plus, qui s'ajoute à celles en place sans en réécrire aucune.
drop policy if exists "assistant : droits de la discussion" on agent_conversations;
create policy "assistant : droits de la discussion" on agent_conversations as restrictive for select to authenticated
  using (agent_droits_tenus(droits_requis));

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
