-- Gestion : migration 355 (14.12.2026), « Mes automatismes » : ce qui a été fait ou écarté ne revient pas, sur tous les appareils.
-- À exécuter une seule fois (ajout seulement, idempotente). L'outil publié avant elle marche sans : il garde alors ces marques sur l'appareil et
-- les remonte ici à la première ouverture. Retour : retour-355-automatismes-faits.sql.
--
-- Les règles elles-mêmes vivent dans les réglages de l'entreprise (reglages.valeur.automatismes) : rien à créer pour elles. Seule la marque « fait »
-- ou « écarté » demande une table : deux appareils qui cochent en même temps ne doivent rien se prendre, une ligne par marque et par entreprise.
-- `cle` : la règle, le dossier ou le service, et la date du service (une date déplacée donne une autre clé, la chose revient). Elle ne contient
-- que des identifiants et une date, jamais un nom ni un texte. La marque disparaît avec son dossier.
--
-- Étanchéité : lire demande « dossiers.lire » et la vue du dossier, écrire « dossiers.ecrire » et la vue du dossier (la portée « mes dossiers »
-- s'applique dans la sous-requête, avec les droits de la personne). Qui et quand sont écrits par la base.
begin;

create table if not exists automatismes_faits (
  id uuid primary key default gen_random_uuid(),
  entite_id uuid not null references entites (id) on delete cascade,
  dossier_id uuid not null,
  cle text not null check (length(cle) between 3 and 200),
  statut text not null check (statut in ('fait', 'ecarte')),
  cree_le timestamptz not null default now(),
  cree_par uuid,
  constraint automatismes_faits_une_fois unique (entite_id, cle),
  foreign key (dossier_id, entite_id) references dossiers (id, entite_id) on delete cascade
);
create index if not exists automatismes_faits_dossier on automatismes_faits (dossier_id);

create or replace function automatismes_faits_signer() returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  new.cree_le := now();
  new.cree_par := auth.uid();
  return new;
end
$$;
revoke all on function automatismes_faits_signer() from public, anon, authenticated;
drop trigger if exists signer on automatismes_faits;
create trigger signer before insert or update on automatismes_faits for each row execute function automatismes_faits_signer();

alter table automatismes_faits enable row level security;
revoke all on automatismes_faits from anon, authenticated;
grant select, insert, update, delete on automatismes_faits to authenticated;

drop policy if exists "lire les automatismes faits" on automatismes_faits;
create policy "lire les automatismes faits" on automatismes_faits for select to authenticated
  using (a_permission(entite_id, 'dossiers.lire') and exists (select 1 from dossiers d where d.id = automatismes_faits.dossier_id));
drop policy if exists "noter les automatismes faits" on automatismes_faits;
create policy "noter les automatismes faits" on automatismes_faits for all to authenticated
  using (a_permission(entite_id, 'dossiers.ecrire') and exists (select 1 from dossiers d where d.id = automatismes_faits.dossier_id))
  with check (a_permission(entite_id, 'dossiers.ecrire') and exists (select 1 from dossiers d where d.id = automatismes_faits.dossier_id));

commit;
