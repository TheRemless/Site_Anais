-- Retour de la migration 300 : les cartes de correction et leur journal disparaissent (les corrections déjà faites restent faites). Jouer d'abord les retours 302 et 301.
begin;
delete from agent_cartes where genre in ('correction', 'rattachement', 'fusion_clients');
do $$
declare
  c record;
  genres text[] := '{}';
begin
  for c in select conname, pg_get_constraintdef(oid) as def from pg_constraint where conrelid = 'public.agent_cartes'::regclass and contype = 'c' and pg_get_constraintdef(oid) ~ '\mgenre\M' loop
    genres := genres || array(select m[1] from regexp_matches(c.def, '''([a-z_]+)''', 'g') as m);
    execute format('alter table public.agent_cartes drop constraint %I', c.conname);
  end loop;
  execute format('alter table public.agent_cartes add constraint agent_cartes_genre_check check (genre in (%s))', (select string_agg(quote_literal(g), ', ' order by g) from (select distinct unnest(genres) g) x where g not in ('correction', 'rattachement', 'fusion_clients')));
end
$$;
drop function if exists agent_journal_lire(uuid);
drop trigger if exists agent_journal_purger on agent_messages;
drop function if exists agent_journal_purger_message();
drop function if exists agent_journal_purger();
drop function if exists agent_journal_ecrire(uuid, uuid, uuid, uuid, jsonb, jsonb);
drop function if exists agent_carte_visible(uuid);
drop table if exists agent_corrections;
commit;
