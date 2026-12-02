// Payer les partenaires (01.12.2026, migration 236) : ce qu'on doit pour chaque service réglé chez nous, l'enregistrement d'un paiement
// (montant, date, moyen, référence) et la liste des paiements faits, pour retrouver une sortie du compte bancaire.
// Demande de Jérémy (comptabilité de novembre 2026) : « on voit des sorties dans notre compte bancaire mais on n'arrive pas à trouver à quoi ça
// correspond », et dans le dossier « voir facilement ce qu'on doit payer au partenaire et enregistrer le paiement sans aller modifier un voucher ».
// Logique pure, sans navigateur ni base : les vues appellent ces fonctions puis écrivent dans `reservations_nets` les valeurs rendues.
// Un service payé sur place n'est jamais ici : c'est le partenaire qui nous doit une commission (encaisser-calc.mjs).
import { arrondi } from "./calc.mjs";
import { N_ } from "./i18n.mjs";

export const NOTE_PAIEMENT_MAX = 200;

const nombre = (v) => (v === null || v === undefined || v === "" ? null : Number(v));

// Les versements d'un service (migration 236) : [{ date, montant, moyen, note, lot }]. Ils ne font foi que si leur somme égale le net payé :
// un net payé corrigé à la main depuis (fiche du service) les rend caducs, la ligne redevient un seul paiement.
export function versementsDe(n) {
  const liste = Array.isArray(n && n.paye_versements) ? n.paye_versements.filter((v) => v && Number(v.montant) > 0) : [];
  const paye = nombre(n && n.net_paye);
  return liste.length && paye !== null && arrondi(liste.reduce((s, v) => s + Number(v.montant), 0)) === arrondi(paye) ? liste : [];
}

// L'état d'un service envers son prestataire. `n` : sa ligne de nets ou null.
//   sans_net : le net n'est pas connu, rien ne peut être payé ; rien : net de 0, rien à payer ; a_payer : rien de payé ;
//   partiel : payé en partie ; paye : soldé.
// Un net payé sans net prévu (ancienne saisie) est « paye » : l'argent est sorti, il ne reste rien à réclamer.
// `horsDu` : le service ne compte plus dans le dû (annulé, dossier annulé, passé « sur place ») mais un net a été payé : rien ne reste à
// payer, et la ligne se montre pour que l'argent sorti se voie (à se faire rendre).
export function ligneAPayer(r, n, { horsDu = false } = {}) {
  const prevu = nombre(n && n.net_prevu);
  const paye = nombre(n && n.net_paye);
  const reste = prevu === null || horsDu ? 0 : Math.max(0, arrondi(prevu - (paye || 0)));
  const etat = horsDu ? "paye" : prevu === null ? (paye ? "paye" : "sans_net") : reste === 0 ? (paye || prevu > 0 ? "paye" : "rien") : paye ? "partiel" : "a_payer";
  // Payé au-delà du net prévu, ou payé sans net prévu (relecture R404-03) : cet argent ne réduit le reste d'aucun autre service, il se
  // montre à part pour ne pas disparaître.
  const trop = !horsDu && prevu !== null && paye && paye > prevu ? arrondi(paye - prevu) : 0;
  const sansPrevu = !horsDu && prevu === null && paye ? arrondi(paye) : 0;
  return {
    reservation: r, partenaire_id: r.partenaire_id || null, prevu, paye: paye || 0, reste, etat, horsDu, trop, sansPrevu,
    paye_le: (n && n.paye_le) || null, moyen: (n && n.paye_moyen) || null, note: (n && n.paye_note) || "", lot: (n && n.paye_lot) || null, versements: versementsDe(n),
  };
}

// Compte pour le dû : pas annulé, pas payé sur place. `ecartees` : les dossiers annulés.
export const compteDansDu = (r, ecartees = new Set()) => !!r && r.statut !== "annule" && !r.paye_sur_place && !ecartees.has(r.dossier_id);

