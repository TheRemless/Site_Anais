// Aide des raccourcis clavier (touche « ? » ou bouton du menu), sortie de la coque le 07.12.2026 pour alléger le premier écran.
import { modeExcursions, modeTaxi, moduleActif } from "./etat.mjs";
import { h, modal } from "./ui.mjs";
import { tr, N_ } from "./i18n.mjs";

export function ouvrirAideClavier({ whatsapp = false } = {}) {
  const ligne = (touches, texte) => h("tr", null, h("td", null, ...touches.flatMap((t, i) => (i ? [tr(" puis "), h("kbd", null, t)] : [h("kbd", null, t)]))), h("td", null, tr(texte)));
  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  const mod = mac ? tr("Cmd") : tr("Ctrl");
  const tableau = (lignes) => h("table", { class: "tableau simple raccourcis" }, h("tbody", null, lignes));
  modal(
    tr("Raccourcis clavier"),
    h(
      "div",
      { class: "modal-corps" },
      h("h3", null, tr("Partout, hors d'un champ de saisie")),
      tableau([ligne(["?"], N_("Afficher cette aide")), ligne(["n"], N_("Nouveau : dossier, ou client, partenaire et tâche sur leur écran")), ligne(["/"], N_("Rechercher un client, un dossier ou un écran")), ligne([`${mod}+K`], N_("Rechercher (aussi dans un champ)")), ligne(["g", "t"], N_("Aujourd'hui")), ligne(["g", "d"], N_("Dossiers")), ligne(["g", "c"], N_("Clients")), moduleActif("partenaires") ? ligne(["g", "p"], N_("Partenaires")) : null, moduleActif("catalogue") ? ligne(["g", "k"], N_("Catalogue")) : null, ligne(["g", "f"], N_("Tâches")), ligne(["g", "v"], N_("Vue d'ensemble des sociétés")), ligne(["g", "r"], N_("Réglages (administrateurs)")), ligne(["g", "a"], N_("Analyses")), ligne(["g", "j"], N_("Journal d'activité")), ligne(["g", "m"], N_("Administration (administratrice générale)")), ligne([tr("Échap")], N_("Fermer une fenêtre"))]),
      // Taxi n'ouvre aucun document à modifier ; Secret n'a que des factures.
      modeTaxi() ? null : h("h3", null, modeExcursions() ? tr("Dans une facture") : tr("Dans un devis ou une facture")),
      modeTaxi() ? null : tableau([ligne([`${mod}+Z`], N_("Annuler la dernière modification")), ligne([`${mod}+${tr("Maj")}+Z`], mac ? N_("Rétablir") : N_("Rétablir (ou Ctrl+Y)")), ligne([`${mod}+S`], N_("Enregistrer tout de suite")), ligne([`${mod}+P`], N_("Télécharger le PDF"))]),
      // WA-09 : la boîte WhatsApp, pour qui la lit.
      whatsapp ? h("h3", null, tr("Dans WhatsApp")) : null,
      whatsapp ? tableau([ligne(["j"], N_("Conversation suivante")), ligne(["k"], N_("Conversation précédente")), ligne([tr("↓ ou ↑")], N_("Passer d'une conversation à l'autre dans la liste")), ligne(["r"], N_("Répondre (aller au champ de saisie)")), ligne([tr("Entrée ↵")], N_("Envoyer le message (ordinateur)")), ligne([`${tr("Maj")}+${tr("Entrée ↵")}`], N_("Aller à la ligne")), ligne([`${mod}+${tr("Entrée ↵")}`], N_("Envoyer, même sur une tablette"))]) : null,
      h("p", { class: "aide" }, tr("Les raccourcis propres au navigateur, comme Ctrl+T, Ctrl+W ou Ctrl+N, ne peuvent pas être pris en charge par un site. Les autres sont désactivés pendant la saisie dans un champ pour ne pas gêner l'écriture."))
    )
  );
}
