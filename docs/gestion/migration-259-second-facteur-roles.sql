-- Gestion : migration 259, second facteur de connexion : les personnes à qui l'obligation d'une organisation s'applique.
-- Retour en arrière : retour-259-second-facteur-roles.sql, avant celui de la 247. Idempotente. À jouer après la 247 et la 256, avant d'allumer
-- l'obligation dans une agence. Document : docs/gestion/second-facteur.md.
--
-- Jusqu'ici : l'administration de l'organisation. S'y ajoute toute personne active dont un rôle, dans une entreprise de son organisation :
--   * est « tous droits » ;
--   * ou porte un droit salaires ou banque rangé dans les droits sensibles (permissions_sensibles('role'), migration 256). L'éditeur change cette
--     liste : le périmètre suit aussitôt. Les autres droits sensibles alertent mais n'obligent pas.
-- Rien n'est gardé : la question se pose à chaque requête, un rôle donné, retiré ou changé compte dès la suivante. Un accès partenaire n'a pas de
-- rôle, il n'est pas concerné. Un rôle reçu après la date oblige tout de suite, sans nouveau délai : la personne active elle-même en se connectant.
-- Cette migration n'allume rien. Elle s'arrête si elle devait fermer l'outil à quelqu'un au moment où elle passe.

begin;
set local lock_timeout = '4s';

do $$
begin
  if to_regprocedure('public.second_facteur_date(uuid)') is null or to_regprocedure('public.permissions_sensibles(text)') is null then
    raise exception 'migration 259 : jouer d''abord les migrations 247 et 256';
  end if;
  perform set_config('gestion.m259_premiere', (to_regprocedure('public.second_facteur_acces(uuid)') is null)::text, true);
end
$$;

-- Les droits qui obligent, en plus de « tous droits ».
create or replace function second_facteur_droits() returns text[] language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(array_agg(distinct x order by x), '{}') from unnest(permissions_sensibles('role')) x where x like 'salaires.%' or x like 'banque.%'
$$;
revoke all on function second_facteur_droits() from public, anon, authenticated;

-- Ce qui oblige ce compte par ses rôles : « tous_droits » et les droits ci-dessus. Vide : rien. Les conditions sont celles de permissions_dans().
-- En plpgsql, dont le plan reste en mémoire, et la liste de l'éditeur ne se lit que pour qui porte un droit salaires ou banque : la question se pose à
-- chaque requête d'une personne sans second facteur, une fois l'obligation en vigueur.
create or replace function second_facteur_acces(p_user uuid) returns text[] language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v text[];
begin
  select array_agg(distinct x order by x) into v
  from membres m join roles r on r.id = m.role_id join entites e on e.id = m.entite_id join profils p on p.user_id = m.user_id,
    unnest(case when r.tous_droits then r.permissions || 'tous_droits'::text else r.permissions end) x
  where m.user_id = p_user and p.actif and e.organisation_id = p.organisation_id and (x = 'tous_droits' or x like 'salaires.%' or x like 'banque.%');
  if v is null or v = array['tous_droits'] then return coalesce(v, '{}'); end if;
  return array(select x from unnest(v) x where x = 'tous_droits' or x = any ((select second_facteur_droits())::text[]) order by x);
end
$$;
revoke all on function second_facteur_acces(uuid) from public, anon, authenticated;

-- La date à partir de laquelle ce compte doit avoir un second facteur, vide si aucun réglage ne le concerne.
create or replace function second_facteur_date(p_user uuid) returns timestamptz language sql stable security definer set search_path = public, pg_temp as $$
  select min(x.exige_le) from profils p join second_facteur_exigences x
    on (x.organisation_id is null and p.plateforme) or (x.organisation_id = p.organisation_id and (p.super_admin or second_facteur_acces(p.user_id) <> '{}'))
  where p.user_id = p_user and p.actif
$$;
revoke all on function second_facteur_date(uuid) from public, anon, authenticated;

-- Où en est l'organisation. En plus de la 247 : pour chaque compte, s'il est concerné et par quels droits ; la liste des droits qui obligent ; le
-- nombre de personnes concernées et de celles qui n'ont pas activé. L'éditeur ne voit d'un client que ses administrateurs, mais les deux nombres
-- comptent tout le monde : il sait ce qu'il exige.
create or replace function second_facteur_equipe(p_org uuid) returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  chez_moi boolean := coalesce(p_org is not null and est_super_admin() and p_org = mon_organisation(), false);
begin
  if not chez_moi and not est_plateforme() then raise exception 'Réservé à l''administration de l''organisation ou à l''éditeur du logiciel' using errcode = '42501'; end if;
  return (
    with equipe as (
      select p.user_id, coalesce(nullif(btrim(p.nom), ''), p.email) as nom, p.super_admin, p.plateforme, second_facteur_actif(p.user_id) as actif,
        case when p_org is null then '{}' else second_facteur_acces(p.user_id) end as acces
      from profils p where p.actif and (case when p_org is null then p.plateforme else p.organisation_id = p_org end)),
    juges as (select q.*, p_org is null or q.super_admin or q.acces <> '{}' as concerne from equipe q)
    select jsonb_build_object(
      'exige_le', (select exige_le from second_facteur_exigences where organisation_id is not distinct from p_org),
      'droits', to_jsonb(second_facteur_droits()),
      'concernes', count(*) filter (where concerne),
      'manquent', count(*) filter (where concerne and not actif),
      'comptes', coalesce(jsonb_agg(jsonb_build_object('user_id', user_id, 'nom', nom, 'admin', super_admin, 'plateforme', plateforme, 'actif', actif,
          'moi', user_id = auth.uid(), 'concerne', concerne, 'acces', to_jsonb(acces)) order by concerne desc, super_admin desc, nom)
        filter (where p_org is null or chez_moi or super_admin), '[]'))
    from juges);
end
$$;
revoke all on function second_facteur_equipe(uuid) from public, anon;
grant execute on function second_facteur_equipe(uuid) to authenticated;

-- Une obligation déjà en vigueur s'étendrait sans délai à des personnes jamais prévenues : on s'arrête, l'agence donne d'abord un nouveau délai
-- (Mon compte, Second facteur de l'équipe, Changer la date). Au rejeu, la règle est déjà en place : rien à contrôler.
do $$
declare
  n integer;
begin
  if current_setting('gestion.m259_premiere', true) <> 'true' then return; end if;
  select count(*) into n from profils p join second_facteur_exigences x on x.organisation_id = p.organisation_id and x.exige_le <= now()
  where p.actif and not p.super_admin and second_facteur_acces(p.user_id) <> '{}' and not second_facteur_actif(p.user_id);
  if n > 0 then raise exception 'migration 259 : % personne(s) seraient fermées aussitôt, donner d''abord un nouveau délai dans leur agence', n; end if;
end
$$;

commit;
