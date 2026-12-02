// Une sortie en banque et le net noté payé d'un service : est-ce le même argent ? (code-review de la PR 462, 02.12.2026.)
// Avant, l'écran prenait le PLUS GRAND des deux, comme si c'était toujours le même paiement. Net de 600, 250 notés en espèces, 350 sortis
// en banque pour un autre versement : il comptait 350 payés, notait 100 de plus, puis proposait encore 250, soit 850 payés pour 600.
// Logique pure, lue par ligneAPayer (paiements-partenaire-calc.mjs) et par le tableau du dû (operations-calc.mjs).
//   `n.sorti_banque` : ce que la banque a sorti pour ce net (banque_nets_sortis, migration 217), toutes sorties confondues ;
//   versements de moyen MOYEN_SORTIE_BANQUE : les sorties déjà notées ici d'un geste (« Noter la sortie en banque »). Elles expliquent autant de la sortie ;
//   le reste de la sortie (`attend`) est comparé à ce qui est noté à la main :
//     * rien n'est noté à la main : la sortie EST un paiement, elle compte comme payée et se note d'un geste ;
//     * quelque chose est noté à la main : on ne sait pas (`question`). Ce qui est noté fait-il PARTIE de ce que la banque a sorti (le
//       même paiement, parfois découpé autrement, noté de travers ou avec des frais), ou la sortie vient-elle EN PLUS ? Même quand les
//       deux montants sont égaux : 250 en espèces puis 250 par virement sont deux paiements, la matrice des cas
//       (tests/gestion-paiements-partenaire-matrice.test.js) a montré qu'un raccourci « même montant, même paiement » faisait payer
//       250 de trop. Sans réponse rien ne se paie, et l'écran compte
//       le plus grand des deux : c'est le reste le plus petit, on ne propose jamais de payer plus que ce que les deux lectures
//       permettent (relecture R462-01 : compter le noté seul laissait payer 350 de trop sur un net de 600, noté 250, sorti 250 + 350).
import { arrondi } from "./calc.mjs";

// Le moyen d'un versement noté depuis une sortie en banque (« Noter la sortie en banque »). Un code qu'aucun libellé de moyen ne peut
// produire : identifiantMoyen (reglages-calc.mjs) ne rend que des lettres, des chiffres et des tirets. Avec « banque », un moyen que
// l'agence aurait nommé « Banque » passait pour une sortie déjà notée et aucune question n'était posée (relecture R462-06).
export const MOYEN_SORTIE_BANQUE = "@banque";

const nombre = (v) => (v === null || v === undefined || v === "" || Number.isNaN(Number(v)) ? 0 : Number(v));

// Migration 255 : la base retient quelle sortie est déjà comptée (`n.paye_liens`, [{ rapprochement, montant, mode }]).
//   mode « ajoute » : la sortie a écrit un versement « banque » (lot = le rapprochement) ;
//   mode « relie »  : la personne a répondu « c'est le même argent », la sortie prouve ce qui est noté à la main, et la part de la sortie
//                     qui dépassait le noté a été écrite en versement « banque » (même lot).
// Ce qui est noté à la main et qu'une sortie reliée prouve déjà n'est plus en question : seul le reste (`main`) l'est. Sans aucun lien
// (base sans la 255, démonstration), un versement « banque » explique autant de la sortie, comme avant.
// Renvoie { montre (ce qui compte comme payé), attend (sortie que rien n'explique), question, le (date de la dernière sortie),
// main (noté à la main que rien ne prouve), banque (le reste du net payé : écrit par la banque, ou noté à la main et déjà prouvé) }.
export function sortieBanque(n) {
  const paye = nombre(n && n.net_paye);
  const sorti = nombre(n && n.sorti_banque);
  const liste = Array.isArray(n && n.paye_versements) ? n.paye_versements.filter((v) => v && Number(v.montant) > 0) : [];
  // Les versements ne font foi que si leur somme est le net payé (sinon : ancienne saisie, un seul paiement noté à la main).
  const versements = liste.length && arrondi(liste.reduce((s, v) => s + Number(v.montant), 0)) === arrondi(paye) ? liste : paye > 0 ? [{ montant: paye, moyen: n.paye_moyen || null, lot: n.paye_lot || null }] : [];
  const liens = Array.isArray(n && n.paye_liens) ? n.paye_liens.filter((l) => l && Number(l.montant) > 0) : [];
  const lies = new Set(liens.map((l) => l.rapprochement));
  const total = (t) => arrondi(t.reduce((s, x) => s + Number(x.montant), 0));
  const ecrits = versements.filter((v) => v.moyen === MOYEN_SORTIE_BANQUE);
  const totalMain = total(versements.filter((v) => v.moyen !== MOYEN_SORTIE_BANQUE));
  // Les sorties déjà rattachées : celles des liens, et les versements « banque » notés d'un geste sans lien (avant la 255).
  const explique = arrondi(total(liens) + total(ecrits.filter((v) => !lies.has(v.lot))));
  // Chaque lien « relie » retient ce qu'il prouve de ce qui est noté (`prouve`) : la part de sa sortie qui dépassait est un versement
  // de la banque, hors de ce compte. Un lien sans `prouve` prouve au plus son montant.
  const prouve = arrondi(liens.filter((l) => l.mode === "relie").reduce((t, l) => t + Number(l.prouve ?? l.montant), 0));
  const main = Math.max(0, arrondi(totalMain - prouve));
  const banque = arrondi(paye - main);
  // Migration 255 : quand la base donne la liste des sorties en attente (`n.sorties_attente`, nets_sorties_en_attente), elle fait foi,
  // règle du service soldé comprise. La question se pose alors sortie par sortie, la plus ancienne d'abord (`une`, R462-09).
  const liste255 = Array.isArray(n && n.sorties_attente) ? n.sorties_attente.filter((x) => x && Number(x.montant) > 0) : null;
  const attend = liste255 ? total(liste255) : Math.max(0, arrondi(sorti - explique));
  const une = liste255 && liste255.length ? { rapprochement: liste255[0].rapprochement, montant: arrondi(Number(liste255[0].montant)), date: liste255[0].date_sortie || null, autres: liste255.length - 1 } : null;
  const le = attend ? (liste255 && liste255.length ? liste255[liste255.length - 1].date_sortie : n && n.sorti_banque_le) || null : null;
  const base = { main, banque, une };
  if (!attend) return { ...base, montre: arrondi(paye), attend: 0, question: false, le: null };
  if (!main) return { ...base, montre: arrondi(paye + attend), attend, question: false, le };
  return { ...base, montre: arrondi(banque + Math.max(main, attend)), attend, question: true, le };
}
