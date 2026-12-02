-- Gestion : migration 253 (lot V6, 02.12.2026), la liste des agences clientes et la fiche d'une agence, pour l'éditeur seul.
-- Retour en arrière : retour-253-editeur-agences.sql. Idempotente. Après la 252. Contrôle : verif-abonnement.mjs.
--
-- Filtre, tri et page se font ici : l'écran ne reçoit que les lignes qu'il montre, une liste de 500 agences s'ouvre comme une liste de 20.
-- L'organisation éditrice n'est pas une cliente : elle n'y figure jamais. Aucune donnée de client final n'est lue : des dates, des comptes,
-- le numéro WhatsApp de l'agence et sa dépense d'IA.

begin;

do $$ begin if to_regprocedure('public.mon_abonnement()') is null then raise exception 'migration 253 : jouer d''abord la 252'; end if; end $$;

-- La date à partir de laquelle l'agence peut être effacée, si elle a demandé sa fermeture (migration 249). Vide sans demande, ou sans la 249.
create or replace function agence_effacable_le(p_org uuid) returns timestamptz language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v timestamptz;
begin
  if to_regprocedure('public.fermeture_en_cours(uuid)') is not null then execute 'select public.fermeture_en_cours($1)' into v using p_org; end if;
  return v;
end
$$;
revoke all on function agence_effacable_le(uuid) from public, anon, authenticated;

-- Une ligne par agence, calculée. Interne : les deux fonctions ci-dessous vérifient d'abord qui demande.
-- usage_le : la dernière connexion ou la dernière écriture d'un compte de l'agence, la plus récente des deux.
create or replace function editeur_agences_lignes(p_org uuid default null)
returns table (id uuid, nom text, statut text, cree_le timestamptz, jour date, formule text, montant numeric, devise text, periode text, date_utile date,
  usage_le timestamptz, connexion_le timestamptz, comptes integer, entreprises integer, ia_cout numeric, ia_plafond numeric, ia_pct integer, whatsapp text, whatsapp_statut text, options text[], admin_email text, effacable_le timestamptz, alertes text[])
language sql stable security definer set search_path = public, pg_temp as $$
  select x.id, x.nom, x.statut, x.created_at, x.jour, x.formule, x.montant, x.devise, x.periode, x.date_utile, x.usage_le, x.connexion_le, x.comptes, x.entreprises,
    x.cout, x.plafond, x.pct, x.numero, x.wa_statut, x.options, x.admin_email, x.effacable_le,
    array_remove(array[
      case when x.statut = 'essai' and x.date_utile - x.jour between 0 and 7 then 'essai_fin' end,
      case when x.statut = 'impaye' then 'impaye' end,
      case when x.statut = 'actif' and x.date_utile - x.jour between 0 and 7 then 'echeance' end,
      -- La tâche planifiée (cron-abonnement.sql) aurait dû passer : elle manque, ou elle échoue.
      case when x.date_utile < x.jour then 'en_retard' end,
      case when x.statut = 'actif' and x.date_utile is null then 'sans_echeance' end,
      case when x.effacable_le is not null then 'fermeture' end,
      case when x.pct >= x.seuil then 'quota' end,
      case when 'assistant' = any (x.options) and x.plafond is null then 'quota_non_regle' end,
      case when 'whatsapp' = any (x.options) and coalesce(x.wa_statut, 'absent') not in ('actif', 'en_synchro') then 'whatsapp' end,
      case when x.statut in ('essai', 'actif', 'impaye') and x.connexion_le is null and x.created_at < now() - interval '2 days' then 'jamais_connectee' end,
      case when x.statut in ('essai', 'actif', 'impaye') and x.usage_le < now() - interval '14 days' then 'inactive' end
    ], null)
  from (
    select o.id, o.nom, o.statut, o.created_at, o.options, jour_organisation(o.id) jour, agence_effacable_le(o.id) effacable_le, a.formule, a.montant, a.devise, coalesce(a.periode, 'mois') periode,
      case o.statut when 'essai' then a.essai_fin when 'actif' then a.prochaine_echeance when 'impaye' then a.grace_fin end date_utile,
      greatest(c.connexion_le, e.ecriture_le) usage_le, c.connexion_le, coalesce(c.comptes, 0) comptes, coalesce(e.entreprises, 0) entreprises, c.admin_email,
      i.cout, q.ia_plafond_mois plafond, case when q.ia_plafond_mois > 0 then floor(i.cout / q.ia_plafond_mois * 100)::int when q.ia_plafond_mois = 0 then 100 end pct, coalesce(q.ia_seuil_alerte_pct, 80) seuil,
      w.numero_e164 numero, w.statut wa_statut
    from organisations o
    left join abonnements_organisation a on a.organisation_id = o.id
    left join quotas_organisation q on q.organisation_id = o.id
    left join whatsapp_comptes w on w.organisation_id = o.id and w.statut <> 'retire'
    -- last_sign_in_at lu en JSON : la colonne existe sur Supabase, pas forcément sur une base d'essai (comme invitations_en_attente, 230).
    left join lateral (select max(nullif(to_jsonb(u) ->> 'last_sign_in_at', '')::timestamptz) connexion_le, count(*) filter (where p.actif)::int comptes,
        (array_agg(p.email order by p.created_at) filter (where p.super_admin and p.actif))[1] admin_email
      from profils p join auth.users u on u.id = p.user_id where p.organisation_id = o.id) c on true
    left join lateral (select count(*)::int entreprises, max(d.created_at) ecriture_le
      from entites t left join lateral (select j.created_at from journal j where j.entite_id = t.id order by j.created_at desc limit 1) d on true where t.organisation_id = o.id) e on true
    cross join lateral (select assistant_cout_depuis(o.id, quota_ia_debut_mois(o.id, quota_ia_maintenant())) cout) i
    where (p_org is null or o.id = p_org) and not organisation_hors_cycle(o.id)
  ) x
