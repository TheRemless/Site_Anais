// Migrations 320 et 321 : les droits calculés une fois par requête ne changent rien à qui voit quoi. Postgres en mémoire (PGlite).
// La base est montée jusqu'à la migration d'avant, remplie de trois organisations, puis chaque table est lue, modifiée, supprimée et recopiée
// par chaque profil. La 320 passe, on recommence, et les deux relevés doivent être identiques ligne à ligne (contenu compris, pas seulement le
// nombre). De même pour les fonctions que la 321 réécrit.
// Les profils couvrent les branches des droits : administrateur, « tous droits », employé, « ses dossiers », sans permission, fiduciaire,
// sans membre, partenaire, compte désactivé, compte sans organisation, éditeur, membre d'une entreprise d'une autre organisation, visiteur.
// Les lignes aussi : chaque entreprise, aucune entreprise, une entreprise d'une autre organisation, option coupée, auteur ou non.
// Le relevé ne vaut que s'il discrimine : chaque table doit être lue par au moins un profil et refusée à au moins un autre, sinon échec.
//   GESTION_SQL=<repo>/docs/gestion/ node verif-droits-une-fois.mjs
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import { migrations as migrationsDuDepot, autour, horsEtatFinal, HARNAIS_SUPABASE } from "./verif-migrations.mjs";
const W = process.env.GESTION_SQL || "./";
let echecs = 0;
const ok = (c, msg) => { if (!c) { echecs++; console.log("  ECHEC:", msg); } else console.log("  ok:", msg); };
const lire = (f) => fs.readFileSync(W + f, "utf8").replace("create extension if not exists pgcrypto;", "");
const M320 = "migration-320-droits-une-fois.sql";
const M321 = "migration-321-chemins-chauds.sql";

const db = new PGlite();
const q = async (s) => (await db.query(s)).rows;
await db.exec(HARNAIS_SUPABASE);
await db.exec(lire("schema.sql") + lire("donnees-ztp-depart.sql"));
const { avant, apres } = autour(migrationsDuDepot(), M320);
for (const f of avant) await db.exec(lire(f));

// ---------- Jeu de données ----------
// Contraintes CHECK ôtées (sauf celle de plateforme_reglages, que les migrations suivantes relisent) et déclencheurs coupés : seules les politiques sont jugées ici, il faut une ligne de chaque forme, pas une ligne valable.
await db.exec(`do $$ declare r record; begin
  for r in select conrelid::regclass t, conname n from pg_constraint where contype = 'c' and connamespace = 'public'::regnamespace and conrelid <> 'plateforme_reglages'::regclass loop execute format('alter table %s drop constraint %I', r.t, r.n); end loop;
end $$; set session_replication_role = replica;
create function zz(t text, o int, k int) returns uuid language sql immutable as $$ select md5(t || ':' || o || ':' || k)::uuid $$;
grant execute on function zz(text, int, int) to anon, authenticated;`);
// Profils (k) de chaque organisation ; l'organisation 3 n'a aucune option.
const PROFILS = { administrateur: 0, "tous droits": 1, employé: 2, "ses dossiers": 3, "sans permission": 4, fiduciaire: 5, "sans entreprise": 6, partenaire: 7, désactivé: 8, "sans organisation": 9, éditeur: 10, "membre ailleurs": 11 };
const NP = Object.keys(PROFILS).length;
const PERMISSIONS = [null, [], ["clients.lire", "clients.ecrire", "dossiers.lire", "dossiers.ecrire", "finances.voir", "partenaires.lire", "partenaires.nets", "taches.ecrire", "documents.ecrire", "paiements.ecrire", "journal.voir", "whatsapp.lire", "whatsapp.repondre", "catalogue.ecrire"],
  ["clients.lire", "dossiers.lire", "dossiers.ecrire", "partenaires.lire", "finances.voir", "vouchers.seul", "whatsapp.lire"], [], ["dossiers.lire", "fiduciaire.preparer", "fiduciaire.gerer", "partenaires.nets", "banque.voir", "salaires.voir", "reglages.ecrire"],
  null, null, ["dossiers.lire", "partenaires.lire", "clients.lire"], ["dossiers.lire", "partenaires.lire", "clients.lire"], null, ["dossiers.lire", "clients.lire", "partenaires.lire", "finances.voir", "whatsapp.lire", "banque.voir"]];
