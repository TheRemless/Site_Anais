// Banque : corriger une commission depuis un mouvement (décision de Jérémy du 02.12.2026 : « tu changes juste la commission du dossier, tu la
// passes à 225 THB »). La personne donne un seul chiffre, la commission juste ; ce plan dit ce qui s'écrit. Fonction pure, sans écran ni
// base : testée par tests/gestion-banque-correction.test.js.
//   * service ouvert : la commission prévue passe par la correction existante (corriger_commission, migration 119 : motif et trace) ;
//   * le reçu noté ne monte que de ce que la banque montre (parts déjà validées sur la fiche et part de ce mouvement), jamais au-delà de la
//     commission juste : un acompte noté ne devient pas « tout reçu ». Sans reçu noté, rien à relever (la base compte alors le prévu) ;
//   * service soldé : la correction existante le refuse, seul le reçu passe à la commission juste.
import { correctionCommission } from "./encaisser-calc.mjs";

const nombre = (x) => (x === null || x === undefined || x === "" ? null : Number(x));
const c2 = (x) => Math.round(Number(x) * 100);

// r : la réservation ; n : sa ligne privée (ou null) ; choix : { juste, motif, note, dejaBanque, partMouvement, date } (montants, date du
// mouvement). Rend { erreur } ou { erreur: null, juste, prevue: { commission, note } | null, recu: { valeurs reservations_nets } | null }.
export function planCorrection(r, n, { juste, motif, note = "", dejaBanque = 0, partMouvement = 0, date = null }) {
  const v = nombre(juste);
  if (v === null || !Number.isFinite(v) || v < 0 || Math.abs(v * 100 - Math.round(v * 100)) > 1e-6) return { erreur: "commission" };
  const net = n || {};
  const cible = c2(v);
  const recu = nombre(net.commission_recue);
  const prix = nombre(r.montant_vente);
  if (recu !== null && cible < c2(recu)) return { erreur: "sous_recu" };
  if (net.commission_recue_le) {
    if (prix !== null && cible > c2(prix)) return { erreur: "au_dessus_prix" };
    return recu !== null && c2(recu) === cible ? { erreur: "inchange" } : { erreur: null, juste: cible / 100, prevue: null, recu: { commission_recue: cible / 100 } };
  }
  let prevue = null;
  if (nombre(net.commission_prevue) === null || c2(net.commission_prevue) !== cible) {
    const res = correctionCommission(r, net, { mode: "commission", commission: v, motif, note });
    if (res.erreur) return { erreur: res.erreur };
    prevue = { commission: res.commission, note: res.note };
  }
  let ecrit = null;
  if (recu !== null) {
    const vu = Math.min(cible, Math.max(c2(recu), c2(dejaBanque) + c2(partMouvement)));
    if (vu > c2(recu)) ecrit = { commission_recue: vu / 100, ...(vu === cible ? { commission_recue_le: date } : { commission_partielle_le: date }) };
  }
  return prevue || ecrit ? { erreur: null, juste: cible / 100, prevue, recu: ecrit } : { erreur: "inchange" };
}
