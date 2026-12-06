// Les écrans qui notent un prix (06.12.2026, suite de la PR 482) : « 1.800 » y vaut mille huit cents, un texte illisible n'écrit rien et
// dit pourquoi. Sur la démo et le DOM minimal (aides-dom.mjs), noms et montants inventés.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { installerDom } from "./aides-dom.mjs";

const dom = installerDom();
globalThis.ResizeObserver ??= class {
  observe() {}
  disconnect() {}
};
globalThis.location.search = "?demo";
const E = await import("../src/gestion/js/etat.mjs");
await E.init();
const { lireMontant } = await import("../src/gestion/js/montant-calc.mjs");
const { montantDuChamp, montrerCompris, entreeMontant } = await import("../src/gestion/js/views/champ-montant.mjs");
const { h } = await import("../src/gestion/js/ui.mjs");
after(() => setTimeout(() => process.exit(process.exitCode || 0), 50).unref());

const { etat } = E;
const dans = async (slug) => {
  const e = etat.brut.entites.find((x) => x.slug === slug);
  if (etat.entiteId !== e.id) await E.changerEntite(e.id, { naviguer: false });
};
await dans("excursions");
beforeEach(() => document.body.replaceChildren());

const attendre = (ms = 40) => new Promise((r) => setTimeout(r, ms));
const $ = (s) => document.body.querySelector(s);
const taper = (champ, valeur) => {
  champ.value = valeur;
  champ.dispatchEvent(new Event("input", { bubbles: true }));
};
const changer = (champ, valeur) => {
  taper(champ, valeur);
  champ.dispatchEvent(new Event("change", { bubbles: true }));
};
const envoyer = async (champ) => {
  champ.closest("form").requestSubmit();
  await attendre();
};
const bouton = (texte, dans_ = document.body) => [...dans_.querySelectorAll("button")].find((b) => b.textContent.trim() === texte);
// Ce qui dit à la personne que le champ est refusé : la raison à l'envoi, ou la ligne sous le champ pendant la frappe.
const raisons = () => [...document.body.querySelectorAll(".erreur-champ"), ...document.body.querySelectorAll(".montant-compris.refus").filter((p) => !p.hidden)].map((e) => e.textContent).join(" ");
const champDeMontant = (c, quoi) => {
  assert.ok(c, `${quoi} : le champ existe`);
  assert.equal(c.getAttribute("type"), "text", `${quoi} : jamais type=number, il lisait 1.800 comme 1,8`);
  assert.equal(c.getAttribute("inputmode"), "decimal", quoi);
};

test("un montant signé : « -1.800 » vaut moins mille huit cents, seulement là où le signe est permis", () => {
  assert.deepEqual(lireMontant("-1.800", { signe: true }), { valeur: -1800 });
  assert.deepEqual(lireMontant("−12,50", { signe: true }), { valeur: -12.5 });
  assert.deepEqual(lireMontant("1.800", { signe: true }), { valeur: 1800 });
  assert.deepEqual(lireMontant("-0", { signe: true }), { valeur: 0 });
  assert.deepEqual(lireMontant("-", { signe: true }), { erreur: "illisible" }, "un signe seul n'est pas un champ vide : il ne se laisse pas passer");
  assert.deepEqual(lireMontant("--5", { signe: true }), { erreur: "negatif" });
  assert.deepEqual(lireMontant("-5"), { erreur: "negatif" });
});

test("à l'envoi : la valeur, null pour un champ vide, undefined et la raison pour un texte illisible", () => {
  const c = entreeMontant({ id: "essai-m" });
  document.body.append(h("div", { class: "champ" }, c));
  montrerCompris(c, "", lireMontant);
  assert.equal(montantDuChamp(c, lireMontant), null);
  taper(c, "1.800");
  assert.equal(montantDuChamp(c, lireMontant), 1800);
  assert.equal(raisons(), "");
  taper(c, "1.80.5");
  assert.equal(montantDuChamp(c, lireMontant), undefined);
  assert.match(raisons(), /Montant ambigu/);
  assert.equal(document.body.querySelectorAll(".montant-compris.refus").filter((p) => !p.hidden).length, 0, "une seule phrase sous le champ");
  // Une frappe inachevée le dit en clair, pas « ambigu ».
  taper(c, "250,");
  assert.equal(montantDuChamp(c, lireMontant), undefined);
  assert.match(raisons(), /Montant incomplet/);
  assert.doesNotMatch(raisons(), /ambigu/);
});

