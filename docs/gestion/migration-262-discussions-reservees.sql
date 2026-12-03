-- Gestion : les discussions de l'Assistant qui parlent d'argent ne se relisent que par qui tient les mêmes droits (03.12.2026).
-- Migration 262.
-- À exécuter une seule fois, après la migration 162. Idempotente. Ne modifie aucune donnée. Retour : retour-262-discussions-reservees.sql.
-- Vérification : verif-agent-discussions-reservees.mjs (Postgres en mémoire). À appliquer AVANT de déployer la fonction « agent » : sans la
-- colonne, elle ne propose aucun outil de Banque ni de comptabilité.
--
-- Une discussion est lisible par sa propriétaire et, pour l'équipe, par qui administre l'entreprise (migration 133). Une administratrice
-- n'a pas forcément « partenaires.nets », « banque.voir » ni « finances.voir » : elle lisait les chiffres écrits dans la réponse faite à une
-- autre. Désormais la fonction « agent » note sur la discussion, AVANT que l'outil d'argent lise quoi que ce soit, ce qu'il faudra tenir pour
-- la relire, d'après la déclaration de l'outil (banque-lecture.js, droitsAReserver) :
--   « <entreprise>:<droit> », puis « <entreprise>:voit_tout », ou « <entreprise>:portee » quand la personne ne voit que ses dossiers
--   (alors lisible par la propriétaire de la discussion et par qui voit toute l'entreprise).
-- La discussion entière (titre, aperçu, messages, cartes, fichiers, recherche) n'est lisible que par qui tient TOUT cela, propriétaire
-- comprise (un droit retiré referme aussi les siennes). La liste ne fait que s'allonger, seulement par reserver_agent_conversation.
--
-- AUCUNE FONCTION NI POLITIQUE EXISTANTE N'EST RÉÉCRITE : des politiques RESTRICTIVES s'ajoutent. Le verrou d'option de la 162 reste donc en
-- place. Les droits de la personne se calculent UNE FOIS PAR REQUÊTE, entreprise par entreprise, jamais ligne par ligne (RD-03).
begin;

alter table agent_conversations add column if not exists droits_requis text[] not null default '{}';
create index if not exists agent_conversations_reservees on agent_conversations (entite_id) where droits_requis <> '{}';

-- Tout ce que la personne connectée tient dans les entreprises de son organisation, sous la forme des éléments ci-dessus.
-- `p_proprietaire` : pour ses propres discussions, la portée de chaque entreprise dont elle est membre lui est acquise.
-- `p_organisation` : la sienne, sinon rien.
create or replace function agent_mes_droits(p_organisation uuid, p_proprietaire boolean) returns text[] language sql stable security definer set search_path = public, pg_temp as $$
  with e as (
    select id, permissions_dans(id) as p, voit_tout(id) as v, est_membre(id) as m from entites where organisation_id = p_organisation and p_organisation = mon_organisation()
  )
  select coalesce(array_agg(d), '{}') from (
    select e.id::text || ':' || c.code as d from e cross join lateral unnest(e.p) c(code)
    union all select id::text || ':voit_tout' from e where v
    union all select id::text || ':portee' from e where v or (p_proprietaire and m)
  ) x;
$$;
revoke all on function agent_mes_droits(uuid, boolean) from public, anon;
grant execute on function agent_mes_droits(uuid, boolean) to authenticated;

-- Les discussions réservées de l'organisation que la personne ne peut PAS lire. Seules les réservées sont regardées.
create or replace function agent_conversations_fermees() returns uuid[] language sql stable security definer set search_path = public, pg_temp as $$
  with moi as materialized (select agent_mes_droits(mon_organisation(), true) as siennes, agent_mes_droits(mon_organisation(), false) as autres)
  select coalesce(array_agg(a.id), '{}') from agent_conversations a cross join moi
  where a.droits_requis <> '{}' and a.entite_id in (select id from entites where organisation_id = mon_organisation() and a_permission(id, 'dossiers.ecrire'))
    and not (a.droits_requis <@ case when a.user_id = auth.uid() then moi.siennes else moi.autres end);
$$;
revoke all on function agent_conversations_fermees() from public, anon;
grant execute on function agent_conversations_fermees() to authenticated;

-- La discussion elle-même : la ligne porte sa liste, comparée à ce que la personne tient (calculé une fois, « select » sans corrélation).
drop policy if exists "assistant : droits de la discussion" on agent_conversations;
create policy "assistant : droits de la discussion" on agent_conversations as restrictive for select to authenticated
  using (droits_requis = '{}' or droits_requis <@ (case when user_id = (select auth.uid()) then (select agent_mes_droits((select mon_organisation()), true)) else (select agent_mes_droits((select mon_organisation()), false)) end));
-- Ses messages, cartes et fichiers : lire, écrire et effacer.
do $do$
declare t text;
begin
  foreach t in array array['agent_messages', 'agent_cartes', 'agent_fichiers'] loop
    execute format('drop policy if exists "assistant : droits de la discussion" on %I', t);
    execute format('create policy "assistant : droits de la discussion" on %I as restrictive for all to authenticated using (conversation_id <> all ((select agent_conversations_fermees())::uuid[])) with check (conversation_id <> all ((select agent_conversations_fermees())::uuid[]))', t);
  end loop;
end
$do$;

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

-- Ajoute des éléments à la discussion. Il faut la lire et tenir soi-même ce qu'on exige. Rend faux sinon, sans rien écrire.
create or replace function reserver_agent_conversation(p_conversation uuid, p_droits text[]) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null or p_droits is null or coalesce(array_length(p_droits, 1), 0) not between 1 and 200
     or not agent_ma_conversation(p_conversation) or p_conversation = any (agent_conversations_fermees())
     or not (p_droits <@ agent_mes_droits(mon_organisation(), exists (select 1 from agent_conversations where id = p_conversation and user_id = auth.uid()))) then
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

-- « Voit-elle la Banque de TOUS les comptes de son organisation ? » Oui ou non, rien d'autre : les contrôles « noté mais introuvable en
-- banque » ne se disent qu'avec oui (un compte d'une entreprise dont elle n'est pas membre lui est invisible, RD-06).
create or replace function agent_banque_entiere(p_organisation uuid) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(p_organisation = mon_organisation(), false) and not exists (
    select 1 from banque_comptes c where c.organisation_id = p_organisation and not banque_peut(c.entite_id, 'banque.voir')
  );
$$;
revoke all on function agent_banque_entiere(uuid) from public, anon;
grant execute on function agent_banque_entiere(uuid) to authenticated;

-- La purge des 90 jours effaçait avec les droits de la personne : une discussion réservée devenue illisible n'était jamais effacée (RD-10).
-- Les deux fonctions n'effacent que ce qui appartient à la personne connectée, passées en « security definer ». Elles exigent un profil
-- actif et gardent un plancher de 90 jours (30 pour les fichiers) : un compte désactivé n'efface pas ses traces (RD-16).
create or replace function purger_agent_conversations(jours integer default 90) returns integer language sql security definer set search_path = public, pg_temp as $$
  with s as (
    delete from agent_conversations
    where user_id = auth.uid() and exists (select 1 from profils where user_id = auth.uid() and actif) and maj_le < now() - make_interval(days => greatest(jours, 90))
    returning 1
  )
  select count(*)::integer from s;
$$;
create or replace function purger_agent_fichiers(jours integer default 30) returns integer language sql security definer set search_path = public, pg_temp as $$
  with s as (
    delete from agent_fichiers f
    using agent_conversations c
    where c.id = f.conversation_id and c.user_id = auth.uid() and exists (select 1 from profils where user_id = auth.uid() and actif) and f.cree_le < now() - make_interval(days => greatest(jours, 30))
    returning 1
  )
  select count(*)::integer from s;
$$;
revoke all on function purger_agent_conversations(integer), purger_agent_fichiers(integer) from public, anon;
grant execute on function purger_agent_conversations(integer), purger_agent_fichiers(integer) to authenticated;

commit;
