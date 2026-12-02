// Cliquet contre la base (R379-01, R379-10) : dans une PR, aucun plafond ne monte et aucune tolérance ne s'ajoute par rapport à la
// branche visée. Sans lui, la PR qui ajoute une violation desserre le contrôle dans le même commit et reste verte.
// Une hausse légitime (fichier renommé, fonction pure nouvelle, marqueur justifié) passe avec l'étiquette « cliquet-hausse-acceptee »,
// que seul Jérémy pose sur la PR. Ce fichier n'est pas un test. La CI lance la version de la base quand elle existe.
//   node tests/aides-cliquet-base.js origin/master
"use strict";
const fs = require("node:fs");
const { execFileSync } = require("node:child_process");

const FICHIERS = {
  plafonds: "tests/code-en-dur-plafonds.json",
  etancheite: "docs/gestion/etancheite-fonctions.json",
  secrets: "supabase/functions/secrets-classes.json",
  dispenses: "tests/ci-dispenses.json",
  migrations: "tests/migrations-appliquees.json",
  deno: "tests/deno/plafonds.json",
};

// Plafonds : { G1: { fichier: { règle: n } }, …, marqueurs: { G1: … } }. Un contrôle absent de la base est un contrôle neuf : son relevé passe.
function haussesPlafonds(base, tete, sortie) {
  const comparer = (nom, avant, apres) => {
    for (const [fichier, regles] of Object.entries(apres || {})) {
      for (const [regle, n] of Object.entries(regles)) {
        const max = avant[fichier]?.[regle] || 0;
        if (n > max) sortie.push(`${FICHIERS.plafonds} : ${nom} ${fichier} « ${regle} » ${max} → ${n}`);
      }
    }
  };
  for (const [c, valeurs] of Object.entries(tete)) if (c !== "marqueurs" && base[c]) comparer(c, base[c], valeurs);
  for (const [c, valeurs] of Object.entries(tete.marqueurs || {})) if (base[c]) comparer(`marqueurs ${c}`, base.marqueurs?.[c] || {}, valeurs);
}

// G3 : tout ce qui fait taire une attaque.
function tolerances(j) {
  const t = new Map();
  for (const [nom, c] of Object.entries(j.fonctions || {})) {
    if (c.a_corriger) t.set(`fonction ${nom} : fuite tolérée (constat ${c.constat})`, true);
    if (c.attendu === "libre") t.set(`fonction ${nom} : attendu « libre »`, true);
    if (c.attendu === "comme_inconnu") t.set(`fonction ${nom} : attendu « comme_inconnu » (${c.inconnu})`, true);
    if (c.corrige_si) t.set(`fonction ${nom} : preuve de correction ${JSON.stringify(c.corrige_si)}`, true);
    if (c.temoin === "aucun") t.set(`fonction ${nom} : sans témoin`, true);
    for (const cle of ["touche", "codes"]) for (const v of c[cle] || []) t.set(`fonction ${nom} : « ${cle} » admet ${v}`, true);
    if (c.echo) t.set(`fonction ${nom} : « echo » admet ${c.echo}`, true);
  }
  for (const [nom, c] of Object.entries(j.tables_sans_cle || {})) {
    if (c.plateforme) t.set(`table ${nom} : commune à la plateforme`, true);
    if (c.a_corriger) t.set(`table ${nom} : fuite tolérée`, true);
  }
  for (const [nom, c] of Object.entries(j.semis || {})) {
    if (c._globale) t.set(`table ${nom} : lue comme table globale`, true);
    if (c._catalogue) t.set(`table ${nom} : catalogue lisible par tous`, true);
  }
  for (const h of j.hors_base || []) t.set(`hors base : ${h.ref}`, true);
  return t;
}
function haussesEtancheite(base, tete, sortie) {
  const avant = tolerances(base);
  for (const k of tolerances(tete).keys()) if (!avant.has(k)) sortie.push(`${FICHIERS.etancheite} : ${k}`);
  // Une fuite hors de portée du SQL ne se retire pas à la main, et sa preuve ne change pas.
  for (const h of base.hors_base || []) {
    const n = (tete.hors_base || []).find((x) => x.ref === h.ref);
    if (!n || JSON.stringify(n.corrige_si) !== JSON.stringify(h.corrige_si)) sortie.push(`${FICHIERS.etancheite} : hors base ${h.ref} retiré ou sa preuve changée`);
  }
  for (const [nom, c] of Object.entries(tete.fonctions || {})) {
    const a = base.fonctions?.[nom];
    if (a?.interdit && a.interdit !== c.interdit) sortie.push(`${FICHIERS.etancheite} : fonction ${nom} : « interdit » retiré ou changé`);
  }
}