// Ce qu'un dossier doit à ses partenaires : une ligne par service réglé chez nous, par date du service.
// Un service qui ne compte plus (annulé, dossier annulé, passé « sur place ») reste listé si un net a été payé : `horsDu`.
// Renvoie { lignes, prevu, paye, reste, sansNet, aPayer, trop, sansPrevu } ; `aPayer` : les lignes où il reste quelque chose ; `trop` :
// payé au-delà du net prévu ; `sansPrevu` : payé sans net prévu.
export function aPayerDuDossier(reservations, netDe, { dossierAnnule = false } = {}) {
  const lignes = (reservations || [])
    .filter((r) => r && r.partenaire_id)
    .map((r) => {
      const n = netDe(r);
      const dans = compteDansDu(r) && !dossierAnnule;
      return dans || nombre(n && n.net_paye) ? ligneAPayer(r, n, { horsDu: !dans }) : null;
    })
    .filter(Boolean)
    .sort((a, b) => String(a.reservation.date_service || "9999").localeCompare(String(b.reservation.date_service || "9999")));
  const somme = (k, liste = lignes) => arrondi(liste.reduce((s, l) => s + (l[k] || 0), 0));
  return { lignes, prevu: somme("prevu", lignes.filter((l) => !l.horsDu)), paye: somme("paye"), reste: somme("reste"), sansNet: lignes.filter((l) => l.etat === "sans_net").length, aPayer: lignes.filter((l) => l.reste > 0), trop: somme("trop"), sansPrevu: somme("sansPrevu") };
}

// Contrôle d'un paiement avant de l'écrire. `lignes` : celles de ligneAPayer ; `montant` : nombre saisi, lu seulement pour UN service
// (plusieurs services d'un coup se soldent chacun de son reste : le total du virement est leur somme).
// Renvoie null ou { champ: "montant" | "date" | "note", code }.
export function erreurPaiement(lignes, { montant = null, date = "", note = "" } = {}, ajd = "") {
  if (!lignes || !lignes.length || lignes.some((l) => !(l.reste > 0))) return { champ: "montant", code: "rien" };
  if (lignes.length === 1) {
    if (montant === null || montant === undefined || Number.isNaN(Number(montant))) return { champ: "montant", code: "vide" };
    // Après arrondi (relecture R404-04) : 0,004 n'est pas un paiement, il écrivait un versement de 0 et effaçait la référence du vrai.
    if (!(arrondi(Number(montant)) > 0)) return { champ: "montant", code: "nul" };
    if (arrondi(Number(montant)) > lignes[0].reste) return { champ: "montant", code: "trop" };
  }
  // 50 versements au plus par service (contrainte de la migration 236, relecture R404-05) : dit ici, pas par le message brut de la base.
  if (lignes.some((l) => Math.max((l.versements || []).length, l.paye ? 1 : 0) >= VERSEMENTS_MAX)) return { champ: "montant", code: "max" };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || "")) return { champ: "date", code: "date" };
  if (ajd && date > ajd) return { champ: "date", code: "futur" };
  if (String(note || "").trim().length > NOTE_PAIEMENT_MAX) return { champ: "note", code: "long" };
  return null;
}

// Les valeurs à écrire, par réservation : [{ reservation_id, valeurs }]. `lot` : un identifiant neuf, le même pour tous les services du geste.
// Un seul service : `montant` s'ajoute à ce qui est déjà payé (versement partiel possible). Plusieurs : chacun est soldé de son reste.
// Chaque versement s'ajoute à `paye_versements` avec SON montant : la date, le moyen, la référence et le lot des colonnes sont ceux du
// dernier. Un net déjà payé sans versement connu (ancienne saisie) devient le premier versement, à sa date.
export function valeursPaiement(lignes, { montant = null, date, moyen = null, note = "", lot, lotAncien = null }) {
  const texte = String(note || "").trim();
  return lignes.map((l) => {
    const part = lignes.length === 1 ? arrondi(Number(montant)) : l.reste;
    const avant = l.versements && l.versements.length ? l.versements : l.paye > 0 ? [{ date: l.paye_le || null, montant: l.paye, moyen: l.moyen || null, note: l.note || null, lot: l.lot || lotAncien || null }] : [];
    const versements = [...avant, { date, montant: part, moyen: moyen || null, note: texte || null, lot }];
    return { reservation_id: l.reservation.id, valeurs: { net_paye: arrondi(l.paye + part), paye_le: date, paye_moyen: moyen || null, paye_note: texte || null, paye_lot: lot, paye_versements: versements } };
  });
}

