-- Gestion : migration 251 (lot V6, 02.12.2026), l'effet réel du statut, imposé par la base.
-- Retour en arrière : retour-251-lecture-seule.sql. Idempotente. Après la 250. Contrôle : verif-abonnement.mjs.
--
-- Lecture seule (lecture_seule, fermeture_demandee) : un déclencheur « avant instruction » sur chaque table refuse toute écriture d'un compte
-- connecté de l'agence. Un déclencheur plutôt qu'une condition dans les politiques, pour trois raisons :
--   * il voit aussi les écritures des fonctions « security definer » (encaisser, fusionner, annuler, émettre…), que les politiques ne voient pas ;
--   * il se lit une fois par instruction, quel que soit le nombre de lignes, et il ne touche aucune politique (la migration 245 les compare) ;
--   * une table nouvelle se verrouille par un appel : select poser_verrou_abonnement(). verif-abonnement.mjs échoue si on l'oublie.
-- Les tâches planifiées et la clé de service (auth.uid() vide) passent : un message WhatsApp reçu ou une demande du site est toujours rangé.
-- Ce qu'elles ne doivent plus faire pour l'agence est fermé aux fonctions qu'elles interrogent avant d'agir :
--   * whatsapp_peut_ecrire : envoyer un message, un voucher, une pièce, préparer une réponse (whatsapp-envoi, whatsapp-preparer, agent) ;
--   * whatsapp_nuit_motif : le message automatique de nuit ;
--   * quota_ia_reserver : tout appel à l'IA (agent, assistant, whatsapp, banque).
--
-- Suspendu (suspendu, ferme) : mon_organisation() ne rend plus rien. Elle est appelée à chaque ligne par les politiques d'avant la 245 : une
-- jointure de plus y doublait le temps de lecture. L'état est donc recopié sur chaque compte (profils.acces_coupe), par deux déclencheurs, et la
-- fonction lit la même ligne qu'avant. Toutes les politiques et toutes les gardes passent par elle (directement,
-- ou par organisation_visible et organisation_de), donc plus rien ne se lit, dans les tables comme par les fonctions. La personne se connecte
-- et lit seulement mon_abonnement() (migration 252). Le compte chauffeur et les formulaires du site de l'agence se ferment de même.
--
-- Pour Zwald : le statut est « actif » et la contrainte de la 250 l'y maintient, donc chaque question répond comme avant.

begin;

do $$
begin
  if to_regprocedure('public.organisation_transition(uuid,text,text,boolean)') is null then raise exception 'migration 251 : jouer d''abord la 250'; end if;
  if to_regprocedure('public.quota_ia_reserver(uuid,text,uuid,numeric,text)') is null or to_regprocedure('public.whatsapp_peut_ecrire(uuid)') is null
     or to_regprocedure('public.partenaire_acces_de(uuid)') is null or to_regprocedure('public.whatsapp_nuit_motif(uuid,timestamptz)') is null or to_regprocedure('public.site_par_id(uuid)') is null then
    raise exception 'migration 251 : jouer d''abord les migrations 125, 146, 159 et 231';
  end if;
end
$$;
set local lock_timeout = '4s';

-- ---- 1. La personne connectée peut-elle écrire ? ------------------------------------------------------------------------------------------
-- Son organisation est lue dans son profil et non par mon_organisation(), vide pour une agence suspendue. Sans organisation (compte en attente,
-- éditeur sans agence) : vrai, les autres droits décident. Appelée par les politiques du stockage, donc ouverte aux comptes connectés.
create or replace function organisation_ecrit() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select organisation_peut_ecrire(p.organisation_id) from profils p where p.user_id = auth.uid() and p.organisation_id is not null), true)
$$;
revoke all on function organisation_ecrit() from public, anon;
grant execute on function organisation_ecrit() to authenticated;

-- La même question, écrite sur place et non par organisation_ecrit() : le plan d'une requête de plpgsql reste en mémoire, celui d'une fonction SQL
-- est refait à chaque appel, et ce déclencheur passe à chaque écriture de l'outil.
create or replace function verrou_abonnement() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is not null and exists (select 1 from profils p join organisations o on o.id = p.organisation_id where p.user_id = auth.uid() and o.statut not in ('essai', 'actif', 'impaye')) then
    raise exception 'Outil en lecture seule : rien n''a été enregistré. L''abonnement de l''agence est à régler.' using errcode = '42501', hint = 'abonnement_lecture_seule';
  end if;
  return case when tg_level = 'ROW' then coalesce(new, old) end;
end
$$;
revoke all on function verrou_abonnement() from public, anon, authenticated;

-- ---- 2. Les tables laissées ouvertes -----------------------------------------------------------------------------------------------------
-- Rien ici ne crée ni ne modifie une donnée de l'agence.
create or replace function verrou_abonnement_exemptions() returns text[] language sql immutable set search_path = public, pg_temp as $$
  select array[
    -- la sécurité des comptes : sa langue, désactiver une personne partie
    'profils',
    -- lire ses notifications et régler ses appareils
    'abonnements_push', 'notifications', 'notifications_envois', 'notifications_presence', 'notifications_evenements', 'preferences_notifications',
    -- arrêter une réponse en cours, effacer la pastille d'une réponse lue
    'agent_arrets', 'agent_reponses_non_vues',
    -- l'abonnement lui-même (aucun droit direct, seulement par ses fonctions) et le journal
    'abonnements_organisation', 'abonnements_historique', 'abonnements_encaissements', 'journal'
  ]
$$;
revoke all on function verrou_abonnement_exemptions() from public, anon, authenticated;

