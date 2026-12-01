-- Gestion : migration 201 (01.12.2026), module Banque, 2 sur 7 : les comptes bancaires de l'entreprise, structurés.
-- Jusqu'ici les comptes n'étaient que du texte libre (reglages.valeur.paiement, imprimé sur les factures) : il reste tel quel. Cette table
-- porte les comptes dont on importe les relevés : un compte appartient à une entreprise, plusieurs comptes et plusieurs banques possibles.
--   * banque_comptes : banque (format de l'export : 'krungthai' aujourd'hui), libellé, numéro, devise, titulaire, actif ;
--   * banque_comptes_secrets : le mot de passe des fichiers exportés (Krungthai chiffre son Excel avec un mot de passe fixe par compte).
--     Il est chiffré par la fonction « banque » avec une clé gardée dans ses secrets (BANQUE_CLE_SECRETS) avant d'arriver ici : la base ne
--     le voit jamais en clair. Aucun compte connecté ne lit ni n'écrit cette table (aucun droit accordé) ; seule la fonction, avec la clé
--     de service, l'écrit et la lit. L'écran ne sait que « posé le … » (banque_comptes.mot_de_passe_pose_le).
-- Écriture des comptes : banque_compte_enregistrer(), droit « banque.regler ». Lecture : « banque.voir ».
-- Rejouable. Retour : retour-201-banque-comptes.sql.
begin;

create table if not exists banque_comptes (
  id uuid primary key default gen_random_uuid(),
  cree_le timestamptz not null default now(),
  cree_par uuid default auth.uid(),
  maj_le timestamptz not null default now(),
  organisation_id uuid not null references organisations (id) on delete cascade,
  entite_id uuid not null references entites (id) on delete cascade,
  format text not null default 'krungthai' check (format in ('krungthai')),
  banque text not null default '' check (length(banque) <= 80),
  libelle text not null default '' check (length(libelle) <= 80),
  numero text not null check (length(numero) between 4 and 40 and numero ~ '^[0-9 -]+$'),
  devise text not null check (devise ~ '^[A-Z]{3}$'),
  titulaire text not null default '' check (length(titulaire) <= 120),
  actif boolean not null default true,
  mot_de_passe_pose_le timestamptz
);
create unique index if not exists banque_comptes_numero on banque_comptes (organisation_id, regexp_replace(numero, '[^0-9]', '', 'g'));
create index if not exists banque_comptes_entite on banque_comptes (entite_id);

create table if not exists banque_comptes_secrets (
  compte_id uuid primary key references banque_comptes (id) on delete cascade,
  organisation_id uuid not null references organisations (id) on delete cascade,
  chiffre text not null check (length(chiffre) between 24 and 2000),
  pose_le timestamptz not null default now(),
  pose_par uuid
);

alter table banque_comptes enable row level security;
alter table banque_comptes_secrets enable row level security;
revoke all on banque_comptes, banque_comptes_secrets from anon, authenticated;
grant select on banque_comptes to authenticated;
-- Aucune politique sur banque_comptes_secrets : même un « grant » ajouté par erreur ne rendrait aucune ligne.

drop policy if exists "banque : lire les comptes" on banque_comptes;
create policy "banque : lire les comptes" on banque_comptes for select to authenticated using (banque_peut(entite_id, 'banque.voir'));

-- Créer ou modifier un compte. p : { id?, entite_id, format, banque, libelle, numero, devise, titulaire, actif }.
create or replace function banque_compte_enregistrer(p jsonb) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_entite uuid := nullif(p ->> 'entite_id', '')::uuid;
  v_ancien banque_comptes;
begin
  if v_id is not null then
    select * into v_ancien from banque_comptes where id = v_id for update;
    if not found then raise exception 'Compte introuvable' using errcode = 'P0002'; end if;
    v_entite := v_ancien.entite_id;
  end if;
  if not coalesce(banque_peut(v_entite, 'banque.regler'), false) then raise exception 'Droit « banque.regler » manquant' using errcode = '42501'; end if;
  if v_id is null then
    insert into banque_comptes (organisation_id, entite_id, format, banque, libelle, numero, devise, titulaire, actif)
    values (organisation_de(v_entite), v_entite, coalesce(nullif(p ->> 'format', ''), 'krungthai'), btrim(coalesce(p ->> 'banque', '')),
            btrim(coalesce(p ->> 'libelle', '')), btrim(p ->> 'numero'), upper(btrim(p ->> 'devise')), btrim(coalesce(p ->> 'titulaire', '')),
            coalesce((p ->> 'actif')::boolean, true))
    returning id into v_id;
    -- Premier compte de l'organisation : la liste de départ des catégories de dépenses (migration 204).
    perform banque_categories_depart(organisation_de(v_entite));
  else
    update banque_comptes set
      format = coalesce(nullif(p ->> 'format', ''), format),
      banque = coalesce(btrim(p ->> 'banque'), banque),
      libelle = coalesce(btrim(p ->> 'libelle'), libelle),
      -- Le numéro ne change plus une fois des relevés importés : un autre numéro, c'est un autre compte.
      numero = case when exists (select 1 from banque_imports i where i.compte_id = v_id) then numero else coalesce(btrim(p ->> 'numero'), numero) end,
      devise = case when exists (select 1 from banque_imports i where i.compte_id = v_id) then devise else coalesce(upper(btrim(p ->> 'devise')), devise) end,
      titulaire = coalesce(btrim(p ->> 'titulaire'), titulaire),
      actif = coalesce((p ->> 'actif')::boolean, actif),
      maj_le = now()
    where id = v_id;
  end if;
  return v_id;
end
$$;
-- banque_imports vient de la migration 202 : plpgsql ne résout la table qu'à l'appel, et les deux migrations passent ensemble.
revoke all on function banque_compte_enregistrer(jsonb) from public, anon;
grant execute on function banque_compte_enregistrer(jsonb) to authenticated;

commit;
