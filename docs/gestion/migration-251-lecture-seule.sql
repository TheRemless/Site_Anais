-- Gestion : migration 251 (lot V6, 02.12.2026), l'effet réel du statut, imposé par la base.
-- Retour en arrière : retour-251-lecture-seule.sql. Idempotente. Après la 250. Contrôle : verif-abonnement.mjs.
--
-- profils.acces recopie sur chaque compte ce que permet le statut de son organisation : « complet », « lecture » ou « coupe ». Deux déclencheurs
-- la tiennent, personne ne l'écrit. Les deux questions posées à chaque requête se répondent ainsi par la ligne du compte, déjà lue :
--   * lire : mon_organisation() ne rend rien à un compte « coupe » et est_super_admin() répond non. Toutes les politiques et toutes les gardes
--     passent par ces deux fonctions. Elles se ferment ENSEMBLE : un compte reconnu administrateur a toujours une organisation ;
--   * écrire : un déclencheur « avant instruction » sur chaque table refuse un compte qui n'est pas « complet ».
--
-- Pourquoi un déclencheur et pas une condition dans les politiques d'écriture : il voit aussi les écritures des fonctions « security definer »
-- (encaisser, fusionner, annuler, émettre…), que les politiques ne voient pas, il se lit une fois par instruction quel que soit le nombre de
-- lignes, et il ne touche aucune politique de public (la migration 245 les compare).
--
-- Ce qui vient du monde extérieur n'est JAMAIS refusé, quel que soit le statut : message WhatsApp reçu, accusé de remise, événement brut,
-- demande du site. Ces écritures sont faites sous la clé de service, sans personne connectée (auth.uid() vide), et le déclencheur sort aussitôt.
-- Ce que les fonctions edge ne doivent plus faire pour l'agence est fermé dans les fonctions qu'elles interrogent avant d'agir :
--   * whatsapp_peut_ecrire : envoyer un message, un voucher, une pièce, préparer une réponse (whatsapp-envoi, whatsapp-preparer, agent) ;
--   * whatsapp_nuit_motif : le message automatique de nuit ;
--   * quota_ia_reserver : tout appel à l'IA (agent, assistant, whatsapp, banque).
--
-- Une agence en lecture seule ou suspendue peut toujours exporter ses données, demander ou annuler sa fermeture (migration 249) : ces fonctions
-- demandent l'organisation du compte par organisation_du_compte(), qui ignore la suspension, et les fichiers s'ouvrent à son administration.
--
-- Effacer une personne qui le demande reste possible en lecture seule (obligation légale) : les fonctions de la 248 posent « gestion.effacement » le
-- temps de leur geste. Le drapeau se lit dans la condition du déclencheur, où current_user est encore celui qui écrit : il ne vaut que depuis une
-- fonction de la base, jamais pour une écriture directe par l'API, même si quelqu'un parvenait à le poser.
--
-- mon_organisation() et est_super_admin() sont greffées, pas réécrites : la migration 247 (second facteur) y ajoute session_admise(), avant ou
-- après celle-ci. Une définition inattendue arrête la migration.
--
-- La Banque écrit avec la clé de service pour le compte d'une personne, et rien n'y arrive du monde extérieur : ses tables se ferment aussi à la
-- clé de service quand l'agence ne peut pas écrire (verrou_service).
--
-- Pour Zwald : le statut est « actif » et la contrainte de la 250 l'y maintient, donc ses comptes sont « complet » et chaque question répond comme avant.

begin;

do $$
begin
  if to_regprocedure('public.organisation_transition(uuid,text,text,boolean)') is null then raise exception 'migration 251 : jouer d''abord la 250'; end if;
  if to_regprocedure('public.quota_ia_reserver(uuid,text,uuid,numeric,text)') is null or to_regprocedure('public.whatsapp_peut_ecrire(uuid)') is null
     or to_regprocedure('public.partenaire_acces_de(uuid)') is null or to_regprocedure('public.whatsapp_nuit_motif(uuid,timestamptz)') is null then
    raise exception 'migration 251 : jouer d''abord les migrations 125, 134, 146 et 231';
  end if;
end
$$;
set local lock_timeout = '4s';

