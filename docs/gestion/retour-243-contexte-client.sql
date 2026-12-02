-- Retour en arrière de la migration 243 : la fonction, la clé « application » et la contrainte d'avant. Les pays déjà posés restent.
begin;
drop function if exists regler_contexte_client(uuid, text, text, text, text);
delete from plateforme_reglages where cle = 'application';
alter table plateforme_reglages drop constraint if exists plateforme_reglages_cle_check;
alter table plateforme_reglages add constraint plateforme_reglages_cle_check check (cle in ('contact_options'));
commit;
