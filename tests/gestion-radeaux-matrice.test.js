// Radeaux privés (relecture indépendante de la PR 467, 03.12.2026). Une seule propriété, sur tous les chemins qui proposent un prix
// (message du site, page du carnet, message libre, compte corrigé à la main, carte de l'Assistant) : jamais un prix faux sans
// avertissement, jamais l'autre formule de repas quand le message la précise.
// Seconde relecture : un radeau lu d'un texte libre n'est jamais proposé sans avertissement, quelles que soient les tournures, et une
// négation que la lecture ne comprend pas ne retire jamais une formule.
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
const codes = (o) => [o.avertissement, ...(o.aussi || [])].filter(Boolean);
// Tout radeau lu d'un texte libre dit de vérifier le groupe et le repas.
function toutAverti(offres, texte) {
  for (const o of offres) if (INFOS.has(o.id)) assert.ok(codes(o).includes("radeau_libre"), `${texte} : ${o.source.libelle} sans « vérifiez la taille du groupe et le repas »`);
}
// La bonne ligne en tête (formule dite, tranche du groupe), avertie ; au-delà de 8, la plus grande tranche et l'avertissement de groupe.
function enTeteLibre(offres, f, groupe, texte) {
  assert.ok(offres.length, `${texte} : aucune offre`);
  const i = INFOS.get(offres[0].id);
  assert.equal(i && i.page, f.page, texte);
  assert.equal(i.repas, f.repas, `${texte} : formule en tête`);
  assert.equal(offres[0].total, f.prix[Math.min(3, Math.ceil(groupe / 2) - 1)], texte);
  assert.equal(codes(offres[0]).includes("groupe_hors_tranche"), groupe > 8, texte);
  toutAverti(offres, texte);
}
// L'autre formule n'est pas proposée quand le message dit son repas sans équivoque.
function aucuneAutreFormule(offres, repas, texte) {
  for (const o of offres) if (INFOS.has(o.id) && INFOS.get(o.id).repas) assert.equal(INFOS.get(o.id).repas, repas, `${texte} : ${o.source.libelle}`);
}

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

test("matrice : message libre, le repas dit et la taille du groupe donnent le bon tarif en tête, toujours averti", () => {
  for (const [phrase, cle] of PHRASES) for (const g of GENS) {
    const f = parCle[cle];
    const texte = phrase.replace("{g}", g.texte);
    const offres = offresLibres(texte);
    // Une phrase que la lecture par mots ne reconnaît pas donne une ligne « À préciser », jamais un prix : c'est permis (comme avant). Mais
    // ces formes doivent proposer, pour que la matrice ne soit pas vide de sens : « … seafood lunch … » toujours, et « N people » jusqu'à 8,
    // sauf les tournures « no lunch » et « no dinner ».
    const doit = /seafood lunch/.test(phrase) || (/^\d+ people$/.test(g.texte) && g.groupe <= 8 && !/\bno (lunch|dinner)\b/.test(phrase));
    if (!offres.length) { assert.ok(!doit, `${texte} : aucune offre`); continue; }
    enTeteLibre(offres, f, g.groupe, texte);
    if (f.repas) aucuneAutreFormule(offres, f.repas, texte);
  }
});

test("message libre : les phrases de la première relecture", () => {
  const tete = (t) => offresLibres(t)[0];
  assert.equal(tete("private fishing raft with lunch for 4 people").total, 5900);
  assert.equal(tete("sunset plankton raft with dinner for 4 people").total, 5900);
  assert.equal(tete("private fishing with seafood lunch for 2 adults and 1 child (age 3)").total, 5900);
  assert.equal(tete("private fishing with seafood lunch for 2 adults and 2 children").total, 5900);
  assert.ok(codes(tete("private fishing with seafood lunch for 9 people")).includes("groupe_hors_tranche"));
});

