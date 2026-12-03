import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { cibleAgence, aEmettre, initiales, libelleFacture, formaterNumero, contenuDepuisFacture, filtrerFactures, aPreparer } from "../src/gestion/js/fiduciaire-calc.mjs";

// Ce qui revient à l'agence : la commission reçue (service payé sur place) ou la marge (service payé chez nous).
const surPlace = (extra = {}) => ({ statut: "confirme", paye_sur_place: true, montant_vente: 3000, date_service: "2026-11-10", ...extra });
const chezNous = (extra = {}) => ({ statut: "confirme", paye_sur_place: false, montant_vente: 3000, date_service: "2026-11-10", ...extra });

test("sur place : la commission reçue, datée du jour de réception", () => {
  const c = cibleAgence(surPlace(), { commission_prevue: 300, commission_recue: 300, commission_recue_le: "2026-11-12" });
  assert.equal(c.cas, "sur_place");
  assert.equal(c.cible, 300);
  assert.equal(c.date, "2026-11-12");
  assert.equal(c.pret, true);
  assert.deepEqual(c.manque, []);
});

test("sur place : rien n'est facturé tant que la commission n'est pas reçue", () => {
  for (const net of [null, {}, { commission_prevue: 300 }, { commission_prevue: 300, commission_recue: 0, commission_recue_le: "2026-11-12" }]) {
    const c = cibleAgence(surPlace(), net);
    assert.equal(c.pret, false, JSON.stringify(net));
    assert.equal(c.cible, 0);
    assert.ok(c.manque.length > 0);
  }
  const sansDate = cibleAgence(surPlace(), { commission_recue: 300 });
  assert.equal(sansDate.pret, false, "une commission reçue sans date de réception ne se date pas");
  assert.deepEqual(sansDate.manque, ["date_reception"]);
});

test("chez nous : la marge, ce que le client a payé moins le net payé au prestataire", () => {
  const c = cibleAgence(chezNous(), { net_prevu: 2400, net_paye: 2500, paye_le: "2026-11-09" }, { regle: true, date: "2026-11-08" });
  assert.equal(c.cas, "chez_nous");
  assert.equal(c.cible, 500, "3000 payés par le client moins 2500 versés au prestataire");
  assert.equal(c.date, "2026-11-09", "le plus tardif des deux : le prestataire est payé après le client");
  assert.equal(c.pret, true);
  const inverse = cibleAgence(chezNous(), { net_paye: 2500, paye_le: "2026-11-05" }, { regle: true, date: "2026-11-08" });
  assert.equal(inverse.date, "2026-11-08", "le client paie après le prestataire : la date du paiement du client");
});

test("chez nous : pas de facture tant que le client n'a pas tout payé et que le prestataire n'est pas payé", () => {
  const net = { net_paye: 2500, paye_le: "2026-11-09" };
  const nonRegle = cibleAgence(chezNous(), net, { regle: false, date: null });
  assert.equal(nonRegle.pret, false);
  assert.deepEqual(nonRegle.manque, ["client_non_solde"]);
  const prestatairePasPaye = cibleAgence(chezNous(), { net_prevu: 2400 }, { regle: true, date: "2026-11-08" });
  assert.equal(prestatairePasPaye.pret, false);
  assert.deepEqual(prestatairePasPaye.manque, ["prestataire_non_paye"]);
  const sansPaiement = cibleAgence(chezNous(), net, null);
  assert.equal(sansPaiement.pret, false);
});

test("chez nous : une marge négative ou nulle ne donne pas de facture", () => {
  const perte = cibleAgence(chezNous(), { net_paye: 3200, paye_le: "2026-11-09" }, { regle: true, date: "2026-11-08" });
  assert.equal(perte.cible, 0);
  assert.equal(perte.pret, false);
  assert.deepEqual(perte.manque, ["marge_nulle"]);
});

