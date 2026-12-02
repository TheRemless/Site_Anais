-- Gestion : migration 247, second facteur de connexion (code à six chiffres d'une application, TOTP de Supabase Auth).
-- Retour en arrière : retour-247-second-facteur.sql. Idempotente : la rejouer ne change rien. À jouer après la 242, et après les 245
-- et 246 si elles viennent (la 245 compare les politiques en place). La 244 et la 251 passent avant ou après.
-- Document : docs/gestion/second-facteur.md (secours, mise en service, essais).
--
-- Cette migration n'exige rien de personne. Deux choses seulement font demander le code par la base :
--   * la personne a activé elle-même son second facteur (auth.mfa_factors, status verified) : sa session doit être au niveau aal2 ;
--   * un réglage est allumé (second_facteur_exigences) et sa date est passée : l'éditeur, ou les administrateurs d'une organisation, doivent
--     en avoir un. Table vide à l'arrivée : aucun réglage allumé.
--
-- Une session qui ne remplit pas la condition est « non admise ». Elle garde son propre profil, mon_second_facteur(), le code de secours et le
-- service d'authentification (activer, saisir son code). Tout le reste est fermé ici :
--   * est_plateforme(), est_super_admin() et mon_organisation() rendent faux ou rien. Toutes les permissions en dépendent (permissions_dans,
--     voit_tout, est_membre, admin_de, organisation_visible…), donc les politiques, les fichiers et les fonctions ;
--   * une garde commune (politique restrictive et déclencheur) ferme les tables où une ligne se lit ou s'écrit par le seul identifiant de la
--     personne, ou par tous, y compris pour les fonctions « security definer » qui y écrivent.
-- verif-etancheite.mjs joue chaque table et chaque fonction ouverte avec une session non admise : une table ou une fonction nouvelle qui
-- l'oublierait le fait échouer. verif-second-facteur.mjs joue la matrice des comptes et nomme toute fonction ouverte sans garde.

begin;
set local lock_timeout = '4s';

do $$
begin
  if to_regprocedure('public.suivre_profil()') is null then raise exception 'migration 247 : jouer d''abord la migration 242'; end if;
  -- En production, remettre un compte en route efface son facteur et ferme ses sessions : le propriétaire des fonctions doit en avoir le droit.
  if (select tableowner from pg_catalog.pg_tables where schemaname = 'auth' and tablename = 'users') <> current_user and (
    to_regclass('auth.mfa_factors') is null or to_regclass('auth.sessions') is null
    or not has_table_privilege(current_user, 'auth.mfa_factors', 'select') or not has_table_privilege(current_user, 'auth.mfa_factors', 'delete')
    or not has_table_privilege(current_user, 'auth.sessions', 'delete')
    or not exists (select 1 from pg_roles where rolname = current_user and (rolbypassrls or rolsuper))) then
    raise exception 'migration 247 : le compte qui joue la migration ne peut pas lire et effacer un facteur (auth.mfa_factors) ou fermer une session (auth.sessions)';
  end if;
end
$$;

-- 1. Les réglages. Une ligne = exigence allumée, à partir de exige_le (délai de grâce avant). organisation_id vide : l'éditeur du logiciel.
create table if not exists second_facteur_exigences (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid references organisations (id) on delete cascade,
  exige_le timestamptz not null,
  regle_par uuid,
  regle_le timestamptz not null default now()
);
create unique index if not exists second_facteur_exigences_une on second_facteur_exigences (coalesce(organisation_id, '00000000-0000-0000-0000-000000000000'::uuid));

-- 2. Les codes de secours : dix par personne, 80 bits tirés au hasard chacun, gardés hachés (SHA-256 et un sel par code). Un code utilisé
-- disparaît. Un hachage lent n'apporterait rien : 80 bits ne se devinent pas, et chaque code est tiré ici, jamais choisi par une personne.
create table if not exists second_facteur_codes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profils (user_id) on delete cascade,
  sel uuid not null default gen_random_uuid(),
  empreinte bytea not null,
  cree_le timestamptz not null default now()
);
create index if not exists second_facteur_exigences_organisation on second_facteur_exigences (organisation_id);
create index if not exists second_facteur_codes_user on second_facteur_codes (user_id);

