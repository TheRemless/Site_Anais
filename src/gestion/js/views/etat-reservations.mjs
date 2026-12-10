// Relit l'état de ces services en base : annulé, payé sur place, dossier annulé (refonte D17). Un service annulé depuis l'affichage passerait la relecture
// des nets et ne serait refusé qu'à l'enregistrement : la fenêtre « Payer » le sait avant de s'ouvrir. Chargé à la demande, avec la fenêtre.
// Rend faux quand la lecture a échoué ou qu'une ligne manque.
import { etat, rebatirDonnees } from "../etat.mjs";

export async function relireEtatReservations(reservationIds) {
  if (typeof etat.store.etatReservations !== "function") return true;
  try {
    const ids = [...new Set([].concat(reservationIds).filter(Boolean))];
    const lus = (await etat.store.etatReservations(ids)) || [];
    let change = false;
    for (const x of lus) {
      const r = etat.brut.reservations.find((y) => y.id === x.id);
      if (r && (r.statut !== x.statut || !!r.paye_sur_place !== !!x.paye_sur_place)) {
        r.statut = x.statut;
        r.paye_sur_place = !!x.paye_sur_place;
        change = true;
      }
      const d = etat.brut.dossiers.find((y) => y.id === x.dossier_id);
      if (d && !!d.annule !== !!x.dossier_annule) {
        d.annule = !!x.dossier_annule;
        change = true;
      }
    }
    if (change) rebatirDonnees();
    return ids.every((id) => lus.some((x) => x.id === id));
  } catch {
    return false;
  }
}
