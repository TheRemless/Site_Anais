// tests/gestion-paiements-partenaire-matrice.test.js : payer un partenaire quand la banque a déjà sorti de l'argent, TOUTES les combinaisons.
// Demandé par l'orchestration le 03.12.2026 après R462-01 : plus de défaut trouvé un par un. Montants inventés.
//   net prévu {absent, 600} × noté à la main {rien, 250, 600, 250 + 350, 700} × sortie vue en banque {rien, 250, 350, 250 + 350, 600, 700}
//   × sortie déjà notée d'un geste {non, 100} × réponse {aucune, « oui, c'est le même argent », « non, c'est en plus »}
//   × moyen du paiement noté {espèces, virement, un moyen nommé « Banque » par l'agence} × {un service, un groupe de deux}.
// L'écran ne connaît de la banque que le TOTAL sorti pour un net (banque_nets_sortis, migration 217) : « 250 + 350 » et « 600 » sont
// la même case pour lui, les deux sont jouées. Dans ce lot la réponse ne s'enregistre nulle part (pas de colonne avant la migration
// 255) : « relié » est l'état d'après la réponse, quand la sortie a été notée d'un geste (versement de moyen « banque »).
// La propriété, vérifiée dans chaque case en suivant ce que l'écran propose jusqu'au bout :
//   1. l'argent réellement sorti (selon la réponse) plus ce que l'écran fait payer ne dépasse jamais le net prévu ;
//   2. la fenêtre et l'enregistrement portent le même chiffre, seul comme en groupe ;
//   3. sans réponse à la question, rien n'est écrit ni baissé ;
//   4. quand la réponse est donnée et que le net prévu n'est pas atteint, le solde exact peut être payé (pas d'impasse) ;
//   5. une question posée a toujours ses DEUX réponses, et tant qu'elle est posée le reste affiché est le net prévu moins le plus grand
//      du noté et du sorti (relecture R462-05 : sans « non », « oui » était la seule issue et faisait payer en trop).
// La base, elle, ne connaît pas les sorties : nets_payer (migration 236) refuse un montant au-delà de prévu moins NOTÉ, pas au-delà de
// ce que la banque prouve. Jusqu'à la migration 255, c'est l'écran seul qui porte cette règle.
import test from "node:test";
import assert from "node:assert/strict";
import { ligneAPayer, payable, dejaNote, noterSortie, reponsesSortie, reponseSortie, ecrituresReponseSortie, MOYEN_SORTIE_BANQUE, sortisParNet, netAvecBanque, ecrituresPaiement, erreurPaiement, totalAPayer } from "../src/gestion/js/paiements-partenaire-calc.mjs";
import { duParPartenaire } from "../src/gestion/js/operations-calc.mjs";

const AJD = "2026-12-01";
const c2 = (x) => Math.round(x * 100) / 100;
const somme = (t) => c2(t.reduce((s, x) => s + x, 0));
const resa = (id) => ({ id, dossier_id: "D1", partenaire_id: "p1", date_service: "2026-11-25", statut: "confirme", montant_vente: 1000, libelle: id });

const PREVUS = [null, 600];
const MAINS = [[], [250], [600], [250, 350], [700]];
const SORTIES = [["rien", 0], ["250", 250], ["350", 350], ["250 + 350", 600], ["600", 600], ["700", 700]];
const DEJA_BANQUE = [0, 100];
const REPONSES = ["aucune", "oui", "non"];
// « banque » : un moyen que l'agence a elle-même nommé « Banque » (son identifiant devient « banque »), à ne pas confondre avec une sortie
// déjà notée d'un geste, qui porte le code réservé MOYEN_SORTIE_BANQUE (relecture R462-06).
const MOYENS = ["especes", "virement", "banque"];
const AUTRE = 400; // le second service d'un groupe, sans histoire : net de 400, rien de payé.