-- ---- 1. L'accès, recopié sur chaque compte ------------------------------------------------------------------------------------------------
create or replace function acces_du_statut(p_statut text) returns text language sql immutable set search_path = public, pg_temp as $$
  select case when p_statut = 'suspendu' then 'coupe' when p_statut = 'lecture_seule' then 'lecture' else 'complet' end
$$;
revoke all on function acces_du_statut(text) from public, anon, authenticated;
alter table profils add column if not exists acces text not null default 'complet' check (acces in ('complet', 'lecture', 'coupe'));
comment on column profils.acces is 'Ce que le statut de l''organisation permet au compte (migration 251). Écrite par déclencheur seulement.';

create or replace function organisations_acces() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update profils set acces = acces_du_statut(new.statut) where organisation_id = new.id and acces <> acces_du_statut(new.statut);
  return null;
end
$$;
drop trigger if exists organisations_acces on organisations;
create trigger organisations_acces after update of statut on organisations for each row when (old.statut is distinct from new.statut) execute function organisations_acces();
-- À la création ou au rattachement d'un compte, et si quelqu'un écrivait la colonne : la vérité est relue. « for share » : un compte créé
-- pendant un passage de statut attend sa fin.
create or replace function profils_acces() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  new.acces := coalesce((select acces_du_statut(o.statut) from organisations o where o.id = new.organisation_id for share), 'complet');
  return new;
end
$$;
drop trigger if exists profils_acces on profils;
create trigger profils_acces before insert or update of organisation_id, acces on profils for each row execute function profils_acces();
revoke all on function organisations_acces(), profils_acces() from public, anon, authenticated;
update profils p set acces = acces_du_statut(o.statut) from organisations o where o.id = p.organisation_id and p.acces <> acces_du_statut(o.statut);

-- ---- 2. Écrire -----------------------------------------------------------------------------------------------------------------------------
create or replace function verrou_abonnement() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_pile text;
begin
  -- Personne de connecté : clé de service, tâche planifiée, message reçu. Compte « complet » : une ligne lue par sa clé, et c'est tout.
  if auth.uid() is not null and exists (select 1 from profils where user_id = auth.uid() and acces <> 'complet') then
    -- Effacer une personne reste permis (248). Le réglage « gestion.effacement » ne suffit pas : une des fonctions d'effacement doit être en train de
    -- s'exécuter, ce que la pile d'appels dit et qu'un compte ne peut pas imiter.
    if current_setting('gestion.effacement', true) = 'oui' then
      get diagnostics v_pile = pg_context;
      if v_pile ~ '(^|\n)[^"\n]*\m(effacer_personne|effacer_personne_interne|rejouer_effacements|fichiers_a_vider|fichiers_vides)\(' then return case when tg_level = 'ROW' then coalesce(new, old) end; end if;
    end if;
    raise exception 'Outil en lecture seule : rien n''a été enregistré. L''abonnement de l''agence est à régler.' using errcode = '42501', hint = 'abonnement_lecture_seule';
  end if;
  return case when tg_level = 'ROW' then coalesce(new, old) end;
end
$$;
revoke all on function verrou_abonnement() from public, anon, authenticated;

-- Les tables laissées ouvertes, avec leur raison. Aucune ne crée ni ne modifie une donnée de travail de l'agence. verif-abonnement.mjs refuse un nom
-- qui ne désigne aucune table, sauf ceux des migrations 247 et 249, attendues.
create or replace function verrou_abonnement_exemptions() returns text[] language sql immutable set search_path = public, pg_temp as $$
  select array[
    -- la sécurité des comptes : son second facteur (247)
    'second_facteur_codes', 'second_facteur_exigences', 'second_facteur_revocations',
    -- lire ses notifications, régler ses préférences et ses appareils
    'abonnements_push', 'notifications', 'notifications_envois', 'notifications_presence', 'notifications_evenements', 'preferences_notifications',
    -- arrêter une réponse en cours, effacer la pastille d'une réponse lue
    'agent_arrets', 'agent_reponses_non_vues',
    -- régler son abonnement (aucun droit direct, seulement par ses fonctions), demander ou annuler sa fermeture (249), et le journal qui le note
    'abonnements_organisation', 'abonnements_historique', 'abonnements_encaissements', 'fermetures_organisation', 'journal'
  ]
$$;
revoke all on function verrou_abonnement_exemptions() from public, anon, authenticated;

