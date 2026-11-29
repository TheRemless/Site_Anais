-- Gestion : migration 177, socle des notifications (lot L19, 29.11.2026).
-- Une notification par personne, gardée 90 jours, avec son lu ou non lu ; ses envois par canal et par appareil ; un seul point d'émission,
-- notifier(), fermé aux connectés. Aucun émetteur n'est branché ici (lot L21) : tant qu'il n'y en a pas, cette migration ne change rien
-- à ce que reçoit qui que ce soit. Les préférences (personne, rôle, organisation) arrivent avec la migration 178, qui remplace les deux
-- fonctions notification_canal_actif() et notification_fin_silence() posées ici dans leur version « défaut du catalogue ».
-- Rejouable. Retour arrière : retour-178 puis retour-177.

begin;

-- 0. Les appareils abonnés (migration 17), reposés à l'identique seulement s'ils manquent : une base rejouée sans la 17 (contrôles PGlite
-- qui partent de la 18) passe aussi cette migration. Sur une base réelle, la table existe et rien ne change.
do $$
begin
  if to_regclass('public.abonnements_push') is null then
    create table abonnements_push (
      id uuid primary key default gen_random_uuid(),
      user_id uuid not null references profils (user_id) on delete cascade,
      endpoint text not null unique,
      p256dh text not null,
      auth text not null,
      cree_le timestamptz not null default now()
    );
    create index on abonnements_push (user_id);
    alter table abonnements_push enable row level security;
    revoke all on abonnements_push from anon, authenticated;
    grant select, delete on abonnements_push to authenticated;
    create policy "voir ses abonnements" on abonnements_push for select to authenticated using (user_id = auth.uid());
    create policy "retirer ses abonnements" on abonnements_push for delete to authenticated using (user_id = auth.uid());
  end if;
end $$;

-- 1. Catalogue des types, copie de supabase/functions/_socle/notifications-catalogue.js (un test compare les deux).
create table if not exists notifications_types (
  type text primary key check (type ~ '^[a-z]+\.[a-z0-9_]+$'),
  categorie text not null check (categorie ~ '^[a-z_]+$'),
  urgence text not null check (urgence in ('urgente', 'normale', 'basse')),
  push boolean not null,
  email boolean not null,
  fenetre integer not null check (fenetre between 0 and 3600),
  ttl integer not null check (ttl between 60 and 604800),
  -- R382-19 : absence = secondes ; le push n'est envoyé que si l'outil n'est pas ouvert et visible chez la personne depuis ce délai
  -- (0 = toujours). groupe_type : sur un même appareil, les push dus de ce type partent en un seul message, quelle que soit leur cle_groupe
  -- (« 4 nouveaux messages WhatsApp » pour plusieurs conversations).
  absence integer not null default 0 check (absence between 0 and 3600),
  groupe_type boolean not null default false
);
alter table notifications_types add column if not exists absence integer not null default 0 check (absence between 0 and 3600);
alter table notifications_types add column if not exists groupe_type boolean not null default false;
-- Gabarits des émetteurs écrits en SQL (déclencheurs) : { fr: { titre, corps, titre_push, corps_push }, en: {…}, th: {…} }, où « {cle} »
-- prend la valeur de p_donnees.valeurs.cle (R382-10). Vides ici : chaque lot qui branche un émetteur SQL les pose, en base et dans
-- notifications-catalogue.js (comparés par le test). Un émetteur en JS passe ses textes et n'en a pas besoin.
alter table notifications_types add column if not exists gabarits jsonb not null default '{}' check (jsonb_typeof(gabarits) = 'object');
alter table notifications_types enable row level security;
revoke all on notifications_types from anon, authenticated;
grant select on notifications_types to authenticated;
drop policy if exists "lire le catalogue des notifications" on notifications_types;
create policy "lire le catalogue des notifications" on notifications_types for select to authenticated using (true);

insert into notifications_types (type, categorie, urgence, push, email, fenetre, ttl, absence, groupe_type) values
  ('site.demande_recue', 'site', 'normale', true, false, 120, 86400, 0, false),
  ('rappel.veille', 'rappel', 'normale', true, false, 0, 21600, 0, false),
  ('rappel.lendemain', 'rappel', 'normale', true, false, 0, 21600, 0, false),
  ('rappel.h1', 'rappel', 'urgente', true, false, 0, 3600, 0, false),
  ('rappel.depart_demain', 'rappel', 'normale', true, false, 60, 21600, 0, false),
  ('whatsapp.message_recu', 'whatsapp', 'normale', false, false, 120, 21600, 0, true),
  ('whatsapp.conversation_attribuee', 'whatsapp', 'normale', true, false, 0, 86400, 0, false),
  ('whatsapp.envoi_echoue', 'whatsapp', 'urgente', true, false, 0, 21600, 0, false),
  ('assistant.reponse_terminee', 'assistant', 'normale', true, false, 30, 3600, 30, false),
  ('paiement.recu', 'paiement', 'basse', false, false, 0, 86400, 0, false),
  ('paiement.en_retard', 'paiement', 'basse', false, false, 0, 86400, 0, false),
  ('tache.due', 'tache', 'normale', true, false, 60, 43200, 0, false),
  ('quota.seuil', 'quota', 'normale', true, true, 0, 86400, 0, false),
  ('quota.atteint', 'quota', 'normale', true, true, 0, 86400, 0, false),
  ('abonnement.impaye', 'abonnement', 'urgente', false, true, 0, 86400, 0, false),
  ('abonnement.restreint', 'abonnement', 'urgente', false, true, 0, 86400, 0, false),
  ('version.nouvelle', 'version', 'basse', false, false, 0, 86400, 0, false),
  ('amelioration.suivi', 'amelioration', 'normale', true, false, 0, 86400, 0, false),
  ('plateforme.budget', 'plateforme', 'urgente', true, false, 0, 86400, 0, false),
  ('plateforme.credit', 'plateforme', 'urgente', true, false, 0, 86400, 0, false),
  ('plateforme.sauvegarde', 'plateforme', 'urgente', true, false, 0, 86400, 0, false)
