// L'aperçu d'un message type pendant qu'on l'écrit (14.12.2026) : les variables remplies avec un dossier d'exemple, les mêmes que celles que
// l'outil mettra le jour venu. Données fictives seulement. Logique pure, testée dans tests/gestion-atelier.test.js.
import { variablesMessage, remplirGabarit } from "./operations-calc.mjs";
import { variablesVoucher, sansLignesVides } from "./message-voucher-calc.mjs";
import { variablesEntreprise, variableDuChamp, valeurLisible } from "./variables-agence-calc.mjs";

const EXEMPLES = {
  fr: { prenom: "Camille", nom: "Exemple", hotel: "Hôtel Exemple", depose: "Aéroport Exemple", service: "Excursion à la journée", partenaire: "Prestataire Exemple", services: "• Excursion à la journée\n  10 décembre 2026 · 2 adultes · 3600", moyens: "Pour le règlement :\nIBAN XX00 0000 0000" },
  en: { prenom: "Jane", nom: "Example", hotel: "Hotel Example", depose: "Example Airport", service: "Full day tour", partenaire: "Example Operator", services: "• Full day tour\n  10 December 2026 · 2 adults · 3600", moyens: "" },
  th: { prenom: "Jane", nom: "Example", hotel: "Hotel Example", depose: "Example Airport", service: "Full day tour", partenaire: "Example Operator", services: "", moyens: "" },
};
const valeurExemple = (d) => (d.type === "liste" ? (d.choix || [])[0] || "" : d.type === "nombre" ? "2" : d.type === "date" ? "2026-12-10" : d.type === "oui_non" ? true : d.libelle);

export function variablesExemple({ usage = "", langue = "en", reglages = {}, defs = [], devise = "" } = {}) {
  const x = EXEMPLES[langue] || EXEMPLES.en;
  const agence = variablesEntreprise(reglages);
  const champs = (objet) => Object.fromEntries(defs.filter((d) => d.objet === objet && !d.masque_le).map((d) => [d.cle, valeurExemple(d)]));
  const reservation = { libelle: x.service, date_service: "2026-12-10", heure_pickup: "08:00", lieu_pickup: x.hotel, personnes: { adultes: 2, enfants: 1, bebes: 0 }, montant_vente: 3600, details: { drop_off: x.depose }, champs: champs("reservation") };
  const base = variablesMessage({
    reservation, client: { prenom: x.prenom, nom: x.nom, champs: champs("client") }, dossier: { ref: "INV-2026-001", champs: champs("dossier") },
    partenaire: { nom: x.partenaire }, entreprise: { ...agence, nom: agence.entreprise, devise }, langue,
  });
  const bonjour = `${langue === "fr" ? "Bonjour" : "Hello"} ${x.prenom},`;
  const montant = [devise, "3600"].filter(Boolean).join(" ");
  const plus = {
    voucher: variablesVoucher({ reservation, type: "bateau", partage: true, paiement: "sur_place", devise, entreprise: agence.entreprise }),
    reponse: { bonjour, services: x.services, total: montant },
    relance_solde: { bonjour, reste: montant, reference: "INV-2026-001", echeance: valeurLisible("2026-12-01", langue), moyens: x.moyens, signature: agence.entreprise ? `,\n${agence.entreprise}` : "" },
    report_meteo: { le_date: langue === "fr" ? " le 10 décembre 2026" : " on 10 December 2026", raison: langue === "fr" ? " à cause de la météo" : " because of the weather", remboursement: "" },
    commissions: { courses: "• 10 December · Hotel Example → Example Airport · Jane Example · 3600" },
  };
  plus.annulation_meteo = plus.report_meteo;
  for (const cle of ["envoi_facture", "objet_facture", "renvoi_facture", "objet_renvoi_facture", "envoi_devis", "objet_devis"]) plus[cle] = { bonjour, numero: "2026-001", total: montant };
  return { ...base, ...(plus[usage] || {}) };
}
export const apercuMessage = (corps, args) => sansLignesVides(remplirGabarit(corps, variablesExemple(args)));
export const clesDesChamps = (defs) => defs.filter((d) => !d.masque_le).map(variableDuChamp);
