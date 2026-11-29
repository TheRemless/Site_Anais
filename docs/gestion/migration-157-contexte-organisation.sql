-- Migration 157 (lot L4, 29.11.2026) : contexte de l'organisation. Pays, indicatif téléphonique, locale des formats et devise par défaut,
-- à côté du fuseau et de la langue (migration 42). L'écran les lit par js/contexte-org.mjs, les fonctions par functions/_socle/contexte.js ;
-- une colonne vide prend le défaut neutre du code (pas d'indicatif, locale en-GB).
-- Reprise : l'organisation Zwald reçoit pays TH, indicatif +66 et la locale fr-CH (montants à l'apostrophe, comme ses documents actuels).
-- Seulement si ses valeurs sont encore vides : rejouer la migration ne défait pas un réglage fait depuis.
-- jour_organisation(p_org) donne la date du jour dans le fuseau de l'organisation. Elle ne remplace encore aucun current_date (lot L13,
-- qui attend le oui de Jérémy) : elle est interne, appelée par les fonctions de la base, pas par l'API.
-- Rejouable sans effet. Retour : retour-157-contexte-organisation.sql. Contrôle : verif-contexte-organisation.mjs (PGlite).
begin;

-- 1. Colonnes. Formats contrôlés par la base : pays ISO à deux lettres, indicatif « +XX », locale « fr-CH », devise ISO à trois lettres.
alter table organisations add column if not exists pays text;
alter table organisations add column if not exists indicatif text;
alter table organisations add column if not exists locale text;
alter table organisations add column if not exists devise text;
alter table organisations drop constraint if exists organisations_pays_format;
alter table organisations add constraint organisations_pays_format check (pays is null or pays ~ '^[A-Z]{2}$');
alter table organisations drop constraint if exists organisations_indicatif_format;
alter table organisations add constraint organisations_indicatif_format check (indicatif is null or indicatif ~ '^\+[1-9][0-9]{0,3}$');
alter table organisations drop constraint if exists organisations_locale_format;
alter table organisations add constraint organisations_locale_format check (locale is null or locale ~ '^[a-z]{2,3}(-[A-Z]{2})?$');
alter table organisations drop constraint if exists organisations_devise_format;
alter table organisations add constraint organisations_devise_format check (devise is null or devise ~ '^[A-Z]{3}$');

-- 2. L'administrateur de l'organisation les règle, comme le nom, le fuseau et la langue (politique « régler son organisation »,
-- migration 42). Le statut et les options restent à l'éditeur.
grant update (pays, indicatif, locale, devise) on organisations to authenticated;

-- 3. Reprise Zwald.
update organisations set pays = 'TH', indicatif = '+66', locale = 'fr-CH' -- code-en-dur: reprise Zwald
where id = '00000000-0000-0000-0000-00000000a000' and pays is null and indicatif is null and locale is null; -- code-en-dur: reprise Zwald

-- 4. Le jour de l'organisation. Fuseau absent ou organisation inconnue : UTC, le défaut neutre du code.
create or replace function jour_organisation(p_org uuid) returns date
language sql stable security definer set search_path = public as $$
  select (now() at time zone coalesce((select nullif(o.fuseau, '') from organisations o where o.id = p_org), 'UTC'))::date
$$;
revoke all on function jour_organisation(uuid) from public, anon, authenticated;

commit;