-- Pose ce qui manque, et rien d'autre : le verrou des tables qui ne l'ont pas, et le raccord des fonctions du départ (abonnement_raccorder, 250).
-- Appelée ici, puis par le déclencheur abonnement_ddl (250) à chaque table ou fonction du départ créée. Chaque heure aussi par cron-abonnement.sql.
-- Les comptes : chacun change sa langue et son rappel, l'administration retire l'accès ou le droit d'administration d'une personne partie. Jamais
-- l'inverse, ni un nom, ni un compte ajouté.
-- Trois tables s'écrivent aussi en lisant : la conversation ouverte devient lue, un relevé téléchargé est daté, l'agence prête est datée. Leur
-- verrou de modification compare la ligne sans ces colonnes. organisations.statut y est aussi : seule organisation_transition() l'écrit.
-- Les tables de public sans verrou et sans exemption, quel que soit le rôle qui les a créées.
create or replace function abonnement_tables_sans_verrou() returns text[] language sql stable set search_path = public, pg_temp as $$
  select coalesce(array_agg(c.relname::text order by c.relname), '{}') from pg_class c
  where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and not c.relispartition and not (c.relname = any (verrou_abonnement_exemptions()))
    and not exists (select 1 from pg_trigger d where d.tgrelid = c.oid and d.tgname = 'a_verrou_abonnement')
$$;
create or replace function poser_verrou_abonnement() returns integer language plpgsql set search_path = public, pg_temp as $$
declare
  t text;
  libres text[];
  n integer := 0;
begin
  foreach t in array abonnement_tables_sans_verrou() loop
   begin
    libres := case t
      when 'profils' then array['langue', 'rappel_h1', 'actif', 'super_admin']
      when 'organisations' then array['statut', 'pret_le']
      when 'whatsapp_conversations' then array['non_lus', 'non_lu_manuel', 'updated_at']
      when 'fiduciaire_releves' then array['telecharge_le'] end;
    if libres is null then
      execute format('create trigger a_verrou_abonnement before insert or update or delete on %I for each statement execute function verrou_abonnement()', t);
    else
      execute format('create trigger a_verrou_abonnement before insert or delete on %I for each statement execute function verrou_abonnement()', t);
      execute format('create or replace trigger a_verrou_abonnement_ligne before update on %I for each row when ((to_jsonb(new) - %L::text[]) is distinct from (to_jsonb(old) - %L::text[])%s) execute function verrou_abonnement()', t, libres, libres,
        case when t = 'profils' then ' or (new.actif and not old.actif) or (new.super_admin and not old.super_admin)' else '' end);
    end if;
    n := n + 1;
   -- Une table qui n'est pas à nous n'empêche pas de verrouiller les autres. verifier_verrou_abonnement() la nomme.
   exception when others then raise warning 'abonnement : verrou non posé sur % (%)', t, sqlerrm;
   end;
  end loop;
  -- Vider les fichiers d'une personne effacée (248) : seulement ceux que l'effacement a mis dans sa file.
  if to_regprocedure('public.peut_vider_fichier(text,text)') is not null and exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'abonnement : supprimer un fichier' and qual not like '%peut_vider_fichier%') then
    alter policy "abonnement : supprimer un fichier" on storage.objects using (bucket_id is not null and ((select organisation_ecrit()) or peut_vider_fichier(bucket_id, name)));
  end if;
  perform abonnement_raccorder(false);
  return n;
end
$$;
-- Le contrôle : il fait échouer une migration, jamais un ordre ordinaire. À appeler à la fin de toute migration qui suit.
create or replace function verifier_verrou_abonnement() returns void language plpgsql set search_path = public, pg_temp as $$
declare
  t text[];
begin
  perform poser_verrou_abonnement();
  t := abonnement_tables_sans_verrou();
  if cardinality(t) > 0 then
    raise exception 'abonnement : table(s) sans verrou de lecture seule : %. Leur propriétaire joue poser_verrou_abonnement(), ou elles s''ajoutent à verrou_abonnement_exemptions() avec leur raison.', array_to_string(t, ', ');
  end if;
end
$$;
-- La nuit (cron-abonnement.sql) : le même contrôle, qui prévient l'éditeur au lieu d'échouer, par le canal du plafond des fermetures et une fois par jour au
-- plus. Toute panne du contrôle compte, pas seulement une table sans verrou.
create or replace function abonnement_alerter_verrou() returns text language plpgsql set search_path = public, pg_temp as $$
declare
  v_detail text;
