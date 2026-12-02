// Garde-fous du 02.12.2026 : les contrôles SQL (docs/gestion/verif-*.mjs) jouent toutes les migrations du dépôt, jusqu'à la dernière.
// Défaut corrigé : des contrôles choisissaient leurs migrations par un filtre de nom figé (« 18 à 99 », « 18 à 199 ») ou par une liste
// écrite à la main ; ils restaient verts sans jamais voir les migrations récentes. Un seul chargeur : docs/gestion/verif-migrations.mjs.
//   1. Aucun contrôle ne choisit ses migrations autrement : il importe le chargeur, ne lit pas le dossier lui-même, n'a ni motif de nom
//      « /^migration-… », ni comparaison d'un numéro de migration à un nombre écrit, ni liste de trois migrations ou plus écrites à la main.
//   2. Le chargeur rend la dernière migration du dépôt et toutes celles depuis la 17, sauf les exclusions nommées et justifiées.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const DOSSIER = path.join(__dirname, "..", "docs", "gestion");
const CHARGEUR = "verif-migrations.mjs";

// Contrôles WhatsApp (et verif-assistant-whatsapp, verif-espace-unifie) laissés à la PR 400 (branche claude/gestion-l10-whatsapp-comptes-1049ae), qui les réécrit : ils adoptent le chargeur
// après sa fusion. La liste ne fait que diminuer : un fichier qui suit déjà la règle doit en sortir (le test échoue sinon).
const EN_ATTENTE_PR_400 = new Set([
  "verif-whatsapp.mjs", "verif-whatsapp-attribution.mjs", "verif-whatsapp-brouillons.mjs", "verif-whatsapp-droits.mjs",
  "verif-whatsapp-envoi-id.mjs", "verif-whatsapp-epingler.mjs", "verif-whatsapp-etapes.mjs", "verif-whatsapp-fiabilite.mjs",
  "verif-whatsapp-manquants.mjs", "verif-whatsapp-message-nuit.mjs", "verif-whatsapp-nom.mjs", "verif-whatsapp-notes.mjs",
  "verif-whatsapp-notifications.mjs", "verif-whatsapp-pieces.mjs", "verif-whatsapp-pret.mjs", "verif-whatsapp-type-contact.mjs",
  "verif-whatsapp-voucher.mjs", "verif-assistant-whatsapp.mjs", "verif-espace-unifie.mjs",
]);
// Contrôles que la PR 400 ajoute (absents de master tant qu'elle n'est pas fusionnée) : même règle d'attente.
const AJOUTES_PAR_PR_400 = new Set(["verif-whatsapp-comptes.mjs", "verif-whatsapp-mise-en-ligne-l10.mjs"]);

// Tous les contrôles, sous-dossiers compris (la CI les lance tous, voir .github/workflows/ci.yml).
function controles(dossier = DOSSIER) {
  const out = [];
  for (const e of fs.readdirSync(dossier, { withFileTypes: true })) {
    const p = path.join(dossier, e.name);
    if (e.isDirectory()) out.push(...controles(p));
    else if (/^verif-.*\.mjs$/.test(e.name) && e.name !== CHARGEUR) out.push(p);
  }
  return out.sort();
}

