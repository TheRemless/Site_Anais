-- Gestion : migration 204 (01.12.2026), module Banque, 5 sur 7 : registre de dépenses et catégories.
-- Demande de Jérémy (01.12.2026) : tout ce qui sort et n'est lié à aucun dossier se range dans un registre, par catégorie, avec sa pièce.
--   * banque_categories : catégories par organisation (clé stable, libellé français et anglais, ordre, active). Liste de départ décidée le
--     01.12.2026 : frais bancaires, honoraires fiduciaire, salaires, loyer, carburant et transport, téléphone et internet, publicité,
--     fournitures, impôts et taxes, divers. Elle est posée par banque_categories_depart() à la première ouverture du module dans
--     l'organisation, et pour l'organisation éditrice ici. Une catégorie « systeme » (frais_bancaires, salaires) ne se supprime pas :
--     le rapprochement automatique s'en sert ;
--   * banque_depenses : une dépense (entreprise, date, montant, devise, catégorie, libellé, fournisseur, note, pièce jointe). Une dépense
--     payée par le compte se rapproche de son mouvement (migration 205) ; une dépense payée en espèces existe sans mouvement ;
--   * pièces : bucket privé « banque-pieces », chemin « <entite_id>/<depense_id>/<nom> », PDF ou image, 10 Mo au plus. Lecture
--     « banque.voir », écriture « banque.rapprocher », dans l'entreprise du premier dossier du chemin.
-- Écriture des dépenses et des catégories : fonctions de la migration 206.
-- Rejouable. Retour : retour-204-banque-depenses.sql.
begin;

create table if not exists banque_categories (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references organisations (id) on delete cascade,
  cle text not null check (cle ~ '^[a-z0-9_]{2,40}$'),
  libelle text not null check (length(libelle) between 1 and 80),
  libelle_en text not null default '' check (length(libelle_en) <= 80),
  ordre integer not null default 0,
  actif boolean not null default true,
  systeme boolean not null default false,
  unique (organisation_id, cle)
);

create table if not exists banque_depenses (
  id uuid primary key default gen_random_uuid(),
  cree_le timestamptz not null default now(),
  cree_par uuid default auth.uid(),
  maj_le timestamptz not null default now(),
  organisation_id uuid not null references organisations (id) on delete cascade,
  entite_id uuid not null references entites (id) on delete cascade,
  date date not null,
  montant numeric(14, 2) not null check (montant > 0),
  devise text not null check (devise ~ '^[A-Z]{3}$'),
  categorie text not null check (length(categorie) between 2 and 40),
  libelle text not null default '' check (length(libelle) <= 200),
  fournisseur text not null default '' check (length(fournisseur) <= 120),
  note text not null default '' check (length(note) <= 1000),
  moyen text not null default 'banque' check (moyen in ('banque', 'especes', 'carte', 'autre')),
  piece jsonb check (piece is null or (jsonb_typeof(piece) = 'object' and pg_column_size(piece) <= 1024)),
  annule_le timestamptz
);
-- Le rapprochement qui a créé la dépense à sa validation (migration 206) : annuler ou remplacer le relevé annule aussi la dépense, sans
-- quoi revalider le nouveau relevé la créerait une seconde fois. Vide pour une dépense saisie à la main.
alter table banque_depenses add column if not exists rapprochement_id uuid;
create index if not exists banque_depenses_entite on banque_depenses (entite_id, date desc);
create index if not exists banque_depenses_rapprochement on banque_depenses (rapprochement_id) where rapprochement_id is not null;

alter table banque_categories enable row level security;
alter table banque_depenses enable row level security;
revoke all on banque_categories, banque_depenses from anon, authenticated;
grant select on banque_categories, banque_depenses to authenticated;

drop policy if exists "banque : lire les catégories" on banque_categories;
create policy "banque : lire les catégories" on banque_categories for select to authenticated using (
  organisation_id = mon_organisation()
  and exists (select 1 from entites e where e.organisation_id = banque_categories.organisation_id and banque_peut(e.id, 'banque.voir'))
);
drop policy if exists "banque : lire les dépenses" on banque_depenses;
create policy "banque : lire les dépenses" on banque_depenses for select to authenticated using (banque_peut(entite_id, 'banque.voir'));

