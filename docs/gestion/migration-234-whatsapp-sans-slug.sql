-- Gestion : migration 234 (lot L10, 30.11.2026), WhatsApp sans nom d'entreprise écrit dans la base. Après la 233 (comptes WhatsApp).
-- Rejouable sans effet. Retour : retour-234-whatsapp-sans-slug.sql (rend chaque fonction et contrainte telle qu'elle était, au caractère près).
-- Contrôle : verif-whatsapp-comptes.mjs (PGlite : empreintes avant, après, après retour ; reprise ligne par ligne ; verrous et durées).
--
-- Avant : treize fonctions et deux contraintes réservaient la boîte WhatsApp à deux entreprises nommées par leur slug (WA-6, EU-15 à EU-22
-- de l'audit du 29.11.2026). Après : les entreprises servies par le numéro de l'organisation (whatsapp_compte_entites, migration 233), par
-- entites_whatsapp(org) et est_entite_whatsapp(entreprise). La 233 a relié les mêmes entreprises : rien ne change pour Zwald.
--
--   1. entites_whatsapp, est_entite_whatsapp, whatsapp_fuseau (fuseau de l'organisation, UTC à défaut), whatsapp_cle_horaire (clé de la nuit dans un fuseau).
--   2. Les onze fonctions qui testaient le slug sont réécrites EN PLACE à partir de leur texte en base (pg_get_functiondef) : seule la
--      condition sur le slug devient est_entite_whatsapp(<entreprise>). Le nombre de conditions remplacées est contrôlé par fonction : un
--      texte en base qui diffère de celui attendu arrête la migration. Les droits whatsapp.lire, repondre, regler (migration 146) ne changent
--      pas de sens.
--   3. Étapes manuelles (migration 105) : une clé est « aucune » ou le slug d'une entreprise du numéro. Les clés restent des slugs (le JSON est
--      écrit par l'écran ; un écran déjà ouvert continue d'écrire les mêmes clés), la contrainte ne nomme plus aucune entreprise.
--   4. Nuit (migrations 132, 134) : la clé de la nuit et le début de la nuit se lisent dans le fuseau de l'organisation (organisations.fuseau,
--      contrôlé par la 157). Le fuseau de Zwald est celui de ses nuits d'aujourd'hui : mêmes nuits, même message. La 3-arguments reste (retour, ancien code), plus appelée.
--   5. type_source = 'equipe' remplace la valeur de base d'avant (l'équipe a typé le contact). Les lignes sont renommées ; une écriture de
--      l'ancienne valeur est rangée « equipe » par un déclencheur ; la contrainte admet encore l'ancienne jusqu'à la 235 (lecture par
--      l'ancien code : « typé par l'équipe » = type_source posé et différent de « deduit », vrai pour les deux valeurs).
--   6. whatsapp_propositions.entreprise_proposee (slug, contrôlé par une liste) : nouvelle colonne entreprise_proposee_id (référence
--      d'entreprise), reprise ligne par ligne, tenue à jour dans les deux sens par un déclencheur (l'ancien code écrit le slug, le nouveau
--      l'id) ; la liste fermée devient le contrôle « entreprise du numéro de l'organisation de la conversation ». La colonne slug est retirée
--      par la 235.
--
-- Verrous (R400-06) : toute la migration est UNE transaction. Le remplacement des contraintes et la mise hors service du déclencheur de
-- type prennent ACCESS EXCLUSIVE sur whatsapp_conversations et whatsapp_propositions, tenu jusqu'au commit : chaque message entrant attend
-- (rien n'est perdu : l'événement est gardé avant, whatsapp_evenements n'est pas verrouillée ; whatsapp_messages n'est jamais touchée).
-- Mesuré sur PGlite (verif-whatsapp-comptes.mjs) : 31 s pour 100 000 propositions et 100 000 conversations ; chez Zwald, quelques centaines
-- de lignes. À passer hors des heures de messages. lock_timeout de 5 s : si une autre transaction tient la table, la migration s'arrête
-- au lieu de faire attendre tout le reste derrière elle ; on la relance.
begin;
set local lock_timeout = '5s';

-- 0. Gardes.
do $$
begin
  if to_regclass('public.whatsapp_compte_entites') is null then
    raise exception 'Migration 234 refusée : whatsapp_compte_entites manque. Appliquer d''abord la migration 233.';
  end if;
  -- Une organisation qui reçoit des messages garde sa boîte : ses entreprises du numéro doivent être reliées (reprise de la 233).
  if exists (select 1 from whatsapp_conversations w where not exists (
      select 1 from whatsapp_compte_entites ce join whatsapp_comptes c on c.id = ce.compte_id
      where c.organisation_id = w.organisation_id and c.statut <> 'retire')) then
    raise exception 'Migration 234 refusée : une organisation a des conversations WhatsApp sans entreprise reliée à son compte (whatsapp_compte_entites).';
  end if;
  -- La nuit se lit dans le fuseau de l'organisation : il doit être un fuseau connu (sinon UTC décalerait le message de nuit).
  if exists (select 1 from whatsapp_reglages g join organisations o on o.id = g.organisation_id
      where g.nuit_active and not exists (select 1 from pg_timezone_names t where t.name = nullif(o.fuseau, ''))) then
    raise exception 'Migration 234 refusée : une organisation a le message de nuit allumé sans fuseau connu (organisations.fuseau).';
  end if;
end
$$;

-- Ce qui était en place avant la 234, pour le retour (gardé au premier passage seulement : un second passage ne l'écrase pas).
-- Hors du schéma public : l'API (PostgREST) ne l'expose pas, aucun rôle connecté ne la lit. Seuls la migration et son retour s'en servent.
create schema if not exists gestion_retours;
revoke all on schema gestion_retours from public;
do $$ begin if exists (select 1 from pg_roles where rolname = 'anon') then execute 'revoke all on schema gestion_retours from anon, authenticated'; end if; end $$;
create table if not exists gestion_retours.whatsapp_l10_avant (
  objet text primary key,
  genre text not null check (genre in ('fonction', 'contrainte', 'valeur')),
  definition text not null
);
alter table gestion_retours.whatsapp_l10_avant enable row level security;
revoke all on gestion_retours.whatsapp_l10_avant from public;

-- 1. Les entreprises du numéro.
-- R400-11 : appelée ligne par ligne par la RLS (whatsapp_peut) : une seule lecture. L'entreprise et le compte sont de la même
-- organisation (déclencheur whatsapp_compte_entite_valide de la 233) : l'organisation du compte suffit pour la visibilité.
create or replace function est_entite_whatsapp(e uuid) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from whatsapp_compte_entites ce join whatsapp_comptes c on c.id = ce.compte_id
    where ce.entite_id = e and c.statut <> 'retire'
      and (auth.uid() is null or c.organisation_id = mon_organisation() or est_plateforme())
  )
$$;
create or replace function entites_whatsapp(p_org uuid) returns setof uuid language sql stable security definer set search_path = public, pg_temp as $$
  select ce.entite_id from whatsapp_compte_entites ce join whatsapp_comptes c on c.id = ce.compte_id join entites x on x.id = ce.entite_id
  where c.organisation_id = p_org and c.statut <> 'retire' and x.organisation_id = p_org
    and (auth.uid() is null or p_org = mon_organisation() or est_plateforme())
$$;
create or replace function whatsapp_fuseau(p_org uuid) returns text language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select o.fuseau from organisations o where o.id = p_org and exists (select 1 from pg_timezone_names t where t.name = o.fuseau)), 'UTC')
$$;
-- La clé de la nuit dans un fuseau donné (même règle que whatsapp_nuit_cle de la migration 132, qui reste pour le retour). Nom à part :
-- retour-132 retire toutes les fonctions « whatsapp_…nuit… », celle-ci appartient à la 234.
create or replace function whatsapp_cle_horaire(p_quand timestamptz, p_debut time, p_fin time, p_fuseau text) returns date
language sql stable set search_path = public, pg_temp as $$
  select case
    when p_quand is null or p_debut is null or p_fin is null or p_debut = p_fin then null
    when p_debut > p_fin then case when l::time >= p_debut then l::date when l::time < p_fin then (l::date - 1) end
    else case when l::time >= p_debut and l::time < p_fin then l::date end
  end
  from (select p_quand at time zone coalesce(nullif(p_fuseau, ''), 'UTC') as l) x
