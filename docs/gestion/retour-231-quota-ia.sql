-- Retour en arrière de la migration 231 (quota IA par organisation). Les fonctions d'avant reprennent leur définition de la 52 (dépense
-- de toute la plateforme) et de la 156 (budget et plafond de l'organisation éditrice) au caractère près ; le journal de l'assistant se relit
-- avec une session comme avant ; les tables du quota, leur journal et les réservations sont supprimés. assistant_budget n'a jamais cessé
-- d'être tenu à jour : le plafond réglé entre-temps pour l'organisation éditrice y est. Les quotas des autres organisations sont perdus
-- (l'IA de ces organisations reste alors gardée par le seul plafond commun, comme avant). Rejouable.
-- Un droit reste, exprès (R399-13) : « grant execute on assistant_cout_depuis(timestamptz) to service_role », posé par la 231. Sur Supabase,
-- la clé de service a ce droit par défaut sur toute fonction créée par le propriétaire du schéma (commentaire de la migration 52) : la base
-- d'avant l'avait déjà et les fonctions d'avant en ont besoin. Le révoquer ici couperait leur plafond. Seule une base de contrôle (PGlite,
-- Postgres jetable, sans droits par défaut) montre cette différence.
begin;

drop trigger if exists quota_ia_journal_arrive on assistant_journal;
drop trigger if exists assistant_journal_organisation on assistant_journal;
drop function if exists quota_ia_journal_arrive();
drop function if exists assistant_journal_organisation();
drop function if exists quota_ia_reserver(uuid, text, uuid, numeric);
drop function if exists quota_ia_reserver(uuid, text, uuid, numeric, text);
drop function if exists quota_ia_liberer(uuid);
drop function if exists quota_ia_lire(uuid);
drop function if exists quota_ia_bilan();
drop function if exists quota_ia_etat();
drop function if exists quota_ia_organisations();
drop function if exists quota_ia_fournisseur();
drop function if exists regler_quota_organisation(uuid, jsonb);
drop policy if exists "journal lu si dollars" on assistant_journal;
drop function if exists assistant_journal_lignes(uuid[], timestamptz);
drop function if exists quota_ia_voit_dollars();
drop function if exists quota_ia_dollars_organisation(uuid);
drop function if exists quota_ia_contact();
drop function if exists quota_ia_estimation(uuid, text);
drop function if exists quota_ia_plancher(text);

-- Migration 52, au caractère près.
create or replace function assistant_cout_depuis(debut timestamptz) returns numeric language sql stable security definer set search_path = public as $$
  select coalesce(sum(cout_estime_usd), 0) from assistant_journal where cree_le >= debut;
$$;
revoke all on function assistant_cout_depuis(timestamptz) from public, anon, authenticated;
drop function if exists assistant_cout_depuis(uuid, timestamptz);

-- Migration 156, au caractère près.
create or replace function assistant_budget_etat() returns json language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  debut timestamptz := (date_trunc('month', now() at time zone 'Asia/Bangkok')) at time zone 'Asia/Bangkok';
  b assistant_budget;
begin
  if not (
    est_plateforme()
    or (mon_organisation() = organisation_editrice()
        and (est_super_admin() or exists (select 1 from entites e where a_permission(e.id, 'reglages.ecrire') and a_permission(e.id, 'journal.voir'))))
  ) then
    return null;
  end if;
  select * into b from assistant_budget where id;
  return json_build_object(
    'cout_mois', (select coalesce(sum(cout_estime_usd), 0) from assistant_journal where cree_le >= debut),
    'plafond', coalesce(b.plafond_mois_usd, 50),
    'seuil', coalesce(b.seuil_alerte_pct, 80),
    'debut', debut,
    'peut_regler', est_plateforme() or est_super_admin()
  );
end
$$;
revoke all on function assistant_budget_etat() from public, anon;
grant execute on function assistant_budget_etat() to authenticated;

create or replace function regler_plafond_assistant(plafond numeric, seuil smallint default null) returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not (est_plateforme() or (est_super_admin() and mon_organisation() = organisation_editrice())) then
    raise exception 'réservé à l''administratrice générale' using errcode = '42501';
  end if;
  insert into assistant_budget (id, plafond_mois_usd, seuil_alerte_pct, maj_le, maj_par)
  values (true, plafond, coalesce(seuil, 80), now(), auth.uid())
  on conflict (id) do update set plafond_mois_usd = excluded.plafond_mois_usd, seuil_alerte_pct = coalesce(seuil, assistant_budget.seuil_alerte_pct), maj_le = now(), maj_par = auth.uid();
end
$$;
revoke all on function regler_plafond_assistant(numeric, smallint) from public, anon;
grant execute on function regler_plafond_assistant(numeric, smallint) to authenticated;

drop function if exists quota_ia_famille(text);
drop function if exists quota_ia_debut_mois(uuid, timestamptz);
drop function if exists quota_ia_reprise(uuid, timestamptz);
drop function if exists quota_ia_mois(uuid, timestamptz);
drop function if exists quota_ia_maintenant();

drop table if exists quotas_reservations;
drop table if exists quotas_journal;
drop table if exists quotas_organisation;

drop index if exists assistant_journal_organisation;
alter table assistant_journal drop column if exists organisation_id;

commit;