// `liens` (migration 255) : la sortie déjà notée porte son lien « ajoute », comme la base l'écrit.
function monde({ prevu, main, sorti, deja, moyen, groupe, liens = false }) {
  const versements = [...(deja ? [{ date: "2026-11-05", montant: deja, moyen: MOYEN_SORTIE_BANQUE, note: null, lot: "DEJA" }] : []), ...main.map((montant, i) => ({ date: "2026-11-10", montant, moyen, note: null, lot: `M${i}` }))];
  const paye = somme(versements.map((v) => v.montant));
  const dernier = versements[versements.length - 1];
  const table = {
    m1: { id: "net-m1", net_prevu: prevu, ...(paye ? { net_paye: paye, paye_le: dernier.date, paye_moyen: dernier.moyen, paye_lot: dernier.lot, paye_versements: versements } : {}), ...(liens && deja ? { paye_liens: [{ rapprochement: "DEJA", mouvement: null, montant: deja, date: "2026-11-05", mode: "ajoute" }] } : {}) },
    ...(groupe ? { g1: { id: "net-g1", net_prevu: AUTRE } } : {}),
  };
  const reservations = [resa("m1"), ...(groupe ? [resa("g1")] : [])];
  // Ce que banque_nets_sortis rend : le total, sortie déjà notée comprise.
  const sortis = sortisParNet(deja + sorti ? [{ net_id: "net-m1", montant: deja + sorti, dernier: "2026-11-28" }] : []);
  const netDe = (r) => netAvecBanque(table[r.id] || null, sortis);
  const outils = { reservationDe: (id) => reservations.find((r) => r.id === id) || null, netDe: (r) => table[r.id] || null, ajd: AJD, lotAncien: () => "ANCIEN" };
  let cle = 0;
  const ecrire = (envoi) => ecrituresPaiement(envoi, outils).forEach((x) => (table[x.reservation_id] = { ...table[x.reservation_id], ...x.valeurs }));
  return {
    table, reservations, netDe,
    ligne: (id = "m1") => ligneAPayer(reservations.find((r) => r.id === id), netDe(reservations.find((r) => r.id === id))),
    note: (id = "m1") => c2(Number((table[id] || {}).net_paye || 0)),
    // Migration 255 : la réponse s'enregistre (nets_trancher_sorties), la sortie est reliée ou ajoutée avec son lien.
    repondre: (l, meme) => ecrituresReponseSortie(reponseSortie(l, meme), { ...outils, sortieDe: (n) => sortis.get(n.id) || null, identifiant: () => `R${++cle}` }).forEach((x) => (table[x.reservation_id] = { ...table[x.reservation_id], ...x.valeurs })),
    // « Noter la sortie en banque » : un versement de moyen « banque », par nets_payer.
    noterBanque: (l, montant) => ecrire(noterSortie(l, `B${++cle}`, AJD, montant)),
    // La fenêtre « Payer » : les lignes qu'elle garde, son total, et ce que la base enregistre.
    payer: (lignes) => {
      const dues = lignes.filter(payable);
      if (!dues.length) return { fenetre: 0, enregistre: 0 };
      const seul = dues.length === 1;
      const fenetre = totalAPayer(dues);
      assert.equal(erreurPaiement(dues, { montant: seul ? dues[0].reste : null, date: AJD }, AJD), null, "la fenêtre accepte ce qu'elle propose");
      const avant = somme(dues.map((l) => Number((table[l.reservation.id] || {}).net_paye || 0)));
      ecrire({ lignes: dues.map((l) => ({ reservation_id: l.reservation.id, vu: l.paye, ...(seul ? { montant: dues[0].reste } : {}) })), lot: `P${++cle}`, date: AJD, moyen: "virement", note: null });
      const enregistre = c2(somme(dues.map((l) => Number(table[l.reservation.id].net_paye || 0))) - avant);
      return { fenetre, enregistre };
    },
  };
}

