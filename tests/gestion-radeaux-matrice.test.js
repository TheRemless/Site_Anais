// Radeaux privés (relecture indépendante de la PR 467, 03.12.2026). Une seule propriété, sur tous les chemins qui proposent un prix
// (message du site, page du carnet, message libre, compte corrigé à la main, carte de l'Assistant) : jamais un prix faux sans
// avertissement, jamais l'autre formule de repas quand le message la précise.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PRODUITS_SITE } from "../src/gestion/js/site-produits.mjs";
import { lireMessage, offresDuService, decouperServices, proposerOffres } from "../src/gestion/js/demande-calc.mjs";
import { ajusterAgesCarnet } from "../src/gestion/js/carnet-ages.mjs";
import { offreDepuisBase } from "../src/gestion/js/assistant-calc.mjs";

const AJD = "2026-12-03";
const AVEC = [3900, 5900, 7900, 9900];
const SANS = [3500, 4500, 5500, 6500];
const FORMULES = [
  { cle: "peche-avec", page: "fishing-trip", option: "private-raft", repas: "avec", prix: AVEC, ordre: 2 },
  { cle: "peche-sans", page: "fishing-trip", option: "private-raft-no-lunch", repas: "sans", prix: SANS, ordre: 2 },
  { cle: "lever", page: "sunrise-raft", option: "raft-sunrise", repas: "", prix: SANS, ordre: 1 },
  { cle: "coucher-avec", page: "sunset-dinner-raft", option: "raft-sunset-dinner", repas: "avec", prix: AVEC, ordre: 3 },
  { cle: "coucher-sans", page: "sunset-dinner-raft", option: "raft-sunset-no-dinner", repas: "sans", prix: SANS, ordre: 3 },
];
const parCle = Object.fromEntries(FORMULES.map((f) => [f.cle, f]));
const produit = (id) => PRODUITS_SITE.find((p) => p.id === id);
const optionDe = (f) => produit(f.page).options.find((o) => o.id === f.option);

// Le catalogue : les 20 tarifs actifs (libellés de la base, prix de vente publics), identifiants de site-produits.
const INFOS = new Map();
const prestations = FORMULES.flatMap((f) =>
  optionDe(f).tarifs.map((t, i) => {
    INFOS.set(t.prestation, { ...f, min: 2 * i + 1, max: 2 * i + 2, vente: f.prix[i] });
    return { id: t.prestation, partenaire_id: "p-r", famille: "excursion", groupe: "Rafts", libelle: t.libelle, libelle_en: t.libelle, prix_vente: f.prix[i], unite: "grp", ordre: f.ordre, details: {}, actif: true };
  })
);
const ctx = { prestations, trajets: [], partenaires: [{ id: "p-r", actif: true }], nomPartenaire: () => "" };

// La propriété : chaque offre de radeau SANS avertissement est le bon prix pour ce groupe et ce repas.
function aucunPrixFaux(offres, { groupe, repas }, cas) {
  for (const o of offres) {
    const i = INFOS.get(o.id);
    if (!i) continue;
    if (repas && i.repas) assert.equal(i.repas, repas, `${cas} : l'autre formule de repas est proposée (${o.source.libelle})`);
    if (o.avertissement) continue;
    assert.ok(groupe >= i.min && groupe <= i.max, `${cas} : ${o.source.libelle} sans avertissement pour ${groupe} personnes`);
    assert.ok(repas || !i.repas, `${cas} : ${o.source.libelle} sans avertissement alors que le repas n'est pas dit`);
    assert.equal(o.total, i.vente, cas);
  }
}
// Et quand la demande est claire : la première offre est la bonne, sans avertissement ; au-delà de 8, la plus grande tranche avertie.
function bonneEnTete(offres, f, groupe, cas) {
  assert.ok(offres.length, `${cas} : aucune offre`);
  const i = INFOS.get(offres[0].id);
  assert.equal(i && i.page, f.page, cas);
  assert.equal(i.repas, f.repas, `${cas} : formule en tête`);
  if (groupe > 8) {
    assert.equal(i.max, 8, cas);
    assert.equal(offres[0].avertissement, "groupe_hors_tranche", cas);
  } else {
    assert.equal(offres[0].total, f.prix[Math.ceil(groupe / 2) - 1], cas);
    assert.equal(offres[0].avertissement, "", cas);
  }
}

