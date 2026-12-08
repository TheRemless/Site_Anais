// Textes anglais des documents du relevé par partenaire (PDF et tableur) : la fiduciaire les lit en anglais (Jérémy, 01.12.2026),
// quelle que soit la langue de l'interface. Fonctions pures.
import { dateEn } from "./fiduciaire-calc.mjs";
import { versementsDe } from "./releves-calc.mjs";

const MOIS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const moisEn = (mois) => `${MOIS[Number(mois.slice(5, 7)) - 1]} ${mois.slice(0, 4)}`;

// « -1,234.50 » : le signe moins est un trait d'union, lisible dans un tableur comme dans un PDF. La devise est dite dans les titres.
const nombres = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const montantEn = (v) => (v === null || v === undefined ? "" : nombres.format(Number(v) || 0));

// Les titres et les phrases des pages du PDF.
export const PDF = {
  titre: "PARTNER STATEMENT",
  titreSynthese: "MONTHLY SUMMARY",
  partenaire: "Partner",
  version: (n) => `Version ${n}`,
  suite: (periode, n) => `Partner statement, ${periode}, version ${n}`,
  suiteSynthese: (periode) => `Monthly summary, ${periode}`,
  nombre: (n) => `${n} partner statement(s)`,
  nomManque: "Partner name missing",
  selectionPartielle: (n, total) => `Partial selection, ${n} of ${total} partners`,
  titreCondense: "PARTNER STATEMENTS",
  envoye: (date) => `sent ${date}`,
  continue: (nom, n) => `${nom}, version ${n} (continued)`,
  resteNet: (montant, devise) => `Not recorded as paid to the partner: ${montant} ${devise}`,
  resteCommission: (montant, devise) => `Still to receive from the partner: ${montant} ${devise}`,
  totalReleve: (n, sans) => `Total, ${n} ${n === 1 ? "service" : "services"}${sans ? `, ${sans} without invoice` : ""}`,
  regle: "Balance is money in minus money out. Amounts still to pay or to receive are not part of it.",
  partiel: (n, total) => `Partial summary: it covers only ${n} of the ${total} partner statements of the month.`,
  totalPartiel: "Total of selected partners",
  sansNonInclus: (n) => `${n} ${n === 1 ? "service" : "services"} of the month without a provider ${n === 1 ? "is" : "are"} not included.`,
  revision: (n, date) => `Revised statement. It replaces version ${n} sent on ${date}. The changes are listed after the totals.`,
  vide: "No service remains on this statement.",
  colonnes: [["pc-date", "Service date"], ["pc-ref", "Booking"], ["pc-service", "Service"], ["pc-factures", "Invoice / credit note"], ["pc-num", "Sale"], ["pc-num", "Net paid"], ["pc-num", "Commission received"], ["pc-num", "Agency share"]],
  synthese: [["pc-service", "Partner"], ["pc-num pc-court", "Services"], ["pc-num", "Money in"], ["pc-num", "Money out"], ["pc-num", "Balance"], ["pc-num", "Agency share"], ["pc-num", "Invoiced"], ["pc-num pc-court", "No invoice"], ["pc-ref", "Statement"]],
  entrees: "Money in: commissions received",
  sorties: "Money out: net amounts paid",
  solde: "Balance (in minus out)",
  part: "Agency share",
  facture: "Invoiced, net of credit notes",
  resume: (n, vente, resteNet, resteCommission, devise) => `${n} service(s), total sale ${vente} ${devise}. Not recorded as paid to the partner: ${resteNet} ${devise}. Still to receive from the partner: ${resteCommission} ${devise}. These outstanding amounts are not part of the balance.`,
  sansFacture: (n) => `${n} service(s) without an invoice, shown in the table.`,
  changements: (n) => `Changes since version ${n}`,
  colonnesChangements: ["Booking", "Service", "Change"],
  total: "Total",
  rangeeSansPartenaire: "No provider",
  aucunReleve: "none",
  sansPartenaire: (n) => `${n} service(s) of the month have no provider and appear on no statement:`,
  colonnesSansPartenaire: [["pc-ref", "Booking"], ["pc-date", "Service date"], [null, "Service"]],
  page: (i, n) => `Page ${i} of ${n}`,
};

