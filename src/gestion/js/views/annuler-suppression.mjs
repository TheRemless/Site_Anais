// « Annuler » après une suppression (14.12.2026) pour ce qui n'a pas de corbeille : la ligne est remise telle qu'elle était. Chargé après
// la suppression.
import { etat, peut, inserer, modifier, enregistrerLie, enregistrerReglages, reglages, chargerDossier, restaurerDossier, relireNets, naviguer } from "../etat.mjs";
import { toast } from "../ui.mjs";
import { tr } from "../i18n.mjs";

const rafraichir = () => naviguer(location.hash);

// Après avoir recréé la ligne : la base redonne ce qu'elle avait effacé avec elle (migration 340). Faux : rien n'a pu être redemandé.
async function rendreRetrait(id) {
  try {
    await etat.store.rpc("rendre_retrait", { p_id: id });
    return true;
  } catch {
    return false;
  }
}

// Un message avec « Annuler » qui joue `faire` ; sans le droit de récrire, le message seul.
export function toastAnnuler(message, permis, faire) {
  toast(message, false, permis ? {
    action: tr("Annuler"),
    faire: async () => {
      try {
        await faire();
      } catch (err) {
        toast(tr("Impossible de revenir en arrière : {message}", { message: err.message }), true);
      }
    },
  } : {});
}

export function clientSupprime(client, id) {
  toastAnnuler(tr("Client supprimé."), peut("clients.ecrire"), async () => {
    await inserer("clients", client);
    // Sa mémoire de l'assistant et ses liens reviennent avec lui ; sinon le message ne dit pas « récupéré ».
    toast((await rendreRetrait(id)) ? tr("Client récupéré.") : tr("Fiche du client recréée. La mémoire de l'assistant et ses liens WhatsApp et banque ne sont pas revenus."));
    naviguer(`#/client/${id}`);
  });
}

export function catalogueSupprime(entree, apres) {
  toastAnnuler(tr("Entrée supprimée."), peut("catalogue.ecrire"), async () => {
    await inserer("catalogue", entree);
    toast(tr("Entrée récupérée."));
    apres();
  });
}

// Un message type : remis à sa place dans la liste d'aujourd'hui (celle des réglages a pu changer entre-temps).
export function messageSupprime(message, rang, apres) {
  toastAnnuler(tr("Message supprimé."), peut("reglages.ecrire"), async () => {
    const liste = (reglages().messages || []).filter((m) => m.id !== message.id);
    liste.splice(Math.min(rang, liste.length), 0, message);
    await enregistrerReglages({ ...reglages(), messages: liste });
    toast(tr("Message récupéré."));
    apres();
  });
}

export function dossierSupprime(dossierId) {
  if (etat.store.mode !== "supabase") return toast(tr("Dossier supprimé."));
  toastAnnuler(tr("Dossier supprimé."), peut("dossiers.supprimer"), async () => {
    const x = (await etat.store.corbeille(etat.entiteId)).find((c) => c.ligne.id === dossierId);
    if (!x) throw new Error(tr("Il n'est plus dans la corbeille : quelqu'un l'a déjà récupéré ou le délai est passé."));
    await restaurerDossier(x.id);
    toast(tr("Dossier récupéré."));
    naviguer(`#/dossier/${dossierId}`);
  });
}

// Une réservation supprimée : elle revient avec ses nets, et la facture reprend les lignes retirées, sauf si elle a changé depuis.
export function reservationSupprimee({ ligne, nets, documents, apres }) {
  const permis = peut("dossiers.ecrire") && (!documents.length || peut("documents.ecrire"));
  toastAnnuler(tr("Réservation supprimée."), permis, async () => {
    if (documents.length) {
      await chargerDossier(ligne.dossier_id);
      for (const d of documents) {
        const actuel = etat.db.documents.find((x) => x.id === d.id);
        if (!actuel || JSON.stringify(actuel.contenu) !== JSON.stringify(d.apres)) throw new Error(tr("La facture a changé depuis : recréez le service."));
      }
    }
    await inserer("reservations", ligne);
    const rendu = await rendreRetrait(ligne.id);
    // Les nets revenus gardent leur identifiant d'avant : la mémoire les relit avant de les récrire.
    await relireNets(ligne.id);
    for (const d of documents) await modifier("documents", d.id, { contenu: d.avant, updated_at: new Date().toISOString() });
    if (nets) {
      const { id, created_at, updated_at, entite_id, reservation_id, ...valeurs } = nets;
      await enregistrerLie("reservations_nets", "reservation_id", ligne.id, valeurs);
    }
    if (apres) await apres();
    const sansNet = !rendu && !peut("partenaires.nets");
    toast(sansNet ? tr("Réservation récupérée. Son prix net n'est pas revenu : demandez à une personne qui voit les prix nets de le vérifier.") : tr("Réservation récupérée."), sansNet);
    rafraichir();
  });
}
