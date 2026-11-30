-- Retour en arrière de la migration 162 : les options ne ferment plus rien dans la base. Les gardes perdent leur greffe et redeviennent
-- leur définition d'avant, les politiques restrictives sont retirées, la contrainte revient à 'whatsapp' et 'assistant'.
-- 'ameliorations' est retirée des organisations qui l'avaient (sinon la contrainte refuse). Le journal des options et les réglages de la
-- plateforme sont supprimés. Aucune donnée de WhatsApp, de l'Assistant ni des améliorations n'est touchée. Rejouable.
-- Valable aussi après une redéfinition des gardes (L10, migration 167) : seul le texte greffé est retiré, le reste de la définition en place reste.
begin;

-- La 192 (mémoire) s'appuie sur option_active : son retour passe avant celui-ci.
do $g$ begin if to_regproc('option_assistant_memoire') is not null then raise exception 'Jouer d''abord retour-192-option-memoire.sql'; end if; end $g$;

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

-- Les greffes de la 162 sont retirées : chaque garde redevient sa définition d'avant, au caractère près (verif-options.mjs compare).
do $do$
declare
  g record;
  def text;
begin
  for g in select * from (values
    ('whatsapp_peut(uuid,text)', 'and a_permission(e, p)', 'and option_active(organisation_de(e), ''whatsapp'') and a_permission(e, p)'),
    ('whatsapp_lit_pour(uuid,uuid)', 'select exists (', 'select option_active(p_org, ''whatsapp'') and exists ('),
    ('agent_ma_conversation(uuid)', 'where a.id = c and a_permission(', 'where a.id = c and option_active(organisation_de(a.entite_id), ''assistant'') and a_permission('),
    ('agent_membre_de(uuid,uuid)', 'select est_membre(e) and exists (', 'select est_membre(e) and option_active(organisation_de(e), ''assistant'') and exists ('),
    ('reessayer_agent_reponse(uuid,uuid)', 'if auth.uid() is null or p_jeton is null then return jsonb_build_object(''ok'', false, ''raison'', ''introuvable''); end if;', 'if auth.uid() is null or p_jeton is null then return jsonb_build_object(''ok'', false, ''raison'', ''introuvable''); end if;
  if not option_active(organisation_de((select a.entite_id from agent_conversations a where a.id = p_conversation)), ''assistant'') then return jsonb_build_object(''ok'', false, ''raison'', ''introuvable''); end if;')
  ) v(fn, ancre, greffe) loop
    continue when to_regprocedure(g.fn) is null;
    def := pg_get_functiondef(to_regprocedure(g.fn));
    continue when position(g.greffe in def) = 0;
    execute replace(def, g.greffe, g.ancre);
  end loop;
end
$do$;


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