test("Taxi : service payé au chauffeur, la commission reçue de VIP Taxi Lanta se facture comme un service sur place", () => {
  const course = surPlace({ montant_vente: 1200 });
  const c = cibleAgence(course, { commission_prevue: 100, commission_recue: 100, commission_recue_le: "2026-11-11" });
  assert.equal(c.cas, "sur_place");
  assert.equal(c.cible, 100);
});

test("commission partielle : on facture ce qui est reçu, l'écart reste visible, le complément se facture plus tard", () => {
  const net = { commission_prevue: 300, commission_recue: 200, commission_recue_le: "2026-11-12" };
  const c = cibleAgence(surPlace(), net);
  assert.equal(c.cible, 200);
  assert.equal(c.ecart, -100);
  assert.deepEqual(aEmettre(c, 0), { type: "facture", montant: 200 });
  // Le reste arrive plus tard : une seconde facture du complément, pas de doublon.
  const apres = cibleAgence(surPlace(), { ...net, commission_recue: 300, commission_recue_le: "2026-11-20" });
  assert.deepEqual(aEmettre(apres, 200), { type: "facture", montant: 100 });
  assert.equal(apres.date, "2026-11-20");
});

test("déjà facturé en entier : rien à émettre", () => {
  const c = cibleAgence(surPlace(), { commission_recue: 300, commission_recue_le: "2026-11-12" });
  assert.deepEqual(aEmettre(c, 300), { type: null, montant: 0 });
  assert.deepEqual(aEmettre(cibleAgence(surPlace(), {}), 0), { type: null, montant: 0 }, "rien de reçu, rien de facturé");
});

test("remboursement : annulé après facturation, un avoir du montant déjà facturé", () => {
  const annule = chezNous({ statut: "annule" });
  const c = cibleAgence(annule, { net_paye: 0, paye_le: null }, { regle: false, date: null }, 500);
  assert.equal(c.cible, 0);
  assert.equal(c.pret, true, "une annulation après facturation n'attend rien d'autre");
  assert.deepEqual(aEmettre(c, 500), { type: "avoir", montant: 500 });
  const sansFacture = cibleAgence(annule, {}, null, 0);
  assert.deepEqual(aEmettre(sansFacture, 0), { type: null, montant: 0 }, "jamais facturé, rien à annuler");
});

test("remboursement : commission corrigée à la baisse après facture, avoir de la différence", () => {
  const c = cibleAgence(surPlace(), { commission_recue: 250, commission_recue_le: "2026-11-12" });
  assert.deepEqual(aEmettre(c, 300), { type: "avoir", montant: 50 });
});

test("remboursement du client après facture : à revoir par une personne, jamais un avoir automatique", () => {
  const c = cibleAgence(chezNous(), { net_paye: 2500, paye_le: "2026-11-09" }, { regle: false, date: null }, 500);
  assert.equal(c.pret, false);
  assert.equal(c.a_revoir, true);
  assert.deepEqual(aEmettre(c, 500), { type: null, montant: 0 });
});

test("les montants s'arrondissent au centime", () => {
  const c = cibleAgence(chezNous({ montant_vente: 100.1 }), { net_paye: 33.33, paye_le: "2026-11-09" }, { regle: true, date: "2026-11-09" });
  assert.equal(c.cible, 66.77);
  assert.deepEqual(aEmettre(c, 0.1), { type: "facture", montant: 66.67 });
});

test("service annulé et jamais payé : aucune ligne à préparer", () => {
  const lignes = aPreparer([
    { reservation: surPlace({ id: "a", statut: "annule" }), net: null, paiement: null, deja: 0 },
    { reservation: surPlace({ id: "b" }), net: { commission_recue: 300, commission_recue_le: "2026-11-12" }, paiement: null, deja: 0 },
    { reservation: surPlace({ id: "c" }), net: { commission_prevue: 300 }, paiement: null, deja: 0 },
    { reservation: chezNous({ id: "d", statut: "annule" }), net: {}, paiement: null, deja: 500 },
  ]);
  assert.deepEqual(lignes.map((l) => [l.reservation.id, l.emission.type, l.emission.montant]), [["b", "facture", 300], ["d", "avoir", 500]]);
});

