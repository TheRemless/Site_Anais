-- Retour en arrière de la migration 243 : la fonction et la clé « application », elle seule (les clés ajoutées par d'autres migrations, avant
-- ou après, restent permises). Les pays déjà posés restent.
begin;
drop function if exists regler_contexte_client(uuid, text, text, text, text);
delete from plateforme_reglages where cle = 'application';
do $$
declare
  cles text[];
begin
  select array(select m[1] from regexp_matches(pg_get_constraintdef(c.oid), '''([^'']+)''', 'g') with ordinality as x(m, rang) order by rang) into cles
  from pg_constraint c where c.conrelid = 'plateforme_reglages'::regclass and c.conname = 'plateforme_reglages_cle_check';
  if 'application' = any (cles) then
    alter table plateforme_reglages drop constraint plateforme_reglages_cle_check;
    execute format('alter table plateforme_reglages add constraint plateforme_reglages_cle_check check (cle in (%s))',
      (select string_agg(quote_literal(k), ', ' order by rang) from unnest(cles) with ordinality as u(k, rang) where k <> 'application'));
  end if;
end
$$;
commit;
