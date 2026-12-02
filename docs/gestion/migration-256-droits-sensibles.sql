-- Gestion : migration 256, profils : droits sensibles.
-- Retour en arrière : retour-256-droits-sensibles.sql. Idempotente : la rejouer ne change rien. Après la 244.
--
--   * permissions_sensibles(usage) : les droits dont le gain se signale. Deux usages : « personne » (elle reçoit ou perd un rôle qui en porte) et
--     « role » (un rôle en gagne un ; comprend toujours ceux de « personne »). Liste de départ ici, réglable par l'éditeur
--     (regler_plateforme('droits_sensibles', …), rangée dans plateforme_reglages) ;
--   * suivre_acces et suivre_role remplacent suivre_tous_droits (244) : mêmes alertes « tous droits », plus les droits sensibles et les accès
--     retirés. Par événement et par tranche de dix minutes (alerter_compte) : une alerte par personne, une seule pour tous les rôles d'une organisation ;
--   * plateforme_reglages : la clé « droits_sensibles » s'ajoute à celles en place, l'éditeur seul la lit ;
--   * verifier_droits_role : la liste de droits d'un rôle ne contient que des droits du catalogue, sans valeur vide ;
--   * alerter_compte : trois événements de plus (greffe dans la définition en place).
-- Créer un rôle ou donner un accès n'est pas un droit du catalogue : l'administration générale seule le peut, et elle a déjà ses alertes (242, 244).
-- Aucune ligne existante n'est modifiée, sauf un rôle dont la liste contiendrait une valeur vide : elle en est retirée.

begin;

do $$
begin
  if to_regprocedure('public.alerter_compte(uuid,text,uuid[],uuid)') is null or to_regclass('public.plateforme_reglages') is null then
    raise exception 'migration 256 : jouer d''abord les migrations 162 et 244';
  end if;
end
$$;

do $do$
declare
  -- Les clés en place, dans leur ordre : d'autres migrations ajoutent les leurs, dans un ordre ou dans l'autre.
  v_cles text[] := array(select m[1] from pg_constraint c, regexp_matches(pg_get_constraintdef(c.oid), '''([^'']+)''', 'g') with ordinality r (m, n)
    where c.conrelid = 'public.plateforme_reglages'::regclass and c.conname = 'plateforme_reglages_cle_check' order by n);
begin
  if v_cles = '{}' then raise exception 'migration 256 : contrainte des clés introuvable sur plateforme_reglages'; end if;
  if 'droits_sensibles' = any (v_cles) then return; end if;
  v_cles := v_cles || 'droits_sensibles'::text;
  alter table plateforme_reglages drop constraint plateforme_reglages_cle_check;
  execute format('alter table plateforme_reglages add constraint plateforme_reglages_cle_check check (cle in (%s))',
    (select string_agg(quote_literal(x), ', ' order by n) from unnest(v_cles) with ordinality u (x, n)));
end
$do$;
drop policy if exists "lire les réglages de la plateforme" on plateforme_reglages;
create policy "lire les réglages de la plateforme" on plateforme_reglages for select to authenticated
  using (cle <> 'droits_sensibles' or (select est_plateforme()));

create or replace function regler_plateforme(p_cle text, p_valeur jsonb) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  lien text := btrim(coalesce(p_valeur ->> 'lien', ''));
  libelle text := btrim(coalesce(p_valeur ->> 'libelle', ''));
begin
  if not est_plateforme() then raise exception 'Réservé à l''éditeur du logiciel' using errcode = '42501'; end if;
  -- Les droits qui alertent (permissions_sensibles). Une valeur vide rend la liste de départ.
  if p_cle = 'droits_sensibles' then
    if coalesce(p_valeur, '{}'::jsonb) = '{}'::jsonb then delete from plateforme_reglages where cle = p_cle; return; end if;
    if jsonb_typeof(p_valeur) <> 'object' or jsonb_typeof(p_valeur -> 'personne') is distinct from 'array' or jsonb_typeof(p_valeur -> 'role') is distinct from 'array'
       or not array(select jsonb_array_elements_text((p_valeur -> 'personne') || (p_valeur -> 'role'))) <@ toutes_permissions() then
      raise exception 'Droits inconnus' using errcode = '22023';
    end if;
    insert into plateforme_reglages (cle, valeur, maj_par) values (p_cle, jsonb_build_object('personne', p_valeur -> 'personne', 'role', p_valeur -> 'role'), auth.uid())
    on conflict (cle) do update set valeur = excluded.valeur, maj_le = excluded.maj_le, maj_par = excluded.maj_par;
    return;
  end if;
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

