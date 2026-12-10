-- Gestion : migration 320 (écrite le 02.12.2026 sous le numéro 245, jamais appliquée, reprise sur la base du 10.12.2026), les droits de lecture se calculent une fois par requête et non à chaque ligne.
--
-- Pourquoi. Les politiques de lecture appelaient a_permission(entite_id, …), voit_tout, est_membre, whatsapp_lit… sur chaque ligne de la
-- table, et chaque appel relit profils, membres, roles et entites. Relevé en production le 02.12.2026 (36 jours de pg_stat_statements) :
-- 99 500 secondes de calcul pour les lectures de l'écran, 2,2 s en moyenne pour compter quelques centaines de trajets, 104 millions de
-- balayages de la table profils. Et les lignes des autres agences étaient payées aussi : sans condition utilisable par un index, la base essayait le
-- droit sur toutes les lignes de toutes les organisations. Avec 20 agences la lecture dépassait les 8 s que l'API accorde.
--
-- Comment. Sept fonctions rendent la liste des entreprises permises à la personne connectée (ou son organisation). Dans la politique, elles
-- sont dans un (select …) : Postgres les évalue une seule fois par requête, puis compare entite_id à la liste, par l'index quand il sert.
--
-- Qui voit quoi ne change pas. Les listes disent la même chose que a_permission, voit_tout, est_membre, admin_de, banque_peut et whatsapp_lit, qui ne disent
-- jamais oui hors de l'organisation de la personne (admin_de exige entites.organisation_id = mon_organisation() ; l'autre branche exige
-- profils.actif et profils.organisation_id = organisation_de(e)). Elles sont écrites en une requête, sans appeler ces fonctions entreprise par
-- entreprise : le temps réel relit chaque ligne changée par sa clé et paie la liste à chaque fois (relecture R440-02). Le prix : la règle est
-- écrite deux fois. verif-droits-une-fois.mjs compare les deux sur la base finale, pour chaque profil, chaque entreprise et chaque permission :
-- changer permissions_dans, voit_tout, est_membre, admin_de ou banque_peut sans changer la liste fait échouer la CI. Il compare aussi, ligne à
-- ligne et pour chaque profil, ce que rend chaque table avant et après cette migration.
--
-- Messages, propositions, notes, brouillons et attributions WhatsApp, messages, cartes et fichiers de l'Assistant ne répètent plus la règle de
-- leur conversation : pouvoir la lire suffit, sa propre politique la porte (comme un document suit son dossier).
--
-- Les politiques posées depuis la 245 d'origine (comptabilité 261, annulations et montants gardés 265 à 267, procédures 310) sont converties
-- avec les autres. Les réponses de la comptabilité appelaient comptabilite_fiche_visible à chaque ligne, et chaque appel refaisait quatre
-- lectures : la même règle est écrite dans la politique, les droits des tables visées se calculent une fois (200 réponses : 125 ms avant,
-- 1,5 ms après, sur Mac). La fonction reste, pour les écritures : qui la change change aussi ces deux politiques, verif-droits-une-fois.mjs
-- compare les deux.
--
-- Seule la condition de lecture (USING des politiques SELECT et ALL) change. Les politiques d'écriture gardent leur forme : elles jugent la
-- ligne écrite, une à la fois. Les WITH CHECK écrits restent tels quels.
--
-- ALTER POLICY verrouille chaque table en exclusif et garde tous les verrous jusqu'à la fin : l'écran attend pendant ce temps. La migration
-- elle-même prend moins de 0,2 s, quel que soit le nombre d'agences. lock_timeout vaut pour chaque attente : à 1 s, une lecture longue en cours
-- fait échouer la migration au lieu de bloquer l'écran, elle se rejoue alors telle quelle. À poser quand personne ne travaille.
-- Aucune ligne n'est réécrite.
-- La garde refuse si une politique de lecture visée, ou une fonction de droit recopiée, a changé depuis l'écriture.
-- Retour : retour-320-droits-une-fois.sql.
begin;
set local lock_timeout = '1s';

