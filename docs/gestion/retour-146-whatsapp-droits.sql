-- Retour en arrière de la migration 146 : WhatsApp redevient réservé aux administrateurs de Secret ou de Taxi (migrations 58 et 63). Les trois
-- permissions sont retirées des rôles et du catalogue ; le message de nuit, la relance et l'interrupteur reprennent leurs contrôles d'avant.
-- À jouer APRÈS retour-147 et retour-148 s'ils ont été appliqués (ils s'appuient sur whatsapp_peut).
begin;
create or replace function toutes_permissions() returns text[] language sql immutable as $$
  select array['clients.lire', 'clients.ecrire', 'clients.supprimer', 'clients.fusionner', 'dossiers.lire', 'dossiers.ecrire', 'dossiers.supprimer', 'documents.ecrire', 'documents.supprimer', 'finances.voir', 'paiements.ecrire', 'taches.ecrire', 'catalogue.ecrire', 'reglages.ecrire', 'exports.faire', 'analytics.voir', 'journal.voir', 'partenaires.lire', 'partenaires.ecrire', 'partenaires.prix', 'partenaires.nets', 'partenaires.supprimer', 'fiduciaire.preparer', 'fiduciaire.gerer']::text[]
$$;
update roles set permissions = array(select x from unnest(permissions) as x where x not in ('whatsapp.lire', 'whatsapp.repondre', 'whatsapp.regler') order by x)
where permissions && array['whatsapp.lire', 'whatsapp.repondre', 'whatsapp.regler']::text[];
create or replace function whatsapp_admin(e uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from entites where id = e and slug in ('secret', 'taxi')) and a_permission(e, 'reglages.ecrire') and voit_tout(e)
$$;
create or replace function whatsapp_lit(e uuid, org uuid) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select (e is null or organisation_de(e) = org)
    and exists (select 1 from entites x where x.organisation_id = org and x.slug in ('secret', 'taxi') and whatsapp_admin(x.id))
$$;
create or replace function whatsapp_ecrit(e uuid, org uuid) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select case
    when e is not null then whatsapp_admin(e) and organisation_de(e) = org
    else exists (select 1 from entites x where x.organisation_id = org and x.slug in ('secret', 'taxi') and whatsapp_admin(x.id))
  end
$$;
drop policy if exists "suspendre la réception WhatsApp" on whatsapp_reglages;
create policy "suspendre la réception WhatsApp" on whatsapp_reglages for update to authenticated
  using (whatsapp_lit(null, organisation_id)) with check (whatsapp_lit(null, organisation_id));
do $$
declare def text;
begin
  select pg_get_functiondef('whatsapp_regler_nuit(uuid, boolean, text, time, time, timestamptz)'::regprocedure) into def;
  execute replace(def, 'not whatsapp_regle(null, p_org)', 'not whatsapp_ecrit(null, p_org)');
  select pg_get_functiondef('whatsapp_relancer_evenements()'::regprocedure) into def;
  execute replace(def, 'where whatsapp_regle(null, r.organisation_id)', 'where whatsapp_ecrit(null, r.organisation_id)');
  select pg_get_functiondef('whatsapp_etat_reception()'::regprocedure) into def;
  execute replace(def, 'where whatsapp_regle(null, r.organisation_id)', 'where whatsapp_lit(null, r.organisation_id)');
end $$;
drop function if exists whatsapp_regle(uuid, uuid);
drop function if exists whatsapp_peut_dans(uuid, uuid, text);
drop function if exists whatsapp_peut(uuid, text);
commit;