-- Voir et encaisser les montants ne comptent au départ que pour un rôle qui les gagne : les rôles livrés avec chaque entreprise les portent,
-- chaque invitation ordinaire alerterait. Un droit ajouté à toutes_permissions() se range ici s'il est sensible.
create or replace function permissions_sensibles(p_usage text) returns text[] language sql stable security definer set search_path = public, pg_temp as $$
  with depart (personne, role) as (values (
    array['reglages.ecrire', 'exports.faire', 'journal.voir', 'partenaires.nets', 'fiduciaire.gerer', 'whatsapp.lire', 'whatsapp.repondre', 'whatsapp.regler',
          'banque.voir', 'banque.rapprocher', 'banque.regler', 'salaires.voir', 'salaires.gerer'],
    array['finances.voir', 'paiements.ecrire', 'fiduciaire.preparer'])),
  regle as (
    select array(select jsonb_array_elements_text(valeur -> 'personne')) as personne, array(select jsonb_array_elements_text(valeur -> 'role')) as role
    from plateforme_reglages where cle = 'droits_sensibles')
  select case when p_usage = 'role' then l.personne || l.role else l.personne end
  from (select * from regle union all select * from depart where not exists (select 1 from regle)) l
$$;
revoke all on function permissions_sensibles(text) from public, anon, authenticated;

do $do$
declare
  def text := pg_get_functiondef('public.alerter_compte(uuid,text,uuid[],uuid)'::regprocedure);
  ancre constant text := $a$  end;
  if v_textes is null then raise exception$a$;
  greffe constant text := $g$    when 'droits_sensibles' then jsonb_build_object(
      'fr', jsonb_build_object('titre', 'Droits sensibles accordés', 'corps', v_nom || ' : un compte a reçu des droits sensibles dans une entreprise. Si ce n''est pas prévu, vérifiez les comptes dans Administration.'),
      'en', jsonb_build_object('titre', 'Sensitive rights granted', 'corps', v_nom || ': an account was given sensitive rights in a company. If you did not expect this, check the accounts in Administration.'))
    when 'role_elargi' then jsonb_build_object(
      'fr', jsonb_build_object('titre', 'Rôle élargi', 'corps', v_nom || ' : un rôle a reçu un droit sensible. Il vaut tout de suite pour les personnes qui ont ce rôle. Si ce n''est pas prévu, vérifiez les comptes dans Administration.'),
      'en', jsonb_build_object('titre', 'Role extended', 'corps', v_nom || ': a role was given a sensitive right. It applies at once to the people who have this role. If you did not expect this, check the accounts in Administration.'))
    when 'acces_retire' then jsonb_build_object(
      'fr', jsonb_build_object('titre', 'Accès sensible retiré', 'corps', v_nom || ' : un compte a perdu un accès à droits sensibles dans une entreprise. Si ce n''est pas prévu, vérifiez les comptes dans Administration.'),
      'en', jsonb_build_object('titre', 'Sensitive access removed', 'corps', v_nom || ': an account lost an access with sensitive rights in a company. If you did not expect this, check the accounts in Administration.'))
$g$;
begin
  if position(greffe in def) > 0 then return; end if;
  if position(ancre in def) = 0 then raise exception 'migration 256 : ancre introuvable dans alerter_compte'; end if;
  execute replace(def, ancre, greffe || ancre);
end
$do$;

-- Les accès (membres) et les rôles sont déjà au journal (journaliser). Ici, les alertes : qui gagne ou perd un rôle « tous droits » ou à droits
-- sensibles, que l'accès soit créé, changé, passé à une autre personne ou à une autre entreprise, ou supprimé. Une personne qui administre
-- l'organisation n'y gagne ni n'y perd rien : pas d'alerte. Une suppression de compte ou d'entreprise a sa propre alerte ou son journal.
create or replace function suivre_acces() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_avant roles;
  v_apres roles;
  v_memes boolean := false;
  v_gain text[];
  v_perte text[];
  -- L'éditeur du logiciel qui règle lui-même les accès de son organisation : pas d'alerte sur les droits sensibles.
  v_editeur boolean := auth.uid() is not null and est_plateforme();
