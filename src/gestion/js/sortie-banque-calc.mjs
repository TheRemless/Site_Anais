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

// Renvoie { montre (ce qui compte comme payé), attend (sortie que rien n'explique), question, le (date de la dernière sortie),
// main (total noté à la main), banque (total des sorties déjà notées d'un geste) }.
export function sortieBanque(n) {
  const paye = nombre(n && n.net_paye);
  const sorti = nombre(n && n.sorti_banque);
  const liste = Array.isArray(n && n.paye_versements) ? n.paye_versements.filter((v) => v && Number(v.montant) > 0) : [];
  // Les versements ne font foi que si leur somme est le net payé (sinon : ancienne saisie, un seul paiement noté à la main).
  const versements = liste.length && arrondi(liste.reduce((s, v) => s + Number(v.montant), 0)) === arrondi(paye) ? liste : paye > 0 ? [{ montant: paye, moyen: n.paye_moyen || null }] : [];
  const banque = arrondi(versements.filter((v) => v.moyen === MOYEN_SORTIE_BANQUE).reduce((s, v) => s + Number(v.montant), 0));
  const main = versements.filter((v) => v.moyen !== MOYEN_SORTIE_BANQUE).map((v) => arrondi(Number(v.montant)));
  const totalMain = arrondi(main.reduce((s, m) => s + m, 0));
  const attend = Math.max(0, arrondi(sorti - banque));
  const le = attend ? (n && n.sorti_banque_le) || null : null;
  const base = { main: totalMain, banque };
  if (!attend) return { ...base, montre: arrondi(paye), attend: 0, question: false, le: null };
  if (!main.length) return { ...base, montre: arrondi(paye + attend), attend, question: false, le };
  return { ...base, montre: arrondi(banque + Math.max(totalMain, attend)), attend, question: true, le };
}