const RAISONS = {
  commission_non_recue: "commission not received yet",
  date_reception: "reception date missing",
  prix_vente: "sale price missing",
  prix_vente_devise: "sale price in company currency missing",
  client_non_solde: "client has not paid in full",
  prestataire_non_paye: "no payment to the provider recorded",
  prestataire_partiel: "provider recorded as paid in part",
  sortie_banque_attend: "bank payment awaiting an answer",
  marge_nulle: "no margin",
};

// Le net prévu à 0 ne se « paie » pas : le dire, plutôt que « pas encore payé » (relecture R446-05).
// Même règle que fiduciaire-textes.mjs (netAZero).
const netAZero = (l) => l.net_prevu !== null && l.net_prevu !== undefined && Number(l.net_prevu) === 0 && !(Number(l.net_paye) > 0);
const raison = (l, m) => (m === "prestataire_partiel" ? `${RAISONS[m]}, ${montantEn(l.reste_net)} not recorded as paid` : m === "prestataire_non_paye" && netAZero(l) ? "net agreed is 0, to be confirmed" : RAISONS[m] || m);

// Ce qu'il faut savoir d'une ligne, en quelques mots.
export function notesLigne(l) {
  const notes = [];
  if (l.origine === "autre") notes.push("Provider changed on this service: only the documents issued to you are listed");
  if (l.origine === "supprime") notes.push("Service deleted: only the documents issued are listed");
  // Dossier vendu dans une autre devise (migration 285) : la colonne « Sale » porte le prix converti, la note dit le prix d'origine.
  if (l.devise_vente && l.vente_origine !== null && l.vente_origine !== undefined) notes.push(`Sold ${l.devise_vente} ${montantEn(l.vente_origine)}`);
  // La vente d'un service annulé reste visible, barrée sur le PDF, et la ligne dit qu'elle n'entre pas dans le total (R468-13). Le net et la
  // commission d'un annulé, eux, comptent : la mention ne parle que de la vente.
  if (l.annule) notes.push(l.origine === "service" && l.vente !== null && l.vente !== undefined && l.vente !== "" ? "Cancelled, sale not in the total" : "Cancelled");
  if (l.signal === "sans_facture") notes.push(l.manque.length ? `No invoice yet: ${l.manque.map((m) => raison(l, m)).join(", ")}` : "No invoice yet");
  if (l.signal === "ecart") notes.push(l.part === null ? "Invoiced, to be reviewed" : `Agency share ${montantEn(l.part)}, invoiced ${montantEn(l.facture)}`);
  return notes;
}

export const paiementsEn = (l) => versementsDe(l).map((v) => ({ date: v.date ? dateEn(v.date) : "", montant: v.montant }));

const CHAMPS = {
  date_service: "Service date",
  dossier: "Booking",
  libelle: "Service",
  annule: "Cancelled",
  sur_place: "Paid to the provider",
  vente: "Sale",
  net_prevu: "Net agreed",
  net_paye: "Net paid",
  paiements: "Payments",
  commission_prevue: "Commission expected",
  commission_recue: "Commission received",
  commission_recue_le: "Commission received on",
  part: "Agency share",
  factures: "Invoices and credit notes",
};
const MONTANTS = new Set(["vente", "net_prevu", "net_paye", "commission_prevue", "commission_recue", "part"]);
export function valeurEn(champ, v) {
  if (v === null || v === "") return "none";
  if (typeof v === "boolean") return v ? "yes" : "no";
  if (MONTANTS.has(champ)) return montantEn(v);
  if (champ === "date_service" || champ === "commission_recue_le") return dateEn(v);
  if (champ === "factures" || champ === "paiements") return v.split(" + ").map((x) => { const [a, montant] = x.split(" "); return `${champ === "paiements" ? dateEn(a) : a} (${montantEn(montant)})`.trim(); }).join(" + ");
  return String(v);
}

// Une phrase par changement, pour la version révisée d'un relevé envoyé.
export function changementsEn(changements) {
  return changements.map((c) => ({
    dossier: c.ligne.dossier || "",
    libelle: c.ligne.libelle,
    texte: c.type === "ajoute" ? "Added to the statement" : c.type === "retire" ? "Removed from the statement" : c.champs.map((x) => `${CHAMPS[x.champ] || x.champ}: ${valeurEn(x.champ, x.avant)} > ${valeurEn(x.champ, x.apres)}`).join("; "),
  }));
}
