-- Gestion : migration 140 (29.11.2026), l'Assistant qui tient quand on change de fenêtre. Demande de Jérémy : « l'Assistant bug si on change
-- de fenêtre et qu'on revient ». À exécuter une seule fois, APRÈS la migration 133. Idempotente. Ne modifie aucune donnée existante.
-- Retour en arrière : retour-140-agent-etape.sql. Vérification : verif-agent-etape.mjs (Postgres en mémoire).
--
-- 1. agent_conversations.reponse_etape : l'outil sur lequel la fonction « agent » travaille pendant une réponse (« planifier_course »,
--    « reflechir »…), un code court, jamais un contenu. L'écran qui revient, un autre onglet ou l'autre appareil montrent « Je calcule les
--    horaires de la course… » au lieu d'un fil figé. Vidée quand la conversation est rendue (fin de la réponse) ou remplacée.
-- 2. noter_agent_etape(c, jeton, etape) : seulement avec le jeton de la réponse en cours (lu avec « for update »), comme
--    rendre_agent_conversation. Elle renouvelle aussi la prise (reponse_le) : une longue réponse ne se fait plus reprendre au bout de 3 minutes
--    pendant qu'elle travaille encore.
-- 3. Le déclencheur de la migration 133 protège aussi la colonne : elle ne s'écrit que par ces fonctions (réglage local
--    « gestion.agent_verrou »), jamais par une mise à jour ordinaire de la conversation (renommer, archiver, relier).
-- Temps réel : agent_conversations est déjà dans la publication (migration 133) ; chaque étape notée prévient les écrans ouverts.
begin;

alter table agent_conversations add column if not exists reponse_etape text;

create or replace function noter_agent_conversation() returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if new.user_id is null or new.user_id = auth.uid() or auth.uid() is null
       or not (agent_voit_equipe(new.entite_id) and agent_membre_de(new.user_id, new.entite_id)) then
      new.user_id := coalesce(auth.uid(), new.user_id);
    end if;
    new.reponse_par := null;
    new.reponse_le := null;
    new.reponse_jeton := null;
    new.reponse_etape := null;
  else
    new.user_id := old.user_id;
    new.entite_id := old.entite_id;
    new.cree_le := old.cree_le;
    if coalesce(current_setting('gestion.agent_verrou', true), '') <> '1' then
      new.reponse_par := old.reponse_par;
      new.reponse_le := old.reponse_le;
      new.reponse_jeton := old.reponse_jeton;
      new.reponse_etape := old.reponse_etape;
    elsif new.reponse_jeton is null then
      -- Conversation rendue ou remplacée : plus d'étape en cours.
      new.reponse_etape := null;
    end if;
  end if;
  return new;
end
$$;

-- Rend true si l'étape est notée (la réponse en cours est bien celle de ce jeton), false sinon (rendue, reprise par une autre demande).
-- Droits de la personne (security invoker) : la ligne se lit et se verrouille sous les politiques de la conversation.
create or replace function noter_agent_etape(p_conversation uuid, p_jeton uuid, p_etape text) returns boolean language plpgsql security invoker set search_path = public as $$
declare
  n integer;
begin
  perform 1 from agent_conversations where id = p_conversation and reponse_jeton = p_jeton for update;
  if not found then
    return false;
  end if;
  perform set_config('gestion.agent_verrou', '1', true);
  update agent_conversations
    set reponse_etape = left(nullif(regexp_replace(coalesce(p_etape, ''), '[^a-z_]', '', 'g'), ''), 60), reponse_le = now()
    where id = p_conversation and reponse_jeton = p_jeton;
  get diagnostics n = row_count;
  perform set_config('gestion.agent_verrou', '', true);
  return n = 1;
end
$$;
revoke all on function noter_agent_etape(uuid, uuid, text) from public, anon;
grant execute on function noter_agent_etape(uuid, uuid, text) to authenticated;

commit;
