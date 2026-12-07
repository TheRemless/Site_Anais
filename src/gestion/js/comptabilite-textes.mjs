// Les mots de la clôture d'un mois : ce que dit chaque étape, et ce qui bloque une facture.
import { tr, N_, pluriel, langueActive } from "./i18n.mjs";
import { MANQUE } from "./fiduciaire-textes.mjs";

// Le nom court d'une étape (ligne de la feuille de clôture).
export const NOMS_ETAPES = {
  import: N_("Relevé bancaire"),
  expliquer: N_("Mouvements expliqués"),
  services: N_("Services complets"),
  sans_date: N_("Montants sans date"),
  introuvables: N_("Retrouvé en banque"),
  clients: N_("Clients"),
  commissions: N_("Commissions"),
  du: N_("Partenaires payés"),
  factures: N_("Factures fiduciaire"),
  envoi: N_("Envoi des factures"),
  releves: N_("Relevés par partenaire"),
  salaires: N_("Salaires"),
};
// Ce qui se dit quand l'étape est faite.
const FAIT = {
  import: N_("Importé"),
  expliquer: N_("Tous expliqués"),
  services: N_("Rien ne manque"),
  clients: N_("Tous à jour"),
  commissions: N_("Toutes reçues"),
  du: N_("Tout est payé"),
  factures: N_("Toutes créées"),
  envoi: N_("Toutes envoyées"),
  releves: N_("Tous envoyés"),
  salaires: N_("Toutes les fiches émises"),
};
// Ce qui reste, avec son nombre. Le montant s'affiche à part.
const RESTE = {
  expliquer: [N_("{n} mouvement à expliquer"), N_("{n} mouvements à expliquer")],
  services: [N_("{n} service à compléter"), N_("{n} services à compléter")],
  sans_date: [N_("{n} montant en attente sans date"), N_("{n} montants en attente sans date")],
  introuvables: [N_("{n} montant noté, introuvable en banque"), N_("{n} montants notés, introuvables en banque")],
  clients: [N_("{n} client à encaisser"), N_("{n} clients à encaisser")],
  commissions: [N_("{n} commission à recevoir"), N_("{n} commissions à recevoir")],
  du: [N_("{n} partenaire à payer"), N_("{n} partenaires à payer")],
  envoi: [N_("{n} facture à envoyer"), N_("{n} factures à envoyer")],
  salaires: [N_("{n} fiche de salaire à émettre"), N_("{n} fiches de salaire à émettre")],
};
const CREER = [N_("{n} facture à créer"), N_("{n} factures à créer")];
const BLOQUEES = [N_("{n} facture bloquée"), N_("{n} factures bloquées")];
const RELEVES = {
  preparer: [N_("{n} relevé à préparer"), N_("{n} relevés à préparer")],
  envoyer: [N_("{n} relevé à envoyer"), N_("{n} relevés à envoyer")],
  modifies: [N_("{n} relevé modifié depuis l'envoi"), N_("{n} relevés modifiés depuis l'envoi")],
};

// La phrase d'une étape.
export function texteEtape(e) {
  if (e.etat === "illisible") return tr("Lecture impossible");
  if (e.cle === "import") return e.etat === "fait" ? tr(FAIT.import) : e.partiel ? tr("Importé avant la fin du mois") : e.etat === "attente" ? tr("À importer à la fin du mois") : tr("À importer");
  // Seulement des services pas encore faits : rien à réclamer, mais pas « tout reçu » non plus.
  if (e.cle === "commissions" && e.etat === "attente") return pluriel(e.aVenir, N_("{n} commission à venir"), N_("{n} commissions à venir"));
  if (e.etat !== "a_faire") return tr(FAIT[e.cle]);
  // Les bloquées sont le vrai travail : au même niveau que celles qu'un clic suffit à créer (RC-C08).
  if (e.cle === "factures") return [e.pretes ? pluriel(e.pretes, ...CREER) : "", e.bloquees ? (e.pretes ? pluriel(e.bloquees, N_("{n} bloquée"), N_("{n} bloquées")) : pluriel(e.bloquees, ...BLOQUEES)) : ""].filter(Boolean).join(", ");
  // Tout ce qui reste, pas seulement le premier : « 1 relevé à envoyer » à côté d'un compteur 4 cachait les 3 à préparer.
  if (e.cle === "releves") return ["modifies", "envoyer", "preparer"].filter((k) => e[k]).map((k) => pluriel(e[k], ...RELEVES[k])).join(", ");
  return pluriel(e.n, ...RESTE[e.cle]);
}

