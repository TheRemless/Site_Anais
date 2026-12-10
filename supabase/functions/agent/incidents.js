// Les problèmes de l'Assistant (migration 290, lot A) : ce qui n'allait pas est noté pour être corrigé plus tard. Trois entrées : l'outil
// « noter_probleme » (ci-dessous), le message de la personne qui conteste clairement une carte (desaccordClair), et la carte écartée (la base
// s'en charge, déclencheur). La base fait un seul incident des trois. Rien ici n'écrit une table : tout passe par la fonction
// noter_incident_assistant, avec la session de la personne.
//
// Sans dépendance : copie identique dans src/gestion/js/agent-incidents.mjs (cp supabase/functions/agent/incidents.js
// src/gestion/js/agent-incidents.mjs), pour la démonstration.

const S = (description) => ({ type: "string", description });

export const OUTIL_PROBLEME = {
  name: "noter_probleme",
  description:
    "Note, pour qu'elle soit corrigée dans l'outil, une carte ou une réponse que la personne dit fausse (« ce n'est pas un bateau », « tu n'as pas mis le prix », « le voucher n'est pas complet »). Appelle-le DE TOI-MÊME, une fois par problème, dès qu'elle le dit, sans demander la permission, puis corrige comme d'habitude. Aussi quand tu constates toi-même qu'une de tes cartes précédentes était fausse, ou que l'outil ne permet pas de faire ce qu'elle demande. Jamais pour un changement que le client demande (nouvelle heure, une personne de plus), ni pour une simple précision que tu n'avais pas. Dis-lui en une courte phrase que c'est noté pour être corrigé.",
  input_schema: {
    type: "object",
    properties: {
      probleme: S("Ce qui était faux, en une ou deux phrases précises : quelle carte ou quelle réponse, quel champ, quelle valeur (« voucher de bateau pour un tour par la route, partenaire non écrit »)."),
      attendu: S('Ce que la personne voulait à la place, avec ses mots ; "" si elle ne le dit pas.'),
    },
    required: ["probleme", "attendu"],
    additionalProperties: false,
  },
};

// L'appel de la fonction. `noter({ source, message, constat })` : l'appel de noter_incident_assistant (index.ts, ou la démonstration).
// `message` : ce que la personne vient d'écrire, jamais le texte du modèle.
export async function executerProbleme(entree, ctx) {
  const probleme = String((entree && entree.probleme) || "").trim();
  if (!probleme) return { resultat: { erreur: "probleme_vide", conseil: "Dis en une phrase ce qui était faux." } };
  const attendu = String((entree && entree.attendu) || "").trim();
  const r = await ctx.noterProbleme({ source: "outil", message: ctx.demandePersonne || "", constat: attendu ? `${probleme} Attendu : ${attendu}` : probleme });
  if (!r || !r.ok) return { resultat: { note: false, conseil: "Le problème n'a pas pu être noté. Dis à la personne de le signaler avec « Signaler », puis corrige." } };
  return { resultat: { note: true, conseil: "Noté pour correction. Dis-le en une courte phrase, puis corrige." } };
}

// ---- Un désaccord clair dans le message de la personne ----------------------------------------------------------------------------------------
// Volontairement prudent : seulement les tournures qui contestent ce que l'Assistant vient de faire. L'outil noter_probleme attrape le reste ;
// un faux positif se classe « sans suite » dans la Boîte.
const plat = (t) => String(t || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[’‘`´]/g, "'").replace(/\s+/g, " ").trim();

// Ce qui n'est pas un reproche, retiré avant de chercher.
const ANODIN = [
  /\bc'?est pas (grave|urgent|necessaire|la peine|un probleme|un souci)\b/g,
  /\bce n'?est pas (grave|urgent|necessaire|la peine|un probleme|un souci)\b/g,
  /\bpas de (probleme|souci|erreur)s?\b/g,
  /\bsans (probleme|souci|erreur|faute)s?\b/g,
  /\bnon merci\b/g,
  /\bno problem\b/g,
  /\bnot a problem\b/g,
];
const SIGNES = [
  // « Pourquoi tu me fais un boat tour », « pourquoi le voucher n'est pas complet », « et pourquoi tu n'as pas mis l'hôtel »
  /\bpourquoi\b[^?.!]{0,80}\b(tu|le voucher|la carte|le dossier|la facture|le message|la reponse|le prix)\b[^?.!]{0,80}\b(pas|plus|faux|me fais|mets|as mis)\b/,
  /\bpourquoi\b[^?.!]{0,60}\btu (me )?(fais|mets|proposes|ecris|as fait|as mis)\b/,
  /\b(c'?est|ce n'?est|ca n'?est|c'?etait|ce n'?etait) (toujours )?pas\b/,
  /\bc'?est (faux|fausse|errone|incorrect|n'?importe quoi)\b/,
  /(^|[.!?] ?)(non|mais non)[ ,!.]+(ca|c'?est|ce n'?est|il|elle|je (ne )?(veux|voulais|demande)|pas)\b/,
  /\b(t'?es|tu es|etes[- ]vous) sure?\b(?! place)/,
  /\bcorrige[rz]?\b/,
  /\b(tu t'?es trompe|tu te trompes|vous vous etes trompe)/,
  /\b(faux|fausse|erreur|errone|incorrecte?|toujours pas|pas correcte?|pas bonn?e?)\b/,
  /\b(ne|ca) (va|marche|fonctionne) pas\b/,
  /\b(tu n'?as|t'?as|tu as) pas (mis|rempli|note|pris|repris|compris|respecte|ajoute|fait)\b/,
  /\b(t'?as|tu as) (bien )?(rempli|respecte|verifie|compris)[^.!]{0,80}\?/,
  /\b(il manque|manque (le|la|l'|les)|pas complet|incomplete?)\b/,
  // anglais
  /\b(that'?s|that is|this is|it'?s) (not (right|correct|what)|wrong|incorrect)\b/,
  /\b(wrong|incorrect|you got it wrong|you made a mistake|is a mistake|not what i (asked|said|meant))\b/,
  /\bwhy (did|didn'?t|do|don'?t) you\b/,
  /\bare you sure\b/,
  /\bstill (not|wrong)\b/,
  // thaï : « faux », « ce n'est pas ça »
  /ผิด|ไม่ใช่|ไม่ถูก/,
];

// Vrai quand le message conteste clairement. Un long texte ou un message de client collé (salutation en tête, plusieurs paragraphes) n'est
// jamais lu comme un reproche.
export function desaccordClair(texte) {
  const brut = String(texte || "").trim();
  if (!brut || brut.length > 500 || brut.split("\n").filter((l) => l.trim()).length > 5) return false;
  if (/^(hello|hi|hey|dear|good (morning|afternoon|evening)|bonjour|bonsoir|salut,? (nous|je)|madame|monsieur|sawasdee|สวัสดี)\b/i.test(brut)) return false;
  let t = plat(brut);
  for (const a of ANODIN) t = t.replace(a, " ");
  return SIGNES.some((s) => s.test(t));
}
