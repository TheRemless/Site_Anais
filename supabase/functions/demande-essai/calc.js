// Fonction publique « demande-essai » : la logique pure (origine admise, lecture stricte de la demande, réponses, texte de la notification).
// Aucune dépendance : le même fichier sert à la fonction Supabase et aux tests (tests/gestion-demande-essai.test.js).
// Rien de ce que le prospect saisit ne sort d'ici vers un journal : les erreurs portent un code et le nom du champ, jamais sa valeur.

export const TAILLE_MAX = 8192; // octets du corps : une demande pleine (message de 600 caractères accentués, jeton Turnstile) en fait moins de 4 500
// Modèles métier de l'outil (src/gestion/js/modeles-metier.mjs, comparés par le test) et « autre ».
export const ACTIVITES = ["travel_planner", "tour_agency", "transfers", "autre"];
export const LANGUES = ["fr", "en"];
export const LIMITES = { nom: 120, agence: 120, email: 254, message: 600, personnes: 500, jeton: 2048 };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/;
const E164 = /^\+[1-9]\d{6,14}$/;
const PAYS = /^[A-Z]{2}$/;
// Caractères de contrôle et de mise en forme invisibles (bidi, largeur nulle, séparateurs de ligne Unicode) : retirés, jamais gardés.
const CONTROLE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u200B-\u200F\u2028-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g;
const CHAMPS = new Set(["nom", "agence", "email", "telephone", "whatsapp", "pays", "activite", "personnes", "message", "langue", "consentement", "cle", "controle_vide", "turnstile_token"]);

// Origines de l'outil (secret INVITATION_ORIGINES, déjà posé pour la fonction invitation) : https, sans chemin. Aucune adresse dans le code.
const ORIGINE = /^https:\/\/[a-z0-9.-]+\.[a-z]{2,}(:\d{1,5})?$/;
export function lireOrigines(brut) {
  return [...new Set(String(brut || "").split(",").map((x) => x.trim().toLowerCase().replace(/\/+$/, "")).filter((x) => ORIGINE.test(x)))];
}
export const origineAdmise = (origine, origines) => typeof origine === "string" && origine.length <= 200 && (origines || []).includes(origine);

// Réponses : identiques pour une adresse connue ou non (« recue » couvre écrite, déjà reçue et quota de l'adresse).
export const REPONSES = {
  recue: { status: 200, corps: { ok: true } },
  methode: { status: 405, corps: { erreur: "methode" } },
  origine: { status: 403, corps: { erreur: "origine" } },
  type: { status: 415, corps: { erreur: "type" } },
  trop_gros: { status: 413, corps: { erreur: "trop_gros" } },
  verification: { status: 403, corps: { erreur: "verification" } },
  trop: { status: 429, corps: { erreur: "trop" } },
  plafond: { status: 429, corps: { erreur: "plafond" } },
  fermee: { status: 503, corps: { erreur: "fermee" } },
  indisponible: { status: 503, corps: { erreur: "indisponible" } },
};
export const reponseInvalide = (champ) => ({ status: 400, corps: { erreur: "invalide", champ } });
// Ce que deposer_demande_essai() rend, traduit en réponse au prospect.
export function reponseDepot(resultat) {
  if (resultat === "ecrite" || resultat === "deja_recue" || resultat === "quota_email") return REPONSES.recue;
  if (resultat === "quota_ip") return REPONSES.trop;
  if (resultat === "plafond") return REPONSES.plafond;
  if (resultat === "fermee") return REPONSES.fermee;
  return REPONSES.indisponible;
}

function erreur(champ) {
  const e = new Error(`invalide:${champ}`);
  e.champ = champ;
  return e;
}
// Texte d'une ligne (ou de plusieurs pour le message) : contrôles retirés, espaces resserrés, longueur comptée en caractères.
export function texte(v, max, champ, { requis = true, lignes = false } = {}) {
  if (v === undefined || v === null || v === "") {
    if (requis) throw erreur(champ);
    return null;
  }
  if (typeof v !== "string") throw erreur(champ);
  let s = v.normalize("NFC").replace(/\r\n?/g, "\n").replace(CONTROLE, "");
  s = lignes ? s.split("\n").map((l) => l.replace(/[ \t]+/g, " ").trim()).join("\n").replace(/\n{3,}/g, "\n\n").trim() : s.replace(/\s+/g, " ").trim();
  if (!s) {
    if (requis) throw erreur(champ);
    return null;
  }
  if (Array.from(s).length > max) throw erreur(champ);
  return s;
}

