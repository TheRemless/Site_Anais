-- Retour en arrière de la migration 160 : organisation_de(e) reprend la définition de la migration 42 (sans contrôle de l'appelant).
-- À passer avant retour-157. Mêmes droits. Rejouable sans effet.
begin;

create or replace function organisation_de(e uuid) returns uuid language sql stable security definer set search_path = public as $$
  select organisation_id from entites where id = e
$$;

commit;