test("libellé : service, date, initiales du client et référence du dossier, sans le nom ni le net", () => {
  assert.equal(initiales("Jane", "Example"), "J.E.");
  assert.equal(initiales("", "Müller-Lang"), "M.");
  assert.equal(initiales("", ""), "");
  const l = libelleFacture({ libelle: "Longtail 4 Islands", date_service: "2026-11-10" }, { dossierRef: "INV-2026-012", prenom: "Jane", nom: "Example" });
  assert.equal(l, "Commission on Longtail 4 Islands, service of 10 Nov 2026, guest J.E. (booking INV-2026-012)");
  assert.doesNotMatch(l, /Jane|Example/);
  assert.equal(libelleFacture({ libelle: "Transfer", date_service: null }, { dossierRef: "", prenom: "", nom: "" }), "Commission on Transfer");
});

test("numéro : une série pour les factures, une pour les avoirs, trois chiffres par année", () => {
  assert.equal(formaterNumero("facture", 2026, 1), "COM-2026-001");
  assert.equal(formaterNumero("facture", 2026, 42), "COM-2026-042");
  assert.equal(formaterNumero("avoir", 2026, 3), "CN-2026-003");
  assert.equal(formaterNumero("facture", 2027, 1000), "COM-2027-1000");
});

test("le document de la fiduciaire reprend le gabarit des factures : une ligne, le destinataire, l'émetteur figé", () => {
  const facture = {
    numero: "COM-2026-001", type: "facture", date_facture: "2026-11-12", montant: 300, devise: "THB",
    libelle: "Commission on Longtail 4 Islands, service of 10 Nov 2026, guest J.E. (booking INV-2026-012)",
    destinataire: { nom: "Rattana Tour Co., Ltd.", adresse: "1 Moo 2, Koh Lanta, Krabi 81150" },
  };
  const { doc, client, dossier } = contenuDepuisFacture(facture);
  assert.equal(doc.type, "facture");
  assert.equal(doc.date_emission, "2026-11-12");
  assert.equal(doc.contenu.numero, "COM-2026-001");
  assert.equal(doc.contenu.langue, "en");
  assert.equal(doc.contenu.devise, "THB");
  assert.equal(doc.contenu.lignes.length, 1);
  assert.equal(doc.contenu.lignes[0].libelle, facture.libelle);
  assert.equal(doc.contenu.lignes[0].montant, 300);
  assert.equal(doc.contenu.paiement, undefined, "aucun mode de paiement client : c'est une facture entre entreprises");
  assert.equal(client.nom, "Rattana Tour Co., Ltd.");
  assert.equal(client.adresse, "1 Moo 2, Koh Lanta, Krabi 81150");
  assert.equal(dossier.ref, "COM-2026-001");
  // Un avoir s'affiche en négatif, avec son propre titre.
  const avoir = contenuDepuisFacture({ ...facture, numero: "CN-2026-001", type: "avoir", montant: -100, avoir_de_numero: "COM-2026-001" });
  assert.equal(avoir.doc.contenu.lignes[0].montant, -100);
  assert.match(avoir.doc.contenu.lignes[0].libelle, /COM-2026-001/);
});

const F = (extra) => ({ id: "x", entite_slug: "secret", date_facture: "2026-11-12", envoyee_le: null, type: "facture", montant: 100, ...extra });

test("liste : filtres par entreprise, par mois et par envoi", () => {
  const liste = [
    F({ id: "a", entite_slug: "secret", date_facture: "2026-11-03" }),
    F({ id: "b", entite_slug: "taxi", date_facture: "2026-11-20", envoyee_le: "2026-11-21" }),
    F({ id: "c", entite_slug: "secret", date_facture: "2026-10-30", envoyee_le: "2026-11-02" }),
  ];
  const ids = (f) => filtrerFactures(liste, f).map((x) => x.id);
  assert.deepEqual(ids({}), ["a", "b", "c"]);
  assert.deepEqual(ids({ entite: "taxi" }), ["b"]);
  assert.deepEqual(ids({ mois: "2026-11" }), ["a", "b"]);
  assert.deepEqual(ids({ envoyee: "non" }), ["a"]);
  assert.deepEqual(ids({ envoyee: "oui" }), ["b", "c"]);
  assert.deepEqual(ids({ entite: "secret", mois: "2026-10", envoyee: "oui" }), ["c"]);
});

