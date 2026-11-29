-- Retour en arrière de la migration 156 (fuites entre organisations) : les fonctions reprennent leur texte des migrations 54, 131, 133 et 66,
-- les clés d'assistant_alertes perdent leur préfixe d'organisation. Aucune ligne métier n'est touchée.
-- À appliquer avant de redéployer les fonctions « rappels » et « ameliorations » d'avant la migration 156 (elles posent des clés sans préfixe).
begin;

grant execute on function recalculer_dossier(uuid) to authenticated;

create or replace function agent_carte_envoyee(c uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from ameliorations a where a.carte_id = c and a.issue_numero is not null);
$$;
revoke all on function agent_carte_envoyee(uuid) from public, anon;
grant execute on function agent_carte_envoyee(uuid) to authenticated;

create or replace function sauvegarde_etat() returns json
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  s sauvegarde_suivi;
begin
  if not (est_super_admin() or exists (select 1 from entites e where a_permission(e.id, 'reglages.ecrire') and a_permission(e.id, 'journal.voir'))) then
    return null;
  end if;
  select * into s from sauvegarde_suivi where id;
  return json_build_object('dernier_essai', s.dernier_essai, 'dernier_succes', s.dernier_succes, 'dernier_echec', s.dernier_echec, 'lignes', s.lignes, 'message', s.message, 'maintenant', now());
end
$$;
revoke all on function sauvegarde_etat() from public, anon;
grant execute on function sauvegarde_etat() to authenticated;

create or replace function assistant_budget_etat() returns json language plpgsql stable security definer set search_path = public as $$
declare
  debut timestamptz := (date_trunc('month', now() at time zone 'Asia/Bangkok')) at time zone 'Asia/Bangkok';
  b assistant_budget;
begin
  if not (est_super_admin() or exists (select 1 from entites e where a_permission(e.id, 'reglages.ecrire') and a_permission(e.id, 'journal.voir'))) then
    return null;
  end if;
  select * into b from assistant_budget where id;
  return json_build_object(
    'cout_mois', (select coalesce(sum(cout_estime_usd), 0) from assistant_journal where cree_le >= debut),
    'plafond', coalesce(b.plafond_mois_usd, 50),
    'seuil', coalesce(b.seuil_alerte_pct, 80),
    'debut', debut,
    'peut_regler', est_super_admin()
  );
end
$$;
revoke all on function assistant_budget_etat() from public, anon;
grant execute on function assistant_budget_etat() to authenticated;

create or replace function regler_plafond_assistant(plafond numeric, seuil smallint default null) returns void language plpgsql security definer set search_path = public as $$
begin
  if not est_super_admin() then raise exception 'réservé à l''administratrice générale' using errcode = '42501'; end if;
  insert into assistant_budget (id, plafond_mois_usd, seuil_alerte_pct, maj_le, maj_par)
  values (true, plafond, coalesce(seuil, 80), now(), auth.uid())
  on conflict (id) do update set plafond_mois_usd = excluded.plafond_mois_usd, seuil_alerte_pct = coalesce(seuil, assistant_budget.seuil_alerte_pct), maj_le = now(), maj_par = auth.uid();
end
$$;
revoke all on function regler_plafond_assistant(numeric, smallint) from public, anon;
grant execute on function regler_plafond_assistant(numeric, smallint) to authenticated;

-- Les clés de l'organisation éditrice perdent leur préfixe ; celles des autres organisations n'avaient pas d'équivalent avant : retirées.
delete from assistant_alertes a
where a.cle like organisation_editrice()::text || ':%'
  and exists (select 1 from assistant_alertes b where b.cle = substr(a.cle, 38));
update assistant_alertes set cle = substr(cle, 38) where cle like organisation_editrice()::text || ':%';
delete from assistant_alertes where cle ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:';
alter table assistant_alertes drop constraint if exists assistant_alertes_cle_check;
alter table assistant_alertes add constraint assistant_alertes_cle_check check (length(cle) between 1 and 40);

drop function if exists organisation_editrice();

commit;