// Annuler un paiement saisi par erreur : le net prévu reste, tout ce qui dit « payé » s'efface.
export const VALEURS_ANNULATION_PAIEMENT = { net_paye: null, paye_le: null, paye_moyen: null, paye_note: null, paye_lot: null, paye_versements: null };

// Annuler UN paiement : seuls les versements de CE lot s'en vont, les autres restent avec leur date et leur référence (essai sur
// Gestion-Test du 01.12.2026, puis relecture R404-01 : par lot, jamais par un rang lu à l'écran). `lot` vide : tout ce qui est payé
// s'efface. Renvoie les valeurs à écrire, ou null quand il n'y a rien à faire (rien de payé, lot absent : rejouer est sans effet).
export function valeursSansLot(l, lot = null) {
  if (!l.paye) return null;
  if (!lot) return VALEURS_ANNULATION_PAIEMENT;
  // Un ancien net payé sans versement noté n'a que le lot de sa colonne.
  if (!l.versements.length) return l.lot === lot ? VALEURS_ANNULATION_PAIEMENT : null;
  const restants = l.versements.filter((v) => v.lot !== lot);
  if (restants.length === l.versements.length) return null;
  if (!restants.length) return VALEURS_ANNULATION_PAIEMENT;
  const dernier = restants[restants.length - 1];
  return { net_paye: arrondi(restants.reduce((s, v) => s + Number(v.montant), 0)), paye_le: dernier.date || null, paye_moyen: dernier.moyen || null, paye_note: dernier.note || null, paye_lot: dernier.lot || null, paye_versements: restants };
}

// ---- Les règles de la base, rejouées pour la démonstration (store-local) ---------------------------------------------------------------
// Les refus de nets_payer, de nets_annuler_paiement et des gardes de la migration 236, mot pour mot : la base les lève en français, l'écran
// les reconnaît pour les dire dans sa langue (relecture R404-10).
export const REFUS_BASE = {
  introuvable: N_("Service introuvable, ou sans net à payer"),
  hors_du: N_("Ce service ne compte plus dans le dû : annulé ou payé sur place"),
  futur: N_("La date du paiement ne peut pas être dans le futur"),
  sans_net: N_("Net à saisir avant de payer ce service"),
  rien: N_("Rien à payer : montant nul, ou service déjà réglé"),
  trop: N_("Le montant dépasse ce qui reste à payer"),
  max: N_("50 versements au plus pour un service"),
  long: N_("Référence trop longue"),
  rapproche: N_("Ce paiement est rapproché d'une ligne de banque : rouvrez d'abord le mouvement dans Banque"),
};
export const VERSEMENTS_MAX = 50;
// Le refus de la base contenu dans un message d'erreur, ou null : la vue le traduit, sinon elle montre le message tel quel.
export const refusBase = (message) => Object.values(REFUS_BASE).find((t) => String(message || "").includes(t)) || null;

// Conflit passager entre deux gestes simultanés : la base a annulé celui-ci EN ENTIER pour débloquer l'autre (interblocage 40P01, par
// exemple avec une validation en lot de la Banque) ou n'a pas pu l'ordonner (40001). Rien n'est écrit : le geste se rejoue tel quel, avec
// la même clé de lot, sans risque de payer deux fois (nets_payer ignore un lot déjà écrit).
export const conflitPassager = (err) => !!err && (["40P01", "40001"].includes(err.code) || /deadlock detected|could not serialize access/i.test(err.message || ""));

