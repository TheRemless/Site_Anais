-- Retour en arrière de la migration 145. La recherche de l'Assistant retombe sur le titre, l'aperçu et le dossier, comme avant.
begin;
drop function if exists chercher_agent(uuid, text);
commit;
