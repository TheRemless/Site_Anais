-- Retour en arrière de la migration 191 (lot L7) : fiduciaire_concernee reprend sa définition de la migration 36, et les clés que la
-- reprise a ajoutées (fiduciaire.reprise_191) sont retirées. Un réglage changé depuis à l'écran est gardé. Se rejoue sans effet.

begin;

create or replace function fiduciaire_concernee(p_entite uuid) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select valeur->>'fonctionnement' from reglages where entite_id = p_entite) in ('excursions', 'taxi'), false)
$$;
revoke all on function fiduciaire_concernee(uuid) from public, anon, authenticated;

-- Une entreprise qui n'avait pas de bloc fiduciaire (« bloc » dans la liste) le retrouve absent s'il est resté vide.
update reglages
   set valeur = case when (valeur #> '{fiduciaire,reprise_191}') ? 'bloc'
                      and (valeur -> 'fiduciaire') - 'reprise_191' - array(select jsonb_array_elements_text(valeur #> '{fiduciaire,reprise_191}')) = '{}'::jsonb
                     then valeur - 'fiduciaire'
                     else jsonb_set(valeur, '{fiduciaire}', (valeur -> 'fiduciaire') - 'reprise_191' - array(select jsonb_array_elements_text(valeur #> '{fiduciaire,reprise_191}'))) end
 where jsonb_typeof(valeur #> '{fiduciaire,reprise_191}') = 'array';

commit;