test("matrice : dans chaque case, l'écran ne fait jamais payer au-delà du net prévu, la fenêtre et l'enregistrement concordent, et sans réponse rien ne bouge", () => {
  let cases = 0;
  const fautes = [];
  for (const prevu of PREVUS) for (const main of MAINS) for (const [nomSortie, sorti] of SORTIES) for (const deja of DEJA_BANQUE) for (const reponse of REPONSES) for (const moyen of MOYENS) for (const groupe of [false, true]) {
    cases++;
    const ou = `prévu ${prevu ?? "absent"}, noté [${main.join(" + ") || "rien"}] (${moyen}), sortie ${nomSortie}, déjà notée ${deja}, réponse ${reponse}, ${groupe ? "groupe" : "seul"}`;
    const faute = (quoi) => fautes.push(`${ou} : ${quoi}`);
    const m = monde({ prevu, main, sorti, deja, moyen, groupe });
    const H = somme(main);
    // L'argent réellement sorti pour ce service, selon ce que la personne sait : la sortie est le paiement noté (le plus grand des deux
    // fait foi), ou elle vient en plus. Sans rien de noté à la main, la sortie est un paiement.
    const vrai = c2(deja + (reponse === "non" ? H + sorti : Math.max(H, sorti)));
    const noteAvant = m.note();
    const question = m.ligne().question;
    const sortieSansNote = !H && sorti > 0;
    let paye = 0; // ce que l'écran a fait payer en plus (les fenêtres « Payer »), service m1 seulement
    let payeAutre = 0;
    const payerTout = () => {
      // Le geste de la personne : « Payer » sur la ligne, ou « Tout payer » sur le groupe. Les lignes non payables sont écartées par la fenêtre.
      const lignes = groupe ? [m.ligne("m1"), m.ligne("g1")] : [m.ligne("m1")];
      const avantM1 = m.note("m1");
      const { fenetre, enregistre } = m.payer(lignes);
      if (fenetre !== enregistre) faute(`la fenêtre dit ${fenetre}, la base enregistre ${enregistre}`);
      paye = c2(paye + m.note("m1") - avantM1);
      if (groupe) payeAutre = m.note("g1");
    };

    // 5. Dès qu'un paiement est noté à la main et qu'une sortie attend, tant qu'une réponse peut changer quelque chose, la question est
    //    posée avec ses deux réponses, et le reste affiché ne dépend d'aucune des deux.
    if (prevu !== null && H > 0 && sorti > 0) {
      const l = m.ligne();
      const resteAttendu = Math.max(0, c2(prevu - (deja + Math.max(H, sorti))));
      const utile = resteAttendu > 0 || c2(Math.min(sorti, prevu - deja) - H) > 0;
      if (l.question !== utile) faute(`question ${l.question ? "posée" : "absente"}, attendu ${utile ? "posée" : "absente"}`);
      if (l.reste !== resteAttendu) faute(`reste affiché ${l.reste}, attendu ${resteAttendu} (prévu moins le plus grand du noté et du sorti)`);
      const r = reponsesSortie(l);
      if (l.question && !(r && r.oui && r.non && ["noter", "payer"].includes(r.oui.geste) && ["noter", "refus"].includes(r.non.geste) && (r.oui.geste !== "noter" || r.oui.montant > 0) && (r.oui.geste !== "payer" || r.oui.montant > 0))) faute("question sans ses deux réponses");
      if (l.question && r.non.geste === "refus" && !(c2(deja + H + sorti) > prevu)) faute("« non » refusé alors que noté plus sortie tiennent dans le net prévu");
      if (!l.question && reponsesSortie(l) !== null) faute("des réponses sans question");
    } else if (m.ligne().question) faute("question posée sans paiement noté à la main ou sans sortie");
    if (reponse === "aucune" && (question || sortieSansNote)) {
      // 3. Sans réponse (ou sans avoir noté la sortie) : le service ne se paie pas, seul ou dans un groupe, et rien n'est écrit.
      const l = m.ligne();
      if (payable(l)) faute("payable sans réponse");
      if (prevu !== null && l.reste > 0 && c2(vrai + l.reste) > Math.max(prevu, vrai) && !question) faute(`reste affiché ${l.reste} au-delà du net prévu`);
      payerTout();
      if (m.note() !== noteAvant) faute(`net noté passé de ${noteAvant} à ${m.note()} sans réponse`);
    } else {
      // On suit l'écran jusqu'à ce qu'il ne propose plus rien : la réponse est redonnée chaque fois que la question revient.
      for (let tour = 0; tour < 6; tour++) {
        const l = m.ligne();
        if (l.question) {
          const r = reponsesSortie(l);
          if (reponse === "oui" && r.oui.geste === "noter") m.noterBanque(l, r.oui.montant);
          else if (reponse === "oui") {
            // « Oui : payer le solde » : la fenêtre s'ouvre sur cette seule ligne, la question levée.
            const avant = m.note();
            const { fenetre, enregistre } = m.payer([dejaNote(l)]);
            if (fenetre !== enregistre) faute(`« payer le solde » : la fenêtre dit ${fenetre}, la base enregistre ${enregistre}`);
            paye = c2(paye + m.note() - avant);
          } else if (r.non.geste === "noter") m.noterBanque(l, r.non.montant);
          else break; // « non » refusé : noté plus sortie dépassent le net prévu, l'écran le dit et n'écrit rien
        } else if (l.aNoter > 0) m.noterBanque(l, l.aNoter);
        else if (payable(l)) payerTout();
        else break;
      }
      if (groupe && payable(m.ligne("g1"))) payerTout();
      // 4. Pas d'impasse : quand l'argent réellement sorti est sous le net prévu, le solde exact a pu être payé.
      if (prevu !== null && vrai <= prevu && c2(vrai + paye) !== prevu) faute(`sorti ${vrai}, payé en plus ${paye} : le net prévu de ${prevu} n'est pas soldé`);
    }
    // 1. Jamais au-delà du net prévu (ni un centime de plus quand il est déjà dépassé, ni rien sans net prévu).
    if (prevu === null ? paye !== 0 : c2(vrai + paye) > Math.max(prevu, vrai)) faute(`sorti ${vrai}, payé en plus ${paye} pour un net prévu de ${prevu ?? "absent"}`);
    // Rien ne baisse jamais, et le service voisin du groupe est soldé à son net, pas plus.
    if (m.note() < noteAvant) faute(`net noté baissé de ${noteAvant} à ${m.note()}`);
    if (groupe && payeAutre > AUTRE) faute(`l'autre service du groupe payé ${payeAutre} pour ${AUTRE}`);
    // Le tableau du dû ne promet jamais un reste plus grand que celui de la ligne.
    const g = duParPartenaire(m.reservations, m.netDe)[0];
    const resteLignes = somme(m.reservations.map((r) => m.ligne(r.id).reste));
    if (c2(g.reste) !== resteLignes) faute(`tableau du dû : reste ${g.reste}, lignes ${resteLignes}`);
  }
  assert.equal(cases, 2 * 5 * 6 * 2 * 3 * 3 * 2);
  assert.deepEqual(fautes.slice(0, 12), [], `${fautes.length} case(s) fausse(s) sur ${cases}`);
});

