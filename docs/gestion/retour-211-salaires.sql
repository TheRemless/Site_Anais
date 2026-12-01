-- Retour de la migration 211 (après retour-212). ATTENTION : efface définitivement les salariés et les fiches de salaire émises.
-- Faire une sauvegarde avant. Refusé tant qu'une fiche existe : pour l'effacer quand même, vider d'abord paie_fiches à la main
-- (begin; set local gestion.paie_effacer = 'oui'; delete from paie_fiches; commit;). Refusé aussi tant que la 212 est en place.
begin;
-- La migration 213 (Banque, masquage des salaires) lit les fiches : son retour passe d'abord.
do $$
begin
  if to_regprocedure('public.banque_mouvements_masques()') is not null then
    raise exception 'retour-211 : jouer d''abord retour-213-banque-masque-salaires.sql (la Banque lit les salaires).';
  end if;
end $$;
-- Le réglage de session qui laisse effacer des fiches (déclencheur paie_garder_fiche de la migration 212), pour cette transaction seule.
set local gestion.paie_effacer = 'oui';
do $$
begin
  -- Sans retour-212 d'abord, paie_emettre, paie_annuler, paie_texte et paie_figer_fiche resteraient, exécutables (relecture R406-01).
  if to_regprocedure('public.paie_emettre(jsonb)') is not null or to_regprocedure('public.paie_annuler(uuid, text)') is not null then
    raise exception 'retour-211 : jouer d''abord retour-212-salaires-emettre.sql. Rien n''est effacé.';
  end if;
  if to_regclass('public.paie_fiches') is not null and exists (select 1 from paie_fiches) then
    raise exception 'retour-211 : des fiches de salaire existent. Rien n''est effacé.';
  end if;
end $$;
drop table if exists paie_compteurs, paie_fiches, paie_employes;
drop function if exists paie_employe_suivre();
drop trigger if exists paie_reglages_garder on reglages;
drop function if exists paie_reglages_garder();
do $$
declare
  l text[] := array(select x from unnest(toutes_permissions()) as x where x not in ('salaires.voir', 'salaires.gerer'));
begin
  execute format('create or replace function toutes_permissions() returns text[] language sql immutable as %L', format('select %L::text[]', l));
end $$;
update roles set permissions = array_remove(array_remove(permissions, 'salaires.voir'), 'salaires.gerer')
  where permissions && array['salaires.voir', 'salaires.gerer'];
commit;
