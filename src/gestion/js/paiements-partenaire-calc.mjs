// Payer les partenaires (01.12.2026, migration 236) : ce qu'on doit pour chaque service réglé chez nous, l'enregistrement d'un paiement
// (montant, date, moyen, référence) et la liste des paiements faits, pour retrouver une sortie du compte bancaire.
// Demande de Jérémy (comptabilité de novembre 2026) : « on voit des sorties dans notre compte bancaire mais on n'arrive pas à trouver à quoi ça
// correspond », et dans le dossier « voir facilement ce qu'on doit payer au partenaire et enregistrer le paiement sans aller modifier un voucher ».
// Logique pure, sans navigateur ni base : les vues appellent ces fonctions puis écrivent dans `reservations_nets` les valeurs rendues.
// Un service payé sur place n'est jamais ici : c'est le partenaire qui nous doit une commission (encaisser-calc.mjs).
import { arrondi } from "./calc.mjs";
import { REFUS_BASE, refusBase } from "./refus-paiement.mjs";
import { sortieBanque, calculerNets, MOYEN_SORTIE_BANQUE } from "./sortie-banque-calc.mjs";

export const NOTE_PAIEMENT_MAX = 200;

const nombre = (v) => (v === null || v === undefined || v === "" ? null : Number(v));

// Les versements d'un service (migration 236) : [{ date, montant, moyen, note, lot }]. Ils ne font foi que si leur somme égale le net payé :
// un net payé corrigé à la main depuis (fiche du service) les rend caducs, la ligne redevient un seul paiement.
export function versementsDe(n) {
  const liste = Array.isArray(n && n.paye_versements) ? n.paye_versements.filter((v) => v && Number(v.montant) > 0) : [];
  const paye = nombre(n && n.net_paye);
  return liste.length && paye !== null && arrondi(liste.reduce((s, v) => s + Number(v.montant), 0)) === arrondi(paye) ? liste : [];
}

// Les sorties de banque déjà rattachées à ce net (colonne paye_liens, migration 255) : [{ rapprochement, montant, date, mode }].
// mode « ajoute » : la sortie a écrit un versement (moyen « banque », lot = le rapprochement) ; « relie » : elle prouve un paiement noté à la main.
export const liensDe = (n) => (Array.isArray(n && n.paye_liens) ? n.paye_liens.filter((l) => l && Number(l.montant) > 0) : []);
// Un versement que la banque a écrit : la sortie entière (lien « ajoute »), ou la part d'une sortie reliée qui dépassait le noté.
const ecritParBanque = (v, liens) => v.moyen === MOYEN_SORTIE_BANQUE && liens.some((l) => l.rapprochement === v.lot);
// Un service soldé dont le paiement est simplement vu en banque : aucun lien n'est posé, mais la garde de la base tient ses versements.
const vuEnBanque = (n) => Number((n && n.sorti_banque) || 0) > 0 && !liensDe(n).length;
// Les versements, marqués `rapprochement: true` quand la banque les tient : ceux qu'elle a écrits, et ceux qu'une sortie reliée prouve.
// Comme la garde de la base : une sortie reliée se reconnaît par son montant ; si aucun versement ne porte ce montant (paiement découpé
// autrement par la banque), on ne sait pas lequel elle prouve et tous les versements notés à la main sont tenus.
export function versementsMarques(n) {
  const v = versementsDe(n);
  const liens = liensDe(n);
  if (!liens.length) return v;
  const relies = liens.filter((l) => l.mode === "relie");
  const main = v.filter((x) => !ecritParBanque(x, liens));
  const tout = relies.some((l) => !main.some((x) => arrondi(Number(x.montant)) === arrondi(Number(l.montant))));
  const parMontant = new Map();
  for (const l of relies) parMontant.set(arrondi(Number(l.montant)), (parMontant.get(arrondi(Number(l.montant))) || 0) + 1);
  return v.map((x) => {
    if (ecritParBanque(x, liens) || tout) return { ...x, rapprochement: true };
    const m = arrondi(Number(x.montant));
    if (!(parMontant.get(m) > 0)) return x;
    parMontant.set(m, parMontant.get(m) - 1);
    return { ...x, rapprochement: true };
  });
}