$$;

-- p : recherche (nom, adresse de l'administration, numéro), statuts (liste), alerte (« toutes » ou un code), tri, sens, limite, decalage.
-- Rend { total, agences, comptes: { statut: n }, alertes: n, lignes }. total compte le filtre, agences compte tout.
create or replace function editeur_agences(p jsonb default '{}') returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_q text := lower(btrim(coalesce(p ->> 'recherche', '')));
  v_statuts text[] := case when jsonb_typeof(p -> 'statuts') = 'array' then (select array_agg(s) from jsonb_array_elements_text(p -> 'statuts') s) end;
  v_alerte text := nullif(p ->> 'alerte', '');
  v_tri text := coalesce(nullif(p ->> 'tri', ''), 'nom');
  v_desc boolean := coalesce(p ->> 'sens', '') = 'desc';
  v_limite integer := least(greatest(coalesce((p ->> 'limite')::integer, 50), 1), 100);
  v_decalage integer := greatest(coalesce((p ->> 'decalage')::integer, 0), 0);
begin
  if not est_plateforme() then raise exception 'Réservé à l''éditeur du logiciel' using errcode = '42501'; end if;
  if v_tri not in ('nom', 'statut', 'echeance', 'usage', 'quota', 'cree') then raise exception 'Tri inconnu' using errcode = '22023'; end if;
  return (
    with tout as materialized (select * from editeur_agences_lignes()),
    filtre as (
      select * from tout t
      where (v_q = '' or position(v_q in lower(t.nom)) > 0 or position(v_q in lower(coalesce(t.admin_email, ''))) > 0 or (v_q ~ '[0-9]{3}' and position(regexp_replace(v_q, '[^0-9]', '', 'g') in coalesce(t.whatsapp, '')) > 0))
        and (v_statuts is null or t.statut = any (v_statuts))
        and (v_alerte is null or (v_alerte = 'toutes' and cardinality(t.alertes) > 0) or v_alerte = any (t.alertes))
    ),
    rang as (
      select f.*, row_number() over (order by
        case when v_tri = 'statut' and not v_desc then array_position(array['impaye', 'essai', 'actif', 'lecture_seule', 'suspendu'], f.statut) end,
        case when v_tri = 'statut' and v_desc then array_position(array['impaye', 'essai', 'actif', 'lecture_seule', 'suspendu'], f.statut) end desc,
        case when v_tri = 'echeance' and not v_desc then f.date_utile end nulls last, case when v_tri = 'echeance' and v_desc then f.date_utile end desc nulls last,
        case when v_tri = 'usage' and not v_desc then f.usage_le end nulls last, case when v_tri = 'usage' and v_desc then f.usage_le end desc nulls last,
        case when v_tri = 'quota' and not v_desc then f.ia_pct end nulls last, case when v_tri = 'quota' and v_desc then f.ia_pct end desc nulls last,
        case when v_tri = 'cree' and not v_desc then f.cree_le end, case when v_tri = 'cree' and v_desc then f.cree_le end desc,
        case when v_tri = 'nom' and v_desc then lower(f.nom) end desc, lower(f.nom), f.id) n
      from filtre f
    )
    select jsonb_build_object('total', (select count(*) from filtre), 'agences', (select count(*) from tout), 'alertes', (select count(*) from tout where cardinality(alertes) > 0),
      'comptes', coalesce((select jsonb_object_agg(s.statut, s.n) from (select statut, count(*) n from tout group by 1) s), '{}'::jsonb),
      'lignes', coalesce((select jsonb_agg(to_jsonb(r) - 'n' order by r.n) from rang r where r.n > v_decalage and r.n <= v_decalage + v_limite), '[]'::jsonb)));
end
$$;

create or replace function editeur_agence(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_ligne jsonb;
begin
  if not est_plateforme() then raise exception 'Réservé à l''éditeur du logiciel' using errcode = '42501'; end if;
  select to_jsonb(l) into v_ligne from editeur_agences_lignes(p_org) l;
  if v_ligne is null then raise exception 'Agence introuvable' using errcode = 'P0002'; end if;
  return v_ligne || jsonb_build_object(
    'abonnement', (select to_jsonb(a) - 'organisation_id' from abonnements_organisation a where a.organisation_id = p_org),
    'defauts', (select to_jsonb(d) from abonnement_defauts() d),
    'encaissements', coalesce((select jsonb_agg(to_jsonb(e) - 'organisation_id' - 'cree_par' order by e.recu_le desc, e.cree_le desc) from (select * from abonnements_encaissements x where x.organisation_id = p_org order by x.recu_le desc, x.cree_le desc limit 120) e), '[]'::jsonb),
    'historique', coalesce((select jsonb_agg(to_jsonb(h) - 'organisation_id' - 'par' order by h.id desc) from (select * from abonnements_historique x where x.organisation_id = p_org order by x.id desc limit 120) h), '[]'::jsonb));
end
$$;

revoke all on function editeur_agences_lignes(uuid) from public, anon, authenticated;
revoke all on function editeur_agences(jsonb), editeur_agence(uuid) from public, anon;
grant execute on function editeur_agences(jsonb), editeur_agence(uuid) to authenticated;

select verifier_verrou_abonnement();
commit;
