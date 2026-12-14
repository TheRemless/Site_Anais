// Module Banque (01.12.2026) : la logique pure de l'écran. Statuts, regroupement des propositions par mouvement, lien vers la fiche de
// salaire (contrat avec le module Salaires), synthèse du mois pour la fiduciaire et son export CSV, textes des contrôles du relevé.
// Testée par tests/gestion-banque-calc.test.js.
import { N_, tr, pluriel } from "./i18n.mjs";

export const STATUTS_MOUVEMENT = {
  rapproche: N_("Rapproché"),
  propose: N_("À valider"),
  a_expliquer: N_("À expliquer"),
  ignore: N_("Ignoré"),
};

export const TYPES_PART = {
  paiement: N_("Paiement client"),
  commission: N_("Commission reçue"),
  net: N_("Net payé au partenaire"),
  depense: N_("Dépense"),
  salaire: N_("Salaire"),
  transfert: N_("Transfert entre comptes"),
  apport: N_("Apport de l'associée"),
  // Migration 216.
  rembourse_recu: N_("Remboursement d'un partenaire, à reverser au client"),
  rembourse_client: N_("Remboursement fait à un client"),
  retrait: N_("Retrait de l'associée"),
  pret_recu: N_("Prêt de l'associée"),
  pret_rembourse: N_("Remboursement du prêt de l'associée"),
  erreur: N_("Virement reçu par erreur ou renvoyé"),
  autre: N_("Autre"),
};
// Ce qu'une part peut expliquer selon le sens du mouvement (même règle que supabase/functions/banque/rapprocher.js).
export const TYPES_ENTREE = ["paiement", "commission", "apport", "transfert", "autre"];
export const TYPES_SORTIE = ["net", "depense", "salaire", "transfert", "autre"];
// Une ligne de salaire sans « salaires.voir » arrive de la base avec « masque » : son montant, aucun détail (migration 213).
export const DETAIL_SALAIRE = N_("Détail réservé à qui voit les salaires");

const ORDRE = { a_expliquer: 0, propose: 1, rapproche: 2, ignore: 3 };
const c2 = (x) => Math.round(Number(x) * 100);

// Les propositions en attente, groupées par lot, rangées sous leur mouvement.
export function propositionsParMouvement(rapprochements) {
  const parMouvement = new Map();
  for (const r of rapprochements || []) {
    if (r.statut !== "propose") continue;
    const lots = parMouvement.get(r.mouvement_id) || new Map();
    const lot = lots.get(r.lot) || { lot: r.lot, parts: [], confiance: r.confiance, raison: r.raison, origine: r.origine };
    lot.parts.push(r);
    lots.set(r.lot, lot);
    parMouvement.set(r.mouvement_id, lots);
  }
  return new Map([...parMouvement].map(([id, lots]) => [id, [...lots.values()].sort((a, b) => (b.confiance ?? 0) - (a.confiance ?? 0))]));
}

// Ce qui explique déjà un mouvement (parts validées).
export function validesParMouvement(rapprochements) {
  const m = new Map();
  for (const r of rapprochements || []) if (r.statut === "valide") m.set(r.mouvement_id, [...(m.get(r.mouvement_id) || []), r]);
  return m;
}

// Les mouvements, filtrés et rangés : d'abord ce qui attend la personne, puis par date.
export function mouvementsFiltres(mouvements, { filtre = "tous", recherche = "" } = {}) {
  const q = String(recherche || "").trim().toLowerCase();
  return (mouvements || [])
    .filter((m) => filtre === "tous" || m.statut === filtre || (filtre === "entrees" && m.montant > 0) || (filtre === "sorties" && m.montant < 0))
    .filter((m) => !q || `${m.description} ${m.code} ${m.montant}`.toLowerCase().includes(q))
    .sort((a, b) => (filtre === "tous" ? 0 : ORDRE[a.statut] - ORDRE[b.statut]) || a.rang - b.rang);
}

export function compteParStatut(mouvements) {
  const n = { rapproche: 0, propose: 0, a_expliquer: 0, ignore: 0 };
  for (const m of mouvements || []) n[m.statut] = (n[m.statut] || 0) + 1;
  return n;
}

