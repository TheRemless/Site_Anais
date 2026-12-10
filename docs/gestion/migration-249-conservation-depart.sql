-- Gestion : migration 249, durées de conservation réglables et départ d'une agence (demande de fermeture, export, effacement par l'éditeur).
-- Retour en arrière : retour-249-conservation-depart.sql. Idempotente. Après la 248.
-- ORDRE : la 251 raccorde export_exclues() et les fonctions de départ à l'abonnement. Rejouer la 249 après elle les remplace, puis rappelle poser_verrou_abonnement()
-- à la dernière ligne, dans la même transaction : les notes de l'éditeur ne redeviennent jamais exportables. Ne pas rejouer une partie de ce fichier.
-- RIEN NE SE PURGE en la jouant : la purge est éteinte pour chaque organisation, existante ou future, tant que son administration ne l'allume pas,
-- et elle ne tourne que si cron-conservation.sql est posé à la main.
--
--   * conservation_familles() : les familles, leur défaut, leurs bornes et la condition qui dit « cette ligne est trop vieille ». Le compte à blanc de
--     l'écran et la purge lisent la même condition. Les défauts sont prudents et à valider par un juriste ;
--   * les purges qui existaient déjà (WhatsApp : 30 et 90 jours ; corbeille et notifications : 90 jours) continuent comme avant, purge allumée ou non :
--     pour ces familles, le réglage ne peut que raccourcir ;
--   * fermetures_organisation : une demande datée, jamais un statut de plus. organisations.statut (migration 42) reste à l'éditeur. Pendant la
--     rétractation l'agence travaille normalement et peut annuler ;
--   * effacer_organisation : l'éditeur seul, à blanc d'abord, après la rétractation et après un export téléchargé par l'agence (ou sa renonciation, notée par
--     l'éditeur). Jamais l'organisation éditrice ni la dernière. Ce qu'elle efface : la base, les comptes et les fichiers du projet. PAS les sauvegardes déjà
--     faites, qui gardent l'agence jusqu'à leur propre suppression : l'écran le dit, et rien ici ne promet autre chose ;
--   * journaux_archives reste (migration 215 : ses lignes survivent exprès à une organisation supprimée), sans son auteur : les coûts d'IA et les choix d'option se lisent
--     encore, plus le nom ni l'identifiant de qui les a faits (décision du propriétaire, 03.12.2026). L'aperçu les compte.

begin;

do $$
begin
  if to_regprocedure('public.filtre_organisation(text,text)') is null or to_regclass('public.effacements') is null then raise exception 'migration 249 : jouer d''abord la 248'; end if;
end
$$;

-- ---- 1. Durées -----------------------------------------------------------------------------------------------------------------------------------------------
create table if not exists conservation_durees (
  organisation_id uuid references organisations (id) on delete cascade,  -- vide : le défaut de la plateforme
  famille text not null check (famille ~ '^[a-z_]{3,40}$'),
  jours integer not null check (jours between 1 and 3650),
  maj_le timestamptz not null default now(),
  maj_par uuid,
  unique nulls not distinct (organisation_id, famille)
);
alter table conservation_durees enable row level security;
revoke all on conservation_durees from public, anon, authenticated;

create table if not exists conservation_etat (
  organisation_id uuid primary key references organisations (id) on delete cascade,
  active boolean not null default false,
  modifie_le timestamptz not null default now(),
  modifie_par uuid,
  dernier_passage timestamptz,
  dernier_bilan jsonb not null default '{}'
);
alter table conservation_etat enable row level security;
revoke all on conservation_etat from public, anon, authenticated;

-- $1 : l'organisation, $2 : la date limite. « x » : la ligne. La rétractation (fermeture) est une durée sans table.
create or replace function conservation_familles() returns table (rang integer, famille text, defaut integer, mini integer, maxi integer, nom_table text, condition text)
language sql immutable set search_path = public, pg_temp as $$
  values
    -- L'argent de ce qui existe reste hors de toute purge tant qu'un juriste n'a pas tranché : la même règle que l'effacement d'une personne (migration 248, section 3). Un dossier
    -- que quelqu'un a supprimé n'est pas protégé, payé ou non.
    (1, 'journal', 1095, 90, 3650, 'journal', 'x.created_at < $2 and not journal_comptable(x.table_name)'),
    (2, 'demandes_site', 365, 30, 3650, 'demandes_site', 'x.dossier_id is null and x.statut <> ''confirmee'' and coalesce(x.traitee_le, x.created_at) < $2'),
    -- Une version encore utile à la restauration d'un dossier de la corbeille reste.
    (3, 'documents_historique', 365, 30, 3650, 'documents_historique', 'x.archive_le < $2 and not historique_comptable(x.document_id, x.ligne) and not exists (select 1 from public.corbeille c where c.table_name = ''dossiers'' and c.ligne ->> ''id'' = x.dossier_id::text)'),
    (4, 'whatsapp_evenements', 30, 7, 30, 'whatsapp_evenements', 'x.traite_le is not null and x.recu_le < $2'),
    (5, 'whatsapp_medias', 90, 7, 90, 'whatsapp_messages', 'x.envoye_le < $2 and exists (select 1 from jsonb_array_elements(x.medias) m where m ->> ''statut'' = ''copie'' and m ->> ''chemin'' is not null)'),
    (6, 'corbeille', 90, 7, 90, 'corbeille', 'x.supprime_le < $2 and x.table_name = ''dossiers'''),
    (7, 'notifications', 90, 7, 90, 'notifications', 'x.cree_le < $2'),
    -- Les fichiers des dossiers partis avant la 248, restés au stockage (depuis, ils partent avec leur dossier) : ce n'est pas une table (fichiers_oublies).
    (8, 'fichiers_oublies', 365, 30, 3650, 'dossiers_disparus', null),
    (90, 'fermeture', 30, 14, 365, null, null)
