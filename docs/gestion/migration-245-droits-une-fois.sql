-- Gestion : migration 245 (02.12.2026), les droits de lecture se calculent une fois par requête et non à chaque ligne.
--
-- Pourquoi. Les politiques de lecture appelaient a_permission(entite_id, …), voit_tout, est_membre, whatsapp_lit… sur chaque ligne de la
-- table, et chaque appel relit profils, membres, roles et entites. Relevé en production le 02.12.2026 (36 jours de pg_stat_statements) :
-- 99 500 secondes de calcul pour les lectures de l'écran, 2,2 s en moyenne pour compter 594 trajets, 104 millions de balayages de la table
-- profils (5 lignes). Et les lignes des autres agences étaient payées aussi : sans condition utilisable par un index, la base essayait le
-- droit sur toutes les lignes de toutes les organisations. Avec 20 agences la lecture dépassait les 8 s que l'API accorde.
--
-- Comment. Sept fonctions rendent la liste des entreprises permises à la personne connectée (ou son organisation). Dans la politique, elles
-- sont dans un (select …) : Postgres les évalue une seule fois par requête, puis compare entite_id à la liste, par l'index quand il sert.
--
-- Qui voit quoi ne change pas. Chaque liste est faite avec la fonction d'origine, appelée sur les entreprises de l'organisation de la
-- personne : a_permission, voit_tout, est_membre et admin_de ne disent jamais oui hors d'elle (admin_de exige entites.organisation_id =
-- mon_organisation() ; l'autre branche exige profils.actif et profils.organisation_id = organisation_de(e)). Contrôle :
-- verif-droits-une-fois.mjs compare, ligne à ligne et pour chaque profil, ce que rend chaque table avant et après cette migration.
--
-- Seule la condition de lecture (USING des politiques SELECT et ALL) change. Les politiques d'écriture gardent leur forme : elles jugent la
-- ligne écrite, une à la fois. Les WITH CHECK écrits restent tels quels.
--
-- ALTER POLICY prend un verrou exclusif bref sur chaque table : lock_timeout fait échouer la migration au lieu de bloquer l'écran si une
-- lecture longue est en cours ; elle se rejoue alors telle quelle. Aucune ligne n'est réécrite.
-- Retour : retour-245-droits-une-fois.sql.
begin;
set local lock_timeout = '4s';

-- Garde : les politiques de lecture sont celles pour lesquelles cette migration est écrite, ou celles qu'elle pose (rejeu). Une autre
-- écriture veut dire qu'une migration les a changées entre-temps : on s'arrête au lieu de défaire son travail.
do $$
declare
  tables text[] := array['abonnements_push', 'agent_apprentissages', 'agent_arrets', 'agent_brouillons', 'agent_cartes', 'agent_conversations', 'agent_fichiers', 'agent_memoire', 'agent_memoire_journal', 'agent_messages', 'agent_reponses_non_vues', 'ameliorations', 'assistant_journal', 'assistant_retouches', 'bandeaux_site', 'banque_categories', 'banque_comptes', 'banque_contreparties', 'banque_depenses', 'banque_imports', 'banque_mouvements', 'banque_questions', 'banque_rapprochements', 'catalogue', 'champs_definitions', 'clients', 'corbeille', 'demandes_site', 'documents', 'documents_historique', 'documents_nets', 'dossiers', 'dossiers_resume', 'entites', 'fiduciaire_factures', 'fiduciaire_releves', 'hotels_lieux', 'imports', 'imports_correspondances', 'imports_lignes', 'journal', 'liaisons_ferry', 'lieux_geo', 'membres', 'mise_en_route_etapes', 'notifications_envois', 'options_journal', 'organisations', 'paie_employes', 'paie_fiches', 'paiements', 'partages_clients', 'partenaires', 'partenaires_acces', 'partenaires_prives', 'pieces_jointes', 'prestations', 'prestations_nets', 'profils', 'rappels_suivi', 'reglages', 'reglages_historique', 'reservations', 'reservations_nets', 'roles', 'sites', 'taches', 'temps_trajets', 'trajets', 'trajets_nets', 'trajets_ors', 'whatsapp_attributions', 'whatsapp_brouillons', 'whatsapp_compte_entites', 'whatsapp_comptes', 'whatsapp_conversations', 'whatsapp_evenements_ignores', 'whatsapp_messages', 'whatsapp_notes', 'whatsapp_propositions', 'whatsapp_reglages'];
  vu text;
