// La carte « Rappels de demain » de l'Assistant (06.12.2026, tâche 5 « Qui part demain ? ») : le résumé du jour, calculé avec le Point du soir, puis le bouton
// « Envoyer les rappels » qui ouvre le Point du soir lui-même. Rien n'est écrit ni envoyé ici : l'envoi, ses contrôles et ses traces restent dans l'écran existant.
import { etat, dossiersAnnules, moduleActif } from "../etat.mjs";
import { h } from "../ui.mjs";
import { tr, N_, pluriel, langueActive } from "../i18n.mjs";
import { dateTexte, ajouterJours } from "../operations-calc.mjs";
import { jourLocal } from "../contexte-org.mjs";
import { resumeDepart } from "../agent-rappels-calc.mjs";
import { poserFeuille } from "./agent-feuille.mjs";

poserFeuille();

export const genreRappels = () => N_("Rappels de demain");

// Le résumé d'un jour d'après les fiches de l'écran (entreprise active : le Point du soir ne montre pas les autres).
export const resumeDuJour = (date) =>
  resumeDepart(date, {
    reservations: etat.db.reservations,
    ecartes: dossiersAnnules(),
    prestationDe: (id) => etat.db.prestations.find((p) => p.id === id) || null,
    dossierDe: (id) => etat.db.dossiers.find((d) => d.id === id) || null,
    clientDe: (d) => etat.db.clients.find((c) => c.id === d.client_id) || null,
  });

// `ouvrir(adresse)` : l'écran s'ouvre ; `valider()` : la carte est notée faite. Rend { corps, action } pour views/agent.mjs.
export function carteRappels(c, { ouvrir, valider }) {
  const date = c.donnees.date;
  const r = resumeDuJour(date);
  const demain = ajouterJours(jourLocal(), 1);
  const corps = [h("p", { class: "agent-carte-client" }, dateTexte(date, langueActive()))];
  if (!moduleActif("reservations")) return { corps: [...corps, h("p", { class: "aide" }, tr("Le Point du soir n'est pas actif pour cette entreprise."))], action: null };
  if (!r.services) return { corps: [...corps, h("p", null, tr("Aucun départ ce jour-là."))], action: null };
  corps.push(
    h("p", { class: "agent-carte-total" }, h("strong", null, pluriel(r.clients.length, N_("{n} client part"), N_("{n} clients partent"))), " ", h("small", null, pluriel(r.services, N_("{n} service"), N_("{n} services")))),
    h("ul", { class: "agent-services rappels-clients" }, r.clients.slice(0, 12).map((x) => h("li", null, h("span", null, h("strong", null, x.nom || tr("Client")), h("small", null, [x.premier, x.services > 1 ? pluriel(x.services, N_("{n} service"), N_("{n} services")) : "", x.dejaAnnonce ? tr("rappel déjà envoyé") : x.sansNumero ? tr("sans numéro") : ""].filter(Boolean).join(", ")))))),
    r.clients.length > 12 ? h("p", { class: "aide" }, tr("et {n} autres dans le Point du soir", { n: r.clients.length - 12 })) : null,
    r.sansHeure ? h("p", { class: "argent-alerte", role: "note" }, pluriel(r.sansHeure, N_("{n} service sans heure de pickup : à saisir avant d'envoyer."), N_("{n} services sans heure de pickup : à saisir avant d'envoyer."))) : null,
    r.deja && r.deja < r.clients.length ? h("p", { class: "aide" }, pluriel(r.deja, N_("Le rappel est déjà parti pour {n} client."), N_("Le rappel est déjà parti pour {n} clients."))) : null,
    null
  );
  return {
    corps: corps.filter(Boolean),
    // Le Point du soir ne montre que demain : une carte d'un autre jour (rouverte le lendemain) ne mène pas à un écran qui dit autre chose que son résumé.
    action: { libelle: tr("Envoyer les rappels"), faire: async () => { await valider(); ouvrir("#/soir"); }, bloque: date !== demain, motifBloque: tr("Cette carte date d'un autre jour : le Point du soir ne montre que demain. Demandez-la de nouveau à l'Assistant.") },
  };
}
