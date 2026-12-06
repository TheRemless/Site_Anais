// Défaire une carte de l'Assistant hors argent (migration 271) : confirmer, puis revenir en arrière par les écrans habituels (la même fiche du service, la corbeille des
// dossiers), puis marquer la carte défaite. Chargé à la demande : seul le bouton « Annuler » de views/agent.mjs l'appelle.
import { etat, supprimer as supprimerLigne, chargerDossier, appliquerLignes } from "../etat.mjs";
import { h, confirmer, toast } from "../ui.mjs";
import { tr, N_, pluriel } from "../i18n.mjs";
import { reservationModifiee } from "../agent-calc.mjs";
import { peutDefaire as peutDefaireCarte, defairePourModification, defairePourDossier } from "../agent-defaire-calc.mjs";

export const MOTIFS_DEFAIRE = { delai: N_("Plus d'une heure s'est écoulée : cela se corrige depuis la fiche."), envoye: N_("Un message est déjà parti au client : cela se corrige depuis la fiche."), paiement: N_("Un paiement est noté sur ce dossier : cela se corrige depuis la fiche."), change: N_("La fiche a été retouchée depuis : cela se corrige depuis la fiche."), absent: N_("La fiche n'existe plus."), fait: N_("Déjà défaite."), inconnu: N_("Rien à défaire d'un clic.") };
// `enregistrerReservation` vient de views/agent.mjs (il l'a déjà) : l'importer d'ici en ferait un morceau de plus, téléchargé d'avance (budget de vitesse).
const luPourDefaire = () => ({ reservations: etat.brut.reservations || [], dossiers: etat.brut.dossiers || [], documents: etat.brut.documents || [], paiements: etat.brut.paiements || [] });
const formatDateCourte = (iso) => String(iso).slice(0, 10).split("-").reverse().join(".");
// Sous une carte validée : « Annuler la modification » ou « Annuler la création » tant que c'est permis, « Défaite le … » une fois fait.
export function blocDefaire(c, { agir, defaireSimple }) {
  if (c.resultat.defait_le) return h("p", { class: "argent-defait" }, tr("Défaite le {date}.", { date: formatDateCourte(c.resultat.defait_le) }));
  return peutDefaireCarte(c, luPourDefaire()).ok ? h("div", { class: "actions gauche" }, h("button", { class: "secondaire", type: "button", onclick: (e) => agir(e.currentTarget, { faire: () => defaireSimple(c) }) }, c.genre === "dossier" ? tr("Annuler la création") : tr("Annuler la modification"))) : null;
}
export async function defaireSimple(c, { dansEntreprise, entiteVisee, enValidation, majOccupe, toutesLesCartes, redessiner, enregistrerReservation }) {
  if (enValidation.has(c.id)) return;
  const d = c.resultat.defaire;
  // Le dossier relu avec ses documents, ses paiements et ses services avant de décider : ce qui est parti, noté ou retouché depuis doit se voir.
  const relire = async (dossierId) => {
    const [, lignes] = await Promise.all([chargerDossier(dossierId).catch(() => null), etat.store.reservationsDuDossier(dossierId).catch(() => null)]);
    if (lignes) await appliquerLignes(async () => ({ lignes: { reservations: lignes } })).catch(() => {});
  };
  if (c.genre === "dossier") for (const x of d.dossiers) await relire(x.id);
  else {
    const r = (etat.brut.reservations || []).find((x) => x.id === d.reservation_id);
    if (r) await relire(r.dossier_id);
  }
  const p = peutDefaireCarte(c, luPourDefaire());
  if (!p.ok) return void toast(tr(MOTIFS_DEFAIRE[p.raison] || MOTIFS_DEFAIRE.inconnu), true);
  const dossiers = c.genre === "dossier" ? d.dossiers.map((x) => (etat.brut.dossiers || []).find((y) => y.id === x.id)).filter(Boolean) : [];
  const question = c.genre === "dossier" ? pluriel(dossiers.length, N_("Annuler la création du dossier {ref} ? Il part à la corbeille, d'où il peut être rétabli."), N_("Annuler la création de ces dossiers ({ref}) ? Ils partent à la corbeille, d'où ils peuvent être rétablis.")) : N_("Annuler cette modification ? Le service redevient comme avant.");
  if (!(await confirmer(tr(question, { ref: dossiers.map((x) => x.ref).join(", ") }), c.genre === "dossier" ? tr("Annuler la création") : tr("Annuler la modification"), true, tr("Garder")))) return;
  enValidation.add(c.id);
  majOccupe();
  let fait = false;
  try {
    if (c.genre === "modification") {
      const r = await dansEntreprise(entiteVisee(c), () => {
        const courante = etat.db.reservations.find((x) => x.id === d.reservation_id);
        return courante ? enregistrerReservation(reservationModifiee(courante, { ...c.donnees, champ: d.champ, valeur: d.avant, avant: d.valeur }), tr("Modification défaite."), courante) : { ok: false, motif: tr("Ce service n'existe plus.") };
      });
      if (!r || !r.ok) return void toast((r && r.motif) || tr("Rien n'a été défait."), true);
      fait = true;
    } else {
      for (const x of dossiers) {
        const r = await dansEntreprise(x.entite_id, async () => (await supprimerLigne("dossiers", x.id), { ok: true })).catch((err) => ({ ok: false, motif: err.message }));
        if (!r || !r.ok) return void toast((r && r.motif) || tr("Rien n'a été défait."), true);
      }
      fait = true;
      toast(tr("Création annulée : le dossier est à la corbeille."));
    }
  } finally {
    enValidation.delete(c.id);
    majOccupe();
    if (fait) {
      const x = await etat.store.agentMarquerDefait(c.id).catch((err) => (console.error("agent : noter le retour", err), null));
      const maj = toutesLesCartes().find((y) => y.id === c.id);
      if (maj) redessiner(Object.assign(maj, { resultat: x && x.resultat ? x.resultat : { ...maj.resultat, defait_le: new Date().toISOString() } }));
    }
  }
}

// Ce qu'il faut pour défaire est gardé dès que la carte est validée, avec la version de la ligne telle qu'elle est une fois les suites faites.
export async function noterDefaire(c, r, { toutesLesCartes, redessiner }) {
  let payload = null;
  if (c.genre === "modification" && r.reservation) payload = defairePourModification(c.donnees, (etat.brut.reservations || []).find((x) => x.id === r.reservation.id) || r.reservation);
  else if (c.genre === "dossier") payload = defairePourDossier(r.dossiers || (r.dossier ? [r.dossier] : []));
  if (!payload) return;
  try {
    const x = await etat.store.agentNoterDefaire(c.id, payload);
    const maj = x && x.ok && x.resultat ? toutesLesCartes().find((y) => y.id === c.id) : null;
    if (maj) redessiner(Object.assign(maj, { resultat: x.resultat }));
  } catch (err) {
    console.error("agent : garder de quoi défaire", err);
  }
}
