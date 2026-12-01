-- Gestion : migration 211 (01.12.2026), module « Salaires » : salariés, fiches de salaire, numérotation, droits.
-- À exécuter une seule fois, après la migration 174 (jour_organisation), avant la 212 et avant l'outil du même commit. Idempotente.
-- Ne modifie aucune donnée existante. Retour en arrière : retour-211-salaires.sql (après retour-212-salaires-emettre.sql).
--
-- Données personnelles (adresse, numéro fiscal, numéro de compte, montants) : lues seulement avec « salaires.voir » dans l'entreprise,
-- écrites seulement avec « salaires.gerer ». Aucun autre droit ne les ouvre, aucune table ne part en temps réel ni au journal.
--   * paie_employes : les salariés d'une entreprise. Supprimable tant qu'aucune fiche ne le cite (sinon : décocher « actif »).
--   * paie_fiches : les fiches émises. Aucune écriture directe : paie_emettre() et paie_annuler() (migration 212). Une fiche garde la copie
--     de l'employeur, du salarié et des textes du jour de son émission ; elle ne se modifie pas, elle s'annule et se réémet.
--   * paie_compteurs : numérotation par entreprise et par année. Fermée à tous les comptes.
-- Les deux droits arrivent seuls aux rôles « tous les droits » (Administrateur) ; aucun autre rôle ne les reçoit.
--   * reglages.valeur.salaires (préfixe, employeur, affichage du numéro de compte) ne change qu'avec « salaires.gerer », même pour qui a
--     « reglages.ecrire » : sans le droit, le bloc garde sa valeur en silence (relectures R406-06, R409-02, R409-03). Déclencheur
--     paie_reglages_garder sur reglages, posé ici (reglages vient d'une migration déjà en production, qui ne se modifie pas).
begin;

-- 1. Droits : ajoutés à la liste existante sans la recopier (d'autres migrations y ajoutent les leurs).
do $$
declare
  l text[] := toutes_permissions();
begin
  l := l || array(select x from unnest(array['salaires.voir', 'salaires.gerer']::text[]) as x where not (x = any (l)));
  execute format('create or replace function toutes_permissions() returns text[] language sql immutable as %L', format('select %L::text[]', l));
end $$;

-- 2. Salariés.
create table if not exists paie_employes (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  entite_id uuid not null references entites (id) on delete cascade,
  nom text not null check (length(btrim(nom)) between 1 and 120 and nom !~ '[[:cntrl:]]'),
  adresse text not null default '' check (length(adresse) <= 400),
  numero_fiscal text not null default '' check (length(numero_fiscal) <= 40),
  numero_securite_sociale text not null default '' check (length(numero_securite_sociale) <= 40),
  matricule text not null default '' check (length(matricule) <= 40),
  poste text not null default '' check (length(poste) <= 120),
  date_entree date,
  banque text not null default '' check (length(banque) <= 120),
  compte text not null default '' check (length(compte) <= 60),
  titulaire text not null default '' check (length(titulaire) <= 120),
  actif boolean not null default true
);
create index if not exists paie_employes_entite on paie_employes (entite_id, nom);

alter table paie_employes enable row level security;
revoke all on paie_employes from public, anon, authenticated;
grant select, insert, update, delete on paie_employes to authenticated;
drop policy if exists "lire les salariés" on paie_employes;
create policy "lire les salariés" on paie_employes for select to authenticated using (a_permission(entite_id, 'salaires.voir'));
drop policy if exists "créer un salarié" on paie_employes;
create policy "créer un salarié" on paie_employes for insert to authenticated with check (a_permission(entite_id, 'salaires.voir') and a_permission(entite_id, 'salaires.gerer'));
drop policy if exists "modifier un salarié" on paie_employes;
create policy "modifier un salarié" on paie_employes for update to authenticated
  using (a_permission(entite_id, 'salaires.voir') and a_permission(entite_id, 'salaires.gerer'))
  with check (a_permission(entite_id, 'salaires.voir') and a_permission(entite_id, 'salaires.gerer'));
drop policy if exists "supprimer un salarié" on paie_employes;
create policy "supprimer un salarié" on paie_employes for delete to authenticated using (a_permission(entite_id, 'salaires.voir') and a_permission(entite_id, 'salaires.gerer'));

-- Un salarié ne change pas d'entreprise (ses fiches y resteraient) ; la date de modification est tenue par la base.
create or replace function paie_employe_suivre() returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if tg_op = 'UPDATE' then
    if new.entite_id <> old.entite_id then
      raise exception 'Un salarié ne change pas d''entreprise.' using errcode = '42501';
    end if;
    new.created_at := old.created_at;
  end if;
  new.updated_at := now();
  return new;
end
$$;
drop trigger if exists paie_employe_suivre on paie_employes;
create trigger paie_employe_suivre before insert or update on paie_employes for each row execute function paie_employe_suivre();

-- 3. Fiches de salaire.
create table if not exists paie_fiches (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  entite_id uuid not null references entites (id) on delete cascade,
  organisation_id uuid not null references organisations (id) on delete cascade,
  -- « no action » (vérifié en fin d'ordre) : un salarié qui a une fiche ne se supprime pas ; l'entreprise entière s'efface.
  employe_id uuid not null references paie_employes (id),
  numero text not null check (length(numero) between 1 and 40),
  annee integer not null check (annee between 2000 and 2200),
  seq integer not null check (seq > 0),
  periode date not null check (extract(day from periode) = 1),
  date_paiement date not null,
  net numeric(14, 2) not null check (net > 0),
  devise text not null check (devise ~ '^[A-Z]{3}$'),
  moyen text not null check (moyen in ('virement', 'especes', 'cheque', 'autre')),
  reference text not null default '' check (length(reference) <= 120),
  frais numeric(14, 2) not null default 0 check (frais >= 0),
  note text not null default '' check (length(note) <= 400),
  employeur jsonb not null check (jsonb_typeof(employeur) = 'object'),
  salarie jsonb not null check (jsonb_typeof(salarie) = 'object'),
  modele jsonb not null check (jsonb_typeof(modele) = 'object'),
  -- La ligne du relevé bancaire d'où vient la fiche (module Banque) : sans clé étrangère, ce module peut ne pas exister.
  mouvement_bancaire_id uuid,
  statut text not null default 'emise' check (statut in ('emise', 'annulee')),
  -- Les jours imprimés sont ceux de l'organisation (jour_organisation), pas la date UTC d'un instant.
  emise_le date not null,
  emise_par uuid,
  annulee_le timestamptz,
  annulee_jour date,
  annulee_par uuid,
  motif_annulation text check (motif_annulation is null or length(motif_annulation) between 3 and 300),
  remplace_id uuid references paie_fiches (id),
  unique (entite_id, numero),
  unique (entite_id, annee, seq),
  check ((statut = 'annulee') = (annulee_le is not null and motif_annulation is not null))
);
create index if not exists paie_fiches_entite on paie_fiches (entite_id, periode desc, date_paiement desc);
create index if not exists paie_fiches_employe on paie_fiches (employe_id, periode desc);
-- Une seule fiche active par mouvement bancaire, dans toute l'organisation ; une seule fiche active en remplacement d'une annulée.
create unique index if not exists paie_fiches_mouvement on paie_fiches (organisation_id, mouvement_bancaire_id) where statut = 'emise' and mouvement_bancaire_id is not null;
create unique index if not exists paie_fiches_remplace on paie_fiches (remplace_id) where statut = 'emise' and remplace_id is not null;

alter table paie_fiches enable row level security;
revoke all on paie_fiches from public, anon, authenticated;
grant select on paie_fiches to authenticated;
drop policy if exists "lire les fiches de salaire" on paie_fiches;
create policy "lire les fiches de salaire" on paie_fiches for select to authenticated using (a_permission(entite_id, 'salaires.voir'));

-- 4. Numérotation.
create table if not exists paie_compteurs (
  entite_id uuid not null references entites (id) on delete cascade,
  annee integer not null,
  dernier integer not null default 0,
  primary key (entite_id, annee)
);
alter table paie_compteurs enable row level security;
revoke all on paie_compteurs from public, anon, authenticated;

-- 5. Réglages des salaires : seul « salaires.gerer » change le bloc « salaires » (relectures R406-06, R409-02 et R409-03). Comme
-- reglages_garder_site_url (migration 159), une écriture sans ce droit ne le refuse pas : le bloc reprend sa valeur d'avant en silence
-- (la ligne existante pour un insert, un upsert compris), ou disparaît s'il n'existait pas. Une restauration de sauvegarde ou un retour à
-- une version de l'historique passe donc, sans toucher au bloc. Supprimer la ligne d'une entreprise qui a ce bloc demande le droit. Sans
-- session (clé de service, SQL Editor, migrations), rien n'est vérifié ici.
create or replace function paie_reglages_garder() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  avant jsonb;
begin
  if auth.uid() is null then return coalesce(new, old); end if;
  if tg_op = 'DELETE' then
    if old.valeur ? 'salaires' and coalesce(a_permission(old.entite_id, 'salaires.gerer'), false) is not true then
      raise exception 'paie_refus:droit' using errcode = '42501', hint = 'Les réglages des salaires demandent le droit « salaires.gerer ».';
    end if;
    return old;
  end if;
  if coalesce(a_permission(new.entite_id, 'salaires.gerer'), false) then return new; end if;
  if tg_op = 'UPDATE' then avant := old.valeur; else select r.valeur into avant from reglages r where r.entite_id = new.entite_id; end if;
  if (avant -> 'salaires') is not distinct from (new.valeur -> 'salaires') then return new; end if;
  new.valeur := case when avant ? 'salaires' then coalesce(new.valeur, '{}'::jsonb) || jsonb_build_object('salaires', avant -> 'salaires')
                     else new.valeur - 'salaires' end;
  return new;
end
$$;
revoke all on function paie_reglages_garder() from public, anon, authenticated;
drop trigger if exists paie_reglages_garder on reglages;
create trigger paie_reglages_garder before insert or update or delete on reglages for each row execute function paie_reglages_garder();

commit;
