// Fonction publique « demande-site » : la logique pure (site et origine admise, lecture et contrôle de la demande, texte de la notification).
// Aucune dépendance : le même fichier sert à la fonction Supabase et aux tests (tests/gestion-demandes-site.test.js).
// Contrat avec le site : docs/gestion/demandes-site.md.

export const TAILLE_MAX = 4096; // octets du corps : une demande en fait moins de 1 500 avec son message
export const LIMITE_APPAREIL = { nombre: 5, minutes: 10 }; // 5 demandes en 10 minutes par appareil (empreinte d'IP)
export const LIMITE_TOTALE = { nombre: 300, minutes: 60 }; // garde-fou par organisation : au-delà, son site est attaqué, pas visité

// Le site qui appelle : une ligne de la table « sites » (migration 159), trouvée par l'origine de la requête (site_de_l_origine). Forme :
// { id, organisation_id, origines, marques, pages_privees, turnstile_obligatoire, turnstile }. `marques` null : toutes les entreprises de
// l'organisation qui publient (repli transitoire seulement). Aucun site, aucune organisation, aucune adresse n'est écrit dans ce fichier.
//
// Pages privées d'un site (le carnet de ZTP chez Zwald) : { origines, chemin, marques, libelle }. Une requête de l'une de leurs origines n'écrit que
// dans leurs marques et doit dire une page sous leur chemin, sur sa propre origine. Le dernier morceau du nom de la page est un code d'accès : il n'est
// jamais écrit (ni page_url, ni message).
const LOCAL = /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/;
const ORIGINE = /^https:\/\/[a-z0-9.-]+\.[a-z]{2,}(:\d{1,5})?$/;
export const origineLocale = (origine) => !!origine && LOCAL.test(origine);
// Une origine qui peut désigner un site (https, nom d'hôte, port facultatif) ou la machine de développement : toute autre est refusée sans lecture en base (R378-07).
export const origineLisible = (origine) => typeof origine === "string" && origine.length <= 200 && (ORIGINE.test(origine) || LOCAL.test(origine));

// Adresses d'un secret (SITE_ORIGINES, repli transitoire de ./repli.js) : seules les adresses https complètes, sans chemin.
export function lireOrigines(brut) {
  const liste = String(brut || "").split(",").map((x) => x.trim().toLowerCase().replace(/\/+$/, "")).filter((x) => ORIGINE.test(x));
  return [...new Set(liste)];
}

// Toutes les origines admises d'un site : les siennes et celles de ses pages privées.
export const originesDuSite = (site) => (site ? [...new Set([...(site.origines || []), ...pagesDe(site).flatMap((p) => p.origines || [])])] : []);
const pagesDe = (site) => (site && Array.isArray(site.pages_privees) ? site.pages_privees.filter((p) => p && Array.isArray(p.origines) && typeof p.chemin === "string") : []);
// La page privée dont l'origine est celle de la requête, ou null.
export const privePourOrigine = (site, origine) => (origine && pagesDe(site).find((p) => p.origines.includes(origine))) || null;

