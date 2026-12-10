// « Modifier » une demande du site (date, heure, option ou prix) avant de la confirmer. Chargée au clic, par demande.mjs.
import { h, modal, champ } from "../ui.mjs";
import { aujourdhui } from "../calc.mjs";
import { tr } from "../i18n.mjs";
import { titreDemande, titreOption, optionsModifiables, optionModifiee } from "../demandes-site-calc.mjs";
import { entreeMontant, montrerCompris, montantDuChamp } from "./champ-montant.mjs";
import { lireMontant } from "../montant-calc.mjs";

// `confirmer(d, modifs)` : la suite, la création comme pour « Confirmer ». `devise` : celle de l'entreprise ; `prixSite` : le prix que le
// site a annoncé, écrit pour la lecture (vide : le site n'en a pas annoncé).
export function ouvrirModifier(d, confirmer, devise, prixSite) {
  const date = h("input", { type: "date", value: d.date_service || "", min: aujourdhui() });
  const heure = h("input", { type: "time", value: d.heure || "" });
  // Les options de la sortie, sans doublon : l'option de la demande y est déjà (résolue par identifiant, titre ou alias), montrée sous son titre canonique. Elle n'est ajoutée que si elle
  // n'est aucune d'elles (un nom qui a changé depuis sur le site).
  const { options, courante } = optionsModifiables(d);
  const option = options.length ? h("select", null, options.map((o) => h("option", { value: o.titre }, o.titre))) : h("input", { type: "text", value: titreOption(d), lang: "en" });
  option.value = courante;
  const prix = entreeMontant({ placeholder: d.total_estime ? String(d.total_estime) : "" });
  const erreur = h("p", { class: "erreur-form", role: "alert" });
  let fermer;
  const continuer = () => {
    const modifs = {};
    if (date.value && date.value !== d.date_service) modifs.date = date.value;
    if (heure.value && heure.value !== (d.heure || "")) modifs.heure = heure.value;
    // Choisir la même option n'est pas un changement (« With kayak » pour « avec kayak ») : le titre n'est posé que si l'option résolue change.
    const autre = optionModifiee(d, option.value);
    if (autre) modifs.option_titre = autre;
    const n = montantDuChamp(prix, lireMontant);
    if (n === undefined) return;
    if (n !== null && n !== Number(d.total_estime)) modifs.prix = n;
    if (!Object.keys(modifs).length) return (erreur.textContent = tr("Rien n'a changé : utilisez « Confirmer »."));
    fermer();
    confirmer(d, modifs);
  };
  fermer = modal(
    tr("Modifier {ref}", { ref: d.ref || titreDemande(d) }),
    h(
      "div",
      { class: "modal-corps dsite-modifier" },
      h("p", { class: "aide" }, tr("Changez ce qui ne va pas, puis créez la réservation. La réponse au client dira ce qui a changé.")),
      h("div", { class: "grille-form compacte" }, champ(tr("Date"), date), champ(tr("Heure de pickup"), heure)),
      champ(tr("Option"), option, options.length ? null : tr("Nom de l'option en anglais, tel qu'il apparaîtra dans la réponse.")),
      champ(tr("Prix total ({devise})", { devise }), prix, prixSite ? tr("Prix indiqué sur le site : {prix}. Laissez vide pour garder le prix de la base.", { prix: prixSite }) : tr("Laissez vide pour garder le prix de la base.")),
      erreur,
      h("div", { class: "barre-modal" }, h("button", { class: "principal", type: "button", onclick: continuer }, tr("Continuer vers la réservation")))
    ),
    { protege: false }
  );
  montrerCompris(prix, devise, lireMontant);
}
