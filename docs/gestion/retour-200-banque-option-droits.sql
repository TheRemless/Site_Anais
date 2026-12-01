-- Retour en arrière de la migration 200 (module Banque) : l'option « banque » et les droits « banque.* » disparaissent ; option_active,
-- regler_option_organisation, la contrainte des options, celle du journal des options et toutes_permissions() reprennent les définitions
-- des migrations 162 et 146 à l'identique. Après retour-201. Se rejoue sans effet.
begin;

drop function if exists banque_peut(uuid, text);

update organisations set options = array_remove(options, 'banque') where 'banque' = any (options);
delete from options_journal where option = 'banque';
update roles set permissions = array(select x from unnest(permissions) x where x not like 'banque.%')
 where exists (select 1 from unnest(permissions) x where x like 'banque.%');

alter table organisations drop constraint if exists organisations_options_check;
alter table organisations add constraint organisations_options_check check (options <@ array['whatsapp', 'assistant', 'ameliorations']);
alter table options_journal drop constraint if exists options_journal_option_check;
alter table options_journal add constraint options_journal_option_check check (option in ('whatsapp', 'assistant', 'ameliorations'));

create or replace function option_active(p_org uuid, p_option text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((
    select p_option = any (o.options)
    from organisations o
    where o.id = p_org
      and p_option in ('whatsapp', 'assistant', 'ameliorations')
      and (auth.uid() is null or o.id = mon_organisation() or est_plateforme())
  ), false)
$$;

create or replace function regler_option_organisation(p_org uuid, p_option text, p_active boolean) returns text[]
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  avant text[];
  apres text[];
begin
  if not est_plateforme() then raise exception 'Réservé à l''éditeur du logiciel' using errcode = '42501'; end if;
  if p_option is null or p_option not in ('whatsapp', 'assistant', 'ameliorations') then raise exception 'Option inconnue' using errcode = '22023'; end if;
  if p_active is null then raise exception 'Choix manquant' using errcode = '22023'; end if;
  select options into avant from organisations where id = p_org for update;
  if not found then raise exception 'Organisation introuvable' using errcode = 'P0002'; end if;
  if (p_option = any (avant)) = p_active then return avant; end if;
  apres := case when p_active then array(select distinct x from unnest(avant || array[p_option]) x order by x) else array_remove(avant, p_option) end;
  update organisations set options = apres where id = p_org;
  insert into options_journal (organisation_id, option, avant, apres, par, par_nom)
  values (p_org, p_option, not p_active, p_active, auth.uid(), (select left(coalesce(nullif(btrim(p.nom), ''), p.email), 200) from profils p where p.user_id = auth.uid()));
  return apres;
end
$$;

create or replace function toutes_permissions() returns text[] language sql immutable as $$
  select array['clients.lire', 'clients.ecrire', 'clients.supprimer', 'clients.fusionner', 'dossiers.lire', 'dossiers.ecrire', 'dossiers.supprimer', 'documents.ecrire', 'documents.supprimer', 'finances.voir', 'paiements.ecrire', 'taches.ecrire', 'catalogue.ecrire', 'reglages.ecrire', 'exports.faire', 'analytics.voir', 'journal.voir', 'partenaires.lire', 'partenaires.ecrire', 'partenaires.prix', 'partenaires.nets', 'partenaires.supprimer', 'fiduciaire.preparer', 'fiduciaire.gerer', 'whatsapp.lire', 'whatsapp.repondre', 'whatsapp.regler']::text[]
$$;

commit;
