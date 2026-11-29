#!/bin/bash
# Crée une base locale vide au schéma de CE dépôt (schema.sql puis les migrations à partir de la 17), dans le Postgres de Gestion-Test.
# Sert à essayer les migrations d'un lot et à recevoir une restauration d'essai (docs/gestion/exploitation.md). Rien n'est lu en ligne.
#
#   docs/gestion/sauvegarde/base-recette.sh recette_mon_lot
#   docs/gestion/sauvegarde/base-recette.sh --supprimer recette_mon_lot
#
# Le nom commence toujours par « recette_ » : la base partagée « postgres » n'est jamais écrite. Prérequis : Gestion-Test démarré, psql 17.
set -euo pipefail

arreter() { echo "base-recette : $*" >&2; exit 1; }
SUPPRIMER=0
if [ "${1:-}" = "--supprimer" ]; then SUPPRIMER=1; shift; fi
BASE="${1:-}"
printf '%s' "$BASE" | grep -qE '^recette_[a-z0-9_]{1,50}$' || arreter "nom attendu : recette_… (minuscules, chiffres, _)"

SQL="$(cd "$(dirname "$0")/.." && pwd)"
PG="${PG_BIN:-/opt/homebrew/opt/postgresql@17/bin}"
[ -x "$PG/psql" ] || arreter "psql 17 introuvable dans $PG (brew install postgresql@17, ou PG_BIN=…)"
# Mot de passe par défaut d'un Supabase local, connu de tous : il n'ouvre que cette machine.
export PGPASSWORD="${PGPASSWORD:-postgres}" PGCONNECT_TIMEOUT=10
HOTE=(-h 127.0.0.1 -p "${PG_PORT:-54322}")
admin() { "$PG/psql" -X -q "${HOTE[@]}" -U supabase_admin -v ON_ERROR_STOP=1 "$@"; }

admin -d postgres -c "select 1" >/dev/null || arreter "Postgres local injoignable : démarrer Gestion-Test"
if [ "$SUPPRIMER" = 1 ]; then
  admin -d postgres -c "drop database if exists $BASE"
  echo "Base $BASE supprimée."
  exit 0
fi
[ -z "$(admin -d postgres -Atc "select 1 from pg_database where datname = '$BASE'")" ] || arreter "$BASE existe déjà (--supprimer d'abord)"

TMP="$(mktemp -d)"
trap 'rm -rf "${TMP:?}"' EXIT
# Les comptes et le stockage viennent de Supabase : leur structure est copiée de la base locale, sans données. Le schéma public est ensuite
# vidé et reconstruit depuis le dépôt, avec les droits qu'un projet Supabase donne par défaut.
admin -d postgres -c "create database $BASE owner postgres"
"$PG/pg_dump" "${HOTE[@]}" -U supabase_admin -d postgres --schema-only -n public -n auth -n storage > "$TMP/structure.sql"
admin -d "$BASE" -c 'create schema if not exists extensions' -c 'create extension if not exists pgcrypto schema extensions' -c 'create extension if not exists "uuid-ossp" schema extensions' -c 'drop schema public cascade'
admin -d "$BASE" -f "$TMP/structure.sql" >/dev/null
admin -d "$BASE" >/dev/null 2>"$TMP/droits.log" <<'FIN' || { cat "$TMP/droits.log" >&2; arreter "droits du schéma public non posés"; }
drop schema public cascade;
create schema public authorization pg_database_owner;
grant usage on schema public to public, postgres, anon, authenticated, service_role;
alter default privileges for role postgres in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges for role postgres in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges for role postgres in schema public grant all on functions to anon, authenticated, service_role;
FIN

cd "$SQL"
MIGRATIONS="$(ls migration-*.sql | sed -E 's/^migration-([0-9]+)-.*/\1 &/' | sort -n | awk '$1 >= 17 { print $2 }')"
for f in schema.sql $MIGRATIONS; do
  "$PG/psql" -X -q "${HOTE[@]}" -U postgres -d "$BASE" -v ON_ERROR_STOP=1 -f "$f" >"$TMP/sql.log" 2>&1 || { grep -E 'ERROR|DETAIL' "$TMP/sql.log" >&2; arreter "échec sur $f (base $BASE laissée en l'état)"; }
done
echo "Base $BASE prête : schema.sql et $(echo "$MIGRATIONS" | wc -l | tr -d ' ') migrations, jusqu'à $(echo "$MIGRATIONS" | tail -1)."
