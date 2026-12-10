// tests/aides-voucher-instantane.mjs : un jeu fictif de vouchers et de Booking confirmations, rendu en HTML sous le DOM minimal des tests.
// Sert à l'instantané de référence de Zwald (V3, 02.12.2026) : la sortie d'avant le lot, gardée dans tests/fixtures/vouchers-instantane.json, doit
// rester identique octet pour octet tant que personne ne choisit une autre langue. Données fictives seulement.
import { installerDom } from "./aides-dom.mjs";

installerDom();
const { renderVoucher } = await import("../src/gestion/js/views/voucher.mjs");
const { variablesVoucher, sansLignesVides } = await import("../src/gestion/js/message-voucher-calc.mjs");
const { ramassagePartage } = await import("../src/gestion/js/operations-calc.mjs");
const { DEFAUTS_TEXTES, textesVoucher } = await import("../src/gestion/js/textes-voucher.mjs");

const BASE = { emetteur: { nom: "Agence Exemple", sous_titre: "Day tours", adresse: "1 Beach Road", telephone: "+66 80 000 0000", contact: "contact@exemple.test", licence: "00/00000" }, apparence: {}, devise: "THB", destinations_passeport: [{ lieux: ["Phuket"], note_en: "", note_fr: "" }] };
export const SECRET = { ...BASE, fonctionnement: "excursions", voucher: { pickup_environ: true, booking_direct: true }, documents: { langue: "en" } };
export const TAXI = { ...BASE, fonctionnement: "taxi", emetteur: { ...BASE.emetteur, nom: "Taxi Exemple" }, voucher: {}, documents: { langue: "en" } };
export const ZTP = { ...BASE, fonctionnement: "sur_mesure", emetteur: { ...BASE.emetteur, nom: "Agence Sur Mesure" }, voucher: {}, documents: { langue: "fr" } };

const CLIENT = { prenom: "Test", nom: "Client", telephone: "+33 6 00 00 00 00", adresse: "Hotel Exemple, Room 12" };
const resa = (extra = {}, details = {}) => ({ id: "R1", dossier_id: "D1", entite_id: "E", libelle: "Island tour", date_service: "2026-12-10", heure_pickup: "08:00", lieu_pickup: "Hotel Exemple", personnes: { adultes: 2, enfants: 1, bebes: 1 }, statut: "confirme", montant_vente: 3600, notes: "", details, ...extra });
const JOIN = { famille: "excursion", groupe: "Join tour", libelle: "Island tour", details: { parc: "Adulte étranger: 400 ฿ | Enfant: 200 ฿" } };
const PRIVE = { famille: "excursion", groupe: "Private longtail", libelle: "Island tour by private longtail" };
const TRAJET = { de: "Hotel Exemple", vers: "Phuket Pier", depart: "10:30", arrivee: "13:30", mode: "Speedboat" };

