-- Gestion : migration 250 (lot V6, 02.12.2026), un seul statut d'organisation, ses dates, ses passages et leur historique.
-- Retour en arrière : retour-250-statut-organisation.sql. Idempotente. Après la 242. Contrôle : verif-abonnement.mjs.
--
-- Avant : organisations.statut (migration 42) acceptait « essai », « actif » et « suspendu », sans aucun effet. Seul organisation_neuve() le lisait.
--
-- Le statut est la colonne organisations.statut, et elle seule :
--   essai               tout fonctionne jusqu'à essai_fin compris ;
--   actif               tout fonctionne ;
--   impaye              l'échéance est passée, tout fonctionne jusqu'à grace_fin compris ;
--   lecture_seule       tout se lit et s'exporte, rien ne s'écrit (migration 251) ;
--   suspendu            la personne se connecte, les écrans sont fermés (migration 251).
-- Les trois valeurs de la migration 42 gardent leur nom. La fermeture d'une agence n'est pas un statut : elle vit dans fermetures_organisation
-- (migration 249) et ne coupe aucun droit pendant la rétractation.
-- Les dates vivent dans abonnements_organisation, une ligne par agence cliente. Une date est un jour du calendrier de l'agence
-- (jour_organisation, migration 157) et elle est comprise : une échéance « le 5 » se règle encore le 5 au soir, heure de l'agence.
--
-- organisation_transition() est la seule porte : elle verrouille l'organisation, refuse un passage interdit et pose les dates. Le déclencheur
-- organisations_statut_suivre écrit l'historique et prévient l'agence et l'éditeur, quel que soit le chemin, SQL de maintenance compris.
-- Les passages datés (fin d'essai, échéance, fin de grâce) sont faits par abonnement_echeances(), appelée par pg_cron (cron-abonnement.sql,
-- posé à part). Rien ne passe de statut depuis l'écran tout seul, et rien ne passe tant que ce fichier n'est pas posé.
--
-- L'organisation éditrice est hors du cycle : hors_cycle est vrai et une contrainte de table lui interdit tout autre statut que « actif ».
-- Elle tient contre les fonctions, la clé de service, une écriture directe et les déclencheurs coupés. Seul le propriétaire de la base peut la lever,
-- exprès, en retirant d'abord hors_cycle. Une organisation qui contient un compte éditeur est refusée aussi.
-- Pour Zwald : une colonne de plus à « vrai », rien d'autre. Elle n'a pas de ligne dans abonnements_organisation.

begin;

do $$
begin
  if to_regprocedure('public.organisation_editrice()') is null or to_regprocedure('public.jour_organisation(uuid)') is null
     or to_regprocedure('public.notifier_sans_echec(uuid,text,jsonb,jsonb,text,text)') is null or to_regclass('public.plateforme_reglages') is null
     or not exists (select 1 from notifications_types where type = 'abonnement.restreint') then
    raise exception 'migration 250 : jouer d''abord les migrations 156, 157, 162 et 177';
  end if;
end
$$;
set local lock_timeout = '4s';

-- ---- 1. Le statut -------------------------------------------------------------------------------------------------------------------
alter table organisations drop constraint if exists organisations_statut_check;
alter table organisations add constraint organisations_statut_check
  check (statut in ('essai', 'actif', 'impaye', 'lecture_seule', 'suspendu'));
alter table organisations add column if not exists hors_cycle boolean not null default false;
comment on column organisations.hors_cycle is 'Organisation éditrice : ni essai, ni échéance, ni suspension. La contrainte organisations_hors_cycle l''impose (migration 250).';
update organisations set hors_cycle = true where id = organisation_editrice() and not hors_cycle;
alter table organisations drop constraint if exists organisations_hors_cycle;
alter table organisations add constraint organisations_hors_cycle check (not hors_cycle or statut = 'actif');

