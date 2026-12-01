-- Gestion : migration 200 (01.12.2026), module Banque, 1 sur 7 : l'option « banque » et ses trois droits.
-- Décision de Jérémy (01.12.2026) : la Banque est une option payante, éteinte pour toute nouvelle organisation, donnée par l'éditeur.
-- L'organisation éditrice (Zwald) la reçoit ici.
--   * 'banque' entre dans organisations.options (contrainte), option_active(), options_journal et regler_option_organisation() ;
--     les définitions de la migration 162 sont reprises à l'identique, la liste des options seule change ;
--   * trois droits, dans le système existant (permissions_dans, a_permission, écran des rôles) :
--       banque.voir        lire les relevés, les mouvements, les dépenses et la vue du mois ;
--       banque.rapprocher  importer un relevé, valider ou refuser les rapprochements, répondre aux questions, tenir les dépenses ;
--       banque.regler      comptes bancaires, mot de passe des fichiers, catégories de dépenses ;
--     le rôle Administrateur (« tous droits ») et l'administratrice générale les ont par toutes_permissions(). Personne d'autre ne gagne rien ;
--   * banque_peut(e, droit) : l'option de l'organisation de l'entreprise et le droit dans l'entreprise. Toutes les politiques et toutes les
--     fonctions du module passent par elle.
-- Point de jonction : les sessions « relevés partenaires » (207 à 210) et « salaires » (211 à 214) peuvent aussi redéfinir
-- toutes_permissions() ; la dernière fusionnée reprend l'union des listes.
-- Rejouable. Retour : retour-200-banque-option-droits.sql (après les retours 206 à 201).
begin;

do $$
begin
  if to_regprocedure('public.option_active(uuid, text)') is null then
    raise exception 'migration 200 : jouer d''abord la migration 162 (option_active)';
  end if;
end $$;

-- 1. L'option.
alter table organisations drop constraint if exists organisations_options_check;
alter table organisations add constraint organisations_options_check check (options <@ array['whatsapp', 'assistant', 'ameliorations', 'banque']);

create or replace function option_active(p_org uuid, p_option text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((
    select p_option = any (o.options)
    from organisations o
    where o.id = p_org
      and p_option in ('whatsapp', 'assistant', 'ameliorations', 'banque')
      and (auth.uid() is null or o.id = mon_organisation() or est_plateforme())
  ), false)
$$;
revoke all on function option_active(uuid, text) from public, anon;
grant execute on function option_active(uuid, text) to authenticated;

alter table options_journal drop constraint if exists options_journal_option_check;
alter table options_journal add constraint options_journal_option_check check (option in ('whatsapp', 'assistant', 'ameliorations', 'banque'));

create or replace function regler_option_organisation(p_org uuid, p_option text, p_active boolean) returns text[]
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  avant text[];
  apres text[];
begin
  if not est_plateforme() then raise exception 'Réservé à l''éditeur du logiciel' using errcode = '42501'; end if;
  if p_option is null or p_option not in ('whatsapp', 'assistant', 'ameliorations', 'banque') then raise exception 'Option inconnue' using errcode = '22023'; end if;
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
revoke all on function regler_option_organisation(uuid, text, boolean) from public, anon;
grant execute on function regler_option_organisation(uuid, text, boolean) to authenticated;

-- 2. Les droits : le catalogue de la migration 146, plus les trois droits de la Banque (même ordre que defauts.mjs).
create or replace function toutes_permissions() returns text[] language sql immutable as $$
  select array['clients.lire', 'clients.ecrire', 'clients.supprimer', 'clients.fusionner', 'dossiers.lire', 'dossiers.ecrire', 'dossiers.supprimer', 'documents.ecrire', 'documents.supprimer', 'finances.voir', 'paiements.ecrire', 'taches.ecrire', 'catalogue.ecrire', 'reglages.ecrire', 'exports.faire', 'analytics.voir', 'journal.voir', 'partenaires.lire', 'partenaires.ecrire', 'partenaires.prix', 'partenaires.nets', 'partenaires.supprimer', 'fiduciaire.preparer', 'fiduciaire.gerer', 'whatsapp.lire', 'whatsapp.repondre', 'whatsapp.regler', 'banque.voir', 'banque.rapprocher', 'banque.regler']::text[]
$$;

-- 3. La question unique du module.
create or replace function banque_peut(e uuid, p text) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select p in ('banque.voir', 'banque.rapprocher', 'banque.regler')
    and e is not null
    and option_active(organisation_de(e), 'banque')
    and a_permission(e, p)
$$;
revoke all on function banque_peut(uuid, text) from public, anon;
grant execute on function banque_peut(uuid, text) to authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function banque_peut(uuid, text) to service_role';
  end if;
end $$;

-- 4. Reprise : l'organisation éditrice reçoit l'option (organisation_editrice(), migration 156). Sans cette fonction : personne.
do $$
begin
  if to_regprocedure('public.organisation_editrice()') is not null then
    update organisations o set options = array(select distinct x from unnest(o.options || array['banque']) x order by x)
     where o.id = organisation_editrice() and not ('banque' = any (o.options));
  end if;
end $$;

commit;