// Lit le corps reçu. Rend { piege, cle, jeton, demande } ou lève une erreur avec le champ fautif (code 400, sans valeur).
// `controle_vide` est le champ leurre : invisible pour une personne, rempli par un robot. Rempli : piege = true, la fonction répond « reçue » sans rien écrire.
export function lireDemande(corps) {
  let d;
  try {
    d = JSON.parse(corps);
  } catch {
    throw erreur("corps");
  }
  if (!d || typeof d !== "object" || Array.isArray(d)) throw erreur("corps");
  for (const k of Object.keys(d)) if (!CHAMPS.has(k)) throw erreur("corps");
  const piege = typeof d.controle_vide === "string" ? d.controle_vide.trim() !== "" : d.controle_vide != null;
  const cle = typeof d.cle === "string" && UUID.test(d.cle) ? d.cle.toLowerCase() : null;
  if (!cle) throw erreur("cle");
  const jeton = typeof d.turnstile_token === "string" && d.turnstile_token.length <= LIMITES.jeton ? d.turnstile_token : null;
  const email = texte(d.email, LIMITES.email, "email").toLowerCase();
  if (!EMAIL.test(email) || /[<>()[\]\\,;:"]/.test(email)) throw erreur("email");
  const telephone = typeof d.telephone === "string" ? d.telephone.replace(/[\s.\-() ]/g, "") : "";
  if (!E164.test(telephone)) throw erreur("telephone");
  if (typeof d.whatsapp !== "boolean") throw erreur("whatsapp");
  if (typeof d.pays !== "string" || !PAYS.test(d.pays)) throw erreur("pays");
  if (!ACTIVITES.includes(d.activite)) throw erreur("activite");
  if (!Number.isInteger(d.personnes) || d.personnes < 1 || d.personnes > LIMITES.personnes) throw erreur("personnes");
  if (!LANGUES.includes(d.langue)) throw erreur("langue");
  if (d.consentement !== true) throw erreur("consentement");
  return {
    piege,
    cle,
    jeton,
    demande: {
      nom: texte(d.nom, LIMITES.nom, "nom"),
      agence: texte(d.agence, LIMITES.agence, "agence"),
      email,
      telephone,
      whatsapp: d.whatsapp,
      pays: d.pays,
      activite: d.activite,
      personnes: d.personnes,
      message: texte(d.message, LIMITES.message, "message", { requis: false, lignes: true }),
      langue: d.langue,
    },
  };
}

// L'action que le widget de l'écran d'essai déclare (views/essai.mjs) : un jeton d'un autre widget sur le même nom d'hôte est refusé (R393-06).
export const ACTION_TURNSTILE = "demande-essai";

// Réponse de Cloudflare (siteverify) : valide, émise pour l'action du formulaire ET sur le nom d'hôte de la requête, « www. » près. Un jeton
// expiré ou déjà servi (« timeout-or-duplicate ») est refusé comme un faux.
export function jetonValide(reponse, origine) {
  if (!reponse || reponse.success !== true || reponse.action !== ACTION_TURNSTILE) return false;
  try {
    const attendu = new URL(String(origine)).hostname.replace(/^www\./, "");
    return typeof reponse.hostname === "string" && reponse.hostname.toLowerCase().replace(/^www\./, "") === attendu;
  } catch {
    return false;
  }
}

// Ce que l'écran public lit avant d'afficher le formulaire. « pret » : ouvert ET clé Turnstile posée. Sans clé, le formulaire dit qu'il n'est
// pas encore ouvert et la fonction refuse tout envoi : rien ne s'écrit sans vérification anti-robot.
export function configPublique(cfg) {
  const c = cfg && typeof cfg === "object" ? cfg : {};
  const delai = Number.isInteger(c.delai_jours) && c.delai_jours >= 1 && c.delai_jours <= 15 ? c.delai_jours : 2;
  const pret = c.ouvert === true && c.turnstile === true && typeof c.cle_site === "string" && !!c.cle_site;
  return { pret, delai_jours: delai, cle_site: pret ? c.cle_site : null };
}

// Alerte à l'éditeur au premier refus « plafond » d'une fenêtre de 24 heures (R393-02) : un fait, aucune donnée saisie.
export const texteAlertePlafond = (langue) =>
  langue === "en"
    ? { titre: "Trial form: daily cap reached", corps: "The trial request form refuses new requests until the 24-hour window ends. Open Trial requests to check them, delete robot requests or raise the cap.", titre_push: "Trial form: daily cap reached", corps_push: "Open Gestion to check it." }
    : { titre: "Formulaire d'essai : plafond du jour atteint", corps: "Le formulaire refuse les nouvelles demandes jusqu'à la fin de la fenêtre de 24 heures. Ouvrez Demandes d'essai pour les vérifier, effacer celles d'un robot ou relever le plafond.", titre_push: "Formulaire d'essai : plafond atteint", corps_push: "Ouvrez Gestion pour le vérifier." };

// Notification à l'éditeur : aucune donnée personnelle (ni nom, ni agence, ni e-mail, ni téléphone, ni pays), seulement le fait.
export const texteNotification = (langue) =>
  langue === "en"
    ? { titre: "New trial request", corps: "An agency is asking for a trial. Open Trial requests to call them back.", titre_push: "New trial request", corps_push: "Open Gestion to read it." }
    : { titre: "Nouvelle demande d'essai", corps: "Une agence demande un essai. Ouvrez Demandes d'essai pour la rappeler.", titre_push: "Nouvelle demande d'essai", corps_push: "Ouvrez Gestion pour la lire." };