test("message libre : les tournures de la seconde relecture, toutes averties", () => {
  const base = "private fishing fresh seafood lunch on 22 December for ";
  for (const qui of ["2 adults and a 5 year old", "2 adults and 2 little ones aged 6 and 8", "4 adults and our 2 sons aged 8 and 10", "2 adults and our 2 girls", "8 adults and 2 friends", "8 adults and our 6 year old", "2 grandparents", "2 couples", "3 adults, 2 kids aged 6 and 1 baby", "3 adults, 2 kids aged 6, 1 night in Lanta", "2 adults and 1 child, we stay 1 month"]) {
    const offres = offresLibres(base + qui);
    assert.ok(offres.some((o) => INFOS.has(o.id)), `${qui} : aucune offre`);
    toutAverti(offres, qui);
  }
});

test("message libre : une négation que la lecture ne comprend pas ne retire jamais une formule", () => {
  const base = "sunset plankton bioluminescent for 4 people on 22 December, ";
  for (const fin of ["not with dinner", "not including dinner", "pas avec le dîner", "not without dinner", "dinner? no thanks", "with dinner? not for us", "we don't want to miss dinner", "dîner non merci", "nous ne voulons pas le repas", "lunch isn't needed", "never with dinner", "sans oublier le dîner, pas d'excuse"]) {
    const texte = base + fin;
    const offres = offresLibres(texte);
    const formules = new Set(offres.filter((o) => INFOS.has(o.id)).map((o) => INFOS.get(o.id).repas));
    assert.deepEqual([...formules].sort(), ["avec", "sans"], `${texte} : ${[...formules]}`);
    toutAverti(offres, texte);
    // Les deux formules à la tranche du groupe en tête.
    assert.deepEqual(offres.slice(0, 2).map((o) => [INFOS.get(o.id).repas, o.total]), [["avec", 5900], ["sans", 4500]], texte);
  }
  // Au-delà de 8 aussi, les deux formules restent visibles.
  // (la phrase « sunset » à 9 personnes ne donne aucune proposition : la ligne reste « À préciser ».)
  const neuf = offresLibres("private fishing fresh seafood lunch on 22 December for 9 people, not with lunch");
  assert.deepEqual(neuf.slice(0, 2).map((o) => [INFOS.get(o.id).repas, o.total]), [["avec", 9900], ["sans", 6500]]);
});

test("message libre : les refus compris retirent l'autre formule, l'avertissement reste", () => {
  for (const [texte, repas, total] of [
    ["private fishing fresh seafood on 22 December for 4 people, without lunch", "sans", 4500],
    ["private fishing fresh seafood on 22 December for 4 people, no lunch", "sans", 4500],
    ["private fishing fresh seafood on 22 December for 4 people, we don't want lunch", "sans", 4500],
    ["private fishing fresh seafood on 22 December for 4 people, we do not need lunch", "sans", 4500],
    ["private fishing fresh seafood on 22 December for 4 people, lunch not included", "sans", 4500],
    ["private fishing fresh seafood on 22 December for 4 people, pas de repas", "sans", 4500],
    ["private fishing fresh seafood lunch on 22 December for 4 people", "avec", 5900],
  ]) {
    const offres = offresLibres(texte);
    assert.equal(offres[0].total, total, texte);
    aucuneAutreFormule(offres, repas, texte);
    toutAverti(offres, texte);
  }
});

test("message libre : sans précision de repas, ou formulations en français", () => {
  for (const texte of ["private fishing raft for 4 people", "private raft fishing for 2 adults", "we would like the sunset raft with or without dinner for 4 people", "radeau pêche sans repas pour 4 personnes", "radeau coucher de soleil avec dîner pour 6 personnes", "private fishing raft with lunch", "private fishing with seafood lunch for 2 adults and our little daughter"]) toutAverti(offresLibres(texte), texte);
});

test("message libre : compte d'enfants corrigé à la main", () => {
  const texte = "private fishing with seafood lunch for 2 adults and 1 child (age 2)";
  const { d, services } = libre(texte);
  // « 1 » est le compte lu : l'enfant de 2 ans ne compte pas. Les autres sont des corrections : le compte fait foi.
  for (const [enfants, prix] of [[1, 3900], [0, 3900], [3, 7900]]) {
    const offres = offresDuService(d, texte, { ...services[0], enfants }, ctx);
    assert.equal(offres[0].total, prix, `${enfants} enfants`);
    toutAverti(offres, texte);
  }
});