-- Garde : les politiques de lecture sont celles pour lesquelles cette migration est écrite, ou celles qu'elle pose (rejeu). Une autre
-- écriture veut dire qu'une migration les a changées entre-temps : on s'arrête au lieu de défaire son travail.
do $$
declare
  tables text[] := array['abonnements_push', 'agent_apprentissages', 'agent_arrets', 'agent_brouillons', 'agent_cartes', 'agent_conversations', 'agent_fichiers', 'agent_memoire', 'agent_memoire_journal', 'agent_messages', 'agent_procedures', 'agent_reponses_non_vues', 'ameliorations', 'assistant_journal', 'assistant_retouches', 'bandeaux_site', 'banque_categories', 'banque_comptes', 'banque_contreparties', 'banque_depenses', 'banque_imports', 'banque_mouvements', 'banque_questions', 'banque_rapprochements', 'catalogue', 'champs_definitions', 'clients', 'comptabilite_reponses', 'corbeille', 'demandes_site', 'documents', 'documents_historique', 'documents_nets', 'dossier_annulations', 'dossier_annulations_documents', 'dossiers', 'dossiers_gardes', 'dossiers_resume', 'entites', 'fiduciaire_factures', 'fiduciaire_releves', 'hotels_lieux', 'imports', 'imports_correspondances', 'imports_lignes', 'journal', 'liaisons_ferry', 'lieux_geo', 'membres', 'mise_en_route_etapes', 'notifications_envois', 'options_journal', 'organisations', 'paie_employes', 'paie_fiches', 'paiements', 'paiements_retires', 'partages_clients', 'partenaires', 'partenaires_acces', 'partenaires_prives', 'pieces_jointes', 'prestations', 'prestations_nets', 'profils', 'rappels_suivi', 'reglages', 'reglages_historique', 'reservations', 'reservations_nets', 'roles', 'sites', 'taches', 'temps_trajets', 'trajets', 'trajets_nets', 'trajets_ors', 'whatsapp_attributions', 'whatsapp_brouillons', 'whatsapp_compte_entites', 'whatsapp_comptes', 'whatsapp_conversations', 'whatsapp_evenements_ignores', 'whatsapp_messages', 'whatsapp_notes', 'whatsapp_propositions', 'whatsapp_reglages'];
  vu text;
begin
  if to_regprocedure('public.whatsapp_lit(uuid,uuid)') is null or to_regprocedure('public.banque_peut(uuid,text)') is null or to_regprocedure('public.permissions_dans(uuid)') is null
     or to_regclass('public.whatsapp_comptes') is null or to_regprocedure('public.whatsapp_fuseau(uuid)') is null or to_regprocedure('public.agent_conversations_fermees()') is null
     or to_regclass('public.comptabilite_reponses') is null or to_regclass('public.paiements_retires') is null or to_regclass('public.agent_procedures') is null then
    raise exception 'Migration 320 : les migrations jusqu''à la 310 doivent être en place.';
  end if;
  vu := (select left(md5(string_agg(p.tablename || '/' || p.policyname || ':' || regexp_replace(p.qual, '\s+', ' ', 'g'), E'\n' order by p.tablename collate "C", p.policyname collate "C")), 20)
    from pg_policies p where p.schemaname = 'public' and p.cmd in ('SELECT', 'ALL') and p.tablename = any (tables));
  if vu is distinct from 'f05f11d9aad6ad29a25b' and vu is distinct from '34b3509f32de135f79bf' then
    raise exception 'Migration 320 : les politiques de lecture ont changé depuis son écriture (empreinte %). Régénérer la migration, ne rien forcer.', vu;
  end if;
  -- Les fonctions dont les listes et les politiques recopient la règle (relecture D440-03) : durcie depuis, la copie ne le saurait pas.
  -- Celles que les listes appellent (mon_organisation, est_super_admin, option_active, toutes_permissions) n'y sont pas : elles en héritent.
  vu := (select left(md5(string_agg(p.proname || '(' || oidvectortypes(p.proargtypes) || '):' || regexp_replace(p.prosrc, '\s+', ' ', 'g'), E'\n' order by p.proname collate "C", oidvectortypes(p.proargtypes) collate "C")), 20)
    from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = any (array['a_permission', 'admin_de', 'agent_ma_conversation', 'agent_voit_equipe', 'banque_peut',
      'comptabilite_fiche_visible', 'est_membre', 'fiduciaire_releve_voit', 'lit_demandes_site', 'permissions_dans', 'voit_tout', 'whatsapp_compte_visible', 'whatsapp_lit', 'whatsapp_peut']));
  if vu is distinct from '5b9ea9bbba6c65355129' then
    raise exception 'Migration 320 : une fonction de droit recopiée a changé depuis son écriture (empreinte %). Reprendre ce changement dans les listes, ne rien forcer.', vu;
  end if;
end $$;