begin
  if to_regprocedure('public.whatsapp_lit(uuid,uuid)') is null or to_regprocedure('public.banque_peut(uuid,text)') is null or to_regprocedure('public.permissions_dans(uuid)') is null
     or to_regclass('public.whatsapp_comptes') is null or to_regprocedure('public.whatsapp_fuseau(uuid)') is null then
    raise exception 'Migration 245 : les migrations 146, 160, 200, 233 et 234 doivent être en place.';
  end if;
  vu := (select left(md5(string_agg(p.tablename || '/' || p.policyname || ':' || regexp_replace(p.qual, '\s+', ' ', 'g'), E'\n' order by p.tablename collate "C", p.policyname collate "C")), 20)
    from pg_policies p where p.schemaname = 'public' and p.cmd in ('SELECT', 'ALL') and p.tablename = any (tables));
  if vu is distinct from '35d8c3482a81fe56518d' and vu is distinct from 'c4fbeb062615f6b59627' then
    raise exception 'Migration 245 : les politiques de lecture ont changé depuis son écriture (empreinte %). Régénérer la migration, ne rien forcer.', vu;
  end if;
end $$;

-- Les entreprises où la personne a la permission « p ».
create or replace function entites_avec(p text) returns uuid[]
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(array_agg(e.id), '{}') from entites e where e.organisation_id = mon_organisation() and a_permission(e.id, p)
$$;

-- Celles où elle voit tous les dossiers (portée « toute » ou administration).
create or replace function entites_voit_tout() returns uuid[]
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(array_agg(e.id), '{}') from entites e where e.organisation_id = mon_organisation() and voit_tout(e.id)
$$;

-- Celles dont elle est membre.
create or replace function entites_membre() returns uuid[]
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(array_agg(e.id), '{}') from entites e where e.organisation_id = mon_organisation() and est_membre(e.id)
$$;

-- Celles qu'elle administre.
create or replace function entites_administrees() returns uuid[]
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(array_agg(e.id), '{}') from entites e where e.organisation_id = mon_organisation() and admin_de(e.id)
$$;

