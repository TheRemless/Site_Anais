-- Gestion : migration 203 (01.12.2026), module Banque, 4 sur 7 : les contreparties connues.
-- La plupart des entrées d'un relevé Krungthai ne portent qu'un numéro de compte, sans nom. Chaque rapprochement validé apprend ici « ce
-- compte (ou ce nom) est tel client, tel partenaire, telle personne » ; le mois suivant, le code propose directement, sans l'IA.
--   * clé : banque (code à trois chiffres, peut être vide) et compte (chiffres seuls), ou, pour une ligne sans compte, le nom en majuscules ;
--   * genre : client, partenaire, associe (compte personnel de l'associée), personne (salarié, autre personne), fournisseur, fiduciaire,
--     interne (un autre compte de l'entreprise), autre ;
--   * lien : client_id ou partenaire_id quand le genre le demande ; categorie (clé de banque_categories) pour un fournisseur ;
--   * vu_fois et dernier_le : combien de validations l'ont confirmée, et la dernière.
-- Une contrepartie vaut pour toute l'organisation (décision de Jérémy du 01.12.2026 : le rapprochement cherche dans toutes ses entreprises).
-- Écriture : banque_valider() (migration 206) à chaque validation, banque_contrepartie_enregistrer() pour corriger à la main.
-- Rejouable. Retour : retour-203-banque-contreparties.sql.
begin;

create table if not exists banque_contreparties (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references organisations (id) on delete cascade,
  banque text not null default '' check (banque ~ '^\d{0,3}$'),
  compte text not null default '' check (compte ~ '^\d{0,20}$'),
  nom_cle text not null default '' check (length(nom_cle) <= 120),
  nom text not null default '' check (length(nom) <= 120),
  genre text not null check (genre in ('client', 'partenaire', 'associe', 'personne', 'fournisseur', 'fiduciaire', 'interne', 'autre')),
  client_id uuid references clients (id) on delete set null,
  partenaire_id uuid references partenaires (id) on delete set null,
  categorie text not null default '' check (length(categorie) <= 40),
  libelle text not null default '' check (length(libelle) <= 120),
  vu_fois integer not null default 1 check (vu_fois >= 0),
  dernier_le timestamptz not null default now(),
  maj_par uuid default auth.uid(),
  check (compte <> '' or nom_cle <> '')
);
create unique index if not exists banque_contreparties_compte on banque_contreparties (organisation_id, banque, compte) where compte <> '';
create unique index if not exists banque_contreparties_nom on banque_contreparties (organisation_id, nom_cle) where compte = '';

alter table banque_contreparties enable row level security;
revoke all on banque_contreparties from anon, authenticated;
grant select on banque_contreparties to authenticated;
-- Lire : « banque.voir » dans au moins une entreprise de l'organisation de la ligne.
drop policy if exists "banque : lire les contreparties" on banque_contreparties;
create policy "banque : lire les contreparties" on banque_contreparties for select to authenticated using (
  organisation_id = mon_organisation()
  and exists (select 1 from entites e where e.organisation_id = banque_contreparties.organisation_id and banque_peut(e.id, 'banque.voir'))
);

commit;