on conflict (type) do update set categorie = excluded.categorie, urgence = excluded.urgence, push = excluded.push, email = excluded.email,
  fenetre = excluded.fenetre, ttl = excluded.ttl, absence = excluded.absence, groupe_type = excluded.groupe_type;

-- 2. Les notifications : une ligne par destinataire. Le texte est déjà dans la langue de la personne (profils.langue, sinon celle de
-- l'organisation). raison : pourquoi elle la reçoit (code lu par l'écran, catalogue RAISONS). cle_unique : un émetteur qui rejoue le même
-- événement n'écrit pas une seconde ligne pour la même personne. cle_groupe : les push d'un même groupe partent en un seul message.
create table if not exists notifications (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references organisations (id) on delete cascade,
  entite_id uuid references entites (id) on delete cascade,
  user_id uuid not null references profils (user_id) on delete cascade,
  type text not null references notifications_types (type),
  urgence text not null check (urgence in ('urgente', 'normale', 'basse')),
  titre text not null check (length(titre) between 1 and 120),
  corps text not null default '' check (length(corps) <= 400),
  -- Lien profond dans l'outil (« #/… » ou « /gestion/… »), ou la page d'une demande d'amélioration, comme le service worker l'accepte déjà.
  lien text check (lien is null or lien ~ '^#/' or lien ~ '^/gestion/' or lien ~ '^https://github\.com/'),
  donnees jsonb not null default '{}' check (jsonb_typeof(donnees) = 'object' and octet_length(donnees::text) <= 4000),
  cle_unique text check (length(cle_unique) between 1 and 200),
  cle_groupe text check (length(cle_groupe) between 1 and 200),
  raison text not null check (raison ~ '^[a-z_]+(:[a-z_.]+)?$'),
  cree_le timestamptz not null default now(),
  lu_le timestamptz,
  archive_le timestamptz
);
-- R382-08 : la langue retenue pour cette personne (le distributeur titre le résumé dans cette langue, thaï compris).
-- R382-09 : un texte plus court pour l'écran verrouillé (vide = celui du centre).
-- R382-04 : les entreprises où le droit de la raison « permission:… » a été vérifié, revérifié à la lecture et avant l'envoi.
alter table notifications add column if not exists langue text check (langue ~ '^[a-z]{2}$');
alter table notifications add column if not exists titre_push text check (length(titre_push) between 1 and 120);
alter table notifications add column if not exists corps_push text check (length(corps_push) <= 400);
alter table notifications add column if not exists entites_droit uuid[];
-- R382-14 : un lien borné (la charge du push doit tenir en 4 Ko, seul le corps se raccourcit).
alter table notifications drop constraint if exists notifications_lien_longueur;
alter table notifications add constraint notifications_lien_longueur check (length(lien) <= 500);
-- R382-12 : unique par personne ET par type (deux émetteurs qui prennent la même clé pour deux types ne s'effacent pas).
drop index if exists notifications_cle_unique;
create unique index if not exists notifications_cle_unique_type on notifications (user_id, type, cle_unique) where cle_unique is not null;
create index if not exists notifications_personne on notifications (user_id, cree_le desc);
create index if not exists notifications_non_lues on notifications (user_id) where lu_le is null;
create index if not exists notifications_age on notifications (cree_le);
alter table notifications enable row level security;
revoke all on notifications from anon, authenticated;
grant select on notifications to authenticated;
-- La politique de lecture est posée au point 4, après les fonctions qu'elle appelle.

-- 2 bis. R382-19 : l'outil ouvert et visible chez la personne (posé par l'écran, L20, au plus toutes les 20 s). Le distributeur garde au
-- centre, sans push, un type qui a une « absence » quand la personne a l'outil sous les yeux.
create table if not exists notifications_presence (
  user_id uuid primary key references profils (user_id) on delete cascade,
  vu_le timestamptz not null default now()
);
alter table notifications_presence enable row level security;
revoke all on notifications_presence from anon, authenticated;
grant select on notifications_presence to authenticated;
drop policy if exists "voir sa presence" on notifications_presence;
create policy "voir sa presence" on notifications_presence for select to authenticated using (user_id = (select auth.uid()));

create or replace function signaler_presence() returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Connexion requise' using errcode = '42501'; end if;
  insert into notifications_presence (user_id, vu_le) values (auth.uid(), now())
  on conflict (user_id) do update set vu_le = excluded.vu_le;
