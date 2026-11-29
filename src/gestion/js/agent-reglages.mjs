// Réglages de l'agent propres à chaque agence (lot L5, 29.11.2026). Le code ne connaît plus aucune règle d'une agence : il lit
// reglages.valeur.assistant_voix de l'entreprise et garde des défauts neutres ou vides. Logique pure, sans dépendance : l'agent (prompt.js),
// le tri WhatsApp (whatsapp/proposer.js) et l'écran Réglages (copie identique src/gestion/js/agent-reglages.mjs, un test compare).
//
// assistant_voix : {
//   signer: true | false            signature des réponses au client (absent : le modèle « sur mesure » signe, les autres non) ;
//   metier: texte                   ce que fait l'entreprise, dit à l'agent (absent : défaut neutre du modèle métier) ;
//   langue_reponse: "" | "en" | "fr" langue des réponses au client ("" : celle du client) ;
//   suggestion_vente: true | false  suggérer une excursion du catalogue quand le séjour laisse des jours libres (absent : non) ;
//   hors_catalogue_entreprise: texte ce que l'entreprise prend hors catalogue dans un espace d'entreprises (« une course, un taxi… ») ;
//   description_tri: texte          ce que l'entreprise fait, pour le tri des messages WhatsApp (absent : son métier) ;
//   consignes: { lieux, pied_voucher, hors_catalogue, demande_ailleurs, style }   bloc « Consignes de l'agence », vide par défaut ;
//   regles_reponse, fr, en, lieu    inchangés (règles de réponse au client, voix, lieu de base).
// }

const propre = (v, max) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const voixDe = (r) => (r && typeof r === "object" && r.assistant_voix && typeof r.assistant_voix === "object" ? r.assistant_voix : {});
const court = (t, n) => (t.length > n ? `${t.slice(0, n - 1).replace(/\s+\S*$/, "")}…` : t);

// ---- Voix livrées --------------------------------------------------------------------------------------------------------------------
// Voix par défaut, neutre, quand l'entreprise n'a pas écrit la sienne (assistant_voix.fr et .en, Réglages > Assistant IA).
export const VOIX_LIVREES = {
  signe: {
    fr: `Vouvoiement, ton chaleureux et concret. Ouverture « Bonjour Prénom, ». Les services en liste, une ligne chacun. Un ou deux emoji par paragraphe au plus. Pas de superlatif touristique, pas de pression commerciale. Quand une information manque, dis qu'elle sera vérifiée. Fin : une formule courte, puis « {prenom}, {entreprise} ».`,
    en: `Warm, concrete, plain English. Open with "Hello Firstname,". Services as a list, one line each. One or two emoji per paragraph at most. No tourist superlatives, no sales pressure. If something is unknown, say it will be checked. End with a short closing line, then "{prenom}, {entreprise}".`,
  },
  conversation: {
    fr: `Conversation WhatsApp déjà commencée : naturelle, chaleureuse et courte. Vouvoiement. Ouverture « Bonjour Prénom, » au premier message seulement. Phrases concrètes, un emoji par paragraphe au plus. Pas de superlatif touristique, pas de pression commerciale. Quand une information manque, demande-la simplement. Aucune signature : ni prénom, ni nom d'entreprise, ni « Belle journée » en bas.`,
    en: `An ongoing WhatsApp chat: natural, warm and short, in plain English. "Hello Firstname," on the first message only. Concrete sentences, one emoji per paragraph at most. No tourist superlatives, no sales pressure. When something is missing, ask for it simply. No sign-off at all: no name, no company name, no "Have a nice day" at the bottom.`,
  },
};

// ---- Signature et métier ------------------------------------------------------------------------------------------------------------
export const fonctionnementDe = (r) => (r && typeof r === "object" && r.fonctionnement) || "sur_mesure";
export function signerDe(r) {
  const v = voixDe(r).signer;
  if (typeof v === "boolean") return v;
  return !r || !r.fonctionnement || r.fonctionnement === "sur_mesure";
}
export const METIERS_LIVRES = {
  sur_mesure: "une agence de voyages sur mesure",
  excursions: "une agence d'excursions et d'activités",
  taxi: "un service de taxi et de transferts privés",
};
// Réglages illisibles (null) : aucun métier, le nom seul.
export function metierDe(r) {
  const m = propre(voixDe(r).metier, 160);
  if (m) return m;
  return r && typeof r === "object" ? METIERS_LIVRES[fonctionnementDe(r)] || "" : "";
}

