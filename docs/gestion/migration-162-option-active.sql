-- Gestion : migration 162, les options payantes deviennent des verrous (lot L8 du plan socle, 29.11.2026).
--
-- Avant : organisations.options (migration 42) existait mais rien ne la lisait (RD-12). WhatsApp s'ouvrait à qui avait les droits dans
-- une entreprise « secret » ou « taxi », l'Assistant à qui l'allumait dans ses réglages, les demandes d'amélioration à l'organisation
-- éditrice (AS-01, PR 372). Une agence sans option aurait eu les mêmes écrans dès ses droits posés.
--
-- Trois couches, de la plus forte à la plus fine (partie 3 du plan) :
--   1. l'option payée : organisations.options, écrite par l'éditeur seul (cette migration) ;
--   2. le module allumé par l'agence : reglages.agent_ia, reglages.modules (inchangés) ;
--   3. la permission du rôle : whatsapp.lire, whatsapp.repondre, whatsapp.regler (migration 146), dossiers.ecrire, reglages.ecrire.
-- Sans la couche 1, les deux autres ne rouvrent rien.
--
-- Ce que la migration fait :
--   * option_active(org, option) : la seule question posée à la base. Un compte connecté n'interroge que son organisation (une autre rend
--     false, sans dire si elle existe) ; l'éditeur (est_plateforme) et la clé de service lisent toutes les organisations ;
--   * 'ameliorations' entre dans la contrainte de organisations.options ; Zwald (seule) la reçoit, et garde 'whatsapp' et 'assistant' ;
--   * écriture de options réservée à l'éditeur : regler_option_organisation() (journal options_journal : qui, quand, quelle option, avant,
--     après) et un déclencheur qui refuse tout autre chemin, même si une politique ou un « grant update » futur l'ouvrait ;
--   * verrou dans la base : une politique restrictive par table de WhatsApp, de l'Assistant et des améliorations (celles-ci demandent
--     aussi l'Assistant, comme l'écran et la fonction edge), plus l'option dans les
--     quatre fonctions qui gardent les fonctions security definer (whatsapp_peut, whatsapp_lit_pour, agent_ma_conversation, agent_membre_de) ;
--   * plateforme_reglages : réglages de l'éditeur lus par tous les comptes connectés. Une clé pour l'instant, contact_options, le moyen de
--     demander une option (libellé et lien), posé par l'éditeur dans Administration, jamais écrit dans le dépôt.
--   * mémoire de l'assistant (migration 186) : deux politiques restrictives, un déclencheur d'écriture et memoire_pour_assistant avec
--     l'option, posés seulement si la 186 est passée (section 9).
-- Désactiver une option ne supprime rien : les lignes restent, masquées par les politiques, et reviennent à la réactivation.
-- Ne modifie aucune migration gelée (135 à 148, 156 à 160, 166, 176 à 178) : tout passe ici par « create or replace » et des politiques
-- ajoutées. À appliquer après toutes les autres, 186 comprise ; si la 186 passe après elle, rejouer la 162 (même résultat).
-- Rejouable. Retour : retour-162-option-active.sql, qui rend les définitions d'avant à l'identique (vérifié par verif-options.mjs).

begin;

-- 1. Contrainte : les trois options vendues. Une valeur inconnue reste refusée.
alter table organisations drop constraint if exists organisations_options_check;
alter table organisations add constraint organisations_options_check check (options <@ array['whatsapp', 'assistant', 'ameliorations']);

-- 2. La question unique. stable, security definer : la table organisations n'est pas lue avec les droits de l'appelant.
--    auth.uid() nul : clé de service (fonctions edge), tâches planifiées, SQL de l'éditeur. anon n'a pas le droit d'appeler la fonction ;
--    une fonction security definer appelée par anon qui l'appellerait répond pour elle-même (aucune ne le fait aujourd'hui).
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
revoke all on function option_active(uuid, text) from public, anon;
grant execute on function option_active(uuid, text) to authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant execute on function option_active(uuid, text) to service_role';
  end if;
end
$$;