-- Liste de départ, posée une fois par organisation (rien n'est écrasé : une catégorie renommée garde son nom).
create or replace function banque_categories_depart(p_org uuid) returns void
language sql security definer set search_path = public, pg_temp as $$
  insert into banque_categories (organisation_id, cle, libelle, libelle_en, ordre, systeme)
  select p_org, v.cle, v.libelle, v.libelle_en, v.ordre, v.systeme
  from (values
    ('frais_bancaires', 'Frais bancaires', 'Bank fees', 10, true),
    ('honoraires_fiduciaire', 'Honoraires fiduciaire', 'Accountant fees', 20, false),
    ('salaires', 'Salaires', 'Salaries', 30, true),
    ('loyer', 'Loyer', 'Rent', 40, false),
    ('carburant_transport', 'Carburant et transport', 'Fuel and transport', 50, false),
    ('telephone_internet', 'Téléphone et internet', 'Phone and internet', 60, false),
    ('publicite', 'Publicité', 'Advertising', 70, false),
    ('fournitures', 'Fournitures', 'Supplies', 80, false),
    ('impots_taxes', 'Impôts et taxes', 'Taxes and duties', 90, false),
    ('divers', 'Divers', 'Other', 100, false)
  ) v(cle, libelle, libelle_en, ordre, systeme)
  where p_org is not null
  on conflict (organisation_id, cle) do nothing
$$;
revoke all on function banque_categories_depart(uuid) from public, anon, authenticated;

do $$
begin
  perform banque_categories_depart(o.id) from organisations o where 'banque' = any (o.options);
end $$;

-- Pièces jointes des dépenses.
insert into storage.buckets (id, name, public) values ('banque-pieces', 'banque-pieces', false) on conflict (id) do nothing;
update storage.buckets set public = false, file_size_limit = 10485760 where id = 'banque-pieces';
do $$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'storage' and table_name = 'buckets' and column_name = 'allowed_mime_types') then
    execute $q$update storage.buckets set allowed_mime_types = array['application/pdf', 'image/png', 'image/jpeg', 'image/webp'] where id = 'banque-pieces'$q$;
  end if;
end $$;

drop policy if exists "banque : lire les pièces" on storage.objects;
drop policy if exists "banque : ajouter une pièce" on storage.objects;
drop policy if exists "banque : supprimer une pièce" on storage.objects;
drop policy if exists "banque : remplacer une pièce" on storage.objects;
create policy "banque : lire les pièces" on storage.objects for select to authenticated
  using (bucket_id = 'banque-pieces' and coalesce(banque_peut((case when split_part(name, '/', 1) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then split_part(name, '/', 1)::uuid end), 'banque.voir'), false));
create policy "banque : ajouter une pièce" on storage.objects for insert to authenticated
  with check (bucket_id = 'banque-pieces' and coalesce(banque_peut((case when split_part(name, '/', 1) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then split_part(name, '/', 1)::uuid end), 'banque.rapprocher'), false));
-- Remplacer (envoi « upsert » d'un fichier de même nom) : même droit que l'ajout, avant et après.
create policy "banque : remplacer une pièce" on storage.objects for update to authenticated
  using (bucket_id = 'banque-pieces' and coalesce(banque_peut((case when split_part(name, '/', 1) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then split_part(name, '/', 1)::uuid end), 'banque.rapprocher'), false))
  with check (bucket_id = 'banque-pieces' and coalesce(banque_peut((case when split_part(name, '/', 1) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then split_part(name, '/', 1)::uuid end), 'banque.rapprocher'), false));
create policy "banque : supprimer une pièce" on storage.objects for delete to authenticated
  using (bucket_id = 'banque-pieces' and coalesce(banque_peut((case when split_part(name, '/', 1) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then split_part(name, '/', 1)::uuid end), 'banque.rapprocher'), false));

commit;
