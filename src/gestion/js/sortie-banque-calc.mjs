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

const somme = (t, f = (x) => x.montant) => arrondi(t.reduce((s, x) => s + Number(f(x) || 0), 0));

// Migration 255 : le même calcul que nets_calcul, mot pour mot dans ses étapes. Un lien ({ rapprochement, montant, date, mode, sur }) garde la
// réponse de la personne : « ajoute », la sortie est un paiement de plus ; « relie », elle est le même argent que les versements `sur`. Les
// versements de la Banque s'en déduisent, plafonnés au net prévu, sans jamais retirer ce qui est déjà écrit.
// Renvoie { versements, total, libre (noté à la main qu'aucune sortie ne prouve) }.
export function calculerNets(versements, liens, prevu) {
  const lies = new Set(liens.map((l) => l.rapprochement));
  const main = new Map();
  const deja = new Map();
  let base = 0;
  const ajouter = (m, k, x) => m.set(k, arrondi((m.get(k) || 0) + x));
  for (const v of versements) {
    const k = v.lot || "";
    if (v.moyen === MOYEN_SORTIE_BANQUE && lies.has(k)) ajouter(deja, k, Number(v.montant));
    else {
      ajouter(main, k, Number(v.montant));
      base = arrondi(base + Number(v.montant));
    }
  }
  const veut = new Map();
  const ecrit = new Map();
  for (const l of liens) {
    let reste = Number(l.montant);
    if (l.mode === "relie") {
      for (const k of l.sur || []) {
        const pris = Math.min(reste, main.get(k) || 0);
        if (pris > 0) {
          ajouter(main, k, -pris);
          reste = arrondi(reste - pris);
        }
      }
    } else base = arrondi(base + reste);
    veut.set(l.rapprochement, reste);
    ecrit.set(l.rapprochement, l.mode === "relie" ? Math.min(reste, deja.get(l.rapprochement) || 0) : reste);
  }
  const relies = liens.filter((l) => l.mode === "relie");
  let place = prevu === null || prevu === undefined ? 0 : arrondi(prevu - base - somme(relies, (l) => ecrit.get(l.rapprochement)));
  for (const l of relies) {
    const pris = Math.max(0, Math.min(place, arrondi(veut.get(l.rapprochement) - ecrit.get(l.rapprochement))));
    ajouter(ecrit, l.rapprochement, pris);
    place = arrondi(place - pris);
  }
  const sortie = [];
  for (const v of versements) {
    const k = v.lot || "";
    if (v.moyen !== MOYEN_SORTIE_BANQUE || !ecrit.has(k)) sortie.push(v);
    else if (ecrit.get(k) > 0) {
      sortie.push({ ...v, montant: ecrit.get(k) });
      ecrit.set(k, 0);
    }
  }
  for (const l of liens) if (ecrit.get(l.rapprochement) > 0) {
    sortie.push({ date: l.date || null, montant: ecrit.get(l.rapprochement), moyen: MOYEN_SORTIE_BANQUE, note: null, lot: l.rapprochement });
    ecrit.set(l.rapprochement, 0);
  }
  return { versements: sortie, total: somme(sortie), libre: arrondi([...main.values()].reduce((s, x) => s + x, 0)) };
}

// Renvoie { montre (ce qui compte comme payé), attend (sortie que rien n'explique), question, le (date de la dernière sortie),
// main (noté à la main que rien ne prouve), banque (le reste du net payé : écrit par la banque, ou noté à la main et déjà prouvé),
// une (la sortie en question quand la base les donne une à une), perime }.
//   `perime` (R465-02) : la Banque dit plus que ce net ne sait. Elle vient de noter un paiement et cette ligne date d'avant : rien ne se paie
//   avant de l'avoir relue, sinon la personne refait un virement déjà parti.
//   `relire` : la ligne date d'avant un changement dans la Banque, dans un sens ou dans l'autre.
export function sortieBanque(n) {
  const paye = nombre(n && n.net_paye);
  const prevu = n && n.net_prevu !== null && n.net_prevu !== undefined && n.net_prevu !== "" ? Number(n.net_prevu) : null;
  const sorti = nombre(n && n.sorti_banque);
  const liste = Array.isArray(n && n.paye_versements) ? n.paye_versements.filter((v) => v && Number(v.montant) > 0) : [];
  // Les versements ne font foi que si leur somme est le net payé (sinon : ancienne saisie, un seul paiement noté à la main).
  const versements = liste.length && somme(liste) === arrondi(paye) ? liste : paye > 0 ? [{ montant: paye, moyen: n.paye_moyen || null, lot: n.paye_lot || null }] : [];
  const liens = Array.isArray(n && n.paye_liens) ? n.paye_liens.filter((l) => l && Number(l.montant) > 0) : [];
  const lies = new Set(liens.map((l) => l.rapprochement));
  const calcul = calculerNets(versements, liens, prevu);
  // La liste des sorties en attente fait foi quand la base la donne (nets_sorties_en_attente), règle du service soldé comprise. La question se
  // pose alors sortie par sortie, la plus ancienne d'abord (R462-09). Un versement de la Banque sans lien compte alors comme noté à la main,
  // comme en base : la reprise a relié ceux qu'elle reconnaît. Sans la liste (base sans la 255, démonstration), il explique autant de la sortie.
  const liste255 = Array.isArray(n && n.sorties_attente) ? n.sorties_attente.filter((x) => x && Number(x.montant) > 0) : null;
  const sansLien = liste255 ? 0 : somme(versements.filter((v) => v.moyen === MOYEN_SORTIE_BANQUE && !lies.has(v.lot)));
  const main = Math.max(0, arrondi(calcul.libre - sansLien));
  const banque = arrondi(paye - main);
  const connu = liste255 ? somme(liste255) : 0;
  const inconnu = Math.max(0, arrondi(sorti - somme(liens) - sansLien - connu));
  // Comme nets_sorties_libres : un service soldé dont le paiement est simplement vu en banque ne demande rien.
  const muette = main > 0 && (prevu === null || (arrondi(prevu - banque - Math.max(main, inconnu)) <= 0 && arrondi(Math.min(inconnu, prevu - banque) - main) <= 0));
  const perime = !!liste255 && !connu && inconnu > 0 && !muette;
  const relire = perime || (!!liste255 && (calcul.total !== arrondi(paye) || (liens.length > 0 && somme(liens) > sorti)));
  const attend = liste255 && !perime ? connu : arrondi(inconnu + connu);
  const une = liste255 && liste255.length ? { rapprochement: liste255[0].rapprochement, montant: arrondi(Number(liste255[0].montant)), date: liste255[0].date_sortie || null, autres: liste255.length - 1 } : null;
  const le = attend ? (une ? liste255[liste255.length - 1].date_sortie : n && n.sorti_banque_le) || null : null;
  const base = { main, banque, une, perime, relire };
  if (!attend) return { ...base, montre: arrondi(paye), attend: 0, question: false, le: null };
  if (!main) return { ...base, montre: arrondi(paye + attend), attend, question: false, le };
  return { ...base, montre: arrondi(banque + Math.max(main, attend)), attend, question: !perime, le };
}
