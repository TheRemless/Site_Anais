-- Retour de la migration 186 (mémoire de l'assistant). Efface toute la mémoire de toutes les entreprises et son journal : à exporter
-- avant si on veut la garder (select * from agent_memoire). Les fonctions agent et whatsapp d'avant la PR lisent sans cette table ;
-- celles d'après la PR marchent aussi sans elle (lecture en échec = aucun souvenir, outil retenir en erreur « memoire_absente »).
begin;
drop function if exists memoire_pour_assistant(uuid[], uuid[], boolean);
drop function if exists memoire_oublier(uuid);
drop function if exists memoire_supprimer(uuid);
drop function if exists memoire_modifier(uuid, text);
drop function if exists memoire_ajouter(uuid, text, uuid);
drop function if exists memoire_retenir(uuid, text, uuid, uuid);
drop function if exists memoire_controler(uuid, uuid, text, uuid);
drop function if exists memoire_client_visible(uuid);
drop table if exists agent_memoire_journal;
drop table if exists agent_memoire;
drop function if exists journaliser_agent_memoire();
drop function if exists purger_agent_memoire_journal();
drop function if exists purger_journal_memoire();
drop function if exists memoire_refus(text, boolean);
drop function if exists memoire_cle(text);
drop function if exists memoire_effacer(text, text);
drop function if exists memoire_motifs(text);
drop function if exists memoire_plat(text);
drop function if exists memoire_propre(text);
commit;
