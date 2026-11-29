-- Migration 157 (lot L4, 29.11.2026) : contexte de l'organisation. Pays, indicatif téléphonique, locale des formats et devise par défaut,
-- à côté du fuseau et de la langue (migration 42). L'écran les lit par js/contexte-org.mjs, les fonctions par functions/_socle/contexte.js ;
-- une colonne vide prend le défaut neutre du code (pas d'indicatif, locale en-GB).
-- Reprise : l'organisation Zwald reçoit pays TH, indicatif +66 et la locale fr-CH (montants à l'apostrophe, comme ses documents actuels).
-- Seulement si ses valeurs sont encore vides : rejouer la migration ne défait pas un réglage fait depuis.
-- jour_organisation(p_org) donne la date du jour dans le fuseau de l'organisation. Elle ne remplace encore aucun current_date (lot L13).
-- Elle est ouverte aux comptes connectés et à la clé de service : une politique RLS, une valeur par défaut ou un déclencheur l'appellent avec
-- le rôle de la personne (relecture R375-01). Elle ne rend qu'une date, et seulement pour l'organisation de l'appelant (fuite relevée par le garde-fou G3 de la PR 379,
-- organisation_visible) : pour une autre organisation, la même réponse que pour un identifiant inconnu, le jour UTC.
-- Le fuseau d'une organisation doit être un nom que la base connaît (pg_timezone_names) : « Asia/Bali » ou « Bangkok » faisaient échouer
-- `at time zone` à l'exécution, et « +07 » se lisait UTC−7 (notation POSIX) quand l'écran lisait UTC+7 (relecture R375-02).
-- Rejouable sans effet. Retour : retour-157-contexte-organisation.sql. Contrôle : verif-contexte-organisation.mjs (PGlite).
begin;

-- 1. Colonnes. Valeurs contrôlées par la base (R375-09) : pays dans la liste fermée ISO 3166-1 alpha-2 (249 codes), devise dans la liste
-- ISO 4217 en cours (162 codes), indicatif « +XX », locale BCP 47 langue, écriture et région (« fr-CH », « zh-Hant-TW », « es-419 »).
-- Les deux listes viennent des données CLDR d'Intl (Node 26), sans les anciens codes ni les régions qui ne sont pas des pays.
alter table organisations add column if not exists pays text;
alter table organisations add column if not exists indicatif text;
alter table organisations add column if not exists locale text;
alter table organisations add column if not exists devise text;
alter table organisations drop constraint if exists organisations_pays_format;
alter table organisations add constraint organisations_pays_format check (pays is null or pays = any (array[
    'AD', 'AE', 'AF', 'AG', 'AI', 'AL', 'AM', 'AO', 'AQ', 'AR', 'AS', 'AT', 'AU', 'AW', 'AX', 'AZ', 'BA', 'BB', 'BD', 'BE', 'BF', 'BG', 'BH', 'BI', 'BJ',
    'BL', 'BM', 'BN', 'BO', 'BQ', 'BR', 'BS', 'BT', 'BV', 'BW', 'BY', 'BZ', 'CA', 'CC', 'CD', 'CF', 'CG', 'CH', 'CI', 'CK', 'CL', 'CM', 'CN', 'CO', 'CR',
    'CU', 'CV', 'CW', 'CX', 'CY', 'CZ', 'DE', 'DJ', 'DK', 'DM', 'DO', 'DZ', 'EC', 'EE', 'EG', 'EH', 'ER', 'ES', 'ET', 'FI', 'FJ', 'FK', 'FM', 'FO', 'FR',
    'GA', 'GB', 'GD', 'GE', 'GF', 'GG', 'GH', 'GI', 'GL', 'GM', 'GN', 'GP', 'GQ', 'GR', 'GS', 'GT', 'GU', 'GW', 'GY', 'HK', 'HM', 'HN', 'HR', 'HT', 'HU',
    'ID', 'IE', 'IL', 'IM', 'IN', 'IO', 'IQ', 'IR', 'IS', 'IT', 'JE', 'JM', 'JO', 'JP', 'KE', 'KG', 'KH', 'KI', 'KM', 'KN', 'KP', 'KR', 'KW', 'KY', 'KZ',
    'LA', 'LB', 'LC', 'LI', 'LK', 'LR', 'LS', 'LT', 'LU', 'LV', 'LY', 'MA', 'MC', 'MD', 'ME', 'MF', 'MG', 'MH', 'MK', 'ML', 'MM', 'MN', 'MO', 'MP', 'MQ',
    'MR', 'MS', 'MT', 'MU', 'MV', 'MW', 'MX', 'MY', 'MZ', 'NA', 'NC', 'NE', 'NF', 'NG', 'NI', 'NL', 'NO', 'NP', 'NR', 'NU', 'NZ', 'OM', 'PA', 'PE', 'PF',
    'PG', 'PH', 'PK', 'PL', 'PM', 'PN', 'PR', 'PS', 'PT', 'PW', 'PY', 'QA', 'RE', 'RO', 'RS', 'RU', 'RW', 'SA', 'SB', 'SC', 'SD', 'SE', 'SG', 'SH', 'SI',
    'SJ', 'SK', 'SL', 'SM', 'SN', 'SO', 'SR', 'SS', 'ST', 'SV', 'SX', 'SY', 'SZ', 'TC', 'TD', 'TF', 'TG', 'TH', 'TJ', 'TK', 'TL', 'TM', 'TN', 'TO', 'TR',
    'TT', 'TV', 'TW', 'TZ', 'UA', 'UG', 'UM', 'US', 'UY', 'UZ', 'VA', 'VC', 'VE', 'VG', 'VI', 'VN', 'VU', 'WF', 'WS', 'YE', 'YT', 'ZA', 'ZM', 'ZW'
  ]));
