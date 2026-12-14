// tests/gestion-prix-matrice.test.js : prix par saison, paliers de groupe, âges et champs de l'agence (14.12.2026). C'est de l'argent :
// la même règle doit sortir de tous les chemins qui proposent un prix, et un tarif sans période ni palier ne change pas d'un centime.
// Données inventées. La base (migration 350) est comparée à la même règle par docs/gestion/verif-350-tarifs-saisons.mjs.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const charge = (f) => import(`../src/gestion/js/${f}`);
const RACINE = path.join(__dirname, "..");

const SAISONS = [
  { id: "h", nom: "Haute saison", du: "11-01", au: "04-30", annuel: true, prix: 1800, enfant: 900 },
  { id: "f", du: "12-20", au: "01-05", annuel: true, prix: 2500 },
  { id: "p", du: "2026-12-31", au: "2026-12-31", annuel: false, prix: 3000, enfant: 1500 },
];
const TOUR = { id: "t", entite_id: "e", partenaire_id: "pa", famille: "excursion", groupe: "Lac", libelle: "Tour du lac", libelle_en: "Lake tour", unite: "pp", actif: true, sur_place: false, prix_vente: 1000, details: { enfant: 500, saisons: SAISONS } };
const NET = { prestation_id: "t", net: 600, net_enfant: 300, details: { saisons: [{ id: "h", net: 1100, net_enfant: 550 }, { id: "p", net: 2000 }] } };
const SIMPLE = { id: "s", entite_id: "e", partenaire_id: "pa", famille: "excursion", groupe: "Lac", libelle: "Tour simple", unite: "pp", actif: true, sur_place: false, prix_vente: 1234.56, details: { enfant: 617.28, horaires: "9h" } };
const NET_SIMPLE = { prestation_id: "s", net: 800.5, net_enfant: 400.25, details: { interne: "x" } };

test("sans période ni palier : le tarif et ses nets reviennent tels quels, à toute date et pour tout groupe", async () => {
  const { tarifAu, netAu } = await charge("prix-calc.mjs");
  for (const date of ["", "2026-12-31", "2027-06-15"]) {
    for (const personnes of [null, 1, 2, 12]) {
      assert.equal(tarifAu(SIMPLE, { date, personnes }), SIMPLE);
      assert.equal(netAu(SIMPLE, NET_SIMPLE, { date, personnes }), NET_SIMPLE);
    }
  }
  const vides = { ...SIMPLE, details: { saisons: [], paliers: [] } };
  assert.equal(tarifAu(vides, { date: "2026-12-31", personnes: 9 }), vides);
});

test("la date choisit la période : bords, nouvel an, 29 février, la plus précise d'abord", async () => {
  const { tarifAu, saisonContient, saisonApplicable } = await charge("prix-calc.mjs");
  const le = (date) => tarifAu(TOUR, { date }).prix_vente;
  assert.equal(le(""), 1000);
  assert.equal(le("2026-10-31"), 1000);
  assert.equal(le("2026-11-01"), 1800);
  assert.equal(le("2027-04-30"), 1800);
  assert.equal(le("2027-05-01"), 1000);
  // Les fêtes, plus courtes, passent devant la haute saison ; l'année précise devant les deux.
  assert.equal(le("2027-12-25"), 2500);
  assert.equal(le("2028-01-05"), 2500);
  assert.equal(le("2028-01-06"), 1800);
  assert.equal(le("2026-12-31"), 3000);
  assert.equal(le("2027-12-31"), 2500);
  const fevrier = { du: "02-10", au: "02-28", annuel: true };
  assert.equal(saisonContient(fevrier, "2028-02-29"), true);
  assert.equal(saisonContient(fevrier, "2027-03-01"), false);
  assert.equal(saisonContient({ du: "x", au: "y", annuel: false }, "n'importe"), false);
  // À longueur égale, la première de la liste.
  assert.equal(saisonApplicable([{ id: 1, du: "01-01", au: "01-10", annuel: true }, { id: 2, du: "01-05", au: "01-14", annuel: true }], "2027-01-07").id, 1);
  // Une période sans prix garde le prix habituel.
  const enfantSeul = { ...TOUR, details: { enfant: 500, saisons: [{ id: "h", du: "11-01", au: "04-30", annuel: true, enfant: 800 }] } };
  const jour = tarifAu(enfantSeul, { date: "2026-12-01" });
  assert.deepEqual([jour.prix_vente, jour.details.enfant], [1000, 800]);
});

