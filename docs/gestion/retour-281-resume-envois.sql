-- Gestion : retour de la migration 281. L'outil publié reste utilisable sans ces colonnes : la liste ne propose plus d'envoi. Rejouable.
begin;
drop trigger if exists envois on dossiers_resume;
drop function if exists dossiers_resume_envois();
alter table dossiers_resume drop column if exists devis_a_envoyer;
alter table dossiers_resume drop column if exists facture_a_envoyer;
commit;