// G5 : tout secret neuf, un secret de client déclaré commun, un lecteur de plus, une échéance repoussée.
function haussesSecrets(base, tete, sortie) {
  const noter = (m) => sortie.push(`${FICHIERS.secrets} : ${m}`);
  for (const [nom, s] of Object.entries(tete.secrets || {})) {
    const a = base.secrets?.[nom];
    if (!a) noter(`${nom} : secret nouveau (${s.classe})`);
    else if (a.classe === "client-transitoire" && s.classe !== a.classe) noter(`${nom} : réglage de client reclassé « ${s.classe} »`);
    else if (a.classe === "client-transitoire" && (s.lectures || 0) > (a.lectures || 0)) noter(`${nom} : lectures ${a.lectures} → ${s.lectures}`);
  }
  for (const [lot, l] of Object.entries(base.lots || {})) {
    const neuf = tete.lots?.[lot]?.echeance;
    if (l.echeance && tete.lots?.[lot] && (!neuf || neuf > l.echeance)) noter(`${lot} : échéance ${l.echeance} → ${neuf}`);
  }
  for (const [f, i] of Object.entries(tete.lectures_indirectes || {})) {
    const a = base.lectures_indirectes?.[f];
    if (!a || i.nombre > a.nombre || i.appel !== a.appel || i.noms.some((n) => !a.noms.includes(n))) noter(`${f} : lecture sans nom écrit ajoutée ou élargie`);
  }
}

// G6 : un contrôle dispensé de plus.
function haussesDispenses(base, tete, sortie) {
  for (const [genre, liste] of Object.entries(tete)) {
    if (typeof liste !== "object") continue;
    for (const nom of Object.keys(liste)) if (!(nom in (base[genre] || {}))) sortie.push(`${FICHIERS.dispenses} : ${nom} ajouté à « ${genre} »`);
  }
}

// Migrations gelées : en ajouter après une mise en ligne est normal, en retirer une ou changer son empreinte ne l'est pas.
function haussesMigrations(base, tete, sortie) {
  for (const n of base.numeros || []) if (!(tete.numeros || []).includes(n)) sortie.push(`${FICHIERS.migrations} : migration ${n} retirée de la liste des appliquées`);
  for (const [nom, e] of Object.entries(base.empreintes || {})) if (tete.empreintes?.[nom] !== e) sortie.push(`${FICHIERS.migrations} : empreinte de ${nom} changée ou retirée (migration appliquée en production : créer une nouvelle migration)`);
}

// Erreurs de types des fonctions edge (tests/deno/verifier.mjs), par fonction, fichier et code TypeScript. Le plus haut plafond d'une fonction
// pour ce même fichier et ce code vaut pour toutes : une fonction qui embarque un fichier de plus n'invente aucune erreur.
function haussesDeno(base, tete, sortie) {
  const admis = {};
  for (const regles of Object.values(base.fonctions || {})) for (const [cle, n] of Object.entries(regles)) admis[cle] = Math.max(admis[cle] || 0, n);
  for (const [f, regles] of Object.entries(tete.fonctions || {})) for (const [cle, n] of Object.entries(regles)) if (n > (admis[cle] || 0)) sortie.push(`${FICHIERS.deno} : ${f} « ${cle} » ${admis[cle] || 0} → ${n}`);
}

const COMPARER = { plafonds: haussesPlafonds, etancheite: haussesEtancheite, secrets: haussesSecrets, dispenses: haussesDispenses, migrations: haussesMigrations, deno: haussesDeno };
// Un fichier absent de la base n'a rien à comparer (premier jour du contrôle).
function hausses(base, tete) {
  const sortie = [];
  for (const [cle, comparer] of Object.entries(COMPARER)) if (base[cle] && tete[cle]) comparer(base[cle], tete[cle], sortie);
  return sortie;
}

module.exports = { hausses, FICHIERS };

if (require.main === module) {
  const git = (...args) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  const refs = [process.argv[2], "origin/master"].filter(Boolean);
  try { git("rev-parse", "--verify", `${refs[0]}^{commit}`); }
  catch { console.log(`Base « ${refs[0]} » introuvable : rien ne peut être comparé.`); process.exit(1); }
  const base = {};
  const tete = {};
  for (const [cle, fichier] of Object.entries(FICHIERS)) {
    // Une branche empilée sur une autre qui n'a pas encore le fichier se compare à master.
    for (const ref of refs) {
      try { base[cle] = JSON.parse(git("show", `${ref}:${fichier}`)); break; }
      catch { /* absent de cette référence */ }
    }
    if (fs.existsSync(fichier)) tete[cle] = JSON.parse(fs.readFileSync(fichier, "utf8"));
    else if (base[cle]) { console.log(`${fichier} : présent dans la base, absent de la PR.`); process.exit(1); }
    if (!base[cle]) console.log(`${fichier} : absent de la base, rien à comparer.`);
  }
  const trouvees = hausses(base, tete);
  if (!trouvees.length) console.log("Aucun plafond ne monte et aucune tolérance ne s'ajoute.");
  else {
    console.log(`${trouvees.length} hausse(s) par rapport à ${refs[0]} :\n  ${trouvees.join("\n  ")}`);
    if (process.env.HAUSSE_ACCEPTEE === "true") console.log("::warning::Hausses acceptées par l'étiquette « cliquet-hausse-acceptee ».");
    else {
      console.log("Retirez la violation. Si la hausse est légitime, Jérémy pose l'étiquette « cliquet-hausse-acceptee » sur la PR.");
      process.exitCode = 1;
    }
  }
}