// Ce qui reste à payer pour un net : prévu moins payé, jamais sous zéro. Sans net prévu, rien ne reste à réclamer. C'est la règle de
// nets_payer (migration 236), de l'écran Dû et de la fiduciaire (migration 222, fiduciaire_cible) : ne pas en écrire une seconde.
export function resteNet(prevu, paye) {
  const p = nombre(prevu);
  return p === null ? 0 : Math.max(0, arrondi(p - (nombre(paye) || 0)));
}

// L'état d'un service envers son prestataire. `n` : sa ligne de nets ou null.
//   sans_net : le net n'est pas connu, rien ne peut être payé ; rien : net de 0, rien à payer ; a_payer : rien de payé ;
//   partiel : payé en partie ; paye : soldé.
// Un net payé sans net prévu (ancienne saisie) est « paye » : l'argent est sorti, il ne reste rien à réclamer.
// `horsDu` : le service ne compte plus dans le dû (annulé, dossier annulé, passé « sur place ») mais un net a été payé : rien ne reste à
// payer, et la ligne se montre pour que l'argent sorti se voie (à se faire rendre).
// Banque (migration 217, banque_nets_sortis, RB-02) : `n.sorti_banque` est ce que la banque a déjà sorti pour ce net (rapprochements
// validés), `n.sorti_banque_le` la date de la dernière sortie. sortieBanque (sortie-banque-calc.mjs) dit ce que cette sortie vaut face au
// net noté : `montre` est ce que l'écran affiche comme payé ; `sortiBanque` est la part de la sortie que rien de noté n'explique ;
// `question` : un paiement est noté à la main d'un autre montant, on ne sait pas si c'est le même argent. Rien ne se paie sans une
// réponse à « ce qui est noté fait-il partie de ce que la banque a sorti ? » (code-review de la PR 462, puis relecture R462-01) :
//   * oui : il manque `ouiNote` au net noté pour égaler la sortie (plafonnée au net prévu) ; noté d'un geste, puis le solde se paie ;
//   * non, la sortie vient en plus : elle se note en entier (`nonNote`), offert seulement si le total tient dans le net prévu.
// `paye` reste le net NOTÉ (c'est lui que la base compare à « ce que j'ai vu »).
export function ligneAPayer(r, n, { horsDu = false } = {}) {
  const prevu = nombre(n && n.net_prevu);
  const paye = nombre(n && n.net_paye);
  const s = sortieBanque(n);
  const montre = s.montre;
  const reste = horsDu ? 0 : resteNet(prevu, montre);
  const doute = !horsDu && prevu !== null && s.question;
  // Sans rien de noté à la main : la sortie se note d'un geste, plafonnée au net prévu.
  const aNoter = horsDu || prevu === null || !s.attend || s.question || s.perime ? 0 : Math.max(0, arrondi(Math.min(s.attend, prevu - (paye || 0))));
  // Les deux réponses à la question. Oui : ce qui manque au noté pour égaler la sortie. Non : la sortie entière, si le total tient.
  // La sortie à laquelle la personne répond : la plus ancienne quand la base les donne une à une (migration 255, R462-09), sinon leur total.
  const enQuestion = s.une ? s.une.montant : s.attend;
  const ouiNote = doute ? Math.max(0, arrondi(Math.min(enQuestion, prevu - s.banque) - s.main)) : 0;
  const nonNote = doute && arrondi((paye || 0) + enQuestion) <= prevu ? enQuestion : 0;
  // La question ne se montre que si une réponse change quelque chose : il reste à payer, ou il manque une part de la sortie au noté.
  // Un service soldé dont le paiement a simplement été vu en banque (600 notés, 600 sortis) ne demande rien, et la base (migration 255,
  // nets_sorties_a_trancher) ne le fait pas attendre non plus : même règle des deux côtés.
  // Quand la base dit elle-même qu'une sortie attend (`s.une`), la question se montre toujours : elle a déjà appliqué cette règle.
  const question = doute && (!!s.une || reste > 0 || ouiNote > 0);
  // Rien de noté à la main et la sortie dépasserait le net prévu : la base refuse de la noter, le net prévu se corrige d'abord.
  const depasse = !horsDu && prevu !== null && !s.question && !s.perime && s.attend > 0 && arrondi((paye || 0) + s.attend) > prevu;
  const etat = horsDu ? "paye" : prevu === null ? (montre ? "paye" : "sans_net") : reste === 0 ? (montre || prevu > 0 ? "paye" : "rien") : montre ? "partiel" : "a_payer";
  // Payé au-delà du net prévu, ou payé sans net prévu (relecture R404-03) : cet argent ne réduit le reste d'aucun autre service, il se
  // montre à part pour ne pas disparaître.
  const trop = !horsDu && prevu !== null && paye && paye > prevu ? arrondi(paye - prevu) : 0;
  const sansPrevu = !horsDu && prevu === null && paye ? arrondi(paye) : 0;
  return {
    reservation: r, partenaire_id: r.partenaire_id || null, prevu, paye: paye || 0, montre: arrondi(montre), reste, etat, horsDu, trop, sansPrevu,
    sortiBanque: horsDu || (s.question && !question) ? 0 : s.attend, sortiLe: horsDu || (s.question && !question) ? null : s.le,
    // Relecture R404-19 : une sortie que rien de noté n'explique se NOTE d'abord (`aNoter`), puis le solde se paie. Sans cela l'écran
    // déduisait la sortie du reste affiché, la base ne recevait que le montant payé, et une fois le solde payé l'écran réclamait encore
    // la part déjà sortie : le partenaire pouvait être payé deux fois.
    // La Banque vient de noter un paiement et cette ligne date d'avant (R465-02) : aucun geste avant de l'avoir relue.
    perime: !horsDu && s.perime, relire: s.relire,
    aNoter, question, ouiNote, nonNote, noteMain: question ? s.main : 0, depasse,
    // La sortie en question : son montant, sa date, son rapprochement (null sans la liste de la base) et combien d'autres attendent.
    sortieQuestion: question ? enQuestion : 0, sortieQuestionLe: question ? (s.une ? s.une.date : s.le) : null, sortieRapprochement: s.une ? s.une.rapprochement : null, sortiesApres: s.une ? s.une.autres : 0,
    // Le nombre de sorties déjà reliées à un paiement noté à la main : sert à dire si une réponse « c'est le même argent » a écrit quelque chose.
    relies: liensDe(n).filter((x) => x.mode === "relie").length,
    paye_le: (n && n.paye_le) || null, moyen: (n && n.paye_moyen) || null, note: (n && n.paye_note) || "", lot: (n && n.paye_lot) || null, versements: versementsMarques(n),
    // Un versement que la banque tient (elle l'a écrit, ou une sortie reliée le prouve) ne s'annule pas à la main : la base le
    // refuserait. `annulable` : ce que la personne peut annuler ici ; `rapproche` : ce que la banque tient.
    ...(!horsDu && vuEnBanque(n) && !(s.attend > 0 && !s.question) && !question ? { annulable: 0, rapproche: arrondi(paye || 0) } : partsRapprochees(n, paye || 0)),
    // Sans net prévu, une sortie vue en banque ne peut pas être notée : l'écran le dit.
    sansPrevuSortie: !horsDu && prevu === null && !(paye > 0) && s.attend > 0,
  };
}
function partsRapprochees(n, paye) {
  const v = versementsMarques(n);
  // Ancien net payé sans versement noté : une sortie reliée le tient en entier.
  if (!v.length) return liensDe(n).some((l) => l.mode === "relie") ? { annulable: 0, rapproche: arrondi(paye) } : { annulable: arrondi(paye), rapproche: 0 };
  const tenu = arrondi(v.filter((x) => x.rapprochement).reduce((t, x) => t + Number(x.montant), 0));
  return { annulable: arrondi(paye - tenu), rapproche: tenu };
}

