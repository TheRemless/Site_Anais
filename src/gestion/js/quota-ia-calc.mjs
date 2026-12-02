// Quota IA du mois (lot L9, migration 231) : ce que l'écran montre à une agence et à l'éditeur. Logique pure, testée par
// tests/gestion-quota-ia.test.js. Une agence ne voit jamais un dollar ni le nom du fournisseur : un pourcentage, la date de remise à zéro
// (le 1er du mois à minuit, dans le fuseau de son organisation), le nombre de demandes et, quota atteint, le contact posé par l'éditeur.
import { N_ } from "./i18n.mjs";

const nombre = (x) => (x === null || x === undefined || x === "" || !Number.isFinite(Number(x)) ? null : Number(x));

// La réponse de quota_ia_etat(), mise en forme. null : rien à montrer (compte partenaire, migration absente).
export function etatQuota(r) {
  if (!r || typeof r !== "object") return null;
  const pct = nombre(r.pct);
  const seuil = nombre(r.seuil) ?? 80;
  return {
    option: r.option !== false,
    regle: r.regle === true,
    pct,
    barre: pct === null ? 0 : Math.max(0, Math.min(100, pct)),
    // R399-08 : une agence ne lit jamais de combien le plafond est dépassé ; le chiffre exact reste chez l'éditeur.
    pctAffiche: pct === null ? null : Math.max(0, Math.min(100, pct)),
    seuil,
    alerte: pct !== null && pct >= seuil,
    atteint: r.atteint === true,
    reprise: typeof r.reprise === "string" ? r.reprise.slice(0, 10) : null,
    demandes: nombre(r.demandes) ?? 0,
    contact: contactQuota(r.contact),
    dollars: r.dollars === true,
    cout: r.dollars === true ? nombre(r.cout) : null,
    plafond: r.dollars === true ? nombre(r.plafond) : null,
    peutRegler: r.peut_regler === true,
  };
}

// Le contact de l'éditeur : un lien https:, mailto: ou tel: (jamais javascript:), sinon le libellé seul, sinon rien.
export function contactQuota(c) {
  if (!c || typeof c !== "object") return null;
  const libelle = String(c.libelle || "").trim().slice(0, 80);
  const lien = String(c.lien || "").trim();
  const sur = /^(https:\/\/|mailto:|tel:)/i.test(lien) && lien.length <= 300 && !/[\s<>"]/.test(lien);
  if (!libelle && !sur) return null;
  return { libelle: libelle || lien.replace(/^(mailto:|tel:)/i, ""), lien: sur ? lien : null };
}

// La date de remise à zéro, en toutes lettres : « 1er décembre » ou « 1 December ».
export function dateReprise(iso, langue = "fr") {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ""));
  if (!m) return "";
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12));
  if (langue === "en") return d.toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });
  const jour = Number(m[3]);
  return `${jour === 1 ? "1er" : jour} ${d.toLocaleDateString("fr-FR", { month: "long", timeZone: "UTC" })}`;
}

// Le texte d'arrêt de l'Assistant (réponse « quota_atteint » des fonctions). Rend une clé et ses valeurs, traduites par l'écran.
export function messageQuotaAtteint({ reprise = null } = {}, langue = "fr") {
  if (reprise) return { cle: N_("Le quota IA du mois est atteint. L'Assistant reprend le {jour}. Le reste de l'outil continue, saisie manuelle comprise."), valeurs: { jour: dateReprise(reprise, langue) } };
  return { cle: N_("L'Assistant n'a pas encore de quota IA pour votre organisation. Le reste de l'outil continue, saisie manuelle comprise."), valeurs: {} };
}

// Le bandeau d'une agence : rien sous le seuil ; au seuil, la part utilisée ; quota atteint, l'arrêt et sa date de retour.
export function bandeauQuota(Q, langue = "fr") {
  if (!Q || Q.dollars || !Q.option || !Q.regle || !Q.alerte) return null;
  if (Q.atteint) return { niveau: "atteint", cle: N_("Quota IA du mois atteint. L'Assistant reprend le {jour}."), valeurs: { jour: dateReprise(Q.reprise, langue) } };
  return { niveau: "seuil", cle: N_("L'Assistant a utilisé {pct} % du quota IA du mois."), valeurs: { pct: Q.pct } };
}

