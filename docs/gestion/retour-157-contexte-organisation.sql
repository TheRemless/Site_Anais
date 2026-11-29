-- Retour en arrière de la migration 157 : retire jour_organisation() et les colonnes pays, indicatif, locale et devise des organisations.
-- Les fuseaux passés à UTC par la migration (inconnus de la base) le restent. Le code relit alors l'organisation sans ces colonnes et reprend le repli historique (defauts-organisation.mjs) : rien ne casse.
begin;

drop function if exists jour_organisation(uuid);
drop trigger if exists organisations_fuseau_valide on organisations;
drop function if exists organisations_fuseau_valide();
alter table organisations drop constraint if exists organisations_pays_format;
alter table organisations drop constraint if exists organisations_indicatif_format;
alter table organisations drop constraint if exists organisations_locale_format;
alter table organisations drop constraint if exists organisations_devise_format;
alter table organisations drop column if exists pays;
alter table organisations drop column if exists indicatif;
alter table organisations drop column if exists locale;
alter table organisations drop column if exists devise;

commit;