// L'axe « relié » réel (migration 255, lot B de la PR 404) : la réponse ne passe plus par un versement noté d'un geste, elle s'enregistre
// en base. « Oui » relie la sortie et écrit ce qui manque au noté ; « non » l'ajoute en entier ; rien de noté, elle se note d'un geste.
// Mêmes cases, mêmes propriétés, plus une : une réponse donnée ne revient pas.
test("matrice, réponse enregistrée (migration 255) : mêmes cases, la sortie est reliée ou ajoutée, jamais au-delà du net prévu, et la question ne revient pas", () => {
  let cases = 0;
  const fautes = [];
  for (const prevu of PREVUS) for (const main of MAINS) for (const [nomSortie, sorti] of SORTIES) for (const deja of DEJA_BANQUE) for (const reponse of REPONSES) for (const moyen of MOYENS) for (const groupe of [false, true]) {
    cases++;
    const ou = `prévu ${prevu ?? "absent"}, noté [${main.join(" + ") || "rien"}] (${moyen}), sortie ${nomSortie}, déjà notée ${deja}, réponse ${reponse}, ${groupe ? "groupe" : "seul"}`;
    const faute = (quoi) => fautes.push(`${ou} : ${quoi}`);
    const m = monde({ prevu, main, sorti, deja, moyen, groupe, liens: true });
    const H = somme(main);
    const vrai = c2(deja + (reponse === "non" ? H + sorti : Math.max(H, sorti)));
    const noteAvant = m.note();
    const question = m.ligne().question;
    const sortieSansNote = !H && sorti > 0;
    let paye = 0;
    let payeAutre = 0;
    let repondu = false;
    const payerTout = () => {
      const lignes = groupe ? [m.ligne("m1"), m.ligne("g1")] : [m.ligne("m1")];
      const avantM1 = m.note("m1");
      const { fenetre, enregistre } = m.payer(lignes);
      if (fenetre !== enregistre) faute(`la fenêtre dit ${fenetre}, la base enregistre ${enregistre}`);
      paye = c2(paye + m.note("m1") - avantM1);
      if (groupe) payeAutre = m.note("g1");
    };
    if (reponse === "aucune" && (question || sortieSansNote)) {
      const l = m.ligne();
      if (payable(l)) faute("payable sans réponse");
      payerTout();
      if (m.note() !== noteAvant) faute(`net noté passé de ${noteAvant} à ${m.note()} sans réponse`);
    } else {
      try {
        for (let tour = 0; tour < 6; tour++) {
          const l = m.ligne();
          if (l.question) {
            if (repondu) { faute("la question revient après la réponse"); break; }
            if (reponse === "oui") m.repondre(l, true);
            else if (l.nonNote > 0) m.repondre(l, false);
            else break; // « en plus » dépasserait le net prévu : pas de geste, le net prévu se corrige d'abord
            repondu = true;
          } else if (l.sortiBanque > 0 && l.prevu !== null && !l.depasse) m.repondre(l, false);
          else if (payable(l)) payerTout();
          else break;
        }
      } catch (e) {
        faute(`un geste proposé par l'écran est refusé : ${e.message}`);
      }
      if (groupe && payable(m.ligne("g1"))) payerTout();
      if (prevu !== null && vrai <= prevu && c2(vrai + paye) !== prevu) faute(`sorti ${vrai}, payé en plus ${paye} : le net prévu de ${prevu} n'est pas soldé`);
      // Ce qui est noté après la réponse est ce qui est réellement sorti, plafonné au net prévu, plus ce que l'écran a fait payer.
      if (repondu && prevu !== null && vrai <= prevu && m.note() !== c2(vrai + paye)) faute(`net noté ${m.note()} pour ${c2(vrai + paye)} réellement sortis`);
    }
    if (prevu === null ? paye !== 0 : c2(vrai + paye) > Math.max(prevu, vrai)) faute(`sorti ${vrai}, payé en plus ${paye} pour un net prévu de ${prevu ?? "absent"}`);
    if (m.note() < noteAvant) faute(`net noté baissé de ${noteAvant} à ${m.note()}`);
    if (groupe && payeAutre > AUTRE) faute(`l'autre service du groupe payé ${payeAutre} pour ${AUTRE}`);
    const g = duParPartenaire(m.reservations, m.netDe)[0];
    const resteLignes = somme(m.reservations.map((r) => m.ligne(r.id).reste));
    if (c2(g.reste) !== resteLignes) faute(`tableau du dû : reste ${g.reste}, lignes ${resteLignes}`);
  }
  assert.equal(cases, 2 * 5 * 6 * 2 * 3 * 3 * 2);
  assert.deepEqual(fautes.slice(0, 12), [], `${fautes.length} case(s) fausse(s) sur ${cases}`);
});