// ---- Compositions ------------------------------------------------------------------------------------------------------------
const COMPOSITIONS = [
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => ({ adultes: n, ages: [], groupe: n })),
  { adultes: 2, ages: [2], groupe: 2 }, // bébé : ne compte pas
  { adultes: 2, ages: [0], groupe: 2 },
  { adultes: 2, ages: [3], groupe: 3 }, // dès 3 ans : une personne
  { adultes: 2, ages: [5, 12], groupe: 4 },
  { adultes: 8, ages: [3], groupe: 9 },
];
const invites = ({ adultes, ages }) => {
  const a = `${adultes} adult${adultes > 1 ? "s" : ""}`;
  if (!ages.length) return a;
  const x = ages.map((n) => (n < 1 ? "under 1" : String(n)));
  return ages.length === 1 ? `${a}, 1 child (age ${x[0]})` : `${a}, ${ages.length} children (ages ${x.slice(0, -1).join(", ")} and ${x.at(-1)})`;
};
const messageSite = (f, c) => `Booking request: ${produit(f.page).nom} – ${optionDe(f).titre}\nDate: Sun 20 Dec 2026\nGuests: ${invites(c)}\nPickup: Hotel Example\nName: Anna`;
function lire(texte, carnet) {
  const d = lireMessage(texte, AJD);
  return carnet ? ajusterAgesCarnet({ ...d, carnet }) : d;
}
const service = (d, texte, sur = {}) => offresDuService(d, texte, { phrase: texte, date: d.date || "", adultes: d.adultes, enfants: d.enfants, ...sur }, ctx);

test("matrice : message du site et page du carnet, chaque formule, 1 à 9 personnes, bébé, enfant de 3 ans", () => {
  for (const f of FORMULES) for (const c of COMPOSITIONS) {
    const texte = messageSite(f, c);
    for (const carnet of [null, { produit: f.page, option: f.option }]) {
      const d = lire(texte, carnet);
      const cas = `${carnet ? "carnet" : "site"} ${f.cle}, ${invites(c)}`;
      for (const offres of [service(d, texte), proposerOffres(d, ctx)]) {
        bonneEnTete(offres, f, c.groupe, cas);
        aucunPrixFaux(offres, { groupe: c.groupe, repas: f.repas }, cas);
      }
    }
  }
});

test("matrice : compte corrigé à la main dans la fenêtre de création, le prix suit le compte", () => {
  for (const f of FORMULES) {
    const base = { adultes: 2, ages: [3] };
    const texte = messageSite(f, base);
    for (const carnet of [null, { produit: f.page, option: f.option }]) {
      const d = lire(texte, carnet);
      for (const [adultes, enfants] of [[2, 0], [2, 1], [2, 3], [4, 0], [1, 0], [6, 2], [2, 7]]) {
        const cas = `corrigé ${f.cle}, ${adultes} + ${enfants}`;
        const offres = service(d, texte, { adultes, enfants });
        bonneEnTete(offres, f, adultes + enfants, cas);
        aucunPrixFaux(offres, { groupe: adultes + enfants, repas: f.repas }, cas);
      }
    }
  }
});

// ---- Message libre -----------------------------------------------------------------------------------------------------------
const libre = (texte) => {
  const d = lireMessage(texte, AJD);
  assert.ok(d.libre, texte);
  return { d, services: decouperServices(texte, d, ctx, AJD) };
};
const offresLibres = (texte) => libre(texte).services.flatMap((s) => s.offres);

const PHRASES = [
  ["private fishing raft with lunch for {g}", "peche-avec"],
  ["private fishing with seafood lunch for {g}", "peche-avec"],
  ["private fishing raft without lunch for {g}", "peche-sans"],
  ["private fishing raft, no lunch, for {g}", "peche-sans"],
  ["sunset plankton raft with dinner for {g}", "coucher-avec"],
  ["sunset plankton raft without dinner for {g}", "coucher-sans"],
  ["sunset plankton raft no dinner for {g}", "coucher-sans"],
  ["sunrise raft for {g}", "lever"],
];
const GENS = [
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => ({ texte: `${n} people`, groupe: n, sur: true })),
  { texte: "2 adults and 1 child (age 3)", groupe: 3, sur: true },
  { texte: "2 adults and 1 child (age 2)", groupe: 2, sur: true },
  { texte: "2 adults and 2 children aged 5 and 7", groupe: 4, sur: true },
  { texte: "2 adults and 2 children", groupe: 4, sur: false }, // âges inconnus : la bonne tranche, mais avertie
];