$$;
revoke all on function conservation_familles() from public, anon, authenticated;

create or replace function conservation_jours(p_org uuid, p_famille text) returns integer language sql stable security definer set search_path = public, pg_temp as $$
  select least(greatest(coalesce((select jours from conservation_durees where organisation_id = p_org and famille = f.famille), (select jours from conservation_durees where organisation_id is null and famille = f.famille), f.defaut), f.mini), f.maxi)
  from conservation_familles() f where f.famille = p_famille
$$;
revoke all on function conservation_jours(uuid, text) from public, anon, authenticated;

-- Seulement un dossier dont la base a noté la suppression. Un fichier dont le dossier n'est connu nulle part a pu arriver après une sauvegarde restaurée : il reste.
create or replace function fichiers_oublies(p_org uuid, p_limite timestamptz) returns setof text language sql stable security definer set search_path = public, pg_temp as $$
  select o.name from storage.objects o where o.bucket_id = 'pieces' and split_part(o.name, '/', 1) in (select id::text from entites where organisation_id = p_org)
    and split_part(o.name, '/', 2) in (select x.dossier_id::text from dossiers_disparus x join entites e on e.id = x.entite_id where e.organisation_id = p_org and x.disparu_le < p_limite)
    and dossier_disparu(split_part(o.name, '/', 2)) and not exists (select 1 from pieces_jointes p where p.chemin = o.name) and not exists (select 1 from fichiers_a_effacer f where f.seau = o.bucket_id and f.chemin = o.name)
$$;
revoke all on function fichiers_oublies(uuid, timestamptz) from public, anon, authenticated;

-- Une organisation, ses familles. À blanc : des comptes. Pour de vrai : au plus p_limite lignes par famille et par passage, les plus anciennes d'abord sont
-- reprises au passage suivant. Les fichiers des médias entrent dans la file de la migration 248.
create or replace function conservation_passer(p_org uuid, p_essai boolean, p_limite integer default 5000) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  f record;
  ou text;
  n integer;
  sortie jsonb := '{}';
  limite timestamptz;
begin
  for f in select * from conservation_familles() where nom_table is not null order by rang loop
    if to_regclass('public.' || quote_ident(f.nom_table)) is null then continue; end if;
    limite := now() - make_interval(days => conservation_jours(p_org, f.famille));
    if f.famille = 'fichiers_oublies' then
      if p_essai then select count(*) into n from fichiers_oublies(p_org, limite);
      else
        insert into fichiers_a_effacer (organisation_id, seau, chemin) select p_org, 'pieces', y from fichiers_oublies(p_org, limite) y limit p_limite on conflict do nothing;
        get diagnostics n = row_count;
      end if;
      sortie := sortie || jsonb_build_object(f.famille, n);
      continue;
    end if;
    ou := format('(%s) and (%s)', filtre_organisation(f.nom_table), f.condition);
    if p_essai then
      execute format('select count(*) from public.%I x where %s', f.nom_table, ou) into n using p_org, limite;
    elsif f.famille = 'whatsapp_medias' then
      execute format($q$
        with cible as (select x.id, x.medias from public.whatsapp_messages x where %s limit $3 for update skip locked),
        file as (insert into public.fichiers_a_effacer (organisation_id, seau, chemin)
          select distinct $1, 'whatsapp', m ->> 'chemin' from cible, jsonb_array_elements(cible.medias) m where m ->> 'statut' = 'copie' and m ->> 'chemin' like $1::text || '/%%' on conflict do nothing)
        update public.whatsapp_messages w set medias = (select jsonb_agg(case when m ->> 'statut' = 'copie' then m || '{"statut": "efface", "chemin": null}' else m end order by r) from jsonb_array_elements(w.medias) with ordinality z(m, r))
        from cible where w.id = cible.id$q$, ou) using p_org, limite, p_limite;
      get diagnostics n = row_count;
    else
      execute format('delete from public.%I d where d.ctid = any (array(select x.ctid from public.%I x where %s limit $3 for update skip locked))', f.nom_table, f.nom_table, ou) using p_org, limite, p_limite;
      get diagnostics n = row_count;
    end if;
    sortie := sortie || jsonb_build_object(f.famille, n);
  end loop;
  return sortie;
end
$$;
revoke all on function conservation_passer(uuid, boolean, integer) from public, anon, authenticated;

-- La tâche planifiée : les organisations qui l'ont allumée, l'une après l'autre. L'échec de l'une n'arrête pas les autres.
create or replace function purger_conservation() returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  o record;
  b jsonb;
  total integer;
  sortie jsonb := '{}';
