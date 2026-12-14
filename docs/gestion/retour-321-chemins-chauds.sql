-- Retour en arrière de la migration 321 : les six fonctions reprennent leur écriture d'avant, les index ajoutés sont retirés. Aucune donnée
-- touchée, mêmes résultats, seulement plus lents. Se rejoue sans effet. À jouer avant retour-320.
begin;
-- Une seconde d'attente au plus par verrou (relecture L440-01) : les « drop index » gardent le leur jusqu'à la fin, et ce retour se joue en
-- urgence, en journée. Il abandonne sans rien changer, il se rejoue.
set local lock_timeout = '1s';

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
    raise exception 'Retour 321 : % a changé depuis son écriture. Reprendre ce changement dans le fichier, ne rien forcer.', vu;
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
    and organisation_de(d.entite_id) = mon_organisation()
    and a_permission(d.entite_id, 'dossiers.lire')
    and (voit_tout(d.entite_id) or d.responsable_id = auth.uid() or d.cree_par = auth.uid())
$function$;

create or replace function assistant_journal_lignes(p_entites uuid[], p_depuis timestamp with time zone)
 RETURNS TABLE(cree_le timestamp with time zone, user_id uuid, entite_id uuid, usage text, statut text, cout_estime_usd numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select j.cree_le, j.user_id, j.entite_id, j.usage, j.statut, case when quota_ia_voit_dollars() then j.cout_estime_usd end
  from assistant_journal j
  where j.entite_id = any (p_entites) and j.cree_le >= p_depuis
    and (j.user_id = auth.uid() or a_permission(j.entite_id, 'journal.voir'))
    and j.organisation_id = mon_organisation()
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
    -- Comparaison en texte : aucun cast d'un nom mal formé, donc jamais d'erreur, seulement « non ».
    where c.id::text = split_part(chemin, '/', 2)
      and c.organisation_id::text = split_part(chemin, '/', 1)
      and whatsapp_lit(c.entite_id, c.organisation_id)
  )
$function$;

create or replace function whatsapp_fuseau(p_org uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select coalesce((select o.fuseau from organisations o where o.id = p_org and exists (select 1 from pg_timezone_names t where t.name = o.fuseau)), 'UTC')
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
    if vu <> remplacements[i][3]::integer then raise exception 'Retour 321 : % a changé, passage n° % trouvé % fois au lieu de %', f, i, vu, remplacements[i][3]; end if;
    def := replace(def, remplacements[i][1], remplacements[i][2]);
  end loop;
  execute def;
end
$retoucher$;

select pg_temp.retoucher('public.fiduciaire_a_preparer()', 'preparer uuid[]', false, array[
  [$t$and f.entite_id = any (gerer)
$t$,
   $t$and a_permission(f.entite_id, 'fiduciaire.gerer')
$t$, '1'],
  [$t$where rs.entite_id = any (preparer) and fiduciaire_concernee(rs.entite_id) and$t$,
   $t$where fiduciaire_concernee(rs.entite_id) and a_permission(rs.entite_id, 'fiduciaire.preparer') and$t$, '1'],
  [$t$  dep date;
  preparer uuid[] := entites_avec('fiduciaire.preparer');
  gerer uuid[] := entites_avec('fiduciaire.gerer');
begin
$t$,
   $t$  dep date;
begin
$t$, '1']]);

select pg_temp.retoucher('public.partenaire_notifs_changements(interval)', 'v_ids uuid[]', false, array[
  [$t$select v_user, (c->>'id')::uuid, partenaire_notif_empreinte(c), now(), c from jsonb_array_elements(v_courses) c$t$,
   $t$select v_user, c.id, partenaire_notif_empreinte(to_jsonb(c)), now(), to_jsonb(c) from partenaire_notif_courses(v_user) c$t$, '1'],
  [$t$      select v_user, (c->>'id')::uuid, partenaire_notif_empreinte(c), now(), partenaire_notif_empreinte(c), c, c
      from jsonb_array_elements(v_courses) c
$t$,
   $t$      select v_user, c.id, partenaire_notif_empreinte(to_jsonb(c)), now(), partenaire_notif_empreinte(to_jsonb(c)), to_jsonb(c), to_jsonb(c)
      from partenaire_notif_courses(v_user) c
$t$, '1'],
  [$t$not (x.reservation_id = any (v_ids))$t$,
   $t$not exists (select 1 from partenaire_notif_courses(v_user) c where c.id = x.reservation_id)$t$, '4'],
  [$t$    -- Ses courses, lues une fois par passage (avant : jusqu'à cinq fois, migration 321).
    select coalesce(jsonb_agg(to_jsonb(c)), '[]'), coalesce(array_agg(c.id), '{}') into v_courses, v_ids from partenaire_notif_courses(v_user) c;

    if not exists (select 1 from partenaires_notifs_etat x where x.user_id = v_user) then
$t$,
   $t$    if not exists (select 1 from partenaires_notifs_etat x where x.user_id = v_user) then
$t$, '1'],
  [$t$  v_acces record;
  v_courses jsonb;
  v_ids uuid[];
begin
$t$,
   $t$  v_acces record;
begin
$t$, '1']]);

alter function partenaire_acces_de(uuid) rows 1000;

drop index if exists trajets_nets_entite;
drop index if exists prestations_nets_entite;
drop index if exists reservations_nets_entite;
drop index if exists partenaires_prives_entite;
drop index if exists documents_nets_entite;
drop index if exists documents_historique_entite;
drop index if exists banque_mouvements_entite;
drop index if exists banque_rapprochements_entite;
drop index if exists whatsapp_messages_recu;
drop index if exists whatsapp_evenements_organisation;
drop index if exists journal_organisation;
drop index if exists assistant_journal_usage;
drop index if exists notifications_evenements_organisation;
drop index if exists whatsapp_conversations_client;
drop index if exists whatsapp_conversations_dossier;
drop index if exists whatsapp_conversations_meme_client;
drop index if exists whatsapp_propositions_message;
drop index if exists whatsapp_messages_nuit_message;
drop index if exists whatsapp_messages_nuit_declencheur;
drop index if exists reservations_prestation;
drop index if exists trajets_partenaire;
drop index if exists demandes_site_dossier;
drop index if exists reservations_trajet;
drop index if exists agent_corrections_entite;
drop index if exists agent_corrections_client;
drop index if exists agent_corrections_dossier;
drop index if exists assistant_incidents_carte;
drop index if exists dossier_annulations_entite;
drop index if exists dossier_annulations_documents_dossier;
drop index if exists dossier_annulations_documents_entite;
drop index if exists dossiers_gardes_entite;
drop index if exists paiements_retires_entite;
drop index if exists usage_evenements_organisation;
drop index if exists usage_evenements_entite;
drop index if exists usage_taches_organisation;
drop index if exists usage_taches_entite;
drop index if exists usage_assistant_organisation;
drop index if exists usage_assistant_entite;
drop index if exists usage_paquets_organisation;
commit;
