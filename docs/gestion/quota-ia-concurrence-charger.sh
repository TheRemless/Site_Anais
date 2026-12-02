#!/bin/bash
# Lot L9 : charge schema.sql, les données de départ et toutes les migrations dans une base JETABLE « l9 » d'un Postgres local
# (port 55433, initdb à part, jamais une base réelle), pour quota-ia-concurrence.sh.
S=${S:-$(mktemp -d)}
W=${W:-$(cd "$(dirname "$0")/../.." && pwd)/docs/gestion}
P="psql -h 127.0.0.1 -p 55433 -U postgres -q -v ON_ERROR_STOP=1"
$P -c "drop database if exists l9" -c "create database l9"
for r in anon authenticated service_role; do $P -c "drop role if exists $r" 2>/dev/null; done
node -e 'const fs=require("fs");const s=fs.readFileSync(process.argv[1]+"verif-quota-ia.mjs","utf8");const h=s.slice(s.indexOf("const harnais = `")+17,s.indexOf("`;",s.indexOf("const harnais = `")));fs.writeFileSync(process.argv[2]+"/harnais.sql",h)' $W/ $S
$P -d l9 -f $S/harnais.sql || exit 1
sed 's/create extension if not exists pgcrypto;//' $W/schema.sql > $S/schema.sql
$P -d l9 -f $S/schema.sql -f $W/donnees-ztp-depart.sql > $S/mig.log 2>&1 || { echo base; tail -3 $S/mig.log; exit 1; }
for f in $(ls $W | grep -E '^migration-[0-9]+-.*\.sql$' | sort -t- -k2 -n); do
  n=$(echo $f | cut -d- -f2); [ $n -lt 17 ] && continue
  sed 's/create extension if not exists pgcrypto;//' $W/$f > $S/m.sql
  $P -d l9 -f $S/m.sql > $S/mig.log 2>&1 || { echo "ECHEC $f"; grep -i error $S/mig.log | head -3; exit 1; }
done
echo charge