-- Celles dont elle a le droit « p » de la Banque (option de l'organisation comprise).
create or replace function entites_banque(p text) returns uuid[]
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(array_agg(e.id), '{}') from entites e where e.organisation_id = mon_organisation() and banque_peut(e.id, p)
$$;

-- Toutes les entreprises de son organisation (une conversation WhatsApp rangée dans l'une d'elles se lit avec la boîte de l'organisation).
create or replace function entites_organisation() returns uuid[]
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(array_agg(e.id), '{}') from entites e where e.organisation_id = mon_organisation()
$$;

-- Son organisation si elle lit la boîte WhatsApp, sinon rien. whatsapp_lit ne dit oui que pour l'organisation de la personne.
create or replace function whatsapp_organisation_lue() returns uuid
language sql stable security definer set search_path = public, pg_temp as $$
  select o.id from (select mon_organisation() as id) o where whatsapp_lit(null, o.id)
$$;

-- Appelées par les politiques sous le compte connecté ; elles ne disent à chacun que ses propres droits.
revoke all on function entites_avec(text), entites_voit_tout(), entites_membre(), entites_administrees(), entites_banque(text), entites_organisation(), whatsapp_organisation_lue() from public, anon;
grant execute on function entites_avec(text), entites_voit_tout(), entites_membre(), entites_administrees(), entites_banque(text), entites_organisation(), whatsapp_organisation_lue() to authenticated;

alter policy "voir ses abonnements" on abonnements_push using (user_id = (select auth.uid()));

alter policy "lire les apprentissages de l'agent" on agent_apprentissages using (((entite_id = any ((select entites_avec('dossiers.ecrire'))::uuid[])) and (entite_id = any ((select entites_avec('partenaires.lire'))::uuid[]))) or (entite_id = any ((select entites_avec('journal.voir'))::uuid[])));

alter policy "arret a soi" on agent_arrets using (demande_par = (select auth.uid()));

alter policy "brouillon a soi" on agent_brouillons using (user_id = (select auth.uid()));

alter policy "lire mes cartes" on agent_cartes using (exists (select 1 from agent_conversations a where a.id = agent_cartes.conversation_id and a.entite_id = any ((select entites_avec('dossiers.ecrire'))::uuid[]) and (a.user_id = (select auth.uid()) or (a.entite_id = any ((select entites_avec('reglages.ecrire'))::uuid[]) and a.entite_id = any ((select entites_voit_tout())::uuid[])))));

alter policy "lire les conversations de l'assistant" on agent_conversations using ((entite_id = any ((select entites_avec('dossiers.ecrire'))::uuid[])) and ((user_id = (select auth.uid())) or (entite_id = any ((select entites_avec('reglages.ecrire'))::uuid[]) and entite_id = any ((select entites_voit_tout())::uuid[]))));

alter policy "lire mes fichiers" on agent_fichiers using (exists (select 1 from agent_conversations a where a.id = agent_fichiers.conversation_id and a.entite_id = any ((select entites_avec('dossiers.ecrire'))::uuid[]) and (a.user_id = (select auth.uid()) or (a.entite_id = any ((select entites_avec('reglages.ecrire'))::uuid[]) and a.entite_id = any ((select entites_voit_tout())::uuid[])))));

alter policy "lire la mémoire de l'assistant" on agent_memoire using (entite_id = any ((select entites_avec('reglages.ecrire'))::uuid[]));

alter policy "lire le journal de la mémoire" on agent_memoire_journal using (entite_id = any ((select entites_avec('reglages.ecrire'))::uuid[]));

alter policy "lire mes messages" on agent_messages using (exists (select 1 from agent_conversations a where a.id = agent_messages.conversation_id and a.entite_id = any ((select entites_avec('dossiers.ecrire'))::uuid[]) and (a.user_id = (select auth.uid()) or (a.entite_id = any ((select entites_avec('reglages.ecrire'))::uuid[]) and a.entite_id = any ((select entites_voit_tout())::uuid[])))));

alter policy "pastille a soi" on agent_reponses_non_vues using (user_id = (select auth.uid()));

alter policy "lire les demandes d'amélioration" on ameliorations using (entite_id = any ((select entites_avec('reglages.ecrire'))::uuid[]));

alter policy "lire le journal de l'assistant" on assistant_journal using ((user_id = (select auth.uid())) or (entite_id = any ((select entites_avec('journal.voir'))::uuid[])));

alter policy "lire les retouches de l'assistant" on assistant_retouches using ((user_id = (select auth.uid())) or (entite_id = any ((select entites_avec('journal.voir'))::uuid[])));

alter policy "lire les bandeaux" on bandeaux_site using (entite_id = any ((select entites_avec('dossiers.lire'))::uuid[]));

alter policy "banque : lire les catégories" on banque_categories using (organisation_id = (select mon_organisation()) and (select cardinality(entites_banque('banque.voir')) > 0));

alter policy "banque : lire les comptes" on banque_comptes using (entite_id = any ((select entites_banque('banque.voir'))::uuid[]));

alter policy "banque : lire les contreparties" on banque_contreparties using (organisation_id = (select mon_organisation()) and (select cardinality(entites_banque('banque.voir')) > 0));

alter policy "banque : lire les dépenses" on banque_depenses using (entite_id = any ((select entites_banque('banque.voir'))::uuid[]));

alter policy "banque : lire les imports" on banque_imports using (entite_id = any ((select entites_banque('banque.voir'))::uuid[]));

alter policy "banque : lire les mouvements" on banque_mouvements using (entite_id = any ((select entites_banque('banque.voir'))::uuid[]));

alter policy "banque : lire les questions" on banque_questions using ((entite_id = any ((select entites_banque('banque.rapprocher'))::uuid[])) and (entite_id = any ((select entites_avec('finances.voir'))::uuid[])));

alter policy "banque : lire les rapprochements" on banque_rapprochements using (entite_id = any ((select entites_banque('banque.voir'))::uuid[]));
alter policy "banque : salaires, rapprochements" on banque_rapprochements using ((not (mouvement_id in (select banque_mouvements_masques()))) and (((cible <> 'salaire') and (categorie <> 'salaires')) or (entite_id = any ((select entites_avec('salaires.voir'))::uuid[]))) and ((cible <> 'depense') or (cible_id is null) or (not (cible_id in (select banque_depenses_masquees())))));

alter policy "lire le catalogue" on catalogue using (entite_id = any ((select entites_membre())::uuid[]));
alter policy "modifier le catalogue" on catalogue using (entite_id = any ((select entites_avec('catalogue.ecrire'))::uuid[]));

alter policy "lire les champs de son organisation" on champs_definitions using (organisation_id = (select mon_organisation()));

alter policy "lire les clients" on clients using ((entite_id = any ((select entites_avec('clients.lire'))::uuid[])) and ((entite_id = any ((select entites_voit_tout())::uuid[])) or (cree_par = (select auth.uid())) or (exists (select 1 from dossiers d where (d.client_id = clients.id)))));

alter policy "lire la corbeille" on corbeille using (entite_id = any ((select entites_avec('dossiers.supprimer'))::uuid[]));

alter policy "lire les demandes du site" on demandes_site using (entite_id = any ((select entites_avec('dossiers.lire'))::uuid[]) and entite_id = any ((select entites_voit_tout())::uuid[]) and not (entite_id = any ((select entites_avec('vouchers.seul'))::uuid[])));

alter policy "lire les documents" on documents using ((entite_id = any ((select entites_avec('finances.voir'))::uuid[])) and (exists (select 1 from dossiers d where (d.id = documents.dossier_id))));

alter policy "lire l'historique des documents" on documents_historique using ((entite_id = any ((select entites_avec('finances.voir'))::uuid[])) and (entite_id = any ((select entites_avec('documents.ecrire'))::uuid[])));

alter policy "lire les nets des documents" on documents_nets using ((entite_id = any ((select entites_avec('partenaires.nets'))::uuid[])) and (entite_id = any ((select entites_avec('finances.voir'))::uuid[])));
alter policy "modifier les nets des documents" on documents_nets using ((entite_id = any ((select entites_avec('partenaires.nets'))::uuid[])) and (entite_id = any ((select entites_avec('documents.ecrire'))::uuid[])));

alter policy "lire les dossiers" on dossiers using ((entite_id = any ((select entites_avec('dossiers.lire'))::uuid[])) and ((entite_id = any ((select entites_voit_tout())::uuid[])) or (responsable_id = (select auth.uid())) or (cree_par = (select auth.uid()))));

alter policy "lire les résumés" on dossiers_resume using ((entite_id = any ((select entites_avec('finances.voir'))::uuid[])) and (exists (select 1 from dossiers d where (d.id = dossiers_resume.dossier_id))));

alter policy "gérer les entreprises" on entites using ((select est_super_admin()) and (organisation_id = (select mon_organisation())));
alter policy "voir ses entreprises" on entites using (id = any ((select entites_membre())::uuid[]));

alter policy "lire les factures fiduciaire" on fiduciaire_factures using ((entite_id = any ((select entites_avec('fiduciaire.preparer'))::uuid[])) and fiduciaire_voit(entite_id, (select r.dossier_id from reservations r where (r.id = fiduciaire_factures.reservation_id))));

alter policy "lire les releves fiduciaire" on fiduciaire_releves using (entite_id = any ((select entites_avec('fiduciaire.gerer'))::uuid[]) and entite_id = any ((select entites_avec('partenaires.nets'))::uuid[]) and entite_id = any ((select entites_voit_tout())::uuid[]));

alter policy "lire les hôtels situés" on hotels_lieux using (entite_id = any ((select entites_avec('partenaires.lire'))::uuid[]));

alter policy "lire les imports" on imports using (case when objet = 'clients' then entite_id = any ((select entites_avec('clients.lire'))::uuid[]) else entite_id = any ((select entites_avec('partenaires.lire'))::uuid[]) end);

alter policy "lire les correspondances" on imports_correspondances using (organisation_id = (select mon_organisation()));

alter policy "lire les lignes d'import" on imports_lignes using (case when objet = 'clients' then entite_id = any ((select entites_avec('clients.lire'))::uuid[]) else entite_id = any ((select entites_avec('partenaires.lire'))::uuid[]) end and (objet <> 'tarifs' or entite_id = any ((select entites_avec('partenaires.nets'))::uuid[])));

alter policy "lire le journal" on journal using (((entite_id is not null) and (entite_id = any ((select entites_avec('journal.voir'))::uuid[])) and ((table_name <> 'reservations_nets') or (entite_id = any ((select entites_avec('partenaires.nets'))::uuid[])))) or ((entite_id is null) and (organisation_id = (select mon_organisation())) and (select est_super_admin())));

alter policy "lire les liaisons de ferry" on liaisons_ferry using (entite_id = any ((select entites_avec('partenaires.lire'))::uuid[]));

alter policy "lire les lieux situés" on lieux_geo using (entite_id = any ((select entites_avec('partenaires.lire'))::uuid[]));

alter policy "gérer les accès" on membres using (entite_id = any ((select entites_administrees())::uuid[]));
alter policy "voir ses accès" on membres using ((user_id = (select auth.uid())) or (entite_id = any ((select entites_administrees())::uuid[])));

alter policy "mise en route : administrateur et éditeur" on mise_en_route_etapes using (((select est_super_admin()) and (organisation_id = (select mon_organisation()))) or (select est_plateforme()));

alter policy "envois lus par l'editeur" on notifications_envois using ((select est_plateforme()));

alter policy "l'éditeur lit le journal des options" on options_journal using ((select est_plateforme()));

alter policy "voir son organisation" on organisations using ((id = (select mon_organisation())) or (select est_plateforme()));

alter policy "lire les salariés" on paie_employes using (entite_id = any ((select entites_avec('salaires.voir'))::uuid[]));

alter policy "lire les fiches de salaire" on paie_fiches using (entite_id = any ((select entites_avec('salaires.voir'))::uuid[]));

alter policy "lire les paiements" on paiements using ((entite_id = any ((select entites_avec('finances.voir'))::uuid[])) and (exists (select 1 from dossiers d where (d.id = paiements.dossier_id))));

alter policy "voir les partages" on partages_clients using (organisation_id = (select mon_organisation()));

alter policy "lire les partenaires" on partenaires using (entite_id = any ((select entites_avec('partenaires.lire'))::uuid[]));
alter policy "modifier les partenaires" on partenaires using (entite_id = any ((select entites_avec('partenaires.ecrire'))::uuid[]));

alter policy "lire les accès partenaires" on partenaires_acces using ((user_id = (select auth.uid())) or (exists (select 1 from partenaires p where ((p.id = partenaires_acces.partenaire_id) and (p.entite_id = any ((select entites_administrees())::uuid[]))))));

alter policy "lire les données privées des partenaires" on partenaires_prives using (entite_id = any ((select entites_avec('partenaires.nets'))::uuid[]));
alter policy "modifier les données privées des partenaires" on partenaires_prives using ((entite_id = any ((select entites_avec('partenaires.nets'))::uuid[])) and (entite_id = any ((select entites_avec('partenaires.ecrire'))::uuid[])));

alter policy "lire les pièces jointes" on pieces_jointes using ((entite_id = any ((select entites_avec('dossiers.lire'))::uuid[])) and (exists (select 1 from dossiers d where (d.id = pieces_jointes.dossier_id))));

alter policy "lire les prestations" on prestations using (entite_id = any ((select entites_avec('partenaires.lire'))::uuid[]));
alter policy "modifier les prestations" on prestations using (entite_id = any ((select entites_avec('partenaires.ecrire'))::uuid[]));

alter policy "lire les nets des prestations" on prestations_nets using (entite_id = any ((select entites_avec('partenaires.nets'))::uuid[]));
alter policy "modifier les nets des prestations" on prestations_nets using ((entite_id = any ((select entites_avec('partenaires.nets'))::uuid[])) and (entite_id = any ((select entites_avec('partenaires.ecrire'))::uuid[])));

alter policy "voir son profil" on profils using ((user_id = (select auth.uid())) or ((select est_super_admin()) and (organisation_id = (select mon_organisation()))));

alter policy "lire le suivi des rappels" on rappels_suivi using ((organisation_id = (select mon_organisation())) and ((select est_super_admin()) or (exists (select 1 from ((membres m join roles r on ((r.id = m.role_id))) join profils p on ((p.user_id = m.user_id))) where ((m.user_id = (select auth.uid())) and p.actif and ('reglages.ecrire' = any (r.permissions)))))));

alter policy "lire les réglages" on reglages using (entite_id = any ((select entites_membre())::uuid[]));
alter policy "modifier les réglages" on reglages using (entite_id = any ((select entites_avec('reglages.ecrire'))::uuid[]));

alter policy "lire l'historique des réglages" on reglages_historique using (entite_id = any ((select entites_avec('reglages.ecrire'))::uuid[]));

alter policy "lire les réservations" on reservations using ((entite_id = any ((select entites_avec('dossiers.lire'))::uuid[])) and (exists (select 1 from dossiers d where (d.id = reservations.dossier_id))));

alter policy "lire les nets des réservations" on reservations_nets using ((entite_id = any ((select entites_avec('partenaires.nets'))::uuid[])) and (exists (select 1 from reservations r where (r.id = reservations_nets.reservation_id))));
alter policy "modifier les nets des réservations" on reservations_nets using ((entite_id = any ((select entites_avec('partenaires.nets'))::uuid[])) and (entite_id = any ((select entites_avec('dossiers.ecrire'))::uuid[])) and (exists (select 1 from reservations r where (r.id = reservations_nets.reservation_id))));

alter policy "gérer les rôles" on roles using (entite_id = any ((select entites_administrees())::uuid[]));
alter policy "voir les rôles" on roles using (entite_id = any ((select entites_membre())::uuid[]));

alter policy "sites de son organisation" on sites using ((select est_super_admin()) and (organisation_id = (select mon_organisation())));

alter policy "lire les tâches" on taches using ((entite_id = any ((select entites_membre())::uuid[])) and ((assignee_id = (select auth.uid())) or (((entite_id = any ((select entites_voit_tout())::uuid[])) or (assignee_id = (select auth.uid())) or (cree_par = (select auth.uid()))) and ((dossier_id is null) or (exists (select 1 from dossiers d where (d.id = taches.dossier_id)))))));

alter policy "lire les temps de trajet" on temps_trajets using (entite_id = any ((select entites_avec('partenaires.lire'))::uuid[]));

alter policy "lire les trajets" on trajets using (entite_id = any ((select entites_avec('partenaires.lire'))::uuid[]));
alter policy "modifier les trajets" on trajets using (entite_id = any ((select entites_avec('partenaires.ecrire'))::uuid[]));

alter policy "lire les nets des trajets" on trajets_nets using (entite_id = any ((select entites_avec('partenaires.nets'))::uuid[]));
alter policy "modifier les nets des trajets" on trajets_nets using ((entite_id = any ((select entites_avec('partenaires.nets'))::uuid[])) and (entite_id = any ((select entites_avec('partenaires.ecrire'))::uuid[])));

alter policy "lire les trajets ORS" on trajets_ors using (entite_id = any ((select entites_avec('partenaires.lire'))::uuid[]));

alter policy "lire le journal des attributions WhatsApp" on whatsapp_attributions using (exists (select 1 from whatsapp_conversations c where ((c.id = whatsapp_attributions.conversation_id) and (c.organisation_id = (select whatsapp_organisation_lue()) and (c.entite_id is null or c.entite_id = any ((select entites_organisation())::uuid[]))))));

alter policy "lire ses brouillons WhatsApp" on whatsapp_brouillons using ((user_id = (select auth.uid())) and (exists (select 1 from whatsapp_conversations c where ((c.id = whatsapp_brouillons.conversation_id) and (c.organisation_id = (select whatsapp_organisation_lue()) and (c.entite_id is null or c.entite_id = any ((select entites_organisation())::uuid[])))))));

alter policy "lire les entreprises du numéro" on whatsapp_compte_entites using (exists (select 1 from whatsapp_comptes c where ((c.id = whatsapp_compte_entites.compte_id) and ((select est_plateforme()) or c.organisation_id = (select whatsapp_organisation_lue())))));

alter policy "lire son compte WhatsApp" on whatsapp_comptes using ((select est_plateforme()) or organisation_id = (select whatsapp_organisation_lue()));

alter policy "lire les conversations WhatsApp" on whatsapp_conversations using (organisation_id = (select whatsapp_organisation_lue()) and (entite_id is null or entite_id = any ((select entites_organisation())::uuid[])));

alter policy "éditeur : événements ignorés" on whatsapp_evenements_ignores using ((select est_plateforme()));

alter policy "lire les messages WhatsApp" on whatsapp_messages using (exists (select 1 from whatsapp_conversations c where ((c.id = whatsapp_messages.conversation_id) and (c.organisation_id = (select whatsapp_organisation_lue()) and (c.entite_id is null or c.entite_id = any ((select entites_organisation())::uuid[]))))));

alter policy "lire les notes WhatsApp" on whatsapp_notes using (exists (select 1 from whatsapp_conversations c where ((c.id = whatsapp_notes.conversation_id) and (c.organisation_id = whatsapp_notes.organisation_id) and (c.organisation_id = (select whatsapp_organisation_lue()) and (c.entite_id is null or c.entite_id = any ((select entites_organisation())::uuid[]))))));

alter policy "lire les propositions WhatsApp" on whatsapp_propositions using (exists (select 1 from whatsapp_conversations c where ((c.id = whatsapp_propositions.conversation_id) and (c.organisation_id = (select whatsapp_organisation_lue()) and (c.entite_id is null or c.entite_id = any ((select entites_organisation())::uuid[]))))));

alter policy "lire les réglages WhatsApp" on whatsapp_reglages using (organisation_id = (select whatsapp_organisation_lue()));

commit;