test("les paliers de groupe : de la période, sinon habituels seulement quand la période n'a pas de prix", async () => {
  const { tarifAu, netAu } = await charge("prix-calc.mjs");
  const p = { ...TOUR, details: { paliers: [{ de: 4, prix: 900 }, { de: 8, prix: 700 }], saisons: [{ id: "h", du: "11-01", au: "04-30", annuel: true, prix: 1800 }, { id: "g", du: "05-01", au: "05-31", annuel: true, paliers: [{ de: 3, prix: 850 }] }, { id: "n", du: "06-01", au: "06-30", annuel: true, enfant: 50 }] } };
  const le = (date, personnes) => tarifAu(p, { date, personnes }).prix_vente;
  assert.deepEqual([le("2027-07-01", 3), le("2027-07-01", 4), le("2027-07-01", 8), le("2027-07-01", 20), le("2027-07-01", null)], [1000, 900, 700, 700, 1000]);
  assert.equal(le("2026-12-01", 10), 1800);
  assert.deepEqual([le("2027-05-10", 2), le("2027-05-10", 3)], [1000, 850]);
  assert.equal(le("2027-06-10", 4), 900);
  const nets = { net: 600, details: { paliers: [{ de: 4, net: 500 }], saisons: [{ id: "g", paliers: [{ de: 3, net: 444 }] }] } };
  assert.equal(netAu(p, nets, { date: "2027-07-01", personnes: 5 }).net, 500);
  assert.equal(netAu(p, nets, { date: "2027-05-10", personnes: 3 }).net, 444);
  assert.equal(netAu(p, nets, { date: "2026-12-01", personnes: 5 }).net, 600);
});

test("un tarif daté se recalcule à une autre date, et ne change jamais le tarif lu", async () => {
  const { tarifAu } = await charge("prix-calc.mjs");
  const avant = JSON.stringify(TOUR);
  const haute = tarifAu(TOUR, { date: "2026-12-01" });
  assert.equal(tarifAu(haute, { date: "2027-07-01" }).prix_vente, 1000);
  assert.equal(tarifAu(haute).prix_vente, 1800);
  assert.equal(tarifAu(haute, { date: "2027-12-25" }).prix_vente, 2500);
  assert.equal(JSON.stringify(TOUR), avant);
});

test("ligne de facture, ligne enfant et option : le prix et le net de la date du service", async () => {
  const { ligneDepuisPrestation, ligneOption } = await charge("partenaires-calc.mjs");
  const { prestationEnfant, venteDuTarif } = await charge("demande-base.mjs");
  const uid = () => "u";
  const haute = ligneDepuisPrestation(TOUR, NET, { date: "2026-12-01", qte: 2, uid });
  assert.deepEqual([haute.unite, haute.net], [1800, 1100]);
  const basse = ligneDepuisPrestation(TOUR, NET, { date: "2027-07-01", qte: 2, uid });
  assert.deepEqual([basse.unite, basse.net], [1000, 600]);
  const enfant = prestationEnfant(TOUR, [TOUR], { date: "2026-12-01", personnes: 3 });
  const l = ligneDepuisPrestation(enfant, NET, { date: "2026-12-01", qte: 1, uid });
  assert.deepEqual([l.unite, l.net, l.prestation_id], [900, 550, "t"]);
  assert.equal(venteDuTarif({ prestation: TOUR, adultes: 2, enfants: 1, date: "2026-12-01" }), 4500);
  assert.equal(venteDuTarif({ prestation: TOUR, adultes: 2, enfants: 1, date: "2027-07-01" }), 2500);
  assert.equal(venteDuTarif({ prestation: TOUR, adultes: 2, enfants: 1 }), 2500);
  // Une prestation enfant séparée suit ses propres périodes.
  const adulte = { ...SIMPLE, details: {} };
  const petit = { ...SIMPLE, id: "c", unite: "ch", prix_vente: 400, details: { saisons: [{ id: "h", du: "11-01", au: "04-30", annuel: true, prix: 650 }] } };
  assert.equal(prestationEnfant(adulte, [adulte, petit], { date: "2026-12-01" }).prix_vente, 650);
  const option = { ...TOUR, id: "o", unite: "grp", option_de: ["t"], prix_vente: 100, details: { saisons: [{ id: "h", du: "11-01", au: "04-30", annuel: true, prix: 150 }] } };
  assert.equal(ligneOption(option, haute, null, { uid }).unite, 150);
  assert.equal(ligneOption(option, basse, null, { uid }).unite, 100);
});

