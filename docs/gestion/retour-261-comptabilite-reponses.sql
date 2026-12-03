-- Gestion : retour de la migration 261. À lancer seulement après être revenu à la version de l'outil d'avant (sans la table, l'outil ne propose plus
-- « C'est normal » ni « Pas encore », il n'échoue pas). Perd les réponses gardées : les questions se reposent. Aucune fiche ni aucun mouvement ne change.
begin;
drop table if exists comptabilite_reponses;
drop function if exists comptabilite_reponse_signer();
commit;