export const MANQUES = {
  prestataire: N_("{n} sans prestataire"),
  prix: N_("{n} sans prix"),
  net: N_("{n} sans prix net"),
};
// Ce qui bloque une facture, en peu de mots (l'écran Fiduciaire dit le reste, ligne par ligne).
const CAUSES = {
  sans_prestataire: N_("{n} sans prestataire"),
  sans_adresse: N_("{n} sans l'adresse du prestataire"),
  partenaire_change: N_("{n} dont le prestataire a changé"),
  service_supprime: N_("{n} dont le service est supprimé"),
  avoir: N_("{n} à corriger par un avoir"),
  prix_vente_devise: N_("{n} au prix à convertir"),
};
// Un motif que cet écran ne connaît pas (le calcul de la fiduciaire peut en ajouter) se dit avec les mots de l'écran Fiduciaire.
const autreMotif = (code, n) => (MANQUE[code] ? tr("{n} : {motif}", { n, motif: tr(MANQUE[code]) }) : tr("{n} au calcul à revoir", { n }));
// Une cause hors de cette liste est toujours un service déjà facturé que le calcul ne confirme plus : le dire, sinon elle se lit comme une attente.
const minuscule = (t) => t.charAt(0).toLowerCase() + t.slice(1);
const texteCause = (code, n) => (CAUSES[code] ? tr(CAUSES[code], { n }) : MANQUE[code] ? tr("{n} déjà facturé, à revoir ({motif})", { n, motif: minuscule(tr(MANQUE[code])) }) : autreMotif(code, n));
// Ce que les factures du mois attendent encore avant de pouvoir exister.
const ATTENTES = {
  commission_non_recue: [N_("{n} attend la commission"), N_("{n} attendent la commission")],
  date_reception: N_("{n} sans date de réception"),
  prix_vente: N_("{n} sans prix"),
  client_non_solde: [N_("{n} attend le paiement du client"), N_("{n} attendent le paiement du client")],
  prestataire_non_paye: [N_("{n} attend le paiement du prestataire"), N_("{n} attendent le paiement du prestataire")],
  prestataire_partiel: [N_("{n} avec un prestataire payé en partie"), N_("{n} avec un prestataire payé en partie")],
  marge_nulle: N_("{n} sans marge"),
};

const texteAttente = (code, n) => {
  const t = ATTENTES[code];
  if (!t) return autreMotif(code, n);
  return Array.isArray(t) ? pluriel(n, ...t) : tr(t, { n });
};

// Une facture à créer peut avoir beaucoup de raisons d'attendre. À l'écran : les deux qui bloquent le plus de factures. Le reste se déplie.
const MOTIFS_VUS = 2;
const causesBloquantes = (e) => {
  const n = new Map();
  for (const l of e.lignes) if (l.cause) n.set(l.cause, (n.get(l.cause) || 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1]).map(([c, x]) => texteCause(c, x));
};
export const motifsReplies = (e) => (e.cle !== "factures" || e.etat !== "a_faire" ? [] : [...causesBloquantes(e).slice(MOTIFS_VUS), ...[...e.attente].sort((a, b) => b.n - a.n).map((a) => texteAttente(a.code, a.n))]);

// Le détail d'une étape, en une ou deux courtes phrases : de quoi savoir par où commencer sans ouvrir l'écran. `sommes` : le texte d'une liste de montants.
export function precisions(e, { nomMois = "", sommes = () => "" } = {}) {
  const t = [];
  if (e.etat !== "a_faire") return t;
  if (e.cle === "services") t.push(Object.keys(MANQUES).map((k) => [k, e.lignes.filter((l) => l.manques.includes(k)).length]).filter(([, n]) => n).map(([k, n]) => tr(MANQUES[k], { n })).join(", "));
  if (e.cle === "introuvables" && e.sans) t.push(pluriel(e.sans, N_("{n} sans moyen de paiement"), N_("{n} sans moyen de paiement")));
  if (e.cle === "sans_date") t.push(tr("Sans date, aucun mois ne les compte"));
  if (e.cle === "expliquer" && e.proposes) t.push(pluriel(e.proposes, N_("{n} proposé, à relire"), N_("{n} proposés, à relire")));
  if (e.cle === "factures") {
    const bloquees = causesBloquantes(e).slice(0, MOTIFS_VUS);
    if (bloquees.length) t.push(tr("Bloquées : {causes}", { causes: bloquees.join(", ") }));
  }
  if (e.cle === "commissions" && e.aVenir) t.push(tr("{n} à venir, pas encore comptées", { n: e.aVenir }));
  if (e.sansMontant) t.push(tr("{n} sans commission prévue", { n: e.sansMontant }));
  if (e.avant && e.avant === e.lignes.length && e.cle !== "du" && e.cle !== "commissions") t.push(tr("Tout date d'avant {mois}", { mois: nomMois }));
  else if (e.avant && !(e.montantsAvant && !e.montantsAvant.some((m) => Number(m.montant)))) t.push(e.montantsAvant ? tr("Dont {montant} d'avant {mois}", { montant: sommes(e.montantsAvant), mois: nomMois }) : tr("Dont {n} d'avant {mois}", { n: e.avant, mois: nomMois }));
  return t;
}