begin
  begin
    perform verifier_verrou_abonnement();
    return null;
  exception when others then v_detail := left(sqlerrm, 300);
  end;
  perform notifier_sans_echec(organisation_editrice(), 'abonnement.restreint', '{"plateforme": true}', jsonb_build_object(
    'textes', (select jsonb_object_agg(l.key, l.value || jsonb_build_object('corps', left((l.value ->> 'corps') || ' ' || v_detail, 400))) from jsonb_each(abonnement_textes('verrou', null, null)) l),
    'evenement', 'verrou', 'lien', '#/agences'), 'verrou:' || jour_organisation(organisation_editrice()));
  return v_detail;
end
$$;
revoke all on function abonnement_tables_sans_verrou(), poser_verrou_abonnement(), verifier_verrou_abonnement(), abonnement_alerter_verrou() from public, anon, authenticated;

-- ---- 3. L'organisation du compte, suspendue ou non ------------------------------------------------------------------------------------------------
-- Pour ce qui reste ouvert à une agence suspendue : lire son abonnement, exporter, partir. Une session sans son second facteur (247, si elle est là)
-- ne reçoit rien, comme mon_organisation().
create or replace function organisation_du_compte() returns uuid language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  admise boolean := true;
begin
  if to_regprocedure('public.session_admise()') is not null then execute 'select public.session_admise()' into admise; end if;
  if not admise then return null; end if;
  return (select organisation_id from profils where user_id = auth.uid() and actif);
end
$$;
-- Administre-t-elle son organisation, suspendue ou non ? Pour les mêmes gestes seulement ; partout ailleurs, est_super_admin().
create or replace function administre_son_compte() returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select p.super_admin and p.organisation_id = organisation_du_compte() from profils p where p.user_id = auth.uid()), false)
$$;
-- La même question pour les politiques du stockage, évaluée une fois par requête. Une session sans son second facteur : faux. Sans organisation
-- (compte en attente) : vrai, les autres droits décident.
create or replace function organisation_ecrit() returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select p.acces = 'complet' and organisation_du_compte() is not null from profils p where p.user_id = auth.uid() and p.organisation_id is not null), true)
$$;
-- Les dossiers de fichiers (organisation et entreprises) qu'une administration suspendue télécharge encore. Vide pour tout autre compte : les
-- politiques habituelles décident.
create or replace function dossiers_a_exporter() returns text[] language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(array_agg(x.id::text), '{}')
  from (select p.organisation_id org from profils p where p.user_id = auth.uid() and p.acces = 'coupe' and administre_son_compte()) m
    cross join lateral (select m.org id union all select e.id from entites e where e.organisation_id = m.org) x
$$;
revoke all on function organisation_du_compte(), administre_son_compte() from public, anon, authenticated;
revoke all on function organisation_ecrit(), dossiers_a_exporter() from public, anon;
grant execute on function organisation_ecrit(), dossiers_a_exporter() to authenticated;


-- ---- 4. Les fichiers ---------------------------------------------------------------------------------------------------------------------
-- storage.objects appartient à Supabase : pas de déclencheur, trois politiques restrictives. La question ne dépend pas de la ligne
-- (« bucket_id » y figure pour la migration 73, qui refuse toute politique de fichiers qui ne nomme pas son panier).
drop policy if exists "abonnement : ajouter un fichier" on storage.objects;
create policy "abonnement : ajouter un fichier" on storage.objects as restrictive for insert to authenticated with check (bucket_id is not null and (select organisation_ecrit()));
drop policy if exists "abonnement : remplacer un fichier" on storage.objects;
create policy "abonnement : remplacer un fichier" on storage.objects as restrictive for update to authenticated using (bucket_id is not null and (select organisation_ecrit())) with check (bucket_id is not null and (select organisation_ecrit()));
drop policy if exists "abonnement : supprimer un fichier" on storage.objects;
create policy "abonnement : supprimer un fichier" on storage.objects as restrictive for delete to authenticated using (bucket_id is not null and (select organisation_ecrit()));
drop policy if exists "abonnement : exporter ses fichiers" on storage.objects;
create policy "abonnement : exporter ses fichiers" on storage.objects for select to authenticated using (bucket_id in ('pieces', 'images-entreprises', 'banque-pieces', 'whatsapp') and split_part(name, '/', 1) = any ((select dossiers_a_exporter())::text[]));

