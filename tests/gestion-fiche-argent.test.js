// tests/gestion-fiche-argent.test.js : refonte de la fiche dossier, partie calculs (06.12.2026). Annuler plusieurs services en une fenêtre (D3), rétablir (D4),
// facture à renvoyer (D5), garder le reste (D2), paiement en autre devise (D10). Une matrice de cas par propriété, pas un essai par cas. Noms et montants inventés.
import { test } from "node:test";
import assert from "node:assert/strict";
import { casesParDefaut, apercuAnnulation, retraitFacture, lignesRemises, messageAnnulation, servicesActifs, servicesAnnules, estPasse } from "../src/gestion/js/annulation-calc.mjs";
import { actionSuivante, factureARenvoyer } from "../src/gestion/js/dossier-resume-calc.mjs";
import { imputationDossier } from "../src/gestion/js/operations-calc.mjs";
import { aFaire, totalDossier } from "../src/gestion/js/calc.mjs";
import { etatEnvoi, empreinteDocument } from "../src/gestion/js/documents-calc.mjs";
import { devisePaiement } from "../src/gestion/js/paiement-devise-calc.mjs";

const AJD = "2026-12-06";
// Trois services : un passé (1000), deux à venir (2000 et 3000). Une facture de trois lignes.
const lignes = () => [
  { id: "L1", kind: "ligne", libelle: "Service 1", qte: 1, unite: 1000, date_service: "2026-12-03", net: 800 },
  { id: "L2", kind: "ligne", libelle: "Service 2", qte: 1, unite: 2000, date_service: "2026-12-08" },
  { id: "L3", kind: "ligne", libelle: "Service 3", qte: 1, unite: 3000, date_service: "2026-12-10" },
];
const reservations = (surPlace = []) => ["L1", "L2", "L3"].map((l, i) => ({ id: `r${i + 1}`, dossier_id: "d1", ligne_id: l, statut: "confirme", libelle: `Service ${i + 1}`, date_service: ["2026-12-03", "2026-12-08", "2026-12-10"][i], montant_vente: [1000, 2000, 3000][i], paye_sur_place: surPlace.includes(i), details: { lignes_ids: [l] } }));
const facture = (envoyee = false) => ({ id: "f1", dossier_id: "d1", type: "facture", envoye_le: envoyee ? "2026-12-01" : null, contenu: { devise: "THB", lignes: lignes() } });
const devis = () => ({ id: "q1", dossier_id: "d1", type: "devis", envoye_le: "2026-11-20", contenu: { devise: "THB", lignes: lignes() } });
const ap = (ids, o = {}) => apercuAnnulation({ dossier: { id: "d1" }, documents: [facture(o.envoyee)], reservations: reservations(o.surPlace), ids: new Set(ids), retirer: o.retirer !== false, recu: o.recu ?? 0, garde: o.garde ?? 0 });

test("cases cochées d'office : un service passé ne l'est que si c'est celui qu'on a ouvert ou le seul", () => {
  const rs = reservations();
  assert.deepEqual([...casesParDefaut({ services: rs, aujourdhui: AJD })].sort(), ["r2", "r3"], "plusieurs services : les passés ne sont pas cochés");
  assert.deepEqual([...casesParDefaut({ services: rs, cible: "r1", aujourdhui: AJD })], ["r1"], "ouvert depuis un service passé : celui-là seul");
  assert.deepEqual([...casesParDefaut({ services: [rs[0]], aujourdhui: AJD })], ["r1"], "un seul service, même passé : coché");
  assert.deepEqual([...casesParDefaut({ services: [rs[0], { ...rs[1], date_service: "2026-12-04" }], aujourdhui: AJD })], [], "tous passés : rien n'est coché d'office");
  assert.deepEqual([...casesParDefaut({ services: rs, cible: "inconnu", aujourdhui: AJD })].sort(), ["r2", "r3"], "une cible qui n'existe plus est ignorée");
  assert.equal(estPasse({ date_service: AJD, heure_pickup: "08:00" }, { aujourdhui: AJD, heure: "10:00" }), true, "aujourd'hui, l'heure est écoulée");
  assert.equal(estPasse({ date_service: AJD, heure_pickup: "18:00" }, { aujourdhui: AJD, heure: "10:00" }), false, "aujourd'hui, pas encore");
  assert.equal(estPasse({ date_service: "", heure_pickup: "08:00" }, { aujourdhui: AJD }), false, "date à fixer : jamais passé");
});

