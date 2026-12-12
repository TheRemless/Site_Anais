-- Retour en arrière de la migration 320 : chaque politique de lecture reprend son écriture d'avant (a_permission et les autres appelées à
-- chaque ligne), puis les sept fonctions de liste sont retirées. Aucune donnée touchée, aucune ligne gagnée ni perdue par personne : seul le
-- temps de lecture remonte. Se rejoue sans effet. Après la 321 : jouer d'abord retour-321, ses fonctions appellent celles-ci.
begin;
set local lock_timeout = '1s';
-- Gardes. Une fonction posée depuis qui appelle une liste casserait (R440-04, L440-04) : la 321 d'abord, puis les suivantes. Une politique que
-- ce retour réécrit et qui a changé depuis la 320 serait remise dans une écriture plus ancienne, peut-être plus large (D440-04) : seules les
-- siennes sont regardées, une politique ajoutée ailleurs ne le bloque pas.
do $$
declare
  vu text;
begin
  select string_agg(p.proname, ', ' order by p.proname) into vu from pg_proc p
  where p.pronamespace = 'public'::regnamespace
    and p.proname not in ('entites_avec', 'entites_voit_tout', 'entites_membre', 'entites_administrees', 'entites_banque', 'entites_organisation', 'whatsapp_organisation_lue')
    and p.prosrc ~ '\m(entites_avec|entites_voit_tout|entites_membre|entites_administrees|entites_banque|entites_organisation|whatsapp_organisation_lue)\s*\(';
  if vu is not null then
    raise exception 'Retour 320 refusé : % appelle(nt) les listes, jouer d''abord retour-321-chemins-chauds.sql et les retours des migrations plus récentes.', vu;
  end if;
  vu := (select left(md5(string_agg(p.tablename || '/' || p.policyname || ':' || regexp_replace(p.qual, '\s+', ' ', 'g'), E'\n' order by p.tablename collate "C", p.policyname collate "C")), 20)
    from pg_policies p where p.schemaname = 'public' and (p.tablename, p.policyname) in (('abonnements_push', 'voir ses abonnements'), ('agent_apprentissages', 'lire les apprentissages de l''agent'), ('agent_arrets', 'arret a soi'), ('agent_brouillons', 'brouillon a soi'), ('agent_cartes', 'lire mes cartes'), ('agent_conversations', 'lire les conversations de l''assistant'), ('agent_fichiers', 'lire mes fichiers'), ('agent_memoire', 'lire la mémoire de l''assistant'), ('agent_memoire_journal', 'lire le journal de la mémoire'), ('agent_messages', 'lire mes messages'), ('agent_reponses_non_vues', 'pastille a soi'), ('ameliorations', 'lire les demandes d''amélioration'), ('assistant_journal', 'lire le journal de l''assistant'), ('assistant_retouches', 'lire les retouches de l''assistant'), ('bandeaux_site', 'lire les bandeaux'), ('banque_categories', 'banque : lire les catégories'), ('banque_comptes', 'banque : lire les comptes'), ('banque_contreparties', 'banque : lire les contreparties'), ('banque_depenses', 'banque : lire les dépenses'), ('banque_imports', 'banque : lire les imports'), ('banque_mouvements', 'banque : lire les mouvements'), ('banque_questions', 'banque : lire les questions'), ('banque_rapprochements', 'banque : lire les rapprochements'), ('banque_rapprochements', 'banque : salaires, rapprochements'), ('catalogue', 'lire le catalogue'), ('catalogue', 'modifier le catalogue'), ('champs_definitions', 'lire les champs de son organisation'), ('clients', 'lire les clients'), ('corbeille', 'lire la corbeille'), ('demandes_site', 'lire les demandes du site'), ('documents', 'lire les documents'), ('documents_historique', 'lire l''historique des documents'), ('documents_nets', 'lire les nets des documents'), ('documents_nets', 'modifier les nets des documents'), ('dossiers', 'lire les dossiers'), ('dossiers_resume', 'lire les résumés'), ('entites', 'gérer les entreprises'), ('entites', 'voir ses entreprises'), ('fiduciaire_factures', 'lire les factures fiduciaire'), ('fiduciaire_releves', 'lire les releves fiduciaire'), ('hotels_lieux', 'lire les hôtels situés'), ('imports', 'lire les imports'), ('imports_correspondances', 'lire les correspondances'), ('imports_lignes', 'lire les lignes d''import'), ('journal', 'lire le journal'), ('liaisons_ferry', 'lire les liaisons de ferry'), ('lieux_geo', 'lire les lieux situés'), ('membres', 'gérer les accès'), ('membres', 'voir ses accès'), ('mise_en_route_etapes', 'mise en route : administrateur et éditeur'), ('notifications_envois', 'envois lus par l''editeur'), ('options_journal', 'l''éditeur lit le journal des options'), ('organisations', 'voir son organisation'), ('paie_employes', 'lire les salariés'), ('paie_fiches', 'lire les fiches de salaire'), ('paiements', 'lire les paiements'), ('partages_clients', 'voir les partages'), ('partenaires', 'lire les partenaires'), ('partenaires', 'modifier les partenaires'), ('partenaires_acces', 'lire les accès partenaires'), ('partenaires_prives', 'lire les données privées des partenaires'), ('partenaires_prives', 'modifier les données privées des partenaires'), ('pieces_jointes', 'lire les pièces jointes'), ('prestations', 'lire les prestations'), ('prestations', 'modifier les prestations'), ('prestations_nets', 'lire les nets des prestations'), ('prestations_nets', 'modifier les nets des prestations'), ('profils', 'voir son profil'), ('rappels_suivi', 'lire le suivi des rappels'), ('reglages', 'lire les réglages'), ('reglages', 'modifier les réglages'), ('reglages_historique', 'lire l''historique des réglages'), ('reservations', 'lire les réservations'), ('reservations_nets', 'lire les nets des réservations'), ('reservations_nets', 'modifier les nets des réservations'), ('roles', 'gérer les rôles'), ('roles', 'voir les rôles'), ('sites', 'sites de son organisation'), ('taches', 'lire les tâches'), ('temps_trajets', 'lire les temps de trajet'), ('trajets', 'lire les trajets'), ('trajets', 'modifier les trajets'), ('trajets_nets', 'lire les nets des trajets'), ('trajets_nets', 'modifier les nets des trajets'), ('trajets_ors', 'lire les trajets ORS'), ('whatsapp_attributions', 'lire le journal des attributions WhatsApp'), ('whatsapp_brouillons', 'lire ses brouillons WhatsApp'), ('whatsapp_compte_entites', 'lire les entreprises du numéro'), ('whatsapp_comptes', 'lire son compte WhatsApp'), ('whatsapp_conversations', 'lire les conversations WhatsApp'), ('whatsapp_evenements_ignores', 'éditeur : événements ignorés'), ('whatsapp_messages', 'lire les messages WhatsApp'), ('whatsapp_notes', 'lire les notes WhatsApp'), ('whatsapp_propositions', 'lire les propositions WhatsApp'), ('whatsapp_reglages', 'lire les réglages WhatsApp'), ('agent_procedures', 'lire les procédures'), ('comptabilite_reponses', 'lire les réponses de la comptabilité'), ('comptabilite_reponses', 'répondre aux questions de la comptabilité'), ('dossier_annulations', 'lire les annulations'), ('dossier_annulations_documents', 'lire les documents d''avant'), ('dossiers_gardes', 'garder le reste d''un dossier'), ('dossiers_gardes', 'lire les montants gardés'), ('paiements_retires', 'lire les paiements retirés')));
  if vu is distinct from 'e05fe70f7e0612b75806' and vu is distinct from '5c528bc09c21a26f31a6' then
    raise exception 'Retour 320 refusé : une politique qu''il réécrit a changé depuis la 320 (empreinte %). La reprendre à la main, ne rien forcer.', vu;
  end if;