test("matrice : message libre, le repas dit et la taille du groupe donnent le bon tarif en tête, sinon un avertissement", () => {
  for (const [phrase, cle] of PHRASES) for (const g of GENS) {
    const f = parCle[cle];
    const texte = phrase.replace("{g}", g.texte);
    const offres = offresLibres(texte);
    aucunPrixFaux(offres, { groupe: g.groupe, repas: f.repas }, texte);
    // Une phrase que la lecture par mots ne reconnaît pas donne une ligne « À préciser », jamais un prix : c'est permis (comme avant). Mais
    // ces formes doivent proposer, pour que la matrice ne soit pas vide de sens : « … seafood lunch … » toujours, et « N people » jusqu'à 8,
    // sauf les tournures « no lunch » et « no dinner ».
    const doit = /seafood lunch/.test(phrase) || (/^\d+ people$/.test(g.texte) && g.groupe <= 8 && !/\bno (lunch|dinner)\b/.test(phrase));
    if (!offres.length) { assert.ok(!doit, `${texte} : aucune offre`); continue; }
    if (g.sur) bonneEnTete(offres, f, g.groupe, texte);
    else {
      assert.equal(offres[0].total, f.prix[Math.ceil(g.groupe / 2) - 1], texte);
      assert.ok(offres[0].avertissement, `${texte} : âges inconnus sans avertissement`);
    }
  }
});

test("message libre : les phrases de la relecture", () => {
  const tete = (t) => offresLibres(t)[0];
  assert.equal(tete("private fishing raft with lunch for 4 people").total, 5900);
  assert.equal(tete("sunset plankton raft with dinner for 4 people").total, 5900);
  assert.equal(tete("private fishing with seafood lunch for 2 adults and 1 child (age 3)").total, 5900);
  assert.equal(tete("private fishing with seafood lunch for 2 adults and 2 children").total, 5900);
  assert.equal(tete("private fishing with seafood lunch for 9 people").avertissement, "groupe_hors_tranche");
});

test("message libre : sans précision de repas, ou formulations en français, jamais un prix faux sans avertissement", () => {
  for (const [texte, repas, groupe] of [
    ["private fishing raft for 4 people", "", 4],
    ["private raft fishing for 2 adults", "", 2],
    ["we would like the sunset raft with or without dinner for 4 people", "", 4],
    ["radeau pêche sans repas pour 4 personnes", "sans", 4],
    ["radeau coucher de soleil avec dîner pour 6 personnes", "avec", 6],
    ["private fishing raft for 4, we don't want lunch", "sans", 4],
    ["private fishing raft for 4 people. No lunch please.", "sans", 4],
    ["private fishing with seafood lunch for 2 adults and our little daughter", "avec", 3],
    ["private fishing raft with lunch", "avec", 0],
  ]) {
    const offres = offresLibres(texte);
    aucunPrixFaux(offres, { groupe: groupe || 1, repas }, texte);
    if (texte.includes("daughter") || !groupe) for (const o of offres) assert.ok(o.avertissement, `${texte} : ${o.source.libelle} sans avertissement`);
  }
  const sansRepasDit = offresLibres("private fishing raft for 4 people");
  if (sansRepasDit.length) assert.equal(sansRepasDit[0].avertissement, "radeau_repas");
});

test("message libre : compte d'enfants corrigé à la main", () => {
  const texte = "private fishing with seafood lunch for 2 adults and 1 child (age 2)";
  const { d, services } = libre(texte);
  for (const [enfants, prix] of [[1, 3900], [0, 3900], [3, 7900]]) {
    const offres = offresDuService(d, texte, { ...services[0], enfants }, ctx);
    assert.equal(offres[0].total, prix, `${enfants} enfants`);
    // « 1 » est le compte lu : l'enfant de 2 ans ne compte pas. Les autres sont des corrections : le compte fait foi.
    assert.equal(offres[0].avertissement, "", `${enfants} enfants`);
  }
});

test("au-delà de 8 : la plus grande tranche avertie, et aucune ligne de l'autre formule", () => {
  for (const f of FORMULES) {
    const texte = messageSite(f, { adultes: 9, ages: [] });
    const offres = proposerOffres(lire(texte), ctx);
    assert.ok(offres.every((o) => o.avertissement), f.cle);
    aucunPrixFaux(offres, { groupe: 9, repas: f.repas }, f.cle);
  }
});

