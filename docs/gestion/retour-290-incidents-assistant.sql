-- Retour arrière de migration-290-incidents-assistant.sql. ATTENTION : tous les incidents notés sont supprimés (les exporter d'abord :
-- node scripts/exporter-incidents-assistant.mjs --tous). Les conversations, les cartes et les réservations ne sont pas touchées.
-- La fonction « agent » et l'outil continuent de marcher sans la migration : rien n'est alors noté.
begin;
drop trigger if exists noter_carte_ecartee on agent_cartes;
drop function if exists noter_carte_ecartee();
drop function if exists incident_assistant_supprimer(uuid);
drop function if exists incident_assistant_noter(uuid, text, text, text);
drop function if exists noter_incident_assistant(uuid, text, text, text);
drop function if exists assistant_incident_ecrire(uuid, uuid, text, text, text, uuid);
drop function if exists assistant_incident_notifier(assistant_incidents);
drop function if exists assistant_incident_copie(agent_cartes, boolean);
drop function if exists assistant_incident_ailleurs(uuid);
drop function if exists assistant_incident_masquer(text);
drop function if exists assistant_incident_filtrer(jsonb);
delete from notifications where type = 'retour.assistant';
delete from notifications_types where type = 'retour.assistant';
drop table if exists assistant_incidents;
-- La carte de l'effacement redevient celle de la migration 278.
create or replace function carte_effacement() returns table (rang integer, nom_table text, colonnes text[], sort text, condition text)
language sql immutable set search_path = public, pg_temp as $$
  values
    (1, 'agent_memoire', array['texte'], 'ligne', null),
    (2, 'agent_memoire_journal', array['avant', 'apres'], 'ligne', null),
    (3, 'agent_apprentissages', array['contexte', 'avant', 'apres'], 'ligne', null),
    (4, 'agent_cartes', array['titre', 'donnees', 'avertissements'], 'ligne', null),
    (5, 'agent_brouillons', array['texte'], 'ligne', null),
    (6, 'whatsapp_brouillons', array['texte'], 'ligne', null),
    (7, 'demandes_site', array['nom', 'telephone', 'telephone_saisi'], 'ligne', null),
    (8, 'whatsapp_evenements', array['brut', 'erreur'], 'ligne', 'x.traite_le is not null or x.essais >= 5'),
    (9, 'whatsapp_evenements_ignores', array['brut'], 'ligne', null),
    -- Lieux calculés par l'outil : une villa au nom de la personne. La ligne se recalcule.
    (10, 'hotels_lieux', array['cle', 'nom', 'lieu'], 'ligne', null),
    (11, 'lieux_geo', array['cle', 'nom', 'label'], 'ligne', null),
    (12, 'temps_trajets', array['de', 'vers', 'cle'], 'ligne', null),
    (13, 'trajets_ors', array['cle', 'de_trouve', 'vers_trouve'], 'ligne', null),
    (20, 'demandes_site', array['message', 'pickup', 'decision', 'page_url'], 'mots', null),
    (21, 'agent_fichiers', array['nom'], 'mots', null),
    (22, 'agent_messages', array['contenu'], 'mots', null),
    (23, 'agent_conversations', array['titre', 'apercu'], 'mots', null),
    (24, 'ameliorations', array['titre', 'texte'], 'mots', null),
    (25, 'whatsapp_messages', array['texte', 'medias'], 'mots', null),
    (26, 'whatsapp_notes', array['texte'], 'mots', null),
    (27, 'whatsapp_propositions', array['texte', 'avertissements', 'erreur'], 'mots', null),
    (28, 'whatsapp_conversations', array['tri', 'resume', 'paiement_signale', 'dernier_texte', 'pret_reserver', 'avancee', 'type_avis', 'type_signaux'], 'mots', null),
    (29, 'clients', array['notes', 'champs', 'adresse'], 'mots', null),
    (30, 'dossiers', array['notes', 'bandeau', 'sans_suite_motif', 'champs'], 'mots', null),
    (31, 'reservations', array['libelle', 'lieu_pickup', 'notes', 'details', 'champs', 'reference_partenaire'], 'mots', null),
    -- Une facture émise ne se réécrit pas, celle d'un autre client non plus.
    (32, 'documents', array['contenu'], 'mots', 'x.type = ''devis'' and not x.contenu ? ''client_fige'''),
    (33, 'paiements', array['note'], 'mots', null),
    (33, 'reservations_nets', array['commission_ecart_note', 'commission_corrigee_note', 'paye_note', 'paye_versements'], 'mots', null),
    (34, 'taches', array['titre', 'description'], 'mots', null),
    (35, 'pieces_jointes', array['nom'], 'mots', null),
    (36, 'imports', array['fichier'], 'mots', null),
    (37, 'imports_lignes', array['valeurs', 'raison'], 'mots', null),
    (38, 'bandeaux_site', array['texte', 'valeurs'], 'mots', null),
    (39, 'banque_contreparties', array['nom', 'nom_cle', 'libelle'], 'ligne', null),
    (40, 'banque_questions', array['question', 'choix', 'reponse'], 'mots', null),
    (44, 'comptabilite_reponses', array['motif'], 'mots', null),
    (45, 'paiements_retires', array['note', 'motif'], 'mots', null),
    (46, 'dossiers_gardes', array['motif'], 'mots', null),
    (47, 'dossier_annulations', array['motif', 'avant', 'apres'], 'mots', null),
    (48, 'dossier_annulations_documents', array['contenu'], 'mots', null),
    -- Signaler (migration 275) : le texte d'un retour peut citer un client (« le dossier de Mme X ne s'ouvre pas »). L'image est masquée avant la photo (squelette).
    (49, 'retours', array['titre', 'passe', 'attendu', 'ou', 'mots'], 'mots', null),
    (50, 'retours_fil', array['texte'], 'mots', null),
    (41, 'banque_rapprochements', array['libelle', 'raison', 'apprendre'], 'mots', null),
    (42, 'partenaires_notifs_courses', array['apercu', 'apercu_envoye'], 'mots', null),
    (60, 'notifications', array['titre', 'corps', 'donnees', 'lien', 'titre_push', 'corps_push', 'cle_unique', 'cle_groupe'], 'ligne', null),
    (61, 'notifications_evenements', array['details'], 'ligne', null),
    (62, 'documents_historique', array['ligne'], 'mots', 'not historique_comptable(x.document_id, x.ligne)'),
    (63, 'corbeille', array['ligne', 'liees'], 'mots', null),
    (64, 'journal', array['libelle', 'details'], 'mots', null)
$$;
revoke all on function carte_effacement() from public, anon, authenticated;

commit;
