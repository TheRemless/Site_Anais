-- Retour en arrière de la migration 249 (durées de conservation, départ d'une agence). Retirer d'abord le job : select cron.unschedule('conservation-purge');
-- Les réglages de durée et les demandes de fermeture en cours disparaissent. Ce qui a été purgé ou effacé ne revient pas. Le registre (248) reste.
begin;

drop function if exists effacer_organisation(uuid, text, boolean, text, boolean);
drop function if exists noter_export(integer, uuid);
drop function if exists effacer_organisation_interne(uuid);
drop function if exists references_orphelines();
drop function if exists export_page(text, integer, integer, uuid);
drop function if exists export_tables(uuid);
drop function if exists export_exclues();
drop function if exists annuler_fermeture(uuid);
drop function if exists demander_fermeture(text);
drop function if exists alerter_fermeture(uuid, boolean);
drop function if exists fermeture_etat(uuid);
drop function if exists fermeture_en_cours(uuid);
drop table if exists fermetures_organisation;
drop function if exists conservation_regler(jsonb, boolean, boolean, uuid);
drop function if exists conservation_lire(uuid);
drop function if exists purger_conservation();
drop function if exists conservation_passer(uuid, boolean, integer);
drop function if exists conservation_jours(uuid, text);
drop function if exists conservation_familles();
drop table if exists conservation_etat;
drop table if exists conservation_durees;

commit;