import { TH, MANQUE, remplir } from "../src/gestion/js/fiduciaire-textes.mjs";
import { aPreparerLocal, emettreLocal, envoyerLocal, calculLocal, annulerLocal } from "../src/gestion/js/fiduciaire-local.mjs";
import { aujourdhui, ajouterJours, totalDossier, sommePaiements } from "../src/gestion/js/calc.mjs";
import { donneesDemo } from "../src/gestion/js/demo-anais.mjs";
import { permissionsDans } from "../src/gestion/js/droits.mjs";

test("textes thaïs : chaque ligne a sa traduction française et les mêmes {variables}", () => {
  for (const [cle, v] of Object.entries(TH)) {
    assert.ok(v.th && v.fr, cle);
    assert.deepEqual((v.th.match(/\{\w+\}/g) || []).sort(), (v.fr.match(/\{\w+\}/g) || []).sort(), `variables de ${cle}`);
    assert.match(v.th, /[฀-๿]/, `${cle} est bien en thaï`);
  }
  assert.equal(remplir(TH.cree.th, { numero: "COM-2026-001" }), "ออกใบแจ้งหนี้ COM-2026-001 แล้ว");
});

test("chaque raison qui bloque une facture a son texte pour les responsables", () => {
  const codes = new Set();
  const cas = [
    [{ paye_sur_place: true }, {}, null],
    [{ paye_sur_place: true }, { commission_recue: 10 }, null],
    [{ paye_sur_place: false, montant_vente: null }, {}, null],
    [{ paye_sur_place: false, montant_vente: 100 }, { net_paye: 100, paye_le: "2026-11-01" }, { regle: true, date: "2026-11-01" }],
  ];
  for (const [r, n, p] of cas) cibleAgence(r, n, p).manque.forEach((m) => codes.add(m));
  assert.ok(codes.size >= 5);
  for (const c of codes) assert.ok(MANQUE[c], c);
});

// La démonstration applique les mêmes règles que la base : l'assistante prépare et envoie, les responsables corrigent.
function demo() {
  const data = donneesDemo(aujourdhui(), ajouterJours);
  data.fiduciaire_factures = [];
  const qui = (nom) => {
    const u = data.profils.find((p) => p.nom.includes(nom));
    const ctx = { profil: u, membres: data.membres, roles: data.roles };
    return {
      voit: () => true,
      droit: (e, c) => permissionsDans(ctx, e).includes(c),
      resumeDe: (d) => ({ total: totalDossier(data.documents.filter((x) => x.dossier_id === d.id)), recu: sommePaiements(data.paiements.filter((p) => p.dossier_id === d.id)) }),
      utilisateurId: u.user_id,
      aujourdhui: aujourdhui(),
    };
  };
  return { data, mook: qui("vouchers et factures"), anais: qui("Administratrice") };
}

test("démo : l'assistante voit les montants qui reviennent à l'agence, sans écart ni net, et émet une facture", () => {
  const { data, mook } = demo();
  const l = aPreparerLocal(data, mook);
  assert.ok(l.length > 0);
  assert.ok(l.every((x) => x.ecart === null));
  const premiere = l.find((x) => x.type === "facture");
  const id = emettreLocal(data, mook, premiere.reservation_id);
  const f = data.fiduciaire_factures.find((x) => x.id === id);
  assert.equal(f.numero, `COM-${f.annee}-001`);
  assert.equal(f.montant, premiere.montant);
  assert.equal(f.emetteur.emetteur.nom, data.reglages[data.entites.find((e) => e.slug === "excursions").id].emetteur.nom);
  assert.throws(() => emettreLocal(data, mook, premiere.reservation_id), /déjà facturé|Rien à facturer/);
  const deuxieme = aPreparerLocal(data, mook).find((x) => x.type === "facture");
  const id2 = emettreLocal(data, mook, deuxieme.reservation_id);
  assert.equal(data.fiduciaire_factures.find((x) => x.id === id2).numero, `COM-${f.annee}-002`, "numéros consécutifs sans trou");
});

