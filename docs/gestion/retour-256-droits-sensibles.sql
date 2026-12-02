-- Retour en arrière de la migration 256 : suivre_tous_droits revient (244), les droits sensibles n'alertent plus, la liste réglée par l'éditeur est
-- effacée. Les notifications déjà écrites restent.
begin;

drop trigger if exists suivre_acces on membres;
drop trigger if exists suivre_role on roles;
drop trigger if exists verifier_droits_role on roles;
drop function if exists verifier_droits_role();
drop function if exists suivre_acces();
drop function if exists suivre_role();
drop function if exists permissions_sensibles(text);

create or replace function suivre_tous_droits() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_org uuid := organisation_de(new.entite_id);
  m record;
begin
  if v_org is null then return null; end if;
  for m in
    select x.user_id from membres x join profils p on p.user_id = x.user_id and p.actif and not p.super_admin
    where case when tg_table_name = 'membres' then x.user_id = (to_jsonb(new) ->> 'user_id')::uuid and x.entite_id = new.entite_id
                 and exists (select 1 from roles r where r.id = x.role_id and r.tous_droits)
                 and (tg_op = 'INSERT' or (to_jsonb(old) ->> 'user_id')::uuid <> x.user_id or (to_jsonb(old) ->> 'entite_id')::uuid <> x.entite_id
                      or not exists (select 1 from roles r where r.id = (to_jsonb(old) ->> 'role_id')::uuid and r.tous_droits))
               else x.role_id = (to_jsonb(new) ->> 'id')::uuid end
  loop
    perform alerter_compte(v_org, 'tous_droits', array[auth.uid(), m.user_id], m.user_id);
  end loop;
  return null;
end
$$;
revoke all on function suivre_tous_droits() from public, anon, authenticated;
drop trigger if exists suivre_tous_droits on membres;
create trigger suivre_tous_droits after insert or update on membres for each row execute function suivre_tous_droits();
drop trigger if exists suivre_tous_droits on roles;
create trigger suivre_tous_droits after update of tous_droits on roles for each row when (new.tous_droits and not old.tous_droits) execute function suivre_tous_droits();

do $do$
declare
  def text := pg_get_functiondef('public.alerter_compte(uuid,text,uuid[],uuid)'::regprocedure);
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
  if position(greffe in def) > 0 then execute replace(def, greffe, ''); end if;
end
$do$;

delete from plateforme_reglages where cle = 'droits_sensibles';
do $do$
declare
  -- Les clés en place, dans leur ordre : d'autres migrations ajoutent les leurs, dans un ordre ou dans l'autre.
  v_cles text[] := array(select m[1] from pg_constraint c, regexp_matches(pg_get_constraintdef(c.oid), '''([^'']+)''', 'g') with ordinality r (m, n)
    where c.conrelid = 'public.plateforme_reglages'::regclass and c.conname = 'plateforme_reglages_cle_check' order by n);
begin
  if not 'droits_sensibles' = any (v_cles) then return; end if;
  v_cles := array_remove(v_cles, 'droits_sensibles');
  alter table plateforme_reglages drop constraint plateforme_reglages_cle_check;
  execute format('alter table plateforme_reglages add constraint plateforme_reglages_cle_check check (cle in (%s))',
    (select string_agg(quote_literal(x), ', ' order by n) from unnest(v_cles) with ordinality u (x, n)));
end
$do$;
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

commit;
