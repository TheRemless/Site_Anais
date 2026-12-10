// « Ce que l'Assistant a fait » (refonte du 06.12.2026, #/agent/historique) : les cartes validées, de la plus récente à la plus ancienne, par jour, avec « Défaire » tant que c'est permis.
// La source de vérité est agent_cartes (statut « validee », decide_le, decide_par, resultat) : aucune migration. Calcul pur : ni écran, ni requête, ni traduction.
import { FENETRE_DEFAIRE_MIN } from "./agent-defaire-calc.mjs";

// Les cartes validées par date de décision (la création à défaut), la plus récente en premier, regroupées par jour.
export function groupesParJour(cartes = []) {
  const quand = (c) => String(c.decide_le || c.cree_le || "");
  const tri = (cartes || []).filter((c) => c && c.statut === "validee").sort((a, b) => quand(b).localeCompare(quand(a)) || String(b.id).localeCompare(String(a.id)));
  const jours = new Map();
  for (const c of tri) {
    const jour = quand(c).slice(0, 10);
    if (!jours.has(jour)) jours.set(jour, []);
    jours.get(jour).push(c);
  }
  return [...jours.entries()].map(([jour, liste]) => ({ jour, cartes: liste }));
}

// Faut-il montrer « Défaire » ? Le contrôle d'au-dessus : la fenêtre et ce que la base a gardé ; le contrôle fin (fiche retouchée, message parti, paiement noté) se refait au clic,
// avec les fiches relues, et dit pourquoi quand il refuse. Une carte d'argent se défait sans limite de temps (agent_argent), une annulation dans l'heure et tant que le message
// n'est pas préparé, une modification, un dossier créé, une correction ou une fusion dans l'heure.
export function defairePermis(c, maintenant = Date.now()) {
  const r = c && c.resultat;
  if (!r || !r.defaire || r.defait_le) return false;
  if (c.genre === "argent") return true;
  if (!["annulation", "modification", "dossier", "correction", "rattachement", "fusion_clients"].includes(c.genre)) return false;
  if (c.genre === "annulation" && r.message_ouvert_le) return false;
  return maintenant - Date.parse(r.fait_le) <= FENETRE_DEFAIRE_MIN * 60000;
}
// L'état dit sous la carte : « defaite », « fait ».
export const etatCarte = (c) => (c && c.resultat && c.resultat.defait_le ? "defaite" : "fait");
