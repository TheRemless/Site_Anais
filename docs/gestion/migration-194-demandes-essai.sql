-- Gestion : migration 194, demandes d'essai (constat MR-01 de l'audit produit du 29.11.2026, version « vente après un appel »).
--
-- Un prospect remplit « Demander un essai » depuis l'écran de connexion, sans compte. La fonction publique demande-essai (clé de service)
-- vérifie Turnstile, l'origine, la taille et chaque champ, puis dépose la demande par deposer_demande_essai(). L'éditeur (profils.plateforme)
-- est prévenu par notifier() sans donnée personnelle, la lit dans #/demandes-essai, la rappelle, puis crée l'organisation comme avant
-- (écran Clients, « Nouveau client »). Rien ici ne crée d'organisation ni de compte.
--
--   1. demandes_essai : une ligne par demande. Données personnelles d'un prospect : lues, modifiées et effacées par l'éditeur seul
--      (est_plateforme()), jamais par anon ni par un compte d'agence. Aucune colonne organisation_id ni entite_id : la table est à la plateforme
--      et n'entre dans aucun export d'organisation (organisation-lib.mjs, PLATEFORME).
--   2. essai_reglages : une seule ligne. Formulaire ouvert ou fermé, délai de rappel affiché au prospect (jours ouvrés), plafond global par jour,
--      clé publique Turnstile du formulaire et référence de sa clé secrète dans Vault (jamais la clé dans la table).
--   3. deposer_demande_essai() : clé de service seulement. Verrou, puis quotas (empreinte d'IP salée, e-mail, plafond du jour), clé d'envoi
--      (double clic), écriture et purge, en une transaction. Rend un code ; la fonction publique répond la même chose au prospect que l'e-mail
--      soit connu ou non.
--   4. Purge : une demande traitée (essai ouvert, sans suite) part 90 jours après son dernier changement d'état ; toute demande part au plus
--      tard 180 jours après son arrivée. À chaque dépôt, et chaque nuit avec cron-demandes-essai.sql.
--   5. Le type de notification plateforme.essai_demande (catalogue de _socle/notifications-catalogue.js).
--
-- Rejouable sans effet. Retour arrière : retour-194-demandes-essai.sql. Contrôle : verif-demandes-essai.mjs (PGlite).
-- Ordre de mise en ligne : cette migration, puis la fonction demande-essai, puis l'écran (voir la PR).

begin;

-- 1. Les demandes -----------------------------------------------------------------------------------------------------------------------------
create table if not exists demandes_essai (
  id uuid primary key default gen_random_uuid(),
  cree_le timestamptz not null default now(),
  -- Ce que le prospect a saisi, déjà nettoyé par la fonction (caractères de contrôle retirés, longueurs bornées). Rechecké ici.
  nom text not null check (length(btrim(nom)) between 1 and 120 and nom !~ '[[:cntrl:]]'),
  agence text not null check (length(btrim(agence)) between 1 and 120 and agence !~ '[[:cntrl:]]'),
  email text not null check (length(email) between 6 and 254 and email = lower(email) and email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[a-z]{2,}$'),
  -- Format international (E.164). whatsapp : le prospect a dit que ce numéro est sur WhatsApp.
  telephone text not null check (telephone ~ '^\+[1-9][0-9]{6,14}$'),
  whatsapp boolean not null default false,
  pays text not null check (pays ~ '^[A-Z]{2}$'),
  -- Un modèle métier de l'outil (modeles-metier.mjs) ou « autre » ; la liste exacte est contrôlée par la fonction.
  activite text not null check (activite ~ '^[a-z_]{2,40}$'),
  personnes integer not null check (personnes between 1 and 500),
  message text check (message is null or (length(message) between 1 and 600 and message !~ '[\x01-\x09\x0b-\x1f\x7f]')),
  langue text not null check (langue in ('fr', 'en')),
  -- Le prospect a coché « J'accepte d'être recontacté » : la fonction refuse la demande sans cette case.
  consentement_le timestamptz not null,
  -- Suivi par l'éditeur.
  etat text not null default 'nouvelle' check (etat in ('nouvelle', 'rappelee', 'essai_ouvert', 'sans_suite')),
  note text check (note is null or length(note) <= 2000),
  etat_le timestamptz not null default now(),
  traitee_par uuid,
  -- Quotas : empreinte salée de l'IP (jamais l'IP elle-même, sel DEMANDES_SEL de la fonction) et clé d'envoi tirée par le formulaire.
  ip_empreinte text check (ip_empreinte is null or ip_empreinte ~ '^[0-9a-f]{32}$'),
  cle_envoi uuid not null unique
);
create index if not exists demandes_essai_cree on demandes_essai (cree_le desc);
create index if not exists demandes_essai_email on demandes_essai (email, cree_le desc);
create index if not exists demandes_essai_ip on demandes_essai (ip_empreinte, cree_le desc) where ip_empreinte is not null;

alter table demandes_essai enable row level security;
revoke all on demandes_essai from public, anon, authenticated;
-- L'éditeur lit, suit (état, note) et efface. Les autres colonnes ne changent jamais par l'API : elles sont ce que le prospect a envoyé.
grant select, delete on demandes_essai to authenticated;
grant update (etat, note) on demandes_essai to authenticated;
drop policy if exists "demandes d'essai lues par l'editeur" on demandes_essai;
create policy "demandes d'essai lues par l'editeur" on demandes_essai for select to authenticated using ((select est_plateforme()));
drop policy if exists "demandes d'essai suivies par l'editeur" on demandes_essai;
create policy "demandes d'essai suivies par l'editeur" on demandes_essai for update to authenticated using ((select est_plateforme())) with check ((select est_plateforme()));
drop policy if exists "demandes d'essai effacees par l'editeur" on demandes_essai;
create policy "demandes d'essai effacees par l'editeur" on demandes_essai for delete to authenticated using ((select est_plateforme()));

-- Un changement d'état est daté et signé ; la note seule ne change pas la date (elle compte pour la purge).
create or replace function demande_essai_suivre() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.etat is distinct from old.etat then
    new.etat_le := now();
    new.traitee_par := auth.uid();
  end if;
  if new.note is not null then
    new.note := nullif(btrim(new.note), '');
  end if;
  return new;
end
$$;
revoke all on function demande_essai_suivre() from public, anon, authenticated;
drop trigger if exists demande_essai_suivre on demandes_essai;
create trigger demande_essai_suivre before update on demandes_essai for each row execute function demande_essai_suivre();

-- 2. Les réglages de la plateforme --------------------------------------------------------------------------------------------------------------
create table if not exists essai_reglages (
  id boolean primary key default true check (id),
  ouvert boolean not null default true,
  -- Délai de rappel annoncé au prospect, en jours ouvrés. Un réglage, pas une promesse écrite dans le code.
  delai_jours integer not null default 2 check (delai_jours between 1 and 15),
  -- Plafond global de demandes par jour (UTC) : au-delà, le formulaire répond « réessayez demain » à tout le monde.
  plafond_jour integer not null default 30 check (plafond_jour between 1 and 500),
  -- Clé publique (site key) du widget Turnstile du formulaire, et référence de la clé secrète dans Vault (posée par essai_poser_turnstile).
  turnstile_cle_site text check (turnstile_cle_site is null or turnstile_cle_site ~ '^[A-Za-z0-9_-]{10,100}$'),
  turnstile_secret_id uuid,
  modifie_le timestamptz not null default now()
);
insert into essai_reglages (id) values (true) on conflict (id) do nothing;
-- Compteurs des refus silencieux, sur une fenêtre de 24 heures qui commence au premier refus (R393-02, R393-14) : l'éditeur voit ce que le
-- formulaire a refusé sans rien écrire. Remis à zéro au premier refus d'une nouvelle fenêtre.
alter table essai_reglages add column if not exists refus_plafond integer not null default 0 check (refus_plafond >= 0);
alter table essai_reglages add column if not exists leurres integer not null default 0 check (leurres >= 0);
alter table essai_reglages add column if not exists compteurs_depuis timestamptz;
alter table essai_reglages enable row level security;
revoke all on essai_reglages from public, anon, authenticated;
grant select on essai_reglages to authenticated;
grant update (ouvert, delai_jours, plafond_jour) on essai_reglages to authenticated;
drop policy if exists "reglages d'essai lus par l'editeur" on essai_reglages;
create policy "reglages d'essai lus par l'editeur" on essai_reglages for select to authenticated using ((select est_plateforme()));
drop policy if exists "reglages d'essai changes par l'editeur" on essai_reglages;
create policy "reglages d'essai changes par l'editeur" on essai_reglages for update to authenticated using ((select est_plateforme())) with check ((select est_plateforme()));

create or replace function essai_reglages_dater() returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.modifie_le := now();
  return new;
end
$$;
revoke all on function essai_reglages_dater() from public, anon, authenticated;
drop trigger if exists essai_reglages_dater on essai_reglages;
create trigger essai_reglages_dater before update on essai_reglages for each row execute function essai_reglages_dater();

-- Poser ou retirer (clé vide) les deux clés Turnstile du formulaire : l'éditeur seulement. La clé secrète ne repasse jamais par l'écran.
create or replace function essai_poser_turnstile(p_cle_site text, p_cle text) returns boolean language plpgsql volatile security definer set search_path = public as $$
declare
  r essai_reglages;
  site text := nullif(btrim(coalesce(p_cle_site, '')), '');
  cle text := nullif(btrim(coalesce(p_cle, '')), '');
begin
  if not est_plateforme() then
    raise exception 'Réservé à l''éditeur' using errcode = '42501';
  end if;
  if site is not null and site !~ '^[A-Za-z0-9_-]{10,100}$' then
    raise exception 'Clé publique Turnstile mal formée' using errcode = '22023';
  end if;
  if cle is not null and cle !~ '^[A-Za-z0-9_.-]{10,200}$' then
    raise exception 'Clé Turnstile mal formée' using errcode = '22023';
  end if;
  insert into essai_reglages (id) values (true) on conflict (id) do nothing;
  select * into r from essai_reglages where id for update;
  if cle is null or site is null then
    update essai_reglages set turnstile_secret_id = null, turnstile_cle_site = null where id;
    if r.turnstile_secret_id is not null then delete from vault.secrets where id = r.turnstile_secret_id; end if;
    return false;
  end if;
  if r.turnstile_secret_id is not null and exists (select 1 from vault.secrets where id = r.turnstile_secret_id) then
    perform vault.update_secret(r.turnstile_secret_id, cle);
    update essai_reglages set turnstile_cle_site = site where id;
  else
    update essai_reglages set turnstile_cle_site = site,
      turnstile_secret_id = vault.create_secret(cle, 'turnstile-demande-essai', 'Clé Cloudflare Turnstile du formulaire « Demander un essai »') where id;
  end if;
  return true;
end
$$;
revoke all on function essai_poser_turnstile(text, text) from public, anon, authenticated;
grant execute on function essai_poser_turnstile(text, text) to authenticated;

-- Ce que le formulaire public a le droit de savoir (fonction demande-essai, clé de service) : ouvert, délai, clé publique, clé secrète posée.
create or replace function essai_config() returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((select jsonb_build_object('ouvert', r.ouvert, 'delai_jours', r.delai_jours, 'cle_site', r.turnstile_cle_site,
    'turnstile', r.turnstile_secret_id is not null and r.turnstile_cle_site is not null) from essai_reglages r where r.id),
    jsonb_build_object('ouvert', false, 'delai_jours', 2, 'cle_site', null, 'turnstile', false));
$$;

-- La clé secrète Turnstile en clair, pour la fonction demande-essai seulement (clé de service).
create or replace function essai_turnstile() returns text language plpgsql stable security definer set search_path = public as $$
declare
  cle text;
begin
  select d.decrypted_secret into cle from essai_reglages r join vault.decrypted_secrets d on d.id = r.turnstile_secret_id where r.id;
  return cle;
end
$$;

-- Note un refus silencieux (« plafond » ou « leurre ») dans la fenêtre de 24 heures en cours. Rend vrai pour le premier refus « plafond » de
-- la fenêtre : la fonction prévient alors l'éditeur, une fois (R393-02). Clé de service seulement.
create or replace function noter_essai(p_genre text) returns boolean language plpgsql volatile security definer set search_path = public as $$
declare
  r essai_reglages;
begin
  if p_genre is null or p_genre not in ('plafond', 'leurre') then raise exception 'genre de refus inconnu' using errcode = '22023'; end if;
  insert into essai_reglages (id) values (true) on conflict (id) do nothing;
  select * into r from essai_reglages where id for update;
  if r.compteurs_depuis is null or r.compteurs_depuis < now() - interval '24 hours' then
    update essai_reglages set refus_plafond = 0, leurres = 0, compteurs_depuis = now() where id returning * into r;
  end if;
  if p_genre = 'plafond' then
    update essai_reglages set refus_plafond = refus_plafond + 1 where id returning * into r;
    return r.refus_plafond = 1;
  end if;
  update essai_reglages set leurres = leurres + 1 where id;
  return false;
end
$$;

-- 3. La purge ------------------------------------------------------------------------------------------------------------------------------------
create or replace function purger_demandes_essai() returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  delete from demandes_essai
  where (etat in ('essai_ouvert', 'sans_suite') and etat_le < now() - interval '90 days')
     or cree_le < now() - interval '180 days';
  get diagnostics n = row_count;
  return n;
end
$$;

-- 4. Le dépôt ------------------------------------------------------------------------------------------------------------------------------------
-- p_demande : les champs déjà validés par la fonction (nom, agence, email, telephone, whatsapp, pays, activite, personnes, message, langue).
-- p_ip : empreinte salée de l'IP ou null. p_cle : clé d'envoi tirée par le formulaire (un double clic renvoie la même).
-- Rend { resultat } : « ecrite » (avec id), « deja_recue » (même clé d'envoi), « quota_email », « quota_ip », « plafond », « fermee ».
-- La fonction répond au prospect « reçue » pour ecrite, deja_recue et quota_email : la réponse ne dit jamais si une adresse est déjà connue.
create or replace function deposer_demande_essai(p_demande jsonb, p_ip text, p_cle uuid) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare
  r essai_reglages;
  v_email text := lower(btrim(coalesce(p_demande ->> 'email', '')));
  v_id uuid;
begin
  if p_cle is null then raise exception 'clé d''envoi manquante' using errcode = '22023'; end if;
  if p_ip is not null and p_ip !~ '^[0-9a-f]{32}$' then raise exception 'empreinte invalide' using errcode = '22023'; end if;
  -- Un dépôt à la fois : les quotas se comptent sans course entre deux envois simultanés.
  perform pg_advisory_xact_lock(hashtext('deposer_demande_essai'));
  if exists (select 1 from demandes_essai where cle_envoi = p_cle) then
    return jsonb_build_object('resultat', 'deja_recue');
  end if;
  select * into r from essai_reglages where id;
  if r.id is null or not r.ouvert then return jsonb_build_object('resultat', 'fermee'); end if;
  -- Par appareil : 3 en une heure, 5 en 24 heures.
  if p_ip is not null and (
       (select count(*) from demandes_essai where ip_empreinte = p_ip and cree_le > now() - interval '1 hour') >= 3
    or (select count(*) from demandes_essai where ip_empreinte = p_ip and cree_le > now() - interval '24 hours') >= 5) then
    return jsonb_build_object('resultat', 'quota_ip');
  end if;
  -- Par adresse : 2 en 24 heures (une correction après une faute de frappe passe, une rafale non).
  if (select count(*) from demandes_essai where email = v_email and cree_le > now() - interval '24 hours') >= 2 then
    return jsonb_build_object('resultat', 'quota_email');
  end if;
  -- Plafond global sur 24 heures glissantes.
  if (select count(*) from demandes_essai where cree_le > now() - interval '24 hours') >= r.plafond_jour then
    return jsonb_build_object('resultat', 'plafond', 'alerter', noter_essai('plafond'));
  end if;
  insert into demandes_essai (nom, agence, email, telephone, whatsapp, pays, activite, personnes, message, langue, consentement_le, ip_empreinte, cle_envoi)
  values (p_demande ->> 'nom', p_demande ->> 'agence', v_email, p_demande ->> 'telephone', coalesce((p_demande ->> 'whatsapp')::boolean, false),
    p_demande ->> 'pays', p_demande ->> 'activite', (p_demande ->> 'personnes')::integer, nullif(p_demande ->> 'message', ''),
    p_demande ->> 'langue', now(), p_ip, p_cle)
  returning id into v_id;
  perform purger_demandes_essai();
  return jsonb_build_object('resultat', 'ecrite', 'id', v_id);
end
$$;

revoke all on function essai_config() from public, anon, authenticated;
revoke all on function essai_turnstile() from public, anon, authenticated;
revoke all on function purger_demandes_essai() from public, anon, authenticated;
revoke all on function deposer_demande_essai(jsonb, text, uuid) from public, anon, authenticated;
revoke all on function noter_essai(text) from public, anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function essai_config(), essai_turnstile(), purger_demandes_essai(), deposer_demande_essai(jsonb, text, uuid), noter_essai(text) to service_role';
    execute 'grant select, insert, update, delete on demandes_essai, essai_reglages to service_role';
  end if;
end
$$;

-- 5. Le type de notification (copie de _socle/notifications-catalogue.js, comparée par tests/gestion-notifications.test.js) ---------------------
insert into notifications_types (type, categorie, urgence, push, email, fenetre, ttl, absence, groupe_type) values
  ('plateforme.essai_demande', 'plateforme', 'normale', true, false, 60, 86400, 0, false),
  ('plateforme.essai_plafond', 'plateforme', 'urgente', true, false, 0, 86400, 0, false)
on conflict (type) do update set categorie = excluded.categorie, urgence = excluded.urgence, push = excluded.push, email = excluded.email,
  fenetre = excluded.fenetre, ttl = excluded.ttl, absence = excluded.absence, groupe_type = excluded.groupe_type;

commit;