test("montant compris : un signe moins s'écrit, le début d'un groupe de milliers ne s'affiche pas en refus", () => {
  const c = entreeMontant({ id: "essai-s", "data-signe": true });
  document.body.append(h("div", { class: "champ" }, c));
  montrerCompris(c, "THB", lireMontant);
  taper(c, "-1.800");
  assert.match(c.closest(".champ").textContent, /Compris : - .*1.?800/);
  taper(c, "1 8");
  assert.equal(document.body.querySelectorAll(".montant-compris.refus").filter((p) => !p.hidden).length, 0, "« 1 8 » est le début de « 1 800 »");
  taper(c, "1 80");
  assert.equal(document.body.querySelectorAll(".montant-compris.refus").filter((p) => !p.hidden).length, 0);
  assert.equal(montantDuChamp(c, lireMontant), undefined, "mais à l'envoi, « 1 80 » est refusé");
  assert.match(raisons(), /ambigu/);
  taper(c, "1 800");
  assert.match(c.closest(".champ").textContent, /Compris : .*1.?800/);
});

test("catalogue : « 1.800 » enregistré 1800, un prix illisible n'écrit rien", async () => {
  const { catalogue } = await import("../src/gestion/js/views/catalogue.mjs");
  document.body.append(catalogue());
  bouton("Nouvelle entrée").click();
  await attendre();
  const prix = $("#k-prix");
  champDeMontant(prix, "catalogue");
  taper($("#k-lib"), "Entrée Exemple");
  const avant = etat.brut.catalogue.length;
  taper(prix, "1.80.5");
  await envoyer(prix);
  assert.match(raisons(), /Montant ambigu/);
  assert.equal(etat.brut.catalogue.length, avant);
  taper(prix, "1.800");
  assert.match(prix.closest(".champ").textContent, /Compris : .*1.?800/);
  await envoyer(prix);
  assert.equal(etat.brut.catalogue.at(-1).prix, 1800);
});

test("prestation d'un partenaire : prix, prix enfant et nets lus comme partout, rien d'écrit si l'un est illisible", async () => {
  const { formulairePrestation } = await import("../src/gestion/js/views/partenaires.mjs");
  const p = etat.db.partenaires.find((x) => x.actif !== false);
  const x = await E.inserer("prestations", { partenaire_id: p.id, famille: "excursion", groupe: "Exemple", libelle: "Sortie Exemple", libelle_en: "Example trip", prix_vente: 900, unite: "pp", actif: true, details: {} });
  let fini = false;
  document.body.append(formulairePrestation(x, () => (fini = true)));
  for (const id of ["x-prix", "x-prix-enf", "x-net", "x-net-enf", "x-thai-ad", "x-thai-enf"]) champDeMontant($(`#${id}`), id);
  taper($("#x-prix"), "1.800");
  taper($("#x-net"), "1.80.5");
  await envoyer($("#x-prix"));
  assert.match(raisons(), /Montant ambigu/);
  assert.equal(fini, false);
  assert.equal(etat.brut.prestations.find((y) => y.id === x.id).prix_vente, 900);
  taper($("#x-prix-enf"), "1,250");
  taper($("#x-net"), "1,200");
  taper($("#x-net-enf"), "12,50");
  await envoyer($("#x-prix"));
  assert.equal(fini, true);
  const lu = etat.brut.prestations.find((y) => y.id === x.id);
  assert.deepEqual([lu.prix_vente, lu.details.enfant], [1800, 1250]);
  const n = etat.brut.prestations_nets.find((y) => y.prestation_id === x.id);
  assert.deepEqual([n.net, n.net_enfant], [1200, 12.5]);
});

