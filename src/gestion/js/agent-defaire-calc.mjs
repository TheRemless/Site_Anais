// Défaire une carte de l'Assistant hors argent (06.12.2026) : une modification validée, un dossier créé. Dans l'heure, tant que rien n'est parti au client.
// Ce qui permet de revenir en arrière est gardé sur la carte au moment de la validation (agent_noter_defaire, migration 271) ; le retour en arrière lui-même
// passe par les écrans habituels (la fiche du service, la corbeille des dossiers). Calcul pur : ni écran, ni requête, ni traduction.
export const FENETRE_DEFAIRE_MIN = 60;
// Les champs dont le retour n'est pas un simple « remettre l'ancienne valeur » : une option ajoutée touche la facture, une annulation retire ses lignes (autre carte), une note
// ou une remarque s'AJOUTE au texte déjà là (remettre l'ancienne valeur la laisserait ou la doublerait), les sièges et « aucun siège » se commandent entre eux.
const SANS_RETOUR = new Set(["annulation", "option", "note_interne", "remarque", "remarque_voucher", "sieges", "sieges_bebe", "sans_siege"]);

// Ce qui part chez le client : un voucher ou une confirmation envoyés, un rappel de la veille, un résultat d'envoi incertain (Point du soir, voucher).
export function partiAuClient(reservation) {
  const d = (reservation && reservation.details) || {};
  return !!((d.envois && d.envois.client) || d.pickup_annonce || d.voucher_incertain);
}

// Ce que la base garde pour une modification : le champ, la valeur d'avant et d'après, la version de la ligne écrite. null : pas de retour d'un clic.
export function defairePourModification(donnees, ecrite) {
  if (!donnees || !ecrite || !ecrite.id || SANS_RETOUR.has(donnees.champ) || !donnees.champ) return null;
  if (String(donnees.avant ?? "") === String(donnees.valeur ?? "")) return null;
  return { type: "modification", reservation_id: ecrite.id, champ: donnees.champ, avant: String(donnees.avant ?? ""), valeur: String(donnees.valeur ?? ""), version: String(ecrite.updated_at || "") };
}
export const defairePourDossier = (dossiers) => {
  const ids = (dossiers || []).filter((d) => d && d.id).map((d) => ({ id: d.id }));
  return ids.length && ids.length <= 4 ? { type: "dossier", dossiers: ids } : null;
};

// Peut-on défaire cette carte maintenant ? `lu` : { reservations, dossiers, documents, paiements } tels que l'écran les a, de l'entreprise de la carte.
// Rend { ok: true } ou { ok: false, raison } : « inconnu » (rien à défaire), « fait » (déjà défaite), « delai » (plus d'une heure), « envoye » (le client a reçu quelque
// chose), « paiement » (un paiement est noté), « change » (quelqu'un a retouché depuis), « absent » (la fiche n'existe plus).
export function peutDefaire(c, lu, maintenant = Date.now()) {
  const r = c && c.resultat;
  const d = r && r.defaire;
  if (!d || !["modification", "dossier"].includes(c.genre) || d.type !== c.genre) return { ok: false, raison: "inconnu" };
  if (r.defait_le) return { ok: false, raison: "fait" };
  if (!(maintenant - Date.parse(r.fait_le) <= FENETRE_DEFAIRE_MIN * 60000)) return { ok: false, raison: "delai" };
  if (d.type === "modification") {
    const x = (lu.reservations || []).find((y) => y.id === d.reservation_id);
    if (!x) return { ok: false, raison: "absent" };
    if (partiAuClient(x)) return { ok: false, raison: "envoye" };
    // Une facture envoyée depuis (la date change, les personnes changent : la facture a suivi) : le client l'a reçue telle qu'elle était.
    const jour = String(r.fait_le || "").slice(0, 10);
    if ((lu.documents || []).some((y) => y.dossier_id === x.dossier_id && y.envoye_le && String(y.envoye_le).slice(0, 10) >= jour)) return { ok: false, raison: "envoye" };
    if (d.version && String(x.updated_at || "") !== d.version) return { ok: false, raison: "change" };
    return { ok: true };
  }
  for (const { id } of d.dossiers) {
    const dossier = (lu.dossiers || []).find((y) => y.id === id);
    if (!dossier) return { ok: false, raison: "absent" };
    if ((lu.paiements || []).some((p) => p.dossier_id === id)) return { ok: false, raison: "paiement" };
    if ((lu.documents || []).some((x) => x.dossier_id === id && x.envoye_le)) return { ok: false, raison: "envoye" };
    if ((lu.reservations || []).some((x) => x.dossier_id === id && partiAuClient(x))) return { ok: false, raison: "envoye" };
  }
  return { ok: true };
}