test("liste des services : actifs par date, annulés du plus récent au plus ancien", () => {
  const rs = reservations();
  rs[0].statut = "annule"; rs[0].details.annule_le = "2026-12-01T10:00:00Z";
  rs[1].statut = "annule"; rs[1].details.annule_le = "2026-12-05T10:00:00Z";
  assert.deepEqual(servicesActifs(rs, "d1").map((r) => r.id), ["r3"]);
  assert.deepEqual(servicesAnnules(rs, "d1").map((r) => r.id), ["r2", "r1"]);
  assert.deepEqual(servicesActifs(rs, "autre"), [], "un autre dossier");
});

test("matrice d'aperçu : nouveau total, reste à payer et somme à rembourser, selon le reçu et les services annulés", () => {
  // total 6000 ; chaque combinaison de services annulés (retrait de la facture) × reçu inférieur, égal ou supérieur au nouveau total.
  const totaux = { r1: 1000, r2: 2000, r3: 3000 };
  const combos = [["r1"], ["r2"], ["r3"], ["r1", "r2"], ["r1", "r3"], ["r2", "r3"], ["r1", "r2", "r3"]];
  for (const ids of combos) {
    const nouveau = 6000 - ids.reduce((s, i) => s + totaux[i], 0);
    for (const recu of [0, nouveau - 1, nouveau, nouveau + 500, 6000, 9000]) {
      if (recu < 0) continue;
      const a = ap(ids, { recu });
      const cas = `${ids.join("+")} reçu ${recu}`;
      assert.equal(a.totalAvant, 6000, `${cas} : total d'avant`);
      assert.equal(a.total, nouveau, `${cas} : nouveau total`);
      assert.equal(a.reste, Math.max(0, nouveau - recu), `${cas} : reste à payer`);
      assert.equal(a.restent, 3 - ids.length, `${cas} : services qui restent`);
      assert.equal(a.dossierAnnule, ids.length === 3, `${cas} : le dossier est annulé quand plus rien ne reste`);
      // À rendre : tout ce qui dépasse le nouveau total (une annulation est en cours : jamais un simple trop-perçu).
      assert.equal(a.aRembourser, Math.max(0, recu - nouveau), `${cas} : à rembourser`);
      assert.ok(a.reste === 0 || a.aRembourser === 0, `${cas} : jamais un reste ET un remboursement`);
    }
  }
});

test("dossier annulé : plus rien à payer, même quand la facture est restée telle quelle ; dossier sans service : l'annulation du dossier seul", () => {
  const tout = ap(["r1", "r2", "r3"], { retirer: false, recu: 2000 });
  assert.equal(tout.dossierAnnule, true);
  assert.equal(tout.reste, 0, "annulé : sort de « À encaisser »");
  assert.equal(tout.total, 6000, "la facture n'a pas bougé");
  assert.equal(tout.aRembourser, 0, "comme la base : ce qui dépasse le total de la facture seulement");
  const seul = apercuAnnulation({ dossier: { id: "d9" }, documents: [{ id: "f", dossier_id: "d9", type: "devis", contenu: { lignes: [{ id: "x", kind: "ligne", qte: 1, unite: 1500 }] } }], reservations: [], ids: [], retirer: false, recu: 600, annulerDossier: true });
  assert.deepEqual([seul.dossierAnnule, seul.reste, seul.aRembourser, seul.total], [true, 0, 0, 1500]);
  const dejaAnnule = apercuAnnulation({ dossier: { id: "d1", annule: true }, documents: [facture()], reservations: reservations(), ids: ["r2"], retirer: true, recu: 0 });
  assert.equal(dejaAnnule.reste, 0);
});

test("sans retrait de la facture : le total ne bouge pas, rien à rendre tant que le reçu ne dépasse pas", () => {
  const a = ap(["r2"], { retirer: false, recu: 2500 });
  assert.equal(a.total, 6000);
  assert.equal(a.aRembourser, 0, "le client a payé moins que le total gardé : rien à rendre");
  assert.equal(a.reste, 3500);
  assert.equal(a.changements.length, 0);
  assert.equal(a.facture.renvoyer, false, "facture inchangée : rien à renvoyer");
});

