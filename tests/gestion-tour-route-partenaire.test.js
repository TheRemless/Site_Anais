// INV-2026-097 et 098 (09.12.2026, cliente fictive ici) : « full day tour avec Mr X, 09h à 16h, pickup et drop-off à l'hôtel, 6900 THB » chez Secret.
// Le premier essai sortait en voucher de BATEAU (tarif « Island Day Tour by private Songthaew », famille excursion, groupe vide). Le second, hors
// catalogue, sortait en transfert aller simple (« Hôtel → Hôtel »), payé chez nous, sans partenaire. Les deux passent ici par le vrai code, de la
// carte de l'Assistant (executer) jusqu'à la réservation écrite par l'écran, sur la démo (même banc que gestion-assistant-chemins.test.js).
// Données inventées : aucun client, hôtel ni partenaire réel.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { installerDom } from "./aides-dom.mjs";

installerDom();
globalThis.location.search = "?demo";
const E = await import("../src/gestion/js/etat.mjs");
await E.init();
const { executer } = await import("../supabase/functions/agent/outils.js");
const { tempsSimule } = await import("../supabase/functions/agent/planifier.js");
const V = await import("../src/gestion/js/views/agent-valider.mjs");
const { ouvrirDemande } = await import("../src/gestion/js/views/demande.mjs");
const { typeVoucher, typeVoucherDeduit } = await import("../src/gestion/js/operations-calc.mjs");
after(() => setTimeout(() => process.exit(process.exitCode || 0), 50).unref());

E.changerEntite(E.etat.brut.entites.find((e) => e.slug === "excursions").id, { naviguer: false });
const ctx = () => ({ charger: async (n) => E.etat.db[n] || [], reglages: E.reglages(), simule: tempsSimule, permissions: ["partenaires.lire"] });
const memo = () => ({ prix: new Set(), heures: new Set(), tapes: new Set([6900]), durees: new Set(), estimations: new Map(), signer: false, prestataires: [], entreprise: "Test", textes: ["Full day tour with Driver Exemple, 09h to 16h, 6900 THB"] });
let n = 0;
const carte = async (services) => {
  const r = await executer("proposer_dossier", { titre: "Dossier", client_nom: `Cliente Exemple ${++n}`, client_telephone: "", hotel: "Resort Exemple", langue: "en", adultes: 2, enfants: 0, bebes: 0, services, apporteur: "" }, ctx(), memo());
  assert.ok(r.carte, JSON.stringify(r.contenu || r));
  return { id: `carte-${++n}`, ...r.carte, statut: "proposee" };
};
const creer = (c) => ouvrirDemande(null, V.preparation(c), { auto: true, titre: c.titre, surCree: () => {} });
const reservationsDu = (dossierId) => E.etat.brut.reservations.filter((r) => r.dossier_id === dossierId);
const service = (o = {}) => ({ texte: "Full day tour with Driver Exemple, 09h-16h, mainly the south of the island", ref: "", date: "2026-12-27", heure_pickup: "09:00", lieu_pickup: "Resort Exemple", de: "", vers: "", adultes: 2, enfants: 0, sieges: 0, sieges_bebe: 0, sans_siege: false, bagages: 0, prix_saisi: "6900", vol: "", remarque_voucher: "", note_interne: "", activite: false, options: [], ...o });

test("excursion par la route : le tarif dit songthaew, taxi ou van (groupe ou libellé) → voucher d'activité, pas de bateau", () => {
  const ex = (libelle, groupe = "") => ({ famille: "excursion", libelle, groupe });
  const r = { libelle: "Island Day Tour" };
  assert.equal(typeVoucherDeduit(r, ex("Island Day Tour by private Songthaew")), "activite");
  assert.equal(typeVoucherDeduit(r, ex("One day tour around island", "Saladan taxis")), "activite");
  assert.equal(typeVoucherDeduit(r, ex("Old Town tour by van")), "activite");
  // Le partenaire dit la route même quand le tarif ne dit rien.
  assert.equal(typeVoucherDeduit(r, ex("Island Day Tour"), { nom: "Driver Exemple", categorie: "Land transfers and taxis" }), "activite");
  // Un vrai tour en bateau reste un voucher de bateau.
  assert.equal(typeVoucherDeduit({ libelle: "4 Islands" }, ex("4 Islands by longtail boat", "Koh Lanta, join-in tours")), "bateau");
  assert.equal(typeVoucherDeduit({ libelle: "4 Islands" }, ex("Island Tour"), { nom: "Bateaux Exemple", categorie: "Excursions bateaux" }), "bateau");
  assert.equal(typeVoucherDeduit({ libelle: "Island Tour" }, ex("Island Tour")), "bateau");
  // Un tour en bateau qui cite le van ou le taxi du pickup reste un bateau.
  assert.equal(typeVoucherDeduit({ libelle: "Phi Phi" }, ex("Phi Phi by speedboat, hotel pickup by van", "Join-in tours")), "bateau");
  assert.equal(typeVoucherDeduit({ libelle: "4 Islands" }, ex("4 Islands, taxi pickup included by longtail")), "bateau");
});

