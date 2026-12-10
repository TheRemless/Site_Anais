// Modules (SaaS, 17.11.2026) : les écrans propres à un métier passent par la table de modules.js, plus par des tests de mode dans chaque écran.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { MODULES, moduleAllume, moduleDisponible, modulesReglables, moduleDeLEcran } from "../src/gestion/js/modules.mjs";

const FONC = ["sur_mesure", "excursions", "taxi"];
const ctx = (fonctionnement, modules = {}, publieSite) => ({ reglages: { fonctionnement, modules }, publieSite });

// L'ancienne règle de etat.mjs (avant les modules), pour vérifier que rien ne change chez Anaïs.
function ancienne(nom, fonctionnement, modules) {
  const exc = fonctionnement === "excursions" || fonctionnement === "taxi";
  const taxi = fonctionnement === "taxi";
  const brut = (n) => {
    if (["partenaires", "reservations", "messages"].includes(n) && !exc) return false;
    if (n === "catalogue" && exc) return false;
    const v = modules[n];
    if (v === true || v === false) return v;
    return true;
  };
  if (nom === "trajets" || nom === "du") return brut("partenaires") && !taxi;
  if (nom === "demandes_site" || nom === "bandeau_site" || nom === "fiduciaire") return exc;
  if (nom === "commissions") return taxi && brut("reservations");
  return brut(nom);
}

test("modules : mêmes écrans qu'avant pour ZTP, Secret et Taxi, quels que soient les anciens choix « Écrans »", () => {
  const choix = [{}, { partenaires: false }, { reservations: false }, { messages: false }, { catalogue: false }, { partenaires: null, catalogue: null }, { partenaires: true, catalogue: true }];
  // Les modules à option payante (lot L8) n'existaient pas avant : ils ont leurs propres tests (gestion-options-payantes.test.js).
  for (const f of FONC) for (const c of choix) for (const m of MODULES.filter((x) => !x.option && x.parDefaut !== false)) assert.equal(moduleAllume(m.id, ctx(f, c)), ancienne(m.id, f, c), `${m.id} en ${f} avec ${JSON.stringify(c)}`);
});

test("modules : le réglage « Écrans » éteint un module, il ne l'ouvre jamais hors de sa façon de travailler", () => {
  assert.equal(moduleAllume("partenaires", ctx("sur_mesure", { partenaires: true })), false);
  assert.equal(moduleAllume("catalogue", ctx("excursions", { catalogue: true })), false);
  assert.equal(moduleAllume("trajets", ctx("taxi", { trajets: true })), false);
  assert.equal(moduleAllume("trajets", ctx("excursions", { partenaires: false, trajets: true })), false, "un module requis éteint ferme ceux qui en dépendent");
  assert.equal(moduleAllume("trajets", ctx("excursions", { trajets: false })), false);
  assert.equal(moduleAllume("partenaires", ctx("excursions", { trajets: false })), true, "masquer Trajets ne masque que lui");
  assert.equal(moduleAllume("inconnu", ctx("excursions")), false, "un id inconnu ferme");
});

test("modules du site : seulement dans une entreprise qui publie sur le site", () => {
  for (const id of ["demandes_site", "bandeau_site"]) {
    assert.equal(moduleAllume(id, ctx("excursions", {}, true)), true);
    assert.equal(moduleAllume(id, ctx("taxi", {}, false)), false, "entreprise d'un client sans site");
    assert.equal(moduleAllume(id, ctx("excursions", {}, undefined)), true, "colonne absente : rien ne se ferme");
    assert.equal(moduleAllume(id, ctx("sur_mesure", {}, true)), false);
  }
  assert.equal(moduleAllume("demandes_site", ctx("excursions", { demandes_site: false }, true)), false);
});

test("Réglages, Écrans : seuls les modules de la façon de travailler, sans la fiduciaire (elle a son propre réglage)", () => {
  const ids = (c) => modulesReglables(c).map((m) => m.id);
  assert.deepEqual(ids(ctx("sur_mesure")), ["catalogue", "salaires"]);
  assert.deepEqual(ids(ctx("excursions", { partenaires: false }, true)), ["partenaires", "trajets", "du", "reservations", "messages", "demandes_site", "bandeau_site", "salaires"], "Trajets reste proposé quand Partenaires est masqué");
  assert.deepEqual(ids(ctx("taxi", {}, false)), ["partenaires", "reservations", "messages", "commissions", "salaires"]);
});

test("un module parDefaut: false reste éteint tant que l'entreprise ne l'allume pas, dans toute façon de travailler", () => {
  for (const f of FONC) {
    for (const choix of [{}, { salaires: false }, { salaires: null }, { salaires: "oui" }]) assert.equal(moduleAllume("salaires", ctx(f, choix)), false, `${f} ${JSON.stringify(choix)}`);
    assert.equal(moduleAllume("salaires", ctx(f, { salaires: true })), true);
  }
});