-- Trois tables s'écrivent aussi en lisant : la conversation ouverte devient lue, un relevé téléchargé est daté, l'agence prête est datée.
-- Leur verrou de modification compare la ligne sans ces colonnes. organisations.statut y est aussi : organisation_transition() le change, même
-- pour l'administration d'une agence en lecture seule qui demande ou annule sa fermeture (la garde de la 250 refuse l'écriture directe).
create or replace function poser_verrou_abonnement() returns integer language plpgsql set search_path = public, pg_temp as $$
declare
  t text;
  libres text[];
  n integer := 0;
begin
  for t in
    select c.relname from pg_class c
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and not c.relispartition and not (c.relname = any (verrou_abonnement_exemptions()))
    order by 1
  loop
    libres := case t
      when 'organisations' then array['statut', 'pret_le']
      when 'whatsapp_conversations' then array['non_lus', 'non_lu_manuel', 'updated_at']
      when 'fiduciaire_releves' then array['telecharge_le'] end;
    if libres is null then
      execute format('create or replace trigger a_verrou_abonnement before insert or update or delete on %I for each statement execute function verrou_abonnement()', t);
    else
      execute format('create or replace trigger a_verrou_abonnement before insert or delete on %I for each statement execute function verrou_abonnement()', t);
      execute format('create or replace trigger a_verrou_abonnement_ligne before update on %I for each row when ((to_jsonb(new) - %L::text[]) is distinct from (to_jsonb(old) - %L::text[])) execute function verrou_abonnement()', t, libres, libres);
    end if;
    n := n + 1;
  end loop;
  return n;
end
$$;
revoke all on function poser_verrou_abonnement() from public, anon, authenticated;
select poser_verrou_abonnement();

-- ---- 3. Les fichiers ---------------------------------------------------------------------------------------------------------------------
-- storage.objects appartient à Supabase : pas de déclencheur, trois politiques restrictives. La question ne dépend pas de la ligne
-- (« bucket_id » y figure pour la migration 73, qui refuse toute politique de fichiers qui ne nomme pas son panier).
drop policy if exists "abonnement : ajouter un fichier" on storage.objects;
create policy "abonnement : ajouter un fichier" on storage.objects as restrictive for insert to authenticated with check (bucket_id is not null and (select organisation_ecrit()));
drop policy if exists "abonnement : remplacer un fichier" on storage.objects;
create policy "abonnement : remplacer un fichier" on storage.objects as restrictive for update to authenticated using (bucket_id is not null and (select organisation_ecrit())) with check (bucket_id is not null and (select organisation_ecrit()));
drop policy if exists "abonnement : supprimer un fichier" on storage.objects;
create policy "abonnement : supprimer un fichier" on storage.objects as restrictive for delete to authenticated using (bucket_id is not null and (select organisation_ecrit()));

-- ---- 4. L'agence suspendue ne lit plus rien ---------------------------------------------------------------------------------------------------
alter table profils add column if not exists acces_coupe boolean not null default false;
comment on column profils.acces_coupe is 'Copie de « organisations.statut est suspendu ou ferme » (migration 251). Écrite par déclencheur seulement.';

-- Au passage de statut : tous les comptes de l'agence. La mise à jour n'attend rien et ne touche aucune autre agence.
create or replace function organisations_acces_couper() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update profils set acces_coupe = new.statut in ('suspendu', 'ferme') where organisation_id = new.id and acces_coupe is distinct from (new.statut in ('suspendu', 'ferme'));
  return null;
end
$$;
drop trigger if exists organisations_acces_couper on organisations;
create trigger organisations_acces_couper after update of statut on organisations for each row when (old.statut is distinct from new.statut) execute function organisations_acces_couper();
-- À la création ou au rattachement d'un compte, et si quelqu'un écrivait la colonne : la vérité est relue. « for share » : un compte créé
-- pendant un passage de statut attend sa fin.
create or replace function profils_acces_couper() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  new.acces_coupe := coalesce((select o.statut in ('suspendu', 'ferme') from organisations o where o.id = new.organisation_id for share), false);
  return new;
end
$$;
drop trigger if exists profils_acces_couper on profils;
create trigger profils_acces_couper before insert or update of organisation_id, acces_coupe on profils for each row execute function profils_acces_couper();
revoke all on function organisations_acces_couper(), profils_acces_couper() from public, anon, authenticated;
update profils p set acces_coupe = true from organisations o where o.id = p.organisation_id and o.statut in ('suspendu', 'ferme') and not p.acces_coupe;

create or replace function mon_organisation() returns uuid language sql stable security definer set search_path = public as $$
  select organisation_id from profils where user_id = auth.uid() and actif and not acces_coupe
$$;

-- ---- 5. Les fonctions que les fonctions edge interrogent avant d'agir --------------------------------------------------------------------------
-- Greffes dans les définitions en place (même façon que la 162) : une ancre perdue arrête la migration, le retour retire le texte greffé.
-- L'IA refusée rend la raison « option_inactive », que les fonctions déployées savent déjà dire, et « cause » pour leur version suivante.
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
    ('site_de_l_origine(text)', 'where s.actif and', 'where organisation_ouverte(s.organisation_id) and s.actif and'),
    ('site_par_id(uuid)', 'where s.actif and', 'where organisation_ouverte(s.organisation_id) and s.actif and')
  ) v(fn, ancre, greffe) loop
    def := pg_get_functiondef(to_regprocedure(g.fn));
    continue when position(g.greffe in def) > 0;
    if position(g.ancre in def) = 0 then raise exception 'migration 251 : ancre introuvable dans %', g.fn; end if;
    execute replace(def, g.ancre, g.greffe);
  end loop;
end
$do$;

commit;