test("tour hors catalogue avec un chauffeur nommé : activité (pas de transfert), partenaire et règlement de sa fiche, voucher d'activité", async () => {
  const pa = await E.inserer("partenaires", { nom: "Driver Exemple", categorie: "Land transfers and taxis", groupe: "", role: "", contact: {}, regles: { mode_reglement: "sur_place" }, contrat: {}, notes: "", actif: true });
  // Le modèle a laissé « activite » à false et nommé le chauffeur : la fonction lit un tour, reconnaît le partenaire.
  const c = await carte([service({ partenaire: "Driver Exemple" })]);
  const s = c.donnees.services[0];
  assert.equal(s.offre, null);
  assert.equal(s.activite, true, "un « full day tour » est une activité même si le modèle a dit false");
  assert.equal(s.partenaire_id, pa.id);
  assert.equal(s.partenaire_nom, "Driver Exemple");
  assert.ok(!(s.avertissements || []).includes("partenaire_a_verifier"));
  assert.ok(!(s.avertissements || []).includes("dropoff_a_verifier"), "la dépose d'une activité est le pickup, jamais demandée");
  const r = await creer(c);
  assert.equal(r.ok, true, r.motif);
  const [resa] = reservationsDu(r.dossier.id);
  assert.equal(resa.partenaire_id, pa.id, "le partenaire est écrit sur la réservation");
  assert.equal(resa.paye_sur_place, true, "payé sur place, comme la fiche du partenaire");
  assert.doesNotMatch(resa.libelle, /→/, "pas un trajet « Hôtel → Hôtel »");
  assert.match(resa.libelle, /Full day tour/);
  assert.equal(resa.lieu_pickup, "Resort Exemple");
  assert.equal(resa.montant_vente, 6900);
  assert.equal(typeVoucher(resa, null, pa, null), "activite", "le voucher est celui d'une activité, jamais un transfert aller simple ni un bateau");
});

test("tour hors catalogue dont le libellé dit « taxi » : toujours une activité, partenaire non reconnu signalé", async () => {
  const c = await carte([service({ texte: "Full day tour en taxi privé, 09h-16h", partenaire: "Inconnu Exemple" })]);
  const s = c.donnees.services[0];
  assert.equal(s.activite, true);
  assert.ok(!s.partenaire_id);
  assert.ok((s.avertissements || []).includes("partenaire_a_verifier"), "un partenaire nommé mais introuvable est dit sur la carte");
  const r = await creer(c);
  assert.equal(r.ok, true, r.motif);
  const [resa] = reservationsDu(r.dossier.id);
  assert.doesNotMatch(resa.libelle, /→/);
  assert.equal(typeVoucher(resa, null, null, null), "activite", "« taxi » dans le libellé ne fait plus un transfert");
});

test("un vrai transfert hors catalogue reste un transfert (le mot « tour » ne le change pas quand il parle d'aéroport ou de transfert)", async () => {
  const c = await carte([service({ texte: "Private transfer from Krabi Airport", lieu_pickup: "Krabi Airport", vers: "Resort Exemple" })]);
  const s = c.donnees.services[0];
  assert.ok(!s.activite, "un transfert n'est pas une activité");
  assert.ok((s.avertissements || []).length === 0 || !s.avertissements.includes("dropoff_a_verifier"), "la dépose est donnée");
  // Un trajet dont la dépose porte le mot « tour » reste un trajet : la dépose est distincte du pickup.
  const c2 = await carte([service({ texte: "Private car to Tour Exemple Hotel", vers: "Tour Exemple Hotel" })]);
  assert.ok(!c2.donnees.services[0].activite, "une dépose distincte n'est jamais lue comme un tour");
  assert.equal(c2.donnees.services[0].vers, "Tour Exemple Hotel");
});

test("chez Taxi, un partenaire nommé hors catalogue n'est ni reconnu ni annoncé : la course va au chauffeur réglé", async () => {
  const avant = E.etat.entiteId;
  E.changerEntite(E.etat.brut.entites.find((e) => e.slug === "taxi").id, { naviguer: false });
  try {
    await E.inserer("partenaires", { nom: "Chauffeur Exemple", categorie: "", groupe: "", role: "", contact: {}, regles: {}, contrat: {}, notes: "", actif: true });
    const c = await carte([service({ texte: "Private transfer to Resort Exemple", vers: "Resort Exemple", partenaire: "Chauffeur Exemple" })]);
    const s = c.donnees.services[0];
    assert.ok(!s.partenaire_id && !s.partenaire_nom, "aucun partenaire n'est posé chez Taxi");
    assert.ok(!(s.avertissements || []).includes("partenaire_a_verifier"));
  } finally {
    E.changerEntite(avant, { naviguer: false });
  }
});