// Le libellé d'une page privée (1 à 40 caractères, la base le garantit) ; à défaut, le nom de son chemin.
export const libellePrive = (p) => String((p && p.libelle) || "").trim().slice(0, 40) || String((p && p.chemin) || "").replace(/\//g, "").slice(0, 40) || "page";

// Origine admise : une origine du site, et la machine de développement pour les essais du site de repli.
export const origineAdmise = (origine, site) => !!origine && !!site && (originesDuSite(site).includes(origine) || (site.repli === true && origineLocale(origine)));

// La page privée d'une adresse (sur l'une de ses origines ET sous son chemin), parmi `pages`, ou null. Le chemin seul ne suffit pas.
export function pagePriveeDe(url, pages = []) {
  try {
    const u = new URL(String(url));
    return pages.find((p) => p && Array.isArray(p.origines) && p.origines.includes(u.origin) && u.pathname.startsWith(p.chemin)) || null;
  } catch {
    return null;
  }
}
export const estPagePrivee = (url, pages = []) => !!pagePriveeDe(url, pages);
// L'adresse d'une page privée sans son code d'accès : « /carnet/<guide>-<code>/ » devient « /carnet/<guide>/ » (ni requête, ni ancre, ni sous-page). Le code est le
// dernier morceau du nom de la page ; un nom d'un seul morceau est le code lui-même. Une autre adresse reste telle quelle.
export function sansCode(url, pages = []) {
  const p = pagePriveeDe(url, pages);
  if (!p) return url;
  const u = new URL(String(url));
  const morceaux = u.pathname.slice(p.chemin.length).split("/")[0].split("-").filter(Boolean);
  const guide = morceaux.slice(0, -1).join("-");
  return `${u.origin}${p.chemin}${guide ? `${guide}/` : ""}`;
}
// Le même effacement dans un texte : toute adresse d'une page privée du site y perd son code.
export const effacerCodes = (texteLibre, pages = []) => (texteLibre === null ? null : texteLibre.replace(/https?:\/\/[^\s)]+/g, (u) => (estPagePrivee(u, pages) ? sansCode(u, pages) : u)));

// Réponse de Cloudflare (siteverify) pour un jeton : valide ET émise sur le nom d'hôte de la requête, « www. » près (R378-06). Un jeton obtenu sur un autre
// nom d'hôte du même widget est refusé. Pour la machine de développement (essais), le nom d'hôte n'est pas comparé.
export function jetonValide(reponse, origine) {
  if (!reponse || reponse.success !== true) return false;
  if (origineLocale(origine)) return true;
  try {
    const attendu = new URL(String(origine)).hostname.replace(/^www\./, "");
    return typeof reponse.hostname === "string" && reponse.hostname.toLowerCase().replace(/^www\./, "") === attendu;
  } catch {
    return false;
  }
}

// Clé Turnstile du site : celle de Vault (site.turnstile), sinon, en repli transitoire, le secret TURNSTILE_SECRET pour l'organisation de SITE_ORGANISATION.
// Renvoie { source: "vault" | "env" | null, obligatoire }. Sans source, la demande passe seulement si la vérification n'est pas obligatoire.
export function reglageTurnstile(site, { organisation = "", secret = "", obligatoire = "" } = {}) {
  if (!site) return { source: null, obligatoire: false };
  const ancien = !!organisation && site.organisation_id === String(organisation).trim();
  const obligatoireEnv = ancien && obligatoire === "1";
  if (site.turnstile) return { source: "vault", obligatoire: site.turnstile_obligatoire === true || obligatoireEnv };
  if (ancien && secret) return { source: "env", obligatoire: site.turnstile_obligatoire === true || obligatoireEnv };
  // Obligatoire sans clé (R378-05) : rien ne peut être vérifié, donc tout est refusé. L'administrateur voit tout de suite que la clé manque.
  // TURNSTILE_OBLIGATOIRE sans TURNSTILE_SECRET garde le comportement de master (la demande passe) : seul le réglage du site refuse.
  if (site.turnstile_obligatoire === true) return { source: null, obligatoire: true };
  return { source: null, obligatoire: false };
}

// Une marque est le slug d'une entreprise qui publie sur le site (même forme que entites.slug et la contrainte de demandes_site).
// Son existence est vérifiée par la fonction dans la base (entites.publie_site de l'organisation), pas ici.
export const MARQUE = /^[a-z0-9-]{1,40}$/;

// Texte propre : sans caractère de contrôle (le retour à la ligne est gardé là où il est permis), espaces en trop retirés, longueur bornée.
const CONTROLE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200F\u2028-\u202E\u2066-\u2069]/g;
function texte(v, max, { lignes = false } = {}) {
  if (v === undefined || v === null || v === "") return null;
  if (typeof v !== "string" && typeof v !== "number") throw erreur("type");
  let s = String(v).replace(CONTROLE, "").replace(/\r\n?/g, "\n");
  s = lignes ? s.split("\n").map((l) => l.replace(/[ \t]+/g, " ").trim()).join("\n").replace(/\n{3,}/g, "\n\n").trim() : s.replace(/\s+/g, " ").trim();
  if (!s) return null;
  if (s.length > max) throw erreur("trop_long");
  return s;
}
function entier(v, min, max) {
  if (v === undefined || v === null || v === "") return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw erreur("nombre");
  return n;
}
function erreur(code) {
  const e = new Error(code);
  e.code = code;
  return e;
}

