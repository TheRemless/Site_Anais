-- Gestion : migration 302 (10.12.2026), valider et défaire une carte « fusion_clients ». La fusion elle-même est celle de l'écran Clients
-- (fusionner_clients, migrations 35, 46 et 63) : ses droits, ses règles entre entreprises et la fiche en trop supprimée seulement après que
-- tous ses dossiers sont passés sur l'autre. Après la 300. Idempotente. Retour : retour-302-fusion-carte.sql. Contrôle : verif-agent-corrections.mjs.
--
-- La mémoire de la fiche en trop partirait avec elle : elle est recopiée sur la fiche gardée (un souvenir ne se déplace pas, migration 186), et rendue au défaire.
-- SECURITY DEFINER pour cette recopie et pour le journal : tous les contrôles sont donc faits ici et dans fusionner_clients.
begin;

do $$
begin
  if to_regclass('public.agent_corrections') is null then raise exception 'migration 302 : jouer d''abord la migration 300'; end if;
  if to_regprocedure('public.fusionner_clients(uuid,uuid)') is null then raise exception 'migration 302 : fonction fusionner_clients absente'; end if;
end $$;

-- Le droit de fusionner dans les deux sens du geste : la même règle que fusionner_clients, pour défaire.
create or replace function agent_fusion_droit(p_garde_entite uuid, p_absorbe_entite uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select (a_permission(p_absorbe_entite, 'clients.fusionner') or (a_permission(p_absorbe_entite, 'clients.supprimer') and a_permission(p_absorbe_entite, 'dossiers.ecrire')))
    and voit_tout(p_absorbe_entite)
    and (p_garde_entite = p_absorbe_entite or (
      (est_super_admin() or (a_permission(p_garde_entite, 'reglages.ecrire') and a_permission(p_absorbe_entite, 'reglages.ecrire')))
      and a_permission(p_garde_entite, 'clients.ecrire') and a_permission(p_garde_entite, 'clients.lire') and voit_tout(p_garde_entite)))
$$;
revoke all on function agent_fusion_droit(uuid, uuid) from public, anon;
grant execute on function agent_fusion_droit(uuid, uuid) to authenticated;

create or replace function agent_fusion(p_carte uuid, p_geste jsonb default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  c agent_cartes;
  g clients;
  a clients;
  v_g uuid;
  v_a uuid;
  v_res jsonb;
  j agent_corrections;
  v jsonb;
  v_dossiers jsonb;
  v_wa jsonb := '[]'::jsonb;
  v_mem jsonb := '[]'::jsonb;
  v_copies jsonb := '[]'::jsonb;
  m jsonb;
  v_copie uuid;
  v_ban jsonb := '[]'::jsonb;
  v_apres timestamptz;
begin
  if auth.uid() is null or not agent_carte_visible(p_carte) then return jsonb_build_object('ok', false, 'raison', 'introuvable'); end if;
  select * into c from agent_cartes where id = p_carte and genre = 'fusion_clients' for update;
  if not found then return jsonb_build_object('ok', false, 'raison', 'introuvable'); end if;
  v_g := (c.donnees ->> 'garder_id')::uuid;
  v_a := (c.donnees ->> 'absorbe_id')::uuid;

  -- ---- Défaire : la fiche supprimée revient avec son identifiant, ses dossiers et ses liens repartent chez elle ------------------------------------------
  if p_geste is null then
    if c.statut <> 'validee' or c.resultat is null then return jsonb_build_object('ok', false, 'raison', 'decidee', 'statut', c.statut, 'par', c.decide_par); end if;
    if c.resultat ? 'defait_le' then return jsonb_build_object('ok', true, 'deja', true, 'defait', true, 'resultat', c.resultat); end if;
    if (c.resultat ->> 'fait_le')::timestamptz < now() - interval '60 minutes' then return jsonb_build_object('ok', false, 'raison', 'delai'); end if;
    select * into j from agent_corrections where carte_id = c.id;
    if not found or j.avant = '{}'::jsonb then return jsonb_build_object('ok', false, 'raison', 'ecran'); end if;
    v := j.avant;
    select * into g from clients where id = v_g for update;
    if not found or g.updated_at is distinct from (j.apres ->> 'vu')::timestamptz then return jsonb_build_object('ok', false, 'raison', 'change'); end if;
    if not agent_fusion_droit(g.entite_id, (v -> 'absorbe' ->> 'entite_id')::uuid) then return jsonb_build_object('ok', false, 'raison', 'droit'); end if;
    if exists (select 1 from clients where id = v_a) then return jsonb_build_object('ok', false, 'raison', 'change'); end if;
    insert into clients select * from jsonb_populate_record(null::clients, v -> 'absorbe');
    update dossiers set client_id = v_a where client_id = v_g and id in (select (e #>> '{}')::uuid from jsonb_array_elements(v -> 'dossiers') e);
    update whatsapp_conversations w set client_id = v_a where w.id in (select (e ->> 'id')::uuid from jsonb_array_elements(v -> 'whatsapp') e);
    delete from agent_memoire where client_id = v_g and id in (select (e #>> '{}')::uuid from jsonb_array_elements(v -> 'copies') e);
    for m in select e from jsonb_array_elements(v -> 'memoire') e loop
      insert into agent_memoire select * from jsonb_populate_record(null::agent_memoire, m);
    end loop;
    update banque_contreparties b set client_id = v_a where b.client_id = v_g and b.id in (select (e #>> '{}')::uuid from jsonb_array_elements(v -> 'banque') e);
    update clients set civilite = v -> 'garde' ->> 'civilite', prenom = v -> 'garde' ->> 'prenom', nom = v -> 'garde' ->> 'nom', telephone = v -> 'garde' ->> 'telephone',
      email = v -> 'garde' ->> 'email', adresse = v -> 'garde' ->> 'adresse', notes = v -> 'garde' ->> 'notes' where id = v_g;
    delete from agent_corrections where carte_id = c.id;
    perform set_config('gestion.agent_argent', '1', true);
    update agent_cartes set resultat = resultat || jsonb_build_object('defait_le', now(), 'defait_par', auth.uid()) where id = c.id returning resultat into v_res;
    perform set_config('gestion.agent_argent', '', true);
    return jsonb_build_object('ok', true, 'defait', true, 'resultat', v_res);
  end if;

  -- ---- Fusionner -----------------------------------------------------------------------------------------------------------------------------------------
  if c.statut = 'validee' and c.resultat is not null then return jsonb_build_object('ok', true, 'deja', true, 'resultat', c.resultat); end if;
  if c.statut <> 'proposee' then return jsonb_build_object('ok', false, 'raison', 'decidee', 'statut', c.statut, 'par', c.decide_par); end if;
  if c.prise_le is null or c.prise_par is distinct from auth.uid() then
    return jsonb_build_object('ok', false, 'raison', case when c.prise_le is null then 'libre' else 'reprise' end, 'par', c.prise_par);
  end if;
  -- La personne peut échanger les deux fiches sur la carte (laquelle on garde) : jamais une autre paire.
  if coalesce((p_geste ->> 'echange')::boolean, false) then v_g := v_a; v_a := (c.donnees ->> 'garder_id')::uuid; end if;
  select * into g from clients where id = v_g for update;
  select * into a from clients where id = v_a for update;
  if g.id is null or a.id is null then return jsonb_build_object('ok', false, 'raison', 'introuvable'); end if;
  if coalesce(p_geste ->> 'vu_garder', '') = '' or coalesce(p_geste ->> 'vu_absorbe', '') = '' then raise exception 'Réponse invalide' using errcode = '22023'; end if;
  if g.updated_at is distinct from (p_geste ->> 'vu_garder')::timestamptz or a.updated_at is distinct from (p_geste ->> 'vu_absorbe')::timestamptz then return jsonb_build_object('ok', false, 'raison', 'change'); end if;
  -- La conversation de la carte doit être de l'organisation des deux fiches.
  if organisation_de(g.entite_id) is distinct from mon_organisation() or organisation_de(a.entite_id) is distinct from mon_organisation() then return jsonb_build_object('ok', false, 'raison', 'introuvable'); end if;
  if not agent_fusion_droit(g.entite_id, a.entite_id) then return jsonb_build_object('ok', false, 'raison', 'droit'); end if;
  select coalesce(jsonb_agg(id), '[]'::jsonb) into v_dossiers from dossiers where client_id = a.id;
  select coalesce(jsonb_agg(jsonb_build_object('id', id)), '[]'::jsonb) into v_wa from whatsapp_conversations where client_id = a.id;
  select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) into v_mem from agent_memoire x where x.client_id = a.id;
  select coalesce(jsonb_agg(id), '[]'::jsonb) into v_ban from banque_contreparties where client_id = a.id;
  for m in select e from jsonb_array_elements(v_mem) e loop
    v_copie := gen_random_uuid();
    insert into agent_memoire select * from jsonb_populate_record(null::agent_memoire, m || jsonb_build_object('id', v_copie, 'client_id', g.id));
    v_copies := v_copies || to_jsonb(v_copie);
  end loop;
  update banque_contreparties set client_id = g.id where client_id = a.id;
  perform fusionner_clients(g.id, a.id);
  select updated_at into v_apres from clients where id = g.id;
  update agent_corrections set avant = '{}'::jsonb where cree_le < now() - interval '24 hours' and avant <> '{}'::jsonb;
  insert into agent_corrections (carte_id, entite_id, client_id, avant, apres, par)
  values (c.id, g.entite_id, g.id, jsonb_build_object('garde', to_jsonb(g), 'absorbe', to_jsonb(a), 'dossiers', v_dossiers, 'whatsapp', v_wa, 'memoire', v_mem, 'copies', v_copies, 'banque', v_ban), jsonb_build_object('vu', v_apres), auth.uid());
  perform set_config('gestion.agent_argent', '1', true);
  update agent_cartes set statut = 'validee', resultat = jsonb_build_object('fait_le', now(), 'fait_par', auth.uid(), 'garder_id', g.id, 'absorbe_id', a.id, 'dossiers', jsonb_array_length(v_dossiers), 'defaire', jsonb_build_object('journal', true))
   where id = c.id returning resultat into v_res;
  perform set_config('gestion.agent_argent', '', true);
  return jsonb_build_object('ok', true, 'resultat', v_res);
end
$$;
revoke all on function agent_fusion(uuid, jsonb) from public, anon;
grant execute on function agent_fusion(uuid, jsonb) to authenticated;

commit;