-- ---- 2. L'abonnement et son historique -----------------------------------------------------------------------------------------------
-- Formule et montant : du texte et un nombre posés par l'éditeur, vides au départ. Aucun prix n'est écrit dans le code.
create table if not exists abonnements_organisation (
  organisation_id uuid primary key references organisations (id) on delete cascade,
  essai_debut date,
  essai_fin date,
  -- Le jour du premier avis de fin d'essai. Vide : l'administration n'a pas encore été prévenue, l'essai ne se ferme pas.
  essai_averti_le date,
  formule text check (length(formule) between 1 and 80),
  montant numeric(12, 2) check (montant >= 0),
  devise text check (devise ~ '^[A-Z]{3}$'),
  periode text not null default 'mois' check (periode in ('mois', 'an')),
  prochaine_echeance date,
  -- La date posée à la main par l'éditeur et l'instant où il l'a posée. La prochaine échéance se recalcule toujours depuis elle et la liste des
  -- encaissements valables (abonnement_echeance, migration 252).
  echeance_reglee date,
  echeance_reglee_le timestamptz,
  -- Délai de grâce propre à cette agence, vide : celui de la plateforme (abonnement_defauts).
  grace_jours smallint check (grace_jours between 0 and 120),
  impaye_depuis date,
  grace_fin date,
  lecture_seule_le timestamptz,
  suspendu_le timestamptz,
  -- Le dernier statut du cycle normal, repris par organisation_retablir() après une suspension.
  statut_avant text check (statut_avant in ('essai', 'actif', 'impaye', 'lecture_seule')),
  maj_le timestamptz not null default now(),
  check (essai_fin is null or essai_debut is null or essai_fin >= essai_debut)
);
alter table abonnements_organisation enable row level security;
revoke all on abonnements_organisation from public, anon, authenticated;

create table if not exists abonnements_historique (
  id bigint generated always as identity primary key,
  organisation_id uuid not null references organisations (id) on delete cascade,
  le timestamptz not null default now(),
  genre text not null check (genre in ('statut', 'essai', 'grace', 'reglage', 'encaissement', 'encaissement_annule')),
  avant text,
  apres text,
  auto boolean not null default false,
  par uuid,
  par_nom text check (length(par_nom) <= 200),
  -- Note de l'éditeur, jamais montrée à l'agence.
  motif text check (length(motif) <= 500),
  details jsonb not null default '{}' check (jsonb_typeof(details) = 'object')
);
create index if not exists abonnements_historique_org on abonnements_historique (organisation_id, id desc);
alter table abonnements_historique enable row level security;
revoke all on abonnements_historique from public, anon, authenticated;

-- Les deux durées par défaut, réglables par l'éditeur (migration 252). 30 jours d'essai et 28 jours de grâce tant qu'il n'a rien réglé.
-- La contrainte s'étend à partir de celle en place : d'autres migrations (243, 256) y ajoutent leur clé, dans un ordre ou dans l'autre.
do $cles$
declare
  cles text[] := (select array_agg(m[1]) from pg_constraint c, regexp_matches(pg_get_constraintdef(c.oid), '''([a-z0-9_]+)''', 'g') m
    where c.conrelid = 'plateforme_reglages'::regclass and c.conname = 'plateforme_reglages_cle_check');
begin
  -- Sans contrainte (base d'un contrôle qui les retire toutes) : rien à étendre. Présente mais illisible : on s'arrête.
  if not exists (select 1 from pg_constraint where conrelid = 'plateforme_reglages'::regclass and conname = 'plateforme_reglages_cle_check') then return; end if;
  if cles is null then raise exception 'contrainte plateforme_reglages_cle_check illisible'; end if;
  if 'abonnement' = any (cles) then return; end if;
  alter table plateforme_reglages drop constraint plateforme_reglages_cle_check;
  execute format('alter table plateforme_reglages add constraint plateforme_reglages_cle_check check (cle in (%s))',
    (select string_agg(quote_literal(k), ', ' order by r) from unnest(cles || 'abonnement'::text) with ordinality u(k, r)));
end
$cles$;
create or replace function abonnement_defauts(out essai_jours integer, out grace_jours integer)
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((r.valeur ->> 'essai_jours')::integer, 30), coalesce((r.valeur ->> 'grace_jours')::integer, 28)
  from (select 1) x left join plateforme_reglages r on r.cle = 'abonnement'
$$;

-- ---- 3. Les questions posées au statut ------------------------------------------------------------------------------------------------
-- Les deux listes ne sont écrites qu'ici. organisation_ecrit() (migration 251) répond pour la personne connectée.
create or replace function organisation_peut_ecrire(p_org uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select o.statut in ('essai', 'actif', 'impaye') from organisations o where o.id = p_org), false)
$$;
create or replace function organisation_ouverte(p_org uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select o.statut <> 'suspendu' from organisations o where o.id = p_org), false)
$$;
create or replace function organisation_hors_cycle(p_org uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select o.hors_cycle or exists (select 1 from profils p where p.organisation_id = o.id and p.plateforme) from organisations o where o.id = p_org), false)
$$;
-- Les passages permis. Tout le reste est refusé, par la fonction comme par une écriture directe en SQL.
create or replace function statut_passage_permis(p_de text, p_vers text) returns boolean
language sql immutable set search_path = public, pg_temp as $$
  select case p_de
    when 'essai' then p_vers in ('actif', 'lecture_seule', 'suspendu')
    when 'actif' then p_vers in ('impaye', 'lecture_seule', 'suspendu')
    when 'impaye' then p_vers in ('actif', 'lecture_seule', 'suspendu')
    when 'lecture_seule' then p_vers in ('essai', 'actif', 'impaye', 'suspendu')
    when 'suspendu' then p_vers in ('essai', 'actif', 'impaye', 'lecture_seule')
    else false end
