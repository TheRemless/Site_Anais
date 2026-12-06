// Les avertissements de saisie (refonte D15) écrits à côté de la ligne concernée : une phrase qui dit ce qui cloche et ce qu'on peut faire,
// jamais une fenêtre qui bloque. Les calculs sont dans avertissements-saisie-calc.mjs ; ici seulement les mots et l'élément.
import { h } from "../ui.mjs";
import { formatDate, formatMontant } from "../calc.mjs";
import { tr } from "../i18n.mjs";
import { partenaireDe, modeTaxi } from "../etat.mjs";
import { jourLocal } from "../contexte-org.mjs";
import { avertissementsLignes, datePassee, avertissementContrat } from "../avertissements-saisie-calc.mjs";
import { chargerListesCss } from "./listes-css.mjs";

// Ce module se charge après l'ouverture de l'écran qui s'en sert (import à la demande) : le premier écran n'en porte rien. Ses styles viennent avec lui.
chargerListesCss();

// Pose les avertissements des lignes d'un dossier en cours de saisie (Nouveau dossier) sous la ligne de la date, du prix et de la quantité de chaque carte
// de `liste` (une carte par ligne, dans l'ordre). Appelé après chaque dessin de la liste : les cartes sont neuves, rien à retirer.
// `voitNets` : le droit « prix nets » ; `taxi` : Taxi n'a ni net ni contrat ; `devise` : celle des prix et des nets de l'entreprise.
export function poserAvertissements(liste, lignes, { voitNets, taxi, devise }) {
  const avert = avertissementsLignes(lignes, { ajd: jourLocal(), partenaireDe, voitNets, taxi, deviseVente: devise, deviseNet: devise });
  const cartes = liste.querySelectorAll(".carte-ligne");
  lignes.forEach((l, i) => {
    const n = noeudAvertissements(avert.get(l.id), { taxi, devise, id: `s${i}-avert` });
    const grille = n && cartes[i] && cartes[i].querySelector(".grille-form");
    if (!grille) return;
    grille.after(n);
    // Le champ de la date désigne le message : un lecteur d'écran l'entend en y arrivant.
    const date = cartes[i].querySelector(`#s${i}-d`);
    if (date) date.setAttribute("aria-describedby", `s${i}-avert`);
  });
}

// Changer la date d'une réservation depuis sa carte : prévenu seulement quand la date CHANGE (modifier l'heure d'un service déjà passé ne rappelle
// pas qu'il est passé) : une nouvelle date passée, ou après la fin du contrat du partenaire. Pose le résultat dans `zone`.
export function avertirChangementDate(zone, { reservation, date }) {
  zone.replaceChildren();
  if (!date || date === (reservation.date_service || "")) return;
  const taxi = modeTaxi();
  const liste = [datePassee(date, jourLocal()) ? { code: "date_passee" } : null, taxi ? null : avertissementContrat(partenaireDe(reservation.partenaire_id), date, jourLocal())].filter(Boolean);
  const n = noeudAvertissements(liste, { taxi });
  if (n) zone.append(n);
}

// [titre court, phrase qui dit quoi faire] d'un avertissement. `taxi` : une course, pas un service. `devise` : celle des montants comparés.
export function motsAvertissement(a, { taxi = false, devise = "" } = {}) {
  switch (a.code) {
    case "date_passee":
      return [tr("Date passée."), taxi ? tr("Vérifiez la date, ou gardez-la si la course a déjà eu lieu.") : tr("Vérifiez la date, ou gardez-la si le service a déjà eu lieu.")];
    case "net_superieur":
      return [tr("Net au-dessus du prix de vente."), tr("Le net est de {net} pour un prix de vente de {vente}. Vérifiez le prix ou le net.", { net: formatMontant(a.net, devise), vente: formatMontant(a.vente, devise) })];
    case "contrat_echu":
      return [tr("Contrat terminé."), tr("Le contrat avec {partenaire} a pris fin le {date}. Vérifiez qu'il est renouvelé.", { partenaire: a.nom || tr("ce partenaire"), date: formatDate(a.fin) })];
    case "contrat_avant_service":
      return [tr("Contrat qui se termine avant ce service."), tr("Le contrat avec {partenaire} se termine le {date}. Vérifiez qu'il est renouvelé.", { partenaire: a.nom || tr("ce partenaire"), date: formatDate(a.fin) })];
    default:
      return null;
  }
}

// La liste des avertissements d'une ligne, ou null quand il n'y en a pas. `id` : pour que le champ concerné la désigne (aria-describedby).
export function noeudAvertissements(liste, { taxi = false, devise = "", id = "" } = {}) {
  const lignes = (liste || []).map((a) => motsAvertissement(a, { taxi, devise })).filter(Boolean);
  if (!lignes.length) return null;
  return h("ul", { class: "nd-avert", role: "note", ...(id ? { id } : {}) }, lignes.map(([titre, phrase]) => h("li", null, h("strong", null, titre), " ", phrase)));
}
