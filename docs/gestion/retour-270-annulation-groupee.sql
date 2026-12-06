-- Retour de la migration 270. À lancer APRÈS être revenu à la fonction « agent » et à l'écran d'avant. Rejouable.
-- Les cartes d'annulation, d'avis de météo et de rappels disparaissent des discussions : ce qu'elles ont annulé reste annulé, il se rétablit ensuite dans la fiche du dossier.
begin;
drop function if exists agent_annulation_message(uuid);
drop function if exists agent_annulation_lignes(uuid);
drop function if exists agent_annulation(uuid, jsonb);
drop function if exists annuler_services_defaire(jsonb, jsonb);
drop function if exists annuler_services(uuid, jsonb);
delete from agent_cartes where genre in ('annulation', 'meteo', 'rappels');
create or replace function figer_agent_resultat() returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if coalesce(current_setting('gestion.agent_argent', true), '') <> '1' then
    new.resultat := case when tg_op = 'INSERT' then null else old.resultat end;
  end if;
  return new;
end
$$;
revoke all on function figer_agent_resultat() from public, anon, authenticated;
do $$
declare
  c record;
  genres text[] := '{}';
begin
  for c in select conname, pg_get_constraintdef(oid) as def from pg_constraint where conrelid = 'public.agent_cartes'::regclass and contype = 'c' and pg_get_constraintdef(oid) ~ '\mgenre\M' loop
    genres := genres || array(select m[1] from regexp_matches(c.def, '''([a-z_]+)''', 'g') as m);
    execute format('alter table public.agent_cartes drop constraint %I', c.conname);
  end loop;
  execute format('alter table public.agent_cartes add constraint agent_cartes_genre_check check (genre in (%s))', (select string_agg(quote_literal(g), ', ' order by g) from (select distinct unnest(genres) g) x where g not in ('annulation', 'meteo', 'rappels')));
end
$$;
commit;