const tab = (a) => `'{${a.join(",")}}'::text[]`;
await db.exec(`
truncate membres, roles, reglages, profils, entites, organisations, partages_clients, partenaires_acces, whatsapp_comptes, whatsapp_compte_entites, whatsapp_reglages, quotas_organisation, catalogue, partenaires, sites cascade;
insert into organisations (id, nom, options) select zz('org', o, 0), 'O' || o, case when o < 3 then '{whatsapp,assistant,ameliorations,banque}'::text[] else '{}' end from generate_series(1, 3) o;
insert into entites (id, slug, nom, organisation_id, actif, publie_site) select zz('ent', o, e), (array['secret', 'taxi', 'conseil'])[e], 'E' || o || e, zz('org', o, 0), true, e = 1 from generate_series(1, 3) o, generate_series(1, 3) e;
insert into auth.users (id, email) select zz('user', o, k), 'u' || k || '@o' || o || '.test' from generate_series(1, 3) o, generate_series(0, ${NP - 1}) k;
insert into profils (user_id, email, nom, actif, super_admin, plateforme, organisation_id) select zz('user', o, k), 'u' || k || '@o' || o || '.test', 'P' || k, k <> 8, k in (0, 10), k = 10 and o = 1, case when k <> 9 then zz('org', o, 0) end from generate_series(1, 3) o, generate_series(0, ${NP - 1}) k;
insert into whatsapp_comptes (id, organisation_id, numero_e164, statut) select zz('wac', o, 1), zz('org', o, 0), '+6680000000' || o, 'actif' from generate_series(1, 3) o;
insert into whatsapp_compte_entites (compte_id, entite_id, libelle) select zz('wac', o, 1), zz('ent', o, e), 'E' || e from generate_series(1, 3) o, generate_series(1, 2) e;
insert into whatsapp_reglages (organisation_id, reception_active) select zz('org', o, 0), true from generate_series(1, 3) o;
insert into reglages (entite_id, valeur) select id, '{"devise": "EUR", "fonctionnement": "excursions", "fiduciaire": {"actif": true, "disponible": true, "depuis": "2020-01-01"}}' from entites;
insert into partages_clients (source_id, cible_id, organisation_id) select zz('ent', o, 1), zz('ent', o, 2), zz('org', o, 0) from generate_series(1, 3) o;
insert into partenaires_acces (user_id, partenaire_id) select zz('user', o, 7), zz('partenaires', o, 1) from generate_series(1, 3) o;`);
for (let k = 0; k < NP; k++) {
  if (PERMISSIONS[k] === null) continue;
  // « membre ailleurs » : sa place est dans l'organisation suivante, elle ne doit rien lui ouvrir. Les autres : entreprises 1 et 2 (employé : 1).
  const ou = k === 11 ? "case when o = 3 then 1 else o + 1 end" : "o";
  await db.exec(`insert into roles (id, entite_id, nom, tous_droits, portee, permissions) select zz('role', o, e * 100 + ${k}), zz('ent', ${ou}, e), 'R${k}', ${k === 1}, '${k === 3 ? "mes_dossiers" : "toute"}', ${tab(PERMISSIONS[k])} from generate_series(1, 3) o, generate_series(1, ${k === 2 ? 1 : 2}) e;
    insert into membres (user_id, entite_id, role_id) select zz('user', o, ${k}), zz('ent', ${ou}, e), zz('role', o, e * 100 + ${k}) from generate_series(1, 3) o, generate_series(1, ${k === 2 ? 1 : 2}) e;`);
}

const colonnes = await q(`select c.relname t, a.attname c, format_type(a.atttypid, -1) ty, a.attnotnull nn, d.oid is not null def, a.attidentity::text idt, a.attgenerated::text gen
  from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped left join pg_attrdef d on d.adrelid = c.oid and d.adnum = a.attnum
  where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' order by c.relname, a.attnum`);
const cibles = new Map((await q(`select c.conrelid::regclass::text || '.' || a.attname k, f.relname cible, g.attname champ from pg_constraint c join lateral unnest(c.conkey, c.confkey) k(n, m) on true
  join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.n join pg_class f on f.oid = c.confrelid join pg_attribute g on g.attrelid = f.oid and g.attnum = k.m
  where c.contype = 'f' and g.attname = 'id'`)).map((x) => [x.k, x.cible]));