// « de novembre », « d'octobre », « in November » : le mois après sa préposition.
// Le message au partenaire pour une commission que personne n'a notée. En anglais, la langue des partenaires. Ce qu'il faut pour retrouver le service : la date,
// le service, la référence, le prénom du client et l'initiale de son nom (jamais le nom entier), le montant.
const jourAnglais = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const montantAnglais = (n, devise) => `${devise} ${Number(n).toLocaleString("en-US", { minimumFractionDigits: Number.isInteger(Number(n)) ? 0 : 2, maximumFractionDigits: 2 })}`;
export function messagePartenaire({ partenaire, devise, lignes }) {
  const qui = (c) => [c.prenom, c.nom && `${[...c.nom.trim()][0]}.`].filter(Boolean).join(" ");
  const services = lignes.map((l) => `- ${[jourAnglais(l.date), l.service, l.client && qui(l.client) && `guest ${qui(l.client)}`, l.ref && `booking ${l.ref}`].filter(Boolean).join(", ")}: ${montantAnglais(l.montant, devise)}`);
  const total = lignes.length > 1 ? `\n\nTotal: ${montantAnglais(lignes.reduce((s, l) => s + Math.round(l.montant * 100), 0) / 100, devise)}` : "";
  return `Hello${partenaire ? ` ${partenaire}` : ""}, we have not received ${lignes.length > 1 ? "these commissions" : "this commission"} yet:\n\n${services.join("\n")}${total}\n\nCould you please tell us when ${lignes.length > 1 ? "they were or will be" : "it was or will be"} paid? Thank you.`;
}

export const deMois = (mois) => (langueActive() !== "fr" ? `in ${mois}` : /^[aàâoô]/i.test(mois) ? `d'${mois}` : `de ${mois}`);

// Les postes du passage « du service à la banque ».
export const TEXTES_POSTES = {
  commission: {
    prevu: N_("Commissions des services {demois}"),
    pas_encore: N_("Pas encore reçues"),
    ecarts: N_("Reçu différent du prévu"),
    annules: N_("Reçues sur des services annulés"),
    avant: N_("Reçues avant {mois}"),
    apres: N_("Reçues après {mois}"),
    sans_date: N_("Reçues, sans date notée"),
    autres_mois: N_("Reçues en {mois} pour d'autres mois"),
    total: N_("Reçues en {mois}"),
    banque: N_("Retrouvées en banque"),
  },
  net: {
    prevu: N_("À payer pour les services {demois}"),
    pas_encore: N_("Pas encore payés"),
    ecarts: N_("Payé différent du prévu"),
    annules: N_("Payés sur des services annulés"),
    avant: N_("Payés avant {mois}"),
    apres: N_("Payés après {mois}"),
    sans_date: N_("Payés, sans date notée"),
    autres_mois: N_("Payés en {mois} pour d'autres mois"),
    total: N_("Payés en {mois}"),
    banque: N_("Retrouvés en banque"),
  },
};
// Ce qui ne se cherche pas dans la banque ce mois-ci, dit à part : la différence ne compte que ce qui devrait y être.
export const TEXTES_APART = {
  commission: { hors: N_("Reçues hors banque"), sans: N_("Moyen de paiement pas noté"), ailleurs: N_("Passées en banque un autre mois"), plusieurs: N_("Reçues en plusieurs fois, impossible de conclure"), retrouver: N_("À retrouver en banque") },
  net: { hors: N_("Payés hors banque"), sans: N_("Moyen de paiement pas noté"), ailleurs: N_("Passés en banque un autre mois"), plusieurs: N_("Payés en plusieurs fois, impossible de conclure"), retrouver: N_("À retrouver en banque") },
};
export const TEXTES_ECARTS = {
  commission: { pas_vu: N_("Noté reçu, pas retrouvé en banque"), pas_note: N_("En banque, pas noté reçu ce mois-ci"), different: N_("Montants différents") },
  net: { pas_vu: N_("Noté payé, pas retrouvé en banque"), pas_note: N_("En banque, pas noté payé ce mois-ci"), different: N_("Montants différents") },
};
