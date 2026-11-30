-- Retour en arrière de la migration 191 (lot L7) : fiduciaire_concernee reprend sa définition de la migration 36, et les clés que la
-- reprise a ajoutées (fiduciaire.reprise_191) sont retirées si elles valent encore la valeur écrite : un réglage changé depuis à l'écran
-- est gardé. Se rejoue sans effet.

begin;

create or replace function fiduciaire_concernee(p_entite uuid) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select valeur->>'fonctionnement' from reglages where entite_id = p_entite) in ('excursions', 'taxi'), false)
$$;
revoke all on function fiduciaire_concernee(uuid) from public, anon, authenticated;

-- Chaque clé écrite par la reprise (reprise_191.ecrit) est retirée si elle vaut encore la valeur écrite ; changée depuis à l'écran, elle reste.
-- Une entreprise qui n'avait pas de bloc fiduciaire (reprise_191.bloc) le retrouve absent s'il est resté vide.
create or replace function pg_temp.retour_191(f jsonb) returns jsonb language plpgsql as $$
declare
  ecrit jsonb := coalesce(f #> '{reprise_191,ecrit}', '{}'::jsonb);
  k text;
  v jsonb;
begin
  for k, v in select * from jsonb_each(ecrit) loop
    if f -> k = v then f := f - k; end if;
  end loop;
  return f - 'reprise_191';
end $$;
update reglages
   set valeur = case when (valeur #> '{fiduciaire,reprise_191,bloc}') = 'true'::jsonb and pg_temp.retour_191(valeur -> 'fiduciaire') = '{}'::jsonb
                     then valeur - 'fiduciaire'
                     else jsonb_set(valeur, '{fiduciaire}', pg_temp.retour_191(valeur -> 'fiduciaire')) end
 where jsonb_typeof(valeur #> '{fiduciaire,reprise_191}') = 'object';

commit;