// Date au format AAAA-MM-JJ, réelle, entre hier et dans 400 jours (jour du fuseau de l'organisation).
export function dateValide(iso, aujourdhui) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || "")) return false;
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso) return false;
  const jours = (d - new Date(`${aujourdhui}T00:00:00Z`)) / 86400000;
  return jours >= -1 && jours <= 400;
}

// Numéro WhatsApp du client au format international E.164 (« +41791234567 ») : ce que la feuille envoie, mis au propre.
// Espaces, tirets, points, barres et parenthèses retirés ; « 00 » devant devient « + » ; le « (0) » des numéros écrits « +41 (0)79 … » tombe.
// Un numéro national (commence par 0, ou sans indicatif) n'est accepté qu'avec l'indicatif du pays (`indicatif`, champ « whatsapp_country ») :
// le 0 de tête est alors retiré, sauf pour l'Italie (+39) qui le garde. Sans indicatif, on ne devine pas le pays.
// Ne lève jamais d'erreur : une demande n'est pas perdue pour un numéro mal tapé. Renvoie { telephone, telephone_saisi } :
// le numéro E.164, ou null et ce qui a été saisi (40 caractères au plus) pour qu'Anaïs le voie.
export function telephoneE164(brut, indicatif) {
  if (brut === undefined || brut === null || brut === "" || (typeof brut !== "string" && typeof brut !== "number")) return { telephone: null, telephone_saisi: null };
  const saisi = String(brut).replace(CONTROLE, "").replace(/\s+/g, " ").trim();
  if (!saisi) return { telephone: null, telephone_saisi: null };
  // Coupé par caractère, pas par unité UTF-16 : un émoji coupé en deux rendrait le texte invalide pour la base, et la demande serait perdue.
  const illisible = { telephone: null, telephone_saisi: Array.from(saisi).slice(0, 40).join("") };
  let n = saisi.replace(/^tel:/i, "").replace(/^(\+|00)\s*(\d{1,3})\s*\(0\)/, "$1$2").replace(/[\s.\-()/\u00A0]/g, "");
  if (!/^\+?\d+$/.test(n)) return illisible;
  if (n.startsWith("00")) n = `+${n.slice(2)}`;
  else if (!n.startsWith("+")) {
    const pays = String(indicatif ?? "").replace(/^(\+|00)/, "").trim();
    if (!/^[1-9]\d{0,2}$/.test(pays)) return illisible;
    n = `+${pays}${pays === "39" ? n : n.replace(/^0/, "")}`;
  }
  return /^\+[1-9]\d{7,14}$/.test(n) ? { telephone: n, telephone_saisi: null } : illisible;
}

const champ = (nom, f) => {
  try {
    return f();
  } catch (e) {
    e.champ = nom;
    throw e;
  }
};

