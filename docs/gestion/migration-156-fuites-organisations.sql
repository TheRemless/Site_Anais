-- Gestion : migration 156, fuites entre organisations (lot L2 de l'audit du 29.11.2026, IS-1, IS-2, IS-4, IS-7, IS-8, IS-9 et EX-8).
--
-- 1. recalculer_dossier(uuid) n'est plus appelable par un compte connecté. Seuls les déclencheurs (fonctions en security definer, donc le
--    propriétaire) l'appellent : rien ne change à l'écran ni dans les résumés des dossiers.
-- 2. agent_carte_envoyee(uuid) ne répond vrai que pour une carte que la personne peut lire (règle de agent_cartes : agent_ma_conversation).
--    Une carte d'une autre organisation répond faux, comme une carte inconnue. Sans session (clé de service) la réponse reste entière.
-- 3. organisation_editrice() : l'organisation de l'éditeur du logiciel (un compte actif avec profils.plateforme rattaché à une organisation),
--    sinon la plus ancienne organisation (celle d'avant la migration 42). Même règle que organisationEditrice() de assistant/budget.js.
-- 4. sauvegarde_etat() : l'éditeur, ou les administrateurs de l'organisation éditrice. Les administrateurs des autres organisations reçoivent
--    null (pas de bandeau). Anaïs garde le bandeau.
-- 5. assistant_budget_etat() et regler_plafond_assistant() : même garde que sauvegarde_etat. Une autre organisation ne lit plus la dépense
--    commune et ne règle plus le plafond commun (IS-1, IS-2, relecture R374-01). Zwald inchangé ; le budget par organisation reste le lot L9.
-- 6. assistant_alertes : les clés portent l'organisation (« <organisation>:<mois>:<seuil>:<plafond> », « <organisation>:credit:<jour> »).
--    Les clés déjà posées prennent le préfixe de l'organisation éditrice : une alerte déjà envoyée ce mois-ci ne repart pas.
--
-- Ne change pas assistant_cout_depuis(timestamptz) ni assistant_budget : le budget par organisation est le lot L9.
-- Rejouable sans effet. Retour en arrière : retour-156-fuites-organisations.sql. Contrôle : verif-fuites-organisations.mjs.

begin;

-- ---- 1. recalculer_dossier : déclencheurs seulement ---------------------------------------------------------------------------------
revoke all on function recalculer_dossier(uuid) from public, anon, authenticated;

-- ---- 2. agent_carte_envoyee : une carte lisible seulement ------------------------------------------------------------------------------
create or replace function agent_carte_envoyee(c uuid) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from ameliorations a where a.carte_id = c and a.issue_numero is not null)
    and (auth.uid() is null or exists (select 1 from agent_cartes k where k.id = c and agent_ma_conversation(k.conversation_id)));
$$;
revoke all on function agent_carte_envoyee(uuid) from public, anon;
grant execute on function agent_carte_envoyee(uuid) to authenticated;

-- ---- 3. L'organisation éditrice -----------------------------------------------------------------------------------------------------
create or replace function organisation_editrice() returns uuid language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(
    (select p.organisation_id from profils p join organisations o on o.id = p.organisation_id
      where p.plateforme and p.actif order by p.created_at, p.user_id limit 1),
    (select o.id from organisations o order by o.created_at, o.id limit 1)
  );
$$;
revoke all on function organisation_editrice() from public, anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function organisation_editrice() to service_role';
  end if;
end
$$;

-- ---- 4. sauvegarde_etat : l'éditeur et l'organisation éditrice ---------------------------------------------------------------------
create or replace function sauvegarde_etat() returns json
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  s sauvegarde_suivi;
begin
  if not (
    est_plateforme()
    or (mon_organisation() = organisation_editrice()
        and (est_super_admin() or exists (select 1 from entites e where a_permission(e.id, 'reglages.ecrire') and a_permission(e.id, 'journal.voir'))))
  ) then
    return null;
  end if;
  select * into s from sauvegarde_suivi where id;
  return json_build_object('dernier_essai', s.dernier_essai, 'dernier_succes', s.dernier_succes, 'dernier_echec', s.dernier_echec, 'lignes', s.lignes, 'message', s.message, 'maintenant', now());
end
$$;
revoke all on function sauvegarde_etat() from public, anon;
grant execute on function sauvegarde_etat() to authenticated;

-- ---- 5. Budget de l'IA : l'éditeur et l'organisation éditrice ----------------------------------------------------------------------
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

-- ---- 6. assistant_alertes : clés par organisation -------------------------------------------------------------------------------------
alter table assistant_alertes drop constraint if exists assistant_alertes_cle_check;
alter table assistant_alertes add constraint assistant_alertes_cle_check check (length(cle) between 1 and 80);
-- Une clé sans préfixe d'organisation (36 caractères puis « : ») prend celui de l'organisation éditrice.
update assistant_alertes set cle = organisation_editrice()::text || ':' || cle
where organisation_editrice() is not null and cle !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:'
  and not exists (select 1 from assistant_alertes b where b.cle = organisation_editrice()::text || ':' || assistant_alertes.cle);
delete from assistant_alertes where cle !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:' and organisation_editrice() is not null;

commit;