test("facture jamais envoyée ou envoyée : seule une facture partie puis changée est à renvoyer", () => {
  assert.equal(ap(["r2"], { envoyee: false }).facture.renvoyer, false);
  assert.equal(ap(["r2"], { envoyee: true }).facture.renvoyer, true);
  assert.equal(ap(["r2"], { envoyee: true }).facture.envoyee, true);
  assert.equal(ap(["r2"], { envoyee: true, retirer: false }).facture.renvoyer, false, "envoyée mais gardée telle quelle : rien à renvoyer");
});

test("garder le reste : le montant gardé sort de la somme à rendre, jamais du reçu", () => {
  assert.equal(ap(["r3"], { recu: 5000 }).aRembourser, 2000);
  assert.equal(ap(["r3"], { recu: 5000, garde: 500 }).aRembourser, 1500);
  assert.equal(ap(["r3"], { recu: 5000, garde: 2000 }).aRembourser, 0);
  assert.equal(ap(["r3"], { recu: 5000, garde: 9999 }).aRembourser, 0, "jamais négatif");
  const imp = imputationDossier({ total: 3000, recu: 5000, reservations: [{ id: "x", statut: "annule" }], garde: 700 });
  assert.equal(imp.a_rembourser, 1300);
  assert.equal(imputationDossier({ total: 3000, recu: 5000, reservations: [{ id: "x", statut: "confirme" }], garde: 700 }).trop_percu, 1300, "un trop-perçu se garde aussi");
  assert.equal(imputationDossier({ total: 3000, recu: 5000, reservations: [] }).trop_percu, 2000, "sans garde, comme avant");
});

test("services payés sur place : l'acompte reçu leur est imputé, ce qui dépasse seul est à rendre", () => {
  // Le service 2 (2000) est payé sur place : le total chez nous est celui des deux autres (4000) ; le reste du reçu va au service 2.
  const rs = reservations([1]);
  const docs = [{ ...facture(), contenu: { devise: "THB", lignes: lignes().map((l) => (l.id === "L2" ? { ...l, paye_sur_place: true } : l)) } }];
  const a = apercuAnnulation({ dossier: { id: "d1" }, documents: docs, reservations: rs, ids: new Set(["r3"]), retirer: true, recu: 5000 });
  assert.equal(a.total, 1000, "chez nous : le service 1 seul");
  assert.equal(a.aRembourser, 2000, "5000 reçus : 1000 chez nous, 2000 imputés au service sur place, 2000 à rendre");
});

test("retrait de la facture : les lignes retirées gardent leur place et perdent leur net ; le devis n'est pas touché", () => {
  const r = retraitFacture([facture(), devis()], reservations().slice(0, 1));
  assert.equal(r.changements.length, 1, "seule la facture change (le devis garde ce que le client a accepté)");
  assert.equal(r.changements[0].doc.id, "f1");
  assert.deepEqual(r.changements[0].suite.lignes.map((l) => l.id), ["L2", "L3"]);
  const l1 = r.lignes.r1.f1[0];
  assert.equal(l1.id, "L1");
  assert.equal("net" in l1, false, "le net ne part jamais avec la ligne gardée dans la réservation");
  assert.equal(l1._rang, 0);
  assert.equal(l1._apres, null);
  const r3 = retraitFacture([facture()], reservations().slice(2));
  assert.equal(r3.lignes.r3.f1[0]._apres, "L2");
  // Un document par document : la facture et sa copie locale gardent chacune leurs lignes.
  const locale = { ...facture(), id: "fl1", type: "facture_locale" };
  const deux = retraitFacture([facture(), locale], reservations().slice(0, 1));
  assert.deepEqual(Object.keys(deux.lignes.r1).sort(), ["f1", "fl1"]);
  assert.equal(deux.changements.length, 2);
  assert.equal("net" in retraitFacture([facture()], reservations().slice(0, 1), { garderNets: true }).lignes.r1.f1[0], true, "la démo garde le net avec la ligne");
  assert.equal(retraitFacture([facture()], [{ id: "x", ligne_id: "ABSENTE", details: {} }]).changements.length, 0, "un service sans ligne sur la facture : rien à retirer");
});