// Les sorties en banque rendues par banque_nets_sortis ([{ net_id, montant, dernier }]) rangées par ligne de nets, et le net d'un service
// complété de sa sortie. Une liste vide (agence sans module Banque, démo, fonction absente) ne change rien.
export const sortisParNet = (lignes) => new Map((lignes || []).filter((x) => x && x.net_id && Number(x.montant) > 0).map((x) => [x.net_id, { montant: arrondi(Number(x.montant)), dernier: x.dernier || null }]));
// `attentes` (migration 255, nets_sorties_en_attente) : Map net → sorties en attente, ou null quand la base ne les donne pas.
export const netAvecBanque = (n, sortis, attentes = null) => {
  const s = n && sortis && sortis.get(n.id);
  const avec = s ? { ...n, sorti_banque: s.montant, sorti_banque_le: s.dernier } : n;
  return n && attentes ? { ...avec, sorti_banque: s ? s.montant : 0, sorties_attente: attentes.get(n.id) || [] } : avec;
};
export const attentesParNet = (lignes) => {
  const m = new Map();
  for (const x of lignes || []) if (x && x.net_id && Number(x.montant) > 0) m.set(x.net_id, [...(m.get(x.net_id) || []), { rapprochement: x.rapprochement, montant: arrondi(Number(x.montant)), date_sortie: x.date_sortie || null }]);
  return m;
};