test("règle de commission d'un partenaire : un montant fixe lu comme un montant, un pourcentage gardé comme avant", async () => {
  const { fichePartenaire } = await import("../src/gestion/js/views/partenaires.mjs");
  const p = etat.db.partenaires.find((x) => x.actif !== false);
  const ouvrir = async () => {
    document.body.replaceChildren();
    document.body.append(await fichePartenaire(p.id));
    const section = [...document.body.querySelectorAll("section")].find((s) => /Paiement et coordonnées bancaires/.test(s.textContent));
    (bouton("Modifier", section) || bouton("Renseigner", section)).click();
    await attendre();
  };
  const regle = () => (etat.brut.partenaires_prives.find((y) => y.partenaire_id === p.id) || {}).commission_regle;
  await ouvrir();
  const valeur = $("#b-com-valeur");
  champDeMontant(valeur, "commission");
  const type = $("#b-com-type");
  type.value = "fixe_reservation";
  type.dispatchEvent(new Event("change", { bubbles: true }));
  taper(valeur, "1.80.5");
  const avant = JSON.stringify(regle() || null);
  await envoyer(valeur);
  assert.match(raisons(), /Montant ambigu/);
  assert.equal(JSON.stringify(regle() || null), avant);
  taper(valeur, "1,200");
  await envoyer(valeur);
  assert.deepEqual(regle(), { type: "fixe_reservation", valeur: 1200 });
  await ouvrir();
  const type2 = $("#b-com-type");
  type2.value = "pourcent_vente";
  type2.dispatchEvent(new Event("change", { bubbles: true }));
  assert.equal($("#b-com-valeur").value, "", "d'un montant à un pourcentage, le texte tapé ne change pas de sens : le champ se vide");
  for (const t of ["1e2", "0x10", "1500", "7,5,5"]) {
    taper($("#b-com-valeur"), t);
    await envoyer($("#b-com-valeur"));
    assert.match(raisons(), /Saisissez un nombre/, t);
    assert.deepEqual(regle(), { type: "fixe_reservation", valeur: 1200 }, `« ${t} » n'écrit rien`);
  }
  taper($("#b-com-valeur"), "7,5");
  await envoyer($("#b-com-valeur"));
  assert.deepEqual(regle(), { type: "pourcent_vente", valeur: 7.5 });
});

test("prestation : un tarif thaï masqué au texte illisible garde sa valeur d'ouverture", async () => {
  const { formulairePrestation } = await import("../src/gestion/js/views/partenaires.mjs");
  const p = etat.db.partenaires.find((x) => x.actif !== false);
  const x = await E.inserer("prestations", { partenaire_id: p.id, famille: "excursion", groupe: "Exemple", libelle: "Tarif thaï Exemple", libelle_en: "Thai rate example", prix_vente: 900, unite: "pp", actif: true, details: { thai_adulte: 300 } });
  document.body.append(formulairePrestation(x, () => {}));
  const thai = $("#x-thai-ad");
  taper(thai, "3.0.0");
  taper($("#x-lib"), "Tarif thaï modifié");
  await envoyer($("#x-prix"));
  const lu = etat.brut.prestations.find((y) => y.id === x.id);
  assert.equal(lu.libelle, "Tarif thaï modifié", "l'enregistrement a bien eu lieu : le champ masqué ne le bloque pas");
  assert.equal(lu.details.thai_adulte, 300);
});