-- Un NULL dans les permissions d'un rôle rendrait « la permission n'y est pas » inconnu pour les fonctions et vrai pour les listes : les demandes
-- du site s'ouvriraient à ce rôle (relecture D440-02). L'écran n'en écrit pas (migration 256) ; la base le refuse maintenant aussi à une ligne
-- écrite déclencheurs coupés. Aucun rôle n'en portait en production le 10.12.2026.
alter table roles drop constraint if exists roles_permissions_sans_null;
alter table roles add constraint roles_permissions_sans_null check (array_position(permissions, null) is null);

-- Les entreprises où la personne a la permission « p » (même règle que permissions_dans : administration, rôle « tous droits », rôle).
create or replace function entites_avec(p text) returns uuid[]
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(array_agg(e.id), '{}') from entites e
  where e.organisation_id = (select mon_organisation())
    and case when (select est_super_admin()) then p = any (toutes_permissions())
      else exists (select 1 from membres m join roles r on r.id = m.role_id where m.user_id = (select auth.uid()) and m.entite_id = e.id
        and p = any (case when r.tous_droits then toutes_permissions() else r.permissions end)) end
$$;

-- Celles où elle voit tous les dossiers (même règle que voit_tout : administration ou portée « toute »).
create or replace function entites_voit_tout() returns uuid[]
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(array_agg(e.id), '{}') from entites e
  where e.organisation_id = (select mon_organisation())
    and ((select est_super_admin()) or exists (select 1 from membres m join roles r on r.id = m.role_id
      where m.user_id = (select auth.uid()) and m.entite_id = e.id and r.portee = 'toute'))
$$;

-- Celles dont elle est membre (même règle que est_membre).
create or replace function entites_membre() returns uuid[]
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(array_agg(e.id), '{}') from entites e
  where e.organisation_id = (select mon_organisation())
    and ((select est_super_admin()) or exists (select 1 from membres m where m.user_id = (select auth.uid()) and m.entite_id = e.id))
$$;

-- Celles qu'elle administre (même règle que admin_de).
create or replace function entites_administrees() returns uuid[]
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(array_agg(e.id), '{}') from entites e
  where e.organisation_id = (select mon_organisation()) and (select est_super_admin())
$$;

-- Celles dont elle a le droit « p » de la Banque, option de l'organisation comprise (même règle que banque_peut).
create or replace function entites_banque(p text) returns uuid[]
language sql stable security definer set search_path = public, pg_temp as $$
  select case when p in ('banque.voir', 'banque.rapprocher', 'banque.regler') and option_active(mon_organisation(), 'banque') then entites_avec(p) else '{}' end
$$;