// Un service se paie par la fenêtre quand il reste quelque chose ET qu'aucune sortie en banque n'attend d'être notée (R404-19) ni
// d'être départagée d'un paiement noté à la main (`question`).
export const payable = (l) => !!l && l.reste > 0 && !(l.aNoter > 0) && !l.question && !l.perime;
// La personne a répondu « oui, ce qui est noté fait partie de la sortie » et rien ne manque au noté (la sortie est plus petite) : la
// ligne se paie de son reste. La réponse ne s'enregistre pas (la base n'a pas de colonne pour elle avant la migration 255) : la
// question revient tant qu'il reste quelque chose à payer.
export const dejaNote = (l) => ({ ...l, aNoter: 0, question: false });
// Ce que l'écran envoie pour noter une sortie vue en banque : `montant` (par défaut `aNoter`), à la date de la sortie, « vu » = le net noté.
export const noterSortie = (l, lot, ajd, montant = l.aNoter) => ({ lignes: [{ reservation_id: l.reservation.id, vu: l.paye, montant }], lot, date: l.sortiLe && (!ajd || l.sortiLe <= ajd) ? l.sortiLe : ajd, moyen: MOYEN_SORTIE_BANQUE, note: null });
export { MOYEN_SORTIE_BANQUE };
// Les deux réponses à la question, toujours ensemble (relecture R462-05 : sans « non », la personne dont la sortie venait EN PLUS n'avait
// que « oui » et payait en trop). null quand la question ne se pose pas.
//   oui : { geste: "noter", montant } (ce qui manque au noté pour égaler la sortie) ou { geste: "payer", montant } (rien ne manque : le solde) ;
//   non : { geste: "noter", montant } (la sortie entière) ou { geste: "refus", total, prevu } : noté plus sortie dépassent le net prévu,
//         rien ne s'écrit et l'écran dit de corriger d'abord le net prévu.
export function reponsesSortie(l) {
  if (!l || !l.question) return null;
  return {
    oui: l.ouiNote > 0 ? { geste: "noter", montant: l.ouiNote } : { geste: "payer", montant: l.reste },
    non: l.nonNote > 0 ? { geste: "noter", montant: l.nonNote } : { geste: "refus", total: arrondi(l.paye + (l.sortieQuestion || l.sortiBanque)), prevu: l.prevu },
  };
}
// La réponse envoyée à nets_trancher_sorties (migration 255) : `meme` vrai, ce qui est noté fait partie de la sortie (elle est reliée, et
// ce qui manque au noté pour l'égaler s'écrit) ; faux, la sortie vient en plus (ou rien n'était noté) et devient un versement « banque »
// à la date du mouvement. « vu » = le net noté affiché.
export const reponseSortie = (l, meme) => ({ reservation_id: l.reservation.id, vu: l.paye, meme: !!meme, ...(l.question && l.sortieRapprochement ? { rapprochement: l.sortieRapprochement } : {}) });
// La réponse a-t-elle écrit quelque chose ? La base répond aussi quand plus rien n'attendait (un autre onglet a déjà répondu, la sortie a
// été rouverte dans Banque) : comme pour l'annulation (R404-20), l'écran compare la ligne rendue (`lu`) à ce qu'il affichait (`l`).
// « En plus » a écrit si le net payé a monté ; « le même argent » si une sortie de plus est reliée.
export function reponseSortieFaite(l, lu, meme) {
  if (!l || !lu) return false;
  if (!meme) return arrondi(Number(lu.net_paye || 0)) > arrondi(l.paye || 0);
  return liensDe(lu).filter((x) => x.mode === "relie").length > (l.relies || 0);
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
  return { lignes, prevu: somme("prevu", lignes.filter((l) => !l.horsDu)), paye: somme("montre"), sortiBanque: somme("sortiBanque"), reste: somme("reste"), sansNet: lignes.filter((l) => l.etat === "sans_net").length, aPayer: lignes.filter(payable), aNoter: lignes.filter((l) => l.aNoter > 0), trop: somme("trop"), sansPrevu: somme("sansPrevu") };
}