test("démo : l'assistante ne retire pas la mention d'envoi, ne revoit pas le calcul et n'émet pas d'avoir", () => {
  const { data, mook, anais } = demo();
  const l = aPreparerLocal(data, mook).find((x) => x.type === "facture" && x.cas === "sur_place" && x.destinataire_adresse);
  assert.ok(l, "la démonstration a des services payés sur place");
  const id = emettreLocal(data, mook, l.reservation_id);
  assert.equal(envoyerLocal(data, mook, [id], aujourdhui()), 1);
  assert.throws(() => envoyerLocal(data, mook, [id], null), /responsables/);
  assert.equal(envoyerLocal(data, anais, [id], null), 1);
  assert.throws(() => calculLocal(data, mook, l.reservation_id), /Droit insuffisant/);
  assert.equal(calculLocal(data, anais, l.reservation_id).cible, l.montant);
  // La commission est corrigée à la baisse : seul un responsable émet l'avoir.
  const n = data.reservations_nets.find((x) => x.reservation_id === l.reservation_id);
  n.commission_recue = l.montant - 100;
  assert.throws(() => emettreLocal(data, mook, l.reservation_id), /responsables/);
  const idAvoir = emettreLocal(data, anais, l.reservation_id, null, "avoir");
  const avoir = data.fiduciaire_factures.find((x) => x.id === idAvoir);
  assert.equal(avoir.montant, -100);
  assert.equal(avoir.numero, `CN-${avoir.annee}-001`);
  assert.equal(avoir.avoir_de, id);
});

test("démo : dates à venir refusées, avoir total d'un service dont la commission est reprise, garde de situation", () => {
  const { data, mook, anais } = demo();
  const l = aPreparerLocal(data, mook).find((x) => x.type === "facture" && x.cas === "sur_place" && x.destinataire_adresse);
  assert.throws(() => envoyerLocal(data, mook, [], "2999-01-01"), /futur/);
  assert.throws(() => emettreLocal(data, mook, l.reservation_id, null, "avoir"), /a changé/, "le type attendu ne correspond plus");
  const id = emettreLocal(data, mook, l.reservation_id, null, "facture");
  const n = data.reservations_nets.find((x) => x.reservation_id === l.reservation_id);
  n.commission_recue = 0;
  assert.throws(() => emettreLocal(data, anais, l.reservation_id), /Rien à facturer/);
  const ligne = aPreparerLocal(data, anais).find((x) => x.reservation_id === l.reservation_id);
  assert.equal(ligne.a_revoir, true);
  assert.equal(ligne.deja_facture, l.montant);
  assert.throws(() => annulerLocal(data, mook, l.reservation_id), /responsables/);
  const idAv = annulerLocal(data, anais, l.reservation_id);
  const av = data.fiduciaire_factures.find((x) => x.id === idAv);
  assert.equal(av.montant, -l.montant);
  assert.equal(av.avoir_de, id);
  assert.throws(() => annulerLocal(data, anais, l.reservation_id), /déjà à zéro/);
  // Service supprimé alors qu'il était facturé : listé pour les responsables seulement.
  const l2 = aPreparerLocal(data, mook).find((x) => x.type === "facture" && x.cas === "sur_place" && x.destinataire_adresse);
  emettreLocal(data, mook, l2.reservation_id);
  data.reservations = data.reservations.filter((r) => r.id !== l2.reservation_id);
  assert.ok(aPreparerLocal(data, anais).some((x) => x.reservation_id === l2.reservation_id && x.manque.includes("service_supprime")));
  assert.ok(!aPreparerLocal(data, mook).some((x) => x.reservation_id === l2.reservation_id));
});