// Lit le corps reçu (texte JSON) et renvoie la ligne à écrire, ou lève une erreur avec `code` et `champ`.
// `piege: true` : le champ piège (« website ») est rempli, c'est un robot ; l'appelant répond « ok » sans rien écrire.
// `site` : le site reconnu (voir plus haut). `origine` : l'origine de la requête.
// Une requête d'une page privée du site n'écrit que dans les marques de cette page et doit dire une page sous son chemin, sur sa propre origine ;
// sa page_url n'est jamais comparée aux adresses du site, ni celle d'une requête du site à celles des pages privées.
export function lireDemande(corps, { aujourdhui, site, origine = null }) {
  const prive = privePourOrigine(site, origine);
  const pages = pagesDe(site);
  if (typeof corps !== "string" || !corps) throw erreur("vide");
  if (new TextEncoder().encode(corps).length > TAILLE_MAX) throw erreur("trop_gros");
  let d;
  try {
    d = JSON.parse(corps);
  } catch {
    throw erreur("json");
  }
  if (!d || typeof d !== "object" || Array.isArray(d)) throw erreur("json");
  if (d.website) return { piege: true };
  const marque = typeof d.brand === "string" && MARQUE.test(d.brand) ? d.brand : null;
  const marquesSite = site && Array.isArray(site.marques) ? site.marques : null;
  if (!marque || (marquesSite && !marquesSite.includes(marque)) || (prive && !(prive.marques || []).includes(marque))) throw Object.assign(erreur("marque"), { champ: "brand" });
  const produitId = champ("product_id", () => texte(d.product_id, 60));
  if (!produitId || !/^[a-z0-9-]{1,60}$/.test(produitId)) throw Object.assign(erreur("produit"), { champ: "product_id" });
  const ref = champ("ref", () => texte(d.ref, 24));
  if (ref && !/^[A-Z0-9-]{3,24}$/.test(ref)) throw Object.assign(erreur("format"), { champ: "ref" });
  const date = champ("date", () => texte(d.date, 10));
  if (date && !dateValide(date, aujourdhui)) throw Object.assign(erreur("date"), { champ: "date" });
  const heure = champ("time", () => texte(d.time, 5));
  if (heure && !/^([01]\d|2[0-3]):[0-5]\d$/.test(heure)) throw Object.assign(erreur("format"), { champ: "time" });
  const adultes = champ("adults", () => entier(d.adults, 0, 60));
  const enfants = champ("children", () => entier(d.children, 0, 60));
  const total = d.estimated_total === undefined || d.estimated_total === null || d.estimated_total === "" ? null : Number(d.estimated_total);
  if (total !== null && !(Number.isFinite(total) && total >= 0 && total <= 10000000)) throw Object.assign(erreur("nombre"), { champ: "estimated_total" });
  const devise = champ("currency", () => texte(d.currency, 3)) || "THB";
  if (!/^[A-Z]{3}$/.test(devise)) throw Object.assign(erreur("format"), { champ: "currency" });
  // L'adresse de la page n'est gardée que si elle est sur le site (ou la machine de développement) : on n'enregistre pas un lien choisi par un tiers.
  const page = champ("page_url", () => texte(d.page_url, 300));
  // La page est gardée si elle est sur l'origine de la requête (les adresses du site pour une requête sans origine, comme les essais) ; sinon elle est mise de côté.
  const pageUrl = page && pageDuSite(page, prive ? prive.origines : (site && site.origines) || []) && (!origine || memeOrigine(page, origine)) ? page : null;
  // Depuis une page privée, la page est obligatoire : une page sous son chemin, sur l'origine de la requête, sinon refus (400 sur page_url).
  if (prive && !(pageUrl && pagePriveeDe(pageUrl, [prive]))) throw Object.assign(erreur("page"), { champ: "page_url" });
  return {
    marque,
    ref,
    produit_id: produitId,
    produit: champ("product", () => texte(d.product, 120)),
    option_id: champ("option", () => texte(d.option, 80)),
    option_titre: champ("option_label", () => texte(d.option_label, 120)),
    date_service: date,
    heure,
    adultes,
    enfants,
    pickup: champ("pickup", () => texte(d.pickup, 200)),
    nom: champ("name", () => texte(d.name, 120)),
    ...telephoneE164(d.whatsapp, d.whatsapp_country),
    total_estime: total === null ? null : Math.round(total * 100) / 100,
    devise,
    // L'adresse d'une page privée du carnet porte un code d'accès : il n'est écrit nulle part (ni page_url, ni message), jamais retrouvable dans la base.
    page_url: pageUrl ? sansCode(pageUrl, pages) : null,
    // Le libellé de la page privée d'où vient la demande (« Carnet ZTP » chez Zwald), null sinon : l'écran et la notification le montrent.
    page_privee: prive ? libellePrive(prive) : null,
    message: effacerCodes(champ("message", () => texte(d.message, 2000, { lignes: true })), pages),
  };
}