// Contrôle d'un paiement avant de l'écrire. `lignes` : celles de ligneAPayer ; `montant` : nombre saisi, lu seulement pour UN service
// (plusieurs services d'un coup se soldent chacun de son reste : le total du virement est leur somme).
// Renvoie null ou { champ: "montant" | "date" | "note", code }.
export function erreurPaiement(lignes, { montant = null, date = "", note = "" } = {}, ajd = "") {
  if (!lignes || !lignes.length || lignes.some((l) => !(l.reste > 0))) return { champ: "montant", code: "rien" };
  if (lignes.some((l) => l.aNoter > 0 || l.question)) return { champ: "montant", code: "sortie" };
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

// Annuler des versements PRÉCIS, désignés par leur lot, jamais « tout ce qui est payé » ni un rang lu à l'écran (relectures R404-01 et
// R404-14). `lots` : ceux à retirer ; null désigne l'ancien net payé sans versement noté. Renvoie les valeurs à écrire, ou null quand
// aucun de ces versements n'existe (déjà annulés : rejouer est sans effet).
export function valeursSansLots(l, lots) {
  const demandes = lots || [];
  if (!l.paye || !demandes.length) return null;
  // Un ancien net payé sans versement noté n'a que le lot de sa colonne (souvent aucun).
  if (!l.versements.length) return demandes.includes(null) || (l.lot && demandes.includes(l.lot)) ? VALEURS_ANNULATION_PAIEMENT : null;
  const restants = l.versements.filter((v) => !demandes.includes(v.lot));
  if (restants.length === l.versements.length) return null;
  if (!restants.length) return VALEURS_ANNULATION_PAIEMENT;
  const dernier = restants[restants.length - 1];
  return { net_paye: arrondi(restants.reduce((s, v) => s + Number(v.montant), 0)), paye_le: dernier.date || null, paye_moyen: dernier.moyen || null, paye_note: dernier.note || null, paye_lot: dernier.lot || null, paye_versements: restants };
}
// Ce que l'écran envoie pour annuler (R404-14) : le net payé qu'il affiche et les versements à retirer, par leur lot. Depuis le dossier,
// ce sont tous les versements AFFICHÉS du service, pas « tout ce qui est en base » ; depuis « Paiements faits », le lot du paiement.
// Les versements rapprochés en banque ne sont pas envoyés : la base les garde, l'annulation des autres passerait pour refusée en entier.
export const vuPourAnnuler = (l, lot = undefined) => ({
  reservation_id: l.reservation.id, vu: l.paye,
  lots: lot !== undefined ? [lot] : l.versements.length ? l.versements.filter((v) => !v.rapprochement).map((v) => v.lot ?? null) : [l.lot ?? null],
});

export { REFUS_BASE, refusBase };
export const VERSEMENTS_MAX = 50;

// Conflit passager entre deux gestes simultanés : la base a annulé celui-ci EN ENTIER pour débloquer l'autre (interblocage 40P01, par
// exemple avec une validation en lot de la Banque) ou n'a pas pu l'ordonner (40001). Rien n'est écrit : le geste se rejoue tel quel, avec
// la même clé de lot, sans risque de payer deux fois (nets_payer ignore un lot déjà écrit).
export const conflitPassager = (err) => !!err && (["40P01", "40001"].includes(err.code) || /deadlock detected|could not serialize access/i.test(err.message || ""));

// Ces deux refus disent que l'écran est périmé : il se relit avant tout autre geste.
export const refusPerime = (message) => [REFUS_BASE.change, REFUS_BASE.autre].some((t) => String(message || "").includes(t));
// Réponse jamais arrivée (réseau coupé) : le geste est peut-être passé en base (relecture R404-16).
export const reponsePerdue = (err) => !!err && !conflitPassager(err) && !refusBase(err.message) && /failed to fetch|networkerror|load failed|network request failed|timeout|aborted/i.test(err.message || "");

// Comme nets_trancher_sorties, pour la démonstration : `sortieDe(n)` rend { montant, dernier } (ce que la banque a sorti pour ce net) et
// `identifiant()` un identifiant neuf, qui tient lieu de rapprochement. Rejouée, elle est sans effet : plus rien n'attend.
//   meme = true  : « ce qui est noté fait partie de la sortie ». La sortie est reliée ; si elle dépasse ce qui est noté à la main, la
//                  différence (plafonnée au net prévu) s'écrit en versement « banque » : ce que la banque a sorti pour ce net EST payé.
//   meme = false : « la sortie vient en plus ». Elle s'écrit en entier, refusée si le total dépasse le net prévu.
export function ecrituresReponseSortie({ reservation_id, vu, meme }, { reservationDe, netDe, sortieDe = () => null, identifiant = () => null }) {
  const r = reservationDe(reservation_id);
  const n = r ? netDe(r) : null;
  if (!r || !n) throw new Error(REFUS_BASE.introuvable);
  const paye = nombre(n.net_paye) || 0;
  if (arrondi(Number(vu)) !== arrondi(paye)) throw new Error(REFUS_BASE.change);
  const s = sortieDe(n);
  const sb = sortieBanque(s ? { ...n, sorti_banque: s.montant, sorti_banque_le: s.dernier } : n);
  const { attend, le } = sb;
  if (meme && !(sb.main > 0)) throw new Error(REFUS_BASE.sans_main);
  if (!attend) return [];
  const prevu = nombre(n.net_prevu);
  if (!meme && prevu === null) throw new Error(REFUS_BASE.sans_net);
  if (!meme && arrondi(paye + attend) > prevu) throw new Error(REFUS_BASE.trop);
  const id = identifiant();
  const avant = versementsDe(n).length ? versementsDe(n) : paye > 0 ? [{ date: n.paye_le || null, montant: paye, moyen: n.paye_moyen || null, note: n.paye_note || null, lot: n.paye_lot || `${id}-ancien` }] : [];
  if (avant.length >= VERSEMENTS_MAX) throw new Error(REFUS_BASE.max);
  // Le lien garde la réponse, les versements s'en déduisent (nets_recalculer).
  const lies = new Set(liensDe(n).map((l) => l.rapprochement));
  const sur = avant.filter((v) => !(v.moyen === MOYEN_SORTIE_BANQUE && lies.has(v.lot))).map((v) => v.lot || "");
  const liens = [...liensDe(n), { rapprochement: id, mouvement: null, montant: attend, date: le, mode: meme ? "relie" : "ajoute", ...(meme ? { sur } : {}) }];
  const { versements, total } = calculerNets(avant, liens, prevu);
  // La date, le moyen et la référence affichés sont ceux du versement le plus récent, le dernier noté à date égale (R404-24).
  const recent = versements.reduce((r, v) => (!r || String(v.date || "") >= String(r.date || "") ? v : r), null);
  return [{ reservation_id, valeurs: { net_paye: total, paye_le: recent.date || null, paye_moyen: recent.moyen || null, paye_note: recent.note || null, paye_lot: recent.lot || null, paye_versements: versements, paye_liens: liens } }];
}

// Comme nets_payer : `lignes` [{ reservation_id, vu, montant? }] (sans montant, le service est soldé ; `vu` : le net payé affiché). Tout
// est contrôlé sur les données du moment avant la première écriture : une erreur n'écrit rien (lot tout ou rien). Le même lot rejoué est
// sans effet, sauf avec un autre montant ou une autre date : refusé.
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
    const sansMontant = x.montant === null || x.montant === undefined;
    const deja = l.versements.find((v) => v.lot === lot) || (!l.versements.length && l.paye && l.lot === lot ? { date: l.paye_le, montant: l.paye } : null);
    if (deja) {
      if (deja.date !== date || (!sansMontant && arrondi(Number(x.montant)) !== arrondi(Number(deja.montant)))) throw new Error(REFUS_BASE.autre);
      continue;
    }
    if (x.vu === null || x.vu === undefined || arrondi(Number(x.vu)) !== arrondi(l.paye)) throw new Error(REFUS_BASE.change);
    if (l.prevu === null) throw new Error(REFUS_BASE.sans_net);
    const part = arrondi(sansMontant ? l.reste : Number(x.montant));
    if (!(part > 0)) throw new Error(REFUS_BASE.rien);
    if (part > l.reste) throw new Error(REFUS_BASE.trop);
    if (Math.max(l.versements.length, l.paye ? 1 : 0) >= VERSEMENTS_MAX) throw new Error(REFUS_BASE.max);
    sortie.push(...valeursPaiement([l], { montant: part, date, moyen, note, lot, lotAncien: lotAncien() }));
  }
  return sortie;
}