$$;
revoke all on function est_entite_whatsapp(uuid), entites_whatsapp(uuid), whatsapp_fuseau(uuid), whatsapp_cle_horaire(timestamptz, time, time, text) from public, anon;
-- Le fuseau et la clé de la nuit ne servent qu'aux fonctions de la base (security definer) et à la clé de service.
revoke all on function whatsapp_fuseau(uuid), whatsapp_cle_horaire(timestamptz, time, time, text) from authenticated;
grant execute on function est_entite_whatsapp(uuid), entites_whatsapp(uuid) to authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function est_entite_whatsapp(uuid), entites_whatsapp(uuid), whatsapp_fuseau(uuid), whatsapp_cle_horaire(timestamptz, time, time, text) to service_role';
  end if;
end
$$;

-- 2. Les fonctions qui testaient le slug, réécrites en place. Motif : « <alias>.slug in ('<a>', '<b>') » devient
--    « est_entite_whatsapp(<alias>.id) ». Attendu : le nombre de conditions par fonction.
do $$
declare
  f record;
  def text;
  n integer;
  motif constant text := '([a-z_]+\.)?slug in \(''[a-z]+'', ''[a-z]+''\)';
begin
  for f in select * from (values
    ('whatsapp_peut(uuid,text)', 1), ('whatsapp_peut_dans(uuid,uuid,text)', 1), ('whatsapp_lit(uuid,uuid)', 1), ('whatsapp_lit_pour(uuid,uuid)', 1),
    ('whatsapp_trouver_client(uuid,text)', 1), ('whatsapp_reclasser()', 2), ('agent_whatsapp_lisible()', 1), ('whatsapp_relier_apres_demande(uuid)', 1),
    ('whatsapp_numero_partenaire(uuid,text)', 1), ('whatsapp_regler_nuit(uuid,boolean,text,time,time,timestamptz)', 5), ('controler_apporteur_dossier()', 1)
  ) v(sig, attendu) loop
    def := pg_get_functiondef(f.sig::regprocedure);
    insert into gestion_retours.whatsapp_l10_avant values (f.sig, 'fonction', def) on conflict (objet) do nothing;
    select count(*) into n from regexp_matches(def, motif, 'g');
    if n = 0 and position('est_entite_whatsapp(' in def) > 0 then continue; end if;  -- déjà passée
    if n <> f.attendu then
      raise exception 'Migration 234 arrêtée : % a % condition(s) sur le slug, % attendue(s). Texte en base différent de celui du dépôt.', f.sig, n, f.attendu;
    end if;
    execute regexp_replace(def, motif, 'est_entite_whatsapp(\1id)', 'g');
  end loop;
