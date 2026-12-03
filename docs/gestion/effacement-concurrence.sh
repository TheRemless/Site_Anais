#!/bin/bash
# Effacer une personne pendant que quelqu'un écrit (migration 248) : deux sessions d'un vrai Postgres, que PGlite ne sait pas faire.
#   docs/gestion/sauvegarde/base-recette.sh recette_effacement && docs/gestion/effacement-concurrence.sh recette_effacement
# Refuse toute base dont le nom ne commence pas par « recette_ ». Personnes et téléphones inventés (+44 7700 900xxx).
set -uo pipefail
BASE="${1:-}"; printf '%s' "$BASE" | grep -qE '^recette_[a-z0-9_]{1,50}$' || { echo "nom attendu : recette_…" >&2; exit 1; }
export PGPASSWORD="${PGPASSWORD:-postgres}"
P=("${PG_BIN:-/opt/homebrew/opt/postgresql@17/bin}/psql" -X -q -A -t -h 127.0.0.1 -p "${PG_PORT:-54322}" -U postgres -d "$BASE" -v ON_ERROR_STOP=1)
T="$(mktemp -d)"; trap 'rm -rf "${T:?}"' EXIT
O=eeeeeeee-0000-4000-8000-000000000001; E=eeeeeeee-0000-4000-8000-000000000002; U=eeeeeeee-0000-4000-8000-000000000003
C1=eeeeeeee-0000-4000-8000-000000000011; C2=eeeeeeee-0000-4000-8000-000000000012; V1=eeeeeeee-0000-4000-8000-000000000021; V2=eeeeeeee-0000-4000-8000-000000000022
echecs=0
ok() { if [ "$1" = "$2" ]; then echo "  ok: $3"; else echo "  ECHEC: $3 (attendu « $2 », reçu « $1 »)"; echecs=$((echecs+1)); fi; }
# Comme PostgREST : le rôle puis l'identité, seulement dans request.jwt.claims (versions récentes).
QUI="set local role authenticated; select set_config('request.jwt.claims', '{\"sub\":\"$U\",\"role\":\"authenticated\"}', true) \\g /dev/null"
semer() {
  "${P[@]}" >/dev/null <<SQL
set session_replication_role = replica;
delete from whatsapp_messages; delete from whatsapp_conversations; delete from taches; delete from clients; delete from journal; delete from effacements; delete from fichiers_a_effacer; delete from notifications_evenements;
insert into organisations (id, nom, langue, fuseau, options) values ('$O', 'Agence Essai', 'fr', 'Europe/Zurich', array['whatsapp']) on conflict do nothing;
insert into entites (id, slug, nom, organisation_id) values ('$E', 'secret', 'Entreprise Essai', '$O') on conflict do nothing;
insert into auth.users (id, email) values ('$U', 'admin@agence.test') on conflict do nothing;
insert into profils (user_id, email, super_admin, actif, organisation_id) values ('$U', 'admin@agence.test', true, true, '$O') on conflict do nothing;
insert into clients (id, entite_id, prenom, nom, telephone) values ('$C1', '$E', 'Zélie', 'Quartefeuille', '+447700900123'), ('$C2', '$E', 'Odette', 'Marchandisse', '+447700900789');
insert into whatsapp_conversations (id, organisation_id, entite_id, entite_source, telephone, nom, client_id) values ('$V1', '$O', '$E', 'client', '+447700900123', 'Zélie Quartefeuille', '$C1'), ('$V2', '$O', '$E', 'client', '+447700900789', 'Odette Marchandisse', '$C2');
insert into whatsapp_messages (conversation_id, sens, origine, type, texte, envoye_le) values ('$V1', 'entrant', 'client', 'text', 'Ancien message', now() - interval '1 day'), ('$V2', 'entrant', 'client', 'text', 'Je voyage avec Zélie Quartefeuille', now() - interval '1 day');
insert into taches (entite_id, titre) values ('$E', 'Voir Zélie Quartefeuille et Odette Marchandisse');
set session_replication_role = origin;
SQL
}
jeton() { "${P[@]}" 2>&1 <<SQL
begin; $QUI
select effacer_personne(array['$1']::uuid[]) ->> 'jeton'; rollback;
SQL
}
# effacer <client> <jeton> <secondes gardées avant de valider>
effacer() { "${P[@]}" 2>&1 <<SQL
begin; $QUI
select coalesce(r ->> 'refus', case when r ? 'recu' then 'fait' else r::text end) from effacer_personne(array['$1']::uuid[], '{}', '{}', false, '$2') r;
select pg_sleep($3) \g /dev/null
commit;
SQL
}
recevoir() { "${P[@]}" 2>&1 <<SQL
begin; select whatsapp_ranger('$O', '+447700900123', 'Zélie', '{"sens":"entrant","origine":"client","type":"text","texte":"Message pendant","meta_id":"wamid.pendant"}') ->> 'nouveau';
select pg_sleep($1) \g /dev/null
commit;
SQL
}
q() { "${P[@]}" -c "$1"; }