test("rétablir : les lignes reviennent à leur place, sans doublon, sans les marques de place", () => {
  const rs = reservations();
  const r = retraitFacture([facture()], [rs[0], rs[2]]);
  const apres = r.changements[0].suite;
  const gardees = [{ id: "r1", lignes: r.lignes.r1.f1 }, { id: "r3", lignes: r.lignes.r3.f1 }];
  const t = lignesRemises(apres, gardees);
  assert.deepEqual(t.contenu.lignes.map((l) => l.id), ["L1", "L2", "L3"], "l'ordre d'origine est retrouvé");
  assert.equal(t.ajoutees, 2);
  assert.ok(t.contenu.lignes.every((l) => !("_rang" in l) && !("_apres" in l) && !("_avant" in l)), "aucune marque de place sur la facture");
  assert.deepEqual(t.contenu.lignes.map((l) => l.unite), [1000, 2000, 3000]);
  // Une seule ligne remise, l'autre service reste annulé.
  assert.deepEqual(lignesRemises(apres, [gardees[1]]).contenu.lignes.map((l) => l.id), ["L2", "L3"]);
  // Rétablir deux fois : rien n'est doublé.
  assert.equal(lignesRemises(t.contenu, gardees).ajoutees, 0);
  // La ligne qui la précédait a été retirée à son tour : la ligne revient à son rang.
  assert.deepEqual(lignesRemises({ lignes: [{ id: "Z" }] }, [{ id: "r", lignes: [{ id: "L9", _rang: 0, _apres: "ABSENTE" }] }]).contenu.lignes.map((l) => l.id), ["L9", "Z"], "précédente introuvable : à son rang d'origine, pas à la fin");
  // Facture [A, S1, S2, T] : S1 et S2 annulés ensemble, S2 rétabli seul puis S1 : chacun retrouve sa place.
  const quatre = { lignes: ["A", "S1", "S2", "T"].map((id) => ({ id, kind: "ligne", qte: 1, unite: 1 })) };
  const rs4 = ["S1", "S2"].map((id) => ({ id: `r-${id}`, ligne_id: id, details: { lignes_ids: [id] } }));
  const retire = retraitFacture([{ id: "f", type: "facture", contenu: quatre }], rs4);
  const sans = retire.changements[0].suite;
  assert.deepEqual(lignesRemises(sans, [{ id: "r-S2", lignes: retire.lignes["r-S2"].f }]).contenu.lignes.map((l) => l.id), ["A", "S2", "T"], "S2 seul : devant T, pas à la fin");
  const apresS2 = lignesRemises(sans, [{ id: "r-S2", lignes: retire.lignes["r-S2"].f }]).contenu;
  assert.deepEqual(lignesRemises(apresS2, [{ id: "r-S1", lignes: retire.lignes["r-S1"].f }]).contenu.lignes.map((l) => l.id), ["A", "S1", "S2", "T"], "puis S1 : l'ordre d'origine");
  assert.deepEqual(lignesRemises({ lignes: [{ id: "Z" }] }, [{ id: "r", lignes: [{ id: "L9", _rang: 0, _apres: null }] }]).contenu.lignes.map((l) => l.id), ["L9", "Z"], "première ligne : en tête");
  assert.equal(lignesRemises({ lignes: [] }, []).ajoutees, 0);
});

