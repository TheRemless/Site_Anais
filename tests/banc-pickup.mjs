// Banc du pickup « around » (PR 383, relecture du 29.11.2026) : la démo (store-local.mjs), un DOM minimal (aides-dom.mjs), puis le vrai
// voucher (renderVoucher, la même page que l'image PNG) et le vrai message sous le voucher (messageClientVoucher), pour une entreprise et
// un cas. Données inventées : aucun client, hôtel ni partenaire réel.
import { installerDom } from "./aides-dom.mjs";

installerDom();
globalThis.location.search = "?demo";
const E = await import("../src/gestion/js/etat.mjs");
await E.init();
const { renderVoucher, vouchersDuDossier } = await import("../src/gestion/js/views/voucher.mjs");
const { messageClientVoucher } = await import("../src/gestion/js/views/voucher-envoi.mjs");

export { E };
export const HOTEL = "Test Beach Hotel";

// Les sept cas de la matrice : un tour en bateau, deux transferts par la route, trois billets et un combiné privé.
const TRAJETS = {
  transfert_partage: "Shared minivan",
  transfert_prive: "Private minivan",
  billet_partage: "Speedboat",
  billet_prive: "Private speedboat",
  combine_prive: "Private minivan + private speedboat",
};
export const CAS = ["tour_bateau", "transfert_partage", "transfert_prive", "billet_partage_pickup", "billet_partage_sans_pickup", "billet_prive", "combine_prive"];

const bancs = {};
const entite = (slug) => E.etat.brut.entites.find((e) => e.slug === slug);

// Une entreprise de la démo (« agence » = ZTP, « excursions » = Secret, « taxi » = Taxi) et son dossier d'essai.
export async function entreprise(slug) {
  E.changerEntite(entite(slug).id, { naviguer: false });
  if (bancs[slug]) return bancs[slug];
  const partenaire = await E.inserer("partenaires", { nom: "Partenaire Exemple", contact: {} });
  const trajets = {};
  for (const [k, mode] of Object.entries(TRAJETS)) trajets[k] = await E.inserer("trajets", { partenaire_id: partenaire.id, mode, de: "Koh Exemple", vers: "Île Exemple", depart: "10:30", arrivee: "12:00", prix_adulte: 800, actif: true });
  const tour = await E.inserer("prestations", { famille: "excursion", groupe: "Join tour", libelle: "Island tour by longtail", libelle_en: "Island tour by longtail", prix_vente: 1500, unite: "pp", partenaire_id: partenaire.id, details: {}, actif: true });
  const client = await E.inserer("clients", { civilite: "", prenom: "Client", nom: "Exemple Pickup", adresse: "", telephone: "+00000000000", email: "", notes: "" });
  const dossier = await E.inserer("dossiers", { ref: `EX-PICKUP-${slug}`, client_id: client.id, pays: "", bandeau: "", accepte_le: "2026-11-29", annule: false, notes: "" });
  bancs[slug] = { partenaire, trajets, tour, dossier };
  return bancs[slug];
}

// La réservation d'un cas, avec `extra` par-dessus (lieu, libellé, détails, payé sur place…).
export function reservationDuCas(b, cas, extra = {}) {
  const base = { dossier_id: b.dossier.id, partenaire_id: b.partenaire.id, prestation_id: null, trajet_id: null, date_service: "2026-12-10", heure_pickup: "08:00", lieu_pickup: HOTEL, personnes: { adultes: 2, enfants: 0, bebes: 0 }, statut: "confirme", montant_vente: 1600, notes: "", details: {} };
  if (cas === "tour_bateau") return { ...base, prestation_id: b.tour.id, libelle: "Island tour by longtail", ...extra };
  const t = b.trajets[cas.replace(/_(pickup|sans_pickup)$/, "")];
  return { ...base, trajet_id: t.id, libelle: `${t.mode}: ${t.de} → ${t.vers}`, ...(cas === "billet_partage_sans_pickup" ? { lieu_pickup: "" } : {}), ...extra };
}

const lignes = (n) => n.querySelectorAll("p").map((p) => p.textContent.replace(/\s+/g, " ").trim());

// Rend un cas : le modèle du voucher, ses lignes, le message sous le voucher. Chaque appel crée sa réservation dans le dossier d'essai.
export async function rendre(slug, cas, extra = {}) {
  const b = await entreprise(slug);
  const r = await E.inserer("reservations", reservationDuCas(b, cas, extra));
  const x = vouchersDuDossier(b.dossier.id).find((v) => v.reservation.id === r.id);
  if (!x) return { type: null, voucher: [], message: "" };
  return { type: x.type, voucher: lignes(renderVoucher(x)), message: messageClientVoucher(x) };
}

// Ce qui touche au pickup : les lignes du voucher et du message qui en parlent.
export const lignesPickup = (rendu) => ({
  voucher: rendu.voucher.filter((l) => /pick ?up|around/i.test(l)),
  message: rendu.message.split("\n").filter((l) => /pick ?up|around|driver/i.test(l)),
});