// Adresse d'une page du site : une origine admise suivie d'un chemin (ou de rien), sans espace.
// Même site : même protocole, même port, même nom d'hôte à « www. » près (secrettravelandtour.com et www.secrettravelandtour.com sont un même site, comme avant).
const sansWww = (hote) => hote.replace(/^www\./, "");
const memeOrigine = (page, origine) => {
  try {
    const a = new URL(page);
    const b = new URL(origine);
    return a.protocol === b.protocol && a.port === b.port && sansWww(a.hostname) === sansWww(b.hostname);
  } catch {
    return false;
  }
};
function pageDuSite(page, origines) {
  const m = /^(https?:\/\/[^/?#\s]+)([/?#][^\s]*)?$/.exec(page);
  return !!m && (origines.includes(m[1]) || origineLocale(m[1]));
}

// Adresse IP du visiteur. D'abord celle que pose Cloudflare (cf-connecting-ip) ou la passerelle (x-real-ip), que le visiteur ne peut pas choisir ;
// x-forwarded-for en dernier recours seulement, car son premier maillon peut être écrit par le client lui-même.
export function adresseIP(entetes) {
  const brut = entetes.get("cf-connecting-ip") || entetes.get("x-real-ip") || (entetes.get("x-forwarded-for") || "").split(",")[0];
  return String(brut || "").trim().slice(0, 64);
}

// Textes de la notification dans la langue de la personne (profils.langue, français par défaut), comme les rappels (rappels/calc.js).
const TEXTES = {
  fr: {
    jours: ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"],
    mois: ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"],
    adulte: ["adulte", "adultes"], enfant: ["enfant", "enfants"], aujourdhui: "aujourd'hui", demain: "demain",
    titre: (e) => `Nouvelle demande ${e}`, titreSite: "Nouvelle demande du site",
    date: (jour, n, mois, annee) => `${jour} ${n} ${mois}${annee ? ` ${annee}` : ""}`,
  },
  en: {
    jours: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
    mois: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
    adulte: ["adult", "adults"], enfant: ["child", "children"], aujourdhui: "today", demain: "tomorrow",
    titre: (e) => `New request ${e}`, titreSite: "New website request",
    date: (jour, n, mois, annee) => `${jour} ${n} ${mois}${annee ? ` ${annee}` : ""}`,
  },
};
export const LANGUES_NOTIFICATION = Object.keys(TEXTES);
// La règle de tous les comptes (langueDesTextes, rappels/calc.js ; lot L16, R421-04) : la langue du compte si les textes existent, l'anglais
// pour une langue choisie sans textes (le thaï), le français pour un compte sans langue.
export const langueNotification = (langue) => (TEXTES[langue] ? langue : langue && TEXTES.en ? "en" : "fr");
const pluriel = (n, [un, plusieurs]) => `${n} ${n > 1 ? plusieurs : un}`;

// Notification envoyée à l'équipe : la sortie, les personnes, le jour. Jamais le nom ni l'hôtel du client (elle passe par Apple et Google).
// « 4 Islands, 2 adultes, mardi 18 décembre » ; le mois est toujours dit (7.12.2026 : « mardi 18 » ne dit pas quel mois), l'année seulement si elle n'est pas l'année en cours.
// Le titre nomme l'entreprise qui reçoit la demande (entites.nom), pour qu'une organisation à plusieurs marques sache laquelle.
// Une demande d'une page privée a son libellé en tête (page_privee, « Carnet ZTP » chez Zwald). `langue` : celle de la personne.
export function notification(ligne, aujourdhui, entreprise = "", { langue = "fr" } = {}) {
  const t = TEXTES[langueNotification(langue)];
  const morceaux = [ligne.produit || ligne.produit_id];
  if (ligne.option_titre) morceaux[0] += ` (${ligne.option_titre})`;
  const personnes = [ligne.adultes ? pluriel(ligne.adultes, t.adulte) : "", ligne.enfants ? pluriel(ligne.enfants, t.enfant) : ""].filter(Boolean).join(", ");
  if (personnes) morceaux.push(personnes);
  if (ligne.date_service) {
    const d = new Date(`${ligne.date_service}T00:00:00Z`);
    const ecart = (d - new Date(`${aujourdhui}T00:00:00Z`)) / 86400000;
    morceaux.push(ecart === 0 ? t.aujourdhui : ecart === 1 ? t.demain : t.date(t.jours[d.getUTCDay()], d.getUTCDate(), t.mois[d.getUTCMonth()], d.getUTCFullYear() !== Number(aujourdhui.slice(0, 4)) ? d.getUTCFullYear() : ""));
  }
  // Une demande d'une page privée le dit en tête du texte (la notification va à l'équipe seulement).
  const tete = typeof ligne.page_privee === "string" ? ligne.page_privee.trim().slice(0, 40) : "";
  if (tete) morceaux.unshift(tete);
  return { titre: entreprise ? t.titre(entreprise) : t.titreSite, corps: morceaux.join(", "), tag: `demande-site-${ligne.marque}` };
}

// Personnes qui reçoivent la notification d'une demande : celles qui lisent les demandes de cette entreprise (même règle que la base,
// lit_demandes_site : voir tous les dossiers, sans l'écran « Nouveau voucher » seul). Un super administrateur les reçoit toutes.
export function destinataires({ entiteId, profils, membres, roles }) {
  const roleDe = new Map(roles.map((r) => [r.id, r]));
  return profils
    .filter((p) => p.actif)
    .filter((p) => {
      if (p.super_admin) return true;
      const m = membres.find((x) => x.user_id === p.user_id && x.entite_id === entiteId);
      const r = m && roleDe.get(m.role_id);
      const perms = (r && r.permissions) || [];
      return !!r && r.portee === "toute" && perms.includes("dossiers.lire") && !perms.includes("vouchers.seul");
    })
    .map((p) => p.user_id);
}

// Réponses : un code court en anglais pour le site (il ne les montre pas), jamais le détail interne.
export const REPONSES = {
  ok: { status: 202, corps: { ok: true } },
  origine: { status: 403, corps: { ok: false, error: "origin" } },
  methode: { status: 405, corps: { ok: false, error: "method" } },
  type: { status: 415, corps: { ok: false, error: "content_type" } },
  trop_gros: { status: 413, corps: { ok: false, error: "too_large" } },
  limite: { status: 429, corps: { ok: false, error: "rate_limited" } },
  captcha: { status: 403, corps: { ok: false, error: "turnstile" } },
  serveur: { status: 500, corps: { ok: false, error: "server" } },
};
export const reponseInvalide = (e) => ({ status: 400, corps: { ok: false, error: "invalid", ...(e.champ ? { field: e.champ } : {}) } });

// Décide où écrire une demande valide : limite par appareil, limite de l'organisation (ses demandes seulement), puis marque.
// entites : celles de l'organisation qui publient sur le site ({ id, nom, slug }). Renvoie { reponse } pour refuser, sinon { entite }.
// `marques` : celles du site (null : toutes les entreprises reçues, repli transitoire).
// `verifie` : la demande porte un jeton Turnstile valide. Elle ne tombe alors jamais sous la limite de l'organisation (R378-03) : une rafale de fausses
// demandes sans jeton ne bloque pas les vraies. La limite par appareil reste.
export function choisirEntite({ marque, entites, marques = null, appareil = 0, organisation = 0, verifie = false }) {
  if (appareil >= LIMITE_APPAREIL.nombre || (!verifie && organisation >= LIMITE_TOTALE.nombre)) return { reponse: REPONSES.limite };
  const entite = (entites || []).find((e) => e.slug === marque && (!Array.isArray(marques) || marques.includes(e.slug)));
  return entite ? { entite } : { reponse: reponseInvalide({ champ: "brand" }) };
}