test("message au client : anglais sans signature en excursions et en taxi, français pour l'agence", () => {
  const en = messageAnnulation({ langue: "en", prenom: "Alex", services: [{ libelle: "Longtail tour", date: "8 Dec" }, { libelle: "Transfer", date: "10 Dec" }], facture: true, aRembourser: 500, montant: "THB 500", entreprise: "Secret Travel & Tour" });
  assert.match(en, /^Hello Alex,/);
  assert.match(en, /Longtail tour on 8 Dec and Transfer on 10 Dec has been cancelled/);
  assert.match(en, /We will refund THB 500\./);
  assert.match(en, /updated invoice will follow: it replaces the previous one/, "aucune pièce jointe promise : le texte part seul par WhatsApp");
  assert.match(en, /Secret Travel & Tour$/, "ici l'entreprise est donnée : l'agence signe dans sa langue");
  const enSans = messageAnnulation({ langue: "en", prenom: "Alex", services: [{ libelle: "Transfer" }] });
  assert.doesNotMatch(enSans, /Secret Travel|Travel & Tour/, "excursions et taxi : pas de signature (l'écran ne donne pas l'entreprise)");
  assert.doesNotMatch(en, /\p{Emoji_Presentation}/u, "pas d'emoji");
  const fr = messageAnnulation({ langue: "fr", prenom: "Claire", services: [{ libelle: "Séjour Krabi" }], aRembourser: 0, entreprise: "Zwald Travel Planner" });
  assert.match(fr, /^Bonjour Claire,/);
  assert.match(fr, /Je vous confirme l'annulation de Séjour Krabi\./);
  assert.doesNotMatch(fr, /rembours/, "rien à rendre : pas de phrase de remboursement");
  assert.match(messageAnnulation({ langue: "fr", services: [{ libelle: "A" }], aRembourser: 1500, montant: "THB 1 500" }), /Je vous rembourse THB 1 500\./, "le montant à rendre, pas celui déjà versé");
  assert.match(fr, /Zwald Travel Planner$/);
  assert.doesNotMatch(fr, / — | – |, et /, "règles d'écriture : ni tiret d'incise ni virgule avant « et »");
  assert.match(messageAnnulation({ langue: "fr", services: [{ libelle: "A" }, { libelle: "B" }, { libelle: "C" }] }), /A, B et C/);
  assert.match(messageAnnulation({ langue: "en", services: [{ libelle: "A" }] }), /^Hello,/, "sans prénom");
});

test("facture à renvoyer : envoyée, puis modifiée depuis", () => {
  const f = facture(true);
  const envoyee = { ...f, contenu: { ...f.contenu, envois: [{ le: "2026-12-01", empreinte: empreinteDocument(f) }] } };
  assert.equal(etatEnvoi(envoyee).modifie, false);
  assert.equal(factureARenvoyer([envoyee], etatEnvoi), null, "envoyée et inchangée");
  const changee = { ...envoyee, contenu: { ...envoyee.contenu, lignes: envoyee.contenu.lignes.slice(1) } };
  assert.equal(etatEnvoi(changee).modifie, true);
  assert.equal(factureARenvoyer([changee], etatEnvoi).id, "f1");
  assert.equal(factureARenvoyer([{ ...changee, envoye_le: null }], etatEnvoi), null, "jamais envoyée : à envoyer, pas à renvoyer");
  assert.equal(factureARenvoyer([{ ...changee, type: "devis" }], etatEnvoi), null, "un devis ne compte pas");
});

test("prochaine étape : la facture à renvoyer passe avant le paiement, derrière ce qui n'est pas encore parti", () => {
  const base = { statut: "acompte", accepte: true, facture: true, reste: 1000, droit: { docs: true, paiements: true, finances: true, dossiers: true } };
  assert.deepEqual(actionSuivante({ ...base, aRenvoyer: { type: "facture" } }), { cle: "renvoyer", type: "facture" }, "agence");
  assert.deepEqual(actionSuivante({ ...base, aRenvoyer: { type: "facture" }, excursions: true }), { cle: "renvoyer", type: "facture" }, "excursions");
  assert.deepEqual(actionSuivante({ ...base, aEnvoyer: { type: "devis" }, aRenvoyer: { type: "facture" } }), { cle: "envoyer", type: "devis" }, "un document jamais parti d'abord");
  assert.equal(actionSuivante({ ...base, aRenvoyer: { type: "facture" }, excursions: true, taxi: true })?.cle, undefined, "taxi n'a pas de facture : jamais de renvoi");
  assert.equal(actionSuivante({ ...base, aRenvoyer: { type: "facture" }, droit: { ...base.droit, docs: false } })?.cle, "paiement", "sans le droit des documents : on passe au paiement");
  assert.equal(actionSuivante({ ...base, aRenvoyer: { type: "facture" }, annule: true }), null, "dossier annulé : aucune étape");
  assert.equal(actionSuivante(base).cle, "paiement", "sans facture à renvoyer, comme avant");
  const voucher = { reservation: { statut: "confirme", details: {} }, envoi: null };
  assert.equal(actionSuivante({ ...base, excursions: true, vouchers: [voucher], aRenvoyer: { type: "facture" } }).cle, "voucher", "excursions : le voucher d'abord");
});

test("À faire : « à rembourser » et « facture à renvoyer » seulement pour l'écran qui les demande", () => {
  const regl = { conditions: { delai_jours: 7, acompte_pct: 30, relance_jours: 7, solde_jours: 30, jours_relance: 7, jours_solde: 30 } };
  const r = (statut, extra = {}) => ({ dossier: { id: "d1", ...extra.dossier }, statut, total: 3000, recu: 5000, reste: 0, pct: 30, devise: "THB", devisEnvoyeLe: null });
  const annule = r("annule", { dossier: { a_rembourser: 2000 } });
  assert.deepEqual(aFaire([annule], AJD, regl).map((i) => i.type), [], "écran actuel : un dossier annulé n'est pas listé");
  assert.deepEqual(aFaire([annule], AJD, regl, { fiche: true }).map((i) => i.type), ["a_rembourser"]);
  const garde = r("annule", { dossier: { a_rembourser: 0 } });
  assert.deepEqual(aFaire([garde], AJD, regl, { fiche: true }), [], "le reste gardé a fermé l'alerte");
  const f = { ...facture(true), dossier_id: "d1" };
  const types = aFaire([r("solde", { dossier: {} })], AJD, regl, { fiche: true, facturesARenvoyer: [f] }).map((i) => i.type);
  assert.ok(types.includes("facture_a_renvoyer"));
  assert.equal(aFaire([r("solde")], AJD, regl, { facturesARenvoyer: [f] }).some((i) => i.type === "facture_a_renvoyer"), false, "éteint par défaut");
  assert.equal(aFaire([r("solde", { dossier: { garde: 2000 } })], AJD, regl).some((i) => i.type === "trop_percu"), false, "trop-perçu entièrement gardé : plus d'alerte");
  assert.equal(aFaire([r("solde", { dossier: { garde: 500 } })], AJD, regl).some((i) => i.type === "trop_percu"), true, "gardé en partie : l'alerte reste");
});

test("paiement en autre devise : rien de prérempli, montant d'origine et équivalent obligatoires", () => {
  const ok = devisePaiement({ devise: "EUR", origine: "100", montant: "3800", devisePrincipale: "THB" });
  assert.deepEqual({ erreur: ok.erreur, origine: ok.origine, montant: ok.montant }, { erreur: null, origine: 100, montant: 3800 });
  assert.equal(devisePaiement({ devise: "EUR", origine: "", montant: "3800", devisePrincipale: "THB" }).erreur, "origine");
  assert.equal(devisePaiement({ devise: "EUR", origine: "100", montant: "", devisePrincipale: "THB" }).erreur, "equivalent");
  assert.equal(devisePaiement({ devise: "EUR", origine: "abc", montant: "3800", devisePrincipale: "THB" }).erreur, "origine");
  assert.equal(devisePaiement({ devise: "", origine: "100", montant: "3800", devisePrincipale: "THB" }).erreur, "devise", "un montant d'origine sans devise");
  assert.equal(devisePaiement({ devise: "THB", origine: "100", montant: "100", devisePrincipale: "THB" }).erreur, "meme_devise", "la devise d'origine est celle du dossier : pas une autre devise");
  const sans = devisePaiement({ devise: "", origine: "", montant: "3800", devisePrincipale: "THB" });
  assert.deepEqual({ erreur: sans.erreur, origine: sans.origine, montant: sans.montant }, { erreur: null, origine: null, montant: 3800 }, "paiement ordinaire : comme avant");
  const milliers = devisePaiement({ devise: "EUR", origine: "1,800", montant: "68 000", devisePrincipale: "THB" });
  assert.deepEqual({ erreur: milliers.erreur, origine: milliers.origine, montant: milliers.montant }, { erreur: null, origine: 1800, montant: 68000 }, "« 1,800 » est mille huit cents (règle commune lireMontant), jamais 1,8");
  assert.equal(devisePaiement({ devise: "EUR", origine: "12.5", montant: "0", devisePrincipale: "THB" }).erreur, "equivalent", "équivalent à zéro : refusé");
  assert.equal(devisePaiement({ devise: "", origine: "", montant: "", devisePrincipale: "THB" }).erreur, "montant", "paiement ordinaire sans montant : refusé");
});

test("totalDossier suit la facture : trois lignes, 6000", () => {
  assert.equal(totalDossier([facture()]), 6000);
});