end $$;

alter policy "voir ses abonnements" on abonnements_push using ((user_id = auth.uid()));
alter policy "lire les apprentissages de l'agent" on agent_apprentissages using (((a_permission(entite_id, 'dossiers.ecrire'::text) AND a_permission(entite_id, 'partenaires.lire'::text)) OR a_permission(entite_id, 'journal.voir'::text)));
alter policy "arret a soi" on agent_arrets using ((demande_par = auth.uid()));
alter policy "brouillon a soi" on agent_brouillons using ((user_id = auth.uid()));
alter policy "lire mes cartes" on agent_cartes using (agent_ma_conversation(conversation_id));
alter policy "lire les conversations de l'assistant" on agent_conversations using ((a_permission(entite_id, 'dossiers.ecrire'::text) AND ((user_id = auth.uid()) OR agent_voit_equipe(entite_id))));
alter policy "lire mes fichiers" on agent_fichiers using (agent_ma_conversation(conversation_id));
alter policy "lire la mémoire de l'assistant" on agent_memoire using (a_permission(entite_id, 'reglages.ecrire'::text));
alter policy "lire le journal de la mémoire" on agent_memoire_journal using (a_permission(entite_id, 'reglages.ecrire'::text));
alter policy "lire mes messages" on agent_messages using (agent_ma_conversation(conversation_id));
alter policy "pastille a soi" on agent_reponses_non_vues using ((user_id = auth.uid()));
alter policy "lire les demandes d'amélioration" on ameliorations using (a_permission(entite_id, 'reglages.ecrire'::text));
alter policy "lire le journal de l'assistant" on assistant_journal using (((user_id = auth.uid()) OR a_permission(entite_id, 'journal.voir'::text)));
alter policy "lire les retouches de l'assistant" on assistant_retouches using (((user_id = auth.uid()) OR a_permission(entite_id, 'journal.voir'::text)));
alter policy "lire les bandeaux" on bandeaux_site using (a_permission(entite_id, 'dossiers.lire'::text));
alter policy "banque : lire les catégories" on banque_categories using (((organisation_id = mon_organisation()) AND (EXISTS ( SELECT 1 FROM entites e WHERE ((e.organisation_id = banque_categories.organisation_id) AND banque_peut(e.id, 'banque.voir'::text))))));
alter policy "banque : lire les comptes" on banque_comptes using (banque_peut(entite_id, 'banque.voir'::text));
alter policy "banque : lire les contreparties" on banque_contreparties using (((organisation_id = mon_organisation()) AND (EXISTS ( SELECT 1 FROM entites e WHERE ((e.organisation_id = banque_contreparties.organisation_id) AND banque_peut(e.id, 'banque.voir'::text))))));
alter policy "banque : lire les dépenses" on banque_depenses using (banque_peut(entite_id, 'banque.voir'::text));
alter policy "banque : lire les imports" on banque_imports using (banque_peut(entite_id, 'banque.voir'::text));
alter policy "banque : lire les mouvements" on banque_mouvements using (banque_peut(entite_id, 'banque.voir'::text));
alter policy "banque : lire les questions" on banque_questions using ((banque_peut(entite_id, 'banque.rapprocher'::text) AND a_permission(entite_id, 'finances.voir'::text)));
alter policy "banque : lire les rapprochements" on banque_rapprochements using (banque_peut(entite_id, 'banque.voir'::text));
alter policy "banque : salaires, rapprochements" on banque_rapprochements using (((NOT (mouvement_id IN ( SELECT banque_mouvements_masques() AS banque_mouvements_masques))) AND (((cible <> 'salaire'::text) AND (categorie <> 'salaires'::text)) OR a_permission(entite_id, 'salaires.voir'::text)) AND ((cible <> 'depense'::text) OR (cible_id IS NULL) OR (NOT (cible_id IN ( SELECT banque_depenses_masquees() AS banque_depenses_masquees))))));
alter policy "lire le catalogue" on catalogue using (est_membre(entite_id));
alter policy "modifier le catalogue" on catalogue using (a_permission(entite_id, 'catalogue.ecrire'::text));
alter policy "lire les champs de son organisation" on champs_definitions using ((organisation_id = mon_organisation()));
alter policy "lire les clients" on clients using ((a_permission(entite_id, 'clients.lire'::text) AND (voit_tout(entite_id) OR (cree_par = auth.uid()) OR (EXISTS ( SELECT 1 FROM dossiers d WHERE (d.client_id = clients.id))))));
alter policy "lire la corbeille" on corbeille using (a_permission(entite_id, 'dossiers.supprimer'::text));
alter policy "lire les demandes du site" on demandes_site using (lit_demandes_site(entite_id));
alter policy "lire les documents" on documents using ((a_permission(entite_id, 'finances.voir'::text) AND (EXISTS ( SELECT 1 FROM dossiers d WHERE (d.id = documents.dossier_id)))));
alter policy "lire l'historique des documents" on documents_historique using ((a_permission(entite_id, 'finances.voir'::text) AND a_permission(entite_id, 'documents.ecrire'::text)));
alter policy "lire les nets des documents" on documents_nets using ((a_permission(entite_id, 'partenaires.nets'::text) AND a_permission(entite_id, 'finances.voir'::text)));
alter policy "modifier les nets des documents" on documents_nets using ((a_permission(entite_id, 'partenaires.nets'::text) AND a_permission(entite_id, 'documents.ecrire'::text)));
alter policy "lire les dossiers" on dossiers using ((a_permission(entite_id, 'dossiers.lire'::text) AND (voit_tout(entite_id) OR (responsable_id = auth.uid()) OR (cree_par = auth.uid()))));
alter policy "lire les résumés" on dossiers_resume using ((a_permission(entite_id, 'finances.voir'::text) AND (EXISTS ( SELECT 1 FROM dossiers d WHERE (d.id = dossiers_resume.dossier_id)))));
alter policy "gérer les entreprises" on entites using ((est_super_admin() AND (organisation_id = mon_organisation())));
alter policy "voir ses entreprises" on entites using (est_membre(id));
alter policy "lire les factures fiduciaire" on fiduciaire_factures using ((a_permission(entite_id, 'fiduciaire.preparer'::text) AND fiduciaire_voit(entite_id, ( SELECT r.dossier_id FROM reservations r WHERE (r.id = fiduciaire_factures.reservation_id)))));
alter policy "lire les releves fiduciaire" on fiduciaire_releves using (fiduciaire_releve_voit(entite_id));
alter policy "lire les hôtels situés" on hotels_lieux using (a_permission(entite_id, 'partenaires.lire'::text));
alter policy "lire les imports" on imports using (a_permission(entite_id, CASE WHEN (objet = 'clients'::text) THEN 'clients.lire'::text ELSE 'partenaires.lire'::text END));
alter policy "lire les correspondances" on imports_correspondances using ((organisation_id = mon_organisation()));
alter policy "lire les lignes d'import" on imports_lignes using ((a_permission(entite_id, CASE WHEN (objet = 'clients'::text) THEN 'clients.lire'::text ELSE 'partenaires.lire'::text END) AND ((objet <> 'tarifs'::text) OR a_permission(entite_id, 'partenaires.nets'::text))));
alter policy "lire le journal" on journal using ((((entite_id IS NOT NULL) AND a_permission(entite_id, 'journal.voir'::text) AND ((table_name <> 'reservations_nets'::text) OR a_permission(entite_id, 'partenaires.nets'::text))) OR ((entite_id IS NULL) AND (organisation_id = mon_organisation()) AND est_super_admin())));
alter policy "lire les liaisons de ferry" on liaisons_ferry using (a_permission(entite_id, 'partenaires.lire'::text));
alter policy "lire les lieux situés" on lieux_geo using (a_permission(entite_id, 'partenaires.lire'::text));
alter policy "gérer les accès" on membres using (admin_de(entite_id));
alter policy "voir ses accès" on membres using (((user_id = auth.uid()) OR admin_de(entite_id)));
alter policy "mise en route : administrateur et éditeur" on mise_en_route_etapes using (((est_super_admin() AND (organisation_id = mon_organisation())) OR est_plateforme()));
alter policy "envois lus par l'editeur" on notifications_envois using (est_plateforme());
alter policy "l'éditeur lit le journal des options" on options_journal using (est_plateforme());
alter policy "voir son organisation" on organisations using (((id = mon_organisation()) OR est_plateforme()));
alter policy "lire les salariés" on paie_employes using (a_permission(entite_id, 'salaires.voir'::text));
alter policy "lire les fiches de salaire" on paie_fiches using (a_permission(entite_id, 'salaires.voir'::text));
alter policy "lire les paiements" on paiements using ((a_permission(entite_id, 'finances.voir'::text) AND (EXISTS ( SELECT 1 FROM dossiers d WHERE (d.id = paiements.dossier_id)))));
alter policy "voir les partages" on partages_clients using ((organisation_id = mon_organisation()));
alter policy "lire les partenaires" on partenaires using (a_permission(entite_id, 'partenaires.lire'::text));
alter policy "modifier les partenaires" on partenaires using (a_permission(entite_id, 'partenaires.ecrire'::text));
alter policy "lire les accès partenaires" on partenaires_acces using (((user_id = auth.uid()) OR (EXISTS ( SELECT 1 FROM partenaires p WHERE ((p.id = partenaires_acces.partenaire_id) AND admin_de(p.entite_id))))));
alter policy "lire les données privées des partenaires" on partenaires_prives using (a_permission(entite_id, 'partenaires.nets'::text));
alter policy "modifier les données privées des partenaires" on partenaires_prives using ((a_permission(entite_id, 'partenaires.nets'::text) AND a_permission(entite_id, 'partenaires.ecrire'::text)));
alter policy "lire les pièces jointes" on pieces_jointes using ((a_permission(entite_id, 'dossiers.lire'::text) AND (EXISTS ( SELECT 1 FROM dossiers d WHERE (d.id = pieces_jointes.dossier_id)))));
alter policy "lire les prestations" on prestations using (a_permission(entite_id, 'partenaires.lire'::text));
alter policy "modifier les prestations" on prestations using (a_permission(entite_id, 'partenaires.ecrire'::text));
alter policy "lire les nets des prestations" on prestations_nets using (a_permission(entite_id, 'partenaires.nets'::text));
alter policy "modifier les nets des prestations" on prestations_nets using ((a_permission(entite_id, 'partenaires.nets'::text) AND a_permission(entite_id, 'partenaires.ecrire'::text)));
alter policy "voir son profil" on profils using (((user_id = auth.uid()) OR (est_super_admin() AND (organisation_id = mon_organisation()))));
alter policy "lire le suivi des rappels" on rappels_suivi using (((organisation_id = mon_organisation()) AND (est_super_admin() OR (EXISTS ( SELECT 1 FROM ((membres m JOIN roles r ON ((r.id = m.role_id))) JOIN profils p ON ((p.user_id = m.user_id))) WHERE ((m.user_id = auth.uid()) AND p.actif AND ('reglages.ecrire'::text = ANY (r.permissions))))))));
alter policy "lire les réglages" on reglages using (est_membre(entite_id));
alter policy "modifier les réglages" on reglages using (a_permission(entite_id, 'reglages.ecrire'::text));
alter policy "lire l'historique des réglages" on reglages_historique using (a_permission(entite_id, 'reglages.ecrire'::text));
alter policy "lire les réservations" on reservations using ((a_permission(entite_id, 'dossiers.lire'::text) AND (EXISTS ( SELECT 1 FROM dossiers d WHERE (d.id = reservations.dossier_id)))));
alter policy "lire les nets des réservations" on reservations_nets using ((a_permission(entite_id, 'partenaires.nets'::text) AND (EXISTS ( SELECT 1 FROM reservations r WHERE (r.id = reservations_nets.reservation_id)))));
alter policy "modifier les nets des réservations" on reservations_nets using ((a_permission(entite_id, 'partenaires.nets'::text) AND a_permission(entite_id, 'dossiers.ecrire'::text) AND (EXISTS ( SELECT 1 FROM reservations r WHERE (r.id = reservations_nets.reservation_id)))));
alter policy "gérer les rôles" on roles using (admin_de(entite_id));
alter policy "voir les rôles" on roles using (est_membre(entite_id));
alter policy "sites de son organisation" on sites using ((est_super_admin() AND (organisation_id = mon_organisation())));
alter policy "lire les tâches" on taches using ((est_membre(entite_id) AND ((assignee_id = auth.uid()) OR ((voit_tout(entite_id) OR (assignee_id = auth.uid()) OR (cree_par = auth.uid())) AND ((dossier_id IS NULL) OR (EXISTS ( SELECT 1 FROM dossiers d WHERE (d.id = taches.dossier_id))))))));
alter policy "lire les temps de trajet" on temps_trajets using (a_permission(entite_id, 'partenaires.lire'::text));
alter policy "lire les trajets" on trajets using (a_permission(entite_id, 'partenaires.lire'::text));
alter policy "modifier les trajets" on trajets using (a_permission(entite_id, 'partenaires.ecrire'::text));
alter policy "lire les nets des trajets" on trajets_nets using (a_permission(entite_id, 'partenaires.nets'::text));
alter policy "modifier les nets des trajets" on trajets_nets using ((a_permission(entite_id, 'partenaires.nets'::text) AND a_permission(entite_id, 'partenaires.ecrire'::text)));
alter policy "lire les trajets ORS" on trajets_ors using (a_permission(entite_id, 'partenaires.lire'::text));
alter policy "lire le journal des attributions WhatsApp" on whatsapp_attributions using ((EXISTS ( SELECT 1 FROM whatsapp_conversations c WHERE ((c.id = whatsapp_attributions.conversation_id) AND whatsapp_lit(c.entite_id, c.organisation_id)))));
alter policy "lire ses brouillons WhatsApp" on whatsapp_brouillons using (((user_id = auth.uid()) AND (EXISTS ( SELECT 1 FROM whatsapp_conversations c WHERE ((c.id = whatsapp_brouillons.conversation_id) AND whatsapp_lit(c.entite_id, c.organisation_id))))));
alter policy "lire les entreprises du numéro" on whatsapp_compte_entites using ((EXISTS ( SELECT 1 FROM whatsapp_comptes c WHERE ((c.id = whatsapp_compte_entites.compte_id) AND whatsapp_compte_visible(c.organisation_id)))));
alter policy "lire son compte WhatsApp" on whatsapp_comptes using (whatsapp_compte_visible(organisation_id));
alter policy "lire les conversations WhatsApp" on whatsapp_conversations using (whatsapp_lit(entite_id, organisation_id));
alter policy "éditeur : événements ignorés" on whatsapp_evenements_ignores using (est_plateforme());
alter policy "lire les messages WhatsApp" on whatsapp_messages using ((EXISTS ( SELECT 1 FROM whatsapp_conversations c WHERE ((c.id = whatsapp_messages.conversation_id) AND whatsapp_lit(c.entite_id, c.organisation_id)))));
alter policy "lire les notes WhatsApp" on whatsapp_notes using ((EXISTS ( SELECT 1 FROM whatsapp_conversations c WHERE ((c.id = whatsapp_notes.conversation_id) AND (c.organisation_id = whatsapp_notes.organisation_id) AND whatsapp_lit(c.entite_id, c.organisation_id)))));
alter policy "lire les propositions WhatsApp" on whatsapp_propositions using ((EXISTS ( SELECT 1 FROM whatsapp_conversations c WHERE ((c.id = whatsapp_propositions.conversation_id) AND whatsapp_lit(c.entite_id, c.organisation_id)))));
alter policy "lire les réglages WhatsApp" on whatsapp_reglages using (whatsapp_lit(NULL::uuid, organisation_id));