-- 3. Les personnes dont les sessions ont été fermées par un secours ou un retrait. Pour elles, une session doit exister encore dans le service
-- d'authentification : le jeton d'un téléphone perdu, valable une heure, ne vaut plus rien dès la fermeture. Plus exact qu'une comparaison avec
-- l'heure d'émission du jeton, qui est à la seconde près et que garderait la session conservée.
create table if not exists second_facteur_revocations (
  user_id uuid primary key references profils (user_id) on delete cascade,
  le timestamptz not null default now()
);

-- Aucune des trois ne se lit ni ne s'écrit par l'API : seulement par les fonctions ci-dessous.
alter table second_facteur_exigences enable row level security;
alter table second_facteur_codes enable row level security;
alter table second_facteur_revocations enable row level security;
revoke all on second_facteur_exigences, second_facteur_codes, second_facteur_revocations from public, anon, authenticated;

-- 4. Le niveau de la session (auth.jwt()->>'aal') et l'état du compte.
create or replace function niveau_session() returns text language sql stable set search_path = public, pg_temp as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'aal', 'aal1')
$$;
revoke all on function niveau_session() from public, anon, authenticated;

-- En plpgsql : la table du service d'authentification n'est lue qu'à l'exécution, les contrôles en mémoire n'ont pas tous cette table.
create or replace function second_facteur_actif(p_user uuid) returns boolean language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if to_regclass('auth.mfa_factors') is null then return false; end if;
  return exists (select 1 from auth.mfa_factors f where f.user_id = p_user and f.status = 'verified');
end
$$;
revoke all on function second_facteur_actif(uuid) from public, anon, authenticated;

-- La date à partir de laquelle ce compte doit avoir un second facteur, vide si aucun réglage ne le concerne. Un compte ordinaire (employé,
-- accès partenaire) n'est jamais concerné : seuls l'éditeur et les administrateurs de l'organisation le sont.
create or replace function second_facteur_date(p_user uuid) returns timestamptz language sql stable security definer set search_path = public, pg_temp as $$
  select min(x.exige_le) from profils p join second_facteur_exigences x
    on (x.organisation_id is null and p.plateforme) or (x.organisation_id = p.organisation_id and p.super_admin)
  where p.user_id = p_user and p.actif
$$;
revoke all on function second_facteur_date(uuid) from public, anon, authenticated;

-- La session a-t-elle été fermée ? Demandé seulement à qui a un facteur, ou en a eu un retiré : pour tous les autres, rien ne change.
create or replace function session_fermee(p_user uuid) returns boolean language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if to_regclass('auth.sessions') is null or not (second_facteur_actif(p_user) or exists (select 1 from second_facteur_revocations r where r.user_id = p_user)) then return false; end if;
  return not exists (select 1 from auth.sessions s where s.user_id = p_user and s.id = (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'session_id')::uuid);
end
$$;
revoke all on function session_fermee(uuid) from public, anon, authenticated;

-- La session connectée peut-elle se servir de l'outil ? Jamais une session fermée. Avec un facteur : le niveau aal2. Sans facteur : oui, sauf exigence dont la date est
-- passée. Sans connexion (clé de service, SQL de maintenance) : oui, les droits de ces chemins se jugent ailleurs.
create or replace function session_admise_lue() returns boolean language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  moi uuid := auth.uid();
begin
  if moi is null then return true; end if;
  if session_fermee(moi) then return false; end if;
  if second_facteur_actif(moi) then return niveau_session() = 'aal2'; end if;
  return not exists (select 1 from second_facteur_exigences x where x.exige_le <= now()) or coalesce(second_facteur_date(moi) > now(), true);
end
$$;
revoke all on function session_admise_lue() from public, anon;
grant execute on function session_admise_lue() to authenticated;

-- La même réponse, gardée le temps de l'instruction : les politiques et les fonctions la demandent à chaque ligne (valider 500 mouvements de
-- banque en une fois : 60 pour cent de calcul en plus sans ce souvenir). La clé porte le jeton entier et l'instruction : le temps réel
-- juge tous ses abonnés dans une seule instruction, deux sessions d'une même personne n'y partagent pas leur réponse. Le réglage est local à
-- la transaction, rien ne passe d'une requête à l'autre. Une personne ne peut pas l'écrire, l'API n'ouvre pas set_config.
-- Ni « security definer » ni « set » ici : ils coûtent plus que le reste. Tout ce qu'elle appelle est nommé avec son schéma.
create or replace function session_admise() returns boolean language plpgsql stable as $$
declare
  cle text := pg_catalog.concat(auth.uid(), ' ', pg_catalog.current_setting('request.jwt.claims', true), ' ', pg_catalog.statement_timestamp());
  reponse boolean;