test("chaque écran de module a sa route et passe par ecranDeLEntreprise", () => {
  const app = fs.readFileSync("src/gestion/js/app.mjs", "utf8");
  for (const m of MODULES) for (const cle of m.ecrans) {
    assert.equal(moduleDeLEcran(cle).id, m.id);
    assert.match(app, new RegExp(`"${cle}", vers\\(`), `route ${cle}`);
  }
  assert.match(app, /const m = moduleDeLEcran\(cle\);\n  return !m \|\| moduleActif\(m\.id\);/);
  assert.equal(moduleDeLEcran("dossiers"), null);
});

test("plus de test de mode pour afficher un écran du menu ou du site ; « Coller une demande » n'existe plus (20.11.2026)", () => {
  const app = fs.readFileSync("src/gestion/js/app.mjs", "utf8");
  const menu = app.slice(app.indexOf("function ecrans()"), app.indexOf("].filter((s) => s.items.length);"));
  assert.ok(menu.includes('titre: tr("Prestataires")'), "groupe des prestataires (lot Coque, FI-10)");
  assert.doesNotMatch(menu.slice(menu.indexOf('titre: tr("Prestataires")')), /modeTaxi\(\)|modeExcursions\(\)/);
  assert.doesNotMatch(app, /const siteVisible = \(\) => modeExcursions/);
  for (const f of ["views/dashboard.mjs", "views/dossiers.mjs"]) assert.doesNotMatch(fs.readFileSync(`src/gestion/js/${f}`, "utf8"), /demande_collee|ouvrirDemande/, f);
  assert.ok(!MODULES.some((m) => m.id === "demande_collee"));
  assert.match(fs.readFileSync("src/gestion/js/views/aujourdhui-cote.mjs", "utf8"), /if \(moduleActif\("commissions"\)\) \{\s*const s = sectionCommissionsHier\(rafraichir\);/);
  assert.doesNotMatch(fs.readFileSync("src/gestion/js/views/bandeau-site.mjs", "utf8"), /modeTaxi|caseMarque\("secret"\)/);
  assert.doesNotMatch(fs.readFileSync("src/gestion/js/views/demandes-site.mjs", "utf8"), /d\.marque === "taxi" \? "taxi" : "secret"|secrettravelandtour\.com/);
});

test("le menu se refait quand un module s'allume ou s'éteint, sans recharger la page", () => {
  const app = fs.readFileSync("src/gestion/js/app.mjs", "utf8");
  assert.match(app, /const cle = `\$\{etat\.entiteId\}\|\$\{roleActif\(\)\}\|\$\{etat\.session\.id\}\|\$\{langueChoisie\(\)\}\|\$\{MODULES\.filter\(\(m\) => moduleActif\(m\.id\)\)/);
});

test("agence cliente (19.11.2026) : Trajets et règles masqués au départ, fiduciaire hors du menu tant qu'elle est éteinte", async () => {
  const { reglagesModele } = await import("../src/gestion/js/modeles-metier.mjs");
  const { reglagesFid } = await import("../src/gestion/js/fiduciaire-calc.mjs");
  const r = reglagesModele("tour_agency", { nom: "Agence", devise: "USD" });
  assert.equal(moduleAllume("trajets", { reglages: r }), false, "Routes et Rules masqués");
  assert.equal(moduleAllume("partenaires", { reglages: r }), true);
  assert.equal(moduleAllume("trajets", { reglages: { ...r, modules: { ...r.modules, trajets: true } } }), true, "le client les rallume dans Écrans");
  assert.ok(modulesReglables({ reglages: r }).some((m) => m.id === "trajets"), "Trajets reste proposé dans Écrans");
  assert.equal(reglagesFid(r).actif, false);
  assert.equal(reglagesFid({ fonctionnement: "excursions" }).actif, true, "Secret (aucun réglage fiduciaire) garde ses factures");
  const app = fs.readFileSync("src/gestion/js/app.mjs", "utf8");
  assert.match(app, /const comptaAuMenu = \(\) => accesDeLaPersonne\(\)\.length > 0;/);
  const { ongletsDe } = await import("../src/gestion/js/comptabilite-acces.mjs");
  assert.ok(!ongletsDe({ permissions: ["fiduciaire.preparer", "fiduciaire.gerer"], reglages: r }).includes("fiduciaire"), "pas d'onglet tant qu'elle est éteinte");
  assert.match(fs.readFileSync("src/gestion/js/views/reglages.mjs", "utf8"), /moduleActif\("fiduciaire"\) && peut\("fiduciaire\.gerer"\) && peut\("reglages\.ecrire"\) && !reglagesFid/, "l'écran se rouvre depuis Réglages");
});