// Ce qu'un contrôle fait de travers pour choisir ses migrations ; vide s'il suit la règle.
function ecarts(source) {
  const code = source.replace(/^\s*\/\/.*$/gm, "");
  const e = [];
  if (!/from "\.\/verif-migrations\.mjs"|import\([^;]*"verif-migrations\.mjs"/.test(code)) e.push("n'importe pas le chargeur ./verif-migrations.mjs");
  for (const instr of code.split(/;\s*\n/)) if (/readdirSync\(/.test(instr) && /migration/.test(instr)) e.push(`lit le dossier des migrations lui-même : ${instr.trim().slice(0, 90)}`);
  for (const m of code.matchAll(/\/\^migration-[^/]*\//g)) e.push(`motif de nom de migration : ${m[0]}`);
  for (const m of code.matchAll(/(?:\b(?:num|NUM|numero)\(\w+\)|parseInt\(\w+\.split\("-"\)\[1\](?:, 10)?\))\s*(?:<=?|>=?)\s*\d+/g)) e.push(`numéro de migration comparé à un nombre écrit : ${m[0]}`);
  // Une liste écrite à la main avant le premier appel du chargeur construit la base sans lui ; après, c'est un rejeu en fin de contrôle.
  const alias = (code.match(/import \{[^}]*?\bmigrations(?: as (\w+))?[^}]*\} from "\.\/verif-migrations\.mjs"/) || [])[1] || "migrations";
  const premierAppel = code.search(new RegExp(`\\b${alias}\\(`));
  for (const m of code.matchAll(/\[\s*"migration-\d+-[^"]+\.sql"(?:\s*,\s*"migration-\d+-[^"]+\.sql"){2,}/g)) {
    if (premierAppel < 0 || m.index < premierAppel) e.push(`liste de migrations écrite à la main : ${m[0].slice(0, 90)}…`);
  }
  return e;
}

test("chaque contrôle verif-*.mjs choisit ses migrations par le chargeur partagé, sans filtre ni liste écrite", () => {
  const fautes = [];
  for (const p of controles()) {
    const nom = path.basename(p);
    const e = ecarts(fs.readFileSync(p, "utf8"));
    if (EN_ATTENTE_PR_400.has(nom) || AJOUTES_PAR_PR_400.has(nom)) {
      if (!e.length) fautes.push(`${nom} suit déjà la règle : le retirer de EN_ATTENTE_PR_400`);
      continue;
    }
    for (const x of e) fautes.push(`${nom} : ${x}`);
  }
  for (const nom of EN_ATTENTE_PR_400) if (!controles().some((p) => path.basename(p) === nom)) fautes.push(`${nom} n'existe plus : le retirer de EN_ATTENTE_PR_400`);
  assert.deepEqual(fautes, []);
});

test("la règle reconnaît les façons de choisir ses migrations qu'elle interdit", () => {
  const bon = 'import { migrations as migrationsDuDepot } from "./verif-migrations.mjs";\nfor (const f of migrationsDuDepot()) await db.exec(lire(f));\n';
  assert.deepEqual(ecarts(bon), []);
  assert.equal(ecarts('const m = fs.readdirSync(W).filter((n) => /^migration-(1[89]|[2-9]\\d)-.*\\.sql$/.test(n));').length >= 2, true, "filtre de plage figé");
  assert.equal(ecarts(bon + 'for (const f of migrations.filter((n) => num(n) < 156)) await db.exec(lire(f));').length, 1, "comparaison à un numéro écrit");
  assert.equal(ecarts(bon + 'for (const f of migs.filter((n) => parseInt(n.split("-")[1]) <= 33)) x(f);').length, 1, "comparaison par parseInt");
  const liste = 'for (const f of ["migration-18-a.sql", "migration-19-b.sql", "migration-20-c.sql"]) x(f);\n';
  assert.equal(ecarts(bon.replace("for (", liste + "for (")).length, 1, "liste écrite à la main qui construit la base");
  assert.equal(ecarts(bon + liste).length, 0, "la même liste en fin de contrôle est un rejeu");
  assert.equal(ecarts('for (const f of fichiers) x(f);').length, 1, "chargeur absent");
});

test("le chargeur rend toutes les migrations depuis la 17, triées par numéro, jusqu'à la dernière du dépôt", async () => {
  const { migrations, derniere, numero, PREMIERE, EXCLUES } = await import(path.join(DOSSIER, CHARGEUR));
  const W = DOSSIER + path.sep;
  // Lecture indépendante du dossier : le plus grand numéro de « migration-<numéro>-….sql ».
  const fichiers = fs.readdirSync(DOSSIER).filter((n) => /^migration-\d+-.*\.sql$/.test(n));
  const plusGrand = fichiers.reduce((a, b) => (parseInt(b.split("-")[1], 10) > parseInt(a.split("-")[1], 10) ? b : a));
  const liste = migrations(W);
  assert.equal(derniere(W), plusGrand);
  assert.equal(liste.at(-1), plusGrand, `la dernière migration du dépôt (${plusGrand}) est chargée`);
  assert.equal(PREMIERE, 17);
  const attendues = fichiers.filter((n) => numero(n) >= PREMIERE && !(n in EXCLUES)).sort((a, b) => numero(a) - numero(b));
  assert.deepEqual(liste, attendues, "toutes les migrations depuis la 17, sans autre exclusion que celles nommées");
  for (const [n, raison] of Object.entries(EXCLUES)) assert.ok(typeof raison === "string" && raison.length > 20, `${n} : exclusion sans raison écrite`);
});

test("le chargeur refuse un nom hors du motif et deux migrations du même numéro", async () => {
  const { migrations } = await import(path.join(DOSSIER, CHARGEUR));
  const tmp = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "verif-migrations-"));
  try {
    for (const n of ["migration-17-a.sql", "migration-18-b.sql"]) fs.writeFileSync(path.join(tmp, n), "");
    assert.deepEqual(migrations(tmp + path.sep), ["migration-17-a.sql", "migration-18-b.sql"]);
    fs.writeFileSync(path.join(tmp, "migration-219-c.sql"), "");
    assert.equal(migrations(tmp + path.sep).at(-1), "migration-219-c.sql", "une migration ajoutée demain est chargée sans rien changer");
    fs.writeFileSync(path.join(tmp, "migration-18-doublon.sql"), "");
    assert.throws(() => migrations(tmp + path.sep), /numéro 18/);
    fs.rmSync(path.join(tmp, "migration-18-doublon.sql"));
    fs.writeFileSync(path.join(tmp, "Migration_220.sql"), "");
    assert.throws(() => migrations(tmp + path.sep), /hors du motif/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