test("trajet : prix et nets lus comme partout, rien d'écrit si l'un est illisible", async () => {
  const { vueTrajets } = await import("../src/gestion/js/views/trajets.mjs");
  const t = etat.db.trajets.find((x) => x.actif !== false);
  assert.ok(t, "la démo a un trajet");
  document.body.append(await vueTrajets());
  const ajouter = [...document.body.querySelectorAll("button")].find((b) => /Nouveau trajet/.test(b.textContent));
  ajouter.click();
  await attendre();
  for (const id of ["f-ad", "f-ch", "f-adn", "f-chn"]) champDeMontant($(`#${id}`), id);
  const avant = etat.brut.trajets.length;
  const compagnie = $("#f-ad").closest("form").querySelector("select");
  compagnie.value = t.partenaire_id;
  taper($("#f-ad"), "1.800");
  taper($("#f-adn"), "1.80.5");
  await envoyer($("#f-ad"));
  assert.match(raisons(), /Montant ambigu/);
  assert.equal(etat.brut.trajets.length, avant);
  taper($("#f-adn"), "1,200");
  taper($("#f-ch"), "1 250");
  taper($("#f-chn"), "12,50");
  await envoyer($("#f-ad"));
  const neuf = etat.brut.trajets.at(-1);
  assert.deepEqual([neuf.prix_adulte, neuf.prix_enfant], [1800, 1250]);
  const n = etat.brut.trajets_nets.find((y) => y.trajet_id === neuf.id);
  assert.deepEqual([n.net_adulte, n.net_enfant], [1200, 12.5]);
});

test("« Autre prestation » et prix d'une option : « 1.800 » ajouté 1800, un montant illisible n'ajoute rien", async () => {
  const { choisirPrestation } = await import("../src/gestion/js/views/choix-prestation.mjs");
  const p = etat.db.partenaires.find((x) => x.actif !== false);
  const parent = await E.inserer("prestations", { partenaire_id: p.id, famille: "excursion", groupe: "Exemple", libelle: "Grande sortie Exemple", libelle_en: "Big example trip", prix_vente: 1000, unite: "grp", actif: true, details: {} });
  await E.inserer("prestations", { partenaire_id: p.id, famille: "excursion", groupe: "Exemple", libelle: "Option Exemple", libelle_en: "Example option", prix_vente: 200, unite: "grp", actif: true, option_de: [parent.id], details: {} });
  const ajouts = [];
  choisirPrestation({ devise: "THB", onAjout: (l) => ajouts.push(l) });
  bouton("Autre prestation").click();
  const prix = $("#cp-l-prix");
  const net = $("#cp-l-net");
  champDeMontant(prix, "prix libre");
  champDeMontant(net, "net libre");
  taper($("#cp-l-nom"), "Prestation Exemple");
  taper(prix, "1.80.5");
  await envoyer(prix);
  assert.match(raisons(), /Montant ambigu/);
  assert.equal(ajouts.length, 0);
  taper(prix, "1.800");
  taper(net, "1.80.5");
  await envoyer(prix);
  assert.equal(ajouts.length, 0);
  taper(net, "1,200");
  await envoyer(prix);
  assert.deepEqual(ajouts.map((l) => [l[0].unite, l[0].net]), [[1800, 1200]]);
  assert.equal(prix.value, "", "le formulaire est vidé");
  assert.equal(prix.closest(".champ").querySelector(".montant-compris").hidden, true, "et la ligne « Compris » avec lui");

  bouton("Tarifs").click();
  const tete = [...document.body.querySelectorAll(".choix-tete")].find((b) => /Grande sortie Exemple/.test(b.textContent));
  tete.click();
  const option = $(".cp-option-prix");
  champDeMontant(option, "option");
  const ajouter = () => bouton("Ajouter", $(".choix.deplie"));
  taper(option, "1.80.5");
  ajouter().click();
  await attendre();
  assert.equal(ajouts.length, 1);
  assert.match(raisons(), /Montant ambigu/);
  taper(option, "1.500");
  ajouter().click();
  await attendre();
  assert.equal(ajouts.length, 2);
  assert.equal(ajouts[1].find((l) => l.option_de).unite, 1500);
});