// Comme nets_annuler_paiement : `vus` [{ reservation_id, vu, lots }]. Les services dans l'ordre ; chacun perd les versements désignés,
// seulement si le net payé est toujours celui que l'écran affichait. Des versements déjà annulés : sans effet.
export function ecrituresAnnulation(vus, { reservationDe, netDe }) {
  const sortie = [];
  for (const x of [...(vus || [])].sort((a, b) => String(a.reservation_id).localeCompare(String(b.reservation_id)))) {
    const r = reservationDe(x.reservation_id);
    const n = r ? netDe(r) : null;
    if (!r || !n) throw new Error(REFUS_BASE.introuvable);
    const l = ligneAPayer(r, n);
    const valeurs = valeursSansLots(l, x.lots);
    if (!valeurs) continue;
    if (x.vu === null || x.vu === undefined || arrondi(Number(x.vu)) !== arrondi(l.paye)) throw new Error(REFUS_BASE.change);
    sortie.push({ reservation_id: x.reservation_id, valeurs });
  }
  return sortie;
}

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
      const g = groupes.get(cle) || { cle, lot: v.lot || null, rapproche: !!v.rapprochement, date: v.date || null, partenaire_id: l.partenaire_id, montant: 0, moyen: v.moyen || null, note: v.note || "", lignes: [], aRevoir: false };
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
    .sort((a, b) => Number(b.reste > 0) - Number(a.reste > 0) || String(a.reservation.date_service || "9999").localeCompare(String(b.reservation.date_service || "9999")));
}

// Le moyen du versement le plus récent fait à ce partenaire, parmi ceux encore proposés (`proposes`) ; "" quand rien ne le dit.
export function dernierMoyen(reservations, netDe, partenaireId, proposes) {
  if (!partenaireId) return "";
  const faits = [];
  for (const r of reservations || []) {
    if (r.partenaire_id !== partenaireId) continue;
    const n = netDe(r);
    if (!n) continue;
    const versements = versementsDe(n);
    for (const v of versements.length ? versements : [{ date: n.paye_le, moyen: n.paye_moyen }]) if (v.moyen && proposes.includes(v.moyen)) faits.push({ date: String(v.date || ""), moyen: v.moyen });
  }
  return faits.sort((a, b) => a.date.localeCompare(b.date)).map((v) => v.moyen).pop() || "";
}
