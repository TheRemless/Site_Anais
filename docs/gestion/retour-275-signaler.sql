-- Retour arrière de « Signaler » (migration-275-signaler.sql). ATTENTION : tous les retours et leurs réponses sont supprimés, les notifications déjà reçues restent.
-- Les images du bucket « retours-images » restent à vider à la main (Storage) : une suppression de ligne SQL ne retire pas le fichier. Défaire d'abord les retours 278, 277 et 276.
begin;
-- L'usage « retours » du journal de l'assistant : ses lignes partent, la contrainte redevient celle d'avant (la liste en place, moins « retours »).
delete from assistant_journal where usage = 'retours';
do $$
declare
  def text;
  valeurs text[];
begin
  select pg_get_constraintdef(oid) into def from pg_constraint where conname = 'assistant_journal_usage_check' and conrelid = 'assistant_journal'::regclass;
  if def is null then return; end if;
  select array_agg(distinct v) into valeurs
    from regexp_matches(def, '''([^'']*)''', 'g') m, regexp_split_to_table(m[1], '[{},]') v where v ~ '^[a-z_]+$' and v <> 'text';
  valeurs := array(select distinct x from unnest(coalesce(valeurs, '{}')) x where x <> 'retours' order by x);
  alter table assistant_journal drop constraint assistant_journal_usage_check;
  execute format('alter table assistant_journal add constraint assistant_journal_usage_check check (usage in (%s))', (select string_agg(quote_literal(x), ', ') from unnest(valeurs) x));
end $$;
delete from notifications where type in ('retour.recu', 'retour.precision', 'retour.reponse');
delete from notifications_types where type in ('retour.recu', 'retour.precision', 'retour.reponse');
drop function if exists retour_ticket(uuid, integer, text);
drop function if exists retour_supprimer(uuid);
drop function if exists retour_repondre(uuid, text, text);
drop function if exists retour_etat(uuid, text);
drop function if exists retours_lus(uuid[]);
drop function if exists retour_retirer(uuid);
drop function if exists retour_regle(uuid);
drop function if exists retour_preciser(uuid, text, boolean);
drop function if exists retour_envoyer(jsonb);
drop function if exists retour_en_json(uuid);
drop function if exists retour_notifier(retours, text, text, uuid);
drop function if exists retour_gravite_mot(text, text);
drop function if exists retour_prenom(uuid);
drop policy if exists "retours : lire une image" on storage.objects;
drop policy if exists "retours : ajouter une image" on storage.objects;
drop policy if exists "retours : retirer une image" on storage.objects;
drop policy if exists "retours : supprimer une image (éditeur)" on storage.objects;
drop table if exists retours_fil;
drop table if exists retours_actes;
drop table if exists usage_codes;
drop table if exists retours;
drop function if exists peut_voir_retours();
commit;