echo "== Un message arrive pendant l'effacement =="
semer; J=$(jeton $C1); ok "${#J}" 32 "l'aperçu donne un jeton"
effacer $C1 "$J" 3 > $T/a & sleep 1
ok "$(q "select count(*) from clients where id = '$C1'")" 1 "témoin : avant la validation, une autre session voit encore la fiche"
t0=$(date +%s); recevoir 0 > $T/b; t1=$(date +%s); wait
ok "$(cat $T/a)" fait "l'effacement va au bout"
ok "$(cat $T/b)" true "le message n'est pas perdu"
ok "$([ $((t1-t0)) -ge 1 ] && echo attend)" attend "il a attendu la fin de l'effacement"
ok "$(q "select count(*) || ' ' || string_agg(m.texte, ',') from whatsapp_messages m join whatsapp_conversations c on c.id = m.conversation_id where c.telephone = '+447700900123'")" "1 Message pendant" "la conversation neuve ne contient que ce message"
ok "$(q "select count(*) from whatsapp_conversations where id = '$V1' or client_id = '$C1'")" 0 "rien de l'ancienne conversation ni de la fiche"

echo "== Le message est arrivé juste avant, pas encore validé =="
semer; J=$(jeton $C1)
recevoir 3 > $T/b & sleep 1
effacer $C1 "$J" 0 > $T/a; wait
ok "$(cat $T/a)" perime "l'effacement attend, voit le message et s'annule : l'aperçu est à refaire"
ok "$(q "select count(*) from whatsapp_messages where conversation_id = '$V1'")" 2 "rien n'a été effacé, les deux messages sont là"

echo "== Deux effacements croisés : chacune est citée chez l'autre =="
semer; J1=$(jeton $C1); J2=$(jeton $C2)
effacer $C1 "$J1" 2 > $T/a & effacer $C2 "$J2" 2 > $T/b & wait
ok "$(cat $T/a $T/b | sort | tr '\n' ' ')" "fait perime " "l'un passe, l'autre attend puis demande un nouvel aperçu, sans interblocage"
for c in $C1 $C2; do if [ "$(q "select count(*) from clients where id = '$c'")" = 1 ]; then effacer $c "$(jeton $c)" 0 > $T/c; ok "$(cat $T/c)" fait "refait avec son nouvel aperçu, le second passe"; fi; done
ok "$(q "select (select count(*) from clients) + (select count(*) from whatsapp_conversations) + (select count(*) from taches where titre ~ 'Quartefeuille|Marchandisse') + (select count(*) from journal where libelle ~ 'Quartefeuille|Marchandisse')")" 0 "plus rien des deux personnes"
ok "$(q "select titre from taches")" "Voir [effacé] et [effacé]" "la tâche commune reste, sans leurs noms"

echo "== Une fiche modifiée entre l'aperçu et l'effacement =="
semer; J=$(jeton $C1); q "insert into taches (entite_id, titre) values ('$E', 'Encore Zélie Quartefeuille')"
ok "$(effacer $C1 "$J" 0)" perime "l'effacement s'annule"
[ $echecs = 0 ] && echo "TOUT EST BON" || { echo "$echecs ÉCHEC(S)"; exit 1; }