const typeDe = new Map(colonnes.map((c) => [`${c.t}.${c.c}`, c.ty]));
const nulle = new Map(colonnes.map((c) => [`${c.t}.${c.c}`, !c.nn]));
const DEJA = new Set(["organisations", "entites", "profils", "roles", "membres", "reglages", "partages_clients", "partenaires_acces", "whatsapp_comptes", "whatsapp_compte_entites", "whatsapp_reglages"]);
const LIGNES = 24;
// Valeurs que les politiques regardent.
const VALEURS = {
  "banque_rapprochements.cible": "(array['paiement', 'salaire', 'depense', 'net'])[1 + k % 4]", "banque_rapprochements.categorie": "(array['autre', 'salaires', 'autre'])[1 + k % 3]",
  "imports.objet": "(array['clients', 'partenaires', 'tarifs'])[1 + k % 3]", "imports_lignes.objet": "(array['clients', 'partenaires', 'tarifs'])[1 + k % 3]",
  "journal.table_name": "(array['clients', 'reservations_nets'])[1 + k % 2]", "preferences_notifications.portee": "(array['personne', 'organisation'])[1 + k % 2]",
  "whatsapp_conversations.telephone": "'+6681' || lpad((o * 1000 + k)::text, 7, '0')", "whatsapp_conversations.nom": "'Contact ' || k", "whatsapp_conversations.reponses": "case when k % 9 = 0 then 'jamais' else 'auto' end",
  "whatsapp_messages.texte": "(array['bonjour madame', 'transfert 0812345678', 'merci'])[1 + k % 3]", "whatsapp_messages.medias": "'[]'", "whatsapp_messages.type": "'text'", "whatsapp_messages.envoye_le": "now() - make_interval(hours => k)",
  "notifications.raison": "(array['administrateur', 'permission', 'attribution'])[1 + k % 3]", "notifications.archive_le": "null", "notifications.lu_le": "null",
  "reservations_nets.net_paye": "10 + k", "reservations_nets.commission_recue": "case when k % 2 = 0 then 5 end", "paie_fiches.statut": "'emise'",
  "reservations_nets.net_paye_le": "current_date - 3", "reservations_nets.commission_recue_le": "current_date - 3", "reservations.statut": "'confirme'", "dossiers.annule": "false",
  // Des factures dont le service n'existe plus : fiduciaire_a_preparer les rend toutes, à qui gère la fiduciaire.
  "fiduciaire_factures.reservation_id": "case when k % 2 = 0 then zz('fantome', o, k) else zz('reservations', o, k) end", "fiduciaire_factures.montant": "1 + k",
  // Discussions réservées (migration 262) : libres, ou demandant un droit, la portée ou « voit tout » d'une entreprise.
  "agent_conversations.droits_requis": "case k % 4 when 2 then array[zz('ent', o, 1 + k % 3) || ':finances.voir'] when 3 then array[zz('ent', o, 1 + k % 3) || ':portee', zz('ent', o, 1 + k % 3) || ':partenaires.nets'] else '{}'::text[] end",
  // Une réponse par sorte de fiche (migration 261). Les parts de la Banque (k % 4 = 2) visent l'entreprise 3, dont seul l'administrateur est
  // membre : la réponse se lit par qui lit le rapprochement, sans être membre de l'entreprise visée.
  "comptabilite_reponses.cle": "case k % 4 when 0 then 'paiement:' || zz('paiements', o, k) when 1 then 'facture:' || zz('reservations', o, k) when 2 then 'part:' || zz('banque_rapprochements', o, k) else 'net:' || zz('reservations_nets', o, k) end",
  "comptabilite_reponses.entite_id": "case when k % 4 = 2 then zz('ent', o, 3) else zz('ent', o, 1 + k % 3) end",
  "banque_rapprochements.cible_entite_id": "case when k % 4 = 2 then zz('ent', o, 3) end",
  // Le même nom dans deux entreprises : des doublons entre fiches partagées.
  "clients.nom": "'Martin' || chr(97 + k / 3)", "clients.prenom": "'Anna'",
};
const PERSONNE = /^(cree_par|responsable_id|user_id|auteur|assignee_id|assigne_a|demande_par|portee_id|par|garde_par)$/;
async function semer() {
  const parTable = Map.groupBy ? Map.groupBy(colonnes, (c) => c.t) : colonnes.reduce((m, c) => m.set(c.t, [...(m.get(c.t) || []), c]), new Map());
  const rates = [];
  for (const [t, cs] of parTable) {
    if (DEJA.has(t) || ["notifications_types", "plateforme_reglages", "essai_reglages", "assistant_budget", "sauvegarde_suivi"].includes(t)) continue;
    const cols = [], vals = [];
    for (const c of cs) {
      if (c.gen) continue;
      const cle = `${t}.${c.c}`;
      const cible = cibles.get(cle);
      let v = VALEURS[cle];
      // Entreprise : 1 à 3 de l'organisation ; aucune, ou celle d'une autre organisation, une fois sur dix chacune.
      if (v === undefined && c.c === "entite_id") v = `case when k % 10 = 9 and ${nulle.get(cle)} then null when k % 10 = 8 then zz('ent', 1 + o % 3, 1) else zz('ent', o, 1 + k % 3) end`;
      else if (v === undefined && /^organisation_id$|^org_id$/.test(c.c)) v = "zz('org', o, 0)";
      else if (v === undefined && c.ty === "uuid" && (PERSONNE.test(c.c) || cible === "users" || cible === "profils")) v = `zz('user', o, (k * 5) % ${NP})`;
      else if (v === undefined && cible) {
        if (cible === t) v = "null";
        else if (cible === "entites") v = "zz('ent', o, 1 + k % 3)";
        else if (cible === "organisations") v = "zz('org', o, 0)";
        else if (cible === "roles") v = "zz('role', o, 102)";
        else if (cible === "whatsapp_comptes") v = "zz('wac', o, 1)";
        else if (c.ty === "bigint" || c.ty === "integer") v = `((o - 1) * ${LIGNES} + k)`;
        // La même ligne k de la table visée : même entreprise, sauf une fois sur sept (ligne orpheline ou d'une autre entreprise).
        else v = c.nn || k7(cle) ? `zz('${cible}', o, case when k % 7 = 6 then (k + 1) % ${LIGNES} else k end)` : `case when k % 4 <> 3 then zz('${cible}', o, k) end`;
      } else if (v === undefined && c.c === "id" && c.ty === "uuid") v = `zz('${t}', o, k)`;
      else if (v === undefined && c.c === "id" && /int/.test(c.ty)) v = `((o - 1) * ${LIGNES} + k)`;
      else if (v === undefined && c.nn && !c.def) {
        v = c.ty.endsWith("[]") ? "'{}'" : c.ty === "uuid" ? `zz('${cle}', o, k)` : /json/.test(c.ty) ? "'{}'" : c.ty === "boolean" ? "k % 2 = 0" : c.ty === "date" ? "current_date - k" : /^timestamp/.test(c.ty) ? "now() - make_interval(hours => k)" : /^time/.test(c.ty) ? "'10:00'" : /int|numeric|double|real/.test(c.ty) ? "k" : c.c === "type" && t === "notifications" ? "(select min(type) from notifications_types)" : `'${c.c}-' || o || '-' || k`;
      }
      if (v === undefined) continue;
      cols.push(`"${c.c}"`); vals.push(`(${v})::${c.ty}`);
    }
    try { await db.exec(`insert into "${t}" (${cols.join(",")}) overriding system value select ${vals.join(",")} from generate_series(1, 3) o, generate_series(0, ${LIGNES - 1}) k on conflict do nothing`); } catch (e) { rates.push(`${t} : ${e.message}`); }
  }
  return rates;
}
function k7(cle) { return /^(reservations|documents|paiements|taches|pieces_jointes)\.dossier_id$/.test(cle); }
const rates = await semer();
ok(rates.length === 0, `toutes les tables remplies${rates.length ? " : " + rates.join(" | ") : ""}`);

