-- Retour de la migration 211 (après retour-212). ATTENTION : efface définitivement les salariés et les fiches de salaire émises.
-- Faire une sauvegarde avant. Refusé tant qu'une fiche existe : pour l'effacer quand même, vider d'abord paie_fiches à la main.
begin;
-- La migration 213 (Banque, masquage des salaires) lit les fiches : son retour passe d'abord.
do $$
begin
  if to_regprocedure('public.banque_mouvements_masques()') is not null then
    raise exception 'retour-211 : jouer d''abord retour-213-banque-masque-salaires.sql (la Banque lit les salaires).';
  end if;
end $$;
do $$
begin
  if to_regclass('public.paie_fiches') is not null and exists (select 1 from paie_fiches) then
    raise exception 'retour-211 : des fiches de salaire existent. Rien n''est effacé.';
  end if;
end $$;
drop table if exists paie_compteurs, paie_fiches, paie_employes;
drop function if exists paie_employe_suivre();
do $$
declare
  l text[] := array(select x from unnest(toutes_permissions()) as x where x not in ('salaires.voir', 'salaires.gerer'));
begin
  execute format('create or replace function toutes_permissions() returns text[] language sql immutable as %L', format('select %L::text[]', l));
end $$;
update roles set permissions = array_remove(array_remove(permissions, 'salaires.voir'), 'salaires.gerer')
  where permissions && array['salaires.voir', 'salaires.gerer'];
commit;
