-- Retour en arrière de la migration 259 : l'obligation d'une organisation ne vaut plus que pour son administration, comme après la 247.
-- À jouer avant retour-247 et avant retour-256. Les réglages, les appareils et les codes de secours ne bougent pas : qui a activé le sien le garde.
begin;
set local lock_timeout = '4s';

create or replace function second_facteur_date(p_user uuid) returns timestamptz language sql stable security definer set search_path = public, pg_temp as $$
  select min(x.exige_le) from profils p join second_facteur_exigences x
    on (x.organisation_id is null and p.plateforme) or (x.organisation_id = p.organisation_id and p.super_admin)
  where p.user_id = p_user and p.actif
$$;
revoke all on function second_facteur_date(uuid) from public, anon, authenticated;

create or replace function second_facteur_equipe(p_org uuid) returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  chez_moi boolean := coalesce(p_org is not null and est_super_admin() and p_org = mon_organisation(), false);
begin
  if not chez_moi and not est_plateforme() then raise exception 'Réservé à l''administration de l''organisation ou à l''éditeur du logiciel' using errcode = '42501'; end if;
  return jsonb_build_object(
    'exige_le', (select exige_le from second_facteur_exigences where organisation_id is not distinct from p_org),
    'comptes', coalesce((select jsonb_agg(jsonb_build_object('user_id', p.user_id, 'nom', coalesce(nullif(btrim(p.nom), ''), p.email),
        'admin', p.super_admin, 'plateforme', p.plateforme, 'actif', second_facteur_actif(p.user_id), 'moi', p.user_id = auth.uid()) order by p.super_admin desc, p.nom, p.email)
      from profils p
      where p.actif and (case when p_org is null then p.plateforme else p.organisation_id = p_org and (chez_moi or p.super_admin) end)), '[]'));
end
$$;
revoke all on function second_facteur_equipe(uuid) from public, anon;
grant execute on function second_facteur_equipe(uuid) to authenticated;

drop function if exists second_facteur_acces(uuid);
drop function if exists second_facteur_droits();

commit;