// Comme nets_payer : `lignes` [{ reservation_id, montant? }] (sans montant, le service est soldé). Tout est contrôlé sur les données du
// moment avant la première écriture : une erreur n'écrit rien (lot tout ou rien). Le même lot rejoué est sans effet.
// `reservationDe(id)`, `netDe(r)`, `ecartees` (dossiers annulés), `ajd` (jour de l'organisation), `lotAncien()` (un identifiant neuf).
export function ecrituresPaiement({ lignes, lot, date, moyen = null, note = "" }, { reservationDe, netDe, ecartees = new Set(), ajd = "", lotAncien = () => null }) {
  if (String(note || "").trim().length > NOTE_PAIEMENT_MAX) throw new Error(REFUS_BASE.long);
  const sortie = [];
  for (const x of [...(lignes || [])].sort((a, b) => String(a.reservation_id).localeCompare(String(b.reservation_id)))) {
    const r = reservationDe(x.reservation_id);
    const n = r ? netDe(r) : null;
    if (!r || !n) throw new Error(REFUS_BASE.introuvable);
    if (!compteDansDu(r, ecartees)) throw new Error(REFUS_BASE.hors_du);
    if (ajd && date > ajd) throw new Error(REFUS_BASE.futur);
    const l = ligneAPayer(r, n);
    if (l.versements.some((v) => v.lot === lot) || (!l.versements.length && l.paye && l.lot === lot)) continue;
    if (l.prevu === null) throw new Error(REFUS_BASE.sans_net);
    const part = arrondi(x.montant === null || x.montant === undefined ? l.reste : Number(x.montant));
    if (!(part > 0)) throw new Error(REFUS_BASE.rien);
    if (part > l.reste) throw new Error(REFUS_BASE.trop);
    if (Math.max(l.versements.length, l.paye ? 1 : 0) >= VERSEMENTS_MAX) throw new Error(REFUS_BASE.max);
    sortie.push(...valeursPaiement([l], { montant: part, date, moyen, note, lot, lotAncien: lotAncien() }));
  }
  return sortie;
}

// Comme nets_annuler_paiement : les services dans l'ordre, chacun perd les versements du lot (ou tout, sans lot).
export function ecrituresAnnulation(reservationIds, lot, { reservationDe, netDe }) {
  const sortie = [];
  for (const id of [...new Set(reservationIds || [])].sort()) {
    const r = reservationDe(id);
    const n = r ? netDe(r) : null;
    if (!r || !n) throw new Error(REFUS_BASE.introuvable);
    const valeurs = valeursSansLot(ligneAPayer(r, n), lot);
    if (valeurs) sortie.push({ reservation_id: id, valeurs });
  }
  return sortie;
}

// Fiche du service : le net payé ou sa date corrigés à la main rendent caducs le moyen, la référence, le lot et les versements notés par
// la fenêtre de paiement. `changes` : les champs que le formulaire va écrire. Renvoie les champs à vider en plus.
export const viderPaiementCorrige = (changes) => ("net_paye" in (changes || {}) || "paye_le" in (changes || {}) ? { paye_moyen: null, paye_note: null, paye_lot: null, paye_versements: null } : {});

// Total d'un paiement en préparation : la somme des restes (plusieurs services) ou le reste du seul service.
export const totalAPayer = (lignes) => arrondi((lignes || []).reduce((s, l) => s + (l.reste || 0), 0));

