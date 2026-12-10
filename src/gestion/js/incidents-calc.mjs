// Les problèmes de l'Assistant, ce qui se calcule sans écran ni base : libellés, filtres, résumé d'une carte, copie nettoyée (démonstration).
import { N_ } from "./i18n.mjs";

export const ETATS_INCIDENT = [
  ["nouveau", N_("Nouveaux")],
  ["analyse", N_("En analyse")],
  ["corrige", N_("Corrigés")],
  ["verifie", N_("Vérifiés")],
  ["sans_suite", N_("Sans suite")],
];
export const ETATS_MODIFIABLES = ["nouveau", "analyse", "corrige", "sans_suite"];
export const LIBELLE_ETAT = { nouveau: N_("Nouveau"), analyse: N_("En analyse"), corrige: N_("Corrigé"), verifie: N_("Vérifié"), sans_suite: N_("Sans suite") };
export const LIBELLE_SOURCE = {
  outil: N_("Signalé à l'Assistant"),
  desaccord: N_("Contesté dans la discussion"),
  ecartee: N_("Carte écartée"),
  validee_contestee: N_("Validée puis contestée"),
};
export const LIBELLE_GENRE = {
  dossier: N_("Dossier"), reservation: N_("Service ajouté"), modification: N_("Modification"), reponse: N_("Réponse au client"), temps: N_("Temps de trajet"),
  course: N_("Course"), brochure: N_("Brochure"), reglage: N_("Réglage"), amelioration: N_("Amélioration"), argent: N_("Argent"),
  annulation: N_("Annulation"), meteo: N_("Avis météo"), rappels: N_("Rappels"),
};
export const PR_VALIDE = /^https:\/\/[a-z0-9.-]+\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/pull\/\d+$/;

// Les mêmes masques que la base (assistant_incident_masquer) : IBAN et longues suites de chiffres, jamais un téléphone « +… ».
export const masquerNumeros = (t) =>
  String(t || "")
    .replace(/\b[A-Z]{2}\d{2}( ?[A-Z0-9]{4}){3,7}( ?[A-Z0-9]{1,3})?\b/g, "[compte masqué]")
    // Jamais une date (« 2026-12-27 09:00 »).
    .replace(/(^|[^+0-9-])(?!(?:19|20)\d{2}-\d{2}-\d{2})(\d(?:[ -]?\d){9,})/g, "$1[numéro masqué]");
const INTERNE = /(^|_)(net|nets|commission|commissions|marge|marges|gain|gains|cout|couts)($|_)/i;
const filtrer = (v) => (Array.isArray(v) ? v.map(filtrer) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).filter(([k]) => !INTERNE.test(k)).map(([k, x]) => [k, filtrer(x)])) : v);
export const filtrerCarte = (c) => ({ id: c.id, genre: c.genre, titre: c.titre, statut: c.statut, cree_le: c.cree_le, avertissements: [...(c.avertissements || [])], donnees: c.genre === "argent" ? {} : filtrer(structuredClone(c.donnees || {})) });

export const compter = (liste, etat) => (liste || []).filter((x) => x.etat === etat).length;
export const parEtat = (liste, etat) => (liste || []).filter((x) => x.etat === etat).sort((a, b) => String(b.maj_le).localeCompare(String(a.maj_le)));

// Ce que dit la copie d'une carte, ligne à ligne : de quoi comprendre sans ouvrir la discussion. Jamais un net (la copie n'en a pas).
export function lignesCarte(c) {
  const d = (c && c.donnees) || {};
  const services = Array.isArray(d.services) ? d.services : d.service ? [d.service] : [];
  const lignes = services.map((s) =>
    [s.libelle || s.texte, s.date, s.heure_pickup, [s.lieu_pickup || s.de, s.vers].filter(Boolean).join(" → "), s.prix != null && s.prix !== "" ? `${s.prix}` : "", s.partenaire_nom].filter(Boolean).join(" · ")
  );
  if (!lignes.length && typeof d.message === "string") lignes.push(d.message.slice(0, 300));
  if (!lignes.length && d.champ) lignes.push(`${d.champ} : ${d.valeur ?? ""}`);
  return lignes;
}

// La demande à coller dans la session qui corrige, pour enquêter (docs/gestion/assistant-incidents.md).
export const commandeEnquete = (id) => `Corrige le problème de l'Assistant ${id} en suivant docs/gestion/assistant-incidents.md.`;