const tables = [...new Set(colonnes.map((c) => c.t))];
// Les tables dont la 320 change la lecture doivent toutes porter des lignes, sinon la comparaison ne dirait rien d'elles.
const CONVERTIES = [...lire(M320).matchAll(/^alter policy (?:"(?:[^"]|"")*") on ([a-z_]+) /gm)].map((m) => m[1]);
const COMPTES = [];
for (const o of [1, 2, 3]) for (const [nom, k] of Object.entries(PROFILS)) if (o === 1 || [0, 1, 11].includes(k)) COMPTES.push([`${nom} ${o}`, `zz('user', ${o}, ${k})`]);
COMPTES.push(["visiteur", null]);

async function sous(compte, faire) {
  const id = compte ? (await q(`select ${compte} id`))[0].id : "";
  await db.exec(`begin; set local session_replication_role = replica; set local role ${compte ? "authenticated" : "anon"}; select set_config('request.jwt.claim.sub', '${id}', true), set_config('request.jwt.claims', '${JSON.stringify({ sub: id, role: compte ? "authenticated" : "anon" })}', true);`);
  try { return await faire(); } finally { await db.exec("rollback"); }
}
const essai = async (sql, champ) => {
  await db.exec("savepoint e");
  try { const r = await db.query(sql); return champ ? r.rows[0][champ] : `n=${r.affectedRows}`; } catch (e) { return `refus ${e.code}`; } finally { await db.exec("rollback to savepoint e"); }
};
const premiere = new Map(tables.map((t) => [t, colonnes.find((c) => c.t === t && !c.gen && !c.idt).c]));
const ecrivables = new Map(tables.map((t) => [t, colonnes.filter((c) => c.t === t && !c.gen).map((c) => `"${c.c}"`).join(",")]));
const cleId = new Map(tables.map((t) => [t, colonnes.find((c) => c.t === t && c.c === "id")?.ty]));

// Sans politique d'écriture, une table refuse tout : rien à comparer.
const ECRITES = new Set((await q("select distinct tablename t from pg_policies where schemaname = 'public' and cmd <> 'SELECT' and permissive = 'PERMISSIVE'")).map((x) => x.t));
// Les colonnes que le rôle peut lire (certaines sont retirées, comme le profil de messagerie d'un compte WhatsApp). Aucune : table fermée.
const LISIBLES = new Map((await q("select c.relname t, string_agg(quote_ident(a.attname), ', ' order by a.attnum) l from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and has_column_privilege('authenticated', c.oid, a.attnum, 'select') group by 1")).map((x) => [x.t, x.l]));
// Ce que chaque compte lit (empreinte des lignes entières), touche et peut écrire.
async function releve() {
  const o = new Map();
  for (const [nom, compte] of COMPTES) {
    await sous(compte, async () => {
      for (const t of tables) {
        if (LISIBLES.has(t)) o.set(`${nom} lit ${t}`, await essai(`select count(*) || ' ' || coalesce(md5(string_agg(x, E'\\n' order by x collate "C")), '') v from (select to_jsonb(t)::text x from (select ${LISIBLES.get(t)} from "${t}") t) s`, "v"));
        if (!compte || !ECRITES.has(t)) continue;
        o.set(`${nom} modifie ${t}`, await essai(`update "${t}" set "${premiere.get(t)}" = "${premiere.get(t)}"`));
        o.set(`${nom} supprime ${t}`, await essai(`delete from "${t}"`));
      }
    });
  }
  return o;
}
// Les écritures jugées par une politique ALL sans WITH CHECK à elle (elle reprend la condition de lecture) : une ligne par entreprise.
const politiquesAll = (await q("select distinct tablename t from pg_policies where schemaname = 'public' and cmd = 'ALL' and permissive = 'PERMISSIVE'")).map((x) => x.t);
async function releveInsertions() {
  const o = new Map();
  for (const t of politiquesAll) {
    const modeles = await q(`select distinct on (c) to_json(t)::text j, c from (select *, ${colonnes.some((x) => x.t === t && x.c === "entite_id") ? "entite_id::text" : colonnes.some((x) => x.t === t && x.c === "organisation_id") ? "organisation_id::text" : "''"} c from "${t}") t order by c`);
    for (const [i, { j }] of modeles.entries()) {
      const ligne = JSON.parse(j); delete ligne.c;
      if (cleId.get(t) === "uuid") ligne.id = `cccccccc-0000-4000-8000-${String(i).padStart(12, "0")}`;
      const sql = `insert into "${t}" (${ecrivables.get(t)}) overriding system value select ${ecrivables.get(t)} from json_populate_record(null::"${t}", $j$${JSON.stringify(ligne)}$j$::json)`;
      for (const [nom, compte] of COMPTES) if (compte) await sous(compte, async () => { o.set(`${nom} ajoute ${t} ${i}`, await essai(sql)); });
    }
  }
  return o;
}
const FONCTIONS = ["select * from clients_lies()", "select * from whatsapp_rechercher('bonjour', 50)", "select * from whatsapp_rechercher('0812345678', 50)", "select * from whatsapp_rechercher('contact', 50)", "select * from fiduciaire_a_preparer()", "select * from assistant_journal_lignes((select array_agg(zz('ent', o, e)) from generate_series(1, 3) o, generate_series(1, 3) e), now() - interval '90 days')", "select whatsapp_lit_chemin(c.organisation_id || '/' || c.id || '/x.jpg') v, c.id from c",
  "select whatsapp_lit_chemin(upper(c.organisation_id || '/' || c.id) || '/x.jpg') v, c.id from c", "select whatsapp_lit_chemin(x) v, x from unnest(array['', 'a/b', 'a', '/', 'zz/' || repeat('0', 36)]) x", "select * from doublons_clients_partages()"];
async function releveFonctions() {
  const o = new Map();
  for (const [nom, compte] of COMPTES) await sous(compte, async () => {
    for (const f of FONCTIONS) o.set(`${nom} appelle ${f}`, await essai(`with c as (select zz('org', o, 0) organisation_id, zz('whatsapp_conversations', o, k) id from generate_series(1, 3) o, generate_series(0, 12) k) select count(*) || ' ' || coalesce(md5(string_agg(to_jsonb(r)::text, E'\\n' order by to_jsonb(r)::text collate "C")), '') v from (${f}) r`, "v"));
  });
  return o;
}
const comparer = (a, b, quoi) => {
  const diff = [...a].filter(([k, v]) => b.get(k) !== v).map(([k, v]) => `${k} (${v} puis ${b.get(k)})`);
  ok(a.size === b.size && diff.length === 0, `${quoi} : ${a.size} relevés identiques avant et après${diff.length ? ` ; ${diff.length} écart(s) : ${diff.slice(0, 5).join(" | ")}` : ""}`);
};

const politiques = async () => (await q("select md5(string_agg(tablename || policyname || coalesce(qual, '') || coalesce(with_check, ''), '' order by tablename, policyname)) v from pg_policies"))[0].v;
const origine = await politiques();
console.log("== Migration 320 : chaque table, chaque profil ==");
const l1 = await releve(), i1 = await releveInsertions();
await db.exec("reset session_replication_role");
await db.exec(lire(M320));
const l2 = await releve(), i2 = await releveInsertions();
comparer(new Map([...l1].filter(([k]) => / lit /.test(k))), new Map([...l2].filter(([k]) => / lit /.test(k))), "lectures (lignes entières)");
comparer(new Map([...l1].filter(([k]) => !/ lit /.test(k))), new Map([...l2].filter(([k]) => !/ lit /.test(k))), "modifications et suppressions (lignes touchées)");
comparer(i1, i2, "insertions sous une politique ALL");

// Le relevé discrimine : une politique ouverte à tous ou fermée à tous ferait passer la comparaison sans rien prouver.
const vides = [];
for (const t of new Set(CONVERTIES)) if ((await q(`select count(*)::int n from "${t}"`))[0].n === 0) vides.push(t);
ok(CONVERTIES.length > 100 && vides.length === 0, `les ${new Set(CONVERTIES).size} tables converties portent des lignes${vides.length ? " ; vides : " + vides.join(", ") : ""}`);
const muettes = [], ouvertes = [];
const SANS_LECTURE = new Set((await q("select c.relname t from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and not exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname and p.permissive = 'PERMISSIVE' and p.cmd in ('SELECT', 'ALL') and p.qual <> 'true')")).map((x) => x.t));
for (const t of tables) {
  if (SANS_LECTURE.has(t) || !LISIBLES.has(t)) continue;
  const vus = COMPTES.map(([n]) => l1.get(`${n} lit ${t}`)).map((v) => (/^refus/.test(v) ? 0 : parseInt(v, 10)));
  if (Math.max(...vus) === 0) muettes.push(t);
  if (Math.min(...vus) > 0) ouvertes.push(t);
}
ok(muettes.length === 0, `chaque table à politique de lecture est lue par au moins un profil${muettes.length ? " ; jamais lue : " + muettes.join(", ") : ""}`);
ok(ouvertes.length === 0, `et refusée à au moins un autre${ouvertes.length ? " ; toujours lue : " + ouvertes.join(", ") : ""}`);

// La réponse sur une part de la Banque vise une entreprise dont le lecteur n'est pas membre : sans une ligne de ce genre lue, la comparaison
// ci-dessus ne dirait rien de cette branche de la politique.
const hors = await sous(`zz('user', 1, ${PROFILS.fiduciaire})`, async () => (await q("select count(*)::int n from comptabilite_reponses where cle like 'part:%' and not (entite_id = any (entites_membre()))"))[0].n);
ok(hors > 0, `témoin : une réponse sur une part de la Banque se lit sans être membre de l'entreprise visée (${hors})`);

console.log("== Rejeu et retour de la 320 ==");
const pose = await politiques();
await db.exec(lire(M320));
ok((await politiques()) === pose, "rejouée, la 320 ne change rien");
horsEtatFinal("retours de la 320 et de la 321, leurs gardes : ordre, politiques et fonctions changées exprès", 6);
await db.exec(lire("retour-320-droits-une-fois.sql"));
ok((await politiques()) === origine, "le retour remet chaque politique dans son écriture d'avant, au caractère près");
ok((await q("select count(*)::int n from pg_proc where pronamespace = 'public'::regnamespace and proname in ('entites_avec', 'entites_voit_tout', 'entites_membre', 'entites_administrees', 'entites_banque', 'entites_organisation', 'whatsapp_organisation_lue')"))[0].n === 0, "le retour retire les sept fonctions");
// R440-04 : avec la 321 en place, le retour de la 320 refuse au lieu de casser l'ouverture de l'écran.
await db.exec(lire(M320) + lire(M321));
let refus = null;
try { await db.exec(lire("retour-320-droits-une-fois.sql")); } catch (e) { refus = e.message; await db.exec("rollback"); }
ok(/jouer d'abord retour-321/.test(refus || "") && (await politiques()) === pose, "R440-04 : retour-320 avant retour-321 refusé, rien ne change");
await db.exec(lire("retour-321-chemins-chauds.sql") + lire("retour-320-droits-une-fois.sql"));
ok((await politiques()) === origine, "dans l'ordre, les deux retours passent");
await db.exec(`create policy zz_temoin on trajets_ors for select to authenticated using (true)`);
await db.exec("drop policy zz_temoin on trajets_ors; alter policy \"lire les trajets ORS\" on trajets_ors using (false)");
let garde = null;
try { await db.exec(lire(M320)); } catch (e) { garde = e.message; await db.exec("rollback"); }
ok(/ont changé depuis son écriture/.test(garde || ""), "une politique de lecture changée entre-temps arrête la migration au lieu d'être défaite");
await db.exec(`alter policy "lire les trajets ORS" on trajets_ors using (a_permission(entite_id, 'partenaires.lire'))`);
await db.exec(lire(M320));
ok((await politiques()) === pose, "remise en place après le retour : mêmes politiques");

// Une migration ou un retour qui refuse : le message, ou "" s'il passe. La transaction refusée est refermée.
async function refusDe(f) {
  try { await db.exec(lire(f)); return ""; } catch (e) { await db.exec("rollback"); return e.message; }
}
const qualDe = async (t, n) => (await db.query("select qual from pg_policies where schemaname = 'public' and tablename = $1 and policyname = $2", [t, n])).rows[0].qual;
const definition = async (f) => (await db.query("select pg_get_functiondef($1::regprocedure) d", [f])).rows[0].d;
// L440-04 : une fonction posée depuis appelle une liste, le retour la casserait.
await db.exec(`create function zz_suivante() returns bigint language plpgsql security definer set search_path = public as $$ begin return cardinality(entites_avec('dossiers.lire')); end $$`);
let message = await refusDe("retour-320-droits-une-fois.sql");
ok(/zz_suivante/.test(message) && (await politiques()) === pose, "L440-04 : retour-320 refusé tant qu'une fonction posée depuis appelle une liste, rien ne change");
await db.exec("drop function if exists zz_suivante()");
// D440-04 : une politique durcie depuis, le retour la remettrait large.
const joints = await qualDe("pieces_jointes", "lire les pièces jointes");
await db.exec(`alter policy "lire les pièces jointes" on pieces_jointes using (false)`);
message = await refusDe("retour-320-droits-une-fois.sql");
ok(/changé depuis/.test(message) && (await qualDe("pieces_jointes", "lire les pièces jointes")) === "false", "D440-04 : retour-320 refusé si une politique qu'il réécrit a changé depuis");
await db.exec(`alter policy "lire les pièces jointes" on pieces_jointes using (${joints})`);
// D440-03 : une fonction de droit durcie avant la 320, les listes ne le sauraient pas.
if ((await politiques()) !== origine) await db.exec(lire("retour-320-droits-une-fois.sql"));
const avantDurcie = await definition("permissions_dans(uuid)");
await db.exec(avantDurcie.replace("admin_de(e) then", "admin_de(e) and exists (select 1 from entites z where z.id = e and z.actif) then"));
message = await refusDe(M320);
ok(/fonction de droit/.test(message) && (await politiques()) === origine, "D440-03 : la 320 refusée si une fonction qu'elle recopie a changé depuis, rien ne change");
await db.exec(avantDurcie);
if ((await politiques()) !== origine) await db.exec(lire("retour-320-droits-une-fois.sql"));
await db.exec(lire(M320));
ok((await politiques()) === pose, "la fonction remise, la 320 repasse");
// D440-02 : un NULL dans les permissions d'un rôle ouvrirait les demandes du site ; même écrit déclencheurs coupés, il est refusé.
await db.exec("begin; set local session_replication_role = replica");
let code = "";
try { await db.exec("update roles set permissions = permissions || array[null]::text[]"); } catch (e) { code = e.code; }
await db.exec("rollback");
ok(code === "23514", `D440-02 : un NULL dans les permissions d'un rôle est refusé par la base (${code || "accepté"})`);
// L440-01 : chaque fichier abandonne après une seconde d'attente sur une table occupée.
const sansDelai = [M320, M321, "retour-320-droits-une-fois.sql", "retour-321-chemins-chauds.sql"].filter((f) => !/^begin;\n(?:--.*\n)*set local lock_timeout = '1s';/m.test(lire(f)));
ok(sansDelai.length === 0, `L440-01 : les deux migrations et leurs retours posent un délai de verrou d'une seconde${sansDelai.length ? " ; sans : " + sansDelai.join(", ") : ""}`);

console.log("== Les suivantes, 321 comprise ==");
const f1 = await releveFonctions();
for (const f of apres) {
  await db.exec(lire(f));
  if (f === M321) comparer(f1, await releveFonctions(), "fonctions réécrites par la 321");
}
const nonVides = FONCTIONS.filter((f) => !COMPTES.some(([n]) => !/^(0 |refus)/.test(f1.get(`${n} appelle ${f}`))));
ok(nonVides.length === 0, `chaque fonction comparée rend des lignes à quelqu'un${nonVides.length ? " ; vide pour tous : " + nonVides.join(" | ") : ""}`);

console.log("== Les listes disent la même chose que les fonctions de droit, sur la base finale ==");
// La règle est écrite deux fois (migration 320) : changer permissions_dans, voit_tout, est_membre, admin_de ou banque_peut sans la liste échoue ici.
const ENTREPRISES = "(select zz('ent', o, e) id from generate_series(1, 3) o, generate_series(1, 3) e) x";
const PERMISES = [...(await q("select unnest(toutes_permissions()) p")).map((x) => x.p), "vouchers.seul", "inconnue"];
const LISTES = [["entites_voit_tout()", "voit_tout(x.id)"], ["entites_membre()", "est_membre(x.id)"], ["entites_administrees()", "admin_de(x.id)"],
  ...PERMISES.map((p) => [`entites_avec('${p}')`, `a_permission(x.id, '${p}')`]),
  ...["banque.voir", "banque.rapprocher", "banque.regler", "dossiers.lire"].map((p) => [`entites_banque('${p}')`, `banque_peut(x.id, '${p}')`]),
  // Toutes celles de l'organisation, pour qui lit sa boîte WhatsApp seulement : un chauffeur n'en reçoit aucune (relecture R440-01), personne
  // quand l'option est coupée (D440-01).
  ["entites_organisation()", "(select bool_or(a_permission(y.id, 'whatsapp.lire')) from (select zz('ent', o, e) id from generate_series(1, 3) o, generate_series(1, 3) e) y) and organisation_de(x.id) = mon_organisation() and exists (select 1 from organisations w where w.id = mon_organisation() and whatsapp_lit(null, w.id))"],
  // Une organisation, pas des entreprises : la même comparaison, sur les trois organisations.
  ["array_remove(array[whatsapp_organisation_lue()], null)", null, "select o.id from (select zz('org', n, 0) id from generate_series(1, 3) n) o where whatsapp_lit(null, o.id)"]];
const ecarts = [], rendues = new Set();
for (const [nom, compte] of COMPTES) if (compte) await sous(compte, async () => {
  for (const [liste, droit, requete] of LISTES) {
    const r = (await q(`select array(select unnest(${liste}) order by 1)::text a, array(${requete || `select x.id from ${ENTREPRISES} where ${droit}`} order by 1)::text b`))[0];
    if (r.a !== r.b) ecarts.push(`${nom} : ${liste} ${r.a}, ${droit || "whatsapp_lit"} ${r.b}`);
    if (r.a !== "{}") rendues.add(liste);
  }
});
ok(ecarts.length === 0, `${LISTES.length} listes identiques à leur droit pour ${COMPTES.length - 1} comptes et 9 entreprises${ecarts.length ? ` ; ${ecarts.length} écart(s) : ${ecarts.slice(0, 4).join(" | ")}` : ""}`);
ok(rendues.size === LISTES.length - 2, `chaque liste est remplie pour quelqu'un, sauf la permission inconnue et un droit qui n'est pas de la Banque (${rendues.size} sur ${LISTES.length})`);
ok(!rendues.has("entites_avec('inconnue')") && !rendues.has("entites_banque('dossiers.lire')"), "ces deux-là sont vides pour tous");
// La politique des réponses de la comptabilité recopie comptabilite_fiche_visible : mêmes lignes, compte par compte, sur la base finale.
const REPONSES = (await q("select id, entite_id, cle from comptabilite_reponses")).map((r) => `('${r.id}'::uuid, '${r.entite_id}'::uuid, '${r.cle}')`);
const differe = [];
let lues = 0;
for (const [nom, compte] of COMPTES) if (compte) await sous(compte, async () => {
  const r = (await q(`select array(select id from comptabilite_reponses order by 1)::text a, array(select id from (values ${REPONSES.join(",")}) v(id, entite_id, cle) where comptabilite_fiche_visible(v.entite_id, v.cle) order by 1)::text b`))[0];
  if (r.a !== r.b) differe.push(nom);
  if (r.a !== "{}") lues++;
});
ok(REPONSES.length > 0 && lues > 1 && differe.length === 0, `réponses de la comptabilité : la politique lit les mêmes lignes que comptabilite_fiche_visible, pour ${COMPTES.length - 1} comptes (${lues} en lisent)${differe.length ? " ; écart : " + differe.join(", ") : ""}`);
// R440-01 : aucune liste n'ouvre à un compte sans droit ce que les tables lui cachent. Chaque type de compte, chaque fonction de liste ; le témoin
// (administrateur et employé) montre qu'elles se remplissent.
const ENTIERES = { "entites_avec": PERMISES.map((p) => `entites_avec('${p}')`), entites_voit_tout: ["entites_voit_tout()"], entites_membre: ["entites_membre()"], entites_administrees: ["entites_administrees()"],
  entites_banque: ["banque.voir", "banque.rapprocher", "banque.regler"].map((p) => `entites_banque('${p}')`), entites_organisation: ["entites_organisation()"], whatsapp_organisation_lue: ["array_remove(array[whatsapp_organisation_lue()], null)"] };
const rempli = async (k, o = 1) => sous(`zz('user', ${o}, ${k})`, async () => { const r = []; for (const [nom, appels] of Object.entries(ENTIERES)) for (const a of appels) if (!r.includes(nom) && (await q(`select cardinality(${a}) n`))[0].n > 0) r.push(nom); return r; });
for (const nom of ["sans entreprise", "partenaire", "désactivé", "sans organisation", "membre ailleurs"]) { const r = await rempli(PROFILS[nom]); ok(r.length === 0, `R440-01 : ${nom}, les ${Object.keys(ENTIERES).length} fonctions de liste sont vides${r.length ? " ; remplies : " + r.join(", ") : ""}`); }
const sansPerm = await rempli(PROFILS["sans permission"]);
ok(!["entites_avec", "entites_banque", "entites_organisation", "whatsapp_organisation_lue", "entites_administrees"].some((x) => sansPerm.includes(x)), `R440-01 : sans permission, seules ses entreprises et sa portée (${sansPerm.join(", ")})`);
ok(!(await rempli(PROFILS.fiduciaire)).some((x) => /organisation/.test(x)), "R440-01 : fiduciaire sans « whatsapp.lire », rien des autres entreprises de l'agence");
ok((await rempli(PROFILS.administrateur)).length === Object.keys(ENTIERES).length && (await rempli(PROFILS.employé)).includes("entites_organisation"), "témoin : l'administrateur remplit les sept, l'employé qui lit WhatsApp obtient les entreprises de la boîte");

// En dernier : le corps corrigé est regardé sur une base qui n'est plus celle du dépôt.
horsEtatFinal("correctifs et politique posés exprès : la 321 et les retours, face à ce qui a changé depuis", 1);
console.log("== La 321 et son retour ne passent pas par-dessus un correctif ==");
for (const f of ["clients_lies()", "assistant_journal_lignes(uuid[],timestamptz)", "whatsapp_lit_chemin(text)", "whatsapp_fuseau(uuid)"]) {
  const corps = await definition(f);
  const corrige = corps.replace("AS $function$", "AS $function$\n  -- correctif posé depuis\n");
  await db.exec(corrige);
  const pose321 = await refusDe(M321), retour321 = await refusDe("retour-321-chemins-chauds.sql");
  ok(/a changé depuis/.test(pose321) && /a changé depuis/.test(retour321) && (await definition(f)) === corrige, `L440-03 : ${f} corrigée depuis, la 321 et son retour refusent, le correctif reste`);
  await db.exec(corps);
}

// Une politique ajoutée par une migration suivante ne bloque pas le retour : il n'écrase que les siennes.
await db.exec(`create policy zz_ajoutee on trajets_ors as restrictive for all to authenticated using (true)`);
await db.exec(lire("retour-321-chemins-chauds.sql"));
const ajoutee = await refusDe("retour-320-droits-une-fois.sql");
ok(ajoutee === "", `une politique ajoutée depuis ne bloque pas retour-320${ajoutee ? " ; " + ajoutee : ""}`);
console.log(echecs ? `\n${echecs} échec(s)` : "\nTout est bon.");
process.exit(echecs ? 1 : 0);