begin
  if pg_catalog.current_setting('gestion.session_cle', true) = cle then return pg_catalog.current_setting('gestion.session_admise', true) = 'true'; end if;
  reponse := public.session_admise_lue();
  perform pg_catalog.set_config('gestion.session_admise', reponse::text, true), pg_catalog.set_config('gestion.session_cle', cle, true);
  return reponse;
end
$$;
revoke all on function session_admise() from public, anon;
grant execute on function session_admise() to authenticated;

-- 5. La condition entre dans les fonctions d'identité, et dans celle des accès partenaires. Par une greffe dans la
-- définition en place, pas par une réécriture : une autre migration peut en avoir changé le reste, avant ou après celle-ci. Une ancre perdue
-- arrête la migration. Une migration suivante qui réécrit l'une d'elles doit garder « session_admise() » : verif-etancheite.mjs le vérifie.
do $do$
declare
  g record;
  def text;
begin
  for g in select * from (values
    ('est_plateforme()', 'plateforme and actif', 'plateforme and actif and session_admise()'),
    ('est_super_admin()', 'super_admin and actif', 'super_admin and actif and session_admise()'),
    ('mon_organisation()', 'actif', 'actif and session_admise()'),
    ('partenaire_acces_de(uuid)', 'and a.user_id = p_user', 'and a.user_id = p_user and session_admise()')) v(fn, ancre, greffe)
  loop
    def := pg_get_functiondef(to_regprocedure('public.' || g.fn));
    continue when position(g.greffe in def) > 0;
    if def is null or array_length(string_to_array(def, g.ancre), 1) <> 2 then raise exception 'migration 247 : ancre introuvable dans %', g.fn; end if;
    execute replace(def, g.ancre, g.greffe);
  end loop;
end
$do$;

-- 6. La garde commune des lignes lues ou écrites par le seul identifiant de la personne, ou par tous les connectés. Une politique pour ce qui vient
-- de l'API, un déclencheur pour ce qu'écrit une fonction « security definer » (elle passe outre les politiques) : définir sa langue, son rappel, sa
-- présence, son téléphone. Aucune de ces fonctions n'est réécrite, et une nouvelle qui écrit dans une de ces tables est fermée sans rien faire.
-- profils n'a que le déclencheur : une session non admise lit sa propre fiche.
-- « security definer » : la clé de service et le service d'authentification écrivent dans ces tables sans avoir le droit d'appeler session_admise().
create or replace function garder_session_admise() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not public.session_admise() then raise exception 'Second facteur requis' using errcode = '42501'; end if;
  return null;
end
$$;
revoke all on function garder_session_admise() from public, anon, authenticated;
do $$
declare
  t text;
begin
  foreach t in array array['profils', 'abonnements_push', 'agent_arrets', 'agent_brouillons', 'agent_reponses_non_vues', 'assistant_journal', 'assistant_retouches', 'membres',
    'notifications_presence', 'notifications_types', 'partenaires_acces', 'plateforme_reglages', 'whatsapp_brouillons', 'whatsapp_notes'] loop
    continue when t = 'abonnements_push' and to_regclass('public.abonnements_push') is null;
    execute format('drop trigger if exists session_admise on %I', t);
    execute format('create trigger session_admise before insert or update or delete on %I for each statement execute function garder_session_admise()', t);
    continue when t = 'profils';
    execute format('drop policy if exists "session admise" on %I', t);
    execute format('create policy "session admise" on %I as restrictive for all to authenticated using ((select session_admise())) with check ((select session_admise()))', t);
  end loop;
end
$$;

-- 7. Ce que la personne lit de son propre état, admise ou non.
create or replace function mon_second_facteur() returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'niveau', niveau_session(),
    'actif', second_facteur_actif(p.user_id),
    'admise', session_admise(),
    'fermee', session_fermee(p.user_id),
    'exige_le', second_facteur_date(p.user_id),
    'exige', coalesce(second_facteur_date(p.user_id) <= now(), false),
    'codes', (select count(*) from second_facteur_codes c where c.user_id = p.user_id))
  from profils p where p.user_id = auth.uid() and p.actif
$$;
revoke all on function mon_second_facteur() from public, anon;
grant execute on function mon_second_facteur() to authenticated;