begin
  if tg_op <> 'INSERT' then select * into v_avant from roles where id = old.role_id; end if;
  if tg_op <> 'DELETE' then select * into v_apres from roles where id = new.role_id; end if;
  if tg_op = 'UPDATE' then v_memes := old.user_id = new.user_id and old.entite_id = new.entite_id; end if;
  if v_apres.id is not null and not exists (select 1 from profils where user_id = new.user_id and super_admin and actif) then
    if v_apres.tous_droits then
      if not v_memes or not coalesce(v_avant.tous_droits, false) then
        perform alerter_compte(organisation_de(new.entite_id), 'tous_droits', array[auth.uid(), new.user_id], new.user_id);
      end if;
    elsif not v_editeur then
      select array_agg(x) into v_gain from unnest(v_apres.permissions) x
      where x = any (permissions_sensibles('personne')) and not (v_memes and (coalesce(v_avant.tous_droits, false) or coalesce(x = any (v_avant.permissions), false)));
      if v_gain is not null then perform alerter_compte(organisation_de(new.entite_id), 'droits_sensibles', array[auth.uid(), new.user_id], new.user_id); end if;
    end if;
  end if;
  if v_avant.id is not null and not v_editeur and exists (select 1 from profils where user_id = old.user_id and not (super_admin and actif)) then
    select array_agg(x) into v_perte from unnest(case when v_avant.tous_droits then permissions_sensibles('personne') else v_avant.permissions end) x
    where x = any (permissions_sensibles('personne')) and not (v_memes and v_apres.id is not null and (v_apres.tous_droits or coalesce(x = any (v_apres.permissions), false)));
    if v_perte is not null then perform alerter_compte(organisation_de(old.entite_id), 'acces_retire', array[auth.uid(), old.user_id], old.user_id); end if;
  end if;
  return null;
end
$$;
revoke all on function suivre_acces() from public, anon, authenticated;
drop trigger if exists suivre_acces on membres;
create trigger suivre_acces after insert or update or delete on membres for each row execute function suivre_acces();

-- Un rôle qui gagne un droit sensible, porté ou non par quelqu'un : « rôle élargi », une alerte par organisation et non par rôle, le texte n'en nomme
-- aucun. Un rôle qui devient « tous droits » : une par personne qui le porte, ou « rôle élargi » s'il n'est porté par personne. Un rôle changé sans
-- connexion (migration, reprise) n'alerte pas. coalesce : une liste de droits peut contenir une valeur vide.
create or replace function suivre_role() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_org uuid := organisation_de(new.entite_id);
  v_n integer := 0;
  m record;
begin
  if v_org is null or auth.uid() is null then return null; end if;
  if new.tous_droits and not old.tous_droits then
    for m in select x.user_id from membres x join profils p on p.user_id = x.user_id where x.role_id = new.id and not (p.super_admin and p.actif) order by x.user_id loop
      perform alerter_compte(v_org, 'tous_droits', array[auth.uid(), m.user_id], m.user_id);
      v_n := v_n + 1;
    end loop;
    if v_n = 0 and not est_plateforme() then perform alerter_compte(v_org, 'role_elargi', array[auth.uid()], v_org); end if;
  elsif not new.tous_droits and not old.tous_droits and not est_plateforme()
    and exists (select 1 from unnest(new.permissions) x where x = any (permissions_sensibles('role')) and not coalesce(x = any (old.permissions), false)) then
    perform alerter_compte(v_org, 'role_elargi', array[auth.uid()], v_org);
  end if;
  return null;
end
$$;
revoke all on function suivre_role() from public, anon, authenticated;
drop trigger if exists suivre_role on roles;
create trigger suivre_role after update on roles for each row
  when (new.tous_droits is distinct from old.tous_droits or new.permissions is distinct from old.permissions) execute function suivre_role();

-- La liste de droits d'un rôle : ni valeur vide ni droit hors du catalogue. « vouchers.seul » règle l'écran et n'est pas au catalogue. Un droit que le
-- rôle porte déjà reste accepté (catalogue réduit par un retour). Sans connexion (migration, reprise), seule la valeur vide est refusée : une
-- migration peut donner un droit avant de compléter le catalogue.
create or replace function verifier_droits_role() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_anciens text[] := '{}';
begin
  if tg_op = 'UPDATE' then v_anciens := old.permissions; end if;
  if exists (select 1 from unnest(new.permissions) x where x is null or (auth.uid() is not null and x <> 'vouchers.seul'
      and not x = any (toutes_permissions()) and not coalesce(x = any (v_anciens), false))) then
    raise exception 'Droits inconnus' using errcode = '22023';
  end if;
  return new;
end
$$;
revoke all on function verifier_droits_role() from public, anon, authenticated;
update roles set permissions = array(select x from unnest(permissions) with ordinality u (x, n) where x is not null order by n)
where exists (select 1 from unnest(permissions) x where x is null);
drop trigger if exists verifier_droits_role on roles;
create trigger verifier_droits_role before insert or update of permissions on roles for each row execute function verifier_droits_role();

drop trigger if exists suivre_tous_droits on membres;
drop trigger if exists suivre_tous_droits on roles;
drop function if exists suivre_tous_droits();

commit;
