-- Gestion : migration 277 (06.12.2026), ce que l'éditeur lit du journal d'usage, et sa conservation de 90 jours (refonte, lot Signaler).
-- À exécuter une seule fois, après la migration 276. Idempotente. Retour : retour-277-usage-lecture.sql. Contrôle : verif-usage.mjs.
--
-- L'éditeur (peut_voir_retours(), migration 275) ne lit PAS les tables : usage_synthese() lui rend des chiffres déjà agrégés, plus les dernières lignes de codes.
-- Une personne en pause ou qui a effacé s'y voit (« personnes ») : elle doit savoir que sa pause se voit.
-- Conservation : purger_usage() efface ce qui a plus de 90 jours, chaque nuit (docs/gestion/cron-usage.sql, à poser à la main, comme cron-conservation.sql).
-- L'effacement d'une personne par organisation (migrations 248 et 249) : les tables usage_* ne portent aucun texte ; elles suivent l'organisation (organisation_id).
begin;

do $$
begin
  if to_regclass('public.usage_evenements') is null then raise exception 'migration 277 : jouer d''abord la migration 276'; end if;
end $$;

-- p_entite : une entreprise (sinon toutes). p_depuis : début de la période (28 jours par défaut, au plus 90).
-- taches : par type et par entreprise. fois = tâches terminées ou abandonnées ; mediane_s et p25_s (« le quart le plus rapide ») sur les tâches terminées, sinon sur toutes ;
--   duree_abandons_s = durée moyenne d'un abandon ; touchers_moy = touchers moyens ; refus = saisies refusées en tout.
-- assistant : ce qui arrive après une proposition de l'Assistant, par issue et par entreprise.
-- personnes : accord, pause et effacement de chaque personne (prénom seulement).
-- derniers : les 100 dernières lignes (codes seulement, sans prénom : ce que la personne lit dans « Ce que l'outil note », usage_etat).
create or replace function usage_synthese(p_entite uuid default null, p_depuis timestamptz default (now() - interval '28 days')) returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_depuis timestamptz := greatest(coalesce(p_depuis, now() - interval '28 days'), now() - interval '90 days');
begin
  if auth.uid() is null or not peut_voir_retours() then raise exception 'Réservé à l''éditeur' using errcode = '42501'; end if;
  return jsonb_build_object(
    'depuis', v_depuis,
    'taches', coalesce((
      select jsonb_agg(jsonb_build_object('type', type, 'entite_id', entite_id, 'fois', fois, 'mediane_s', mediane_s, 'p25_s', p25_s, 'abandons', abandons,
        'duree_abandons_s', duree_abandons_s, 'touchers_moy', touchers_moy, 'refus', refus) order by type, entite_id)
      from (
        select type, entite_id, count(*) as fois,
          round(coalesce(percentile_cont(0.5) within group (order by secondes) filter (where issue = 'fini'), percentile_cont(0.5) within group (order by secondes))::numeric)::integer as mediane_s,
          round(coalesce(percentile_cont(0.25) within group (order by secondes) filter (where issue = 'fini'), percentile_cont(0.25) within group (order by secondes))::numeric)::integer as p25_s,
          count(*) filter (where issue = 'abandon') as abandons,
          coalesce(round(avg(secondes) filter (where issue = 'abandon'))::integer, 0) as duree_abandons_s,
          round(avg(touchers))::integer as touchers_moy,
          sum(refus)::integer as refus
        from usage_taches where commence_le >= v_depuis and (p_entite is null or entite_id = p_entite) group by type, entite_id
      ) t), '[]'::jsonb),
    'assistant', coalesce((
      select jsonb_agg(jsonb_build_object('issue', issue, 'entite_id', entite_id, 'n', n, 'champs', champs) order by entite_id, issue)
      from (select issue, entite_id, count(*) as n, sum(champs)::integer as champs from usage_assistant where cree_le >= v_depuis and (p_entite is null or entite_id = p_entite) group by issue, entite_id) a), '[]'::jsonb),
    'personnes', coalesce((
      select jsonb_agg(jsonb_build_object('prenom', retour_prenom(c.user_id), 'organisation_id', c.organisation_id, 'accepte_le', c.accepte_le, 'pause_depuis', c.pause_depuis, 'efface_le', c.efface_le) order by c.accepte_le nulls last, c.user_id)
      from usage_accords c where p_entite is null or c.organisation_id = organisation_de(p_entite)), '[]'::jsonb),
    'derniers', coalesce((
      select jsonb_agg(jsonb_build_object('cree_le', l.cree_le, 'ecran', l.ecran, 'genre', l.genre, 'code', l.code, 'entite_id', l.entite_id, 'appareil', l.appareil) order by l.cree_le desc, l.id desc)
      from (select * from usage_evenements where cree_le >= v_depuis and (p_entite is null or entite_id = p_entite) order by cree_le desc, id desc limit 100) l), '[]'::jsonb)
  );
end
$$;
revoke all on function usage_synthese(uuid, timestamptz) from public, anon;
grant execute on function usage_synthese(uuid, timestamptz) to authenticated;

-- La purge de chaque nuit (pg_cron, docs/gestion/cron-usage.sql) : 90 jours pour les lignes, les tâches et les propositions ; 7 jours pour les paquets reçus et les
-- périodes de pause terminées (ce qui est daté d'avant n'est de toute façon plus accepté, 2 jours) ; 2 heures pour les actes comptés des limites des retours.
-- Fermée aux comptes connectés : le job tourne avec les droits du propriétaire de la base. Rend le nombre de lignes effacées.
create or replace function purger_usage(p_jours integer default 90) returns integer language plpgsql security definer set search_path = public, pg_temp as $$
declare
  n integer := 0;
  k integer;
  v_limite timestamptz := now() - make_interval(days => greatest(coalesce(p_jours, 90), 1));
begin
  delete from usage_evenements where cree_le < v_limite; get diagnostics k = row_count; n := n + k;
  delete from usage_taches where commence_le < v_limite; get diagnostics k = row_count; n := n + k;
  delete from usage_assistant where cree_le < v_limite; get diagnostics k = row_count; n := n + k;
  delete from usage_paquets where recu_le < now() - interval '7 days'
    and not exists (select 1 from usage_evenements e where e.paquet = usage_paquets.id) and not exists (select 1 from usage_taches t where t.paquet = usage_paquets.id)
    and not exists (select 1 from usage_assistant a where a.paquet = usage_paquets.id);
  delete from usage_pauses where au is not null and au < now() - interval '7 days';
  delete from retours_actes where cree_le < now() - interval '2 hours';
  return n;
end
$$;
revoke all on function purger_usage(integer) from public, anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function purger_usage(integer) to service_role';
  end if;
end
$$;

commit;
