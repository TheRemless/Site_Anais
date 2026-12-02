-- Retour en arrière de la migration 215 : les déclencheurs et leur fonction sont retirés, la table journaux_archives est GARDÉE avec ce
-- qu'elle contient (c'est la trace qu'on voulait garder). Pour la supprimer aussi, après lecture : drop table journaux_archives;
-- Se rejoue sans effet.
begin;
do $$
begin
  if to_regclass('public.options_journal') is not null then execute 'drop trigger if exists journaux_archiver on options_journal'; end if;
  if to_regclass('public.assistant_journal') is not null then execute 'drop trigger if exists journaux_archiver on assistant_journal'; end if;
end $$;
drop function if exists journaux_archiver();
commit;
