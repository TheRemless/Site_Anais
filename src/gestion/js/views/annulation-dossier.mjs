// Marquer un dossier annulé sans passer par la fenêtre des services (dossier sans réservation à annuler ni facture à corriger). Le dossier annulé garde ses
// paiements et reste consultable ; rien n'est envoyé au prestataire. L'annulation de services, elle, a sa fenêtre (annuler-services.mjs).
import { etat, modifier } from "../etat.mjs";
import { confirmer, toast } from "../ui.mjs";
import { tr, N_, pluriel } from "../i18n.mjs";

// Marque le dossier annulé (après la confirmation de qui l'appelle). Ses réservations encore actives sont proposées à l'annulation avec lui.
export async function marquerDossierAnnule(d) {
  const aAnnuler = etat.db.reservations.filter((x) => x.dossier_id === d.id && x.statut !== "annule");
  await modifier("dossiers", d.id, { annule: true });
  // Les réservations d'un dossier annulé ne comptent déjà plus dans l'agenda ni dans le dû ; on propose de les marquer aussi, pour que la liste et les vouchers soient justes.
  if (aAnnuler.length && (await confirmer(pluriel(aAnnuler.length, N_("Ce dossier a {n} réservation active. La marquer aussi comme annulée ? Le prestataire n'est pas prévenu par l'outil."), N_("Ce dossier a {n} réservations actives. Les marquer aussi comme annulées ? Les prestataires ne sont pas prévenus par l'outil.")), tr("Marquer les réservations annulées"), true))) {
    try {
      // La marque permet de les proposer à la réactivation du dossier (et pas celles annulées une à une avant).
      for (const x of aAnnuler) await modifier("reservations", x.id, { statut: "annule", details: { ...(x.details || {}), annule_avec_dossier: true } });
    } catch (err) {
      toast(tr("Une réservation n'a pas pu être annulée : {message}", { message: err.message }), true);
    }
  }
}