// Les lots qu'on peut valider d'un geste : la meilleure proposition de chaque mouvement, à partir d'une confiance donnée. Une proposition
// de l'IA n'en fait jamais partie, quelle que soit sa confiance (relecture R407-07) : elle se lit et se valide une par une.
// `restes` (restesFiches) : une proposition qui dépasse ce qui reste à rapprocher d'une fiche n'en fait pas partie, et deux propositions
// sur la même fiche n'y entrent que si la fiche les couvre toutes deux. Sinon la base refuse le lot entier (défaut du 02.12.2026).
export function lotsSurs(parMouvement, seuil = 80, restes = null) {
  const lots = [];
  const reste = restes ? new Map(restes) : null;
  for (const [, liste] of parMouvement) {
    const p = liste[0];
    if (!p || p.origine === "ia" || (p.confiance ?? 0) < seuil) continue;
    if (reste && lotEpuise(p, reste)) continue;
    if (reste) consommer(p, reste);
    lots.push(p.lot);
  }
  return lots;
}

// Les propositions de l'IA à cocher d'un geste (décision de Jérémy du 01.12.2026) : la meilleure de chaque mouvement affiché dont la
// première proposition vient de l'IA, jamais une ligne masquée. Le bouton coche seulement : la personne relit, décoche, puis valide.
// Avec `restes`, jamais une proposition que la base refuserait (fiche déjà rapprochée pour tout son montant).
export function lotsIaAffiches(parMouvement, mouvements = [], restes = null) {
  const lots = [];
  const reste = restes ? new Map(restes) : null;
  for (const m of mouvements) {
    const premiere = !m.masque && (parMouvement.get(m.id) || [])[0];
    if (!premiere || premiere.origine !== "ia") continue;
    if (reste && lotEpuise(premiere, reste)) continue;
    if (reste) consommer(premiere, reste);
    lots.push(premiere.lot);
  }
  return lots;
}

// Fiches qu'une part rapproche jusqu'à son montant (même liste que banque_valider_ligne, migration 206).
const FICHES_PLAFONNEES = ["paiement", "net", "commission", "depense", "rembourse_client"];
const cleFiche = (r) => (FICHES_PLAFONNEES.includes(r.cible) && r.cible_id ? `${r.cible}:${r.cible_id}` : "");

// Ce qui reste à rapprocher, en centimes, de chaque fiche visée par une proposition : son montant (totalDe(cible, id), null si l'écran
// ne la connaît pas) moins les parts déjà validées de ce relevé. Une fiche inconnue de l'écran n'y figure pas : la base reste juge.
// L'écran passe aussi les parts validées des autres relevés : la base les compte.
export function restesFiches(rapprochements, totalDe) {
  const restes = new Map();
  const liste = rapprochements || [];
  for (const r of liste) {
    const cle = cleFiche(r);
    if (r.statut !== "propose" || !cle || restes.has(cle)) continue;
    const brut = totalDe(r.cible, r.cible_id);
    if (brut === null || brut === undefined || brut === "" || !Number.isFinite(Number(brut))) continue;
    restes.set(cle, Math.abs(c2(brut)));
  }
  for (const r of liste) {
    const cle = cleFiche(r);
    if (r.statut === "valide" && restes.has(cle)) restes.set(cle, restes.get(cle) - c2(r.montant));
  }
  return restes;
}

const partsParFiche = (lot) => {
  const m = new Map();
  for (const r of lot.parts || []) {
    const cle = cleFiche(r);
    if (cle) m.set(cle, (m.get(cle) || 0) + c2(r.montant));
  }
  return m;
};
// Vrai si le lot demande à une fiche plus que ce qui lui reste : la base le refuserait.
export const lotEpuise = (lot, restes) => [...partsParFiche(lot)].some(([cle, n]) => restes.has(cle) && n > restes.get(cle));
function consommer(lot, restes) {
  for (const [cle, n] of partsParFiche(lot)) if (restes.has(cle)) restes.set(cle, restes.get(cle) - n);
}

// Vrai si ces lots peuvent être validés ensemble : deux propositions sur la même fiche n'y vont que si la fiche les couvre toutes les deux.
export function lotsCompatibles(lots, restes) {
  const reste = new Map(restes);
  return lots.every((p) => !lotEpuise(p, reste) && (consommer(p, reste), true));
}
// Ce qui reste à expliquer d'un mouvement, en centièmes : son montant moins ses parts déjà validées.
export const resteMouvement = (m, valides = []) => Math.abs(c2(m.montant)) - valides.reduce((t, r) => t + c2(r.montant), 0);

