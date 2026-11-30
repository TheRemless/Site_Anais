-- Gestion : retour en arrière de la migration 187 (champs propres). Rejouable.
-- La base revient au comportement d'avant : plus de contrôle des valeurs, plus de réglage des champs depuis l'application.
-- Les définitions et les valeurs restent en base, inertes et illisibles depuis l'application : rejouer la 187 les remet telles quelles.
-- Les retours des migrations 188 et 189 passent avant celui-ci s'ils ont été appliqués.
begin;
drop trigger if exists controler_champs on clients;
drop trigger if exists controler_champs on dossiers;
drop trigger if exists controler_champs on reservations;
drop function if exists controler_champs();
drop function if exists purger_champ(uuid);
do $$
begin
  if to_regclass('public.champs_definitions') is not null then
    drop trigger if exists controler_champ_definition on champs_definitions;
    drop policy if exists "lire les champs de son organisation" on champs_definitions;
    drop policy if exists "créer un champ" on champs_definitions;
    drop policy if exists "régler un champ" on champs_definitions;
    revoke all on champs_definitions from anon, authenticated;
  end if;
end
$$;
drop function if exists controler_champ_definition();
drop function if exists erreur_champ(text, text[], jsonb);
drop function if exists champ_rempli(jsonb);
commit;
-- Pour effacer aussi les définitions et les valeurs (irréversible, à faire seulement après un export) :
--   alter table clients drop column if exists champs; alter table dossiers drop column if exists champs;
--   alter table reservations drop column if exists champs; drop table if exists champs_definitions;