end
$$;

-- 3. Les envois : une ligne par canal et par appareil. Lecture par l'éditeur seul (suivi technique) ; l'écran n'en a pas besoin.
create table if not exists notifications_envois (
  id bigint generated always as identity primary key,
  notification_id uuid not null references notifications (id) on delete cascade,
  user_id uuid not null references profils (user_id) on delete cascade,
  abonnement_id uuid references abonnements_push (id) on delete set null,
  canal text not null check (canal in ('push', 'email', 'resume')),
  cle_groupe text,
  prevu_le timestamptz not null,
  expire_le timestamptz not null,
  pris_le timestamptz,
  envoye_le timestamptz,
  etat text not null default 'a_envoyer' check (etat in ('a_envoyer', 'en_cours', 'envoye', 'echec', 'retire', 'expire', 'annule')),
  tentatives integer not null default 0,
  erreur text check (length(erreur) <= 300)
);
create index if not exists notifications_envois_dus on notifications_envois (prevu_le) where etat in ('a_envoyer', 'en_cours');
create index if not exists notifications_envois_groupe on notifications_envois (abonnement_id, cle_groupe) where etat = 'a_envoyer';
create index if not exists notifications_envois_notification on notifications_envois (notification_id);
alter table notifications_envois enable row level security;
revoke all on notifications_envois from anon, authenticated;
grant select on notifications_envois to authenticated;
drop policy if exists "envois lus par l'editeur" on notifications_envois;
create policy "envois lus par l'editeur" on notifications_envois for select to authenticated using (est_plateforme());

-- 4. Le droit d'une personne donnée dans une entreprise (permissions_dans() ne vaut que pour la personne connectée).
-- Administrateur de l'organisation, rôle « tous droits » ou droit écrit sur son rôle dans cette entreprise ; compte actif de la même organisation.
-- R382-03 : le rôle doit voir toute l'entreprise (portée « toute », comme voit_tout() et whatsapp_peut()). Un rôle « mes dossiers » ne reçoit
-- rien par la cible « permission » : l'émetteur le nomme dans « personnes » quand l'objet est le sien (responsable, auteur).
create or replace function notification_permet(p_user uuid, p_entite uuid, p_droit text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from profils pr join entites en on en.id = p_entite
    where pr.user_id = p_user and pr.actif and pr.organisation_id = en.organisation_id
      and (pr.super_admin or exists (select 1 from membres m join roles r on r.id = m.role_id
                                     where m.user_id = p_user and m.entite_id = p_entite and r.portee = 'toute'
                                       and (r.tous_droits or p_droit = any (r.permissions))))
  )
$$;

-- R382-01 et R382-04 : la personne a-t-elle encore droit à cette notification ? Compte actif ; organisation de la notification (sauf l'éditeur
-- pour ses alertes) ; administrateur encore administrateur ; droit « permission:… » encore tenu dans une des entreprises vérifiées à
-- l'émission. Une personne nommée par l'émetteur (responsable, attribuée, auteur) garde sa notification tant que son compte et son
-- organisation ne changent pas : le socle ne connaît pas l'objet, l'émetteur ne nomme que qui peut l'ouvrir.
create or replace function notification_toujours_due(p_user uuid, p_org uuid, p_entite uuid, p_entites uuid[], p_raison text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((
    select case
      when not pr.actif then false
      when p_raison = 'plateforme' then pr.plateforme
      when pr.organisation_id is distinct from p_org then false
      when p_raison = 'administrateur' then pr.super_admin
      when p_raison like 'permission:%' then exists (
        select 1 from unnest(coalesce(p_entites, case when p_entite is null then '{}'::uuid[] else array[p_entite] end)) e
        where notification_permet(p_user, e, substr(p_raison, 12)))
      else true end
    from profils pr where pr.user_id = p_user), false)
$$;

-- La même question pour la personne connectée, seule forme ouverte aux connectés (politique de lecture).
create or replace function notification_encore_due(p_org uuid, p_entite uuid, p_entites uuid[], p_raison text) returns boolean
language sql stable security definer set search_path = public as $$
  select notification_toujours_due(auth.uid(), p_org, p_entite, p_entites, p_raison)
$$;

-- Chacun ne lit que les siennes, dans son organisation actuelle (l'éditeur, les siennes partout), et seulement s'il y a encore droit :
-- un rôle retiré cache aussitôt le titre et le corps reçus par ce rôle (R382-04).
drop policy if exists "lire ses notifications" on notifications;
create policy "lire ses notifications" on notifications for select to authenticated
  using (user_id = (select auth.uid()) and (organisation_id = (select mon_organisation()) or (select est_plateforme()))
         and notification_encore_due(organisation_id, entite_id, entites_droit, raison));

-- 5. Préférences : version « défaut du catalogue » (la migration 178 la remplace par la résolution personne, rôle, organisation).
create or replace function notification_canal_actif(p_user uuid, p_org uuid, p_entite uuid, p_type text, p_canal text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select case p_canal when 'centre' then true when 'push' then t.push when 'email' then t.email else false end
                   from notifications_types t where t.type = p_type), false)
$$;

-- Heures de silence : version sans préférence (la migration 178 la remplace). Rend l'heure à laquelle un push prévu à p_a peut partir.
create or replace function notification_fin_silence(p_user uuid, p_org uuid, p_a timestamptz, p_urgence text) returns timestamptz
language sql stable security definer set search_path = public as $$
  select p_a
$$;

-- 5 bis. Réveil du distributeur depuis la base (R382-10), pour l'urgent écrit par un déclencheur : pg_net poste à la fonction
-- « notifications » avec l'adresse et le jeton gardés dans Vault (noms notifications_url et notifications_jeton, posés par
-- cron-notifications.sql). Sans pg_net, sans Vault ou sans ces secrets : rien, le cron de la minute prend le relais. Jamais d'erreur.
create or replace function notifications_reveiller() returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_url text;
  v_jeton text;