-- 8. Codes de secours. La liste remplace la précédente et n'est rendue qu'ici, une fois. Alphabet sans I, O, 0 ni 1 : il se recopie à la main.
create or replace function creer_codes_secours() returns text[] language plpgsql security definer set search_path = public, pg_temp as $$
declare
  lettres constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  moi uuid := auth.uid();
  hasard bytea;
  code text;
  v_sel uuid;
  codes text[] := '{}';
  org uuid;
  refaits boolean;
begin
  if moi is null or not second_facteur_actif(moi) or not session_admise_lue() then
    raise exception 'Activez d''abord votre second facteur et saisissez un code' using errcode = '42501';
  end if;
  select organisation_id into org from profils where user_id = moi for update;
  delete from second_facteur_codes where user_id = moi;
  refaits := found;
  for i in 1..10 loop
    hasard := sha256(uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid()));
    code := '';
    for j in 0..15 loop code := code || substr(lettres, (get_byte(hasard, j) & 31) + 1, 1); end loop;
    v_sel := gen_random_uuid();
    insert into second_facteur_codes (user_id, sel, empreinte) values (moi, v_sel, sha256(uuid_send(v_sel) || convert_to(code, 'UTF8')));
    codes := codes || (substr(code, 1, 4) || '-' || substr(code, 5, 4) || '-' || substr(code, 9, 4) || '-' || substr(code, 13, 4));
  end loop;
  perform noter_second_facteur(moi, org, 'codes_secours_crees');
  -- Les premiers codes suivent l'activation d'un appareil, qui a déjà prévenu (suivre_facteur). Refaits, ou sans ce déclencheur : ils préviennent.
  if refaits or not exists (select 1 from pg_trigger where tgname = 'suivre_facteur') then
    perform alerter_second_facteur(org, 'codes_refaits', moi, array[moi], false);
    perform alerter_second_facteur(org, 'codes_refaits', moi, '{}', true);
  end if;
  return codes;
end
$$;
revoke all on function creer_codes_secours() from public, anon;
grant execute on function creer_codes_secours() to authenticated;

-- Le journal de l'organisation et l'alerte de la catégorie « compte ». Le nom de la fiche, jamais son adresse.
create or replace function noter_second_facteur(p_user uuid, p_org uuid, p_action text, p_details jsonb default '{}') returns void
language sql security definer set search_path = public, pg_temp as $$
  insert into journal (entite_id, organisation_id, user_id, table_name, action, cible, libelle, details)
  values (null, p_org, auth.uid(), 'comptes', p_action, coalesce(p_user, p_org)::text,
    coalesce((select btrim(nom) from profils where user_id = p_user), ''), p_details)
$$;
revoke all on function noter_second_facteur(uuid, uuid, text, jsonb) from public, anon, authenticated;