-- Les verrous des tables et les raccords aux 248 et 249, si elles sont là.
select verifier_verrou_abonnement();

-- ---- 5. Les greffes -----------------------------------------------------------------------------------------------------------------------
-- Les deux fonctions d'identité d'abord, avec leur garde : l'une des quatre définitions connues (avec ou sans la 247, avec ou sans celle-ci).
do $do$
declare
  def text := pg_get_functiondef('public.mon_organisation()'::regprocedure);
  corps text := btrim(regexp_replace((select prosrc from pg_proc where oid = 'public.mon_organisation()'::regprocedure), '\s+', ' ', 'g'));
begin
  if corps not in (
    'select organisation_id from profils where user_id = auth.uid() and actif',
    'select organisation_id from profils where user_id = auth.uid() and actif and session_admise()',
    'select organisation_id from profils where user_id = auth.uid() and acces <> ''coupe'' and actif',
    'select organisation_id from profils where user_id = auth.uid() and acces <> ''coupe'' and actif and session_admise()') then
    raise exception 'migration 251 : définition inattendue de mon_organisation() : %', corps;
  end if;
  if position('acces <> ''coupe''' in def) = 0 then execute replace(def, 'user_id = auth.uid() and', 'user_id = auth.uid() and acces <> ''coupe'' and'); end if;
  def := pg_get_functiondef('public.est_super_admin()'::regprocedure);
  corps := replace(btrim(regexp_replace((select prosrc from pg_proc where oid = 'public.est_super_admin()'::regprocedure), '\s+', ' ', 'g')), ' and mon_organisation() is not null', '');
  if corps not in (
    'select coalesce((select super_admin and actif and organisation_id is not null from profils where user_id = auth.uid()), false)',
    'select coalesce((select super_admin and actif and session_admise() and organisation_id is not null from profils where user_id = auth.uid()), false)',
    'select coalesce((select acces <> ''coupe'' and super_admin and actif and organisation_id is not null from profils where user_id = auth.uid()), false)',
    'select coalesce((select acces <> ''coupe'' and super_admin and actif and session_admise() and organisation_id is not null from profils where user_id = auth.uid()), false)') then
    raise exception 'migration 251 : définition inattendue de est_super_admin() : %', corps;
  end if;
  def := replace(def, 'select super_admin', 'select acces <> ''coupe'' and super_admin');
  -- Les deux fonctions se ferment ensemble, quoi qu'une migration future ajoute à mon_organisation() : sans organisation, aucun droit d'administration.
  if position('mon_organisation() is not null' in def) = 0 then def := replace(def, 'organisation_id is not null from', 'organisation_id is not null and mon_organisation() is not null from'); end if;
  if position('mon_organisation() is not null' in def) = 0 or position('acces <> ''coupe''' in def) = 0 then raise exception 'migration 251 : greffe de est_super_admin() impossible'; end if;
  execute def;
  -- a_permission() rend vrai ou faux, jamais « inconnu » : « if not a_permission(…) » refuse toujours ce qui n'est pas accordé.
  corps := btrim(regexp_replace((select prosrc from pg_proc where oid = 'public.a_permission(uuid,text)'::regprocedure), '\s+', ' ', 'g'));
  if corps = 'select code = any (permissions_dans(e))' then
    execute replace(pg_get_functiondef('public.a_permission(uuid,text)'::regprocedure), 'code = any (permissions_dans(e))', 'coalesce(code = any (permissions_dans(e)), false)');
  elsif corps <> 'select coalesce(code = any (permissions_dans(e)), false)' then raise exception 'migration 251 : définition inattendue de a_permission() : %', corps;
  end if;
end
$do$;

-- Les fonctions que les fonctions edge interrogent avant d'agir. L'IA refusée rend la raison « option_inactive », que les fonctions déployées
-- savent déjà dire, et « cause » pour leur version suivante.
do $do$
declare
  g record;
  def text;
