-- Retour de la migration 310. À lancer APRÈS être revenu à la fonction « agent » et à l'écran d'avant. Rejouable.
-- Les procédures et les cartes « procedure » des discussions sont effacées : les exporter d'abord (select * from agent_procedures) si elles
-- doivent servir encore.
begin;
delete from agent_cartes where genre = 'procedure';
drop table if exists agent_procedures;
drop function if exists noter_agent_procedure();
drop function if exists procedure_refus(text);
do $$
declare
  c record;
  genres text[] := '{}';
begin
  for c in select conname, pg_get_constraintdef(oid) as def from pg_constraint where conrelid = 'public.agent_cartes'::regclass and contype = 'c' and pg_get_constraintdef(oid) ~ '\mgenre\M' loop
    genres := genres || array(select m[1] from regexp_matches(c.def, '''([a-z_]+)''', 'g') as m);
    execute format('alter table public.agent_cartes drop constraint %I', c.conname);
  end loop;
  execute format('alter table public.agent_cartes add constraint agent_cartes_genre_check check (genre in (%s))', (select string_agg(quote_literal(g), ', ' order by g) from (select distinct unnest(genres) g) x where g <> 'procedure'));
end
$$;
commit;