-- Une alerte de compte. alerter_compte (migration 242, refaite par la 244) reste la seule définition : elle est essayée d'abord. Tant qu'elle ne
-- connaît pas l'événement elle rend null, et la même notification part par notifier(), avec le même type. p_personne : le compte concerné seul,
-- sinon l'éditeur et l'administration, sauf p_sauf. Sans organisation (compte éditeur) : les comptes éditeur, par l'organisation éditrice, sans
-- la nommer. Une alerte au plus par personne prévenue, par événement et par compte, dans chaque tranche de dix minutes (clé de la 244) : le journal
-- garde tout. À l'écran verrouillé, ni nom, ni adresse, ni organisation. Une alerte qui échoue n'empêche jamais le geste.
create or replace function alerter_second_facteur(p_org uuid, p_evenement text, p_compte uuid, p_sauf uuid[], p_personne boolean) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  t jsonb := case p_evenement || case when p_personne then '_personne' else '' end
    when 'second_facteur' then '{"fr": ["Second facteur retiré", "le second facteur de connexion d''un compte vient d''être retiré. Si ce n''est pas prévu, vérifiez les comptes."], "en": ["Second factor removed", "the second sign-in factor of an account has just been removed. If you did not expect this, check the accounts."]}'
    when 'second_facteur_personne' then '{"fr": ["Votre second facteur a été retiré", "une autre personne a retiré votre second facteur de connexion. Si vous ne l''avez pas demandé, changez votre mot de passe."], "en": ["Your second factor was removed", "someone else removed your second sign-in factor. If you did not ask for it, change your password."]}'
    when 'appareil_active' then '{"fr": ["Second facteur activé", "un compte vient d''activer un appareil pour son second facteur. Si ce n''est pas prévu, vérifiez les comptes."], "en": ["Second factor turned on", "an account has just set up a device for its second factor. If you did not expect this, check the accounts."]}'
    when 'appareil_active_personne' then '{"fr": ["Appareil activé", "un appareil vient d''être activé pour le second facteur de votre compte. Si ce n''est pas vous, prévenez l''administration tout de suite."], "en": ["Device set up", "a device has just been set up for the second factor of your account. If it was not you, tell the administrators at once."]}'
    when 'codes_refaits' then '{"fr": ["Codes de secours refaits", "un compte a refait ses codes de secours. Si ce n''est pas prévu, vérifiez les comptes."], "en": ["Backup codes renewed", "an account has renewed its backup codes. If you did not expect this, check the accounts."]}'
    when 'codes_refaits_personne' then '{"fr": ["Codes de secours refaits", "les codes de secours de votre compte ont été refaits, les anciens ne marchent plus. Si ce n''est pas vous, prévenez l''administration tout de suite."], "en": ["Backup codes renewed", "the backup codes of your account have been renewed, the old ones no longer work. If it was not you, tell the administrators at once."]}'
    when 'exigence_eteinte' then '{"fr": ["Second facteur plus exigé", "le second facteur de connexion n''est plus obligatoire. Si ce n''est pas prévu, remettez le réglage."], "en": ["Second factor no longer required", "the second sign-in factor is no longer required. If you did not expect this, turn the setting back on."]}'
    when 'exigence_repoussee' then '{"fr": ["Second facteur repoussé", "la date à partir de laquelle le second facteur est obligatoire a été repoussée. Si ce n''est pas prévu, vérifiez le réglage."], "en": ["Second factor postponed", "the date from which the second factor is required has been postponed. If you did not expect this, check the setting."]}'
    when 'codes_refuses' then '{"fr": ["Codes de secours refusés", "dix codes de secours faux ont été saisis pour un compte. La personne qui essaie connaît son mot de passe."], "en": ["Backup codes refused", "ten wrong backup codes were entered for an account. Whoever is trying knows its password."]}'
    when 'codes_refuses_personne' then '{"fr": ["Codes de secours refusés", "dix codes de secours faux ont été saisis pour votre compte. Si ce n''est pas vous, changez votre mot de passe : quelqu''un le connaît."], "en": ["Backup codes refused", "ten wrong backup codes were entered for your account. If it was not you, change your password: someone knows it."]}'
  end;
  evenement text := p_evenement || case when p_personne then '_personne' else '' end;
  v_nom text := (select nom from organisations where id = p_org);
  -- Un instant, pas un jour : les tranches de dix minutes se comptent en temps absolu, le fuseau n'y change rien.
  v_instant timestamptz := now();
  textes jsonb;
  cible jsonb;
  envoi jsonb;
begin
  if p_org is not null and v_nom is null then return; end if;
  if p_org is not null and to_regprocedure('public.alerter_compte(uuid,text,uuid[],uuid)') is not null then envoi := alerter_compte(p_org, evenement, p_sauf, p_compte);
  elsif p_org is not null and not p_personne then envoi := alerter_compte(p_org, evenement, p_sauf); end if;
  if envoi is not null then return; end if;
  textes := (select jsonb_object_agg(l, jsonb_build_object('titre', t -> l ->> 0, 'titre_push', t -> l ->> 0,
      'corps', case when p_org is null then upper(left(t -> l ->> 1, 1)) || substr(t -> l ->> 1, 2) else v_nom || case l when 'fr' then ' : ' else ': ' end || (t -> l ->> 1) end,
      'corps_push', case l when 'fr' then 'Ouvrez Gestion pour vérifier.' else 'Open Gestion to check.' end))
    from unnest(array['fr', 'en']) l);
  cible := case when not p_personne then jsonb_build_object('plateforme', true, 'administrateurs', p_org is not null, 'sauf', to_jsonb(p_sauf))
    when p_org is not null then jsonb_build_object('personnes', jsonb_build_array(p_compte))
    else jsonb_build_object('plateforme', true, 'sauf', (select coalesce(jsonb_agg(user_id), '[]') from profils where plateforme and user_id <> p_compte)) end;
  perform notifier(coalesce(p_org, organisation_editrice()), 'compte.acces_modifie', cible,
    jsonb_build_object('evenement', evenement, 'textes', textes, 'lien', case when p_personne or p_org is null then '#/' else '#/admin' end),
    concat(p_org, ':', evenement, ':', md5(coalesce(p_compte, p_org)::text), ':', floor(extract(epoch from v_instant) / 600)::bigint));
