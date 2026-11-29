-- Retour en arrière de la migration 162 : les options ne ferment plus rien dans la base. Les quatre gardes reprennent leur corps des
-- migrations 146, 148 et 133, les politiques restrictives sont retirées, la contrainte revient à 'whatsapp' et 'assistant'.
-- 'ameliorations' est retirée des organisations qui l'avaient (sinon la contrainte refuse). Le journal des options et les réglages de la
-- plateforme sont supprimés. Aucune donnée de WhatsApp, de l'Assistant ni des améliorations n'est touchée. Rejouable.
-- À jouer seulement avant la migration 167 (L10) : après elle, les corps remis ici ramèneraient les slugs qu'elle retire.
begin;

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
    end if;
  end loop;
end
$$;

create or replace function whatsapp_peut(e uuid, p text) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select p in ('whatsapp.lire', 'whatsapp.repondre', 'whatsapp.regler')
    and exists (select 1 from entites x where x.id = e and x.slug in ('secret', 'taxi'))
    and a_permission(e, p)
    and (voit_tout(e) or not exists (select 1 from membres m join roles r on r.id = m.role_id where m.user_id = auth.uid() and m.entite_id = e and coalesce(r.tous_droits, false)))
$$;

create or replace function whatsapp_lit_pour(p_user uuid, p_org uuid) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from profils p
    where p.user_id = p_user and p.actif and p.organisation_id = p_org
      and (p.super_admin or exists (
        select 1 from membres m join roles r on r.id = m.role_id join entites e on e.id = m.entite_id
        where m.user_id = p_user and e.organisation_id = p_org and e.slug in ('secret', 'taxi')
          and ((coalesce(r.tous_droits, false) and r.portee = 'toute') or 'whatsapp.lire' = any(r.permissions))
      ))
  )
$$;

create or replace function agent_ma_conversation(c uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from agent_conversations a
    where a.id = c and a_permission(a.entite_id, 'dossiers.ecrire') and (a.user_id = auth.uid() or agent_voit_equipe(a.entite_id))
  );
$$;

create or replace function agent_membre_de(u uuid, e uuid) returns boolean language sql stable security definer set search_path = public as $$
  select est_membre(e) and exists (
    select 1 from profils p
    where p.user_id = u and p.actif
      and ((p.super_admin and p.organisation_id = organisation_de(e)) or exists (select 1 from membres m where m.user_id = u and m.entite_id = e))
  );
$$;

-- Mémoire de l'assistant : le déclencheur part, memoire_pour_assistant reprend le corps de la migration 186 à l'identique.
do $do$
begin
  if to_regclass('public.agent_memoire') is not null then
    execute 'drop trigger if exists option_assistant_memoire on agent_memoire';
  end if;
  if to_regprocedure('memoire_pour_assistant(uuid[], uuid[], boolean)') is not null then
    execute $fn$
create or replace function memoire_pour_assistant(p_entites uuid[], p_clients uuid[] default '{}', p_habitudes boolean default true) returns table (id uuid, entite_id uuid, client_id uuid, texte text, cree_le timestamptz) language sql stable security definer set search_path = public as $body$
  with permises as (
    select e from unnest(coalesce(p_entites, '{}')) as e
    where a_permission(e, 'dossiers.ecrire') and a_permission(e, 'partenaires.lire')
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
drop function if exists option_assistant_memoire();

drop function if exists regler_plateforme(text, jsonb);
drop table if exists plateforme_reglages;
drop function if exists regler_option_organisation(uuid, text, boolean);
drop trigger if exists proteger_options_organisation on organisations;
drop function if exists proteger_options_organisation();
drop table if exists options_journal;
drop function if exists option_active(uuid, text);

update organisations set options = array_remove(options, 'ameliorations') where 'ameliorations' = any (options);
alter table organisations drop constraint if exists organisations_options_check;
alter table organisations add constraint organisations_options_check check (options <@ array['whatsapp', 'assistant']);

commit;
