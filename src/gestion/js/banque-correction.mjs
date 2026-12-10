// Banque : corriger une commission depuis un mouvement (décision de Jérémy du 02.12.2026 : « tu changes juste la commission du dossier, tu la
// passes à 225 THB »). La personne donne un seul chiffre, la commission juste ; ce plan dit ce qui s'écrit, et quand. Fonction pure, sans
// écran ni base : testée par tests/gestion-banque-correction.test.js.
//   * service ouvert : la commission prévue passe par la correction existante (corriger_commission, migration 119 : motif et trace) ; le reçu
//     noté ne monte qu'après le classement du mouvement (`recu`) : un classement refusé ou abandonné ne laisse pas une commission « reçue »
//     sans ligne de banque ;
//   * service soldé : la correction existante le refuse et la base plafonne au reçu, donc tout s'écrit d'un coup avant le classement
//     (`solde`, avec `retour` pour remettre l'état d'avant si la base refuse le classement), motif et note compris ;
//   * le reçu ne monte que de ce que la banque montre, jamais au-delà de la commission juste : un acompte ne devient pas « tout reçu ».
import { correctionCommission } from "./encaisser-calc.mjs";

const nombre = (x) => (x === null || x === undefined || x === "" ? null : Number(x));
// La date du versement partiel est la plus tardive connue : la fiduciaire date par elle (relectures R446-B02 et B09).
const plusTardive = (...dates) => dates.filter(Boolean).sort().at(-1) || null;
const c2 = (x) => Math.round(Number(x) * 100);

// Ce mouvement s'ajoute-t-il à ce qui est déjà noté reçu, ou en fait-il partie ? La banque ne le dit pas quand une partie du reçu noté n'y
// figure pas encore (acompte en espèces, ou virement noté avant l'import du relevé). Rend { ambigu, defaut } (defaut : vrai s'il s'ajoute).
//   * tout le reçu noté est déjà en banque : il s'ajoute, rien à demander ;
//   * l'ajouter dépasserait la commission juste : il en fait partie ;
//   * sinon on demande ; proposé : il en fait partie s'il égale ce qui n'est pas encore en banque, il s'ajoute sinon.
export function versement({ recu, dejaBanque = 0, partMouvement = 0, juste }) {
  const r = c2(recu || 0);
  const deja = c2(dejaBanque);
  const part = c2(partMouvement);
  if (!r || deja >= r) return { ambigu: false, defaut: true };
  if (r + part > c2(juste || 0)) return { ambigu: false, defaut: false };
  return { ambigu: true, defaut: part !== r - deja };
}

// r : la réservation ; n : sa ligne privée (ou null) ; choix : { juste, motif, note, dejaBanque, partMouvement, date, enPlus, maintenant }
// (montants ; date du mouvement ; enPlus : réponse de la personne, nul pour la valeur proposée).
// Rend { erreur } ou { erreur: null, juste, prevue: { commission, note } | null, recu: {…} | null, solde: {…} | null, retour: {…} | null }.
export function planCorrection(r, n, { juste, motif, note = "", dejaBanque = 0, partMouvement = 0, date = null, enPlus = null, maintenant = new Date().toISOString() }) {
  const v = nombre(juste);
  if (v === null || !Number.isFinite(v) || v < 0 || Math.abs(v * 100 - Math.round(v * 100)) > 1e-6) return { erreur: "commission" };
  const net = n || {};
  const cible = c2(v);
  const recu = nombre(net.commission_recue);
  const prevu = nombre(net.commission_prevue);
  const rien = { erreur: null, juste: cible / 100, prevue: null, recu: null, solde: null, retour: null };
  if (recu !== null && cible < c2(recu)) return { erreur: "sous_recu" };
  // Ce que le service aura reçu une fois ce mouvement classé, en centièmes.
  const ajoute = enPlus ?? versement({ recu, dejaBanque, partMouvement, juste: v }).defaut;
  const vu = Math.min(cible, ajoute ? Math.max(c2(recu || 0), c2(dejaBanque)) + c2(partMouvement) : Math.max(c2(recu || 0), c2(dejaBanque) + c2(partMouvement)));

  if (net.commission_recue_le && recu !== null) {
    if (cible === c2(recu)) return { erreur: "inchange" };
    // Mêmes contrôles que la correction d'un service ouvert (prix, motif, note), sur la ligne vue comme non soldée.
    const res = correctionCommission(r, { ...net, commission_recue_le: null, commission_prevue: null }, { mode: "commission", commission: v, motif, note });
    if (res.erreur) return { erreur: res.erreur };
    const solde = {
      commission_recue: vu / 100,
      commission_prevue: cible / 100,
      commission_prevue_auto: null,
      commission_avant_correction: prevu,
      commission_apres_correction: cible / 100,
      commission_corrigee_le: maintenant,
      commission_corrigee_motif: motif,
      commission_corrigee_note: res.note,
      commission_soldee_par_correction: false,
      // L'écart noté au solde (rabais, vendu plus cher) ne vaut plus : la commission juste remplace le prévu.
      commission_ecart_motif: null,
      commission_ecart_note: null,
      // La banque ne montre pas encore tout : le service redevient à encaisser, le reste n'est pas inventé.
      ...(vu < cible ? { commission_recue_le: null, commission_partielle_le: plusTardive(net.commission_partielle_le, net.commission_recue_le, date) } : {}),
    };
    return { ...rien, solde, retour: Object.fromEntries(Object.keys(solde).map((k) => [k, net[k] ?? (k === "commission_soldee_par_correction" ? false : null)])) };
  }

  let prevue = null;
  if (prevu === null || c2(prevu) !== cible) {
    const res = correctionCommission(r, net, { mode: "commission", commission: v, motif, note });
    if (res.erreur) return { erreur: res.erreur };
    prevue = { commission: res.commission, note: res.note };
  }
  // Sans reçu noté, rien à relever : la base compte alors le prévu.
  // Sans rien de reçu, une ancienne date partielle ne compte plus : elle est remplacée, ou effacée au solde.
  const partielAvant = Number(recu) > 0 ? net.commission_partielle_le : null;
  const ecrit = recu !== null && vu > c2(recu)
    ? { commission_recue: vu / 100, ...(vu === cible ? { commission_recue_le: date, ...(net.commission_partielle_le && !partielAvant ? { commission_partielle_le: null } : {}) } : { commission_partielle_le: plusTardive(partielAvant, date) }) }
    : null;
  return prevue || ecrit ? { ...rien, prevue, recu: ecrit } : { erreur: "inchange" };
}