// Les paiements faits aux partenaires, le plus récent d'abord : ce qui est sorti du compte. Un lot (migration 236) fait une seule ligne,
// son montant est la somme de ce que ce lot a versé sur chacun de ses services. Un service payé en plusieurs fois donne une ligne par
// versement. Un net payé sans lot (saisie d'avant, ou dans la fiche du service) fait sa ligne.
// Un service annulé depuis, ou passé « sur place », y reste, marqué `aRevoir` : l'argent est sorti quand même.
// Renvoie [{ cle, lot, date, partenaire_id, montant, moyen, note, lignes: [{ …ligneAPayer, verse }], aRevoir }] ; `verse` : la part de ce
// paiement sur le service ; `lot` : ce qu'il faut passer à l'annulation (vide pour un ancien net payé sans lot).
export function paiementsFaits(reservations, netDe, ecartees = new Set()) {
  const groupes = new Map();
  for (const r of reservations || []) {
    if (!r) continue;
    const n = netDe(r);
    const paye = nombre(n && n.net_paye);
    if (!paye) continue;
    const l = ligneAPayer(r, n);
    const aRevoir = r.statut === "annule" || ecartees.has(r.dossier_id) || !!r.paye_sur_place;
    const parts = l.versements.length ? l.versements : [{ date: l.paye_le, montant: paye, moyen: l.moyen, note: l.note, lot: l.lot }];
    parts.forEach((v, i) => {
      // Un même lot ne mélange jamais deux partenaires : la clé porte le partenaire, par sûreté.
      const cle = v.lot ? `lot:${v.lot}|${l.partenaire_id || ""}` : `res:${r.id}${parts.length > 1 ? `:${i}` : ""}`;
      const g = groupes.get(cle) || { cle, lot: v.lot || null, date: v.date || null, partenaire_id: l.partenaire_id, montant: 0, moyen: v.moyen || null, note: v.note || "", lignes: [], aRevoir: false };
      g.montant += Number(v.montant);
      g.lignes.push({ ...l, verse: arrondi(Number(v.montant)) });
      if (v.date && (!g.date || v.date > g.date)) g.date = v.date;
      if (aRevoir) g.aRevoir = true;
      groupes.set(cle, g);
    });
  }
  return [...groupes.values()].map((g) => ({ ...g, montant: arrondi(g.montant) })).sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")) || b.montant - a.montant);
}

// Paiements d'une période (bornes incluses, AAAA-MM-JJ ; vide = pas de borne). Un paiement sans date reste visible sans borne seulement.
export function paiementsDansPeriode(liste, du = "", au = "") {
  return (liste || []).filter((p) => (!du && !au ? true : !!p.date && (!du || p.date >= du) && (!au || p.date <= au)));
}

// Recherche dans les paiements : un montant (« 700 », « 700,00 », « 1 200 », « 1'200 », « 1.200 ») ou un mot (client, partenaire, dossier,
// service, date). Relecture R404-06 : une saisie qui est un montant ne cherche QUE les montants (le total du paiement ou la part d'un de
// ses services) et la référence saisie, jamais les dates : « 30 » ne ramène plus les paiements du 30 du mois.
// `texteDe(p)` : le texte où chercher un mot (noms résolus par la vue).
const sansAccent = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
// Le montant tapé, ou null. Un point ou une virgule suivis d'exactement trois chiffres séparent les milliers (« 1.000 », « 12,500 »).
export function montantCherche(recherche) {
  const t = String(recherche || "").trim().replace(/[\s\u00a0\u202f']/g, "");
  if (!t) return null;
  if (/^\d{1,3}([.,]\d{3})+$/.test(t)) return arrondi(Number(t.replace(/[.,]/g, "")));
  const n = t.replace(",", ".");
  return /^\d+(\.\d+)?$/.test(n) ? arrondi(Number(n)) : null;
}
export function chercherPaiements(liste, recherche, texteDe = () => "") {
  const q = String(recherche || "").trim();
  if (!q) return liste || [];
  const montant = montantCherche(q);
  if (montant !== null) {
    const chiffres = q.replace(/[\s\u00a0\u202f']/g, "");
    return (liste || []).filter((p) => p.montant === montant || p.lignes.some((l) => l.verse === montant) || String(p.note || "").replace(/\s/g, "").includes(chiffres));
  }
  const mot = sansAccent(q);
  return (liste || []).filter((p) => sansAccent(texteDe(p)).includes(mot));
}

// Le détail d'une ligne du dû (un partenaire, un mois) : ses services, ceux qui restent à payer d'abord puis par date.
export function detailDu(reservations, netDe) {
  return (reservations || [])
    .map((r) => ligneAPayer(r, netDe(r)))
    .sort((a, b) => (b.reste > 0) - (a.reste > 0) || String(a.reservation.date_service || "9999").localeCompare(String(b.reservation.date_service || "9999")));
}