alter policy "lire les procédures" on agent_procedures using ((a_permission(entite_id, 'dossiers.ecrire'::text) OR a_permission(entite_id, 'reglages.ecrire'::text)));
alter policy "lire les réponses de la comptabilité" on comptabilite_reponses using (comptabilite_fiche_visible(entite_id, cle));
alter policy "répondre aux questions de la comptabilité" on comptabilite_reponses using ((a_permission(entite_id, 'dossiers.ecrire'::text) AND comptabilite_fiche_visible(entite_id, cle)));
alter policy "lire les annulations" on dossier_annulations using ((a_permission(entite_id, 'dossiers.lire'::text) AND (EXISTS ( SELECT 1 FROM dossiers d WHERE (d.id = dossier_annulations.dossier_id)))));
alter policy "lire les documents d'avant" on dossier_annulations_documents using ((a_permission(entite_id, 'finances.voir'::text) AND (EXISTS ( SELECT 1 FROM dossiers d WHERE (d.id = dossier_annulations_documents.dossier_id)))));
alter policy "garder le reste d'un dossier" on dossiers_gardes using ((a_permission(entite_id, 'paiements.ecrire'::text) AND (EXISTS ( SELECT 1 FROM dossiers d WHERE (d.id = dossiers_gardes.dossier_id)))));
alter policy "lire les montants gardés" on dossiers_gardes using ((a_permission(entite_id, 'finances.voir'::text) AND (EXISTS ( SELECT 1 FROM dossiers d WHERE (d.id = dossiers_gardes.dossier_id)))));
alter policy "lire les paiements retirés" on paiements_retires using ((a_permission(entite_id, 'finances.voir'::text) AND (EXISTS ( SELECT 1 FROM dossiers d WHERE (d.id = paiements_retires.dossier_id)))));

alter table roles drop constraint if exists roles_permissions_sans_null;

drop function if exists whatsapp_organisation_lue();
drop function if exists entites_organisation();
drop function if exists entites_banque(text);
drop function if exists entites_administrees();
drop function if exists entites_membre();
drop function if exists entites_voit_tout();
drop function if exists entites_avec(text);
commit;