$$;

-- ---- 4. Garde et suivi de la colonne ---------------------------------------------------------------------------------------------------
-- Sans « security definer » exprès : current_user reste le rôle de l'API pour une écriture directe, et le propriétaire dans nos fonctions.
create or replace function organisations_statut_garder() returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if new.statut is not distinct from old.statut and new.hors_cycle is not distinct from old.hors_cycle then return new; end if;
  if current_user in ('anon', 'authenticated', 'service_role') then
    raise exception 'Le statut d''une organisation est réglé par l''éditeur du logiciel.' using errcode = '42501';
  end if;
  if new.statut is distinct from old.statut then
    if organisation_hors_cycle(old.id) then raise exception 'L''organisation éditrice est hors du cycle d''abonnement.' using errcode = '42501'; end if;
    if not statut_passage_permis(old.statut, new.statut) then raise exception 'Passage de statut refusé : % vers %', old.statut, new.statut using errcode = '22023'; end if;
  end if;
  return new;
end
$$;
drop trigger if exists organisations_statut_garder on organisations;
create trigger organisations_statut_garder before update of statut, hors_cycle on organisations for each row execute function organisations_statut_garder();

-- Ce que lisent l'agence et l'éditeur à un passage. p_jour : la date utile (fin d'essai, échéance, dernier jour de grâce).
create or replace function abonnement_textes(p_statut text, p_nom text, p_jour date) returns jsonb
language plpgsql immutable set search_path = public, pg_temp as $$
declare
  j text := to_char(p_jour, 'DD/MM/YYYY');
  fr text;
  en text;
  fr_corps text;
  en_corps text;
begin
  case p_statut
    when 'essai' then
      fr := 'Essai ouvert'; en := 'Trial open';
      fr_corps := 'L''essai est ouvert jusqu''au ' || coalesce(j, '?') || ' compris.'; en_corps := 'The trial is open until ' || coalesce(j, '?') || ' included.';
    when 'actif' then
      fr := 'Abonnement actif'; en := 'Subscription active';
      fr_corps := 'Tout est ouvert.' || coalesce(' Prochaine échéance le ' || j || '.', ''); en_corps := 'Everything is open.' || coalesce(' Next payment due on ' || j || '.', '');
    when 'impaye' then
      fr := 'Abonnement à régler'; en := 'Subscription payment due';
      fr_corps := 'L''échéance est passée. Sans règlement, l''outil passe en lecture seule après le ' || coalesce(j, '?') || '.'; en_corps := 'The due date has passed. Without payment, the tool becomes read-only after ' || coalesce(j, '?') || '.';
    when 'lecture_seule' then
      fr := 'Outil en lecture seule'; en := 'Tool now read-only';
      fr_corps := 'Tout se lit et s''exporte, plus rien ne s''enregistre. Les données sont gardées.'; en_corps := 'Everything can be read and exported, nothing can be saved. The data is kept.';
    when 'suspendu' then
      fr := 'Compte suspendu'; en := 'Account suspended';
      fr_corps := 'L''accès aux écrans est coupé. Les données sont gardées.'; en_corps := 'Access to the screens is closed. The data is kept.';
    when 'plafond' then
      fr := 'Passages en lecture seule retenus'; en := 'Read-only changes held back';
      fr_corps := 'Trop d''agences devaient passer en lecture seule en même temps. Rien n''a changé. Vérifiez leurs dates dans Agences clientes.'; en_corps := 'Too many agencies were about to become read-only at once. Nothing has changed. Check their dates in Client agencies.';
    when 'verrou' then
      fr := 'Contrôle de la lecture seule en échec'; en := 'Read-only check failed';
      fr_corps := 'Une agence en lecture seule pourrait encore enregistrer quelque chose. Transmettez ce message à la personne qui entretient la base.'; en_corps := 'A read-only agency might still be able to save something. Pass this message on to whoever maintains the database.';
    when 'avis_essai' then
      fr := 'L''essai se termine bientôt'; en := 'The trial ends soon';
      fr_corps := 'L''essai se termine le ' || j || '. Après cette date, l''outil passe en lecture seule.'; en_corps := 'The trial ends on ' || j || '. After that date the tool becomes read-only.';
    when 'avis_echeance' then
      fr := 'Échéance de l''abonnement'; en := 'Subscription payment coming up';
      fr_corps := 'La prochaine échéance est le ' || j || '.'; en_corps := 'The next payment is due on ' || j || '.';
    when 'avis_grace' then
      fr := 'Abonnement à régler'; en := 'Subscription payment due';
      fr_corps := 'Sans règlement, l''outil passe en lecture seule après le ' || j || '.'; en_corps := 'Without payment, the tool becomes read-only after ' || j || '.';
  end case;
  return jsonb_build_object(
    'fr', jsonb_build_object('titre', left(fr || case when p_nom is null then '' else ' : ' || p_nom end, 120), 'corps', fr_corps, 'titre_push', fr, 'corps_push', 'Ouvrez Gestion pour voir le détail.'),
    'en', jsonb_build_object('titre', left(en || case when p_nom is null then '' else ': ' || p_nom end, 120), 'corps', en_corps, 'titre_push', en, 'corps_push', 'Open Gestion for details.'));
end
$$;

-- Une notification qui échoue n'empêche jamais le passage.
create or replace function abonnement_prevenir(p_org uuid, p_quoi text, p_jour date, p_editeur boolean, p_cle text default null) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_nom text := (select nom from organisations where id = p_org);
  v_type text := case when p_quoi in ('lecture_seule', 'suspendu') then 'abonnement.restreint' else 'abonnement.impaye' end;
begin
  perform notifier_sans_echec(p_org, v_type, '{"administrateurs": true}', jsonb_build_object('textes', abonnement_textes(p_quoi, null, p_jour), 'evenement', p_quoi, 'lien', '#/abonnement'), p_cle);
  if p_editeur then
    perform notifier_sans_echec(p_org, v_type, jsonb_build_object('plateforme', true, 'sauf', case when auth.uid() is null then '[]'::jsonb else jsonb_build_array(auth.uid()) end),
      jsonb_build_object('textes', abonnement_textes(p_quoi, v_nom, p_jour), 'evenement', p_quoi, 'lien', '#/agences/' || p_org), p_cle);
  end if;
end
$$;

create or replace function abonnement_auteur() returns text language sql stable security definer set search_path = public, pg_temp as $$
  select left(coalesce(nullif(btrim(p.nom), ''), p.email), 200) from profils p where p.user_id = auth.uid()
$$;

create or replace function organisations_statut_suivre() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  a abonnements_organisation;
begin
  insert into abonnements_historique (organisation_id, genre, avant, apres, auto, par, par_nom)
  values (new.id, 'statut', old.statut, new.statut, auth.uid() is null, auth.uid(), abonnement_auteur());
  select * into a from abonnements_organisation where organisation_id = new.id;
  perform abonnement_prevenir(new.id, new.statut, case new.statut when 'essai' then a.essai_fin when 'actif' then a.prochaine_echeance when 'impaye' then a.grace_fin end, true);
  return null;
end
$$;
drop trigger if exists organisations_statut_suivre on organisations;
create trigger organisations_statut_suivre after update of statut on organisations for each row when (old.statut is distinct from new.statut) execute function organisations_statut_suivre();

-- ---- 5. Le passage ---------------------------------------------------------------------------------------------------------------------
-- Interne : les fonctions de l'éditeur qui l'appellent (migration 252) vérifient d'abord qui demande.
-- Les dates du nouveau statut sont posées avant la colonne, pour que l'avis envoyé les porte.
create or replace function organisation_transition(p_org uuid, p_vers text, p_motif text default null, p_auto boolean default false) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_de text;
  v_jour date;
  a abonnements_organisation;
  d record;
  v_grace integer;
begin
  -- « no key update » : deux passages se suivent, sans bloquer les écritures en cours de l'agence (clés étrangères vers organisations).
  select statut into v_de from organisations where id = p_org for no key update;
  if not found then raise exception 'Organisation introuvable' using errcode = 'P0002'; end if;
  if organisation_hors_cycle(p_org) then raise exception 'L''organisation éditrice est hors du cycle d''abonnement.' using errcode = '42501'; end if;
  if v_de = p_vers then return v_de; end if;
  if p_vers is null or not statut_passage_permis(v_de, p_vers) then raise exception 'Passage de statut refusé : % vers %', v_de, p_vers using errcode = '22023'; end if;
  v_jour := jour_organisation(p_org);
  insert into abonnements_organisation (organisation_id) values (p_org) on conflict do nothing;
  select * into a from abonnements_organisation where organisation_id = p_org;
  select * into d from abonnement_defauts();
  v_grace := coalesce(a.grace_jours, d.grace_jours);
  if p_vers = 'actif' and a.prochaine_echeance < v_jour then
    raise exception 'La prochaine échéance est passée : notez l''encaissement ou choisissez une nouvelle échéance.' using errcode = '22023';
  end if;
  update abonnements_organisation set
    essai_debut = case when p_vers = 'essai' then coalesce(essai_debut, v_jour) else essai_debut end,
    essai_fin = case when p_vers = 'essai' and (essai_fin is null or essai_fin < v_jour) then v_jour + d.essai_jours else essai_fin end,
    essai_averti_le = case when p_vers = 'essai' and v_de <> 'suspendu' then null else essai_averti_le end,
    impaye_depuis = case when p_vers = 'impaye' then coalesce(least(prochaine_echeance, v_jour), v_jour) when p_vers in ('essai', 'actif') then null else impaye_depuis end,
    -- Une tâche planifiée posée en retard ne ferme jamais d'un coup : au moins sept jours entre l'avis et la lecture seule (moins si le
    -- délai choisi est plus court).
    -- Un délai déjà donné et pas fini est gardé : une suspension levée n'en rajoute pas.
    grace_fin = case when p_vers = 'impaye' and grace_fin >= v_jour then grace_fin
      when p_vers = 'impaye' then greatest(coalesce(prochaine_echeance, v_jour) + v_grace, v_jour + least(v_grace, 7)) when p_vers in ('essai', 'actif') then null else grace_fin end,
    lecture_seule_le = case when p_vers = 'lecture_seule' then now() when p_vers in ('essai', 'actif', 'impaye') then null else lecture_seule_le end,
    suspendu_le = case when p_vers = 'suspendu' then now() else null end,
    statut_avant = case when v_de in ('essai', 'actif', 'impaye', 'lecture_seule') then v_de else statut_avant end,
    maj_le = now()
  where organisation_id = p_org;
  update organisations set statut = p_vers where id = p_org;
  update abonnements_historique set auto = p_auto, motif = left(nullif(btrim(p_motif), ''), 500)
  where id = (select max(id) from abonnements_historique where organisation_id = p_org and genre = 'statut');
  return p_vers;
end
$$;

-- Revenir à l'état d'avant une suspension. Une date passée entre-temps compte : un essai fini pendant la
-- suspension revient en lecture seule, une échéance dépassée revient en impayé.
create or replace function organisation_retablir(p_org uuid, p_motif text default null) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_de text;
  v_jour date;
  a abonnements_organisation;
begin
  select statut into v_de from organisations where id = p_org for no key update;
  if not found then raise exception 'Organisation introuvable' using errcode = 'P0002'; end if;
  if v_de <> 'suspendu' then raise exception 'Rien à rétablir : statut %', v_de using errcode = '22023'; end if;
  v_jour := jour_organisation(p_org);
  select * into a from abonnements_organisation where organisation_id = p_org;
  return organisation_transition(p_org, case
    when a.statut_avant = 'essai' and a.essai_fin >= v_jour then 'essai'
    when a.statut_avant = 'actif' and (a.prochaine_echeance is null or a.prochaine_echeance >= v_jour) then 'actif'
    when a.statut_avant = 'actif' or (a.statut_avant = 'impaye' and a.grace_fin >= v_jour) then 'impaye'
    else 'lecture_seule' end, p_motif);
end
$$;

-- ---- 6. Les passages datés ---------------------------------------------------------------------------------------------------------------
-- Une agence à la fois, chacune dans son bloc : une erreur sur l'une n'arrête pas les autres. Rejouable autant de fois qu'on veut dans la
-- journée. Appelée chaque heure, parce que minuit ne tombe pas à la même heure partout.
-- Deux filets :
--   * un essai déjà fini dont aucun avis n'est parti (tâche posée en retard, ou arrêtée) gagne sept jours et son avis ;
--   * au-delà de cinq agences ET du quart des agences ouvertes, aucun passage en lecture seule : une horloge ou une saisie en masse fausse ne ferme
--     pas tout le monde. L'éditeur est prévenu une fois par jour. Les dates vérifiées, « select abonnement_echeances(true) » passe outre.
create or replace function abonnement_echeances(p_sans_plafond boolean default false) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  o record;
  a abonnements_organisation;
  v_jour date;
  v_vers text;
  v_fin date;
  v_avis text;
  v_seuil integer;
  n_a_fermer integer;
  n_ouvertes integer;
  v_retenus boolean;
  n_passages integer := 0;
  n_avis integer := 0;
  n_erreurs integer := 0;
begin
  select count(*) filter (where (g.statut = 'essai' and b.essai_averti_le is not null and b.essai_fin < jour_organisation(g.id)) or (g.statut = 'impaye' and b.grace_fin < jour_organisation(g.id))), count(*)
    into n_a_fermer, n_ouvertes
  from organisations g left join abonnements_organisation b on b.organisation_id = g.id where g.statut in ('essai', 'actif', 'impaye') and not organisation_hors_cycle(g.id);
  v_retenus := not p_sans_plafond and n_a_fermer > 5 and n_a_fermer * 4 > n_ouvertes;
  if v_retenus then
    raise warning 'abonnement_echeances : % passages en lecture seule retenus sur % agences ouvertes', n_a_fermer, n_ouvertes;
    perform notifier_sans_echec(organisation_editrice(), 'abonnement.restreint', '{"plateforme": true}', jsonb_build_object('textes', abonnement_textes('plafond', null, null), 'evenement', 'plafond', 'lien', '#/agences'), 'plafond:' || jour_organisation(organisation_editrice()));
  end if;
  for o in
    select g.id from organisations g join abonnements_organisation b on b.organisation_id = g.id
    where g.statut in ('essai', 'actif', 'impaye') and not organisation_hors_cycle(g.id) order by g.id
  loop
    begin
      select g.id, g.statut into o from organisations g where g.id = o.id for no key update;
      select * into a from abonnements_organisation where organisation_id = o.id;
      v_jour := jour_organisation(o.id);
      if o.statut = 'essai' and a.essai_fin < v_jour and a.essai_averti_le is null then
        update abonnements_organisation set essai_fin = v_jour + 7, maj_le = now() where organisation_id = o.id returning * into a;
        insert into abonnements_historique (organisation_id, genre, auto, details) values (o.id, 'essai', true, jsonb_build_object('apres', a.essai_fin, 'raison', 'aucun avis envoyé'));
      end if;
      v_vers := case
        when o.statut = 'essai' and a.essai_fin < v_jour then 'lecture_seule'
        when o.statut = 'actif' and a.prochaine_echeance < v_jour then 'impaye'
        when o.statut = 'impaye' and a.grace_fin < v_jour then 'lecture_seule' end;
      if v_vers = 'lecture_seule' and v_retenus then continue; end if;
      if v_vers is not null then
        perform organisation_transition(o.id, v_vers, null, true);
        n_passages := n_passages + 1;
      else
        -- Les avis à 7, 3 et 1 jour. La clé unique garde un avis par seuil et par date, même si la tâche a sauté un jour ou repasse.
        v_fin := case o.statut when 'essai' then a.essai_fin when 'actif' then a.prochaine_echeance else a.grace_fin end;
        v_avis := case o.statut when 'essai' then 'avis_essai' when 'actif' then 'avis_echeance' else 'avis_grace' end;
        v_seuil := (select min(s) from unnest(array[1, 3, 7]) s where v_fin - v_jour <= s);
        if v_seuil is not null then
          perform abonnement_prevenir(o.id, v_avis, v_fin, false, v_avis || ':' || v_fin || ':' || v_seuil);
          if o.statut = 'essai' then update abonnements_organisation set essai_averti_le = coalesce(essai_averti_le, v_jour) where organisation_id = o.id; end if;
          n_avis := n_avis + 1;
        end if;
      end if;
    exception when others then
      n_erreurs := n_erreurs + 1;
      raise warning 'abonnement_echeances % : %', o.id, sqlerrm;
    end;
  end loop;
  return jsonb_build_object('passages', n_passages, 'avis', n_avis, 'erreurs', n_erreurs, 'retenus', case when v_retenus then n_a_fermer else 0 end);
end
$$;

-- ---- 7. Une agence créée commence par son essai ---------------------------------------------------------------------------------------------
-- Greffes dans les définitions en place (même façon que la 162) : creer_organisation (42) et organisation_neuve (45).
do $do$
declare
  g record;
  def text;
begin
  for g in select * from (values
    ('creer_organisation(text,text,text,text)', 'insert into organisations (nom, fuseau, langue) values (', 'insert into organisations (statut, nom, fuseau, langue) values (''essai'', '),
    ('creer_organisation(text,text,text,text)', '  update profils set organisation_id = org, super_admin = true', '  insert into abonnements_organisation (organisation_id, essai_debut, essai_fin)
  select org, jour_organisation(org), jour_organisation(org) + d.essai_jours from abonnement_defauts() d;
  update profils set organisation_id = org, super_admin = true'),
    ('organisation_neuve(uuid)', 'and statut = ''actif''', 'and statut in (''essai'', ''actif'')')
  ) v(fn, ancre, greffe) loop
    def := pg_get_functiondef(to_regprocedure(g.fn));
    continue when position(g.greffe in def) > 0;
    if position(g.ancre in def) = 0 then raise exception 'migration 250 : ancre introuvable dans %', g.fn; end if;
    execute replace(def, g.ancre, g.greffe);
  end loop;
end
$do$;

-- ---- 8. Le départ d'une agence (248 et 249), dans n'importe quel ordre ----------------------------------------------------------------------------
-- Deux propriétés à tenir après chaque migration, que les 248 et 249 passent avant, pendant ou après ce lot, et sans geste manuel :
--   * l'export d'une agence ne rend jamais ce que l'éditeur écrit sur elle (abonnements_historique, abonnements_encaissements) ;
--   * une agence suspendue exporte et demande sa fermeture : ces fonctions lisent l'organisation du compte (251), pas mon_organisation().
-- abonnement_raccorder() greffe les fonctions présentes. Le déclencheur d'événement abonnement_ddl l'appelle dans l'ordre même qui crée l'une d'elles, donc
-- dans la même transaction : aucune autre session ne voit la fonction sans son raccord. Une définition que la greffe ne reconnaît pas arrête l'ordre.
create or replace function abonnement_raccorder(p_strict boolean) returns void language plpgsql set search_path = public, pg_temp as $$
declare
  g record;
  def text;
begin
  for g in select * from (values
    ('export_exclues()', 'array[''abonnements_push''', 'array[''abonnements_historique'', ''abonnements_encaissements'', ''abonnements_push''', null),
    ('fermeture_en_cours(uuid)', 'p_org = mon_organisation()', 'p_org = organisation_du_compte()', 'organisation_du_compte()'),
    ('fermeture_etat(uuid)', 'org uuid := mon_organisation();', 'org uuid := organisation_du_compte();', 'organisation_du_compte()'),
    ('demander_fermeture(text)', 'org uuid := mon_organisation();', 'org uuid := organisation_du_compte();', 'organisation_du_compte()'),
    ('annuler_fermeture(uuid)', 'org uuid := mon_organisation();', 'org uuid := organisation_du_compte();', 'organisation_du_compte()'),
    ('export_tables(uuid)', 'org uuid := mon_organisation();', 'org uuid := organisation_du_compte();', 'organisation_du_compte()'),
    ('export_page(text,integer,integer,uuid)', 'org uuid := mon_organisation();', 'org uuid := organisation_du_compte();', 'organisation_du_compte()'),
    ('fermeture_en_cours(uuid)', 'est_super_admin()', 'administre_son_compte()', 'administre_son_compte()'),
    ('fermeture_etat(uuid)', 'est_super_admin()', 'administre_son_compte()', 'administre_son_compte()'),
    ('demander_fermeture(text)', 'est_super_admin()', 'administre_son_compte()', 'administre_son_compte()'),
    ('annuler_fermeture(uuid)', 'est_super_admin()', 'administre_son_compte()', 'administre_son_compte()'),
    ('export_tables(uuid)', 'est_super_admin()', 'administre_son_compte()', 'administre_son_compte()'),
    ('export_page(text,integer,integer,uuid)', 'est_super_admin()', 'administre_son_compte()', 'administre_son_compte()'),
    ('noter_export(integer,uuid)', 'est_super_admin()', 'administre_son_compte()', 'administre_son_compte()')
  ) v(fn, ancre, greffe, demande) loop
    -- La fonction n'est pas là, ou celle que la greffe appelle arrive avec la 251 : rien à faire encore, et rien d'ouvert en attendant.
    continue when to_regprocedure('public.' || g.fn) is null or (g.demande is not null and to_regprocedure('public.' || g.demande) is null);
    def := pg_get_functiondef(to_regprocedure('public.' || g.fn));
    continue when position(g.greffe in def) > 0 or (g.ancre = 'est_super_admin()' and position(g.ancre in def) = 0);
    if array_length(string_to_array(def, g.ancre), 1) <> 2 then
      if p_strict then raise exception 'abonnement : % a changé de forme et ne peut pas être raccordée. Écrivez la fonction avec organisation_du_compte() et administre_son_compte(), ou redéfinissez abonnement_raccorder() dans la même migration, avant elle.', g.fn; end if;
      raise warning 'abonnement : % n''est pas raccordée, ancre introuvable', g.fn;
      continue;
    end if;
    execute replace(def, g.ancre, g.greffe);
  end loop;
end
$$;
create or replace function abonnement_ddl() returns event_trigger language plpgsql set search_path = public, pg_temp as $$
declare
  depart boolean;
begin
  -- Les ordres que ce déclencheur lance lui-même, et ceux des retours, qui défont les greffes.
  if coalesce(current_setting('gestion.raccord', true), '') = 'oui' then return; end if;
  depart := exists (select 1 from pg_event_trigger_ddl_commands() c where c.schema_name = 'public'
    and c.object_identity ~ '^public\.(fermeture_en_cours|fermeture_etat|demander_fermeture|annuler_fermeture|export_tables|export_page|export_exclues|noter_export|peut_vider_fichier)\(');
  if not depart and not exists (select 1 from pg_event_trigger_ddl_commands() c where c.schema_name = 'public' and c.command_tag in ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')) then return; end if;
  perform set_config('gestion.raccord', 'oui', true);
  -- Strict seulement quand l'ordre crée une fonction du départ : la laisser sans raccord ouvrirait l'export.
  if depart then perform abonnement_raccorder(true); end if;
  if to_regprocedure('public.poser_verrou_abonnement()') is not null then perform poser_verrou_abonnement(); end if;
  perform set_config('gestion.raccord', '', true);
-- Une création de table n'échoue jamais à cause de ce déclencheur, quelle que soit la panne : il la laisse passer et l'écrit au journal de la base.
-- verifier_verrou_abonnement() (251), jouée par les migrations suivantes et par verif-abonnement.mjs, refuse ensuite une table sans verrou.
exception when others then
  perform set_config('gestion.raccord', '', true);
  -- « depart » encore inconnu : la panne est arrivée avant de savoir quel ordre passait. Une table passe, une fonction non.
  if coalesce(depart, tg_tag = 'CREATE FUNCTION') then raise; end if;
  raise warning 'abonnement : verrou de lecture seule non posé après cette création (%)', sqlerrm;
end
$$;
revoke all on function abonnement_raccorder(boolean), abonnement_ddl() from public, anon, authenticated;
do $do$
begin
  drop event trigger if exists abonnement_ddl;
  create event trigger abonnement_ddl on ddl_command_end when tag in ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO', 'CREATE FUNCTION') execute function abonnement_ddl();
exception when insufficient_privilege then
  -- Sans ce déclencheur, un seul ordre est sûr : le départ d'abord. Tout autre s'arrête ici.
  if to_regprocedure('public.export_page(text,integer,integer,uuid)') is null then
    raise exception 'migration 250 : ce rôle ne peut pas créer de déclencheur d''événement. Jouer d''abord les migrations 248 et 249.';
  end if;
  raise warning 'migration 250 : pas de déclencheur d''événement sur cette base, les 248 et 249 sont déjà là';
end
$do$;
select abonnement_raccorder(true);

-- ---- 9. Droits ------------------------------------------------------------------------------------------------------------------------
-- Aucune de ces fonctions n'est ouverte à un compte connecté : une agence ne demande jamais le statut d'une autre.
revoke all on function abonnement_defauts(), organisation_peut_ecrire(uuid), organisation_ouverte(uuid), organisation_hors_cycle(uuid), statut_passage_permis(text, text),
  organisations_statut_garder(), organisations_statut_suivre(), abonnement_textes(text, text, date), abonnement_prevenir(uuid, text, date, boolean, text), abonnement_auteur(),
  organisation_transition(uuid, text, text, boolean), organisation_retablir(uuid, text), abonnement_echeances(boolean) from public, anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'revoke all on function organisation_transition(uuid, text, text, boolean), organisation_retablir(uuid, text), abonnement_echeances(boolean) from service_role';
    execute 'grant execute on function organisation_peut_ecrire(uuid), organisation_ouverte(uuid) to service_role';
  end if;
end
$$;

commit;