test("démo : un rôle limité à ses dossiers ne voit pas les services des autres", () => {
  const { data, mook } = demo();
  const limite = { ...mook, voit: (entite, dossier) => data.dossiers.some((d) => d.id === dossier && d.cree_par === "personne") };
  assert.equal(aPreparerLocal(data, limite).length, 0);
  assert.ok(aPreparerLocal(data, mook).length > 0);
});

test("commission partielle sans date de solde : la date du dernier versement sert de date de réception", () => {
  // Un encaissement partiel ou un virement validé dans Banque note commission_recue et commission_partielle_le, jamais commission_recue_le.
  const net = { commission_prevue: 400, commission_recue: 200, commission_partielle_le: "2026-11-20" };
  const c = cibleAgence(surPlace(), net);
  assert.equal(c.pret, true);
  assert.equal(c.cible, 200);
  assert.equal(c.date, "2026-11-20");
  assert.equal(c.ecart, -200);
  assert.deepEqual(aEmettre(c, 0), { type: "facture", montant: 200 });
  // Le second versement solde : la date du solde prend le relais, le complément se facture à sa date.
  const solde = cibleAgence(surPlace(), { ...net, commission_recue: 400, commission_recue_le: "2026-11-20", commission_partielle_le: "2026-11-20" });
  assert.deepEqual(aEmettre(solde, 200), { type: "facture", montant: 200 });
  // Sans aucune des deux dates, rien ne se date.
  assert.deepEqual(cibleAgence(surPlace(), { commission_recue: 200 }).manque, ["date_reception"]);
  // Solde daté avant le versement partiel (saisi dans le désordre) : la plus tardive des deux, comme pour le net (R446-B02).
  assert.equal(cibleAgence(surPlace(), { commission_recue: 400, commission_recue_le: "2026-11-15", commission_partielle_le: "2026-11-20" }).date, "2026-11-20");
  // La date du solde l'emporte sur celle d'un ancien versement partiel.
  assert.equal(cibleAgence(surPlace(), { commission_recue: 400, commission_recue_le: "2026-11-25", commission_partielle_le: "2026-11-20" }).date, "2026-11-25");
});

// Garde d'ordre de la migration 222 : une migration qui redéfinit l'une de ces trois fonctions après la 222 doit garder la règle du
// versement partiel de commission (daté par commission_partielle_le), sinon elle l'efface en silence au prochain rejeu.
const FONCTIONS_222 = ["fiduciaire_cible", "fiduciaire_calcul", "fiduciaire_releve_lignes"];
// fiduciaire_cible porte aussi la seconde règle : un net payé en partie ne se facture pas (motif prestataire_partiel).
const REGLES_222 = { fiduciaire_cible: ["commission_partielle_le", "prestataire_partiel"], fiduciaire_calcul: ["commission_partielle_le"], fiduciaire_releve_lignes: ["commission_partielle_le"] };
function redefinitionsSansLaRegle(nom, sql) {
  const corps = sql.split(/create\s+or\s+replace\s+function\s+/i).slice(1);
  return corps.filter((c) => c.trim().toLowerCase().replace(/^public\./, "").startsWith(nom + "(") && !REGLES_222[nom].every((mot) => c.includes(mot))).length;
}