test("demande collée, Assistant, devis et lignes du dossier : la même règle", async () => {
  const { offresPour, prixPrestation } = await charge("demande-calc.mjs");
  const { offreDepuisBase, propositionVersDemande } = await charge("assistant-calc.mjs");
  const { calculerDevis } = await charge("devis-calc.mjs");
  const { lignesDeLOffre } = await charge("creation-voucher-calc.mjs");
  const contexte = { prestations: [TOUR], trajets: [], partenaires: [{ id: "pa", nom: "Prestataire", actif: true }] };
  assert.equal(prixPrestation(TOUR, { adultes: 2, enfants: 1, date: "2026-12-01" }), 5400);
  const offre = offreDepuisBase({ genre: "prestation", id: "t" }, { adultes: 2, enfants: 1, date: "2026-12-01" }, contexte);
  assert.equal(offre.total, 2 * 1800 + 900);
  assert.equal(offreDepuisBase({ genre: "prestation", id: "t" }, { adultes: 2, enfants: 1, date: "2027-07-01" }, contexte).total, 2500);
  const lignes = lignesDeLOffre(offre, { adultes: 2, enfants: 1, date: "2026-12-01" }, { netPrestation: () => NET, uid: () => String(Math.random()) });
  assert.deepEqual(lignes.map((l) => [l.qte, l.unite, l.net]), [[2, 1800, 1100], [1, 900, 550]]);
  const demande = offresPour({ adultes: 2, enfants: 0, date: "2026-12-01", type: "", prestation: "Tour du lac" }, "", contexte);
  assert.equal(demande[0].total, 3600);
  const carte = propositionVersDemande({ client: {}, services: [{ offre: { genre: "prestation", id: "t" }, date: "2027-12-25", adultes: 2, enfants: 0 }] }, contexte);
  assert.equal(carte.services[0].offres[0].total, 5000);
  const devis = calculerDevis({ services: [{ offre: { genre: "prestation", id: "t" }, date: "2026-12-31", adultes: 2, enfants: 1, texte: "lake" }] }, contexte, {});
  assert.equal(devis.total, 2 * 3000 + 1500);
});

test("retour d'un aller-retour et proposition d'excursion : jamais un prix sûr quand la date ne l'est pas", async () => {
  const { retourDuService } = await charge("decisions-service-calc.mjs");
  const { possibilites, prixTexte } = await charge("excursion-proposee-calc.mjs");
  const course = { ...TOUR, id: "c", famille: "transfert", unite: "veh", libelle: "Taxi", prix_vente: 500, details: {} };
  const aller = { offre: { genre: "prestation", id: "c" }, adultes: 2, date: "2026-12-01" };
  assert.equal(retourDuService(aller, { prestations: [course], trajets: [] }).prix, 500);
  const saisonnier = { ...course, details: { saisons: SAISONS } };
  const retour = retourDuService(aller, { prestations: [saisonnier], trajets: [] });
  assert.deepEqual([retour.prix, retour.origine_prix], [null, "a_fixer"]);
  const liste = possibilites([TOUR], { jours: ["2026-10-30", "2026-11-02"] });
  assert.equal(liste[0].prestation.prix_vente, 1000);
  assert.match(prixTexte(liste[0]), /^from 1,000 THB/);
  const toutHaute = possibilites([TOUR], { jours: ["2026-11-02", "2026-11-03"] });
  assert.match(prixTexte(toutHaute[0]), /^1,800 THB per person$/);
});

