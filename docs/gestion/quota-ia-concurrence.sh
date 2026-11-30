#!/bin/bash
# Vingt sessions Postgres lancées ensemble sur quota_ia_reserver, au bord du plafond. Témoin : la même fonction sans « for update ».
S=${S:-$(mktemp -d)}
P="psql -h 127.0.0.1 -p 55433 -U postgres -d l9 -qAt -v ON_ERROR_STOP=1"
$P <<'SQL'
delete from quotas_reservations; delete from assistant_journal;
insert into organisations (id, nom, fuseau, langue, options) values ('11111111-1111-1111-1111-111111111111', 'Agence Essai', 'Europe/Lisbon', 'en', array['assistant']) on conflict (id) do nothing;
insert into entites (id, nom, slug, organisation_id) values ('22222222-2222-2222-2222-222222222222', 'Entreprise Essai', 'essai', '11111111-1111-1111-1111-111111111111') on conflict (id) do nothing;
insert into quotas_organisation (organisation_id, ia_plafond_mois) values ('11111111-1111-1111-1111-111111111111', 10) on conflict (organisation_id) do update set ia_plafond_mois = 10;
insert into assistant_journal (user_id, entite_id, usage, statut, cout_estime_usd) values (gen_random_uuid(), '22222222-2222-2222-2222-222222222222', 'agent', 'ok', 0.5), (gen_random_uuid(), '22222222-2222-2222-2222-222222222222', 'lire', 'ok', 8.2);
-- La copie témoin : même corps, sans le verrou ; les deux copies attendent 50 ms entre la lecture de la dépense et l'écriture de la place,
-- pour élargir la fenêtre où deux appels se croisent.
do $$
declare d text := pg_get_functiondef('quota_ia_reserver(uuid,text,uuid,numeric)'::regprocedure);
begin
  d := replace(d, 'estimation := quota_ia_estimation(p_org, p_famille);', 'estimation := quota_ia_estimation(p_org, p_famille); perform pg_sleep(0.05);');
  execute replace(d, 'public.quota_ia_reserver(', 'public.essai_avec_verrou(');
  execute replace(replace(d, 'public.quota_ia_reserver(', 'public.essai_sans_verrou('), 'for update', '');
end $$;
SQL
for f in quota_ia_reserver essai_avec_verrou essai_sans_verrou; do
  $P -c "delete from quotas_reservations"
  # Barrière : une session tient un verrou consultatif, les vingt attendent dessus, puis partent ensemble.
  ( $P -c "select pg_advisory_lock(4242); select pg_sleep(2); select pg_advisory_unlock(4242);" >/dev/null ) &
  sleep 0.5
  for i in $(seq 1 20); do ( $P -c "select pg_advisory_lock_shared(4242); select pg_advisory_unlock_shared(4242);" -c "select ($f('11111111-1111-1111-1111-111111111111', 'agent', gen_random_uuid()) ->> 'ok')" > $S/c-$f-$i.txt ) & done
  wait
  passes=$(cat $S/c-$f-*.txt | grep -c '^true$')
  en_vol=$($P -c "select coalesce(sum(estimation_usd), 0) from quotas_reservations")
  echo "$f : $passes sur 20 passent, en cours $en_vol $, dépense 8,70 $, plafond 10 $"
done