exception when others then
  raise warning 'alerte de second facteur non envoyée (%)', sqlstate;
end
$$;
revoke all on function alerter_second_facteur(uuid, text, uuid, uuid[], boolean) from public, anon, authenticated;

-- Un appareil activé, par l'écran ou non : c'est le service d'authentification qui écrit, un déclencheur sur sa table est le seul à le voir. La
-- personne et l'administration sont prévenues. Rien de ce qui se passe ici n'empêche l'activation : une panne de notification enfermerait dehors.
create or replace function suivre_facteur() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  org uuid;
begin
  if tg_op = 'UPDATE' and old.status = 'verified' then return null; end if;
  select organisation_id into org from profils where user_id = new.user_id;
  if not found then return null; end if;
  perform noter_second_facteur(new.user_id, org, 'appareil_active');
  perform alerter_second_facteur(org, 'appareil_active', new.user_id, array[new.user_id], false);
  perform alerter_second_facteur(org, 'appareil_active', new.user_id, '{}', true);
  return null;
exception when others then
  raise warning 'appareil activé sans journal ni alerte (%)', sqlstate;
  return null;
end
$$;
revoke all on function suivre_facteur() from public, anon, authenticated;
do $$
begin
  -- Le droit de poser un déclencheur sur la table du service d'authentification : sans lui, creer_codes_secours() prévient à sa place. Posé une fois
  -- et jamais remplacé, le compte qui joue la migration n'est pas propriétaire de la table (le retour passe par la suppression de la fonction).
  if to_regclass('auth.mfa_factors') is null or exists (select 1 from pg_trigger where tgname = 'suivre_facteur') then return; end if;
  if not has_table_privilege(current_user, 'auth.mfa_factors', 'trigger') then raise warning 'migration 247 : pas de déclencheur possible sur auth.mfa_factors, l''alerte viendra des codes de secours'; return; end if;
  create trigger suivre_facteur after insert or update of status on auth.mfa_factors for each row when (new.status = 'verified') execute function suivre_facteur();
end
$$;

-- Retirer les facteurs d'un compte et fermer ses sessions, sauf celle de p_session. Fermer les sessions compte autant que le facteur : une
-- session déjà au niveau aal2 le resterait sur le téléphone perdu. p_codes : les codes de secours partent aussi, sauf quand l'un d'eux sert.
create or replace function effacer_second_facteur(p_user uuid, p_session uuid default null, p_codes boolean default true) returns integer language plpgsql security definer set search_path = public, pg_temp as $$
declare
  n integer := 0;
begin
  if to_regclass('auth.mfa_factors') is not null then
    delete from auth.mfa_factors where user_id = p_user;
    get diagnostics n = row_count;
  end if;
  if to_regclass('auth.sessions') is not null then delete from auth.sessions where user_id = p_user and id is distinct from p_session; end if;
  insert into second_facteur_revocations (user_id) values (p_user) on conflict (user_id) do update set le = excluded.le;
  if p_codes then delete from second_facteur_codes where user_id = p_user; end if;
  return n;
end
$$;
revoke all on function effacer_second_facteur(uuid, uuid, boolean) from public, anon, authenticated;

-- 9. Téléphone perdu, code de secours en main : après le mot de passe, la personne saisit un code. Le code disparaît, ses facteurs aussi, ses
-- autres sessions se ferment, et elle en active un nouveau. Les codes restants servent encore. Un code faux s'écrit au journal et ne lève pas
-- d'erreur (elle effacerait la ligne). Dès dix codes faux en vingt-quatre heures, une alerte part à la personne,
-- à l'administration et à l'éditeur, puis plus aucune pendant un jour (la date de la dernière est au journal). Tous les dix codes faux, une attente : 15 minutes, 30, une heure, jusqu'à quatre. Elle ne vaut que pour les codes faux, un bon code passe toujours :
-- sinon qui connaît le mot de passe bloquerait le secours de la vraie personne. 80 bits ne se devinent pas.
create or replace function utiliser_code_secours(p_code text) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  moi uuid := auth.uid();
  org uuid;
  code text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  v_id uuid;
  n integer;
  fin timestamptz;
