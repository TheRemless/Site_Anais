-- Retour en arrière de la migration 205 (module Banque) : rapprochements et questions supprimés, usages « banque » et « banque_pdf » retirés
-- de la contrainte du journal de l'assistant (les lignes de journal de ces usages sont supprimées : elles ne passeraient plus la contrainte).
-- Après retour-206. Se rejoue sans effet.
begin;
drop function if exists banque_rapprochements_import(uuid);
drop function if exists banque_budget(uuid, timestamptz);
drop table if exists banque_questions;
drop table if exists banque_rapprochements;
do $$
declare
  def text;
  valeurs text[];
begin
  select pg_get_constraintdef(oid) into def from pg_constraint where conname = 'assistant_journal_usage_check' and conrelid = 'assistant_journal'::regclass;
  if def is null or def !~ '''banque' then return; end if;
  delete from assistant_journal where usage in ('banque', 'banque_pdf');
  -- Les valeurs écrites entre apostrophes, sous les deux formes que rend Postgres : ARRAY['a'::text, …] ou '{a,b}'::text[].
  select array_agg(distinct v) into valeurs
    from regexp_matches(def, '''([^'']*)''', 'g') m, regexp_split_to_table(m[1], '[{},]') v where v ~ '^[a-z_]+$' and v <> 'text';
  valeurs := array(select x from unnest(valeurs) x where x not in ('banque', 'banque_pdf') order by x);
  alter table assistant_journal drop constraint assistant_journal_usage_check;
  execute format('alter table assistant_journal add constraint assistant_journal_usage_check check (usage in (%s))', (select string_agg(quote_literal(x), ', ') from unnest(valeurs) x));
end $$;
commit;
