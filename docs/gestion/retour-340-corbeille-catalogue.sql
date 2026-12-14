-- Retour de la migration 340 : la corbeille ne garde plus le catalogue. À exécuter APRÈS les retours 341 à 343.
-- Les partenaires, tarifs et trajets encore dans la corbeille sont perdus : les récupérer avant.
begin;
drop trigger if exists zz_temoigner_retrait on reservations;
drop function if exists temoigner_retrait();
drop trigger if exists garder_retrait_service on reservations;
drop trigger if exists garder_retrait_client on clients;
drop function if exists garder_retrait_service();
drop function if exists rendre_retrait(uuid);
drop function if exists garder_retrait_client();
drop trigger if exists archiver_catalogue on partenaires;
drop trigger if exists archiver_catalogue on prestations;
drop trigger if exists archiver_catalogue on trajets;
drop function if exists restaurer_catalogue(uuid);
drop function if exists corbeille_catalogue(uuid);
drop function if exists remettre_options(jsonb);
drop function if exists changer_partenaire_services(uuid[], uuid);
drop function if exists remettre_catalogue(text, jsonb);
drop function if exists archiver_catalogue();
drop function if exists changer_partenaire_corbeille(uuid, uuid, uuid, jsonb, jsonb, jsonb);
drop function if exists relier_services(uuid, jsonb);
drop function if exists services_lies(uuid, uuid, uuid[], uuid[]);
delete from corbeille where table_name in ('partenaires', 'prestations', 'trajets', 'transfert', 'retrait_service', 'retrait_client');
drop policy if exists "corbeille du catalogue réservée" on corbeille;
drop index if exists corbeille_catalogue_fiche;
commit;