end
$$;

-- 3. Étapes manuelles : « aucune » ou le slug d'une entreprise du numéro de la conversation.
do $$
declare
  def text;
  motif constant text := 'cle not in \(''[a-z]+'', ''[a-z]+'', ''aucune''\)';
begin
  def := pg_get_functiondef('whatsapp_etape_outil()'::regprocedure);
  insert into gestion_retours.whatsapp_l10_avant values ('whatsapp_etape_outil()', 'fonction', def) on conflict (objet) do nothing;
  if position('est_entite_whatsapp(' in def) > 0 then return; end if;
  if (select count(*) from regexp_matches(def, motif, 'g')) <> 1 then
    raise exception 'Migration 234 arrêtée : whatsapp_etape_outil() n''a pas la liste de clés attendue.';
  end if;
  execute regexp_replace(def, motif,
    '(cle <> ''aucune'' and cle not in (select x.slug from entites x where x.organisation_id = new.organisation_id and est_entite_whatsapp(x.id)))');
end
$$;

-- 4. Nuit dans le fuseau de l'organisation : la reprise (migration 132) passe à whatsapp_cle_horaire, le motif (migration 134) est réécrit.
do $$
declare
  def text;
  motif constant text := 'whatsapp_nuit_cle\(([^(),]+), ([^(),]+), ([^(),]+)\)';
begin
  def := pg_get_functiondef('whatsapp_reprendre_nuit(uuid)'::regprocedure);
  insert into gestion_retours.whatsapp_l10_avant values ('whatsapp_reprendre_nuit(uuid)', 'fonction', def) on conflict (objet) do nothing;
  if position('whatsapp_fuseau(' in def) > 0 then return; end if;
  if (select count(*) from regexp_matches(def, motif, 'g')) <> 2 then
    raise exception 'Migration 234 arrêtée : whatsapp_reprendre_nuit(uuid) n''a pas les deux appels attendus à whatsapp_nuit_cle.';
  end if;
  execute regexp_replace(def, motif, 'whatsapp_cle_horaire(\1, \2, \3, whatsapp_fuseau(p_org))', 'g');
end
$$;
insert into gestion_retours.whatsapp_l10_avant values ('whatsapp_nuit_motif(uuid,timestamptz)', 'fonction', pg_get_functiondef('whatsapp_nuit_motif(uuid,timestamptz)'::regprocedure)) on conflict (objet) do nothing;
create or replace function whatsapp_nuit_motif(p_conversation uuid, p_quand timestamptz, out motif text, out nuit date)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  c record;
  r record;
  z text;