alter table organisations drop constraint if exists organisations_indicatif_format;
alter table organisations add constraint organisations_indicatif_format check (indicatif is null or indicatif ~ '^\+[1-9][0-9]{0,3}$');
alter table organisations drop constraint if exists organisations_locale_format;
alter table organisations add constraint organisations_locale_format check (locale is null or locale ~ '^[a-z]{2,3}(-[A-Z][a-z]{3})?(-([A-Z]{2}|[0-9]{3}))?$');
alter table organisations drop constraint if exists organisations_devise_format;
alter table organisations add constraint organisations_devise_format check (devise is null or devise = any (array[
    'AED', 'AFN', 'ALL', 'AMD', 'ANG', 'AOA', 'ARS', 'AUD', 'AWG', 'AZN', 'BAM', 'BBD', 'BDT', 'BGN', 'BHD', 'BIF', 'BMD', 'BND', 'BOB', 'BRL', 'BSD', 'BTN', 'BWP', 'BYN', 'BZD',
    'CAD', 'CDF', 'CHF', 'CLP', 'CNY', 'COP', 'CRC', 'CUC', 'CUP', 'CVE', 'CZK', 'DJF', 'DKK', 'DOP', 'DZD', 'EGP', 'ERN', 'ETB', 'EUR', 'FJD', 'FKP', 'GBP', 'GEL', 'GHS', 'GIP',
    'GMD', 'GNF', 'GTQ', 'GYD', 'HKD', 'HNL', 'HRK', 'HTG', 'HUF', 'IDR', 'ILS', 'INR', 'IQD', 'IRR', 'ISK', 'JMD', 'JOD', 'JPY', 'KES', 'KGS', 'KHR', 'KMF', 'KPW', 'KRW', 'KWD',
    'KYD', 'KZT', 'LAK', 'LBP', 'LKR', 'LRD', 'LSL', 'LYD', 'MAD', 'MDL', 'MGA', 'MKD', 'MMK', 'MNT', 'MOP', 'MRU', 'MUR', 'MVR', 'MWK', 'MXN', 'MYR', 'MZN', 'NAD', 'NGN', 'NIO',
    'NOK', 'NPR', 'NZD', 'OMR', 'PAB', 'PEN', 'PGK', 'PHP', 'PKR', 'PLN', 'PYG', 'QAR', 'RON', 'RSD', 'RUB', 'RWF', 'SAR', 'SBD', 'SCR', 'SDG', 'SEK', 'SGD', 'SHP', 'SLE', 'SLL',
    'SOS', 'SRD', 'SSP', 'STN', 'SVC', 'SYP', 'SZL', 'THB', 'TJS', 'TMT', 'TND', 'TOP', 'TRY', 'TTD', 'TWD', 'TZS', 'UAH', 'UGX', 'USD', 'UYU', 'UZS', 'VES', 'VND', 'VUV', 'WST',
    'XAF', 'XCD', 'XCG', 'XDR', 'XOF', 'XPF', 'XSU', 'YER', 'ZAR', 'ZMW', 'ZWG', 'ZWL'
  ]));