// ---- Langue des réponses au client --------------------------------------------------------------------------------------------------
export const LANGUES_REPONSE = {
  "": "Dans la langue du client.",
  en: "En anglais, sauf si le client écrit en français.",
  fr: "En français, sauf si le client écrit dans une autre langue : alors dans la sienne.",
};
export const LIBELLES_LANGUES_REPONSE = { "": "Celle du client", en: "Anglais (français si le client écrit en français)", fr: "Français (sa langue si le client en écrit une autre)" };
export function langueReponse(r) {
  const v = voixDe(r).langue_reponse;
  return LANGUES_REPONSE[typeof v === "string" && Object.prototype.hasOwnProperty.call(LANGUES_REPONSE, v) ? v : ""];
}

// ---- Vente --------------------------------------------------------------------------------------------------------------------------
export const suggestionVente = (r) => voixDe(r).suggestion_vente === true;

// ---- Consignes de l'agence ----------------------------------------------------------------------------------------------------------
// Chaque consigne a sa place dans le prompt : texte vide, rien n'est écrit. Le texte livré de chacune est vide.
export const CONSIGNES_AGENCE = [
  { cle: "lieux", max: 400, libelle: "Lieux d'un transfert", aide: "Ajouté à la règle sur le pickup et la dépose. Exemple : un aller-retour n'a pas de dépose." },
  { cle: "pied_voucher", max: 300, libelle: "Pied du voucher de transfert", aide: "Ce que le pied du voucher imprime déjà, pour que l'agent ne le répète pas dans la remarque. Vide : la note du voucher de transfert." },
  { cle: "hors_catalogue", max: 400, libelle: "Prix d'un service hors catalogue", aide: "Comment l'agent traite le prix d'un service qui n'est pas au catalogue." },
  { cle: "demande_ailleurs", max: 400, libelle: "Demandes traitées ailleurs", aide: "Une demande que l'agent ne traite pas dans cette entreprise, et quoi dire." },
  { cle: "style", max: 400, libelle: "Règles de style des réponses au client", aide: "Ponctuation, tournures à éviter." },
];
// « {prenom} » dans une consigne devient le prénom de l'équipe (`qui`).
export function consignesAgence(r, { qui = "l'équipe" } = {}) {
  const c = voixDe(r).consignes && typeof voixDe(r).consignes === "object" ? voixDe(r).consignes : {};
  const out = Object.fromEntries(CONSIGNES_AGENCE.map(({ cle, max }) => [cle, propre(c[cle], max).replaceAll("{prenom}", qui)]));
  // Pied du voucher non écrit : la note du voucher de transfert de l'entreprise, si elle en a une (lue, jamais affirmée).
  const note = propre(r && r.voucher && r.voucher.note_transfert, 600);
  if (!out.pied_voucher && note) out.pied_voucher = `la note du voucher de transfert (« ${court(note, 160)} »)`;
  return out;
}

// ---- Espace d'entreprises : service hors catalogue ----------------------------------------------------------------------------------
// `entreprises` : [{ slug, nom, reglages }]. Rend « « taxi » pour … ; « secret » pour … », les transferts d'abord (modèle taxi, puis
// excursions, puis sur mesure, puis l'ordre reçu), ou "" si aucune entreprise ne l'a écrit.
const RANG = { taxi: 0, excursions: 1, sur_mesure: 2 };
export function repartitionHorsCatalogue(entreprises = []) {
  return (entreprises || [])
    .map((e, i) => ({ e, i, t: propre(voixDe(e && e.reglages).hors_catalogue_entreprise, 200) }))
    .filter((x) => x.t && x.e.slug)
    .sort((a, b) => (RANG[fonctionnementDe(a.e.reglages)] ?? 3) - (RANG[fonctionnementDe(b.e.reglages)] ?? 3) || a.i - b.i)
    .map((x) => `« ${x.e.slug} » pour ${x.t}`)
    .join(" ; ");
}

// ---- Tri des messages WhatsApp -------------------------------------------------------------------------------------------------------
export function descriptionTri(e) {
  const d = propre(voixDe(e && e.reglages).description_tri, 300);
  return d || metierDe(e && e.reglages);
}