begin
  for o in select organisation_id from conservation_etat where active order by dernier_passage nulls first loop
    begin
      b := conservation_passer(o.organisation_id, false);
      total := (select coalesce(sum(v::integer), 0) from jsonb_each_text(b) x(k, v));
      update conservation_etat set dernier_passage = now(), dernier_bilan = b where organisation_id = o.organisation_id;
      if total > 0 then insert into journal (organisation_id, table_name, action, cible, libelle, details) values (o.organisation_id, 'conservation', 'delete', o.organisation_id::text, '', b); end if;
      sortie := sortie || jsonb_build_object(o.organisation_id::text, b);
    exception when others then
      update conservation_etat set dernier_passage = now(), dernier_bilan = jsonb_build_object('erreur', sqlstate) where organisation_id = o.organisation_id;
      raise warning 'conservation : organisation % non purgée (%)', o.organisation_id, sqlerrm;
    end;
  end loop;
  return sortie;
end
$$;
revoke all on function purger_conservation() from public, anon, authenticated;

create or replace function conservation_lire(p_org uuid default null) returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  org uuid := mon_organisation();
  c jsonb;
  e conservation_etat;
begin
  if org is null or not coalesce(est_super_admin(), false) or coalesce(p_org, org) <> org then raise exception 'Réservé à l''administration générale' using errcode = '42501'; end if;
  c := conservation_passer(org, true);
  select * into e from conservation_etat where organisation_id = org;
  return jsonb_build_object('active', coalesce(e.active, false), 'modifie_le', e.modifie_le, 'dernier_passage', e.dernier_passage, 'dernier_bilan', coalesce(e.dernier_bilan, '{}'::jsonb),
    'familles', (select jsonb_agg(jsonb_build_object('famille', f.famille, 'jours', conservation_jours(org, f.famille), 'defaut', conservation_jours(null, f.famille), 'mini', f.mini, 'maxi', f.maxi,
      'propre', exists (select 1 from conservation_durees d where d.organisation_id = org and d.famille = f.famille), 'a_purger', (c ->> f.famille)::integer) order by f.rang) from conservation_familles() f where f.nom_table is not null));
end
$$;
revoke all on function conservation_lire(uuid) from public, anon;
grant execute on function conservation_lire(uuid) to authenticated;