-- Son organisation si elle lit la boîte WhatsApp, sinon rien (même règle que whatsapp_lit et whatsapp_peut, qui ne disent oui que pour
-- l'organisation de la personne : option active, une entreprise du numéro où elle a « whatsapp.lire », et un rôle « tous droits » ne compte
-- qu'avec la portée « toute »).
create or replace function whatsapp_organisation_lue() returns uuid
language sql stable security definer set search_path = public, pg_temp as $$
  select o.id from organisations o
  where o.id = (select mon_organisation()) and 'whatsapp' = any (o.options) and exists (
    select 1 from entites x
    where x.organisation_id = o.id
      and ((select est_super_admin()) or exists (select 1 from membres m join roles r on r.id = m.role_id where m.user_id = (select auth.uid()) and m.entite_id = x.id
        and case when coalesce(r.tous_droits, false) then r.portee = 'toute' else 'whatsapp.lire' = any (r.permissions) end))
      and est_entite_whatsapp(x.id))
$$;

-- Toutes les entreprises de l'organisation, pour qui lit sa boîte WhatsApp : une conversation rangée dans l'une d'elles se lit avec la boîte.
-- Un chauffeur ou un employé sans WhatsApp reçoit une liste vide (relecture R440-01), tout le monde quand l'option est coupée (D440-01).
create or replace function entites_organisation() returns uuid[]
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(array_agg(e.id), '{}') from entites e
  where e.organisation_id = (select mon_organisation()) and (select whatsapp_organisation_lue()) is not null
    and ((select est_super_admin()) or (select exists (select 1 from membres m join roles r on r.id = m.role_id join entites x on x.id = m.entite_id
      where m.user_id = (select auth.uid()) and x.organisation_id = (select mon_organisation()) and (coalesce(r.tous_droits, false) or 'whatsapp.lire' = any (r.permissions)))))
$$;

-- Appelées par les politiques sous le compte connecté ; elles ne disent à chacun que ses propres droits.
revoke all on function entites_avec(text), entites_voit_tout(), entites_membre(), entites_administrees(), entites_banque(text), entites_organisation(), whatsapp_organisation_lue() from public, anon;
grant execute on function entites_avec(text), entites_voit_tout(), entites_membre(), entites_administrees(), entites_banque(text), entites_organisation(), whatsapp_organisation_lue() to authenticated;

alter policy "voir ses abonnements" on abonnements_push using (user_id = (select auth.uid()));

alter policy "lire les apprentissages de l'agent" on agent_apprentissages using (((entite_id = any ((select entites_avec('dossiers.ecrire'))::uuid[])) and (entite_id = any ((select entites_avec('partenaires.lire'))::uuid[]))) or (entite_id = any ((select entites_avec('journal.voir'))::uuid[])));

alter policy "arret a soi" on agent_arrets using (demande_par = (select auth.uid()));

alter policy "brouillon a soi" on agent_brouillons using (user_id = (select auth.uid()));

alter policy "lire mes cartes" on agent_cartes using (exists (select 1 from agent_conversations a where a.id = agent_cartes.conversation_id));

alter policy "lire les conversations de l'assistant" on agent_conversations using ((entite_id = any ((select entites_avec('dossiers.ecrire'))::uuid[])) and ((user_id = (select auth.uid())) or (entite_id = any ((select entites_avec('reglages.ecrire'))::uuid[]) and entite_id = any ((select entites_voit_tout())::uuid[]))));

alter policy "lire mes fichiers" on agent_fichiers using (exists (select 1 from agent_conversations a where a.id = agent_fichiers.conversation_id));

alter policy "lire la mémoire de l'assistant" on agent_memoire using (entite_id = any ((select entites_avec('reglages.ecrire'))::uuid[]));

alter policy "lire le journal de la mémoire" on agent_memoire_journal using (entite_id = any ((select entites_avec('reglages.ecrire'))::uuid[]));

alter policy "lire mes messages" on agent_messages using (exists (select 1 from agent_conversations a where a.id = agent_messages.conversation_id));

alter policy "lire les procédures" on agent_procedures using ((entite_id = any ((select entites_avec('dossiers.ecrire'))::uuid[])) or (entite_id = any ((select entites_avec('reglages.ecrire'))::uuid[])));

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

alter policy "lire les réponses de la comptabilité" on comptabilite_reponses using ((case split_part(cle, ':', 1) when 'paiement' then exists (select 1 from paiements p where p.id = split_part(comptabilite_reponses.cle, ':', 2)::uuid and p.entite_id = comptabilite_reponses.entite_id) when 'facture' then exists (select 1 from fiduciaire_factures f where f.reservation_id = split_part(comptabilite_reponses.cle, ':', 2)::uuid and f.entite_id = comptabilite_reponses.entite_id) when 'part' then exists (select 1 from banque_rapprochements b where b.id = split_part(comptabilite_reponses.cle, ':', 2)::uuid and coalesce(b.cible_entite_id, b.entite_id) = comptabilite_reponses.entite_id) else exists (select 1 from reservations_nets n where n.id = split_part(comptabilite_reponses.cle, ':', 2)::uuid and n.entite_id = comptabilite_reponses.entite_id) end));
alter policy "répondre aux questions de la comptabilité" on comptabilite_reponses using ((entite_id = any ((select entites_avec('dossiers.ecrire'))::uuid[])) and (case split_part(cle, ':', 1) when 'paiement' then exists (select 1 from paiements p where p.id = split_part(comptabilite_reponses.cle, ':', 2)::uuid and p.entite_id = comptabilite_reponses.entite_id) when 'facture' then exists (select 1 from fiduciaire_factures f where f.reservation_id = split_part(comptabilite_reponses.cle, ':', 2)::uuid and f.entite_id = comptabilite_reponses.entite_id) when 'part' then exists (select 1 from banque_rapprochements b where b.id = split_part(comptabilite_reponses.cle, ':', 2)::uuid and coalesce(b.cible_entite_id, b.entite_id) = comptabilite_reponses.entite_id) else exists (select 1 from reservations_nets n where n.id = split_part(comptabilite_reponses.cle, ':', 2)::uuid and n.entite_id = comptabilite_reponses.entite_id) end));

alter policy "lire la corbeille" on corbeille using (entite_id = any ((select entites_avec('dossiers.supprimer'))::uuid[]));

alter policy "lire les demandes du site" on demandes_site using (entite_id = any ((select entites_avec('dossiers.lire'))::uuid[]) and entite_id = any ((select entites_voit_tout())::uuid[]) and not (entite_id = any ((select entites_avec('vouchers.seul'))::uuid[])));

alter policy "lire les documents" on documents using ((entite_id = any ((select entites_avec('finances.voir'))::uuid[])) and (exists (select 1 from dossiers d where (d.id = documents.dossier_id))));

alter policy "lire l'historique des documents" on documents_historique using ((entite_id = any ((select entites_avec('finances.voir'))::uuid[])) and (entite_id = any ((select entites_avec('documents.ecrire'))::uuid[])));

alter policy "lire les nets des documents" on documents_nets using ((entite_id = any ((select entites_avec('partenaires.nets'))::uuid[])) and (entite_id = any ((select entites_avec('finances.voir'))::uuid[])));
alter policy "modifier les nets des documents" on documents_nets using ((entite_id = any ((select entites_avec('partenaires.nets'))::uuid[])) and (entite_id = any ((select entites_avec('documents.ecrire'))::uuid[])));

alter policy "lire les dossiers" on dossiers using ((entite_id = any ((select entites_avec('dossiers.lire'))::uuid[])) and ((entite_id = any ((select entites_voit_tout())::uuid[])) or (responsable_id = (select auth.uid())) or (cree_par = (select auth.uid()))));

alter policy "lire les annulations" on dossier_annulations using ((entite_id = any ((select entites_avec('dossiers.lire'))::uuid[])) and (exists (select 1 from dossiers d where (d.id = dossier_annulations.dossier_id))));

alter policy "lire les documents d'avant" on dossier_annulations_documents using ((entite_id = any ((select entites_avec('finances.voir'))::uuid[])) and (exists (select 1 from dossiers d where (d.id = dossier_annulations_documents.dossier_id))));

alter policy "garder le reste d'un dossier" on dossiers_gardes using ((entite_id = any ((select entites_avec('paiements.ecrire'))::uuid[])) and (exists (select 1 from dossiers d where (d.id = dossiers_gardes.dossier_id))));
alter policy "lire les montants gardés" on dossiers_gardes using ((entite_id = any ((select entites_avec('finances.voir'))::uuid[])) and (exists (select 1 from dossiers d where (d.id = dossiers_gardes.dossier_id))));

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

alter policy "lire les paiements retirés" on paiements_retires using ((entite_id = any ((select entites_avec('finances.voir'))::uuid[])) and (exists (select 1 from dossiers d where (d.id = paiements_retires.dossier_id))));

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

alter policy "lire le journal des attributions WhatsApp" on whatsapp_attributions using (exists (select 1 from whatsapp_conversations c where ((c.id = whatsapp_attributions.conversation_id))));

alter policy "lire ses brouillons WhatsApp" on whatsapp_brouillons using ((user_id = (select auth.uid())) and (exists (select 1 from whatsapp_conversations c where ((c.id = whatsapp_brouillons.conversation_id)))));

alter policy "lire les entreprises du numéro" on whatsapp_compte_entites using (exists (select 1 from whatsapp_comptes c where ((c.id = whatsapp_compte_entites.compte_id) and ((select est_plateforme()) or c.organisation_id = (select whatsapp_organisation_lue())))));

alter policy "lire son compte WhatsApp" on whatsapp_comptes using ((select est_plateforme()) or organisation_id = (select whatsapp_organisation_lue()));

alter policy "lire les conversations WhatsApp" on whatsapp_conversations using (organisation_id = (select whatsapp_organisation_lue()) and (entite_id is null or entite_id = any ((select entites_organisation())::uuid[])));

alter policy "éditeur : événements ignorés" on whatsapp_evenements_ignores using ((select est_plateforme()));

alter policy "lire les messages WhatsApp" on whatsapp_messages using (exists (select 1 from whatsapp_conversations c where ((c.id = whatsapp_messages.conversation_id))));

alter policy "lire les notes WhatsApp" on whatsapp_notes using (exists (select 1 from whatsapp_conversations c where ((c.id = whatsapp_notes.conversation_id) and (c.organisation_id = whatsapp_notes.organisation_id))));

alter policy "lire les propositions WhatsApp" on whatsapp_propositions using (exists (select 1 from whatsapp_conversations c where ((c.id = whatsapp_propositions.conversation_id))));

alter policy "lire les réglages WhatsApp" on whatsapp_reglages using (organisation_id = (select whatsapp_organisation_lue()));

commit;
