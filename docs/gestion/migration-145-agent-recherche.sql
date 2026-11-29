-- Gestion : migration 145 (29.11.2026), chercher dans les messages et les cartes de l'Assistant (audit produit AS-06, vague 2).
-- À exécuter une seule fois, APRÈS la migration 133. Idempotente. Ne modifie aucune donnée. Retour : retour-145-agent-recherche.sql.
-- Vérification : verif-agent-brouillons.mjs (Postgres en mémoire).
--
-- chercher_agent(entite, q) : les conversations de l'entreprise que la personne lit (RLS d'agent_conversations, agent_messages et
-- agent_cartes : les siennes, ou l'équipe selon la migration 133) dont un texte contient q, avec un extrait autour du mot trouvé.
-- Seuls les textes visibles à l'écran sont lus : les blocs « text » des messages de la personne et de l'assistant, et le titre des cartes.
-- Jamais un résultat d'outil, un appel d'outil ni les données d'une carte (nets, marges, notes internes n'y sont jamais cherchés).
-- 2 à 80 caractères ; « % », « _ » et « \ » sont pris tels quels. 60 conversations au plus, la plus récente d'abord.
begin;

create or replace function chercher_agent(p_entite uuid, p_q text) returns table (conversation_id uuid, extrait text)
language sql stable security invoker set search_path = public as $$
  with q as (
    select btrim(coalesce(p_q, '')) as brut
  ), motif as (
    select brut, '%' || replace(replace(replace(brut, '\', '\\'), '%', '\%'), '_', '\_') || '%' as m from q where length(brut) between 2 and 80
  ), textes as (
    select a.id as conversation_id, a.maj_le, b ->> 'text' as t
    from agent_conversations a
    join agent_messages m on m.conversation_id = a.id and m.role in ('user', 'assistant')
    cross join lateral jsonb_array_elements(case when jsonb_typeof(m.contenu) = 'array' then m.contenu else '[]'::jsonb end) b
    where a.entite_id = p_entite and b ->> 'type' = 'text'
    union all
    select a.id, a.maj_le, c.titre
    from agent_conversations a join agent_cartes c on c.conversation_id = a.id
    where a.entite_id = p_entite
  ), trouves as (
    select distinct on (x.conversation_id) x.conversation_id, x.maj_le, x.t, strpos(lower(x.t), lower(motif.brut)) as p, length(motif.brut) as n
    from textes x, motif
    where x.t ilike motif.m escape '\'
    order by x.conversation_id
  )
  select conversation_id,
         case when p > 60 then '…' else '' end || substr(t, greatest(p - 60, 1), least(length(t), 160)) || case when p + n + 100 < length(t) then '…' else '' end
  from trouves
  order by maj_le desc
  limit 60;
$$;
revoke all on function chercher_agent(uuid, text) from public, anon;
grant execute on function chercher_agent(uuid, text) to authenticated;

commit;