begin
  if to_regproc('net.http_post') is null or to_regclass('vault.decrypted_secrets') is null then return false; end if;
  execute $q$select (select decrypted_secret from vault.decrypted_secrets where name = 'notifications_url'),
                    (select decrypted_secret from vault.decrypted_secrets where name = 'notifications_jeton')$q$ into v_url, v_jeton;
  if v_url is null or v_jeton is null then return false; end if;
  execute 'select net.http_post(url := $1, body := $2, headers := $3, timeout_milliseconds := 5000)'
    using v_url, '{"mode": "distribuer"}'::jsonb, jsonb_build_object('Authorization', 'Bearer ' || v_jeton, 'Content-Type', 'application/json');
  return true;
exception when others then
  return false;
end
$$;

-- 6. Le seul point d'émission. p_cible (au moins une clé) :
--   personnes      : [user_id, …] nommés par l'émetteur (responsable, auteur, personne attribuée), comptes actifs de l'organisation ;
--   raison         : code de raison des personnes nommées (« responsable », « attribuee », « auteur » ; « personne » par défaut) ;
--   permission     : droit exigé (« dossiers.ecrire », « whatsapp.lire »…), dans les entreprises de « entites » (ou celle de
--                    p_donnees.entite, sinon toutes celles de l'organisation). Les administrateurs de l'organisation l'ont toujours ;
--   administrateurs: true, les administrateurs actifs de l'organisation ;
--   plateforme     : true, l'éditeur (profils.plateforme), quelle que soit son organisation ;
--   sauf           : [user_id, …] jamais destinataires (l'auteur d'une attribution) ;
--   langue         : langue imposée à tous les destinataires de l'appel (« th » pour le partenaire chauffeur, L34), sinon celle de chacun.
-- p_donnees : textes { fr: { titre, corps, titre_push, corps_push }, en: { … }, … } (mis en forme par _socle/notifier.js), ou, pour un
-- émetteur SQL, valeurs { cle: texte } qui remplissent les gabarits du type ; lien, entite, et toute donnée utile à l'écran (gardée dans
-- notifications.donnees, sans les textes ni les valeurs). titre_push et corps_push : texte de l'écran verrouillé, sans nom ni montant.
-- Rend { creees, doublons, coupees, envois, immediats, reveil_sql } : immediats > 0 sans reveil_sql dit à l'appelant de réveiller le
-- distributeur tout de suite (notifier.js le fait) ; reveil_sql vrai : la base l'a déjà fait par pg_net.
create or replace function notifier(p_org uuid, p_type text, p_cible jsonb, p_donnees jsonb, p_cle_unique text default null, p_cle_groupe text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  t notifications_types;
  v_langue_org text;
  v_entite uuid;
  v_entites uuid[];
  v_textes jsonb;
  v_donnees jsonb;
  v_lien text;
  v_droit text;
  v_sauf uuid[];
  v_raison_nommee text;
  v_org_pref uuid;
  v_entite_pref uuid;
  d record;
  a record;
  v_id uuid;
  v_langue text;
  v_titre text;
  v_corps text;
  v_prevu timestamptz;
  v_joint timestamptz;
  n_creees integer := 0;
  n_doublons integer := 0;
  n_coupees integer := 0;
  n_envois integer := 0;
  n_immediats integer := 0;
  g record;
  c record;
  v record;
  v_champs jsonb;
  v_texte text;
  v_langue_forcee text;
  v_bloc jsonb;
  v_titre_push text;
  v_corps_push text;
  v_reveil boolean := false;
begin
  select * into t from notifications_types where type = p_type;
  if not found then raise exception 'type de notification inconnu : %', p_type using errcode = '22023'; end if;
  select langue into v_langue_org from organisations where id = p_org;
  if not found then raise exception 'organisation inconnue' using errcode = '22023'; end if;
  if p_cible is null or jsonb_typeof(p_cible) <> 'object' then raise exception 'cible manquante' using errcode = '22023'; end if;
  if p_donnees is null or jsonb_typeof(p_donnees) <> 'object' then raise exception 'données manquantes' using errcode = '22023'; end if;

  v_textes := p_donnees -> 'textes';
  -- Émetteur SQL : les textes viennent des gabarits du type, « {cle} » remplacé par p_donnees.valeurs.cle.
  if v_textes is null and t.gabarits <> '{}'::jsonb then
    v_textes := '{}'::jsonb;
    for g in select key as langue, value as champs from jsonb_each(t.gabarits) loop
      v_champs := '{}'::jsonb;
      for c in select key as nom, value #>> '{}' as texte from jsonb_each(g.champs) loop
        v_texte := c.texte;
        for v in select key, value #>> '{}' as valeur from jsonb_each(coalesce(p_donnees -> 'valeurs', '{}'::jsonb)) loop
          v_texte := replace(v_texte, '{' || v.key || '}', coalesce(v.valeur, ''));
        end loop;
        v_champs := v_champs || jsonb_build_object(c.nom, v_texte);
      end loop;
      v_textes := v_textes || jsonb_build_object(g.langue, v_champs);
    end loop;
  end if;
  if jsonb_typeof(v_textes) is distinct from 'object'
     or not exists (select 1 from jsonb_each(v_textes) x where jsonb_typeof(x.value) = 'object' and nullif(btrim(x.value ->> 'titre'), '') is not null) then
    raise exception 'textes manquants' using errcode = '22023';
  end if;
  v_lien := nullif(p_donnees ->> 'lien', '');
  v_entite := nullif(p_donnees ->> 'entite', '')::uuid;
  if v_entite is not null and not exists (select 1 from entites where id = v_entite and organisation_id = p_org) then
    raise exception 'entreprise hors de l''organisation' using errcode = '42501';
  end if;
  v_donnees := p_donnees - 'textes' - 'valeurs';
  v_langue_forcee := nullif(p_cible ->> 'langue', '');
  if v_langue_forcee is not null and v_langue_forcee !~ '^[a-z]{2}$' then raise exception 'langue invalide' using errcode = '22023'; end if;

  v_droit := nullif(p_cible ->> 'permission', '');
  if jsonb_typeof(p_cible -> 'entites') = 'array' then
    select coalesce(array_agg(x::uuid), '{}') into v_entites from jsonb_array_elements_text(p_cible -> 'entites') x;
    if exists (select 1 from unnest(v_entites) e where not exists (select 1 from entites where id = e and organisation_id = p_org)) then
      raise exception 'entreprise hors de l''organisation' using errcode = '42501';
    end if;
  elsif v_entite is not null then
    v_entites := array[v_entite];
  else
    select coalesce(array_agg(id), '{}') into v_entites from entites where organisation_id = p_org;
  end if;
  v_sauf := case when jsonb_typeof(p_cible -> 'sauf') = 'array'
                 then (select coalesce(array_agg(x::uuid), '{}') from jsonb_array_elements_text(p_cible -> 'sauf') x) else '{}' end;
  v_raison_nommee := coalesce(nullif(p_cible ->> 'raison', ''), 'personne');

  for d in
    with demandes as (
      select x::uuid as user_id, v_raison_nommee as raison, 1 as rang
      from jsonb_array_elements_text(case when jsonb_typeof(p_cible -> 'personnes') = 'array' then p_cible -> 'personnes' else '[]'::jsonb end) x
      union all
      select pr.user_id, 'permission:' || v_droit, 2
      from profils pr
      where v_droit is not null and pr.organisation_id = p_org and pr.actif
        and exists (select 1 from unnest(v_entites) e where notification_permet(pr.user_id, e, v_droit))
      union all
      select pr.user_id, 'administrateur', 3 from profils pr
      where (p_cible ->> 'administrateurs') = 'true' and pr.organisation_id = p_org and pr.actif and pr.super_admin
      union all
      select pr.user_id, 'plateforme', 4 from profils pr
      where (p_cible ->> 'plateforme') = 'true' and pr.plateforme and pr.actif
    )
    select distinct on (dm.user_id) dm.user_id, dm.raison, pr.langue, pr.organisation_id as organisation_dest
    from demandes dm join profils pr on pr.user_id = dm.user_id and pr.actif
    where (pr.organisation_id = p_org or (dm.rang = 4 and pr.plateforme))
      and not (dm.user_id = any (v_sauf))
    order by dm.user_id, dm.rang
  loop
    -- L'éditeur suit ses propres préférences (celles de son organisation), jamais celles du client concerné par l'alerte.
    v_org_pref := case when d.raison = 'plateforme' then d.organisation_dest else p_org end;
    v_entite_pref := case when d.raison = 'plateforme' then null else v_entite end;
    if not notification_canal_actif(d.user_id, v_org_pref, v_entite_pref, p_type, 'centre') then
      n_coupees := n_coupees + 1;
      continue;
    end if;
    v_langue := coalesce(v_langue_forcee, d.langue, v_langue_org, 'fr');
    -- Tous les textes (titre, corps, écran verrouillé) viennent d'une seule langue : la sienne, sinon le français, sinon l'anglais.
    if nullif(btrim(v_textes -> v_langue ->> 'titre'), '') is null then
      select x.key into v_langue from jsonb_each(v_textes) x
      where jsonb_typeof(x.value) = 'object' and nullif(btrim(x.value ->> 'titre'), '') is not null
      order by x.key <> 'fr', x.key <> 'en', x.key limit 1;
    end if;
    v_bloc := v_textes -> v_langue;
    v_titre := btrim(v_bloc ->> 'titre');
    v_corps := coalesce(v_bloc ->> 'corps', '');
    v_titre_push := nullif(btrim(coalesce(v_bloc ->> 'titre_push', '')), '');
    v_corps_push := v_bloc ->> 'corps_push';
    v_id := null;
    insert into notifications (organisation_id, entite_id, user_id, type, urgence, titre, corps, lien, donnees, cle_unique, cle_groupe, raison,
                               langue, titre_push, corps_push, entites_droit)
    values (p_org, v_entite, d.user_id, p_type, t.urgence, left(v_titre, 120), left(v_corps, 400), v_lien, v_donnees, p_cle_unique, p_cle_groupe, d.raison,
            v_langue, left(v_titre_push, 120), left(v_corps_push, 400), case when d.raison like 'permission:%' then v_entites end)
    on conflict (user_id, type, cle_unique) where cle_unique is not null do nothing
    returning id into v_id;
    if v_id is null then
      n_doublons := n_doublons + 1;
      continue;
    end if;
    n_creees := n_creees + 1;

    if notification_canal_actif(d.user_id, v_org_pref, v_entite_pref, p_type, 'push') then
      for a in select id from abonnements_push where user_id = d.user_id loop
        v_prevu := now();
        if t.urgence <> 'urgente' and t.fenetre > 0 then
          v_joint := null;
          -- Un groupe déjà en attente sur cet appareil : le nouvel élément part avec lui, à la même heure.
          if p_cle_groupe is not null then
            select min(prevu_le) into v_joint from notifications_envois
            where abonnement_id = a.id and cle_groupe = p_cle_groupe and etat = 'a_envoyer' and prevu_le > now();
          end if;
          v_prevu := coalesce(v_joint, now() + make_interval(secs => t.fenetre));
        end if;
        v_prevu := notification_fin_silence(d.user_id, v_org_pref, v_prevu, t.urgence);
        -- R382-07 : le TTL compte à partir du moment où le push a le droit de partir (fin de la fenêtre ou du silence).
        insert into notifications_envois (notification_id, user_id, abonnement_id, canal, cle_groupe, prevu_le, expire_le)
        values (v_id, d.user_id, a.id, 'push', p_cle_groupe, v_prevu, greatest(v_prevu, now()) + make_interval(secs => t.ttl));
        n_envois := n_envois + 1;
        if v_prevu <= now() then n_immediats := n_immediats + 1; end if;
      end loop;
    end if;
  end loop;
  if n_immediats > 0 then v_reveil := notifications_reveiller(); end if;
  return jsonb_build_object('creees', n_creees, 'doublons', n_doublons, 'coupees', n_coupees, 'envois', n_envois, 'immediats', n_immediats,
                            'reveil_sql', v_reveil);
end
$$;

-- R382-10 : pour un déclencheur. Une panne de notification ne doit jamais annuler l'écriture qui l'a provoquée (un message WhatsApp
-- rangé, une réponse de l'Assistant) : l'erreur est rendue et signalée dans les journaux de la base, la transaction continue.
create or replace function notifier_sans_echec(p_org uuid, p_type text, p_cible jsonb, p_donnees jsonb, p_cle_unique text default null, p_cle_groupe text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  return notifier(p_org, p_type, p_cible, p_donnees, p_cle_unique, p_cle_groupe);
exception when others then
  raise warning 'notifier % : %', p_type, sqlerrm;
  return jsonb_build_object('erreur', left(sqlerrm, 300));
end
$$;

-- 7. La personne marque ses notifications lues : toutes si p_ids est null (une liste vide ne marque rien). Rend le nombre de lignes changées.
create or replace function marquer_notifications_lues(p_ids uuid[] default null) returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if auth.uid() is null then raise exception 'Connexion requise' using errcode = '42501'; end if;
  update notifications set lu_le = now()
  where user_id = (select auth.uid()) and lu_le is null and (organisation_id = (select mon_organisation()) or (select est_plateforme()))
    and (p_ids is null or id = any (p_ids));
  get diagnostics n = row_count;
  return n;
end
$$;

-- 7 bis. R382-16 : la personne archive (retire du centre) ses notifications, toutes si p_ids est null. Un push encore en file n'est pas
-- envoyé. Rend le nombre de lignes changées.
create or replace function archiver_notifications(p_ids uuid[] default null) returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if auth.uid() is null then raise exception 'Connexion requise' using errcode = '42501'; end if;
  update notifications set archive_le = now(), lu_le = coalesce(lu_le, now())
  where user_id = auth.uid() and archive_le is null and (organisation_id = mon_organisation() or est_plateforme())
    and (p_ids is null or id = any (p_ids));
  get diagnostics n = row_count;
  return n;
end
$$;

-- 7 ter. R382-20 : ouvrir l'objet marque lues ses notifications (la pastille de l'Assistant, une conversation WhatsApp) : toutes celles de
-- la personne qui portent cette cle_groupe (« assistant:<conversation> », « whatsapp:<conversation> »). Rend le nombre de lignes changées.
create or replace function marquer_notifications_lues_groupe(p_cle_groupe text) returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if auth.uid() is null then raise exception 'Connexion requise' using errcode = '42501'; end if;
  if nullif(p_cle_groupe, '') is null then return 0; end if;
  update notifications set lu_le = now()
  where user_id = auth.uid() and lu_le is null and cle_groupe = p_cle_groupe and (organisation_id = mon_organisation() or est_plateforme());
  get diagnostics n = row_count;
  return n;
end
$$;

-- 8. Distributeur (fonction « notifications », clé de service) : prend les push dus, groupés par appareil et par cle_groupe.
-- Avant de prendre : un push dont la notification est déjà lue, ou dont l'appareil a disparu, est annulé ; un push trop vieux expire ;
-- un push pris il y a plus de 5 minutes sans réponse (fonction coupée) est remis en attente, abandonné après 3 tentatives.
create or replace function notifications_a_distribuer(p_limite integer default 200) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v jsonb;
begin
  update notifications_envois e set etat = 'annule', erreur = 'deja lue'
  where e.etat = 'a_envoyer' and e.prevu_le <= now()
    and exists (select 1 from notifications n where n.id = e.notification_id and (n.lu_le is not null or n.archive_le is not null));
  -- R382-19 : l'outil est ouvert sous les yeux de la personne, la notification est déjà visible au centre.
  update notifications_envois e set etat = 'annule', erreur = 'outil ouvert'
  from notifications n join notifications_types t on t.type = n.type join notifications_presence pr on pr.user_id = n.user_id
  where n.id = e.notification_id and e.etat = 'a_envoyer' and e.prevu_le <= now() and t.absence > 0
    and pr.vu_le > now() - make_interval(secs => t.absence);
  update notifications_envois set etat = 'annule', erreur = 'appareil retire' where etat in ('a_envoyer', 'en_cours') and abonnement_id is null;
  -- R382-01, R382-04 : compte désactivé, passé dans une autre organisation, administrateur retiré ou droit perdu depuis l'émission.
  update notifications_envois e set etat = 'annule', erreur = 'destinataire retire'
  from notifications n
  where n.id = e.notification_id and e.etat = 'a_envoyer' and e.prevu_le <= now()
    and not notification_toujours_due(n.user_id, n.organisation_id, n.entite_id, n.entites_droit, n.raison);
  update notifications_envois set etat = 'expire' where etat in ('a_envoyer', 'en_cours') and expire_le <= now();
  update notifications_envois set etat = case when tentatives >= 3 then 'echec' else 'a_envoyer' end, erreur = 'sans reponse du distributeur'
  where etat = 'en_cours' and pris_le < now() - interval '5 minutes';

  with dus as (
    select id from notifications_envois
    where etat = 'a_envoyer' and canal = 'push' and prevu_le <= now()
    order by prevu_le, id
    limit greatest(1, least(coalesce(p_limite, 200), 1000))
    for update skip locked
  ), pris as (
    update notifications_envois e set etat = 'en_cours', pris_le = now(), tentatives = e.tentatives + 1
    from dus where e.id = dus.id
    returning e.id, e.notification_id, e.user_id, e.abonnement_id, e.cle_groupe, e.expire_le
  ), detail as (
    -- Le push montre le texte de l'écran verrouillé quand l'émetteur en a donné un (R382-09).
    select p.*, n.type, n.urgence, coalesce(n.titre_push, n.titre) as titre, coalesce(n.corps_push, n.corps) as corps, n.lien, n.cree_le, n.langue,
           case when t.groupe_type then 'type:' || n.type else coalesce(p.cle_groupe, 'n:' || n.id::text) end as groupe,
           (t.groupe_type or p.cle_groupe is not null) as nomme
    from pris p join notifications n on n.id = p.notification_id join notifications_types t on t.type = n.type
  ), groupes as (
    select abonnement_id, groupe, min(user_id::text)::uuid as user_id, array_agg(id order by id) as envois, count(*)::integer as nombre,
           min(expire_le) as expire_le,
           (array_agg(type order by cree_le desc, id desc))[1] as type,
           (array_agg(titre order by cree_le desc, id desc))[1] as titre,
           (array_agg(corps order by cree_le desc, id desc))[1] as corps,
           (array_agg(lien order by cree_le desc, id desc))[1] as lien,
           (array_agg(langue order by cree_le desc, id desc))[1] as langue,
           case when bool_or(urgence = 'urgente') then 'urgente' when bool_or(urgence = 'normale') then 'normale' else 'basse' end as urgence,
           bool_or(nomme) as groupe_nomme
    from detail group by abonnement_id, groupe
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'envois', g.envois, 'nombre', g.nombre, 'type', g.type, 'titre', g.titre, 'corps', g.corps, 'lien', g.lien,
           'urgence', g.urgence, 'expire_le', g.expire_le, 'cle_groupe', case when g.groupe_nomme then g.groupe end,
           'user_id', g.user_id, 'abonnement_id', g.abonnement_id, 'endpoint', ab.endpoint, 'p256dh', ab.p256dh, 'auth', ab.auth,
           'langue', coalesce(g.langue, pr.langue, o.langue, 'fr'),
           'nonlus', (select count(*) from notifications nn where nn.user_id = g.user_id and nn.lu_le is null and nn.archive_le is null
                     and (nn.organisation_id = pr.organisation_id or pr.plateforme))
         )), '[]'::jsonb)
  into v
  from groupes g
  join abonnements_push ab on ab.id = g.abonnement_id
  join profils pr on pr.user_id = g.user_id
  left join organisations o on o.id = pr.organisation_id;
  return v;