// L'écran de l'éditeur : une ligne par organisation (quota_ia_organisations()), avec sa part du mois et son niveau.
export function lignesEditeur(liste) {
  return (Array.isArray(liste) ? liste : []).map((o) => {
    const plafond = nombre(o.plafond);
    const cout = nombre(o.cout) ?? 0;
    const pct = plafond === null ? null : plafond > 0 ? Math.floor((cout / plafond) * 100) : 100;
    const seuil = nombre(o.seuil) ?? 80;
    const niveau = !o.option ? "sans_option" : !o.regle ? "non_regle" : pct >= 100 ? "atteint" : pct >= seuil ? "seuil" : "ok";
    return {
      id: o.organisation_id,
      nom: o.nom || "",
      editrice: o.editrice === true,
      option: o.option === true,
      regle: o.regle === true,
      cout,
      plafond,
      pct,
      seuil,
      niveau,
      demandes: nombre(o.demandes) ?? 0,
      reprise: o.reprise || null,
      limites: { agent_limite_jour: nombre(o.agent_limite_jour), assistant_limite_jour: nombre(o.assistant_limite_jour), wa_plafond_mois: nombre(o.wa_plafond_mois), ameliorations_limite_jour: nombre(o.ameliorations_limite_jour), ...("wa_reponses_jour" in o ? { wa_reponses_jour: nombre(o.wa_reponses_jour) } : {}) },
    };
  });
}

export const NIVEAUX = {
  sans_option: N_("Sans l'option"),
  non_regle: N_("Quota à régler"),
  atteint: N_("Atteint"),
  seuil: N_("Au seuil"),
  ok: N_("En cours"),
};

// Ce que l'éditeur envoie pour un quota : seulement les champs remplis et changés ; un champ vidé redevient vide (repli). Rend { reglage }
// ou { erreur } (clé de texte de l'écran).
export function reglageDepuisFormulaire(valeurs, avant = {}) {
  const reglage = {};
  const bornes = { ia_plafond_mois: [0, 1000, false], ia_seuil_alerte_pct: [50, 99, true], agent_limite_jour: [1, 1000, true], assistant_limite_jour: [1, 1000, true], wa_plafond_mois: [0, 1000, false], ameliorations_limite_jour: [0, 100, true], wa_reponses_jour: [1, 1000, true] };
  for (const [cle, [min, max, entier]] of Object.entries(bornes)) {
    if (!(cle in valeurs)) continue;
    const brut = String(valeurs[cle] ?? "").trim().replace(",", ".");
    const v = brut === "" ? null : Number(brut);
    if (v !== null && (!Number.isFinite(v) || v < min || v > max || (entier && !Number.isInteger(v)))) return { erreur: ERREURS_REGLAGE[cle] };
    if ((cle === "ia_plafond_mois" || cle === "ia_seuil_alerte_pct") && v === null) return { erreur: ERREURS_REGLAGE[cle] };
    const ancien = avant[cle] === undefined || avant[cle] === null ? null : Number(avant[cle]);
    if (v !== ancien) reglage[cle] = v === null ? null : Math.round(v * 100) / 100;
  }
  return { reglage };
}
export const ERREURS_REGLAGE = {
  ia_plafond_mois: N_("Le plafond du mois va de 0 à 1 000 $."),
  ia_seuil_alerte_pct: N_("L'alerte se règle entre 50 et 99 %."),
  agent_limite_jour: N_("La limite de l'Assistant va de 1 à 1 000 échanges par jour."),
  assistant_limite_jour: N_("La limite de « Coller une demande » va de 1 à 1 000 appels par jour."),
  wa_plafond_mois: N_("Le plafond WhatsApp va de 0 à 1 000 $."),
  ameliorations_limite_jour: N_("La limite des demandes d'amélioration va de 0 à 100 par jour."),
  wa_reponses_jour: N_("La limite des réponses WhatsApp va de 1 à 1 000 par jour."),
};