-- 3. Reprise : Zwald seule reçoit 'ameliorations' (organisation éditrice, AS-01), et garde ce qu'elle a.
update organisations
set options = array(select distinct x from unnest(options || array['whatsapp', 'assistant', 'ameliorations']) x order by x)
where id = '00000000-0000-0000-0000-00000000a000' -- code-en-dur: reprise de l'organisation d'origine (migration 42), une fois
  and not (options @> array['whatsapp', 'assistant', 'ameliorations']);

-- 4. Journal des options : une ligne par changement réel (rien n'est noté si l'option était déjà dans cet état).
create table if not exists options_journal (
  id bigint generated always as identity primary key,
  organisation_id uuid not null references organisations (id) on delete cascade,
  option text not null check (option in ('whatsapp', 'assistant', 'ameliorations')),
  avant boolean not null,
  apres boolean not null,
  par uuid,
  le timestamptz not null default now()
);
create index if not exists options_journal_org on options_journal (organisation_id, le desc);
alter table options_journal enable row level security;
revoke all on options_journal from anon, authenticated;
grant select on options_journal to authenticated;
drop policy if exists "l'éditeur lit le journal des options" on options_journal;
create policy "l'éditeur lit le journal des options" on options_journal for select to authenticated using (est_plateforme());

-- 5. Écriture des options : l'éditeur seul, par cette fonction. Le déclencheur refuse toute autre écriture de la colonne par un compte
--    connecté autre que l'éditeur, même si un « grant update (options) » ou une politique la rendait possible un jour (la 42 ne donne que nom, fuseau, langue ;
--    la 44 libelle_admin ; la 157 pays, indicatif, locale, devise).
create or replace function proteger_options_organisation() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.options is distinct from old.options and auth.uid() is not null and not est_plateforme() then
    raise exception 'Les options de l''organisation sont réglées par l''éditeur du logiciel.' using errcode = '42501';
  end if;
  return new;
end
$$;
drop trigger if exists proteger_options_organisation on organisations;
create trigger proteger_options_organisation before update of options on organisations
  for each row execute function proteger_options_organisation();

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
  insert into options_journal (organisation_id, option, avant, apres, par) values (p_org, p_option, not p_active, p_active, auth.uid());
  return apres;
end
$$;
revoke all on function regler_option_organisation(uuid, text, boolean) from public, anon;
grant execute on function regler_option_organisation(uuid, text, boolean) to authenticated;