test("message du site et collé du carnet : une demande claire reste sans avertissement, « radeau_libre » jamais", () => {
  for (const f of FORMULES) {
    const texte = messageSite(f, { adultes: 4, ages: [] });
    for (const o of proposerOffres(lire(texte), ctx)) assert.ok(!codes(o).includes("radeau_libre"), f.cle);
    assert.equal(proposerOffres(lire(texte), ctx)[0].avertissement, "", f.cle);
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

test("message libre : deux radeaux dans un message, le repas de l'un ne retire rien à l'autre", () => {
  const texte = "Private fishing raft without lunch for 4 people on 20 December. Sunset plankton bioluminescent raft for 4 people on 22 December.";
  const services = libre(texte).services;
  const tout = services.flatMap((s) => s.offres);
  toutAverti(tout, texte);
  const coucher = new Set(tout.filter((o) => INFOS.get(o.id).page === "sunset-dinner-raft").map((o) => INFOS.get(o.id).repas));
  assert.deepEqual([...coucher].sort(), ["avec", "sans"]);
  assert.equal(services[0].offres[0].total, 4500);
});

test("message libre lu comme l'ancien formulaire, ou option du site non reconnue : toujours averti", () => {
  for (const texte of [
    "Hi Secret!\nWe would like a price for a boat tour: private fishing fresh seafood lunch.\nAdults: 4\nName: Anna",
    "Hi there\nboat tour: private fishing fresh seafood lunch\nwe are 2 and our 5 year old",
    "Booking request: Fishing trip – the raft one please\nDate: Sun 20 Dec 2026\nGuests: 4 adults\nName: Anna",
  ]) {
    const d = lireMessage(texte, AJD);
    assert.ok(!d.libre, texte);
    const offres = service(d, texte);
    assert.ok(offres.some((o) => INFOS.has(o.id)), `${texte} : aucune offre de radeau`);
    toutAverti(offres, texte);
  }
});

// Vérification de ebc93ebe : un « no / not » sans rapport remettait la formule avec repas en tête d'une demande « sans ».
test("message libre : un refus explicite met « sans » en tête, malgré une négation sans rapport", () => {
  for (const [texte, total] of [
    ["private fishing without lunch for 4 people on 22 December, no kids", 4500],
    ["private fishing without lunch for 4 people on 22 December. We do not know our hotel yet.", 4500],
    ["sunset plankton bioluminescent without dinner for 4 people on 22 December, no problem for the pickup", 4500],
    ["private fishing fresh seafood sans repas pour 4 personnes dont 1 bébé le 22 décembre", 4500],
    ["private fishing without lunch for 4 people but not on Monday", 4500],
    ["private fishing without lunch for 4 people, no seafood either", 4500],
  ]) {
    const offres = offresLibres(texte);
    assert.ok(offres.length, `${texte} : aucune offre`);
    assert.equal(INFOS.get(offres[0].id).repas, "sans", `${texte} : ${offres[0].source.libelle}`);
    assert.equal(offres[0].total, total, texte);
    toutAverti(offres, texte);
  }
});

test("message libre : une négation hors de la proposition du repas ne change jamais l'ordre", () => {
  const bases = [
    "private fishing without lunch for 4 people on 22 December",
    "private fishing fresh seafood lunch for 4 people on 22 December",
    "private fishing fresh seafood on 22 December for 4 people",
    "sunset plankton bioluminescent for 4 people on 22 December, not with dinner",
    "sunset plankton bioluminescent without dinner for 4 people on 22 December",
  ];
  const ajouts = [", no kids", ". We do not know our hotel yet.", ", no problem for the pickup", ", we have never been to Lanta", ". Nous ne connaissons pas encore notre hôtel.", " pour 4 personnes dont 1 bébé"];
  const ordre = (t) => offresLibres(t).map((o) => o.id);
  for (const base of bases) {
    const attendu = ordre(base);
    assert.ok(attendu.length, base);
    for (const ajout of ajouts) assert.deepEqual(ordre(base + ajout), attendu, base + ajout);
  }
});