begin
  select organisation_id into org from profils where user_id = moi and actif for update;
  if not found then raise exception 'Connexion requise' using errcode = '42501'; end if;
  if not second_facteur_actif(moi) then return jsonb_build_object('ok', false, 'erreur', 'sans_facteur'); end if;
  delete from second_facteur_codes c where c.user_id = moi and c.empreinte = sha256(uuid_send(c.sel) || convert_to(code, 'UTF8')) returning c.id into v_id;
  if v_id is null then
    select count(*), max(created_at) into n, fin from journal where table_name = 'comptes' and action = 'code_secours_refuse' and cible = moi::text
      and organisation_id is not distinct from org and created_at > now() - interval '24 hours';
    fin := fin + least(interval '15 minutes' * power(2, least(n / 10, 5) - 1), interval '4 hours');
    if n > 0 and n % 10 = 0 and fin > now() then
      return jsonb_build_object('ok', false, 'erreur', 'trop_essais', 'minutes', ceil(extract(epoch from fin - now()) / 60));
    end if;
    perform noter_second_facteur(moi, org, 'code_secours_refuse');
    if n + 1 >= 10 and not exists (select 1 from journal where table_name = 'comptes' and action = 'codes_secours_alerte' and cible = moi::text
        and organisation_id is not distinct from org and created_at > now() - interval '24 hours') then
      perform noter_second_facteur(moi, org, 'codes_secours_alerte');
      perform alerter_second_facteur(org, 'codes_refuses', moi, array[moi], false);
      perform alerter_second_facteur(org, 'codes_refuses', moi, '{}', true);
    end if;
    return jsonb_build_object('ok', false, 'erreur', 'code_faux');
  end if;
  perform effacer_second_facteur(moi, (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'session_id')::uuid, false);
  perform noter_second_facteur(moi, org, 'code_secours_utilise');
  perform alerter_second_facteur(org, 'second_facteur', moi, '{}', false);
  return jsonb_build_object('ok', true, 'codes', (select count(*) from second_facteur_codes where user_id = moi));
end
$$;
revoke all on function utiliser_code_secours(text) from public, anon;
grant execute on function utiliser_code_secours(text) to authenticated;

-- 10. Téléphone perdu sans code : un autre administrateur de la même organisation, ou l'éditeur, retire le second facteur. Pour soi-même, c'est
-- « Mon compte » (avec un code) ou un code de secours. Le compte de l'éditeur ne se touche que par un compte éditeur.
create or replace function retirer_second_facteur(p_user uuid) returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare
  cible profils;
  n integer;
begin
  select * into cible from profils where user_id = p_user;
  if auth.uid() is null or cible.user_id is null or p_user = auth.uid()
     or not coalesce(est_plateforme() or (est_super_admin() and cible.organisation_id = mon_organisation() and not cible.plateforme), false) then
    raise exception 'Réservé à un autre administrateur de l''organisation ou à l''éditeur du logiciel' using errcode = '42501';
  end if;
  -- Un employé garde la main sur le sien : l'éditeur n'entre pas dans les comptes ordinaires d'un client.
  if est_plateforme() and not (est_super_admin() and cible.organisation_id is not distinct from mon_organisation()) and not cible.super_admin and not cible.plateforme then
    raise exception 'L''administration de l''organisation le fait pour ses comptes' using errcode = '42501';
  end if;
  -- Là où le second facteur est exigé (dès le réglage allumé, délai compris), qui retire celui d'un autre a activé le sien et saisi son code :
  -- sa session est alors aal2, les fonctions d'identité l'ont vérifié. Là où il est facultatif, le geste reste permis et l'alerte part toujours.
  if not second_facteur_actif(auth.uid()) and exists (select 1 from second_facteur_exigences x
      where x.organisation_id = cible.organisation_id or (x.organisation_id is null and (cible.plateforme or est_plateforme()))) then
    raise exception 'facteur_requis' using errcode = '42501', hint = 'Activez d''abord votre propre second facteur.';
  end if;
  if not second_facteur_actif(p_user) then return false; end if;
  n := effacer_second_facteur(p_user);
  perform noter_second_facteur(p_user, cible.organisation_id, 'second_facteur_retire', jsonb_build_object('facteurs', n));
  perform alerter_second_facteur(cible.organisation_id, 'second_facteur', p_user, array[auth.uid(), p_user], false);
  perform alerter_second_facteur(cible.organisation_id, 'second_facteur', p_user, '{}', true);
  return true;