test("nets de la démo : la date et le groupe, et la date seule ne recalcule que si la période change", async () => {
  const { netReservationCalcule, suiviDeclencheur } = await charge("nets-base-local.mjs");
  const db = { prestations: [TOUR], prestations_nets: [NET], documents: [] };
  const r = { entite_id: "e", prestation_id: "t", personnes: { adultes: 2 }, details: {}, date_service: "2026-12-01" };
  assert.equal(netReservationCalcule(r, db).net, 2200);
  assert.equal(netReservationCalcule({ ...r, date_service: "2027-07-01" }, db).net, 1200);
  assert.equal(suiviDeclencheur(r, { ...r, date_service: "2026-12-02" }, db), null);
  assert.deepEqual(suiviDeclencheur(r, { ...r, date_service: "2027-07-01" }, db), { suivreNet: true });
  assert.equal(suiviDeclencheur(r, { ...r, date_service: "2027-07-01" }, { prestations: [SIMPLE] }), null);
});

test("Assistant : le prix du jour, les périodes lues, et les nets des périodes parmi les montants à ne jamais dire", async () => {
  const { prixDuJour, periodesPour, netsPourControle } = await import("../supabase/functions/agent/outils.js");
  const lu = { ...TOUR, details: undefined, saisons: SAISONS, enfant: "500" };
  assert.equal(prixDuJour(lu, { date: "2026-12-01", personnes: 2 }), 1800);
  assert.equal(prixDuJour(lu, { date: "2027-07-01" }), 1000);
  const p = periodesPour(lu, NET);
  assert.deepEqual(p.periodes[0], { nom: "Haute saison", du: "11-01", au: "04-30", chaque_annee: true, prix: 1800, enfant: 900, net: 1100 });
  assert.equal("net" in periodesPour(lu).periodes[0], false);
  assert.deepEqual(periodesPour(SIMPLE), {});
  // La base lit les clés en colonnes, comme PostgREST.
  const db = { from: (table) => ({ select: () => ({ in: () => ({ range: async () => ({ data: table === "prestations_nets" ? [{ prestation_id: "t", net: 600, net_enfant: 300, saisons: NET.details.saisons, paliers: null }] : [] }) }) }) }) };
  const { nets, erreur } = await netsPourControle(db, ["e"]);
  assert.equal(erreur, false);
  assert.deepEqual(nets.map((x) => x.montant).sort((a, b) => a - b), [300, 550, 600, 1100, 2000]);
});

test("les copies des fonctions sont à jour", async () => {
  const { regrouper, SORTIE } = await import("../scripts/regrouper-prix.mjs");
  assert.equal(fs.readFileSync(path.join(RACINE, SORTIE), "utf8"), regrouper(RACINE), "node scripts/regrouper-prix.mjs");
});

test("âges : le tarif passe devant le partenaire, et la saisie refuse un ordre impossible", async () => {
  const { agesDuTarif, texteAges, lireAges } = await charge("tarif-infos-calc.mjs");
  const partenaire = { regles: { ages: { enfant_max: 11, gratuit_sous: 4 } } };
  assert.deepEqual(agesDuTarif({ details: { ages: { enfant_max: 9 } } }, partenaire), { enfant_max: 9, gratuit_sous: 4 });
  assert.equal(texteAges(agesDuTarif({}, partenaire)), "Enfant jusqu'à 11 ans, gratuit en dessous de 4 ans");
  assert.equal(texteAges(agesDuTarif({}, {})), "");
  assert.deepEqual(lireAges("11", "4"), { valeurs: { enfant_max: 11, gratuit_sous: 4 }, erreur: "" });
  assert.deepEqual(lireAges("", ""), { valeurs: null, erreur: "" });
  assert.equal(lireAges("onze", "").erreur, "age");
  assert.equal(lireAges("3", "4").erreur, "ordre");
});

