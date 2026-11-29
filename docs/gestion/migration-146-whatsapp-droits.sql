-- Gestion : migration 146 (29.11.2026), droits WhatsApp par permission (lot D, vague 2, décision de Jérémy du 29.11.2026).
-- À exécuter une seule fois, APRÈS les migrations 135 à 139. Idempotente.
-- Retour : retour-146-whatsapp-droits.sql. Vérification : verif-whatsapp-droits.mjs (Postgres en mémoire, employé sans droit compris).
--
-- Avant : seuls les administrateurs (« reglages.ecrire » et portée « toute ») de Secret ou de Taxi lisaient et écrivaient (whatsapp_admin).
-- Après : trois permissions, par entreprise, dans le système existant (permissions_dans, a_permission, écran des rôles) :
--   whatsapp.lire     lire la boîte (commune en lecture, migration 63 : lire dans Secret ou Taxi ouvre toutes les conversations de l'organisation) ;
--   whatsapp.repondre écrire et agir : envoyer, réponse préparée, voucher, ranger, épingler, notes, attribuer ;
--   whatsapp.regler   réglages de WhatsApp : réception, message de nuit, relance des événements.
-- Reprise sans changement visible : les rôles qui ouvraient WhatsApp (Secret ou Taxi, « reglages.ecrire », portée « toute ») reçoivent les
-- trois ; le rôle Administrateur (« tous droits », migration 38) et l'administratrice générale les ont par toutes_permissions(). Personne
-- d'autre ne gagne rien.
-- Point de jonction avec le lot « comptes WhatsApp par organisation » : whatsapp_peut garde le filtre des slugs « secret » et « taxi » de la
-- migration 58. Ce lot ne le retire pas et ne l'élargit pas ; il sera remplacé là, et seulement là.
-- Les noms des fonctions restent (RLS, fonctions « whatsapp-envoi », « whatsapp-preparer », « agent » les appellent) :
--   whatsapp_lit(e, org)   → whatsapp.lire ;
--   whatsapp_ecrit(e, org) → whatsapp.repondre (whatsapp_peut_ecrire, envois, rangement, propositions) ;
--   whatsapp_admin(e)      → whatsapp.repondre (voucher, liaisons client et dossier, propositions, lecture par l'Assistant : plus strict que lire) ;
--   whatsapp_regle(e, org) → whatsapp.regler (nouvelle) : interrupteur de réception, message de nuit, relance des événements.
begin;

-- 1. Le catalogue : toutes_permissions() de la migration 38, plus les trois droits WhatsApp (même ordre que defauts.mjs).
create or replace function toutes_permissions() returns text[] language sql immutable as $$
  select array['clients.lire', 'clients.ecrire', 'clients.supprimer', 'clients.fusionner', 'dossiers.lire', 'dossiers.ecrire', 'dossiers.supprimer', 'documents.ecrire', 'documents.supprimer', 'finances.voir', 'paiements.ecrire', 'taches.ecrire', 'catalogue.ecrire', 'reglages.ecrire', 'exports.faire', 'analytics.voir', 'journal.voir', 'partenaires.lire', 'partenaires.ecrire', 'partenaires.prix', 'partenaires.nets', 'partenaires.supprimer', 'fiduciaire.preparer', 'fiduciaire.gerer', 'whatsapp.lire', 'whatsapp.repondre', 'whatsapp.regler']::text[]
$$;

-- 2. Reprise : ceux qui ont l'accès aujourd'hui gardent tout, sans rien changer à ce qu'ils voient.
update roles r set permissions = array(select distinct x from unnest(r.permissions || array['whatsapp.lire', 'whatsapp.repondre', 'whatsapp.regler']::text[]) as x order by x)
where not coalesce(r.tous_droits, false) and r.portee = 'toute' and 'reglages.ecrire' = any(r.permissions)
  and exists (select 1 from entites e where e.id = r.entite_id and e.slug in ('secret', 'taxi'))
  and not (r.permissions @> array['whatsapp.lire', 'whatsapp.repondre', 'whatsapp.regler']::text[]);

-- 3. Une permission WhatsApp dans une entreprise du numéro (slugs de la migration 58 : point de jonction, voir l'en-tête).
--    Un rôle « tous droits » ne la donne qu'avec la portée « toute » : avant, WhatsApp demandait voit_tout ; un « tous droits » à portée
--    « mes dossiers » n'y avait pas accès et n'y gagne rien (relecture de sécurité du 29.11.2026). Un droit donné explicitement vaut, quelle
--    que soit la portée (un employé de l'accueil).
create or replace function whatsapp_peut(e uuid, p text) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select p in ('whatsapp.lire', 'whatsapp.repondre', 'whatsapp.regler')
    and exists (select 1 from entites x where x.id = e and x.slug in ('secret', 'taxi'))
    and a_permission(e, p)
    and (voit_tout(e) or not exists (select 1 from membres m join roles r on r.id = m.role_id where m.user_id = auth.uid() and m.entite_id = e and coalesce(r.tous_droits, false)))
$$;
-- Sur une entreprise (e) ou, pour une conversation à trier (e vide), sur l'une des deux de l'organisation.
create or replace function whatsapp_peut_dans(e uuid, org uuid, p text) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select case
    when e is not null then whatsapp_peut(e, p) and organisation_de(e) = org
    else exists (select 1 from entites x where x.organisation_id = org and x.slug in ('secret', 'taxi') and whatsapp_peut(x.id, p))
  end
$$;

create or replace function whatsapp_admin(e uuid) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select whatsapp_peut(e, 'whatsapp.repondre')
$$;
-- Lecture commune (migration 63) : lire dans Secret ou dans Taxi ouvre les conversations de l'organisation, des deux entreprises.
create or replace function whatsapp_lit(e uuid, org uuid) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select (e is null or organisation_de(e) = org)
    and exists (select 1 from entites x where x.organisation_id = org and x.slug in ('secret', 'taxi') and whatsapp_peut(x.id, 'whatsapp.lire'))
$$;
create or replace function whatsapp_ecrit(e uuid, org uuid) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select whatsapp_peut_dans(e, org, 'whatsapp.repondre')
$$;
create or replace function whatsapp_regle(e uuid, org uuid) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select whatsapp_peut_dans(e, org, 'whatsapp.regler')
$$;
revoke all on function whatsapp_peut(uuid, text), whatsapp_peut_dans(uuid, uuid, text), whatsapp_admin(uuid), whatsapp_lit(uuid, uuid), whatsapp_ecrit(uuid, uuid), whatsapp_regle(uuid, uuid) from public, anon;
grant execute on function whatsapp_peut(uuid, text), whatsapp_peut_dans(uuid, uuid, text), whatsapp_admin(uuid), whatsapp_lit(uuid, uuid), whatsapp_ecrit(uuid, uuid), whatsapp_regle(uuid, uuid) to authenticated;

-- 4. Réglages : l'interrupteur de réception (migration 58) demandait de lire ; il demande maintenant de régler.
drop policy if exists "suspendre la réception WhatsApp" on whatsapp_reglages;
create policy "suspendre la réception WhatsApp" on whatsapp_reglages for update to authenticated
  using (whatsapp_regle(null, organisation_id)) with check (whatsapp_regle(null, organisation_id));

-- 5. Message de nuit (migration 132), relance des événements et état de la réception (migration 64, erreurs internes comprises) : le
--    contrôle passe à « régler ». Le corps des
--    fonctions est repris tel qu'il est en base, seule la condition de droit change (aucune copie à tenir à jour).
do $$
declare
  def text;
begin
  select pg_get_functiondef('whatsapp_regler_nuit(uuid, boolean, text, time, time, timestamptz)'::regprocedure) into def;
  if position('not whatsapp_ecrit(null, p_org)' in def) > 0 then
    execute replace(def, 'not whatsapp_ecrit(null, p_org)', 'not whatsapp_regle(null, p_org)');
  elsif position('not whatsapp_regle(null, p_org)' in def) = 0 then
    raise exception 'whatsapp_regler_nuit : contrôle de droit introuvable, migration arrêtée';
  end if;
  select pg_get_functiondef('whatsapp_relancer_evenements()'::regprocedure) into def;
  if position('where whatsapp_ecrit(null, r.organisation_id)' in def) > 0 then
    execute replace(def, 'where whatsapp_ecrit(null, r.organisation_id)', 'where whatsapp_regle(null, r.organisation_id)');
  elsif position('where whatsapp_regle(null, r.organisation_id)' in def) = 0 then
    raise exception 'whatsapp_relancer_evenements : contrôle de droit introuvable, migration arrêtée';
  end if;
  select pg_get_functiondef('whatsapp_etat_reception()'::regprocedure) into def;
  if position('where whatsapp_lit(null, r.organisation_id)' in def) > 0 then
    execute replace(def, 'where whatsapp_lit(null, r.organisation_id)', 'where whatsapp_regle(null, r.organisation_id)');
  elsif position('where whatsapp_regle(null, r.organisation_id)' in def) = 0 then
    raise exception 'whatsapp_etat_reception : contrôle de droit introuvable, migration arrêtée';
  end if;
end $$;

commit;
