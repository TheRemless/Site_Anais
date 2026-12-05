-- Retour de la migration 263. À lancer APRÈS être revenu à la fonction « agent » et à l'écran d'avant. Rejouable.
-- Les cartes d'argent disparaissent des discussions : l'argent qu'elles ont noté reste dans les fiches, il se corrige ensuite dans les écrans.
begin;
drop function if exists agent_argent(uuid, jsonb, jsonb);
drop function if exists banque_rouvrir_parts(uuid, uuid[]);
drop function if exists agent_argent_cibles(jsonb);
delete from agent_cartes where genre = 'argent';
drop trigger if exists figer_agent_resultat on agent_cartes;
drop function if exists figer_agent_resultat();
alter table agent_cartes drop column if exists resultat;
do $$
declare
  c record;
  genres text[] := '{}';
begin
  for c in select conname, pg_get_constraintdef(oid) as def from pg_constraint where conrelid = 'public.agent_cartes'::regclass and contype = 'c' and pg_get_constraintdef(oid) ~ '\mgenre\M' loop
    genres := genres || array(select m[1] from regexp_matches(c.def, '''([a-z_]+)''', 'g') as m);
    execute format('alter table public.agent_cartes drop constraint %I', c.conname);
  end loop;
  execute format('alter table public.agent_cartes add constraint agent_cartes_genre_check check (genre in (%s))', (select string_agg(quote_literal(g), ', ' order by g) from (select distinct unnest(genres) g) x where g <> 'argent'));
end
$$;
commit;
