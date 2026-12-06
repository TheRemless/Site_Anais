-- Gestion : migration 268 (06.12.2026), la carte de l'effacement d'une personne connaît les paiements retirés, la trace des annulations et le motif « garder le reste »
-- (refonte de la fiche, migrations 265 à 267). À exécuter une seule fois, APRÈS la 267. Idempotente. Retour : retour-268-carte-effacement-fiche.sql.
-- La 248 est en production et ne change plus : cette migration en redéfinit seulement les deux fonctions de relevé (carte_effacement, eff_montrable), sans autre changement.
-- Même règle que pour les autres textes libres d'un dossier : « mots » (le nom de la personne et ses coordonnées partent, le reste de la ligne est celui d'une autre personne).
-- Le contrôle : verif-effacement.mjs (la carte SQL est comparée à donnees-personnelles.json).
begin;

do $$
begin
  if to_regprocedure('public.carte_effacement()') is null or to_regclass('public.dossier_annulations') is null or to_regclass('public.paiements_retires') is null then
    raise exception 'migration 268 : jouer d''abord les migrations 248 et 265 à 267';
  end if;
end $$;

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
    (30, 'dossiers', array['notes', 'bandeau', 'sans_suite_motif', 'reste_garde_motif', 'champs'], 'mots', null),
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
    (46, 'dossier_annulations', array['motif', 'avant', 'apres'], 'mots', null),
    (41, 'banque_rapprochements', array['libelle', 'raison', 'apprendre'], 'mots', null),
    (42, 'partenaires_notifs_courses', array['apercu', 'apercu_envoye'], 'mots', null),
    (60, 'notifications', array['titre', 'corps', 'donnees', 'lien', 'titre_push', 'corps_push', 'cle_unique', 'cle_groupe'], 'ligne', null),
    (61, 'notifications_evenements', array['details'], 'ligne', null),
    (62, 'documents_historique', array['ligne'], 'mots', 'not historique_comptable(x.document_id, x.ligne)'),
    (63, 'corbeille', array['ligne', 'liees'], 'mots', null),
    (64, 'journal', array['libelle', 'details'], 'mots', null)
$$;
revoke all on function carte_effacement() from public, anon, authenticated;

create or replace function eff_montrable(p_table text) returns boolean language sql immutable set search_path = public, pg_temp as $$
  select p_table in ('clients', 'dossiers', 'reservations', 'documents', 'documents_historique', 'taches', 'pieces_jointes', 'demandes_site', 'whatsapp_messages', 'whatsapp_notes', 'whatsapp_conversations', 'paiements', 'paiements_retires', 'dossier_annulations', 'reservations_nets',
    'imports_lignes', 'hotels_lieux', 'lieux_geo', 'bandeaux_site', 'corbeille', 'journal', 'banque_rapprochements', 'banque_questions', 'comptabilite_reponses')
$$;
revoke all on function eff_montrable(text) from public, anon, authenticated;

commit;
