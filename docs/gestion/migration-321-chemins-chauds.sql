-- Gestion : migration 321 (écrite le 02.12.2026 sous le numéro 246, jamais appliquée, reprise sur la base du 10.12.2026), les chemins chauds qui coûtaient plus cher à chaque agence ajoutée.
-- Demande la 320 (entites_avec, entites_voit_tout). Aucun résultat ne change : verif-droits-une-fois.mjs compare chaque fonction avant et
-- après, pour chaque profil ; verif-notifications-partenaire.mjs rejoue les cas des chauffeurs.
--
-- 1. Six fonctions qui essayaient un droit sur les lignes de toutes les organisations, ou refaisaient la même lecture :
--    clients_lies (à chaque ouverture de l'écran), assistant_journal_lignes, whatsapp_lit_chemin (chaque photo ou vocal ouvert relisait toutes
--    les conversations de la base), fiduciaire_a_preparer, partenaire_notifs_changements (toutes les cinq minutes : les courses de chaque
--    chauffeur étaient relues jusqu'à cinq fois dans le même passage, et la base croyait en trouver mille) et whatsapp_fuseau (message de nuit).
-- 2. Les index : clés étrangères sans index (une suppression relisait la table entière), entreprise des tables de nets (lecture par agence),
--    heure de réception des messages WhatsApp (la reprise de nuit relisait tous les messages de l'agence toutes les cinq minutes),
--    usage du journal de l'IA (réserver un appel lisait un mois de journal de toutes les agences, la ligne du quota verrouillée).
--
-- Les index et le verrou. « create index » bloque les écritures de sa table le temps de la construire ; « create index concurrently » ne
-- bloque rien mais refuse de tourner dans une transaction, donc dans une migration. Aux tailles du 10.12.2026 (la plus grosse table
-- pèse 15 Mo) toute la migration prend 0,04 s sur un Mac, à compter en production autour d'une seconde : les 39 index sont donc ici,
-- dans la transaction, avec lock_timeout.
-- Marche à suivre quand une de ces tables aura dépassé 500 000 lignes (ou pour une base déjà chargée) : AVANT cette migration, hors
-- transaction, une commande à la fois (psql sur la connexion directe, sans begin ni -1 ; le port du pooler en mode transaction ne convient pas),
--      create index concurrently if not exists <nom> on <table> (<colonnes>);
--    avec le nom et les colonnes écrits ici. Vérifier ensuite qu'aucun n'est resté invalide (un échec en laisse un, à supprimer puis refaire) :
--      select indexrelid::regclass from pg_index where not indisvalid;
--    La migration trouve alors l'index en place (« if not exists ») et ne bloque rien.
-- Retour : retour-321-chemins-chauds.sql.
begin;
set local lock_timeout = '1s';

do $$
begin
  if to_regprocedure('public.entites_avec(text)') is null or to_regprocedure('public.entites_voit_tout()') is null then
    raise exception 'Migration 321 : la migration 320 doit être en place.';
  end if;
end $$;

-- Garde (relecture L440-03) : ces quatre fonctions sont réécrites en entier. Le corps en place est celui d'avant la 321 ou le sien, sinon un
-- correctif posé depuis disparaîtrait sans un mot.
do $$
declare
  vu text;
begin
  select string_agg(p.proname, ', ' order by p.proname) into vu from pg_proc p join (values
    ('clients_lies', '02d9094a29c4736957eb', '541cad72d9d70e3d54f8'), ('assistant_journal_lignes', 'a73b274ee324da1168eb', '258f4e08445ccd6fe63f'),
    ('whatsapp_lit_chemin', 'a381ce3ae1bf0170f3e8', '29e38380c59f76dae33a'), ('whatsapp_fuseau', 'b5f2d3464e078b33aade', 'd0de976099e63b560deb')) v(nom, avant, apres) on v.nom = p.proname
  where p.pronamespace = 'public'::regnamespace and left(md5(regexp_replace(p.prosrc, '\s+', ' ', 'g')), 20) not in (v.avant, v.apres);
  if vu is not null then
    raise exception 'Migration 321 : % a changé depuis son écriture. Reprendre ce changement dans le fichier, ne rien forcer.', vu;
  end if;
end $$;

create or replace function clients_lies()
 RETURNS TABLE(id uuid, entite_id uuid, civilite text, prenom text, nom text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select distinct c.id, c.entite_id, c.civilite, c.prenom, c.nom
  from dossiers d join clients c on c.id = d.client_id
  where c.entite_id <> d.entite_id
    and d.entite_id = any ((select entites_avec('dossiers.lire'))::uuid[])
    and (d.entite_id = any ((select entites_voit_tout())::uuid[]) or d.responsable_id = (select auth.uid()) or d.cree_par = (select auth.uid()))
$function$;

create or replace function assistant_journal_lignes(p_entites uuid[], p_depuis timestamp with time zone)
 RETURNS TABLE(cree_le timestamp with time zone, user_id uuid, entite_id uuid, usage text, statut text, cout_estime_usd numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select j.cree_le, j.user_id, j.entite_id, j.usage, j.statut, case when (select quota_ia_voit_dollars()) then j.cout_estime_usd end
  from assistant_journal j
  where j.entite_id = any (p_entites) and j.cree_le >= p_depuis
    and (j.user_id = (select auth.uid()) or j.entite_id = any ((select entites_avec('journal.voir'))::uuid[]))
    and j.organisation_id = (select mon_organisation())
  order by j.cree_le
  limit 50000
$function$;

create or replace function whatsapp_lit_chemin(chemin text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (
    select 1 from whatsapp_conversations c
    -- Par la clé primaire. Le texte n'est converti que s'il a la forme d'un identifiant : un nom mal formé donne « non », jamais une erreur.
    where c.id = case when split_part(chemin, '/', 2) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then split_part(chemin, '/', 2)::uuid end
      and c.organisation_id::text = split_part(chemin, '/', 1)
      and whatsapp_lit(c.entite_id, c.organisation_id)
  )
$function$;

-- Le fuseau se vérifie à la conversion, comme dans notification_fin_silence : lire pg_timezone_names ouvre 600 fichiers (237 ms en production).
-- Un fuseau inconnu ne s'écrit plus depuis la 157 (organisations_fuseau_valide) ; s'il en restait un, la réponse est « UTC ».
-- Différences, hors d'atteinte par ce déclencheur (nom exact exigé) : ce que Postgres comprend sans que ce soit un nom de sa liste (« ICT »,
-- « asia/bangkok », « +07 », « 7 ») est rendu tel quel au lieu d'« UTC ».
create or replace function whatsapp_fuseau(p_org uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  f text;
begin
  select o.fuseau into f from organisations o where o.id = p_org;
  perform now() at time zone f;
  return coalesce(f, 'UTC');
exception when invalid_parameter_value then
  return 'UTC';
end
$function$;

-- Deux fonctions longues retouchées sur leur texte en place, pas recopiées : le reste de leur corps ne bouge pas. Chaque passage remplacé doit
-- s'y trouver le nombre de fois prévu, sinon tout s'arrête. Déjà retouchées (rejeu) : rien.
create or replace function pg_temp.retoucher(f text, marque text, fait boolean, remplacements text[]) returns void language plpgsql as $retoucher$
declare
  def text := pg_get_functiondef(f::regprocedure);
  i integer;
  vu integer;
begin
  if (position(marque in def) > 0) = fait then return; end if;
  for i in 1 .. array_length(remplacements, 1) loop
    vu := (length(def) - length(replace(def, remplacements[i][1], ''))) / length(remplacements[i][1]);
    if vu <> remplacements[i][3]::integer then raise exception 'Migration 321 : % a changé, passage n° % trouvé % fois au lieu de %', f, i, vu, remplacements[i][3]; end if;
    def := replace(def, remplacements[i][1], remplacements[i][2]);
  end loop;
  execute def;
end
$retoucher$;

select pg_temp.retoucher('public.fiduciaire_a_preparer()', 'preparer uuid[]', true, array[
  [$t$  dep date;
begin
$t$,
   $t$  dep date;
  preparer uuid[] := entites_avec('fiduciaire.preparer');
  gerer uuid[] := entites_avec('fiduciaire.gerer');
begin
$t$, '1'],
  [$t$where fiduciaire_concernee(rs.entite_id) and a_permission(rs.entite_id, 'fiduciaire.preparer') and$t$,
   $t$where rs.entite_id = any (preparer) and fiduciaire_concernee(rs.entite_id) and$t$, '1'],
  [$t$and a_permission(f.entite_id, 'fiduciaire.gerer')
$t$,
   $t$and f.entite_id = any (gerer)
$t$, '1']]);

select pg_temp.retoucher('public.partenaire_notifs_changements(interval)', 'v_ids uuid[]', true, array[
  [$t$  v_acces record;
begin
$t$,
   $t$  v_acces record;
  v_courses jsonb;
  v_ids uuid[];
begin
$t$, '1'],
  [$t$    if not exists (select 1 from partenaires_notifs_etat x where x.user_id = v_user) then
$t$,
   $t$    -- Ses courses, lues une fois par passage (avant : jusqu'à cinq fois, migration 321).
    select coalesce(jsonb_agg(to_jsonb(c)), '[]'), coalesce(array_agg(c.id), '{}') into v_courses, v_ids from partenaire_notif_courses(v_user) c;

    if not exists (select 1 from partenaires_notifs_etat x where x.user_id = v_user) then
$t$, '1'],
  [$t$not exists (select 1 from partenaire_notif_courses(v_user) c where c.id = x.reservation_id)$t$,
   $t$not (x.reservation_id = any (v_ids))$t$, '4'],
  [$t$      select v_user, c.id, partenaire_notif_empreinte(to_jsonb(c)), now(), partenaire_notif_empreinte(to_jsonb(c)), to_jsonb(c), to_jsonb(c)
      from partenaire_notif_courses(v_user) c
$t$,
   $t$      select v_user, (c->>'id')::uuid, partenaire_notif_empreinte(c), now(), partenaire_notif_empreinte(c), c, c
      from jsonb_array_elements(v_courses) c
$t$, '1'],
  [$t$select v_user, c.id, partenaire_notif_empreinte(to_jsonb(c)), now(), to_jsonb(c) from partenaire_notif_courses(v_user) c$t$,
   $t$select v_user, (c->>'id')::uuid, partenaire_notif_empreinte(c), now(), c from jsonb_array_elements(v_courses) c$t$, '1']]);

-- partenaire_acces_de rend une ligne au plus (limit 1). Sans le savoir, Postgres en prévoyait 1 000 et relisait dossiers, clients et
-- prestations de toutes les agences pour chaque chauffeur.
alter function partenaire_acces_de(uuid) rows 1;

-- Index.
create index if not exists trajets_nets_entite on trajets_nets (entite_id);
create index if not exists prestations_nets_entite on prestations_nets (entite_id);
create index if not exists reservations_nets_entite on reservations_nets (entite_id);
create index if not exists partenaires_prives_entite on partenaires_prives (entite_id);
create index if not exists documents_nets_entite on documents_nets (entite_id);
create index if not exists documents_historique_entite on documents_historique (entite_id);
create index if not exists banque_mouvements_entite on banque_mouvements (entite_id);
create index if not exists banque_rapprochements_entite on banque_rapprochements (entite_id);
create index if not exists whatsapp_messages_recu on whatsapp_messages (recu_le);
create index if not exists whatsapp_evenements_organisation on whatsapp_evenements (organisation_id, recu_le);
create index if not exists journal_organisation on journal (organisation_id);
create index if not exists assistant_journal_usage on assistant_journal (usage, cree_le desc);
create index if not exists notifications_evenements_organisation on notifications_evenements (organisation_id, cree_le);
create index if not exists whatsapp_conversations_client on whatsapp_conversations (client_id) where client_id is not null;
create index if not exists whatsapp_conversations_dossier on whatsapp_conversations (dossier_id) where dossier_id is not null;
create index if not exists whatsapp_conversations_meme_client on whatsapp_conversations (meme_client_que) where meme_client_que is not null;
create index if not exists whatsapp_propositions_message on whatsapp_propositions (message_id) where message_id is not null;
create index if not exists whatsapp_messages_nuit_message on whatsapp_messages_nuit (message_id) where message_id is not null;
create index if not exists whatsapp_messages_nuit_declencheur on whatsapp_messages_nuit (declencheur_id) where declencheur_id is not null;
create index if not exists reservations_prestation on reservations (prestation_id) where prestation_id is not null;
create index if not exists trajets_partenaire on trajets (partenaire_id) where partenaire_id is not null;
create index if not exists demandes_site_dossier on demandes_site (dossier_id) where dossier_id is not null;
create index if not exists reservations_trajet on reservations (trajet_id) where trajet_id is not null;
-- Tables nées après la première écriture (262 à 310), encore vides ou presque en production le 10.12.2026.
create index if not exists agent_corrections_entite on agent_corrections (entite_id);
create index if not exists agent_corrections_client on agent_corrections (client_id) where client_id is not null;
create index if not exists agent_corrections_dossier on agent_corrections (dossier_id) where dossier_id is not null;
create index if not exists assistant_incidents_carte on assistant_incidents (carte_id) where carte_id is not null;
create index if not exists dossier_annulations_entite on dossier_annulations (entite_id);
create index if not exists dossier_annulations_documents_dossier on dossier_annulations_documents (dossier_id);
create index if not exists dossier_annulations_documents_entite on dossier_annulations_documents (entite_id);
create index if not exists dossiers_gardes_entite on dossiers_gardes (entite_id);
create index if not exists paiements_retires_entite on paiements_retires (entite_id);
create index if not exists usage_evenements_organisation on usage_evenements (organisation_id);
create index if not exists usage_evenements_entite on usage_evenements (entite_id);
create index if not exists usage_taches_organisation on usage_taches (organisation_id);
create index if not exists usage_taches_entite on usage_taches (entite_id);
create index if not exists usage_assistant_organisation on usage_assistant (organisation_id);
create index if not exists usage_assistant_entite on usage_assistant (entite_id);
create index if not exists usage_paquets_organisation on usage_paquets (organisation_id);

commit;