test("migration 222 : aucune migration suivante ne redéfinit la fiduciaire en perdant ses deux règles sur ce qui est payé en partie", () => {
  const dossier = new URL("../docs/gestion/", import.meta.url);
  const fautives = [];
  for (const f of readdirSync(dossier)) {
    const m = /^migration-(\d+)-.*\.sql$/.exec(f);
    if (!m || Number(m[1]) <= 207 || Number(m[1]) === 222) continue; // 28, 36 et 207 précèdent la 222, la 222 porte la règle
    const sql = readFileSync(new URL(f, dossier), "utf8");
    for (const nom of FONCTIONS_222) if (redefinitionsSansLaRegle(nom, sql)) fautives.push(`${f} : ${nom}`);
  }
  assert.deepEqual(fautives, [], "à reprendre : la définition de la 222 (docs/gestion/migration-222-fiduciaire-commission-partielle.sql) puis la règle de la migration");
  // La 222 elle-même porte bien la règle dans les trois fonctions.
  const sql222 = readFileSync(new URL("migration-222-fiduciaire-commission-partielle.sql", new URL("../docs/gestion/", import.meta.url)), "utf8");
  for (const nom of FONCTIONS_222) {
    assert.ok(new RegExp(`function\\s+(public\\.)?${nom}\\(`, "i").test(sql222), `${nom} absente de la 222`);
    assert.equal(redefinitionsSansLaRegle(nom, sql222), 0, `${nom} de la 222 sans la règle`);
  }
});

test("migration 222 : le contrôle voit une redéfinition qui perd la règle", () => {
  const perdue = "create or replace function public.fiduciaire_cible(p uuid) returns jsonb as $$ select 1 $$ language sql;";
  const gardee = "create or replace function fiduciaire_cible(p uuid) returns jsonb as $$ select commission_partielle_le, 'prestataire_partiel' $$ language sql;";
  const aMoitie = "create or replace function fiduciaire_cible(p uuid) returns jsonb as $$ select commission_partielle_le $$ language sql;";
  assert.equal(redefinitionsSansLaRegle("fiduciaire_cible", aMoitie), 1);
  assert.equal(redefinitionsSansLaRegle("fiduciaire_cible", perdue), 1);
  assert.equal(redefinitionsSansLaRegle("fiduciaire_cible", gardee), 0);
  assert.equal(redefinitionsSansLaRegle("fiduciaire_calcul", perdue), 0);
});

// Net payé en partie (03.12.2026) : chez nous, un service ne se facture que lorsque le prestataire est payé en entier. Le « reste » est
// celui de l'écran Dû et de nets_payer (net prévu moins net payé ; sans net prévu, rien ne reste), pas une seconde formule.
const regle = { regle: true, date: "2026-11-12" };
const vers = (date, montant, lot) => ({ date, montant, lot });
const calc = (net, extra = {}, deja = 0) => cibleAgence(chezNous(extra), net, regle, deja);

test("net payé en partie : rien à facturer tant qu'il reste à payer, puis la marge une fois soldé", () => {
  const partiel = calc({ net_prevu: 2500, net_paye: 1000, paye_le: "2026-11-15" });
  assert.deepEqual([partiel.pret, partiel.cible, partiel.manque], [false, 0, ["prestataire_partiel"]]);
  assert.deepEqual(aEmettre(partiel, 0), { type: null, montant: 0 });
  const solde = calc({ net_prevu: 2500, net_paye: 2500, paye_le: "2026-11-20", paye_versements: [vers("2026-11-15", 1000, "a"), vers("2026-11-20", 1500, "b")] });
  assert.deepEqual([solde.pret, solde.cible, solde.date], [true, 500, "2026-11-20"]);
  // Pas payé du tout : le motif reste « pas encore payé », aussi avec un net payé noté à 0.
  assert.deepEqual(calc({ net_prevu: 2500 }).manque, ["prestataire_non_paye"]);
  assert.deepEqual(calc({ net_prevu: 2500, net_paye: 0, paye_le: "2026-11-15" }).manque, ["prestataire_non_paye"]);
  // Payé en partie sans date (ancienne saisie) : c'est d'abord le reste qui manque.
  assert.deepEqual(calc({ net_prevu: 2500, net_paye: 1000 }).manque, ["prestataire_partiel"]);
});

