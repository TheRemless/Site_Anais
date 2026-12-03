// « Effacer cette personne » sur la fiche client (migration 248). À part de donnees-conservation.mjs : la fiche se télécharge d'avance avec les onglets, la fenêtre
// d'effacement ne se charge qu'au clic.
import { etat, estSuperAdmin } from "../etat.mjs";
import { h, toast } from "../ui.mjs";
import { tr } from "../i18n.mjs";

// Une fiche réduite par un effacement n'a plus rien à effacer : l'entrée disparaît de sa fiche.
export const dejaEffacee = (c) => !!c && !c.telephone && !c.email && !c.prenom && new RegExp(`^(Personne effacée|Erased person) ${String(c.id).slice(0, 8)}$`).test(c.nom || "");

// La ligne de la fiche client. Rien pour qui n'administre pas l'agence, ni pour une fiche déjà réduite.
export function zoneEffacer(client) {
  if (!estSuperAdmin() || !etat.store.effacerPersonne || !client || dejaEffacee(client)) return null;
  return h(
    "section",
    { class: "zone-danger" },
    h("h2", null, tr("Effacer cette personne")),
    h("p", { class: "aide" }, tr("Sa fiche, ses conversations, ses fichiers et toutes les copies, dans toutes les entreprises de l'agence. Ce que la comptabilité oblige à garder reste. Vous voyez le détail avant.")),
    // Un aperçu n'est pas encore un geste dangereux : le bouton rouge est dans la fenêtre.
    h("div", { class: "actions gauche" }, h("button", { class: "secondaire", type: "button", onclick: async () => { try { (await import("./donnees-conservation.mjs")).ouvrirEffacement({ client }); } catch (err) { toast(tr("Aperçu impossible : {message}", { message: err.message }), true); } } }, tr("Voir ce qui serait effacé")))
  );
}