-- 2. L'administrateur de l'organisation les règle, comme le nom, le fuseau et la langue (politique « régler son organisation »,
-- migration 42). Le statut et les options restent à l'éditeur.
grant update (pays, indicatif, locale, devise) on organisations to authenticated;

-- 3. Reprise Zwald.
update organisations set pays = 'TH', indicatif = '+66', locale = 'fr-CH' -- code-en-dur: reprise Zwald
where id = '00000000-0000-0000-0000-00000000a000' and pays is null and indicatif is null and locale is null; -- code-en-dur: reprise Zwald

-- 4. Le fuseau : un nom connu de la base. Un fuseau déjà inconnu (aucun chez Zwald, « Asia/Bangkok ») passe à UTC, signalé dans le journal
-- de la migration ; ensuite, l'écriture d'un fuseau inconnu est refusée (création d'organisation comprise). Un fuseau inchangé passe toujours.
do $$
declare r record;
begin
  for r in select id, fuseau from organisations where not exists (select 1 from pg_timezone_names t where t.name = organisations.fuseau) loop
    raise notice 'Organisation % : fuseau inconnu « % », remplacé par UTC', r.id, r.fuseau;
    update organisations set fuseau = 'UTC' where id = r.id;
  end loop;
end $$;
create or replace function organisations_fuseau_valide() returns trigger
language plpgsql set search_path = public, pg_catalog as $$
begin
  if tg_op = 'UPDATE' and new.fuseau is not distinct from old.fuseau then return new; end if;
  if not exists (select 1 from pg_timezone_names t where t.name = new.fuseau) then
    raise exception 'Fuseau horaire inconnu : %', new.fuseau using errcode = '22023';
  end if;
  return new;
end
$$;
drop trigger if exists organisations_fuseau_valide on organisations;
create trigger organisations_fuseau_valide before insert or update of fuseau on organisations
  for each row execute function organisations_fuseau_valide();

-- 5. Qui voit une organisation (fuite relevée par le garde-fou G3 de la PR 379). Un compte (rôle authenticated ou anon, posé par l'API) ne voit que la sienne, l'éditeur
-- les voit toutes. La clé de service, pg_cron et le propriétaire (aucun rôle de l'API) voient tout. Dans une fonction security definer,
-- current_setting('role') et auth.uid() restent ceux de l'appelant : le contrôle vaut aussi à travers les fonctions qui appellent
-- jour_organisation() ou organisation_de() (migration 160). Un compte partenaire a son organisation dans profils : il voit la sienne.
-- Interne : aucun rôle de l'API ne l'appelle directement.
create or replace function organisation_visible(p_org uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select case
    when coalesce(nullif(current_setting('role', true), ''), 'none') not in ('authenticated', 'anon')
     and coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') not in ('authenticated', 'anon')
      then true
    else p_org is not null and (p_org = mon_organisation() or est_plateforme())
  end
$$;
revoke all on function organisation_visible(uuid) from public, anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'revoke all on function organisation_visible(uuid) from service_role';
  end if;
end $$;

-- 6. Le jour de l'organisation. Fuseau vide, organisation inconnue ou d'un autre compte : UTC, le défaut neutre du code.
create or replace function jour_organisation(p_org uuid) returns date
language sql stable security definer set search_path = public as $$
  select (now() at time zone coalesce((select nullif(o.fuseau, '') from organisations o where o.id = p_org and organisation_visible(o.id)), 'UTC'))::date
$$;
revoke all on function jour_organisation(uuid) from public, anon;
grant execute on function jour_organisation(uuid) to authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function jour_organisation(uuid) to service_role';
  end if;
end $$;

commit;