test("net manquant (saisie rapide) : le montant compris s'affiche sous le champ", async () => {
  const { saisieRapideNet } = await import("../src/gestion/js/views/saisie-net.mjs");
  const dossier = E.resumes().find((r) => !r.dossier.annule).dossier;
  const p = etat.db.partenaires.find((x) => x.actif !== false);
  const r = await E.inserer("reservations", { dossier_id: dossier.id, ligne_id: "", libelle: "Sans net Exemple", partenaire_id: p.id, date_service: "2026-12-20", personnes: { adultes: 2, enfants: 0 }, statut: "confirme", montant_vente: 900, paye_sur_place: false, details: {} });
  const bloc = saisieRapideNet(etat.db.reservations.find((x) => x.id === r.id));
  document.body.append(bloc);
  const c = $(`#sr-net-${r.id}`);
  taper(c, "1.80.5");
  await envoyer(c);
  assert.match(bloc.textContent, /Montant ambigu/, "la raison précise, pas une phrase générique");
  assert.equal(etat.brut.reservations_nets.find((n) => n.reservation_id === r.id), undefined);
  taper(c, "1.800");
  assert.match(bloc.textContent, /Compris : .*1.?800/);
  await envoyer(c);
  assert.equal(etat.brut.reservations_nets.find((n) => n.reservation_id === r.id).net_prevu, 1800);
});

test("prix d'une option de réservation : le montant compris s'affiche, et suit une reprise de brouillon", async () => {
  const { blocOptionsReservation } = await import("../src/gestion/js/views/options-reservation.mjs");
  const vente = entreeMontant({ id: "essai-vente", value: 1200 });
  const r = { id: "", dossier_id: "", prestation_id: null, ligne_id: "", personnes: { adultes: 2 }, details: { options: [{ prestation_id: "p-exemple", libelle: "Option Exemple", prix: 200, qte: 1 }] } };
  const bloc = blocOptionsReservation(r, { vente });
  document.body.append(h("form", null, vente, bloc.noeud));
  const prix = bloc.noeud.querySelector("input[inputmode=decimal]");
  assert.match(bloc.noeud.textContent, /Compris : .*200/);
  taper(prix, "1.800");
  assert.match(bloc.noeud.textContent, /Compris : .*1.?800/);
  assert.equal(vente.value, "2800");
  // Une reprise de brouillon pose la valeur sans frappe : l'option la retient, sans compter une seconde fois dans « Vendu ».
  prix.value = "1.500";
  prix.dispatchEvent(new Event("valeur-posee"));
  assert.match(bloc.noeud.textContent, /Compris : .*1.?500/);
  assert.equal(vente.value, "2800");
  assert.equal(bloc.detailsOptions()[0].prix, 1500);
});

test("complément d'un devis (carte de l'Assistant) : « 1.800 » par enfant, un texte illisible refusé", async () => {
  await dans("excursions");
  const { blocDevis, donneesAvecDevis } = await import("../src/gestion/js/views/devis-carte.mjs");
  const ad = await E.inserer("prestations", { famille: "excursion", groupe: "Exemple", libelle: "Sortie adulte Exemple", libelle_en: "Adult example trip", prix_vente: 1000, unite: "ad", actif: true, details: {} });
  const donnees = { services: [{ offre: { genre: "prestation", id: ad.id }, texte: "Sortie", date: "2026-12-20", adultes: 2, enfants: 1 }], client: { nom: "Client Exemple" } };
  document.body.append(blocDevis(donnees, { id: "carte-montant" }));
  bouton("Calculer le devis").click();
  const champ = $(".devis-complement");
  champDeMontant(champ, "complément");
  taper(champ, "1.80.5");
  bouton("Ajouter au prix").click();
  assert.match(raisons(), /Montant ambigu/);
  taper($(".devis-complement"), "1.800");
  bouton("Ajouter au prix").click();
  assert.match(document.body.textContent, /3.?800/);
  assert.ok(donneesAvecDevis("carte-montant", donnees));
});

