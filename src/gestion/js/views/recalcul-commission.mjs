// Recalculer la commission prévue de réservations qui existaient avant la règle chiffrée du partenaire.
// Un tap sur une réservation, ou un lot par partenaire avec l'aperçu de ce qui change avant d'appliquer.
import { nomClient } from "../etat.mjs";
import { contexteEntreprise, contexteDeLaLigne } from "../contexte-entreprise.mjs";
import { h, modal, toast } from "../ui.mjs";
import { formatDate } from "../calc.mjs";
import { recalculerCommissions } from "../operations-calc.mjs";
import { tr, N_, pluriel } from "../i18n.mjs";

// `cx` : l'entreprise (celle de la réservation, ou l'active par défaut). Une commission s'écrit toujours dans l'entreprise de sa réservation.
const contexte = (cx) => {
  // Les dossiers en devise étrangère : rien ne se calcule d'après leur prix de vente (migration 285). Lus à la première réservation.
  let devises = null;
  const etrangere = (r) => {
    devises ??= new Map(cx.resumes().map((x) => [x.dossier.id, x.devise]));
    return !!devises.get(r.dossier_id) && devises.get(r.dossier_id) !== cx.devise();
  };
  return { regleDe: cx.regleCommissionDe, netDe: cx.netReservation, ecartees: cx.dossiersAnnules(), etrangere };
};
const peutRecalculer = (cx) => cx.voitNets() && cx.peut("dossiers.ecrire");
const enregistrer = (x) => contexteDeLaLigne(x.reservation).enregistrerLie("reservations_nets", "reservation_id", x.reservation.id, { commission_prevue: x.apres });

// La réservation a-t-elle une commission à recalculer ? (sur place, règle complète, valeur différente de celle enregistrée)
export function commissionARecalculer(r) {
  const cx = contexteDeLaLigne(r);
  if (!peutRecalculer(cx)) return null;
  return recalculerCommissions([r], contexte(cx)).changements[0] || null;
}

// Une commission déjà reçue dont la valeur prévue s'écarte de la règle du partenaire : signalée sur la carte, jamais modifiée.
export function ecartCommissionRecue(r) {
  const cx = contexteDeLaLigne(r);
  if (!peutRecalculer(cx)) return null;
  return recalculerCommissions([r], contexte(cx)).ecartsRecus[0] || null;
}

// Un tap : applique la valeur calculée. Renvoie true si une commission a été enregistrée.
export async function recalculerUneCommission(r, apres = () => {}) {
  const cx = contexteDeLaLigne(r);
  const { prix } = cx;
  const t = recalculerCommissions([r], contexte(cx));
  if (!t.changements.length) {
    toast(t.impossibles ? tr("Commission impossible à calculer : la règle du partenaire ou le net manque.") : tr("La commission est déjà à jour."), !!t.impossibles);
    return false;
  }
  try {
    await enregistrer(t.changements[0]);
    toast(tr("Commission recalculée : {montant}.", { montant: prix(t.changements[0].apres) }));
    apres();
    return true;
  } catch (err) {
    toast(tr("Enregistrement impossible : {message}", { message: err.message }), true);
    return false;
  }
}

