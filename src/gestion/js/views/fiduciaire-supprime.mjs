// Un dossier supprimé et la fiduciaire (relecture R451-33). Les factures et les relevés déjà émis sont figés par la base : la confirmation de suppression les cite, et
// la carte d'un service disparu ne demande plus de corriger une réservation qui n'existe plus.
import { etat } from "../etat.mjs";
import { h, confirmer } from "../ui.mjs";
import { formatMontant, formatDate } from "../calc.mjs";
import { tr, N_, pluriel } from "../i18n.mjs";

// Combien de jours en corbeille, et la phrase sur la fiduciaire, vide s'il n'y a rien. Une lecture qui échoue ne tait pas la règle.
export async function annonceSuppression(dossierId) {
  if (!etat.store.dossierSuppression) return { jours: 90, reste: "" };
  let x;
  try {
    x = await etat.store.dossierSuppression(dossierId);
  } catch {
    return { jours: 90, reste: tr("Ce qui a déjà été émis pour la fiduciaire reste, avec son numéro.") };
  }
  const liste = x ? [...x.factures, ...x.releves.map((m) => tr("relevé {mois}", { mois: `${m.slice(5)}.${m.slice(0, 4)}` }))] : [];
  return { jours: (x && x.jours) || 90, reste: liste.length ? pluriel(liste.length, N_("Reste {n} pièce déjà émise pour la fiduciaire, rien ne l'efface : {liste}."), N_("Restent {n} pièces déjà émises pour la fiduciaire, rien ne les efface : {liste}."), { liste: liste.join(", ") }) : "" };
}

export const serviceSupprime = (l) => !!l.a_revoir && !l.type && (l.manque || []).includes("service_supprime");
// `agir` : celui de l'écran Fiduciaire (une action à la fois, puis la liste relue). L'avoir n'est pas la suite normale : bouton secondaire.
export function carteServiceSupprime(l, { agir, occupe, numeroDe }) {
  const montant = formatMontant(l.deja_facture, l.devise);
  const annuler = () => agir(async () => {
    if (!(await confirmer(tr("Annuler par un avoir les {montant} déjà facturés pour ce service ? L'avoir est définitif.", { montant }), tr("Émettre l'avoir"), true))) return null;
    return etat.store.fiduciaireAnnuler(l.reservation_id, null, l.destinataire_cle || null);
  }, (id) => { const numero = id && numeroDe(id); return numero ? tr("Avoir {numero} émis.", { numero }) : ""; });
  return h("article", { class: "fid-carte a-revoir" },
    h("div", { class: "fid-carte-haut" }, h("div", null,
      h("h3", null, l.libelle),
      h("p", { class: "ligne-a" }, h("span", { class: "etiquette" }, tr("À")), " ", h("strong", null, l.destinataire_nom || "–")),
      l.date_service ? h("p", { class: "ligne-date" }, h("span", { class: "etiquette" }, tr("Service du")), " ", formatDate(l.date_service)) : null,
      h("p", { class: "avertissement" }, tr("Le dossier ou le service a été supprimé, {montant} étaient déjà facturés. Si cette part a bien été reçue, rien à faire. Sinon, annulez la facture par un avoir.", { montant }))
    ), h("div", { class: "fid-montant" })),
    h("div", { class: "actions" }, h("button", { class: "secondaire", type: "button", disabled: occupe, onclick: annuler }, tr("Annuler par un avoir ({montant})", { montant })))
  );
}