test("demande du site, « Modifier » : « 1.800 » repart 1800, un texte illisible n'avance pas", async () => {
  const { ouvrirModifier } = await import("../src/gestion/js/views/demandes-site-modifier.mjs");
  const recus = [];
  const d = { id: "d-exemple", ref: "REF-EXEMPLE", date_service: "2026-12-20", heure: "09:00", option_titre: "Option Exemple", produit_id: "", total_estime: 900, devise: "THB", adultes: 2, enfants: 0 };
  ouvrirModifier(d, (_, modifs) => recus.push(modifs), "THB", "THB 900");
  const prix = $(".dsite-modifier input[inputmode=decimal]");
  champDeMontant(prix, "demande du site");
  taper(prix, "1.80.5");
  bouton("Continuer vers la réservation").click();
  assert.equal(recus.length, 0);
  assert.match(raisons(), /Montant ambigu/);
  taper(prix, "1.800");
  bouton("Continuer vers la réservation").click();
  assert.equal(recus.length, 1);
  assert.equal(recus[0].prix, 1800);
  const liste = fs.readFileSync(new URL("../src/gestion/js/views/demandes-site.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(liste, /^import .*demandes-site-modifier/m, "la fenêtre « Modifier » ne pèse pas sur l'accueil");
  assert.match(liste, /const \{ ouvrirModifier: fenetre \} = await import\("\.\/demande\.mjs"\);/);
});

test("écran thaï du chauffeur : « 12,50 » vaut douze et demi, jamais 1250", async () => {
  const { lireMontant: lu } = await import("../src/gestion/js/courses-partenaire-calc.mjs");
  assert.equal(lu("12,50"), 12.5);
  assert.equal(lu("1.800"), 1800);
  assert.equal(lu("1,800 บาท"), 1800);
  assert.equal(lu("฿300"), 300);
  assert.equal(lu(""), null);
  assert.equal(lu("฿"), null);
  for (const x of ["1.80.5", "abc", "-5"]) assert.equal(lu(x), undefined, x);
});

test("écran thaï du chauffeur : le montant compris s'écrit en chiffres pendant la frappe, un texte illisible le dit en thaï", async () => {
  const { vueCoursesPartenaire } = await import("../src/gestion/js/views/courses-partenaire.mjs");
  const { T, montantTh } = await import("../src/gestion/js/courses-partenaire-calc.mjs");
  const course = { id: "c-exemple", date_service: "2026-12-20", heure: "10:00", client: "Client Exemple", pickup: "Resort Exemple", dropoff: "Pier Exemple", prix: 5000, commission: null, commission_payee: null, reglee: false, par_moi: false, modifiable: true, adultes: 2, details: {} };
  const notees = [];
  const avant = [etat.store.partenaireCourses, etat.store.partenaireSaisirCommission];
  etat.store.partenaireCourses = async () => [structuredClone(course)];
  etat.store.partenaireSaisirCommission = async (id, m) => void notees.push([id, m]);
  try {
    document.body.append(vueCoursesPartenaire({ acces: { partenaire: "Partenaire Exemple", entreprise: "Agence Exemple", devise: "THB" } }));
    await attendre();
    const champ = $("#cp-c-exemple");
    champDeMontant(champ, "commission du chauffeur");
    taper(champ, "12,50");
    assert.equal($(".cp-compris").textContent, `= ${montantTh(12.5)}`);
    taper(champ, "abc");
    assert.equal($(".cp-compris").textContent, T.erreur_montant);
    taper(champ, "1.80.5");
    assert.equal($(".cp-compris").textContent, T.erreur_ambigu, "des chiffres, mais à lire de deux façons : une phrase à lui");
    taper(champ, "1.200");
    assert.equal($(".cp-compris").textContent, `= ${montantTh(1200)}`);
    await envoyer(champ);
    assert.deepEqual(notees, [["c-exemple", 1200]]);
  } finally {
    [etat.store.partenaireCourses, etat.store.partenaireSaisirCommission] = avant;
  }
});

test("éditeur de facture : prix, total et montant reçu lus comme partout, un texte illisible ne touche pas à l'enregistré", async () => {
  await dans("excursions");
  const { editeur } = await import("../src/gestion/js/views/editeur.mjs");
  const dossier = E.resumes().find((r) => !r.dossier.annule).dossier;
  const doc = await E.inserer("documents", { dossier_id: dossier.id, type: "facture", date_emission: "2026-12-06", contenu: { colonnes: "detail", devise: "THB", lignes: [{ id: "lx", kind: "ligne", libelle: "Ligne Exemple", unite: 900, qte: 2, montant: null, libre: true, net: null }], equivalents: { actif: false, lignes: [] }, langue: "" } });
  document.body.append(await editeur(doc.id));
  const u = $("#llx-u");
  const m = $("#llx-m");
  const net = $("#llx-net");
  champDeMontant(u, "prix unitaire");
  champDeMontant(m, "total fixe");
  champDeMontant(net, "net de ligne");
  const ligne = () => etat.brut.documents.find((x) => x.id === doc.id).contenu.lignes[0];
  const total = () => $(".total-edition").textContent.replace(/[^\d]/g, "");
  u.dispatchEvent(new Event("focus"));
  taper(u, "1.800");
  assert.match(u.closest(".champ").textContent, /Compris : .*1.?800/);
  assert.match(total(), /^3600/, "2 fois 1800");
  // « 0.800 » passe par « 0.8 » en cours de frappe : refusé au bout, le prix d'avant revient.
  u.dispatchEvent(new Event("focus"));
  for (const t of ["0", "0.", "0.8", "0.80", "0.800"]) taper(u, t);
  assert.match(raisons(), /Montant ambigu/);
  assert.match(total(), /^3600/, "le prix d'avant est gardé");
  // Un document avec un montant refusé à l'écran ne part pas.
  bouton("Envoyer").click();
  await attendre();
  assert.equal(document.body.querySelectorAll(".modal").length, 0, "aucune fenêtre d'envoi");
  assert.equal(document.activeElement, u, "le champ refusé reprend le focus");
  // Un texte qui finit sur un séparateur n'écrit rien et ne dit rien en frappe : l'envoi le voit quand même.
  $("#llx-q").focus();
  taper(u, "1200,");
  bouton("Envoyer").click();
  await attendre();
  assert.equal(document.body.querySelectorAll(".modal").length, 0);
  assert.equal(document.activeElement, u);
  assert.match(raisons(), /incomplet/, "et la raison se lit sous le champ, pas seulement dans le message");
  // Un signe seul n'est ni écrit ni accepté : le prix d'avant reste en base, l'envoi s'arrête.
  taper(u, "-");
  bouton("Envoyer").click();
  await attendre();
  assert.equal(document.body.querySelectorAll(".modal").length, 0);
  assert.equal(document.activeElement, u);
  taper(u, "-500");
  assert.match(total(), /^1000/, "une ligne négative reste possible (avoir)");
  taper(u, "1,800");
  net.dispatchEvent(new Event("focus"));
  taper(net, "1.200");
  assert.match(net.closest(".champ").textContent, /Compris : .*1.?200/);
  const manuel = $("#d-recu-manuel");
  manuel.checked = true;
  manuel.dispatchEvent(new Event("change", { bubbles: true }));
  const recu = $("#d-recu");
  champDeMontant(recu, "montant reçu");
  recu.dispatchEvent(new Event("focus"));
  taper(recu, "1.500");
  assert.match(recu.closest(".champ").textContent, /Compris : .*1.?500/);
  // L'enregistrement automatique : on attend qu'il parte.
  for (let i = 0; i < 60 && ligne().unite !== 1800; i++) await attendre(100);
  assert.equal(ligne().unite, 1800);
  assert.equal(ligne().net, 1200);
  assert.equal(etat.brut.documents.find((x) => x.id === doc.id).contenu.montant_recu, 1500);
});