test("net soldé en deux fois sur deux mois : la facture porte la date du dernier versement, même saisi avant l'autre", () => {
  const net = { net_prevu: 2500, net_paye: 2500, paye_le: "2026-11-28", paye_versements: [vers("2026-12-05", 1500, "a"), vers("2026-11-28", 1000, "b")] };
  assert.equal(calc(net).date, "2026-12-05");
  // Le relevé passe les versements sous « versements » : même date.
  assert.equal(calc({ net_prevu: 2500, net_paye: 2500, paye_le: "2026-11-28", versements: net.paye_versements }).date, "2026-12-05");
  // Des versements qui ne font plus le net payé (corrigé dans la fiche) ne comptent pas : la date notée fait foi.
  assert.equal(calc({ ...net, net_prevu: 2000, net_paye: 2000 }).date, "2026-11-28");
  // Un seul versement : la date notée dans la fiche fait foi.
  assert.equal(calc({ net_prevu: 2500, net_paye: 2500, paye_le: "2026-11-15", paye_versements: [vers("2026-11-30", 2500, "a")] }).date, "2026-11-15");
});

test("payé au-delà du prévu, sans net prévu, net baissé, ancien net sans versements, service annulé", () => {
  const trop = calc({ net_prevu: 2400, net_paye: 2500, paye_le: "2026-11-15" });
  assert.deepEqual([trop.pret, trop.cible], [true, 500]);
  const sansPrevu = calc({ net_paye: 2500, paye_le: "2026-11-15" });
  assert.deepEqual([sansPrevu.pret, sansPrevu.cible], [true, 500]);
  // Net prévu baissé après un versement partiel : plus rien ne reste, la marge se calcule sur ce qui est sorti.
  const baisse = calc({ net_prevu: 1000, net_paye: 1000, paye_le: "2026-11-15" });
  assert.deepEqual([baisse.pret, baisse.cible], [true, 2000]);
  const ancien = calc({ net_prevu: 2500, net_paye: 2500, paye_le: "2026-11-15" });
  assert.deepEqual([ancien.pret, ancien.cible, ancien.date], [true, 500, "2026-11-15"]);
  // Un reste d'arrondi n'est pas un reste.
  assert.equal(calc({ net_prevu: 2500.004, net_paye: 2500, paye_le: "2026-11-15" }).pret, true);
  const annule = calc({ net_prevu: 2500, net_paye: 1000, paye_le: "2026-11-15" }, { statut: "annule" }, 500);
  assert.deepEqual(aEmettre(annule, 500), { type: "avoir", montant: 500 });
});

test("versement annulé après la facture : à revoir, aucun avoir ni complément ne se propose tout seul", () => {
  const c = calc({ net_prevu: 2500, net_paye: 1000, paye_le: "2026-11-15" }, {}, 500);
  assert.deepEqual([c.pret, c.a_revoir, c.manque], [false, true, ["prestataire_partiel"]]);
  assert.deepEqual(aEmettre(c, 500), { type: null, montant: 0 });
  const tout = calc({ net_prevu: 2500 }, {}, 500);
  assert.deepEqual([tout.a_revoir, aEmettre(tout, 500).type, tout.manque], [true, null, ["prestataire_non_paye"]]);
});

test("le reste de la fiduciaire est celui de l'écran Dû", async () => {
  const { ligneAPayer, resteNet } = await import("../src/gestion/js/paiements-partenaire-calc.mjs");
  for (const prevu of [null, 0, 1000, 2500, 2500.004]) {
    for (const paye of [null, 0, 1000, 2500, 3000]) {
      const net = { net_prevu: prevu, net_paye: paye, paye_le: paye === null ? null : "2026-11-15" };
      const du = ligneAPayer({ id: "r", statut: "confirme" }, net).reste;
      assert.equal(resteNet(prevu, paye), du, `prévu ${prevu}, payé ${paye}`);
      const c = calc(net);
      if (du > 0) assert.ok(!c.pret, `prévu ${prevu}, payé ${paye} : un reste bloque la facture`);
      if (c.manque.includes("prestataire_partiel")) assert.ok(du > 0 && paye > 0);
    }
  }
});