test("supplément : les périodes du tarif de base suivent, sans toucher aux autres périodes du supplément", async () => {
  const { periodesDuSupplement } = await charge("tarif-infos-calc.mjs");
  const sup = { details: { saisons: [{ id: "autre", du: "07-01", au: "07-31", annuel: true, prix: 70 }] } };
  const netSup = { details: { saisons: [{ id: "autre", net: 30 }] } };
  const h = { id: "h", nom: "Haute", du: "11-01", au: "04-30", annuel: true, prix: 900, net: 600, avait: false };
  const r = periodesDuSupplement(sup, netSup, [h], []);
  assert.deepEqual(r.saisons.map((s) => [s.id, s.prix]), [["autre", 70], ["h", 900]]);
  assert.deepEqual(r.netSaisons.map((s) => [s.id, s.net]), [["autre", 30], ["h", 600]]);
  // La période retirée du tarif de base s'en va aussi du supplément.
  const apres = periodesDuSupplement({ details: { saisons: r.saisons } }, { details: { saisons: r.netSaisons } }, [], ["h"]);
  assert.deepEqual(apres.saisons.map((s) => s.id), ["autre"]);
  // Sans le droit des nets, ceux du supplément ne bougent pas.
  assert.deepEqual(periodesDuSupplement(sup, netSup, [{ ...h, net: null }], [], { nets: false }).netSaisons, netSup.details.saisons);
  // Rien à dire du supplément : rien à écrire.
  assert.equal(periodesDuSupplement(sup, netSup, [{ ...h, prix: null, net: null }], []), null);
});

test("champs de l'agence : ordre, masque, lecture, recherche et valeurs gardées", async () => {
  const c = await charge("champs-fiches-calc.mjs");
  const reglages = { champs_fiches: [{ cle: "langue", objet: "tarif", libelle: "Langue du guide", type: "liste", choix: ["anglais", "français"] }, { cle: "permis", objet: "tarif", libelle: "Permis", type: "oui_non" }, { cle: "vieux", objet: "tarif", libelle: "Ancien", type: "texte", masque: true }, { cle: "lic", objet: "partenaire", libelle: "Licence", type: "texte" }] };
  const ligne = { details: { champs: { langue: "français", permis: true, vieux: "gardé", inconnu: 1 } } };
  assert.deepEqual(c.champsFiches(reglages, "tarif").map((d) => d.cle), ["langue", "permis"]);
  assert.deepEqual(c.lectureFiche(reglages, "tarif", ligne, { oui: "Oui" }).map((x) => x.texte), ["français", "Oui"]);
  assert.equal(c.rechercheFiche(reglages, "tarif", ligne), "français Permis");
  assert.deepEqual(c.champsDeFicheAEcrire(ligne.details.champs, { langue: null, permis: false }), { permis: false, vieux: "gardé", inconnu: 1 });
  assert.equal(c.erreurChampsFiches([{ objet: "tarif", libelle: "A", type: "texte" }, { objet: "tarif", libelle: "a", type: "texte" }]), "Deux champs portent le même libellé.");
  assert.equal(c.erreurChampsFiches([{ objet: "tarif", libelle: "", type: "texte" }]), "Donnez un libellé au champ.");
  const tout = c.listeAEnregistrer(reglages.champs_fiches, "tarif", [{ cle: "permis", objet: "tarif", libelle: "Permis", type: "oui_non" }, { cle: "", objet: "tarif", libelle: "Permis de pêche", type: "texte" }]);
  assert.deepEqual(tout.map((d) => [d.objet, d.cle]), [["partenaire", "lic"], ["tarif", "permis"], ["tarif", "permis_de_peche"]]);
});
