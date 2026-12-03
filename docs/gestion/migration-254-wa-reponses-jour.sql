-- Gestion : migration 254, réponses WhatsApp préparées par jour, par organisation.
-- Retour en arrière : retour-254-wa-reponses-jour.sql. Idempotente : la rejouer ne change rien. Après la 231 (la rejouer après celle-ci
-- remettrait ses définitions : rejouer alors la 254).
--
--   * quotas_organisation.wa_reponses_jour : le nombre de réponses préparées en 24 heures. Vide : 80, la valeur du code, donc rien ne change
--     pour Zwald ;
--   * quota_ia_lire, quota_ia_organisations, regler_quota_organisation (définitions de la 231) : la même colonne lue et réglée par l'éditeur.
-- Aucune ligne existante n'est modifiée.

begin;

do $$
begin
  if to_regclass('public.quotas_organisation') is null or to_regprocedure('public.regler_quota_organisation(uuid,jsonb)') is null then
    raise exception 'migration 254 : jouer d''abord la migration 231';
  end if;
end
$$;

alter table quotas_organisation add column if not exists wa_reponses_jour integer check (wa_reponses_jour between 1 and 1000);

create or replace function quota_ia_lire(p_org uuid) returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'regle', q.organisation_id is not null,
    'option', option_active(p_org, 'assistant'),
    'plafond', q.ia_plafond_mois, 'seuil', q.ia_seuil_alerte_pct,
    'agent_limite_jour', q.agent_limite_jour, 'assistant_limite_jour', q.assistant_limite_jour,
    'wa_plafond_mois', q.wa_plafond_mois, 'ameliorations_limite_jour', q.ameliorations_limite_jour, 'wa_reponses_jour', q.wa_reponses_jour,
    'cout', assistant_cout_depuis(p_org, quota_ia_debut_mois(p_org, quota_ia_maintenant())),
    'reprise', quota_ia_reprise(p_org, quota_ia_maintenant()),
    'mois', quota_ia_mois(p_org, quota_ia_maintenant()),
    'dollars', quota_ia_dollars_organisation(p_org),
    'contact', quota_ia_contact())
  from (select p_org) x left join quotas_organisation q on q.organisation_id = p_org
$$;

create or replace function quota_ia_organisations() returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not est_plateforme() then raise exception 'Réservé à l''éditeur du logiciel' using errcode = '42501'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object(
    'organisation_id', o.id, 'nom', o.nom, 'fuseau', o.fuseau, 'option', option_active(o.id, 'assistant'), 'editrice', o.id = organisation_editrice(),
    'regle', q.organisation_id is not null, 'plafond', q.ia_plafond_mois, 'seuil', q.ia_seuil_alerte_pct,
    'agent_limite_jour', q.agent_limite_jour, 'assistant_limite_jour', q.assistant_limite_jour,
    'wa_plafond_mois', q.wa_plafond_mois, 'ameliorations_limite_jour', q.ameliorations_limite_jour, 'wa_reponses_jour', q.wa_reponses_jour,
    'cout', assistant_cout_depuis(o.id, quota_ia_debut_mois(o.id, quota_ia_maintenant())),
    'demandes', (select count(*) from assistant_journal j where j.organisation_id = o.id and j.cree_le >= quota_ia_debut_mois(o.id, quota_ia_maintenant())),
    'reprise', quota_ia_reprise(o.id, quota_ia_maintenant()), 'maj_le', q.maj_le) order by o.created_at, o.id), '[]'::jsonb)
    from organisations o left join quotas_organisation q on q.organisation_id = o.id);
end
$$;

create or replace function regler_quota_organisation(p_org uuid, p_reglage jsonb) returns jsonb
language plpgsql volatile security definer set search_path = public, pg_temp as $$
declare
  avant quotas_organisation;
  apres quotas_organisation;
  cles text[] := array['ia_plafond_mois', 'ia_seuil_alerte_pct', 'agent_limite_jour', 'assistant_limite_jour', 'wa_plafond_mois', 'ameliorations_limite_jour', 'wa_reponses_jour'];
  k text;
