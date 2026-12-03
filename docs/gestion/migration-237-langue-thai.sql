-- Gestion : migration 237 (02.12.2026, lot L16), le thaï devient une langue de personne (profils.langue = 'th').
-- Avant elle, le thaï s'affichait selon un DROIT : l'écran « voucher seul » pour un rôle qui a « vouchers.seul » dans une entreprise en mode
-- taxi, les factures pour la fiduciaire en écran simple pour qui les ouvre sans « fiduciaire.gerer », l'écran et les notifications du
-- partenaire chauffeur pour un compte de partenaires_acces. L'outil publié avec cette migration lit la langue du compte et plus le droit.
--
-- À exécuter une seule fois, AVANT de publier la fonction « rappels » et l'écran de cette version (ordre : migration, rappels, écran).
-- Rejouable : la reprise ne se fait qu'au premier passage (la contrainte n'acceptait pas encore 'th'). Retour : retour-237-langue-thai.sql.
--
-- 1. La contrainte de profils.langue accepte 'th' ; organisations.langue reste 'fr' ou 'en'. La personne choisit sa langue, thaï compris, par
--    choisir_ma_langue (nouvelle, appelée par l'écran de cette version). definir_ma_langue, appelée par l'écran d'avant (y compris une
--    version gardée en cache sur un téléphone), garde 'fr' et 'en' et ne remplace plus jamais 'th' : l'écran d'avant, qui ne connaît pas
--    le thaï, réécrivait la langue du compte avec celle du navigateur (adopterLangue) et aurait défait la reprise.
--    En contrepartie, une personne en 'th' ne change de langue que depuis la version de cette PR : l'écran d'avant garde le thaï en base
--    (son choix ne vaut que sur ce téléphone, jusqu'à la nouvelle version).
-- 2. Reprise : passent en 'th' les comptes qui voient du thaï aujourd'hui, repérés par les règles de l'outil :
--    a. compte partenaire chauffeur (une ligne dans partenaires_acces) ;
--    b. compte (actif ou non : réactivé, il retrouve son écran en thaï), pas administrateur général, dont le rôle (sans « tous droits ») a « vouchers.seul » dans une entreprise active en mode taxi ;
--    c. compte (actif ou non), pas administrateur général, dont le rôle a « fiduciaire.preparer » sans « fiduciaire.gerer » dans une entreprise active
--       où la fiduciaire est disponible et allumée (fiduciaire_concernee et fiduciaire_reglages, la règle du menu et de l'écran).
--    Tous les autres gardent leur langue. La langue d'avant de chaque compte repris est gardée dans langues_avant_237 pour le retour.
-- Aucun nom de personne ni d'organisation dans ce fichier : la reprise vaut pour toute organisation, avec les mêmes règles.
--
-- Lecture de contrôle, avant et après (production) :
--   select coalesce(langue, '(vide)') as langue, count(*) from profils group by 1 order by 1;
--   select count(*) from langues_avant_237;   -- après seulement : le nombre de comptes repris

begin;

-- Garde : les objets lus par la reprise existent (migrations 13, 36, 38, 115). Sinon rien n'est fait.
do $$
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'profils' and column_name = 'langue') then
    raise exception 'migration 237 : profils.langue absente (migration 13)';
  end if;
  if to_regclass('public.partenaires_acces') is null then
    raise exception 'migration 237 : partenaires_acces absente (migration 115)';
  end if;
  if to_regprocedure('public.fiduciaire_reglages(uuid)') is null or to_regprocedure('public.fiduciaire_concernee(uuid)') is null then
    raise exception 'migration 237 : fiduciaire_reglages absente (migration 36)';
  end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'roles' and column_name = 'tous_droits') then
    raise exception 'migration 237 : roles.tous_droits absente (migration 38)';
  end if;
end $$;

-- La langue d'avant des comptes repris : lue par le retour seulement. Ni l'API ni une session connectée ne la lisent.
create table if not exists langues_avant_237 (
  user_id uuid primary key references profils (user_id) on delete cascade,
  langue text,
  regle text not null check (regle in ('partenaire', 'voucher_seul', 'fiduciaire_simple')),
  repris_le timestamptz not null default now()
);
alter table langues_avant_237 enable row level security;
revoke all on langues_avant_237 from public, anon, authenticated;

