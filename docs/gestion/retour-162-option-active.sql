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
    ('ameliorations', 'ameliorations'), ('ameliorations', 'assistant')
  ) v(t, o) loop
    if to_regclass('public.' || t) is not null then
      execute format('drop policy if exists %I on %I', 'option ' || o, t);
    end if;
  end loop;
end
$$;

create or replace function whatsapp_peut(e uuid, p text) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select p in ('whatsapp.lire', 'whatsapp.repondre', 'whatsapp.regler')
    and exists (select 1 from entites x where x.id = e and x.slug in ('secret', 'taxi')) -- code-en-dur: corps repris des migrations 146 et 148, slugs retirés par L10 (167)
    and a_permission(e, p)
    and (voit_tout(e) or not exists (select 1 from membres m join roles r on r.id = m.role_id where m.user_id = auth.uid() and m.entite_id = e and coalesce(r.tous_droits, false)))
$$;

create or replace function whatsapp_lit_pour(p_user uuid, p_org uuid) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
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
