-- Gestion : migration 215 (01.12.2026), les journaux de la Banque survivent aux retours en arrière (relecture R407-12).
-- retour-200 efface les lignes « banque » du journal des options (options_journal) et retour-205 celles des usages « banque » et
-- « banque_pdf » du journal de l'IA (assistant_journal, coût et jetons). Ces retours sont gelés (PR 413) : on ne les change pas. Cette
-- migration garde une copie de chaque ligne Banque supprimée de ces deux journaux dans journaux_archives, quel que soit le chemin
-- (retour, suppression à la main). La purge annuelle de l'assistant (migration 27, lignes de plus de 365 jours) n'est pas archivée.
-- journaux_archives n'est lisible par aucune session (RLS sans politique, droits retirés) ; la sauvegarde nocturne la prend avec le reste
-- du schéma public. Une organisation supprimée laisse ses lignes Banque dans l'archive (identifiant d'organisation seul, aucun nom).
-- Décision de Jérémy du 01.12.2026 (« Fais ce qu'il faut. »). Idempotente. Retour : retour-215-journaux-archives.sql (déclencheurs
-- retirés, archive gardée).
begin;

create table if not exists journaux_archives (
  id bigint generated always as identity primary key,
  journal text not null check (journal in ('options_journal', 'assistant_journal')),
  ligne jsonb not null,
  archive_le timestamptz not null default now(),
  archive_par uuid,
  role_bd text not null default current_user
);
alter table journaux_archives enable row level security;
revoke all on journaux_archives from public, anon, authenticated;

create or replace function journaux_archiver() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  -- Des IF imbriqués : chaque table n'a que ses colonnes (old.usage n'existe pas dans options_journal).
  if tg_table_name = 'assistant_journal' then
    if old.usage not in ('banque', 'banque_pdf') or old.cree_le < now() - interval '365 days' then return old; end if;
  else
    if old.option <> 'banque' then return old; end if;
  end if;
  insert into journaux_archives (journal, ligne, archive_par) values (tg_table_name, to_jsonb(old), auth.uid());
  return old;
end
$$;
revoke all on function journaux_archiver() from public, anon, authenticated;

drop trigger if exists journaux_archiver on options_journal;
create trigger journaux_archiver before delete on options_journal for each row execute function journaux_archiver();
drop trigger if exists journaux_archiver on assistant_journal;
create trigger journaux_archiver before delete on assistant_journal for each row execute function journaux_archiver();

commit;
