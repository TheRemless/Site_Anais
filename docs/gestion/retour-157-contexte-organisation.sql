-- Retour en arrière de la migration 157 : retire jour_organisation() et les colonnes pays, indicatif, locale et devise des organisations.
-- Les fuseaux passés à UTC par la migration (inconnus de la base) le restent. Le code relit alors l'organisation sans ces colonnes et reprend le repli historique (defauts-organisation.mjs) : rien ne casse.
-- Ordre : retour-174 (PR 384), retour-160, puis celui-ci. La 174 dépend de jour_organisation (Postgres refuse le drop) ; organisation_de()
-- de la migration 160 appelle organisation_visible() (le bloc ci-dessous refuse). Dans les deux cas tout est annulé et rien ne change.
begin;

drop function if exists jour_organisation(uuid);
do $$
begin
  if exists (select 1 from pg_proc where proname = 'organisation_de' and prosrc like '%organisation_visible%') then
    raise exception 'Retour 157 refusé : organisation_de() appelle encore organisation_visible(). Passer d''abord retour-160-organisation-de.sql.';
  end if;
end $$;
drop function if exists organisation_visible(uuid);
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