// Lot : toutes les réservations (d'un partenaire, ou de tous) avec un aperçu. Par défaut seules les commissions absentes sont remplies, pour ne pas
// écraser une valeur saisie à la main.
export function ouvrirRecalculCommissions(partenaireId = null, apres = () => {}, cx = contexteEntreprise()) {
  const { prix, nomPartenaire } = cx;
  if (!peutRecalculer(cx)) return;
  const seulementVides = h("input", { type: "checkbox", id: "rc-vides", checked: true });
  const resume = h("p", { "aria-live": "polite" });
  const liste = h("ul", { class: "cartes liste-recalcul" });
  const bouton = h("button", { class: "principal", type: "submit" }, tr("Appliquer"));
  let courant = null;
  const maj = () => {
    courant = recalculerCommissions(cx.db.reservations, contexte(cx), { partenaireId, seulementVides: seulementVides.checked });
    const n = courant.changements.length;
    resume.textContent = `${pluriel(n, N_("{n} commission à enregistrer"), N_("{n} commissions à enregistrer"))}${courant.inchanges ? ` · ${tr("{n} déjà justes", { n: courant.inchanges })}` : ""}${courant.impossibles ? ` · ${tr("{n} impossibles (règle ou net manquant)", { n: courant.impossibles })}` : ""}`;
    liste.replaceChildren(...courant.changements.slice(0, 40).map((x) => {
      const d = cx.dossierDe(x.reservation.dossier_id);
      const client = d ? nomClient(cx.clientDe(d.client_id)) : "";
      return h("li", { class: "carte" }, h("span", { class: "carte-titre" }, [client, x.reservation.libelle, x.reservation.date_service ? formatDate(x.reservation.date_service) : ""].filter(Boolean).join(" · ")), h("span", { class: "carte-droite" }, h("strong", null, x.avant === null ? prix(x.apres) : `${prix(x.avant)} → ${prix(x.apres)}`)));
    }));
    bouton.disabled = n === 0;
  };
  seulementVides.addEventListener("change", maj);
  maj();
  const fermer = modal(
    tr("Recalculer les commissions{partenaire}", { partenaire: partenaireId ? ` · ${nomPartenaire(partenaireId)}` : "" }),
    h(
      "form",
      {
        class: "modal-corps",
        onsubmit: async (e) => {
          e.preventDefault();
          bouton.disabled = true;
          try {
            for (const x of courant.changements) await enregistrer(x);
            fermer();
            toast(tr("Commissions recalculées."));
            apres();
          } catch (err) {
            toast(tr("Enregistrement impossible : {message}", { message: err.message }), true);
            bouton.disabled = false;
          }
        },
      },
      h("p", { class: "aide" }, tr("Pour les services payés sur place dont la commission n'est pas encore reçue : la règle du partenaire est appliquée aux réservations déjà créées.")),
      h("label", { class: "case", for: "rc-vides" }, seulementVides, tr("Seulement celles qui n'ont pas encore de commission prévue")),
      resume,
      liste,
      h("div", { class: "actions" }, h("button", { class: "secondaire", type: "button", onclick: () => fermer() }, tr("Annuler")), bouton)
    ),
    { protege: false }
  );
}

// Bandeau toujours visible dans À encaisser : il dit combien de commissions prévues manquent ou s'écartent de la règle de leur partenaire,
// et ouvre le recalcul même quand tout est à jour (une règle posée ou changée après coup se rattrape d'ici).
// `voirSans(services)` : donne les services comptés « sans commission ni règle » à l'écran, qui rend le geste « les montrer » (À encaisser).
export function bandeauRecalcul(apres = () => {}, cx = contexteEntreprise(), voirSans = null) {
  if (!peutRecalculer(cx)) return null;
  const t = recalculerCommissions(cx.db.reservations, contexte(cx));
  const vides = t.changements.filter((x) => x.avant === null).length;
  const differentes = t.changements.length - vides;
  const morceaux = [
    vides ? pluriel(vides, N_("{n} commission prévue à remplir d'après la règle du partenaire"), N_("{n} commissions prévues à remplir d'après la règle du partenaire")) : "",
    differentes ? pluriel(differentes, N_("{n} commission prévue différente de la règle du partenaire"), N_("{n} commissions prévues différentes de la règle du partenaire")) : "",
  ].filter(Boolean);
  // Sans règle chiffrée ou sans net, le recalcul ne peut rien : on le dit, pour que la règle se complète sur la fiche du partenaire. Seulement
  // pour les services encore sans commission prévue : une commission saisie à la main n'a pas besoin de règle.
  const c = contexte(cx);
  const services = cx.db.reservations.filter((r) => recalculerCommissions([r], c, { seulementVides: true }).impossibles > 0);
  const sansCommission = services.length;
  const montrer = sansCommission && voirSans ? voirSans(services) : null;
  const sansRegle = sansCommission ? pluriel(sansCommission, N_("{n} service sans commission prévue ni règle pour la calculer : à compléter sur la fiche du partenaire"), N_("{n} services sans commission prévue ni règle pour la calculer : à compléter sur la fiche du partenaire")) : "";
  const texte = [morceaux.length ? morceaux.join(" · ") : sansRegle ? tr("Les autres commissions prévues suivent les règles des partenaires") : tr("Les commissions prévues suivent les règles des partenaires"), sansRegle].filter(Boolean).join(". ") + ".";
  return h(
    "div",
    { class: `bandeau-recalcul${morceaux.length ? " a-faire" : ""}`, role: "status" },
    h("span", null, texte),
    montrer ? h("button", { class: "secondaire petit", type: "button", onclick: montrer }, sansCommission === 1 ? tr("Voir ce service") : tr("Voir ces {n} services", { n: sansCommission })) : null,
    h("button", { class: morceaux.length ? "principal petit" : "secondaire petit", type: "button", onclick: () => ouvrirRecalculCommissions(null, apres, cx) }, tr("Recalculer les commissions"))
  );
}