// Pourquoi une proposition ne peut pas être validée (nul si elle le peut). Une seule raison, la première qui compte :
//   { code: "devise" | "liee" | "annule" | "epuise" | "reste" | "mouvement", part?, par?: mouvements déjà rapprochés à la fiche, reste?: centièmes }.
// `ctx` : { restes (restesFiches), autreDevise(p), annule(part), parFiche: Map("cible:id" → parts validées), resteMvt }.
export function blocageProposition(p, { restes, autreDevise = () => false, annule = () => false, parFiche = new Map(), resteMvt = Infinity, liees = new Set() }) {
  if (autreDevise(p)) return { code: "devise" };
  // La fiche explique déjà une partie du même mouvement : la base n'en accepte pas une seconde part (index de la migration 205).
  if (p.parts.some((r) => r.cible_id && liees.has(`${r.cible}:${r.cible_id}`))) return { code: "liee" };
  const part = p.parts.find((r) => annule(r));
  if (part) return { code: "annule", part };
  for (const [cle, n] of partsParFiche(p)) {
    if (!restes.has(cle) || n <= restes.get(cle)) continue;
    const reste = Math.max(0, restes.get(cle));
    return { code: reste ? "reste" : "epuise", part: p.parts.find((r) => cleFiche(r) === cle), par: parFiche.get(cle) || [], reste };
  }
  if (p.parts.reduce((t, r) => t + c2(r.montant), 0) > resteMvt) return { code: "mouvement", reste: resteMvt };
  return null;
}

// Contrat avec le module Salaires (session « compta-salaires », 01.12.2026) : la fiche de salaire se crée depuis le mouvement.
// `frais` (facultatif, accepté par le module Salaires) : les frais bancaires du virement, ligne rattachée par frais_de.
// `devise` : celle du compte de la ligne (défaut du 01.12.2026 : la fiche prenait la devise des réglages).
export function lienSalaire(mouvement, frais = 0, devise = "") {
  const texte = (c) => (Math.abs(c) / 100).toFixed(2).replace(/\.00$/, "");
  const f = Math.abs(c2(frais || 0));
  return `#/salaires/nouveau?mouvement=${encodeURIComponent(mouvement.id)}&date=${mouvement.date}&montant=${texte(c2(mouvement.montant))}${f ? `&frais=${texte(f)}` : ""}${/^[A-Za-z]{3}$/.test(devise) ? `&devise=${devise.toUpperCase()}` : ""}`;
}

// Vue du mois pour la fiduciaire : soldes, entrées et sorties par nature, dépenses par catégorie, ce qui reste à expliquer.
export function syntheseMois({ imp, mouvements = [], rapprochements = [], depenses = [], categories = [] }) {
  const valides = rapprochements.filter((r) => r.statut === "valide");
  const parType = {};
  for (const r of valides) parType[r.cible] = (parType[r.cible] || 0) + c2(r.montant);
  const nomCat = new Map(categories.map((c) => [c.cle, c]));
  const parCategorie = new Map();
  for (const d of depenses.filter((x) => !x.annule_le)) {
    const k = d.categorie;
    const e = parCategorie.get(k) || { cle: k, libelle: (nomCat.get(k) || {}).libelle || k, banque: 0, especes: 0, nombre: 0, sans_piece: 0 };
    if (d.moyen === "banque") e.banque += c2(d.montant);
    else e.especes += c2(d.montant);
    e.nombre += 1;
    // Les frais bancaires ont le relevé pour pièce : aucune facture n'est attendue.
    // Une dépense masquée arrive sans sa pièce : on ne la dit pas manquante.
    if (!d.piece && !d.masque && k !== "frais_bancaires") e.sans_piece += 1;
    parCategorie.set(k, e);
  }
  const restant = mouvements.filter((m) => m.statut === "a_expliquer" || m.statut === "propose");
  const entrees = mouvements.filter((m) => m.montant > 0).reduce((t, m) => t + c2(m.montant), 0);
  const sorties = -mouvements.filter((m) => m.montant < 0).reduce((t, m) => t + c2(m.montant), 0);
  return {
    solde_debut: imp ? c2(imp.solde_debut) / 100 : null,
    solde_fin: imp ? c2(imp.solde_fin) / 100 : null,
    entrees: entrees / 100,
    sorties: sorties / 100,
    parType: Object.fromEntries(Object.entries(parType).map(([k, v]) => [k, v / 100])),
    categories: [...parCategorie.values()].map((e) => ({ ...e, banque: e.banque / 100, especes: e.especes / 100, total: (e.banque + e.especes) / 100 })).sort((a, b) => b.total - a.total),
    restant: restant.length,
    montant_restant: restant.reduce((t, m) => t + Math.abs(c2(m.montant)), 0) / 100,
    pret: restant.length === 0 && mouvements.length > 0,
  };
}