do $$
declare
  premiere boolean := not exists (
    select 1 from pg_constraint c
    where c.conrelid = 'public.profils'::regclass and c.contype = 'c' and pg_get_constraintdef(c.oid) like '%''th''%'
  );
  contrainte record;
begin
  -- La contrainte de la migration 13 (nom donné par Postgres) et toute autre contrainte sur la seule colonne langue.
  for contrainte in
    select c.conname from pg_constraint c
    where c.conrelid = 'public.profils'::regclass and c.contype = 'c'
      and c.conkey = array[(select attnum from pg_attribute where attrelid = 'public.profils'::regclass and attname = 'langue')]::smallint[]
  loop
    execute format('alter table profils drop constraint %I', contrainte.conname);
  end loop;
  alter table profils add constraint profils_langue_check check (langue in ('fr', 'en', 'th'));

  if not premiere then
    raise notice 'migration 237 : déjà appliquée, reprise non rejouée';
    return;
  end if;

  -- a. Partenaire chauffeur.
  insert into langues_avant_237 (user_id, langue, regle)
  select p.user_id, p.langue, 'partenaire'
  from profils p
  where exists (select 1 from partenaires_acces a where a.user_id = p.user_id)
    and p.langue is distinct from 'th'
  on conflict (user_id) do nothing;

  -- b. Écran « voucher seul » : la règle d'ecranVoucherSeul (etat.mjs) et de droitsDuRole (droits.mjs).
  insert into langues_avant_237 (user_id, langue, regle)
  select p.user_id, p.langue, 'voucher_seul'
  from profils p
  where not coalesce(p.super_admin, false) and p.langue is distinct from 'th'
    and exists (
      select 1 from membres m
      join roles r on r.id = m.role_id
      join entites e on e.id = m.entite_id
      join reglages g on g.entite_id = m.entite_id
      where m.user_id = p.user_id and e.actif and not coalesce(r.tous_droits, false)
        and 'vouchers.seul' = any (r.permissions) and g.valeur->>'fonctionnement' = 'taxi' -- code-en-dur[slug écrit]: mode de fonctionnement (estTaxi), pas un slug d'entreprise
    )
  on conflict (user_id) do nothing;

  -- c. Factures pour la fiduciaire en écran simple (views/fiduciaire.mjs : sans « fiduciaire.gerer »), fiduciaire allumée.
  insert into langues_avant_237 (user_id, langue, regle)
  select p.user_id, p.langue, 'fiduciaire_simple'
  from profils p
  where not coalesce(p.super_admin, false) and p.langue is distinct from 'th'
    and exists (
      select 1 from membres m
      join roles r on r.id = m.role_id
      join entites e on e.id = m.entite_id
      where m.user_id = p.user_id and e.actif and not coalesce(r.tous_droits, false)
        and 'fiduciaire.preparer' = any (r.permissions) and not ('fiduciaire.gerer' = any (r.permissions))
        and fiduciaire_concernee(m.entite_id) and coalesce((fiduciaire_reglages(m.entite_id)->>'actif')::boolean, false)
    )
  on conflict (user_id) do nothing;

  update profils p set langue = 'th' from langues_avant_237 l where l.user_id = p.user_id and p.langue is distinct from 'th';
end $$;

-- Chacun change sa propre langue, thaï compris (la table reste réservée à l'administration). Écran de cette version.
-- Une valeur hors liste est refusée par une erreur (R421-07), jamais ignorée en silence.
create or replace function choisir_ma_langue(l text) returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if l is null or l not in ('fr', 'en', 'th') then raise exception 'langue_invalide' using errcode = '22023'; end if;
  update profils set langue = l where user_id = auth.uid();
end
$$;
revoke all on function choisir_ma_langue(text) from public, anon;
grant execute on function choisir_ma_langue(text) to authenticated;

-- Écran d'avant : 'fr' ou 'en' comme avant, sauf sur un compte en 'th' (jamais défait par un écran qui ne connaît pas le thaï).
create or replace function definir_ma_langue(l text) returns void language sql security definer set search_path = public, pg_temp as $$
  update profils set langue = l where user_id = auth.uid() and l in ('fr', 'en') and langue is distinct from 'th'
$$;
revoke all on function definir_ma_langue(text) from public, anon;
grant execute on function definir_ma_langue(text) to authenticated;

commit;