end
$$;

-- Résultat des envois : [{ envois: [id…], etat: 'envoye' | 'echec' | 'retire', erreur }]. « retire » (404, 410) supprime l'abonnement ;
-- un échec ordinaire est retenté une minute plus tard, trois fois au plus. Seuls les envois « en_cours » sont touchés.
create or replace function notifications_distribuees(p_resultats jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  r jsonb;
  v_ids bigint[];
  n_envoyes integer := 0;
  n_echecs integer := 0;
  n_retires integer := 0;
begin
  if jsonb_typeof(p_resultats) is distinct from 'array' then raise exception 'résultats attendus en liste' using errcode = '22023'; end if;
  for r in select * from jsonb_array_elements(p_resultats) loop
    select coalesce(array_agg(x::bigint), '{}') into v_ids from jsonb_array_elements_text(r -> 'envois') x;
    if r ->> 'etat' = 'envoye' then
      update notifications_envois set etat = 'envoye', envoye_le = now(), erreur = null where id = any (v_ids) and etat = 'en_cours';
      n_envoyes := n_envoyes + 1;
    elsif r ->> 'etat' = 'retire' then
      update notifications_envois set etat = 'retire', erreur = left(r ->> 'erreur', 300) where id = any (v_ids) and etat = 'en_cours';
      delete from abonnements_push where id in (select abonnement_id from notifications_envois where id = any (v_ids));
      n_retires := n_retires + 1;
    else
      -- R382-18 : la relance respecte les heures de silence (celles de l'éditeur pour ses alertes).
      update notifications_envois e
      set etat = case when e.tentatives >= 3 then 'echec' else 'a_envoyer' end,
          prevu_le = notification_fin_silence(e.user_id, case when n.raison = 'plateforme' then pr.organisation_id else n.organisation_id end,
                                              now() + make_interval(mins => e.tentatives), n.urgence),
          erreur = left(r ->> 'erreur', 300)
      from notifications n, profils pr
      where n.id = e.notification_id and pr.user_id = e.user_id and e.id = any (v_ids) and e.etat = 'en_cours';
      n_echecs := n_echecs + 1;
    end if;
  end loop;
  return jsonb_build_object('envoyes', n_envoyes, 'echecs', n_echecs, 'retires', n_retires);
end
$$;

-- 9. Purge : les notifications de plus de 90 jours, et leurs envois avec elles (cron quotidien, cron-notifications.sql).
create or replace function purger_notifications() returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  delete from notifications where cree_le < now() - interval '90 days';
  get diagnostics n = row_count;
  return n;
end
$$;

-- 10. Droits : notifier() et le distributeur restent à la clé de service (fonctions et déclencheurs) ; la personne n'a que le marquage lu.
revoke all on function notification_permet(uuid, uuid, text) from public, anon, authenticated;
revoke all on function notification_toujours_due(uuid, uuid, uuid, uuid[], text) from public, anon, authenticated;
revoke all on function notifications_reveiller() from public, anon, authenticated;
revoke all on function notifier_sans_echec(uuid, text, jsonb, jsonb, text, text) from public, anon, authenticated;
-- Ouverte aux connectés pour la politique de lecture : elle ne répond que pour la personne connectée.
revoke all on function notification_encore_due(uuid, uuid, uuid[], text) from public, anon;
grant execute on function notification_encore_due(uuid, uuid, uuid[], text) to authenticated;
revoke all on function notification_canal_actif(uuid, uuid, uuid, text, text) from public, anon, authenticated;
revoke all on function notification_fin_silence(uuid, uuid, timestamptz, text) from public, anon, authenticated;
revoke all on function notifier(uuid, text, jsonb, jsonb, text, text) from public, anon, authenticated;
revoke all on function notifications_a_distribuer(integer) from public, anon, authenticated;
revoke all on function notifications_distribuees(jsonb) from public, anon, authenticated;
revoke all on function purger_notifications() from public, anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function notifier(uuid, text, jsonb, jsonb, text, text), notifier_sans_echec(uuid, text, jsonb, jsonb, text, text), notifications_a_distribuer(integer), notifications_distribuees(jsonb), purger_notifications() to service_role';
  end if;
end $$;
revoke all on function marquer_notifications_lues(uuid[]) from public, anon;
grant execute on function marquer_notifications_lues(uuid[]) to authenticated;
revoke all on function archiver_notifications(uuid[]) from public, anon;
grant execute on function archiver_notifications(uuid[]) to authenticated;
revoke all on function marquer_notifications_lues_groupe(text) from public, anon;
grant execute on function marquer_notifications_lues_groupe(text) to authenticated;
revoke all on function signaler_presence() from public, anon;
grant execute on function signaler_presence() to authenticated;

-- 11. Temps réel : le lu marqué sur un appareil se voit sur les autres (L20). RLS s'applique aux abonnés : chacun ne reçoit que les siennes.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'notifications') then
    alter publication supabase_realtime add table public.notifications;
  end if;
end $$;

commit;
