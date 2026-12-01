-- Gestion : migration 202 (01.12.2026), module Banque, 3 sur 7 : imports de relevés et mouvements.
--   * banque_imports : un relevé importé (compte, mois, source xls ou pdf, empreinte du fichier, soldes, totaux, résultat des contrôles faits
--     par le code de la fonction « banque » : supabase/functions/banque/releve.js). Statut : 'garde' (le relevé du mois), 'remplace'
--     (un relevé plus récent du même mois l'a remplacé), 'annule'. Un seul relevé gardé par compte et par mois ;
--   * banque_mouvements : une ligne du relevé (date, heure, code, description, montant signé, solde après), la contrepartie lue dans la
--     description (banque, compte, nom, référence), la ligne de virement à laquelle des frais se rattachent, et un statut de rapprochement :
--     'a_expliquer', 'propose' (une proposition attend une validation), 'rapproche' (tout le montant est expliqué), 'ignore'.
-- Écriture : la fonction « banque » seule (clé de service), après avoir vérifié banque_peut(…, 'banque.rapprocher') avec la session de la
-- personne. Le navigateur n'envoie jamais de montant : il envoie le fichier, la fonction le lit et le contrôle. Annulation d'un import :
-- banque_import_annuler() (droit « banque.rapprocher »), qui retire aussi ses rapprochements (migration 205).
-- Rejouable. Retour : retour-202-banque-imports.sql.
begin;

create table if not exists banque_imports (
  id uuid primary key default gen_random_uuid(),
  importe_le timestamptz not null default now(),
  importe_par uuid,
  organisation_id uuid not null references organisations (id) on delete cascade,
  entite_id uuid not null references entites (id) on delete cascade,
  compte_id uuid not null references banque_comptes (id) on delete cascade,
  periode text not null check (periode ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  source text not null check (source in ('xls', 'pdf')),
  fichier text not null default '' check (length(fichier) <= 200),
  empreinte text not null check (empreinte ~ '^[0-9a-f]{64}$'),
  demande_le date,
  solde_debut numeric(14, 2) not null,
  solde_fin numeric(14, 2) not null,
  entrees integer not null default 0,
  montant_entrees numeric(14, 2) not null default 0,
  sorties integer not null default 0,
  montant_sorties numeric(14, 2) not null default 0,
  controles jsonb not null default '[]' check (jsonb_typeof(controles) = 'array' and pg_column_size(controles) <= 65536),
  alertes_confirmees boolean not null default false,
  statut text not null default 'garde' check (statut in ('garde', 'remplace', 'annule')),
  remplace_par uuid references banque_imports (id) on delete set null,
  annule_le timestamptz,
  annule_par uuid,
  rapproche_le timestamptz
);
create unique index if not exists banque_imports_mois on banque_imports (compte_id, periode) where statut = 'garde';
create index if not exists banque_imports_compte on banque_imports (compte_id, periode desc);

create table if not exists banque_mouvements (
  id uuid primary key default gen_random_uuid(),
  import_id uuid not null references banque_imports (id) on delete cascade,
  compte_id uuid not null references banque_comptes (id) on delete cascade,
  organisation_id uuid not null references organisations (id) on delete cascade,
  entite_id uuid not null references entites (id) on delete cascade,
  rang integer not null check (rang between 1 and 5000),
  date date not null,
  heure text not null default '' check (heure ~ '^(\d{2}:\d{2})?$'),
  code text not null default '' check (length(code) <= 20),
  description text not null default '' check (length(description) <= 300),
  cheque text not null default '' check (length(cheque) <= 40),
  montant numeric(14, 2) not null check (montant <> 0),
  taxe numeric(14, 2) not null default 0,
  solde numeric(14, 2) not null,
  canal text not null default '' check (length(canal) <= 60),
  contrepartie jsonb not null default '{}' check (jsonb_typeof(contrepartie) = 'object' and pg_column_size(contrepartie) <= 2048),
  empreinte text not null check (length(empreinte) <= 600),
  frais_de uuid references banque_mouvements (id) on delete set null,
  statut text not null default 'a_expliquer' check (statut in ('a_expliquer', 'propose', 'rapproche', 'ignore')),
  note text not null default '' check (length(note) <= 500),
  unique (import_id, rang)
);
create index if not exists banque_mouvements_compte on banque_mouvements (compte_id, date);
create index if not exists banque_mouvements_statut on banque_mouvements (import_id, statut);

alter table banque_imports enable row level security;
alter table banque_mouvements enable row level security;
revoke all on banque_imports, banque_mouvements from anon, authenticated;
grant select on banque_imports, banque_mouvements to authenticated;

drop policy if exists "banque : lire les imports" on banque_imports;
create policy "banque : lire les imports" on banque_imports for select to authenticated using (banque_peut(entite_id, 'banque.voir'));
drop policy if exists "banque : lire les mouvements" on banque_mouvements;
create policy "banque : lire les mouvements" on banque_mouvements for select to authenticated using (banque_peut(entite_id, 'banque.voir'));

commit;
