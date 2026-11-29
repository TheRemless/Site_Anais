-- Retour en arrière de la migration 140 (étape en cours de l'Assistant). La fonction « agent » de la PR appelle noter_agent_etape : sans
-- elle, elle ne note simplement plus l'étape (l'erreur « fonction absente » est ignorée), la réponse marche comme avant.
-- Le déclencheur reprend sa version de la migration 133.
begin;

drop function if exists noter_agent_etape(uuid, uuid, text);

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
  else
    new.user_id := old.user_id;
    new.entite_id := old.entite_id;
    new.cree_le := old.cree_le;
    if coalesce(current_setting('gestion.agent_verrou', true), '') <> '1' then
      new.reponse_par := old.reponse_par;
      new.reponse_le := old.reponse_le;
      new.reponse_jeton := old.reponse_jeton;
    end if;
  end if;
  return new;
end
$$;

alter table agent_conversations drop column if exists reponse_etape;

commit;