-- p_durees : { famille: jours } ; null rend le défaut. p_active : allumer ou éteindre, null ne change rien. p_plateforme : le défaut commun, à l'éditeur.
create or replace function conservation_regler(p_durees jsonb default '{}', p_active boolean default null, p_plateforme boolean default false, p_org uuid default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  org uuid := case when p_plateforme then null else mon_organisation() end;
  f record;
  k text;
  v jsonb;
  avant jsonb := '{}';
begin
  if p_plateforme and not coalesce(est_plateforme(), false) then raise exception 'Réservé à l''éditeur du logiciel' using errcode = '42501'; end if;
  if not p_plateforme and (org is null or not est_super_admin() or coalesce(p_org, org) <> org) then raise exception 'Réservé à l''administration générale' using errcode = '42501'; end if;
  if jsonb_typeof(coalesce(p_durees, '{}'::jsonb)) <> 'object' then raise exception 'Durées attendues' using errcode = '22023'; end if;
  for k, v in select * from jsonb_each(coalesce(p_durees, '{}'::jsonb)) loop
    select * into f from conservation_familles() x where x.famille = k and (x.nom_table is not null or p_plateforme);
    if not found then raise exception 'Famille de données inconnue' using errcode = '22023'; end if;
    avant := avant || jsonb_build_object(k, jsonb_build_object('avant', conservation_jours(org, k), 'apres', v));
    if jsonb_typeof(v) = 'null' then delete from conservation_durees where organisation_id is not distinct from org and famille = k;
    elsif jsonb_typeof(v) <> 'number' or (v #>> '{}') !~ '^\d{1,4}$' or (v #>> '{}')::integer not between f.mini and f.maxi then raise exception 'Durée hors limites : de % à % jours', f.mini, f.maxi using errcode = '22023';
    else
      insert into conservation_durees (organisation_id, famille, jours, maj_par) values (org, k, (v #>> '{}')::integer, auth.uid())
        on conflict (organisation_id, famille) do update set jours = excluded.jours, maj_le = now(), maj_par = excluded.maj_par;
    end if;
  end loop;
  if p_plateforme then return jsonb_build_object('ok', true); end if;
  if p_active is not null then
    avant := avant || jsonb_build_object('active', jsonb_build_object('avant', coalesce((select active from conservation_etat where organisation_id = org), false), 'apres', p_active));
    insert into conservation_etat (organisation_id, active, modifie_par) values (org, p_active, auth.uid())
      on conflict (organisation_id) do update set active = excluded.active, modifie_le = now(), modifie_par = excluded.modifie_par;
  end if;
  if avant <> '{}'::jsonb then insert into journal (organisation_id, user_id, table_name, action, cible, libelle, details) values (org, auth.uid(), 'conservation', 'update', org::text, '', avant); end if;
  return conservation_lire();
end
$$;
revoke all on function conservation_regler(jsonb, boolean, boolean, uuid) from public, anon;
grant execute on function conservation_regler(jsonb, boolean, boolean, uuid) to authenticated;

-- ---- 2. Demander la fermeture --------------------------------------------------------------------------------------------------------------------------------
create table if not exists fermetures_organisation (
  organisation_id uuid primary key references organisations (id) on delete cascade,
  demandee_le timestamptz not null default now(),
  demandee_par uuid,
  effacable_le timestamptz not null,
  annulee_le timestamptz,
  annulee_par uuid,
  export_debuts jsonb not null default '{}',-- { compte: début de son export en cours }
  exporte_le timestamptz,                  -- DÉBUT du dernier export complet téléchargé depuis la demande : ce qui a été écrit pendant qu'il tournait peut y manquer
  exporte_manquants integer not null default 0
);
alter table fermetures_organisation enable row level security;
revoke all on fermetures_organisation from public, anon, authenticated;

-- La date à partir de laquelle l'éditeur peut effacer, vide sans demande en cours. L'éditeur pour toute agence, l'administration générale pour la sienne,
-- refusée aux autres.
create or replace function fermeture_en_cours(p_org uuid) returns timestamptz language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not coalesce(est_plateforme() or coalesce(p_org = mon_organisation(), false) and est_super_admin(), false) then raise exception 'Réservé à l''éditeur et à l''administration de cette agence' using errcode = '42501'; end if;
  return (select f.effacable_le from fermetures_organisation f where f.organisation_id = p_org and f.annulee_le is null);
end
$$;
revoke all on function fermeture_en_cours(uuid) from public, anon;
grant execute on function fermeture_en_cours(uuid) to authenticated;

create or replace function fermeture_etat(p_org uuid default null) returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  org uuid := mon_organisation();
begin
  if (not coalesce(est_plateforme(), false) and (org is null or not coalesce(est_super_admin(), false))) or coalesce(p_org, org) is distinct from org then raise exception 'Réservé à l''administration générale' using errcode = '42501'; end if;
  return jsonb_build_object(
    'organisation', (select nom from organisations where id = org), 'delai', conservation_jours(null, 'fermeture'), 'editrice', org is not distinct from organisation_editrice(),
    'demande', (select jsonb_build_object('demandee_le', demandee_le, 'effacable_le', effacable_le, 'exporte_le', exporte_le) from fermetures_organisation where organisation_id = org and annulee_le is null),
    'demandes', case when est_plateforme() then (select coalesce(jsonb_agg(jsonb_build_object('organisation_id', o.id, 'nom', o.nom, 'demandee_le', f.demandee_le, 'effacable_le', f.effacable_le, 'exporte_le', f.exporte_le) order by f.effacable_le), '[]'::jsonb)
      from fermetures_organisation f join organisations o on o.id = f.organisation_id where f.annulee_le is null) else '[]'::jsonb end);
end
$$;
revoke all on function fermeture_etat(uuid) from public, anon;
grant execute on function fermeture_etat(uuid) to authenticated;

-- Prévenir l'éditeur et l'administration, avec le type d'alerte des comptes (migration 242) : il ne se coupe ni pour un rôle ni pour l'organisation.
create or replace function alerter_fermeture(p_org uuid, p_demande boolean) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_nom text := (select nom from organisations where id = p_org);
  t jsonb;
begin
  t := case when p_demande then jsonb_build_object(
      'fr', jsonb_build_object('titre', 'Fermeture demandée', 'corps', v_nom || ' : la fermeture de l''agence a été demandée. Elle s''annule dans Administration, Données et conservation.'),
      'en', jsonb_build_object('titre', 'Closure requested', 'corps', v_nom || ': closing the agency has been requested. It can be cancelled in Administration, Data and retention.'))
    else jsonb_build_object(
      'fr', jsonb_build_object('titre', 'Fermeture annulée', 'corps', v_nom || ' : la demande de fermeture est annulée.'),
      'en', jsonb_build_object('titre', 'Closure cancelled', 'corps', v_nom || ': the closure request has been cancelled.')) end;
  t := jsonb_build_object('fr', (t -> 'fr') || jsonb_build_object('titre_push', t -> 'fr' ->> 'titre', 'corps_push', 'Ouvrez Gestion pour vérifier.'), 'en', (t -> 'en') || jsonb_build_object('titre_push', t -> 'en' ->> 'titre', 'corps_push', 'Open Gestion to check.'));
  perform notifier(p_org, 'compte.acces_modifie', jsonb_build_object('plateforme', true, 'administrateurs', true, 'sauf', jsonb_build_array(auth.uid())), jsonb_build_object('textes', t, 'evenement', case when p_demande then 'fermeture' else 'fermeture_annulee' end, 'lien', '#/admin'));
exception when others then raise warning 'alerte de fermeture non envoyée (%)', sqlstate;
end
$$;
revoke all on function alerter_fermeture(uuid, boolean) from public, anon, authenticated;

create or replace function demander_fermeture(p_nom text) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  org uuid := mon_organisation();
begin
  if org is null or not coalesce(est_super_admin(), false) then raise exception 'Réservé à l''administration générale' using errcode = '42501'; end if;
  if org = organisation_editrice() then raise exception 'L''organisation qui édite le logiciel ne se ferme pas' using errcode = '42501'; end if;
  if lower(btrim(coalesce(p_nom, ''))) is distinct from (select lower(btrim(nom)) from organisations where id = org) then raise exception 'Le nom ne correspond pas à celui de votre agence' using errcode = '42501'; end if;
  insert into fermetures_organisation as f (organisation_id, demandee_par, effacable_le) values (org, auth.uid(), now() + make_interval(days => conservation_jours(null, 'fermeture')))
    on conflict (organisation_id) do update set demandee_le = now(), demandee_par = excluded.demandee_par, effacable_le = excluded.effacable_le, annulee_le = null, annulee_par = null, exporte_le = null, exporte_manquants = 0, export_debuts = '{}' where f.annulee_le is not null;
  if found then
    insert into journal (organisation_id, user_id, table_name, action, cible, libelle, details) values (org, auth.uid(), 'fermetures_organisation', 'insert', org::text, '', '{}');
    perform alerter_fermeture(org, true);
  end if;
  return fermeture_etat();
end
$$;
create or replace function annuler_fermeture(p_org uuid default null) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  org uuid := mon_organisation();
begin
  if org is null or not coalesce(est_super_admin(), false) or coalesce(p_org, org) <> org then raise exception 'Réservé à l''administration générale' using errcode = '42501'; end if;
  update fermetures_organisation set annulee_le = now(), annulee_par = auth.uid() where organisation_id = org and annulee_le is null;
  if found then
    insert into journal (organisation_id, user_id, table_name, action, cible, libelle, details) values (org, auth.uid(), 'fermetures_organisation', 'delete', org::text, '', '{}');
    perform alerter_fermeture(org, false);
  end if;
  return fermeture_etat();
end
$$;
revoke all on function demander_fermeture(text), annuler_fermeture(uuid) from public, anon;
grant execute on function demander_fermeture(text), annuler_fermeture(uuid) to authenticated;

-- ---- 3. L'export chez l'agence --------------------------------------------------------------------------------------------------------------------------------
-- Les politiques de lecture ne suffisent pas : une administratrice ne lit ni les fils de l'assistant de ses collègues ni la file des envois. Deux fonctions de la
-- base rendent les tables de SON organisation, page par page, avec la découpe de filtre_organisation (la même que l'export en ligne de commande, comparée par le
-- contrôle). Jamais remis : les comptes de connexion, les clés, les coûts de l'IA, les événements bruts, les empreintes du registre (TABLES_JAMAIS_REMISES).
-- La migration 251 y ajoute les notes de l'éditeur (abonnements_historique, abonnements_encaissements).
create or replace function export_exclues() returns text[] language sql immutable set search_path = public, pg_temp as $$
  select array['abonnements_push', 'assistant_journal', 'whatsapp_evenements', 'quotas_reservations', 'banque_comptes_secrets', 'effacements', 'fichiers_a_effacer', 'encaissements_gardes']
$$;
revoke all on function export_exclues() from public, anon, authenticated;

create or replace function export_tables(p_org uuid default null) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  org uuid := mon_organisation();
  t text;
  f text;
  n bigint;
  sortie jsonb := '[]';
begin
  if org is null or not coalesce(est_super_admin(), false) or coalesce(p_org, org) <> org then raise exception 'Réservé à l''administration générale' using errcode = '42501'; end if;
  -- L'heure de la base, pas celle de l'écran : l'export commence ici (noter_export).
  -- Deux exports du même compte en même temps : le premier début compte, rien de ce qui est né entre les deux ne manque. Un export abandonné s'oublie après six heures.
  update fermetures_organisation set export_debuts = export_debuts || jsonb_build_object(coalesce(auth.uid()::text, ''), case when (export_debuts ->> auth.uid()::text)::timestamptz > now() - interval '6 hours' then export_debuts -> auth.uid()::text else to_jsonb(now()) end) where organisation_id = org and annulee_le is null;
  for t in select relname from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'p') and relname <> all (export_exclues()) order by 1 loop
    f := filtre_organisation(t);
    if f is null then continue; end if;
    execute format('select count(*) from public.%I x where %s', t, f) into n using org;
    sortie := sortie || jsonb_build_object('table', t, 'lignes', n);
  end loop;
  return jsonb_build_object('organisation', (select jsonb_build_object('id', id, 'nom', nom) from organisations where id = org), 'tables', sortie,
    'fichiers', (select coalesce(jsonb_agg(jsonb_build_object('seau', o.bucket_id, 'chemin', o.name) order by o.bucket_id, o.name), '[]'::jsonb) from storage.objects o
      where (split_part(o.name, '/', 1) = org::text or split_part(o.name, '/', 1) in (select id::text from entites where organisation_id = org)) and o.bucket_id <> 'whatsapp-sortant' and md5(o.bucket_id || '/' || o.name) not in (select fichiers_caches())));
end
$$;
create or replace function export_page(p_table text, p_depuis integer default 0, p_lignes integer default 500, p_org uuid default null) returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  org uuid := mon_organisation();
  f text;
  cle text;
  sortie jsonb;
begin
  if org is null or not coalesce(est_super_admin(), false) or coalesce(p_org, org) <> org then raise exception 'Réservé à l''administration générale' using errcode = '42501'; end if;
  if p_table = any (export_exclues()) or not exists (select 1 from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'p') and relname = p_table) then raise exception 'Table inconnue' using errcode = '42501'; end if;
  f := filtre_organisation(p_table);
  if f is null then raise exception 'Table inconnue' using errcode = '42501'; end if;
  select string_agg(format('x.%I', a.attname), ', ' order by k.r) into cle from pg_index i, unnest(i.indkey::smallint[]) with ordinality k(n, r), pg_attribute a
    where i.indrelid = format('public.%I', p_table)::regclass and i.indisprimary and a.attrelid = i.indrelid and a.attnum = k.n;
  execute format('select coalesce(jsonb_agg(to_jsonb(z)), ''[]''::jsonb) from (select * from public.%I x where %s order by %s offset $2 limit $3) z', p_table, f, coalesce(cle, 'x::text'))
    into sortie using org, greatest(p_depuis, 0), least(greatest(p_lignes, 1), 1000);
  return sortie;
end
$$;
revoke all on function export_tables(uuid), export_page(text, integer, integer, uuid) from public, anon;
grant execute on function export_tables(uuid), export_page(text, integer, integer, uuid) to authenticated;

-- L'écran annonce un export mené au bout, avec le nombre de fichiers qu'il n'a pas pu lire. Sans demande de fermeture en cours, ou sans
-- export commencé par ce compte, rien à noter. La date retenue est celle du début. Une agence suspendue
-- exporte aussi : son organisation est alors celle de son compte (organisation_du_compte, migration 251).
create or replace function noter_export(p_manquants integer default 0, p_org uuid default null) returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare
  org uuid;
begin
  if to_regprocedure('public.organisation_du_compte()') is null then org := mon_organisation(); else execute 'select organisation_du_compte()' into org; end if;
  if org is null or not coalesce(est_super_admin(), false) or coalesce(p_org, org) <> org then raise exception 'Réservé à l''administration générale' using errcode = '42501'; end if;
  update fermetures_organisation set exporte_le = (export_debuts ->> auth.uid()::text)::timestamptz, exporte_manquants = greatest(coalesce(p_manquants, 0), 0), export_debuts = export_debuts - auth.uid()::text
    where organisation_id = org and annulee_le is null and export_debuts ? auth.uid()::text;
  return found;
end
$$;
revoke all on function noter_export(integer, uuid) from public, anon;
grant execute on function noter_export(integer, uuid) to authenticated;

-- ---- 4. Effacer une organisation -------------------------------------------------------------------------------------------------------------------------------
-- Ce que l'agence a payé à l'éditeur est la comptabilité de l'éditeur : ces lignes (abonnements_encaissements, migration 252) ne partent pas avec elle. Elles passent
-- ici avant l'effacement, avec le nom de l'agence. Sans clé étrangère : l'agence n'existe plus. Lisible par l'éditeur seul, jamais remise, jamais effacée.
create table if not exists encaissements_gardes (
  id uuid primary key,
  organisation_id uuid not null,
  agence_nom text not null,
  ligne jsonb not null,
  garde_le timestamptz not null default now()
);
alter table encaissements_gardes enable row level security;
revoke all on encaissements_gardes from public, anon, authenticated;
grant select on encaissements_gardes to authenticated;
drop policy if exists "éditeur : encaissements des agences parties" on encaissements_gardes;
create policy "éditeur : encaissements des agences parties" on encaissements_gardes for select to authenticated using ((select est_plateforme()));

-- Les déclencheurs et les clés étrangères sont coupés le temps de la transaction (session_replication_role, permis au rôle postgres de Supabase) : sans cela les
-- factures pour la fiduciaire, figées, et la garde du dernier administrateur bloqueraient. La cohérence est donc vérifiée ensuite, clé par clé.
-- Les lignes qui désignent une ligne absente, clé étrangère par clé étrangère.
create or replace function references_orphelines() returns table (cle text, enfant text, col text, seule boolean, facultative boolean, orpheline text, n bigint)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  r record;
begin
  for r in select f.conrelid::regclass::text || ' ' || f.conname cle, f.conrelid::regclass::text enfant, f.confrelid::regclass::text parent,
      string_agg(format('x.%I = p.%I', a.attname, b.attname), ' and ' order by k.i) jonction, string_agg(format('x.%I is not null', a.attname), ' and ') remplies,
      min(a.attname)::text col, count(*) = 1 seule, bool_and(not a.attnotnull) facultative
    from pg_constraint f, unnest(f.conkey, f.confkey) with ordinality k(de, vers, i), pg_attribute a, pg_attribute b
    where f.contype = 'f' and f.connamespace = 'public'::regnamespace and f.confrelid in (select oid from pg_class where relnamespace = 'public'::regnamespace)
      and a.attrelid = f.conrelid and a.attnum = k.de and b.attrelid = f.confrelid and b.attnum = k.vers group by f.oid, 1, 2, 3 loop
    cle := r.cle; enfant := r.enfant; col := r.col; seule := r.seule; facultative := r.facultative;
    orpheline := format('%s and not exists (select 1 from %s p where %s)', r.remplies, r.parent, r.jonction);
    execute format('select count(*) from %s x where %s', r.enfant, orpheline) into n;
    if n > 0 then return next; end if;
  end loop;
end
$$;
revoke all on function references_orphelines() from public, anon, authenticated;

create or replace function effacer_organisation_interne(p_org uuid) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  r record;
  f text;
  n integer;
  efface jsonb := '{}';
  fichiers integer;
  encaisses integer := 0;
  comptes uuid[];
  coffres uuid[];
  orphelines jsonb;
  -- Les tables mères en dernier : les filtres des autres les lisent.
  meres constant text[] := array['agent_conversations', 'notifications', 'partenaires_acces', 'prestations', 'reservations', 'dossiers', 'whatsapp_conversations', 'whatsapp_comptes', 'profils', 'entites', 'organisations'];
begin
  perform 1 from organisations where id = p_org for update;
  if not found then return jsonb_build_object('refus', 'introuvable'); end if;
  if p_org = organisation_editrice() or exists (select 1 from profils where organisation_id = p_org and plateforme) then return jsonb_build_object('refus', 'editrice'); end if;
  if (select count(*) from organisations) < 2 then return jsonb_build_object('refus', 'derniere'); end if;
  comptes := array(select user_id from profils where organisation_id = p_org);
  coffres := array(select secret_id from whatsapp_comptes where organisation_id = p_org and secret_id is not null union select turnstile_secret_id from sites where organisation_id = p_org and turnstile_secret_id is not null);
  insert into fichiers_a_effacer (organisation_id, seau, chemin) select p_org, o.bucket_id, o.name from storage.objects o
    where split_part(o.name, '/', 1) = p_org::text or split_part(o.name, '/', 1) in (select id::text from entites where organisation_id = p_org) on conflict do nothing;
  get diagnostics fichiers = row_count;

  if to_regclass('public.abonnements_encaissements') is not null then
    execute 'insert into encaissements_gardes (id, organisation_id, agence_nom, ligne) select x.id, $1, (select nom from organisations where id = $1), to_jsonb(x) from public.abonnements_encaissements x where x.organisation_id = $1 on conflict (id) do update set ligne = excluded.ligne' using p_org;
    get diagnostics encaisses = row_count;
  end if;
  orphelines := (select coalesce(jsonb_object_agg(o.cle, o.n), '{}'::jsonb) from references_orphelines() o);
  execute 'set local session_replication_role = replica';
  -- Sans ce réglage, des factures et des fiches figées arrêteraient l'effacement au milieu, ou des archives se rempliraient pendant qu'il avance.
  if current_setting('session_replication_role') <> 'replica' then raise exception 'Effacement arrêté : les déclencheurs n''ont pas pu être coupés' using errcode = '55000'; end if;
  for r in select c.relname::text t from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and c.relname not in ('effacements', 'fichiers_a_effacer', 'journaux_archives', 'encaissements_gardes')
    order by coalesce(array_position(meres, c.relname::text), 0), 1 loop
    f := filtre_organisation(r.t);
    if f is null then continue; end if;
    execute format('delete from public.%I x where %s', r.t, f) using p_org;
    get diagnostics n = row_count;
    if n > 0 and r.t <> 'abonnements_encaissements' then efface := efface || jsonb_build_object(r.t, n); end if;
  end loop;
  -- Les archives du journal gardent leurs montants et leurs dates, plus leur auteur.
  update journaux_archives a set archive_par = null, ligne = coalesce((select jsonb_object_agg(k, case when k in ('par', 'par_nom', 'user_id', 'user_email', 'email') then 'null'::jsonb else v end) from jsonb_each(a.ligne) x(k, v)), '{}'::jsonb) where a.organisation_id = p_org;
  execute 'set local session_replication_role = origin';
  if current_setting('session_replication_role') <> 'origin' then raise exception 'Effacement arrêté : les déclencheurs n''ont pas été remis' using errcode = '55000'; end if;

  -- Les tables de la plateforme rangées par personne (codes du second facteur, migration 247) : ce que leur clé « on delete cascade » aurait fait.
  for r in select f.conrelid::regclass::text enfant, a.attname col from pg_constraint f join pg_attribute a on a.attrelid = f.conrelid and a.attnum = f.conkey[1]
    where f.contype = 'f' and f.confrelid = 'public.profils'::regclass and f.confdeltype = 'c' and cardinality(f.conkey) = 1 and filtre_organisation((select relname::text from pg_class where oid = f.conrelid)) is null loop
    execute format('delete from %s x where x.%I = any ($1)', r.enfant, r.col) using comptes;
  end loop;
  -- Aucune ligne d'une autre organisation ne doit désigner ce qui vient de partir. Une référence facultative est vidée, une obligatoire arrête tout. Une anomalie
  -- qui existait avant ne compte pas : elle n'est ni corrigée ni un motif d'arrêt.
  for r in select * from references_orphelines() o where o.n > coalesce((orphelines ->> o.cle)::bigint, 0) loop
    if r.seule and r.facultative then execute format('update %s x set %I = null where %s', r.enfant, r.col, r.orpheline);
    else raise exception 'Effacement arrêté : % ligne(s) d''une autre organisation désignent celle-ci (%)', r.n, r.cle; end if;
  end loop;

  -- Le coffre de Supabase, seulement s'il y a une clé à retirer.
  if cardinality(coffres) > 0 then execute 'delete from vault.secrets where id = any ($1)' using coffres; end if;
  delete from auth.users where id = any (comptes);
  get diagnostics n = row_count;
  return jsonb_build_object('efface', efface || jsonb_build_object('comptes', n), 'fichiers', fichiers, 'archives_gardees', (select count(*) from journaux_archives where organisation_id = p_org), 'encaissements_gardes', encaisses, 'cibles', jsonb_build_array(p_org));
end
$$;
revoke all on function effacer_organisation_interne(uuid) from public, anon, authenticated;

-- Ce qui est né ou a changé dans l'agence depuis une date : le journal, qui qu'en soit l'auteur, puis chaque ligne créée ou modifiée dans une table exportée que le journal ne
-- raconte pas (messages, demandes du site, dépenses, fils de l'assistant). Ni les notifications, ni les rappels envoyés, ni les caches d'itinéraires, ni les brouillons et
-- l'état des conversations, qui bougent sans travail. Limite : la correction d'une ligne ancienne dans une table sans date de modification (mouvement bancaire, note WhatsApp).
create or replace function travail_depuis(p_org uuid, p_depuis timestamptz) returns integer language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  r record;
  f text;
  n integer;
  total integer := (select count(*) from journal j where (j.organisation_id = p_org or j.entite_id in (select id from entites where organisation_id = p_org)) and j.created_at > p_depuis and j.table_name not in ('fermetures_organisation', 'conservation', 'effacements'));
begin
  for r in select c.relname::text t, string_agg(format('x.%I', a.attname), ', ') dates from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped and a.atttypid = 'timestamptz'::regtype
      where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and a.attname in ('created_at', 'cree_le', 'recu_le', 'envoye_le', 'importe_le', 'updated_at', 'maj_le', 'modifie_le', 'annule_le') and not (c.relname = 'whatsapp_conversations' and a.attname = 'updated_at') and c.relname <> all (export_exclues())
        and c.relname !~ '^(journal|notifications|rappels_|partenaires_notifs|temps_trajets|hotels_lieux|lieux_geo|trajets_ors|liaisons_ferry|agent_brouillons|whatsapp_brouillons|whatsapp_comptes|whatsapp_reglages|quotas_|assistant_alertes|whatsapp_evenements|whatsapp_messages_nuit)' group by 1 loop
    f := filtre_organisation(r.t);
    if f is null then continue; end if;
    execute format('select count(*) from public.%I x where (%s) and greatest(%s) > $2 and not exists (select 1 from public.journal j where j.table_name = %L and j.created_at > $2 and j.cible = to_jsonb(x) ->> ''id'')', r.t, f, r.dates, r.t) into n using p_org, p_depuis;
    total := total + n;
  end loop;
  return total;
end
$$;
revoke all on function travail_depuis(uuid, timestamptz) from public, anon, authenticated;

create or replace function effacer_organisation(p_org uuid, p_nom text default null, p_essai boolean default true, p_jeton text default null, p_sans_export boolean default false) returns jsonb
language plpgsql security definer set search_path = public, pg_temp set statement_timeout = '60s' as $$
declare
  v_nom text := (select nom from organisations where id = p_org);
  b jsonb;
  jeton text;
  recu uuid;
  quand timestamptz;
  exporte timestamptz;
  manquants integer;
  depuis integer := 0;
begin
  if not coalesce(est_plateforme(), false) then raise exception 'Réservé à l''éditeur du logiciel' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('effacement:' || p_org::text, 248));
  select effacable_le, exporte_le, exporte_manquants into quand, exporte, manquants from fermetures_organisation where organisation_id = p_org and annulee_le is null for update;
  -- Sans demande en cours, la fonction qui efface n'est jamais appelée : à partir d'ici, tout ce qui n'est pas un effacement voulu s'annule par une exception.
  if v_nom is null then return jsonb_build_object('refus', 'introuvable'); end if;
  if p_org = organisation_editrice() then return jsonb_build_object('refus', 'editrice'); end if;
  if quand is null then return jsonb_build_object('refus', 'sans_demande'); end if;
  if not coalesce(p_essai, true) and quand > now() then return jsonb_build_object('refus', 'delai', 'effacable_le', quand); end if;
  if not coalesce(p_essai, true) and lower(btrim(coalesce(p_nom, ''))) <> lower(btrim(v_nom)) then return jsonb_build_object('refus', 'nom'); end if;
  -- Un export ne contient sûrement que ce qui existait quand il a commencé : tout ce qui est né depuis compte.
  if exporte is not null then depuis := travail_depuis(p_org, exporte); end if;
  -- Après le départ, l'agence est seule à tenir ses pièces : pas d'effacement sans export, sauf si l'éditeur écrit qu'elle a reçu ses données autrement ou y renonce.
  if not coalesce(p_essai, true) and (exporte is null or depuis > 0) and not coalesce(p_sans_export, false) then return jsonb_build_object('refus', case when exporte is null then 'sans_export' else 'export_perime' end, 'depuis', depuis); end if;
  begin
    b := effacer_organisation_interne(p_org);
    if b ? 'refus' then raise exception 'refus' using errcode = 'GE250'; end if;
    jeton := md5(b::text);
    if coalesce(p_essai, true) then raise exception 'essai' using errcode = 'GE248'; end if;
    if p_jeton is distinct from jeton then raise exception 'perime' using errcode = 'GE249'; end if;
    recu := noter_effacement(p_org, 'organisation', b);
    update effacements set perimetre = perimetre || jsonb_build_object('export', case when exporte is null or depuis > 0 then 'renonce' else 'telecharge' end) where id = recu;
  exception
    when sqlstate 'GE248' then return (b - 'cibles') || jsonb_build_object('essai', true, 'jeton', jeton, 'nom', v_nom, 'effacable_le', quand, 'possible', quand <= now(), 'exporte_le', exporte, 'exporte_manquants', manquants, 'travail_depuis', depuis);
    when sqlstate 'GE249' then return jsonb_build_object('refus', 'perime');
    when sqlstate 'GE250' then return b;
  end;
  return (b - 'cibles') || jsonb_build_object('essai', false, 'recu', recu);
end
$$;
revoke all on function effacer_organisation(uuid, text, boolean, text, boolean) from public, anon;
grant execute on function effacer_organisation(uuid, text, boolean, text, boolean) to authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function purger_conservation() to service_role;
    grant select on conservation_durees, conservation_etat, fermetures_organisation to service_role;
  end if;
end
$$;

-- L'abonnement (migration 251) : s'il est déjà là, il raccorde les fonctions ci-dessus (une agence suspendue exporte et demande sa fermeture) et verrouille les
-- tables neuves.
do $$ begin if to_regprocedure('public.poser_verrou_abonnement()') is not null then perform poser_verrou_abonnement(); end if; end $$;

commit;