test("carte de l'Assistant : un tarif de radeau qui ne couvre pas le groupe est averti", () => {
  for (const [id, i] of INFOS) for (let n = 1; n <= 9; n++) {
    const o = offreDepuisBase({ genre: "prestation", id }, { adultes: n, enfants: 0 }, ctx);
    if (n >= i.min && n <= i.max) assert.equal(o.avertissement, "", `${i.cle} ${i.min}-${i.max}, ${n}`);
    else assert.equal(o.avertissement, n > 8 ? "groupe_hors_tranche" : "radeau_autre_tranche", `${i.cle} ${i.min}-${i.max}, ${n}`);
  }
});

test("bateau privé : compte corrigé suivi, âge de 3 ans ambigu averti, sans correction rien ne change", () => {
  const t = produit("4-islands").options.find((o) => o.id === "private-longtail").tarifs;
  const P = t.map((x, i) => ({ id: x.prestation, partenaire_id: "p-r", famille: "excursion", groupe: "Private", libelle: x.libelle, libelle_en: x.libelle, prix_vente: [5900, 6400, 7400][i], unite: "boat", details: {}, actif: true }));
  const c = { ...ctx, prestations: P };
  const texte = "Booking request: 4 Islands – Private longtail\nDate: Sun 20 Dec 2026\nGuests: 2 adults, 1 child (age 3)\nName: Anna";
  const d = lireMessage(texte, AJD);
  const offre = (enfants, adultes = 2) => offresDuService(d, texte, { phrase: texte, date: d.date, adultes, enfants }, c)[0];
  assert.equal(offre(1).total, 5900, "lu : 3 ans ne compte pas sur un bateau");
  assert.equal(offre(1).avertissement, "");
  assert.equal(offre(3).total, 7400, "corrigé : 2 + 3");
  assert.equal(offre(3).avertissement, "compte_modifie");
  assert.equal(offre(0).total, 5900);
});

test("message libre : tournures pièges, aucun prix sûr à tort", () => {
  // [message, repas réellement demandé ("" : pas clair), personnes qui comptent, avertissement exigé en tête]
  for (const [texte, repas, groupe, averti] of [
    ["private fishing with seafood lunch for 2 adults, no seafood for me please", "avec", 2, false],
    ["private fishing raft lunch for 2 adults, no food allergies", "", 2, true],
    ["private fishing raft for 4 people, with lunch or without?", "", 4, true],
    ["private fishing raft for 4 people, without lunch or with it?", "", 4, true],
    ["private fishing raft with lunch for 2 adults and our 2 year old son", "avec", 2, true],
    ["private fishing with seafood lunch, me, my husband and 2 children aged 5 and 7", "avec", 4, true],
    ["private fishing with seafood lunch for 2 adults and 1 child aged 5 and 2 teenagers", "avec", 5, true],
    ["private fishing with seafood lunch for 4 people including 1 baby", "avec", 3, true],
    ["private fishing with seafood lunch for 2 adults (35 years old) and 1 child", "avec", 3, true],
    ["private fishing with seafood lunch for 2 adults and 2 children (3 and 7)", "avec", 4, false],
    ["private fishing with seafood lunch for 2 adults and 1 baby of 18 months", "avec", 2, false],
  ]) {
    const offres = offresLibres(texte);
    aucunPrixFaux(offres.filter((o) => !averti || !o.avertissement), { groupe, repas }, texte);
    if (averti) for (const o of offres) assert.ok(o.avertissement, `${texte} : ${o.source.libelle} sans avertissement`);
    else if (offres.length) assert.equal(offres[0].total, (repas === "sans" ? SANS : AVEC)[Math.ceil(groupe / 2) - 1], texte);
  }
});

test("message libre : le repas d'un service ne passe pas en silence à un autre radeau", () => {
  const texte = "Private fishing raft without lunch for 4 people on 20 December. Sunset plankton raft for 4 people on 22 December.";
  const services = libre(texte).services;
  const coucher = services.flatMap((s) => s.offres).filter((o) => INFOS.get(o.id).page === "sunset-dinner-raft");
  for (const o of coucher) assert.ok(o.avertissement, `${o.source.libelle} sans avertissement`);
  const peche = services[0].offres[0];
  assert.equal(peche.total, 4500);
  assert.equal(peche.avertissement, "");
});