begin
  if not est_plateforme() then raise exception 'Réservé à l''éditeur du logiciel' using errcode = '42501'; end if;
  if p_reglage is null or jsonb_typeof(p_reglage) <> 'object' then raise exception 'Réglage manquant' using errcode = '22023'; end if;
  for k in select jsonb_object_keys(p_reglage) loop
    if not k = any (cles) then raise exception 'Réglage inconnu : %', k using errcode = '22023'; end if;
  end loop;
  if not exists (select 1 from organisations where id = p_org) then raise exception 'Organisation inconnue' using errcode = '22023'; end if;
  select * into avant from quotas_organisation where organisation_id = p_org for update;
  if avant.organisation_id is null and not (p_reglage ? 'ia_plafond_mois') then raise exception 'Plafond du mois à donner' using errcode = '22023'; end if;
  insert into quotas_organisation as q (organisation_id, ia_plafond_mois, ia_seuil_alerte_pct, agent_limite_jour, assistant_limite_jour, wa_plafond_mois, ameliorations_limite_jour, wa_reponses_jour, maj_par)
  -- Une clé absente garde la valeur d'avant dès la ligne proposée (les contraintes « not null » s'y appliquent avant le « on conflict »).
  values (p_org, coalesce((p_reglage ->> 'ia_plafond_mois')::numeric, avant.ia_plafond_mois), coalesce((p_reglage ->> 'ia_seuil_alerte_pct')::smallint, avant.ia_seuil_alerte_pct, 80),
          (p_reglage ->> 'agent_limite_jour')::integer, (p_reglage ->> 'assistant_limite_jour')::integer,
          (p_reglage ->> 'wa_plafond_mois')::numeric, (p_reglage ->> 'ameliorations_limite_jour')::integer, (p_reglage ->> 'wa_reponses_jour')::integer, auth.uid())
  on conflict (organisation_id) do update set
    ia_plafond_mois = case when p_reglage ? 'ia_plafond_mois' then excluded.ia_plafond_mois else q.ia_plafond_mois end,
    ia_seuil_alerte_pct = case when p_reglage ? 'ia_seuil_alerte_pct' then excluded.ia_seuil_alerte_pct else q.ia_seuil_alerte_pct end,
    agent_limite_jour = case when p_reglage ? 'agent_limite_jour' then excluded.agent_limite_jour else q.agent_limite_jour end,
    assistant_limite_jour = case when p_reglage ? 'assistant_limite_jour' then excluded.assistant_limite_jour else q.assistant_limite_jour end,
    wa_plafond_mois = case when p_reglage ? 'wa_plafond_mois' then excluded.wa_plafond_mois else q.wa_plafond_mois end,
    ameliorations_limite_jour = case when p_reglage ? 'ameliorations_limite_jour' then excluded.ameliorations_limite_jour else q.ameliorations_limite_jour end,
    wa_reponses_jour = case when p_reglage ? 'wa_reponses_jour' then excluded.wa_reponses_jour else q.wa_reponses_jour end,
    maj_le = excluded.maj_le, maj_par = excluded.maj_par
  returning * into apres;
  insert into quotas_journal (organisation_id, par, avant, apres)
  values (p_org, auth.uid(), case when avant.organisation_id is null then null else to_jsonb(avant) - 'maj_le' - 'maj_par' - 'organisation_id' end,
          to_jsonb(apres) - 'maj_le' - 'maj_par' - 'organisation_id');
  if p_org = organisation_editrice() and apres.ia_plafond_mois >= 1 then
    update assistant_budget set plafond_mois_usd = apres.ia_plafond_mois, seuil_alerte_pct = apres.ia_seuil_alerte_pct, maj_par = auth.uid() where id;
  end if;
  return to_jsonb(apres) - 'maj_par';
end
$$;
revoke all on function quota_ia_lire(uuid) from public, anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function quota_ia_lire(uuid) to service_role';
  end if;
end
$$;
revoke all on function quota_ia_organisations() from public, anon;
grant execute on function quota_ia_organisations() to authenticated;
revoke all on function regler_quota_organisation(uuid, jsonb) from public, anon;
grant execute on function regler_quota_organisation(uuid, jsonb) to authenticated;

commit;