// [nom, réglages, résa, type, prestation, résumé du paiement, trajet]
export const CAS = [
  ["secret-bateau-join-around-parc", SECRET, resa(), "bateau", JOIN, { total: 3600, recu: 3600 }, null],
  ["secret-bateau-prive-sur-place", SECRET, resa({ paye_sur_place: true }, { type_tour: "prive", remarques: "Bring a hat" }), "bateau", PRIVE, { total: 3600, recu: 0 }, null],
  ["secret-bateau-acompte-option", SECRET, resa({ paye_sur_place: true, details: { options: [{ prestation_id: "o1", libelle: "Déjeuner", prix: 300 }], remarques: "" } }), "bateau", JOIN, { total: 3600, recu: 1000, parts: { R1: { verse: 1000, reste: 2600 } } }, null],
  ["secret-billet-passeport", SECRET, resa({ lieu_pickup: "", heure_pickup: "" }, { bagages: "2" }), "billet", null, { total: 3600, recu: 3600 }, TRAJET],
  ["secret-transfert-sieges-vol", SECRET, resa({ details: { drop_off: "Krabi Airport", vol: "FD3217", sieges: 1, sieges_bebe: 1, bagages: "3", programme_trajet: "" } }), "transfert", null, { total: 3600, recu: 3600 }, null],
  ["secret-transfert-sans-siege", SECRET, resa({ personnes: { adultes: 2, enfants: 1, bebes: 0 }, details: { drop_off: "Krabi Airport", sans_siege: true } }), "transfert", null, { total: 3600, recu: 0 }, null],
  ["secret-activite-programme", SECRET, resa({ libelle: "Cooking class", details: { programme: "Morning class", heure_service: "09:00" } }), "activite", { famille: "activite", groupe: "Cours de cuisine", libelle: "Cours de cuisine", libelle_en: "Cooking class", details: { duree: "2 heures (1h+1h)" } }, { total: 3600, recu: 3600 }, null],
  ["secret-location-jours", SECRET, resa({ libelle: "Honda Click 125", montant_vente: 750, personnes: { adultes: 0, enfants: 0, bebes: 0 }, details: { retour_date: "2026-12-13", retour_heure: "10:00", conditions: "Helmet included", caution: "THB 1,000" } }), "location", { famille: "location", groupe: "Scooters", libelle: "Honda Click 125", unite: "day", details: { moteur: "125 cc" } }, { total: 750, recu: 0 }, null],
  ["secret-booking-direct-sur-place", SECRET, resa({ paye_sur_place: true, personnes: { adultes: 2, enfants: 1, bebes: 1 }, details: { drop_off: "Krabi Airport", sieges_bebe: 1, bagages: "2" } }), "transfert", null, { total: 3600, recu: 0 }, null],
  ["taxi-booking-standard", TAXI, resa({ paye_sur_place: true, details: { drop_off: "Krabi Airport", bagages: "3" } }), "transfert", null, { total: 3600, recu: 0 }, null],
  ["taxi-booking-aller-retour", TAXI, resa({ details: { type_trajet: "retour_depart", programme_trajet: "Three viewpoints. The driver waits.", duree_h: 3 } }), "transfert", null, { total: 3600, recu: 0 }, null],
  ["taxi-booking-paye-d-avance", TAXI, resa({ details: { drop_off: "Krabi Airport", vol: "FD3217", sieges: 1 } }), "transfert", null, { total: 3600, recu: 3600 }, null],
  ["taxi-booking-acompte", TAXI, resa({ paye_sur_place: true, details: { drop_off: "Krabi Airport", remarques: "Call on arrival" } }), "transfert", null, { total: 3600, recu: 1000, parts: { R1: { verse: 1000, reste: 2600 } } }, null],
  ["ztp-activite", ZTP, resa({ libelle: "Cooking class" }), "activite", { famille: "activite", groupe: "Cours de cuisine", libelle: "Cours de cuisine", libelle_en: "Cooking class" }, { total: 3600, recu: 3600 }, null],
];

// Réglages où CHAQUE texte et libellé modifiable est personnalisé (relecture de la PR 447, R447-18) : tous les intitulés, la fin du voucher, l'en-tête.
export const personnalise = (regl) => ({ ...regl, voucher: { ...regl.voucher, nom: "P:nom", sous_titre: "P:sous_titre", adresse: "P:adresse", whatsapp: "P:whatsapp", email: "p@exemple.test", licence: "P:licence", merci: "P:merci", merci_transfert: "P:merci_transfert", note_transfert: "P:note_transfert", textes: Object.fromEntries(Object.keys(DEFAUTS_TEXTES).map((k) => [k, `P:${k}`])) } });

// Ce que chaque cas rend : le voucher en HTML, et les variables du message qui l'accompagne.
export function instantane(cas = CAS, adapter = (x) => x, { textesDeReglages = false } = {}) {
  const sortie = {};
  for (const [nom, regl, r, type, prestation, resume, trajet] of cas.map(adapter)) {
    const noeud = renderVoucher({ reservation: r, prestation, type, index: 1 }, { reglages: regl, dossier: { ref: "INV-2026-099" }, client: CLIENT, resume, trajet });
    const partage = ramassagePartage({ type, prestation, reservation: r, trajet });
    const pickup = variablesVoucher({ reservation: r, type, trajet: !!trajet, partage: !!partage && regl.voucher.pickup_environ === true, paiement: resume.recu >= resume.total ? "paye" : resume.recu > 0 ? "acompte" : "sur_place", solde: resume.total - resume.recu, devise: "THB", entreprise: regl.emetteur.nom, ...(textesDeReglages ? { mot: textesVoucher(regl)("environ"), phrase: textesVoucher(regl)("phrase_ramassage"), chauffeur: textesVoucher(regl)("m_paiement") } : {}) });
    sortie[nom] = { html: noeud.outerHTML, message: sansLignesVides(JSON.stringify(pickup)) };
  }
  return sortie;
}