// Export pour la fiduciaire : une ligne par mouvement et par part (un dépôt qui couvre trois paiements fait trois lignes), séparateur « ; ».
const cellule = (v) => {
  const s = String(v ?? "");
  // Une cellule qui commence par = + - @ ne devient jamais une formule dans le tableur.
  const sur = /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s) ? `'${s}` : s;
  return /[;"\n\r]/.test(sur) ? `"${sur.replace(/"/g, '""')}"` : sur;
};
export function csvMois({ mouvements = [], rapprochements = [], categories = [] }) {
  const valides = validesParMouvement(rapprochements);
  const nomCat = new Map(categories.map((c) => [c.cle, c.libelle]));
  const lignes = [[tr("Date"), tr("Heure"), tr("Description"), tr("Montant"), tr("Solde"), tr("Statut"), tr("Nature"), tr("Part"), tr("Détail"), tr("Catégorie")]];
  for (const m of [...mouvements].sort((a, b) => a.rang - b.rang)) {
    const parts = valides.get(m.id) || [];
    const base = [m.date, m.heure, m.masque ? tr(DETAIL_SALAIRE) : m.description, Number(m.montant).toFixed(2), Number(m.solde).toFixed(2), tr(STATUTS_MOUVEMENT[m.statut] || m.statut)];
    if (!parts.length) lignes.push([...base, "", "", m.note || "", ""]);
    else for (const p of parts) lignes.push([...base, tr(TYPES_PART[p.cible] || p.cible), Number(p.montant).toFixed(2), p.libelle || "", p.categorie ? nomCat.get(p.categorie) || p.categorie : ""]);
  }
  return `﻿${lignes.map((l) => l.map(cellule).join(";")).join("\r\n")}\r\n`;
}

// Le texte d'un contrôle, d'après son code et ses valeurs (releve.js). `montant` met en forme un montant en centièmes.
export function texteControle(c, montant, { date = (x) => x, mois = (x) => x } = {}) {
  const v = c.valeurs || {};
  switch (c.code) {
    case "compte":
      return c.etat === "ok" ? tr("Le fichier est bien celui du compte {compte}.", { compte: v.attendu }) : tr("Ce fichier est celui du compte {fichier} ({devise}), pas du compte {attendu}.", { fichier: v.fichier, devise: v.devise_fichier || "?", attendu: v.attendu });
    case "lignes_lues":
      return c.etat === "ok" ? tr("{n} lignes lues, aucune illisible.", { n: v.lues }) : tr("Lignes illisibles dans le fichier : {lignes}.", { lignes: (v.illisibles || []).join(", ") });
    case "equation":
      if (v.manque) return tr("Le solde de départ ou de fin manque dans le fichier.");
      return c.etat === "ok" ? tr("{debut} + {entrees} − {sorties} = {fin}", { debut: montant(v.debut), entrees: montant(v.entrees), sorties: montant(v.sorties), fin: montant(v.fin) }) : tr("Départ + entrées − sorties donne {calcule}, le fichier dit {fin} (écart {ecart}).", { calcule: montant(v.calcule), fin: montant(v.fin), ecart: montant(v.ecart) });
    case "solde_courant":
      return c.etat === "ok" ? tr("Le solde de chaque ligne suit la ligne d'avant.") : tr("{n} lignes dont le solde ne suit pas la ligne d'avant.", { n: v.nombre });
    case "totaux":
      if (v.absents) return tr("Le fichier ne donne pas ses totaux : {e} entrées et {s} sorties comptées.", { e: v.entrees, s: v.sorties });
      return c.etat === "ok" ? tr("{e} entrées et {s} sorties, comme les totaux du fichier.", { e: v.entrees, s: v.sorties }) : tr("Le fichier annonce {fe} entrées et {fs} sorties, {e} et {s} lues.", { fe: v.fichier_entrees ? v.fichier_entrees.nombre : "?", fs: v.fichier_sorties ? v.fichier_sorties.nombre : "?", e: v.entrees, s: v.sorties });
    case "doublons":
      if ((v.dans_le_fichier || []).length) return tr("{n} lignes en double dans le fichier.", { n: v.dans_le_fichier.length });
      if ((v.deja_en_base || []).length) return tr("{n} lignes déjà importées avec un autre relevé.", { n: v.deja_en_base.length });
      return tr("Aucune ligne en double.");
    case "reimport":
      if (c.etat === "ok") return tr("Premier import de ce mois pour ce compte.");
      if (!v.reprise) return tr("Ce mois est déjà importé pour ce compte. Le remplacer retire les rapprochements du relevé d'avant.");
      return [
        tr("Ce mois est déjà importé pour ce compte. Le remplacer garde ce qui est déjà fait."),
        v.gardes ? pluriel(v.gardes, N_("{n} ligne traitée est gardée."), N_("{n} lignes traitées sont gardées.")) : "",
        v.perdus ? pluriel(v.perdus, N_("{n} ligne traitée n'est pas dans ce fichier : son rapprochement sera retiré."), N_("{n} lignes traitées ne sont pas dans ce fichier : leur rapprochement sera retiré.")) : "",
      ].filter(Boolean).join(" ");
    case "continuite":
      if (c.etat === "sans_objet") return tr("Pas de relevé du mois d'avant ({mois}) pour comparer le solde de départ.", { mois: mois(v.mois) });
      return c.etat === "ok" ? tr("Le solde de départ suit le solde final de {mois}.", { mois: mois(v.mois) }) : tr("Le solde de départ ({debut}) ne suit pas le solde final de {mois} ({fin}).", { debut: montant(v.debut), mois: mois(v.mois), fin: montant(v.fin_precedent) });
    case "mois_complet":
      if ((v.hors_periode || []).length) return tr("{n} lignes hors de la période du relevé.", { n: v.hors_periode.length });
      return c.etat === "ok" ? tr("Mois complet : relevé demandé après le {fin}.", { fin: date(v.fin) }) : tr("Relevé demandé avant la fin du mois : il peut manquer des lignes.");
    case "codes":
      if ((v.sens_inverse || []).length) return tr("{n} lignes vont dans un sens inattendu pour leur code.", { n: v.sens_inverse.length });
      if ((v.inconnus || []).length) return tr("Codes d'opération inconnus : {codes}.", { codes: [...new Set(v.inconnus.map((x) => x.code))].join(", ") });
      return tr("Tous les codes d'opération sont connus.");
    default:
      return c.code;
  }
}

export const TITRES_CONTROLE = {
  compte: N_("Bon compte"),
  lignes_lues: N_("Lecture"),
  equation: N_("Soldes"),
  solde_courant: N_("Solde ligne à ligne"),
  totaux: N_("Totaux du fichier"),
  doublons: N_("Doublons"),
  reimport: N_("Mois déjà importé"),
  continuite: N_("Suite du mois d'avant"),
  mois_complet: N_("Mois complet"),
  codes: N_("Codes d'opération"),
};

// Mois voisins (AAAA-MM).
export const moisDecale = (periode, n) => {
  const [a, m] = periode.split("-").map(Number);
  const d = new Date(Date.UTC(a, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};

// Adresse de l'écran : sans compte (aucun encore créé), pas de « compte=null ».
export const adresseBanque = ({ compteId, periode, onglet }) => `#/banque?${compteId ? `compte=${compteId}&` : ""}mois=${periode}&vue=${onglet}`;

// Les questions et raisons de l'IA citent les dates en AAAA-MM-JJ (celles du relevé) : elles s'affichent au format de l'outil.
export const datesLisibles = (texte, formatDate) => String(texte ?? "").replace(/(?<!\d)(\d{4}-\d{2}-\d{2})(?!\d)/g, (iso) => formatDate(iso));

// Devise proposée pour un nouveau compte : celle d'un compte déjà ouvert, sinon la devise du pays (facture locale). Jamais la devise de
// facturation de l'agence (CHF chez Zwald pour un compte en THB, défaut du 01.12.2026) : sans rien de sûr, le champ reste à remplir.
export function deviseCompteProposee(comptes = [], reglages = {}) {
  const sure = (x) => (/^[A-Za-z]{3}$/.test(String(x || "")) ? String(x).toUpperCase() : "");
  return sure((comptes.find((c) => c.actif && sure(c.devise)) || {}).devise) || sure(((reglages || {}).facture_locale || {}).devise);
}