begin
  for g in select * from (values
    ('whatsapp_peut_ecrire(uuid)', 'where c.id = p_conversation and whatsapp_ecrit(', 'where c.id = p_conversation and organisation_peut_ecrire(c.organisation_id) and whatsapp_ecrit('),
    ('quota_ia_reserver(uuid,text,uuid,numeric,text)', '  -- Le verrou : la ligne du quota de l''organisation', '  if not organisation_peut_ecrire(p_org) then return jsonb_build_object(''ok'', false, ''raison'', ''option_inactive'', ''option'', case when p_famille = ''banque'' then ''banque'' else ''assistant'' end, ''cause'', ''abonnement''); end if;
  -- Le verrou : la ligne du quota de l''organisation'),
    ('whatsapp_nuit_motif(uuid,timestamptz)', 'if c.telephone is null then motif := ''sans_numero''; return; end if;', 'if c.telephone is null then motif := ''sans_numero''; return; end if;
  if not organisation_peut_ecrire(c.organisation_id) then motif := ''abonnement''; return; end if;'),
    ('partenaire_acces_de(uuid)', 'and pr.actif and not pr.super_admin', 'and organisation_ouverte(pr.organisation_id) and pr.actif and not pr.super_admin'),
    -- Une garde « if not (… = mon_organisation()) » comparée au vide ne vaut ni vrai ni faux : elle doit refuser, quoi que deviennent les fonctions d'identité.
    ('etat_mise_en_route(uuid)', '(est_super_admin() and v_org = mon_organisation())', '(est_super_admin() and coalesce(v_org = mon_organisation(), false))'),
    ('sauvegarde_etat()', '(mon_organisation() = organisation_editrice()', '(coalesce(mon_organisation() = organisation_editrice(), false)'),
    ('assistant_budget_etat()', '(mon_organisation() = organisation_editrice()', '(coalesce(mon_organisation() = organisation_editrice(), false)'),
    ('regler_plafond_assistant(numeric,smallint)', '(est_super_admin() and mon_organisation() = organisation_editrice())', '(est_super_admin() and coalesce(mon_organisation() = organisation_editrice(), false))'),
    ('site_poser_turnstile(uuid,text)', '(est_super_admin() and s.organisation_id = mon_organisation())', '(est_super_admin() and coalesce(s.organisation_id = mon_organisation(), false))'),
    ('fusionner_clients(uuid,uuid)', 'organisation_de(g.entite_id) = mon_organisation() and organisation_de(a.entite_id) = mon_organisation()', 'coalesce(organisation_de(g.entite_id) = mon_organisation() and organisation_de(a.entite_id) = mon_organisation(), false)')
  ) v(fn, ancre, greffe) loop
    def := pg_get_functiondef(to_regprocedure('public.' || g.fn));
    continue when position(g.greffe in def) > 0;
    if array_length(string_to_array(def, g.ancre), 1) <> 2 then raise exception 'migration 251 : ancre introuvable dans %', g.fn; end if;
    execute replace(def, g.ancre, g.greffe);
  end loop;
end
$do$;

-- ---- 6. La Banque, pour la clé de service ---------------------------------------------------------------------------------------------------
create or replace function verrou_service() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if exists (select 1 from organisations where id = coalesce(new.organisation_id, old.organisation_id) and statut not in ('essai', 'actif', 'impaye')) then
    raise exception 'Outil en lecture seule : rien n''a été enregistré. L''abonnement de l''agence est à régler.' using errcode = '42501', hint = 'abonnement_lecture_seule';
  end if;
  return coalesce(new, old);
end
$$;
revoke all on function verrou_service() from public, anon, authenticated;
do $$
declare
  t text;
begin
  foreach t in array array['banque_comptes', 'banque_comptes_secrets', 'banque_imports', 'banque_mouvements', 'banque_rapprochements', 'banque_questions'] loop
    execute format('create or replace trigger a_verrou_service before insert or update or delete on %I for each row when (current_user = ''service_role'') execute function verrou_service()', t);
  end loop;
end
$$;

-- Les fonctions de la 249 présentes doivent être raccordées : ici une ancre perdue arrête tout, une tâche planifiée s'en contenterait d'un avertissement.
do $$
begin
  if exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname in ('fermeture_en_cours', 'fermeture_etat', 'demander_fermeture', 'annuler_fermeture', 'export_tables', 'export_page', 'noter_export') and (prosrc like '%est_super_admin()%' or prosrc not like '%organisation_du_compte()%')) then
    raise exception 'migration 251 : une fonction du départ d''une agence (249) n''a pas pu être raccordée';
  end if;
end
$$;

commit;