-- 6. Réglages de la plateforme : lus par tout compte connecté, écrits par l'éditeur. contact_options : { libelle, lien }, lien en https:,
--    mailto: ou tel: (le texte affiché chez l'agence est « Disponible sur demande » et ce lien, jamais un prix).
create table if not exists plateforme_reglages (
  cle text primary key check (cle in ('contact_options')),
  valeur jsonb not null,
  maj_le timestamptz not null default now(),
  maj_par uuid
);
alter table plateforme_reglages enable row level security;
revoke all on plateforme_reglages from anon, authenticated;
grant select on plateforme_reglages to authenticated;
drop policy if exists "lire les réglages de la plateforme" on plateforme_reglages;
create policy "lire les réglages de la plateforme" on plateforme_reglages for select to authenticated using (true);

create or replace function regler_plateforme(p_cle text, p_valeur jsonb) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  lien text := btrim(coalesce(p_valeur ->> 'lien', ''));
  libelle text := btrim(coalesce(p_valeur ->> 'libelle', ''));
begin
  if not est_plateforme() then raise exception 'Réservé à l''éditeur du logiciel' using errcode = '42501'; end if;
  if p_cle is distinct from 'contact_options' then raise exception 'Réglage inconnu' using errcode = '22023'; end if;
  if lien = '' and libelle = '' then
    delete from plateforme_reglages where cle = p_cle;
    return;
  end if;
  if length(libelle) > 80 or length(lien) > 300 then raise exception 'Texte trop long' using errcode = '22023'; end if;
  if lien !~* '^(https://[^\s<>"]+|mailto:[^\s<>"@]+@[^\s<>"]+|tel:\+?[0-9 ().-]{4,30})$' then raise exception 'Lien refusé : https:, mailto: ou tel:' using errcode = '22023'; end if;
  -- maj_le : la valeur par défaut de la colonne (excluded la porte), sans lecture de l'horloge dans la fonction.
  insert into plateforme_reglages (cle, valeur, maj_par) values (p_cle, jsonb_build_object('libelle', libelle, 'lien', lien), auth.uid())
  on conflict (cle) do update set valeur = excluded.valeur, maj_le = excluded.maj_le, maj_par = excluded.maj_par;
end
$$;
revoke all on function regler_plateforme(text, jsonb) from public, anon;
grant execute on function regler_plateforme(text, jsonb) to authenticated;

-- 7. Verrou des tables : une politique restrictive par table, qui s'ajoute (ET) aux politiques existantes sans les toucher.
--    (select …) : évaluée une fois par requête. mon_organisation() suffit : un compte n'est membre que des entreprises de son organisation
--    (migration 42) et les politiques permissives ne rendent déjà que ses lignes. La clé de service (fonctions edge) n'est pas concernée
--    (bypassrls) : les fonctions edge ont leur propre verrou (supabase/functions/_socle/options.js).
do $$
declare
  t text;
  o text;
begin
  for t, o in select * from (values
    ('whatsapp_conversations', 'whatsapp'), ('whatsapp_messages', 'whatsapp'), ('whatsapp_propositions', 'whatsapp'),
    ('whatsapp_reglages', 'whatsapp'), ('whatsapp_evenements', 'whatsapp'), ('whatsapp_messages_nuit', 'whatsapp'),
    ('whatsapp_brouillons', 'whatsapp'), ('whatsapp_notes', 'whatsapp'), ('whatsapp_attributions', 'whatsapp'),
    ('agent_conversations', 'assistant'), ('agent_messages', 'assistant'), ('agent_cartes', 'assistant'),
    ('agent_fichiers', 'assistant'), ('agent_apprentissages', 'assistant'), ('agent_brouillons', 'assistant'),
    ('agent_arrets', 'assistant'), ('agent_reponses_non_vues', 'assistant'), ('assistant_retouches', 'assistant'),
    ('ameliorations', 'ameliorations'), ('ameliorations', 'assistant'),
    ('agent_memoire', 'assistant'), ('agent_memoire_journal', 'assistant')
  ) v(t, o) loop
    if to_regclass('public.' || t) is not null then
      execute format('drop policy if exists %I on %I', 'option ' || o, t);
      execute format('create policy %I on %I as restrictive for all to authenticated using ((select option_active(mon_organisation(), %L))) with check ((select option_active(mon_organisation(), %L)))', 'option ' || o, t, o, o);
    end if;
  end loop;
end
$$;

-- 8. Verrou des fonctions security definer (elles passent outre les politiques) : l'option entre dans les quatre gardes qu'elles appellent.
--    Corps repris tels quels des migrations 146, 148 et 133, plus la ligne de l'option. L10 (migration 167) qui retirera les slugs de
--    whatsapp_peut et whatsapp_lit_pour garde cette ligne : verif-options.mjs rejoue toutes les migrations et le vérifie.
create or replace function whatsapp_peut(e uuid, p text) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select p in ('whatsapp.lire', 'whatsapp.repondre', 'whatsapp.regler')
    and exists (select 1 from entites x where x.id = e and x.slug in ('secret', 'taxi')) -- code-en-dur: corps repris des migrations 146 et 148, slugs retirés par L10 (167)
    and option_active(organisation_de(e), 'whatsapp')
    and a_permission(e, p)
    and (voit_tout(e) or not exists (select 1 from membres m join roles r on r.id = m.role_id where m.user_id = auth.uid() and m.entite_id = e and coalesce(r.tous_droits, false)))
$$;

create or replace function whatsapp_lit_pour(p_user uuid, p_org uuid) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select option_active(p_org, 'whatsapp') and exists (
    select 1 from profils p
    where p.user_id = p_user and p.actif and p.organisation_id = p_org
      and (p.super_admin or exists (
        select 1 from membres m join roles r on r.id = m.role_id join entites e on e.id = m.entite_id
        where m.user_id = p_user and e.organisation_id = p_org and e.slug in ('secret', 'taxi') -- code-en-dur: corps repris des migrations 146 et 148, slugs retirés par L10 (167)
          and ((coalesce(r.tous_droits, false) and r.portee = 'toute') or 'whatsapp.lire' = any(r.permissions))
      ))
  )
$$;

create or replace function agent_ma_conversation(c uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from agent_conversations a
    where a.id = c and option_active(organisation_de(a.entite_id), 'assistant') and a_permission(a.entite_id, 'dossiers.ecrire') and (a.user_id = auth.uid() or agent_voit_equipe(a.entite_id))
  );
$$;

create or replace function agent_membre_de(u uuid, e uuid) returns boolean language sql stable security definer set search_path = public as $$
  select est_membre(e) and option_active(organisation_de(e), 'assistant') and exists (
    select 1 from profils p
    where p.user_id = u and p.actif
      and ((p.super_admin and p.organisation_id = organisation_de(e)) or exists (select 1 from membres m where m.user_id = u and m.entite_id = e))
  );
$$;

-- 9. Mémoire de l'assistant (migration 186, PR 385) : verrouillée derrière l'option « assistant » sans toucher la 186. Posé seulement si la
--    table existe : la 162 se rejoue après la 186 si celle-ci passe après elle (rejouable, même résultat).
--    * lecture : les deux politiques restrictives de la section 7, et memoire_pour_assistant (security definer) redéfinie avec l'option ;
--    * écriture : un déclencheur refuse l'ajout et la modification par un compte connecté sans l'option (memoire_retenir, _ajouter,
--      _modifier passent par lui). La suppression reste ouverte : la cascade d'un client ou d'une entreprise ne doit jamais être bloquée,
--      et retirer sa propre donnée n'ouvre rien.
create or replace function option_assistant_memoire() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is not null and not option_active(organisation_de(new.entite_id), 'assistant') then
    raise exception 'option_inactive:assistant' using errcode = '42501';
  end if;
  return new;
end
$$;
revoke all on function option_assistant_memoire() from public, anon, authenticated;
do $do$
begin
  if to_regclass('public.agent_memoire') is not null then
    execute 'drop trigger if exists option_assistant_memoire on agent_memoire';
    execute 'create trigger option_assistant_memoire before insert or update on agent_memoire for each row execute function option_assistant_memoire()';
  end if;
  if to_regprocedure('memoire_pour_assistant(uuid[], uuid[], boolean)') is not null then
    execute $fn$
create or replace function memoire_pour_assistant(p_entites uuid[], p_clients uuid[] default '{}', p_habitudes boolean default true) returns table (id uuid, entite_id uuid, client_id uuid, texte text, cree_le timestamptz) language sql stable security definer set search_path = public as $body$
  with permises as (
    select e from unnest(coalesce(p_entites, '{}')) as e
    where a_permission(e, 'dossiers.ecrire') and a_permission(e, 'partenaires.lire') and option_active(organisation_de(e), 'assistant')
  ),
  habitudes as (
    select m.id, m.entite_id, m.client_id, m.texte, m.cree_le, row_number() over (partition by m.entite_id order by m.cree_le desc, m.id) as rang
    from agent_memoire m join permises p on p.e = m.entite_id where m.client_id is null and coalesce(p_habitudes, true)
  ),
  souvenirs as (
    select m.id, m.entite_id, m.client_id, m.texte, m.cree_le, row_number() over (partition by m.client_id order by m.cree_le desc, m.id) as rang
    from agent_memoire m join permises p on p.e = m.entite_id
    where m.client_id = any ((coalesce(p_clients, '{}'))[1:8]) and memoire_client_visible(m.client_id)
  )
  select h.id, h.entite_id, h.client_id, h.texte, h.cree_le from habitudes h where h.rang <= 60
  union all
  select s.id, s.entite_id, s.client_id, s.texte, s.cree_le from souvenirs s where s.rang <= 20
$body$
$fn$;
  end if;
end
$do$;

commit;
