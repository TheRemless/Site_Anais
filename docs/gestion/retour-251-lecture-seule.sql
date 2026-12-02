-- Retour en arrière de la migration 251 (après retour-253 et retour-252) : le statut n'a plus d'effet, les fonctions reprennent leur
-- définition d'avant, seul le texte greffé est retiré (celui de la 247 reste). Les verrous partent de toutes les tables, y compris de celles
-- créées après la 251. Aucune donnée touchée. À jouer avant retour-249.
begin;
do $$ begin if to_regprocedure('public.mon_abonnement()') is not null then raise exception 'Jouer d''abord les retours 253 et 252'; end if; end $$;
set local lock_timeout = '4s';
-- Le déclencheur abonnement_ddl (250) ne regreffe pas ce que ce retour défait.
set local gestion.raccord = 'oui';

do $do$
declare
  g record;
  t record;
  def text;
begin
  for g in select * from (values
    ('est_super_admin()', 'select super_admin', 'select acces <> ''coupe'' and super_admin'),
    ('est_super_admin()', 'organisation_id is not null from', 'organisation_id is not null and mon_organisation() is not null from'),
    ('a_permission(uuid,text)', 'code = any (permissions_dans(e))', 'coalesce(code = any (permissions_dans(e)), false)'),
    ('etat_mise_en_route(uuid)', '(est_super_admin() and v_org = mon_organisation())', '(est_super_admin() and coalesce(v_org = mon_organisation(), false))'),
    ('sauvegarde_etat()', '(mon_organisation() = organisation_editrice()', '(coalesce(mon_organisation() = organisation_editrice(), false)'),
    ('assistant_budget_etat()', '(mon_organisation() = organisation_editrice()', '(coalesce(mon_organisation() = organisation_editrice(), false)'),
    ('regler_plafond_assistant(numeric,smallint)', '(est_super_admin() and mon_organisation() = organisation_editrice())', '(est_super_admin() and coalesce(mon_organisation() = organisation_editrice(), false))'),
    ('site_poser_turnstile(uuid,text)', '(est_super_admin() and s.organisation_id = mon_organisation())', '(est_super_admin() and coalesce(s.organisation_id = mon_organisation(), false))'),
    ('fusionner_clients(uuid,uuid)', 'organisation_de(g.entite_id) = mon_organisation() and organisation_de(a.entite_id) = mon_organisation()', 'coalesce(organisation_de(g.entite_id) = mon_organisation() and organisation_de(a.entite_id) = mon_organisation(), false)'),
    ('mon_organisation()', 'user_id = auth.uid() and', 'user_id = auth.uid() and acces <> ''coupe'' and'),
    ('whatsapp_peut_ecrire(uuid)', 'where c.id = p_conversation and whatsapp_ecrit(', 'where c.id = p_conversation and organisation_peut_ecrire(c.organisation_id) and whatsapp_ecrit('),
    ('quota_ia_reserver(uuid,text,uuid,numeric,text)', '  -- Le verrou : la ligne du quota de l''organisation', '  if not organisation_peut_ecrire(p_org) then return jsonb_build_object(''ok'', false, ''raison'', ''option_inactive'', ''option'', case when p_famille = ''banque'' then ''banque'' else ''assistant'' end, ''cause'', ''abonnement''); end if;
  -- Le verrou : la ligne du quota de l''organisation'),
    ('whatsapp_nuit_motif(uuid,timestamptz)', 'if c.telephone is null then motif := ''sans_numero''; return; end if;', 'if c.telephone is null then motif := ''sans_numero''; return; end if;
  if not organisation_peut_ecrire(c.organisation_id) then motif := ''abonnement''; return; end if;'),
    ('partenaire_acces_de(uuid)', 'and pr.actif and not pr.super_admin', 'and organisation_ouverte(pr.organisation_id) and pr.actif and not pr.super_admin'),
    ('fermeture_en_cours(uuid)', 'p_org = mon_organisation()', 'p_org = organisation_du_compte()'),
    ('fermeture_etat(uuid)', 'org uuid := mon_organisation();', 'org uuid := organisation_du_compte();'),
    ('demander_fermeture(text)', 'org uuid := mon_organisation();', 'org uuid := organisation_du_compte();'),
    ('annuler_fermeture(uuid)', 'org uuid := mon_organisation();', 'org uuid := organisation_du_compte();'),
    ('export_tables(uuid)', 'org uuid := mon_organisation();', 'org uuid := organisation_du_compte();'),
    ('export_page(text,integer,integer,uuid)', 'org uuid := mon_organisation();', 'org uuid := organisation_du_compte();'),
    ('fermeture_en_cours(uuid)', 'est_super_admin()', 'administre_son_compte()'),
    ('fermeture_etat(uuid)', 'est_super_admin()', 'administre_son_compte()'),
    ('demander_fermeture(text)', 'est_super_admin()', 'administre_son_compte()'),
    ('annuler_fermeture(uuid)', 'est_super_admin()', 'administre_son_compte()'),
    ('export_tables(uuid)', 'est_super_admin()', 'administre_son_compte()'),
    ('export_page(text,integer,integer,uuid)', 'est_super_admin()', 'administre_son_compte()'),
    ('noter_export(integer,uuid)', 'est_super_admin()', 'administre_son_compte()')
  ) v(fn, ancre, greffe) loop
    continue when to_regprocedure('public.' || g.fn) is null;
    def := pg_get_functiondef(to_regprocedure('public.' || g.fn));
    continue when position(g.greffe in def) = 0;
    execute replace(def, g.greffe, g.ancre);
  end loop;
  for t in select tgrelid::regclass::text r, tgname n from pg_trigger where not tgisinternal and tgname in ('a_verrou_abonnement', 'a_verrou_abonnement_ligne', 'a_verrou_service') loop
    execute format('drop trigger %I on %s', t.n, t.r);
  end loop;
end
$do$;

drop policy if exists "abonnement : ajouter un fichier" on storage.objects;
drop policy if exists "abonnement : remplacer un fichier" on storage.objects;
drop policy if exists "abonnement : supprimer un fichier" on storage.objects;
drop policy if exists "abonnement : exporter ses fichiers" on storage.objects;
drop function if exists abonnement_alerter_verrou();
drop function if exists verifier_verrou_abonnement();
drop function if exists poser_verrou_abonnement();
drop function if exists abonnement_tables_sans_verrou();
drop function if exists verrou_abonnement();
drop function if exists verrou_service();
drop function if exists verrou_abonnement_exemptions();
drop function if exists dossiers_a_exporter();
drop function if exists organisation_ecrit();
drop function if exists administre_son_compte();
drop function if exists organisation_du_compte();
drop trigger if exists organisations_acces on organisations;
drop trigger if exists profils_acces on profils;
drop function if exists organisations_acces();
drop function if exists profils_acces();
alter table profils drop column if exists acces;
drop function if exists acces_du_statut(text);
commit;
