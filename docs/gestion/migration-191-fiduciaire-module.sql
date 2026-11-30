-- Gestion : migration 191, la fiduciaire disponible par réglage (lot L7 de l'audit du 29.11.2026, FI-1 et FI-2 de l'inventaire socle).
-- L'écran et les factures pour la fiduciaire étaient réservés aux entreprises en mode excursions ou taxi (fiduciaire_concernee) : une agence
-- de voyages sur mesure qui a une fiduciaire ne pouvait pas l'allumer. Le réglage reglages.fiduciaire.disponible décide désormais, et
-- reglages.fiduciaire.actif reste celui qui fait émettre les factures.
--   1. Reprise : chaque entreprise existante reçoit disponible = ce que fiduciaire_concernee rendait, et actif = ce que fiduciaire_reglages
--      rendait quand la clé manquait (lu par la fonction d'avant, sans nommer aucun mode). Rien ne change pour personne. Les clés ajoutées
--      sont notées dans fiduciaire.reprise_191 pour le retour.
--   2. fiduciaire_concernee lit le réglage ; sans réglage (entreprise créée par un ancien écran), la règle d'avant : tout ce qui n'est pas du
--      sur mesure.
-- La fonction reste fermée aux connectés (security definer, search_path fixé, appelée par les fonctions de la fiduciaire) et ne lit pas
-- l'horloge. Les textes thaïs de l'écran simple ne sont pas touchés.
-- Mise en ligne : avec le nouvel écran ou avant lui (l'ancien écran ignore « disponible »). Retour : retour-191-fiduciaire-module.sql.
-- Contrôle : verif-fiduciaire-module.mjs.

begin;

do $$
begin
  if to_regprocedure('public.fiduciaire_reglages(uuid)') is null or to_regprocedure('public.fiduciaire_concernee(uuid)') is null then
    raise exception 'migration 191 : jouer d''abord la migration 36 (fiduciaire_reglages, fiduciaire_concernee)';
  end if;
end $$;

-- 1. Reprise, avec les fonctions d'avant.
update reglages r
   set valeur = jsonb_set(r.valeur, '{fiduciaire}',
         f || case when jsonb_typeof(f -> 'disponible') = 'boolean' then '{}'::jsonb else jsonb_build_object('disponible', fiduciaire_concernee(r.entite_id)) end
           || case when jsonb_typeof(f -> 'actif') = 'boolean' then '{}'::jsonb else jsonb_build_object('actif', (fiduciaire_reglages(r.entite_id) ->> 'actif')::boolean) end
           || jsonb_build_object('reprise_191', to_jsonb(array_remove(array[
                case when jsonb_typeof(f -> 'disponible') = 'boolean' then null else 'disponible' end,
                case when jsonb_typeof(f -> 'actif') = 'boolean' then null else 'actif' end,
                case when sans_bloc then 'bloc' end], null))))
  from (select entite_id, jsonb_typeof(valeur -> 'fiduciaire') is distinct from 'object' as sans_bloc,
               case when jsonb_typeof(valeur -> 'fiduciaire') = 'object' then valeur -> 'fiduciaire' else '{}'::jsonb end as f from reglages) x
 where x.entite_id = r.entite_id and jsonb_typeof(r.valeur) = 'object' and not (x.f ? 'reprise_191')
   and (jsonb_typeof(x.f -> 'disponible') is distinct from 'boolean' or jsonb_typeof(x.f -> 'actif') is distinct from 'boolean');

-- 2. Le réglage décide.
create or replace function fiduciaire_concernee(p_entite uuid) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((
    select case when jsonb_typeof(valeur #> '{fiduciaire,disponible}') = 'boolean' then (valeur #>> '{fiduciaire,disponible}')::boolean
                else coalesce(nullif(valeur ->> 'fonctionnement', ''), 'sur_mesure') <> 'sur_mesure' end
      from reglages where entite_id = p_entite), false)
$$;
revoke all on function fiduciaire_concernee(uuid) from public, anon, authenticated;

commit;
