// La fenêtre « Payer » d'un partenaire (refonte D17, 06.12.2026), chargée au clic par l'écran Dû et par la fiche du partenaire : aucun des deux n'en
// porte le code à l'ouverture (budget du premier écran).
import { contexteEntreprise, contexteDeLaLigne } from "../contexte-entreprise.mjs";
import { jourLocal } from "../contexte-org.mjs";
import { h, modal, toast } from "../ui.mjs";
import { formatDate } from "../calc.mjs";
import { payable } from "../paiements-partenaire-calc.mjs";
import { cocheesParDefaut, etatSelection, servicePasse } from "../paiement-selection-calc.mjs";
import { payerApresRelecture, clientDuService, refDuService, detailPaiements, montantLigne, etiquetteAPayer, boutonPayer } from "./paiement-partenaire.mjs";
import { tr } from "../i18n.mjs";
import { chargerListesCss } from "./listes-css.mjs";

// Ce que la base accepte dans un seul paiement (nets_payer, migration 236).
export const LOT_MAX = 200;

// La fenêtre « Payer » d'un partenaire : chaque service avec son client, ce qui est payé et ce qui reste, et « Payer la sélection » qui ouvre
// la fenêtre du paiement (date, moyen, référence) pour ceux qui restent cochés. Elle sert dans cet écran et sur la fiche du partenaire (D17).
// D17 : seuls les services PASSÉS (date strictement avant aujourd'hui) sont cochés d'office. Un service à venir, d'aujourd'hui ou sans date se
// coche à la main. Le total se calcule par devise, jamais additionné entre devises. Rien ne change côté base : nets_payer reçoit ce qui est coché.
// `lignes` : celles de detailDu ; `ecrit` : le droit de payer (dossiers.ecrire) ; `vers(adresse)` : le lien d'un dossier ; `apres` : redessiner.
export function ouvrirDetailDu({ lignes, titre, cx = contexteEntreprise(), ecrit, vers = (adresse) => adresse, apres = () => {} }) {
  chargerListesCss();
  const ajd = jourLocal();
  const deviseDe = (l) => contexteDeLaLigne(l.reservation).devise();
  // Un service dont une sortie en banque attend d'être notée n'entre pas dans la sélection (R404-19) : il a son propre bouton.
  const coches = ecrit ? cocheesParDefaut(lignes, ajd, LOT_MAX) : new Set();
  // Le bouton et sa phrase n'existent que pour qui peut payer ET quand un service se paie : sans droit, ou avec seulement des sorties en banque à répondre, rien.
  const avecBouton = ecrit && lignes.some(payable);
  const selection = () => etatSelection(lignes, coches, { ajd, deviseDe, max: LOT_MAX });
  const POURQUOI = {
    aucun_passe: () => tr("Aucun service passé à payer pour l'instant."),
    aucune_case: () => tr("Cochez au moins un service à payer."),
    devises: () => tr("Ces services sont en plusieurs devises. Un paiement n'en compte qu'une. Payez-les en deux fois."),
    trop: () => tr("{n} services au plus dans un paiement.", { n: LOT_MAX }),
  };
  const pourquoi = h("p", { class: "pp-pourquoi", id: "du-pourquoi", role: "status" });
  const bouton = h("button", { class: "principal", type: "button", "aria-describedby": "du-pourquoi", onclick: () => { const { choisies, raison } = selection(); if (raison === "aucune_case" || raison === "aucun_passe") return toast(tr("Cochez au moins un service à payer.")); if (raison === "trop") return toast(tr("{n} services au plus dans un paiement.", { n: LOT_MAX }), true); if (raison) return toast(POURQUOI[raison](), true); payerApresRelecture(choisies, { apres, ouverte: fermer }); } });
  const majBouton = () => {
    const { parDevise, raison, actif } = selection();
    bouton.textContent = parDevise.length && parDevise.some((d) => d.total > 0) ? tr("Payer la sélection ({montant})", { montant: cx.formatSommes(parDevise.map((d) => ({ devise: d.devise, montant: d.total }))) }) : tr("Payer la sélection");
    bouton.disabled = !actif;
    // Ce qui est éteint dit pourquoi : une phrase, jamais un bouton muet.
    pourquoi.textContent = avecBouton && raison ? POURQUOI[raison]() : "";
  };
  const fermer = modal(
    titre,
    h(
      "div",
      { class: "modal-corps" },
      ecrit && lignes.filter((l) => payable(l) && servicePasse(l.reservation, ajd)).length > LOT_MAX ? h("p", { class: "pp-avenir" }, tr("Un paiement compte {n} services au plus : les plus anciens sont cochés. Payez-les, puis rouvrez cette fenêtre pour les suivants.", { n: LOT_MAX })) : null,
      lignes.some((l) => payable(l) && !servicePasse(l.reservation, ajd)) && ecrit ? h("p", { class: "pp-avenir" }, tr("Les services pas encore passés, ou sans date, ne sont jamais cochés d'avance. Cochez-les pour les payer quand même.")) : null,
      h(
        "ul",
        { class: "pp-lignes pp-detail" },
        lignes.map((l) => {
          const r = l.reservation;
          const id = `du-coche-${r.id}`;
          const client = clientDuService(r) || tr("Client inconnu");
          const cochable = ecrit && payable(l);
          const contenu = [
            cochable ? h("input", { type: "checkbox", id, checked: coches.has(r.id), onchange: (e) => { e.target.checked ? coches.add(r.id) : coches.delete(r.id); majBouton(); } }) : h("span", { class: "pp-sans-coche" }),
            h(
              "div",
              { class: "pp-quoi" },
              h("strong", null, h("a", { href: vers(`#/dossier/${r.dossier_id}`), onclick: () => fermer() }, client), etiquetteAPayer(l), cochable && r.date_service && !servicePasse(r, ajd) ? h("span", { class: "tag" }, tr("Pas encore passé")) : null),
              h("span", null, [refDuService(r), r.date_service ? formatDate(r.date_service) : tr("Sans date"), r.libelle].filter(Boolean).join(" · ")),
              detailPaiements(l)
            ),
            montantLigne(l),
            ecrit && (l.aNoter > 0 || l.question) ? h("div", { class: "pp-gestes" }, boutonPayer(l, { apres: () => { fermer(); apres(); }, nom: client })) : null,
          ];
          // Relecture R404-09 : la ligne entière coche la case (cible de 44 px au moins), l'étiquette de la case est le texte de la ligne.
          return h("li", { class: `pp-ligne ${l.etat}` }, cochable ? h("label", { class: "pp-choix", for: id }, contenu) : contenu);
        })
      ),
      avecBouton ? pourquoi : null,
      h("div", { class: "actions" }, h("button", { type: "button", class: "secondaire", onclick: () => fermer() }, tr("Fermer")), avecBouton ? bouton : null)
    ),
    { large: true, protege: false }
  );
  majBouton();
  return fermer;
}