begin
  select w.id, w.organisation_id, w.telephone, w.reponses, w.type_contact, w.partenaire_id into c from whatsapp_conversations w where w.id = p_conversation;
  if c.id is null then motif := 'conversation'; return; end if;
  if c.telephone is null then motif := 'sans_numero'; return; end if;
  -- Contact personnel (reponses = 'jamais', migration 60), partenaire ou apporteur (migrations 68 et 110), fiche partenaire.
  if c.reponses = 'jamais' then motif := 'personnel'; return; end if;
  if coalesce(c.type_contact, 'client') <> 'client' or c.partenaire_id is not null then motif := 'pas_client'; return; end if;
  if c.type_contact is null and whatsapp_numero_partenaire(c.organisation_id, c.telephone) then motif := 'pas_client'; return; end if;
  select x.nuit_active, x.nuit_debut, x.nuit_fin, x.numero into r from whatsapp_reglages x where x.organisation_id = c.organisation_id;
  if r.nuit_active is null or not r.nuit_active then motif := 'coupe'; return; end if;
  if r.numero is null then motif := 'numero_inconnu'; return; end if;
  -- Lot L10 : le fuseau de l'organisation (migration 157), plus une ville écrite ici.
  z := whatsapp_fuseau(c.organisation_id);
  nuit := whatsapp_cle_horaire(p_quand, r.nuit_debut, r.nuit_fin, z);
  if nuit is null then motif := 'jour'; return; end if;
  -- Le message est de cette nuit, et c'est encore cette nuit : un message de 05:59 rangé à 06:01 n'appelle aucune réponse.
  if nuit is distinct from whatsapp_cle_horaire(now(), r.nuit_debut, r.nuit_fin, z) then motif := 'nuit_finie'; return; end if;
  -- L'équipe a déjà écrit depuis le début de la nuit (app ou Gestion ; un envoi en échec n'est pas une réponse).
  if exists (select 1 from whatsapp_messages s where s.conversation_id = c.id and s.sens = 'sortant' and s.automatique is null
      and coalesce(s.statut_envoi, '') <> 'echec' and s.envoye_le >= ((nuit + r.nuit_debut) at time zone z)) then
    motif := 'deja_repondu'; return;
  end if;
  -- Migration 134 : seulement une personne qui n'avait jamais écrit. Connue : une conversation ouverte, ou un message gardé (reçu ou envoyé),
  -- avant le début de cette nuit, ou une fiche client ou un dossier relié. Le message automatique ne compte pas. L'historique de Gestion
  -- commence le 20.11.2026.
  if exists (select 1 from whatsapp_conversations w where w.id = c.id
      and (w.client_id is not null or w.dossier_id is not null or w.meme_client_que is not null or w.created_at < ((nuit + r.nuit_debut) at time zone z)))
    or exists (select 1 from whatsapp_messages s where s.conversation_id = c.id and s.automatique is null
      and s.envoye_le < ((nuit + r.nuit_debut) at time zone z)) then
    motif := 'deja_connu'; return;
  end if;
end
$$;

-- 5. type_source : 'equipe'. L'ancienne valeur est lue dans la contrainte en place (elle n'est écrite nulle part ici) et gardée pour le retour.
do $$
declare
  def text;
  ancienne text;
  n integer;
