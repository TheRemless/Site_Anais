-- Gestion : migration 271 (06.12.2026), défaire une carte de l'Assistant hors argent : une modification validée, un dossier créé.
-- À exécuter une seule fois, AVANT de déployer l'écran qui s'en sert (ajout seulement). Idempotente. Ordre : 263 puis 270. Retour : retour-271-defaire-cartes.sql.
-- Contrôle : verif-defaire-cartes.mjs.
--
-- Une carte « modification » ou « dossier » s'écrit par les écrans habituels (fiche cachée, création du dossier). Pour la défaire dans l'heure, tant que rien n'est parti
-- au client, l'écran garde ici ce qu'il faut pour revenir en arrière : la valeur d'avant et la version de la ligne qu'il vient d'écrire (modification), ou les dossiers créés.
-- Le retour en arrière lui-même passe par les écrans (la même fiche, la corbeille des dossiers) : aucune règle nouvelle, aucune écriture de données ici, seulement ce qui est
-- gardé sur la carte et la marque « défaite ». Rien d'autre que des identifiants, des valeurs de champ et des versions : jamais un nom de client ni une note libre.
-- Écrit seulement par la personne qui a validé la carte, une fois ; lisible et effaçable comme la carte (262, 248 : la ligne entière part).
begin;

do $$
begin
  if to_regprocedure('public.agent_annulation(uuid, jsonb)') is null then
    raise exception 'migration 271 : jouer d''abord les migrations 263 et 270';
  end if;
end $$;

-- Garder ce qu'il faut pour défaire.
create or replace function agent_noter_defaire(p_carte uuid, p_defaire jsonb) returns jsonb
language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  c agent_cartes;
  v_res jsonb;
  k text;
begin
  select * into c from agent_cartes where id = p_carte for update;
  if not found or c.genre not in ('modification', 'dossier') then return jsonb_build_object('ok', false, 'raison', 'introuvable'); end if;
  if c.statut <> 'validee' then return jsonb_build_object('ok', false, 'raison', 'decidee', 'statut', c.statut); end if;
  if c.resultat is not null then return jsonb_build_object('ok', true, 'deja', true, 'resultat', c.resultat); end if;
  if c.decide_par is distinct from auth.uid() then return jsonb_build_object('ok', false, 'raison', 'autre'); end if;
  if jsonb_typeof(p_defaire) is distinct from 'object' or octet_length(p_defaire::text) > 20000 then raise exception 'Réponse invalide' using errcode = '22023'; end if;
  for k in select jsonb_object_keys(p_defaire) loop
    if k not in ('type', 'reservation_id', 'champ', 'avant', 'valeur', 'version', 'dossiers') then raise exception 'Réponse invalide' using errcode = '22023'; end if;
  end loop;
  if p_defaire ->> 'type' is distinct from c.genre then raise exception 'Réponse invalide' using errcode = '22023'; end if;
  if c.genre = 'modification' then
    if (p_defaire ->> 'reservation_id') is null or (p_defaire ->> 'reservation_id') !~ '^[0-9a-f-]{36}$' or (p_defaire ->> 'champ') is null or not (p_defaire ? 'avant') or not (p_defaire ? 'valeur')
       or (p_defaire ->> 'reservation_id')::uuid is distinct from (c.donnees ->> 'reservation_id')::uuid then
      raise exception 'Réponse invalide' using errcode = '22023';
    end if;
  else
    if jsonb_typeof(p_defaire -> 'dossiers') is distinct from 'array' or jsonb_array_length(p_defaire -> 'dossiers') not between 1 and 4
       or exists (select 1 from jsonb_array_elements(p_defaire -> 'dossiers') y where jsonb_typeof(y) <> 'object' or (y ->> 'id') !~ '^[0-9a-f-]{36}$') then
      raise exception 'Réponse invalide' using errcode = '22023';
    end if;
  end if;
  perform set_config('gestion.agent_annulation', '1', true);
  update agent_cartes set resultat = jsonb_build_object('fait_le', coalesce(c.decide_le, now()), 'fait_par', auth.uid(), 'defaire', p_defaire) where id = c.id returning resultat into v_res;
  perform set_config('gestion.agent_annulation', '', true);
  return jsonb_build_object('ok', true, 'resultat', v_res);
end
$$;
revoke all on function agent_noter_defaire(uuid, jsonb) from public, anon;
grant execute on function agent_noter_defaire(uuid, jsonb) to authenticated;

-- Marquer la carte défaite, une fois que l'écran a fait le retour en arrière. Dans l'heure, et tant que le client n'a rien reçu (le contrôle se fait aussi à l'écran,
-- qui voit les envois ; la base tient le délai et l'unicité).
create or replace function agent_marquer_defait(p_carte uuid) returns jsonb
language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  c agent_cartes;
  v_res jsonb;
begin
  select * into c from agent_cartes where id = p_carte for update;
  if not found or c.genre not in ('modification', 'dossier') or c.resultat is null then return jsonb_build_object('ok', false, 'raison', 'introuvable'); end if;
  if c.resultat ? 'defait_le' then return jsonb_build_object('ok', true, 'deja', true, 'resultat', c.resultat); end if;
  if jsonb_typeof(c.resultat -> 'defaire') is distinct from 'object' then return jsonb_build_object('ok', false, 'raison', 'ecran'); end if;
  if (c.resultat ->> 'fait_le')::timestamptz < now() - interval '60 minutes' then return jsonb_build_object('ok', false, 'raison', 'delai'); end if;
  perform set_config('gestion.agent_annulation', '1', true);
  update agent_cartes set resultat = resultat || jsonb_build_object('defait_le', now(), 'defait_par', auth.uid()) where id = c.id returning resultat into v_res;
  perform set_config('gestion.agent_annulation', '', true);
  return jsonb_build_object('ok', true, 'resultat', v_res);
end
$$;
revoke all on function agent_marquer_defait(uuid) from public, anon;
grant execute on function agent_marquer_defait(uuid) to authenticated;

commit;
