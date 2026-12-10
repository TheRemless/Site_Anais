// La carte « procedure » de l'Assistant (migration 310) : une procédure à ajouter ou à corriger, relue et retouchée par la personne avant
// d'être enregistrée. Seule une administratrice de l'entreprise visée l'enregistre ; la fonction « agent » n'écrit jamais.
import { etat, permissionsDe } from "../etat.mjs";
import { h } from "../ui.mjs";
import { tr } from "../i18n.mjs";
import { champsProcedure, messageProcedure } from "./procedures-champs.mjs";

const permis = (entiteId) => permissionsDe(entiteId).includes("reglages.ecrire");

// `textesSaisis` : les retouches de la personne, gardées quand la carte se redessine ; `valider()` : le bouton de la carte.
export function carteProcedure(c, { textesSaisis, valider }) {
  const d = c.donnees || {};
  const corps = [];
  corps.push(h("p", null, h("strong", null, d.procedure_id ? tr("Correction d'une procédure") : tr("Nouvelle procédure")), d.entreprise ? ` · ${d.entreprise}` : ""));
  if (d.raison) corps.push(h("p", { class: "aide" }, d.raison));
  if (d.avant) corps.push(h("details", { class: "agent-avant" }, h("summary", null, tr("Texte actuel")), h("p", null, h("strong", null, d.avant.titre)), h("p", { class: "aide" }, d.avant.quand), h("p", { class: "agent-texte-long" }, d.avant.corps)));
  const peut = permis(d.entite_id);
  if (c.statut !== "proposee") {
    // La carte garde le texte proposé (la base le fige) ; ce qui a été enregistré, retouches comprises, est dans l'écran des procédures.
    corps.push(h("details", { class: "agent-avant" }, h("summary", null, tr("Texte proposé")), h("p", null, h("strong", null, d.titre)), h("p", { class: "aide" }, d.quand), h("p", { class: "agent-texte-long" }, d.corps)));
    return { corps, action: null };
  }
  const champs = champsProcedure(c.id, d, { saisis: (k) => textesSaisis.get(`${c.id}:${k}`), noter: (k, v) => textesSaisis.set(`${c.id}:${k}`, v) });
  corps.push(champs.bloc);
  if (!peut) corps.push(h("p", { class: "aide" }, tr("Seule une administratrice peut enregistrer une procédure.")));
  return {
    corps,
    action: peut ? { libelle: d.procedure_id ? tr("Enregistrer la correction") : tr("Ajouter la procédure"), faire: () => (champs.verifier() ? valider() : null) } : null,
  };
}

// L'écriture, avec la session de la personne. La correction refuse si la procédure a changé depuis la proposition.
export async function enregistrerProcedure(c, textesSaisis) {
  const d = c.donnees || {};
  const lu = (k) => (textesSaisis.get(`${c.id}:${k}`) !== undefined ? textesSaisis.get(`${c.id}:${k}`) : d[k]);
  const valeurs = { titre: lu("titre"), quand: lu("quand"), corps: lu("corps") };
  try {
    if (d.procedure_id) await etat.store.procedureModifier(d.procedure_id, valeurs, d.vu_le || null);
    else await etat.store.procedureCreer(d.entite_id, valeurs, "assistant");
    return { ok: true };
  } catch (err) {
    return { ok: false, motif: messageProcedure(err) };
  }
}