end
$$;
revoke all on function retirer_second_facteur(uuid) from public, anon;
grant execute on function retirer_second_facteur(uuid) to authenticated;

-- 11. Les réglages. p_org vide : l'éditeur du logiciel. Allumer, changer la date ou éteindre demande d'avoir soi-même un second facteur et de
-- l'avoir saisi. Pour éteindre, sinon une personne sans facteur éteindrait pendant le délai. Pour allumer : preuve qu'il
-- marche sur ce projet avant de l'exiger d'autres. p_jours : le délai de grâce.
create or replace function regler_second_facteur(p_org uuid, p_actif boolean, p_jours integer default 14) returns timestamptz language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_le timestamptz;
  v_avant timestamptz;
begin
  if auth.uid() is null or not coalesce(est_plateforme() or (p_org is not null and est_super_admin() and p_org = mon_organisation()), false) then
    raise exception 'Réservé à l''administration de l''organisation ou à l''éditeur du logiciel' using errcode = '42501';
  end if;
  if p_actif is null or (p_org is not null and not exists (select 1 from organisations where id = p_org)) then raise exception 'Choix manquant' using errcode = '22023'; end if;
  select exige_le into v_avant from second_facteur_exigences where organisation_id is not distinct from p_org for update;
  -- Éteindre ce qui l'est déjà ne change rien et ne demande rien.
  if not p_actif and v_avant is null then return null; end if;
  if p_actif and (p_jours is null or p_jours not between 1 and 90) then raise exception 'Délai entre 1 et 90 jours' using errcode = '22023'; end if;
  if not second_facteur_actif(auth.uid()) or niveau_session() <> 'aal2' then raise exception 'facteur_requis' using errcode = '42501', hint = 'Activez d''abord votre propre second facteur.'; end if;
  if not p_actif then
    delete from second_facteur_exigences where organisation_id is not distinct from p_org;
    perform noter_second_facteur(null, p_org, 'second_facteur_libre');
    perform alerter_second_facteur(p_org, 'exigence_eteinte', null, array[auth.uid()], false);
    return null;
  end if;
  v_le := now() + make_interval(days => p_jours);
  insert into second_facteur_exigences (organisation_id, exige_le, regle_par) values (p_org, v_le, auth.uid())
  on conflict (coalesce(organisation_id, '00000000-0000-0000-0000-000000000000'::uuid)) do update set exige_le = excluded.exige_le, regle_par = excluded.regle_par, regle_le = excluded.regle_le;
  perform noter_second_facteur(null, p_org, 'second_facteur_exige', jsonb_build_object('exige_le', v_le));
  if v_avant < v_le then perform alerter_second_facteur(p_org, 'exigence_repoussee', null, array[auth.uid()], false); end if;
  return v_le;
end
$$;
revoke all on function regler_second_facteur(uuid, boolean, integer) from public, anon;
grant execute on function regler_second_facteur(uuid, boolean, integer) to authenticated;

-- 12. Où en est l'organisation : le réglage et les comptes. Son administration voit toute son équipe ; l'éditeur ne voit d'un client que ses
-- administrateurs. p_org vide : les comptes éditeur, lus par l'éditeur.
create or replace function second_facteur_equipe(p_org uuid) returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  chez_moi boolean := coalesce(p_org is not null and est_super_admin() and p_org = mon_organisation(), false);
begin
  if not chez_moi and not est_plateforme() then raise exception 'Réservé à l''administration de l''organisation ou à l''éditeur du logiciel' using errcode = '42501'; end if;
  return jsonb_build_object(
    'exige_le', (select exige_le from second_facteur_exigences where organisation_id is not distinct from p_org),
    'comptes', coalesce((select jsonb_agg(jsonb_build_object('user_id', p.user_id, 'nom', coalesce(nullif(btrim(p.nom), ''), p.email),
        'admin', p.super_admin, 'plateforme', p.plateforme, 'actif', second_facteur_actif(p.user_id), 'moi', p.user_id = auth.uid()) order by p.super_admin desc, p.nom, p.email)
      from profils p
      where p.actif and (case when p_org is null then p.plateforme else p.organisation_id = p_org and (chez_moi or p.super_admin) end)), '[]'));
end
$$;
revoke all on function second_facteur_equipe(uuid) from public, anon;
grant execute on function second_facteur_equipe(uuid) to authenticated;

commit;