begin
  select pg_get_constraintdef(oid) into def from pg_constraint where conrelid = 'public.whatsapp_conversations'::regclass and conname = 'whatsapp_conversations_type_source_check';
  -- Sans la migration 110 (type du contact), rien à renommer : la 110 posera ses valeurs, la 234 rejouée ensuite les renommera.
  if def is null or to_regprocedure('public.whatsapp_type_source()') is null then
    raise notice 'Migration 234 : type_source absent (migration 110), section 5 sans objet.';
    return;
  end if;
  insert into gestion_retours.whatsapp_l10_avant values ('whatsapp_conversations_type_source_check', 'contrainte', def) on conflict (objet) do nothing;
  select v into ancienne from (
    select (regexp_matches(definition, '''([a-z]+)''::text', 'g'))[1] as v from gestion_retours.whatsapp_l10_avant where objet = 'whatsapp_conversations_type_source_check'
  ) m where v not in ('deduit', 'equipe') limit 1;
  if ancienne is null then raise exception 'Migration 234 arrêtée : valeur de base de type_source introuvable dans la contrainte.'; end if;
  insert into gestion_retours.whatsapp_l10_avant values ('valeur:type_source', 'valeur', ancienne) on conflict (objet) do nothing;
  insert into gestion_retours.whatsapp_l10_avant values ('whatsapp_type_source()', 'fonction', pg_get_functiondef('whatsapp_type_source()'::regprocedure)) on conflict (objet) do nothing;
  if position('''equipe''' in def) = 0 then
    alter table whatsapp_conversations drop constraint whatsapp_conversations_type_source_check;
    execute format('alter table whatsapp_conversations add constraint whatsapp_conversations_type_source_check check (type_source is null or type_source in (%L, %L, %L)) not valid', 'deduit', 'equipe', ancienne);
  end if;
  -- Lignes renommées par lots (verrous de ligne seulement). Le déclencheur de type n'agit pas sous la clé de service (auth.uid() nul) :
  -- il garde type_source de l'ancienne ligne ; on le contourne pour ce renommage, et seulement pour lui.
  alter table whatsapp_conversations disable trigger whatsapp_type_source;
  loop
    update whatsapp_conversations set type_source = 'equipe'
    -- R400-14 : seulement les lignes dont le type est posé. Une conversation dont l'équipe a retiré le type garde l'ancienne valeur, que
    -- l'écran encore en ligne (avant le déploiement du nouvel écran) lit comme « posé par l'équipe » ; la 235 la renomme.
    where id in (select id from whatsapp_conversations where type_source = ancienne and type_contact is not null limit 5000);
    get diagnostics n = row_count;
    exit when n = 0;
  end loop;
  alter table whatsapp_conversations enable trigger whatsapp_type_source;
  -- L'ancienne valeur reste admise par la contrainte jusqu'à la 235 (une écriture qui passe outre les déclencheurs, un retour) ; les
  -- écritures ordinaires la rangent « equipe » (whatsapp_type_source_valeur ci-dessous).
  alter table whatsapp_conversations drop constraint whatsapp_conversations_type_source_check;
  execute format('alter table whatsapp_conversations add constraint whatsapp_conversations_type_source_check check (type_source is null or type_source in (%L, %L, %L)) not valid', 'deduit', 'equipe', ancienne);
  alter table whatsapp_conversations validate constraint whatsapp_conversations_type_source_check;
end
$$;
do $d$
begin
  -- Déclencheur de la 110 réécrit seulement quand la 110 est là (sinon la 110 le posera, la 234 rejouée le réécrira).
  if not exists (select 1 from gestion_retours.whatsapp_l10_avant where objet = 'valeur:type_source') then return; end if;
  execute $f$
create or replace function whatsapp_type_source() returns trigger language plpgsql security definer set search_path = public as $c$
begin
  if auth.uid() is null then
    if old.type_contact is null and new.type_contact is not null then
      if new.type_contact = 'partenaire' and old.type_source is null and old.reponses is distinct from 'jamais' and old.partenaire_id is null and new.partenaire_id is null
         and old.client_id is null and new.client_id is null and old.dossier_id is null and new.dossier_id is null then
        new.type_source := 'deduit';
      else
        new.type_contact := old.type_contact;
        new.type_source := old.type_source;
      end if;
    else
      new.type_source := old.type_source;
    end if;
  else
    new.type_avis := old.type_avis;
    new.type_signaux := old.type_signaux;
    if new.type_contact is distinct from old.type_contact then
      new.type_source := 'equipe';
    elsif new.type_source is distinct from old.type_source then
      -- Lot L10 : l'équipe confirme un type déduit, avec « equipe » ou avec la valeur d'avant (écran pas encore rechargé), rangée « equipe ».
      new.type_source := case when (new.type_source = 'equipe' or new.type_source = (select a.definition from gestion_retours.whatsapp_l10_avant a where a.objet = 'valeur:type_source'))
        and old.type_contact is not null then 'equipe' else old.type_source end;
    end if;
  end if;
  return new;
end
$c$
$f$;
end
$d$;
-- Une écriture de l'ancienne valeur (clé de service, écran pas encore rechargé, insertion directe) est rangée « equipe » : lue dans
-- gestion_retours.whatsapp_l10_avant, jamais écrite ici. Nom choisi pour passer après whatsapp_type_source (ordre alphabétique des déclencheurs).
create or replace function whatsapp_type_source_valeur() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.type_source is not null and new.type_source = (select a.definition from gestion_retours.whatsapp_l10_avant a where a.objet = 'valeur:type_source') then
    new.type_source := 'equipe';
  end if;
  return new;
end
$$;
revoke all on function whatsapp_type_source_valeur() from public, anon, authenticated;
do $$
begin
  if exists (select 1 from gestion_retours.whatsapp_l10_avant where objet = 'valeur:type_source') then
    drop trigger if exists whatsapp_type_source_valeur on whatsapp_conversations;
    create trigger whatsapp_type_source_valeur before insert or update of type_source on whatsapp_conversations for each row execute function whatsapp_type_source_valeur();
  end if;
end
$$;

-- 6. Entreprise proposée : la référence d'entreprise à côté du slug, tenue à jour dans les deux sens.
do $$
declare
  def text;
  n integer;
begin
  select pg_get_constraintdef(oid) into def from pg_constraint where conrelid = 'public.whatsapp_propositions'::regclass and conname = 'whatsapp_propositions_entreprise_proposee_check';
  if def is not null then
    insert into gestion_retours.whatsapp_l10_avant values ('whatsapp_propositions_entreprise_proposee_check', 'contrainte', def) on conflict (objet) do nothing;
  end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'whatsapp_propositions' and column_name = 'entreprise_proposee_id') then
    alter table whatsapp_propositions add column entreprise_proposee_id uuid;
    alter table whatsapp_propositions add constraint whatsapp_propositions_entreprise_proposee_id_fkey foreign key (entreprise_proposee_id) references entites (id) on delete set null not valid;
  end if;
  -- Reprise : le slug de la proposition, parmi les entreprises de l'organisation de la conversation (l'histoire telle qu'elle est).
  loop
    update whatsapp_propositions p set entreprise_proposee_id = x.id
    from whatsapp_conversations c, entites x
    where p.id in (select q.id from whatsapp_propositions q where q.entreprise_proposee is not null and q.entreprise_proposee_id is null limit 5000)
      and c.id = p.conversation_id and x.organisation_id = c.organisation_id and p.entreprise_proposee = x.slug;
    get diagnostics n = row_count;
    exit when n = 0;
  end loop;
  if exists (select 1 from whatsapp_propositions where entreprise_proposee is not null and entreprise_proposee_id is null) then
    raise exception 'Migration 234 arrêtée : une proposition a une entreprise sans équivalent dans son organisation.';
  end if;
  alter table whatsapp_propositions validate constraint whatsapp_propositions_entreprise_proposee_id_fkey;
  alter table whatsapp_propositions drop constraint if exists whatsapp_propositions_entreprise_proposee_check;
end
$$;
create or replace function whatsapp_proposition_entreprise() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  org uuid;
  x record;
begin
  select c.organisation_id into org from whatsapp_conversations c where c.id = new.conversation_id;
  if new.entreprise_proposee_id is not null and (tg_op = 'INSERT' or new.entreprise_proposee_id is distinct from old.entreprise_proposee_id) then
    select e.id, e.slug into x from entites e where e.id = new.entreprise_proposee_id and e.organisation_id = org and est_entite_whatsapp(e.id);
    if x.id is null then raise exception 'Entreprise proposée hors du numéro de l''organisation' using errcode = '23514'; end if;
    new.entreprise_proposee := x.slug;
  elsif new.entreprise_proposee is not null and (tg_op = 'INSERT' or new.entreprise_proposee is distinct from old.entreprise_proposee) then
    -- Écrit par l'ancien code (le slug seul) : l'id suit.
    select e.id into x from entites e where e.organisation_id = org and est_entite_whatsapp(e.id) and new.entreprise_proposee = e.slug;
    if x.id is null then raise exception 'Entreprise proposée hors du numéro de l''organisation' using errcode = '23514'; end if;
    new.entreprise_proposee_id := x.id;
  elsif new.entreprise_proposee is null and new.entreprise_proposee_id is null then
    null;
  elsif tg_op = 'UPDATE' and new.entreprise_proposee is null and old.entreprise_proposee is not null then
    new.entreprise_proposee_id := null;
  elsif tg_op = 'UPDATE' and new.entreprise_proposee_id is null and old.entreprise_proposee_id is not null then
    new.entreprise_proposee := null;
  end if;
  return new;
end
$$;
revoke all on function whatsapp_proposition_entreprise() from public, anon, authenticated;
drop trigger if exists whatsapp_proposition_entreprise on whatsapp_propositions;
create trigger whatsapp_proposition_entreprise before insert or update of entreprise_proposee, entreprise_proposee_id on whatsapp_propositions
  for each row execute function whatsapp_proposition_entreprise();

commit;
