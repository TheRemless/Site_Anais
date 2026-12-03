// Demande d'un client reçue par WhatsApp : lecture du message que rédigent les formulaires des sites Secret et Taxi, propositions de prix
// d'après la base partenaires, et réponse prête à envoyer. Logique pure, testée avec node --test.
// Rien n'est inventé : un prix vient d'une ligne de la base, et sans correspondance on propose seulement de chercher à la main.
import { sansAccents, trajetDisponible, libelleUnite, libelleClient, personnesSupplementaires, prefixeProgramme, proposable, quantiteParDefaut, nettoyerTelephone } from "./partenaires-calc.mjs";
import { dateTexte, personnesTexte, notePasseport } from "./operations-calc.mjs";
import { nombreTexte } from "./calc.mjs";
import { LIGNE_SITE, dureeSite, lireRetourDepartLibre, phraseProgramme, reglerIleBase } from "./trajet-calc.mjs";
import { PRODUITS_SITE } from "./site-produits.mjs";
import { PRODUITS_CARNET, EXTRAS_DU_SITE, guideDeSortie, extrasDuGuide } from "./carnet-produits.mjs";
import { carnetDuMessage, refDeLaPage } from "./carnet-colle.mjs";
import { estCarnet } from "./demandes-site-calc.mjs";
import { lireInvites, ajusterAgesCarnet, baremeEnfant, resoudreSortie, sortieParId, cleTexte, extrasEnElements, estLExtra, LIGNE_ENFANT } from "./carnet-ages.mjs";
import { sansLien } from "./agent-calc.mjs";

const MOIS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const iso = (a, m, j) => `${a}-${String(m).padStart(2, "0")}-${String(j).padStart(2, "0")}`;
const jourPlus = (isoDate, n) => new Date(Date.UTC(+isoDate.slice(0, 4), +isoDate.slice(5, 7) - 1, +isoDate.slice(8, 10)) + n * 86400000).toISOString().slice(0, 10);

// « Fri 12 Dec 2026 », « Tomorrow (Fri 12 Dec) », « Today (Mon 9 Nov) » : la date ISO, l'année manquante étant la prochaine occurrence.
export function lireDate(texte, aujourdhui) {
  const m = /(\d{1,2})\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?(?:\s+(20\d\d))?/i.exec(String(texte || ""));
  if (!m) return "";
  const mois = MOIS.indexOf(m[2].toLowerCase()) + 1;
  const jour = Number(m[1]);
  let annee = m[3] ? Number(m[3]) : Number(aujourdhui.slice(0, 4));
  let resultat = iso(annee, mois, jour);
  if (!m[3] && resultat < jourPlus(aujourdhui, -7)) resultat = iso(++annee, mois, jour);
  const d = new Date(`${resultat}T00:00:00Z`);
  return d.getUTCMonth() + 1 === mois && d.getUTCDate() === jour ? resultat : "";
}

const entier = (v) => (Number(v) > 0 ? Math.floor(Number(v)) : 0);

// ---- Messages du site actuel (secrettravelandtour.com, src/js/booking.js) ---------------------------------------------------------
// La première ligne dit ce qui est demandé : « Booking request: », « Transfer request: », « Shared minivan request (marque): », « Rental request: »,
// « Speedboat request: » ou « Trip list: ». Les lignes suivantes sont « Clé: valeur ». Les messages réels du site sont en fixtures
// (tests/fixtures/messages-site.json, fabriquées par docs/gestion/regenerer-messages-site.mjs) : un test casse si le site change.
const ENTETES_SITE = [
  [/^booking request:\s*(.+)$/i, "tour"],
  [/^transfer request:\s*(.+)$/i, "transfert"],
  [/^shared minivan request\s*\((.+?)\):\s*(.+)$/i, "partage"],
  [/^rental request:\s*(.+)$/i, "location"],
  [/^speedboat request:\s*(.+)$/i, "speedboat"],
  [/^trip list:\s*(\d+)/i, "liste"],
  // Retour au point de départ (formulaire taxi du site, 16.11.2026) : « Round trip, back to the pickup place », puis Pickup, Plan, Time needed.
  [/^round trip,?\s*back to (?:the )?pick-?up place\b\s*:?\s*(.*)$/i, "retour"],
];
// Le site sépare la route et l'option par un tiret long (–) : un tiret court entre espaces fait partie d'un nom de lieu.
const SEP = /\s+[–—]\s+/;
const heureDe = (v) => {
  const m = /(\d{1,2}):(\d{2})/.exec(v || "");
  return m ? `${m[1].padStart(2, "0")}:${m[2]}` : "";
};
const BOUT_SANS_HOTEL = /\b(?:airport|pier|ferry|bus|terminal|KBV|HKT|port)\b/i;

// Lecture des invités (« 2 adults, 1 child (age 7) ») : module partagé avec la liste des demandes (carnet-ages.mjs), ré-exportée ici.
export { lireInvites, ajusterAgesCarnet };

function trajetDe(texte) {
  const m = /^(.+?) to (.+)$/.exec(texte.trim());
  return m ? { de: m[1].trim(), vers: m[2].trim() } : { de: "", vers: texte.trim() };
}

// `apresVide` : les rangs des lignes précédées d'une ligne vide dans le message (le pied d'une liste de sorties s'y reconnaît).
function lireSite(lignes, aujourdhui, apresVide = new Set()) {
  let genre = "";
  let m = null;
  for (const [re, g] of ENTETES_SITE) if ((m = re.exec(lignes[0]))) { genre = g; break; }
  if (!genre) return null;
  const d = { site: true, marque: "", type: "", nom: "", prestation: "", option: "", de: "", vers: "", date: "", dateTexte: "", heure: "", adultes: 0, enfants: 0, bebes: 0, ages: [], vehicule: "", mode: "", siegeEnfant: false, siegeBebe: false, sieges: 0, hotel: "", pickup: "", dropoff: "", vol: "", bagages: 0, extras: "", depart: "", billet: "", retour: "", saison: "", vehiculeNom: "", vehicules: 0, jusqua: "", prixSite: "", transfertHotel: "", extrasListe: "", sorties: [] };
  const optionVers = (txt) => {
    if (/join/i.test(txt)) d.mode = "join";
    else if (/private/i.test(txt)) d.mode = "private";
    else if (/shared/i.test(txt)) d.mode = "shared";
    if (/speed\s*boat/i.test(txt)) d.vehicule = "speedboat";
    else if (/van|taxi|car\b/i.test(txt)) d.vehicule = "minivan";
  };
  if (genre === "tour") {
    d.type = "tour";
    const [produit, ...option] = m[1].split(SEP);
    d.prestation = produit.trim();
    d.option = option.join(" – ").trim();
    optionVers(d.option);
  } else if (genre === "transfert" || genre === "partage" || genre === "speedboat") {
    d.type = "transfer";
    let route = genre === "partage" ? m[2] : m[1];
    if (genre === "partage") {
      d.marque = m[1].trim();
      d.mode = "shared";
      d.vehicule = "minivan";
    } else if (genre === "speedboat") d.vehicule = "speedboat";
    const sep = SEP.exec(route);
    const paren = /^(.*?)\s*\((.+)\)$/.exec(route);
    if (sep) {
      d.option = route.slice(sep.index + sep[0].length).trim();
      route = route.slice(0, sep.index);
    } else if (paren) {
      route = paren[1];
      d.option = paren[2].trim();
    }
    if (d.option) optionVers(d.option);
    Object.assign(d, trajetDe(route));
  } else if (genre === "retour") {
    d.type = "transfer";
  } else if (genre === "location") {
    d.type = "location";
    d.prestation = m[1].trim();
  } else if (genre === "liste") d.type = "tour";

  // Lignes « Clé: valeur ». Dans une liste de sorties, chaque sortie a sa date, son titre et ses lignes : la première est la demande, les autres vont dans les notes.
  const sorties = [];
  let sortie = null;
  // Les lignes du service lu (la demande, ou la première sortie d'une liste) : elles disent quelle ligne de prix du site a été choisie (tarifsDuSite).
  d.lignesService = genre === "liste" ? [] : lignes.slice(1);
  for (const [rang, l] of lignes.slice(1).entries()) {
    if (genre === "liste") {
      const jour = /^(?:[A-Za-z]{3} \d{1,2} [A-Za-z]{3} \d{4}|Date to choose)$/.exec(l);
      if (jour) { sortie = { date: /^Date/.test(l) ? "" : lireDate(l, aujourdhui), texte: l, titre: "", lignes: [] }; sorties.push(sortie); continue; }
      if (sortie) sortie.lignes.push(l);
      if (sortie && !sortie.titre && !/^[A-Za-z ,]+:\s/.test(l)) { sortie.titre = l; continue; }
    }
    const k = /^([^:]+):\s*(.*)$/.exec(l);
    if (!k) continue;
    const cle = k[1].trim().toLowerCase();
    const v = k[2].trim();
    if (cle === "date") { d.dateTexte = v; d.date = lireDate(v, aujourdhui); }
    else if (cle === "pickup time" || cle === "preferred pickup time") d.heure = heureDe(v) || d.heure;
    else if (cle === "flight or ferry") d.vol = v;
    else if (cle === "guests") Object.assign(d, lireInvites(v));
    else if (cle === "child seats") { d.siegeEnfant = Number(v) > 0 || d.siegeEnfant; d.sieges = Number(v) || 0; }
    else if (cle === "bags") d.bagages = Number(v) || 0;
    else if (cle === "pickup") { d.pickup = v; if (genre === "tour" || genre === "liste") d.hotel = v; }
    else if (cle === "drop-off") d.dropoff = v;
    else if (cle === "hotel on koh lanta") d.hotel = v;
    else if (cle === "name") d.nom = v;
    else if (cle === "extras") {
      // Liste de sorties : l'extra d'une sortie est dans ses lignes ; celui d'en-tête (avant la première date) ou de pied (après une ligne vide) est à la liste entière.
      if (genre === "liste" && (!sortie || apresVide.has(rang + 1))) d.extrasListe = [d.extrasListe, v].filter(Boolean).join(", ");
      else if (sortie) sortie.extras = v;
      else d.extras = v;
    }
    else if (cle === "hotel transfer") d.transfertHotel = v;
    else if (cle === "formula") d.formule = v;
    else if (cle === "slot") d.creneau = v;
    else if (cle === "park fee") d.parc = v;
    else if (cle === "message") d.remarque = v;
    else if (cle === "departure") { d.depart = v; if (genre === "speedboat") d.heure = heureDe(v) || d.heure; }
    else if (cle === "ticket") d.billet = /^return/i.test(v) ? "return" : "one way";
    else if (cle === "return") d.retour = v;
    else if (cle === "season") d.saison = v;
    else if (cle === "vehicle") d.vehiculeNom = v;
    else if (cle === "vehicles") d.vehicules = Number(v) || 0;
    else if (cle === "from" && genre === "location") { d.dateTexte = v; d.date = lireDate(v, aujourdhui); d.heure = heureDe(v) || d.heure; }
    else if (cle === "to" && genre === "location") d.jusqua = lireDate(v, aujourdhui);
    else if (cle.startsWith("estimated total")) d.prixSite = v;
    else if ((cle === "price on the site" || cle === "price") && !d.prixSite) d.prixSite = v;
    else if (cle === "plan") d.programme = v;
    else if (cle === "time needed") { d.dureeTexte = v; d.duree = dureeSite(v); }
  }
  // Retour au point de départ : la ligne du site, en tête ou plus bas (« Transfer request: … – Round trip, back to the pickup place »).
  // Pas de drop-off ni de destination : le lieu de pickup est aussi celui du retour. Le prix se fixe à la main, aucune offre n'est cherchée.
  // Seulement un transfert : une sortie ou une location qui cite la phrase dans une ligne libre reste ce qu'elle est.
  if (genre === "retour" || (genre === "transfert" && lignes.some((l) => LIGNE_SITE.test(l)))) {
    d.type = "transfer";
    d.retourDepart = { programme: d.programme || "", duree: d.duree || null };
    d.de = d.pickup || d.de;
    d.vers = "";
    d.dropoff = "";
    d.option = "";
  }
  if (genre === "liste" && sorties.length) {
    const [premiere, ...autres] = sorties;
    const [produit, ...option] = (premiere.titre || "").split(SEP);
    d.prestation = (produit || "").trim();
    d.option = option.join(" – ").trim();
    optionVers(d.option);
    d.date = premiere.date;
    d.dateTexte = premiere.texte;
    d.lignesService = premiere.lignes;
    // Les extras de la première sortie sont ceux du service préparé ; ceux des autres restent dans leur ligne des notes (ils ne comptent pas dans la première).
    d.extras = premiere.extras || "";
    d.sorties = autres.map((x) => `${x.texte}: ${x.titre}${x.extras ? ` (Extras: ${x.extras})` : ""}`.trim());
  }
  if (genre === "liste" && !sorties.length && d.extrasListe) [d.extras, d.extrasListe] = [d.extrasListe, ""];
  // L'hôtel d'un trajet est le bout qui n'est pas un aéroport ou un embarcadère.
  if (!d.hotel && genre !== "tour" && genre !== "liste") {
    const bouts = [d.pickup, d.dropoff].filter(Boolean);
    const hotels = bouts.filter((b) => !BOUT_SANS_HOTEL.test(b));
    if (hotels.length === 1) d.hotel = hotels[0];
  }
  return d;
}

// Lit le message d'un formulaire. Renvoie null si le texte ne ressemble à aucune demande.
export function lireDemande(texte, aujourdhui) {
  const lignes = [];
  const apresVide = new Set();
  let vide = false;
  for (const brute of String(texte || "").split(/\r?\n/)) {
    const l = brute.trim();
    if (!l) vide = true;
    else {
      if (vide && lignes.length) apresVide.add(lignes.length);
      lignes.push(l);
      vide = false;
    }
  }
  if (!lignes.length) return null;
  const site = lireSite(lignes, aujourdhui, apresVide);
  if (site) return site;
  const d = { marque: "", type: "", nom: "", prestation: "", de: "", vers: "", date: "", dateTexte: "", heure: "", adultes: 0, enfants: 0, bebes: 0, vehicule: "", mode: "", siegeEnfant: false, siegeBebe: false, hotel: "" };
  for (const l of lignes) {
    let m;
    if ((m = /^hi\s+(.+?)\s*!?$/i.exec(l))) d.marque = m[1].replace(/!$/, "").trim();
    else if (/price for a transfer/i.test(l)) d.type = "transfer";
    else if ((m = /boat tour:\s*(.+?)\.?$/i.exec(l))) (d.type = "boat"), (d.prestation = m[1].trim());
    else if ((m = /an activity:\s*(.+?)\.?$/i.exec(l))) (d.type = "activity"), (d.prestation = m[1].trim());
    else if ((m = /^name:\s*(.*)$/i.exec(l))) d.nom = m[1].trim();
    else if ((m = /^from:\s*(.*)$/i.exec(l))) d.de = m[1].trim();
    else if ((m = /^to:\s*(.*)$/i.exec(l))) d.vers = m[1].trim();
    else if ((m = /^date:\s*(.*)$/i.exec(l))) (d.dateTexte = m[1].trim()), (d.date = lireDate(m[1], aujourdhui));
    else if ((m = /^pickup time:\s*(.*)$/i.exec(l))) d.heure = m[1].trim();
    else if ((m = /^adults:\s*(\d+)/i.exec(l))) d.adultes = entier(m[1]);
    else if ((m = /^children[^:]*:\s*(\d+)/i.exec(l))) d.enfants = entier(m[1]);
    else if ((m = /^babies[^:]*:\s*(\d+)/i.exec(l))) d.bebes = entier(m[1]);
    else if ((m = /^people:\s*(\d+)/i.exec(l))) d.adultes = entier(m[1]);
    else if ((m = /^hotel[^:]*:\s*(.*)$/i.exec(l))) d.hotel = m[1].trim();
    else if (/child seat needed/i.test(l)) d.siegeEnfant = true;
    else if (/baby seat needed/i.test(l)) d.siegeBebe = true;
    else if (/join-in/i.test(l)) d.mode = "join";
    else if (/^(shared|private)\b/i.test(l)) {
      d.mode = /^shared/i.test(l) ? "shared" : "private";
      d.vehicule = /speedboat/i.test(l) ? "speedboat" : /minivan/i.test(l) ? "minivan" : "";
    } else if (/^private boat/i.test(l)) d.mode = "private";
  }
  return d.type || d.de || d.vers || d.prestation ? d : null;
}

// ---- Message libre (WhatsApp, sans formulaire) ----------------------------------------------------------------------
// Un client écrit souvent à sa façon : « 4 islands tour on 12 December, 2 adults 1 child, Hotel Sunset ». On en tire ce qui se reconnaît
// sans ambiguïté. Ce qui n'est pas reconnu reste vide : rien n'est deviné, Anaïs corrige en un geste dans la fenêtre.
const MOIS_TXT = "janvier|january|jan|fevrier|february|feb|fev|mars|march|mar|avril|april|apr|avr|mai|may|juin|june|jun|juillet|july|jul|juil|aout|august|aug|septembre|september|sept|sep|octobre|october|oct|novembre|november|nov|decembre|december|dec";
const NUM_MOIS = { jan: 1, fev: 2, feb: 2, mar: 3, avr: 4, apr: 4, mai: 5, may: 5, jui: 6, aou: 8, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const numeroMois = (t) => (t === "juin" || t === "june" || t === "jun" ? 6 : t === "juillet" || t === "july" || t === "jul" || t === "juil" ? 7 : NUM_MOIS[t.slice(0, 3)]);
const sansAcc = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const TELEPHONE = /(?:\+|00)?\d[\d\s().-]{7,}\d/g;

const dateValide = (annee, mois, jour) => {
  const d = new Date(`${iso(annee, mois, jour)}T00:00:00Z`);
  return d.getUTCFullYear() === annee && d.getUTCMonth() + 1 === mois && d.getUTCDate() === jour;
};
const avecAnnee = (jour, mois, anneeTxt, aujourdhui) => {
  let annee = anneeTxt ? (anneeTxt.length === 2 ? 2000 + Number(anneeTxt) : Number(anneeTxt)) : Number(aujourdhui.slice(0, 4));
  if (!dateValide(annee, mois, jour)) return "";
  let r = iso(annee, mois, jour);
  if (!anneeTxt && r < jourPlus(aujourdhui, -7)) r = dateValide(annee + 1, mois, jour) ? iso(annee + 1, mois, jour) : "";
  return r;
};

// Date citée dans une phrase : « 12 December », « December 12th », « le 3 janvier », « demain », « 20/12 ». Vide si rien de sûr.
export function lireDateLibre(texte, aujourdhui, reference = "") {
  const t = sansAcc(nettoyerTelephone(texte)).replace(TELEPHONE, " ");
  if (/\bapres[- ]?demain\b|day after tomorrow/.test(t)) return jourPlus(aujourdhui, 2);
  if (/\bdemain\b|\btomorrow\b/.test(t)) return jourPlus(aujourdhui, 1);
  if (/\baujourd'?hui\b|\btoday\b|\bce soir\b|\btonight\b/.test(t)) return aujourdhui;
  const TROP_AMBIGU = /^(?:be|have|not|i|we|you|get|also|take|do|like|help|come)\b/;
  let m;
  const a = new RegExp(`(\\d{1,2})(?:st|nd|rd|th|er)?\\s*(?:of\\s+|de\\s+)?(${MOIS_TXT})\\b(?:\\.?\\s*,?\\s*(20\\d\\d))?`, "g");
  while ((m = a.exec(t))) {
    if (m[2] === "may" && TROP_AMBIGU.test(t.slice(m.index + m[0].length).trim())) continue;
    const r = avecAnnee(Number(m[1]), numeroMois(m[2]), m[3], aujourdhui);
    if (r) return r;
  }
  const b = new RegExp(`\\b(${MOIS_TXT})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:\\s*,?\\s*(20\\d\\d))?`, "g");
  while ((m = b.exec(t))) {
    const r = avecAnnee(Number(m[2]), numeroMois(m[1]), m[3], aujourdhui);
    if (r) return r;
  }
  const c = /(?<![\d/])(\d{1,2})\/(\d{1,2})(?:\/(20\d\d|\d\d))?(?![\d/])/g;
  while ((m = c.exec(t))) {
    const r = avecAnnee(Number(m[1]), Number(m[2]), m[3], aujourdhui);
    if (r) return r;
  }
  // « the 22nd », « le 1er » : le jour seul prend le mois de la date citée avant (`reference`), jamais un mois deviné.
  if (reference) {
    const o = /\b(?:the\s+|le\s+)?(\d{1,2})(?:st|nd|rd|th|er)\b/.exec(t);
    if (o && dateValide(Number(reference.slice(0, 4)), Number(reference.slice(5, 7)), Number(o[1]))) return iso(Number(reference.slice(0, 4)), Number(reference.slice(5, 7)), Number(o[1]));
  }
  return "";
}

const NOMBRES = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, sept: 7, huit: 8, neuf: 9, dix: 10 };
const UNITES_PERSONNES = "adults?|adultes?|children|child|kids?|enfants?|babies|baby|bebes?|infants?|people|persons?|personnes?|pax|ppl|guests?";
const chiffresPourMots = (t) => t.replace(new RegExp(`\\b(${Object.keys(NOMBRES).join("|")})\\s+(?=(?:${UNITES_PERSONNES})\\b)`, "g"), (_, w) => `${NOMBRES[w]} `);

const MAJ = "A-ZÀ-ÖØ-Ý";
const MOT_NOM = `[${MAJ}][\\p{L}'’-]+`;
// Mots qui ouvrent une phrase avec une majuscule sans faire partie d'un nom d'hôtel (« Pickup Lanta Sand Resort », « The Sea Breeze Bungalows »).
const DEBUTS_PHRASE = /^(?:hi|hello|hey|dear|we|our|my|the|at|from|in|to|near|pickup|pick|staying|stay|please|also|and|then|bonjour|nous|notre|le|la|au|chez|dans)$/i;
// Les mots du lieu de base de l'entreprise (reglerLieuBase) ne font pas non plus un nom d'hôtel (GE-2).
const NON_NOMS_FIXES = /^(merci|thanks?|thank|hello|hi|hey|bonjour|bonsoir|salut|cordialement|regards|best|cheers|hotel|hôtel|resort|villa|bungalow)\b/i;
const NON_NOMS = { test: (x) => NON_NOMS_FIXES.test(x) || motDeBase(sansAcc(String(x).trim()).split(/[\s,.!?]+/)[0] || "") };

// Heure citée dans une phrase : « 9am », « 9 am », « 9.30am », « 9:30 pm », « 21h », « 21h30 », « 14:45 ». Un nombre sans marqueur (« at 9 », « 22.11 »,
// « 10 adults », une date) n'est jamais une heure.
export function lireHeureLibre(texte) {
  const t = sansAcc(nettoyerTelephone(texte)).replace(TELEPHONE, " ").replace(/\b20\d\d-\d{2}-\d{2}\b/g, " ");
  const deux = (n) => String(n).padStart(2, "0");
  let m = /(?<![\d.:/])(\d{1,2})(?:[:.h]([0-5]\d))?\s*(am|pm|a\.m\.|p\.m\.)(?![a-z])/.exec(t);
  if (m) {
    let h = Number(m[1]);
    if (h < 1 || h > 12) return "";
    const pm = m[3].startsWith("p");
    h = pm ? (h === 12 ? 12 : h + 12) : h === 12 ? 0 : h;
    return `${deux(h)}:${m[2] || "00"}`;
  }
  m = /(?<![\d.:/])([01]?\d|2[0-3])\s*h\s*([0-5]\d)?(?![a-z\d])/.exec(t);
  // « 2h » seul est plus souvent une durée qu'une heure : sans minutes, à partir de 5 h.
  if (m && (m[2] || Number(m[1]) >= 5)) return `${deux(m[1])}:${m[2] || "00"}`;
  m = /(?<![\d.:/])([01]?\d|2[0-3]):([0-5]\d)(?!\d)/.exec(t);
  return m ? `${deux(m[1])}:${m[2]}` : "";
}

// ---- Les sièges enfant ou bébé d'un texte libre (01.12.2026) ----------------------------------------------------------------------------
// Un siège n'est jamais une personne : « 2 adults, 2 children, 1 baby seat » ajoutait un bébé au groupe, et « 1 child seat » comptait un
// enfant. Les sièges sont lus et retirés du texte avant de compter les gens.
const SIEGE_BEBE = "(?:baby|infant)(?:['’]?s)?[\\s-]*(?:car[\\s-]*)?seats?|car[\\s-]*seats?(?=\\s+for\\s+(?:(?:a|the|our|my|1|one)\\s+)?(?:baby|infant)\\b)|sieges?(?:[\\s-]*auto)?(?:\\s+pour)?(?:\\s+(?:le|un|notre))?[\\s-]*bebes?";
const SIEGE_ENFANT = "(?:child(?:ren)?|kids?|toddler)(?:['’]?s['’]?)?[\\s-]*(?:car[\\s-]*)?seats?|car[\\s-]*seats?|boosters?(?:[\\s-]*seats?)?|sieges?(?:[\\s-]*auto)?(?:\\s+pour)?(?:\\s+(?:le|un|notre))?[\\s-]*enfants?|sieges?[\\s-]*autos?|rehausseurs?";
const SIEGE_REFUS = "no need (?:for|of)|(?:don['’]?t|do not|doesn['’]?t|does not) need|pas (?:besoin )?(?:de|d['’])|no|without|sans|aucun";
const SIEGE_NOMBRE = `\\d{1,2}|a|an|${Object.keys(NOMBRES).join("|")}`;
// Le nombre écrit après (« Child seats: 2 », « baby seat x2 »), jamais celui d'une heure, d'une durée ni de personnes (« baby seat: 2 adults »).
const SIEGE_APRES = `(\\d{1,2})(?![\\d:.h/])(?!\\s*(?:${UNITES_PERSONNES}|days?|nights?|jours?|nuits?)\\b)`;
// Le nombre écrit avant reste sur sa ligne et n'est pas celui du libellé précédent (« Child seats: 2 Baby seats: 1 »).
const SIEGE_PAS_APRES_LIBELLE = `(?<!\\b(?:seats?|${UNITES_PERSONNES})[^\\S\\n]*:[^\\S\\n]*)`;
// Une liste « child seat 2 baby seat 1 » : quand le premier siège n'a pas de nombre devant, chaque nombre suit son siège.
const SIEGE_PAIRE = `(?:${SIEGE_BEBE}|${SIEGE_ENFANT})[^\\S\\n]+\\d{1,2}(?![\\d:.h/])`;
const SIEGE_LISTE = `(?<!(?:\\d|\\ba|\\ban|\\bun|\\bune)[^\\S\\n]*(?:x[^\\S\\n]*)?)\\b(?:${SIEGE_PAIRE})(?:[^\\S\\n]+(?:${SIEGE_PAIRE}))+`;
const listeDeSieges = (t) => t.replace(new RegExp(SIEGE_LISTE, "g"), (liste) => liste.replace(new RegExp(`(${SIEGE_BEBE}|${SIEGE_ENFANT})[^\\S\\n]+(\\d{1,2})`, "g"), "$1: $2,"));
// `t` : le texte sans accents, en minuscules. Rend { enfant, bebe, reste } ; `reste` est le texte sans les sièges. La même demande répétée
// (« 2 child seats… so 2 child seats ») compte une fois, deux mots différents s'additionnent (« 1 child seat and 1 booster »).
function lireSieges(t) {
  let reste = listeDeSieges(t);
  const lire = (phrase) => {
    const re = new RegExp(`(?:\\b(${SIEGE_REFUS})\\s+(?:(?:a|an|any|the)\\s+)?)?(?:${SIEGE_PAS_APRES_LIBELLE}\\b(${SIEGE_NOMBRE})(?:[^\\S\\n]*x[^\\S\\n]*|[^\\S\\n]+))?\\b(${phrase})(?![a-z])(\\s*(?::\\s*(?:no|none)\\b|(?:(?:is|are)\\s+)?not\\s+(?:needed|required)))?(?:[^\\S\\n]*(?::|x)[^\\S\\n]*${SIEGE_APRES})?`, "g");
    const nombres = new Map();
    let sansNombre = false;
    reste = reste.replace(re, (tout, refus, avant, mot, refusApres, apres, debut, texte) => {
      // « No baby seat? We need one » : une question, pas un refus.
      const question = /^\s*\?/.test(texte.slice(debut + tout.length));
      if ((refus && !question) || refusApres) return " , ";
      const n = avant === undefined ? apres : avant;
      const v = n === undefined ? 0 : /^\d/.test(n) ? Number(n) : n === "a" || n === "an" ? 1 : NOMBRES[n];
      const cle = mot.replace(/s\b/g, "").replace(/[\s'’-]/g, "");
      if (n === undefined) sansNombre = true;
      else nombres.set(cle, Math.max(v, nombres.get(cle) || 0));
      return " , ";
    });
    return nombres.size ? [...nombres.values()].reduce((a, b) => a + b, 0) : sansNombre ? 1 : 0;
  };
  // Les sièges bébé d'abord : « baby car seat » contient « car seat ».
  const bebe = lire(SIEGE_BEBE);
  const enfant = lire(SIEGE_ENFANT);
  return { enfant, bebe, reste };
}

// Adultes, enfants et bébés d'une phrase : « 2 adults », « 1 child », « 4 personnes dont 2 enfants », « for 3 ». Zéro quand la phrase n'en dit rien.
export function lirePersonnes(brut) {
  const { adultes, enfants, bebes } = personnesDetail(brut);
  return { adultes, enfants, bebes };
}
// `total` : le nombre de personnes quand la phrase ne donne qu'un total (« for 3 », « 3 people »), sans dire combien d'adultes.
function personnesDetail(brut) {
  const t = chiffresPourMots(lireSieges(sansAcc(brut)).reste);
  const nb = (re) => { const x = re.exec(t); return x ? Number(x[1]) : 0; };
  const enfants = nb(/(\d{1,2})\s*(?:children|child|kids?|enfants?)\b/);
  const bebes = nb(/(\d{1,2})\s*(?:babies|baby|bebes?|infants?)\b/);
  let adultes = nb(/(\d{1,2})\s*(?:adults?|adultes?)\b/);
  const total = nb(/(\d{1,2})\s*(?:people|persons?|personnes?|pax|ppl|guests?|voyageurs?)\b/);
  const apresMois = `(?!\\d|\\s*(?:st|nd|rd|th|er)?\\s*(?:${MOIS_TXT})\\b|\\s*[/:h]\\d?)`;
  const pour = nb(new RegExp(`(?:\\bfor|\\bpour|we are|we're|nous sommes|on est|party of|group of|groupe de)\\s+(\\d{1,2})\\b${apresMois}`));
  const nousSommes = nb(/(\d{1,2})\s+of us\b/);
  let seulTotal = 0;
  if (!adultes) {
    const base = total || pour || nousSommes;
    const dont = /(?:dont|including|of whom|of which|whom)\s+\d/.test(t);
    adultes = base ? (dont && enfants < base ? base - enfants : base) : 0;
    if (base && !enfants && !bebes) seulTotal = base;
  }
  return { adultes, enfants, bebes, total: seulTotal };
}

// « Koh Lanta Old Town », « Long Beach », « Saladan Market » après « pick up from » : un lieu de prise en charge, pas un hôtel. Sans mot d'hébergement,
// un nom qui commence par Koh ou Lanta ou qui nomme un quartier reste hors du champ Hôtel (et reste dans la phrase, qui garde le sens du trajet).
const MOTS_QUARTIER = /\b(?:old town|town|village|market|beach|bay|centre|center|viewpoint|night market|walking street)\b/i;
function lieuSansHebergement(nom, motsHebergement) {
  if (new RegExp(`\\b(?:${motsHebergement})\\b`, "i").test(nom)) return false;
  const premier = sansAcc(nom).split(/\s+/)[0];
  return motDeBase(premier) || MOTS_QUARTIER.test(nom);
}

// Mode et véhicule cités dans une phrase (« private », « join-in », « taxi », « speedboat »).
function modeEtVehicule(brut) {
  const t = sansAcc(brut);
  const out = { vehicule: "", mode: "" };
  if (/speed ?boat/.test(t)) out.vehicule = "speedboat";
  else if (/\bferry\b/.test(t)) out.vehicule = "ferry";
  else if (/minivan|mini van|minibus|\bvan\b|\btaxi\b/.test(t)) out.vehicule = "minivan";
  if (/\bprivate\b|\bprive\b|\bprivatif/.test(t)) out.mode = "private";
  else if (/join[- ]?in|collectif|shared|partage|group tour/.test(t)) out.mode = "join";
  return out;
}

export function lireLibre(texte, aujourdhui) {
  const brut = String(texte || "").trim();
  if (!brut) return null;
  const t = chiffresPourMots(sansAcc(brut));
  const d = { libre: true, marque: "", type: "", nom: "", prestation: "", de: "", vers: "", date: lireDateLibre(brut, aujourdhui), dateTexte: "", heure: "", adultes: 0, enfants: 0, bebes: 0, vehicule: "", mode: "", siegeEnfant: false, siegeBebe: false, hotel: "", telephone: "" };

  // Téléphone : une suite de 8 à 15 chiffres qui n'est pas une date. Le texte passe d'abord par nettoyerTelephone, comme tout numéro : un
  // numéro copié d'un iPhone (trait d'union insécable U+2011, marques de sens) ne s'arrête plus au premier tiret (relecture de la PR 356).
  for (const m of nettoyerTelephone(brut).matchAll(TELEPHONE)) {
    const n = m[0].replace(/\D/g, "").length;
    if (n >= 8 && n <= 15 && !/\d{4}-\d{2}-\d{2}/.test(m[0]) && (/^(\+|00|0)/.test(m[0].trim()) || n >= 9)) {
      d.telephone = m[0].trim().replace(/[\s.-]+$/, "");
      break;
    }
  }

  // Personnes : « 2 adults », « 1 child », « 4 personnes dont 2 enfants », « for 3 ».
  Object.assign(d, lirePersonnes(brut));
  const sieges = lireSieges(sansAcc(brut));
  d.siegeEnfant = sieges.enfant > 0;
  d.siegeBebe = sieges.bebe > 0;
  if (sieges.enfant) d.sieges = sieges.enfant;
  if (sieges.bebe) d.siegesBebe = sieges.bebe;

  d.heure = lireHeureLibre(brut);
  Object.assign(d, modeEtVehicule(brut));

  // Hôtel : un mot-clé d'hébergement suivi d'un nom propre, ou « staying at » suivi d'un nom propre.
  // Espaces et tabulations seulement : un nom ou un hôtel s'arrête à la fin de sa ligne (`\\s` avalait le retour à la ligne et le mot de la ligne suivante).
  const cap = `${MOT_NOM}(?:[ \\t]+${MOT_NOM})*`;
  const suite = `(?:,[ \\t]*${cap})?`;
  const capEn = new RegExp(cap, "uy");
  // Lecture après un mot d'introduction (casse libre), le nom propre lui-même doit avoir ses majuscules.
  const apres = (intro) => {
    for (const m of brut.matchAll(intro)) {
      capEn.lastIndex = m.index + m[0].length;
      const x = capEn.exec(brut);
      if (x) return { texte: x[0], debut: m.index };
    }
    return null;
  };
  const MOT_HEBERGEMENT = "hotel|hôtel|resort|bungalows?|villa|guest ?house|homestay|lodge|hostel|apartments?";
  const mot = apres(new RegExp(`\\b(?:${MOT_HEBERGEMENT})[ \\t]+(?=[${MAJ}])`, "giu"));
  let hote = "";
  if (mot) {
    const debut = mot.debut;
    const reste = new RegExp(`${cap}${suite}`, "uy");
    const motTxt = /^\S+\s+/.exec(brut.slice(debut))[0];
    reste.lastIndex = debut + motTxt.length;
    const x = reste.exec(brut);
    hote = x ? `${motTxt}${x[0]}`.trim() : "";
  }
  if (!hote) {
    const h2 = apres(/(?:staying|stay|stayed|logeons|loge|hébergés?|hebergés?)[ \t]+(?:at|in|à|au|chez|dans)[ \t]+(?:the[ \t]+|l['’][ \t]*|le[ \t]+|la[ \t]+)?/giu);
    if (h2) {
      const reste = new RegExp(`${cap}${suite}`, "uy");
      const fin = /(?:staying|stay|stayed|logeons|loge|hébergés?|hebergés?)[ \t]+(?:at|in|à|au|chez|dans)[ \t]+(?:the[ \t]+|l['’][ \t]*|le[ \t]+|la[ \t]+)?/giu;
      fin.lastIndex = h2.debut;
      const mm = fin.exec(brut);
      reste.lastIndex = mm.index + mm[0].length;
      const x = reste.exec(brut);
      hote = x ? x[0].trim() : "";
    }
  }
  // « Hotel: Sunset Resort, Klong Dao » : tout le reste de la ligne (jusqu'à un point suivi d'une phrase).
  if (!hote) {
    const c = /\bh[oô]tel[ \t]*:[ \t]*([^\n]+?)(?=\.[ \t]+\S|\.[ \t]*$|\n|$)/iu.exec(brut);
    if (c) hote = c[1].trim().replace(/\.$/, "");
  }
  // « pickup at Lanta Sand Resort », « pick us up from Pimalai » : le nom propre qui suit. Un aéroport, un embarcadère ou Koh Lanta n'est pas un hôtel.
  if (!hote) {
    for (const m of brut.matchAll(/\bpick(?:[- ]?up|[ \t]+(?:me|us)[ \t]+up)[ \t]+(?:at|from)[ \t]+(?:the[ \t]+)?/giu)) {
      capEn.lastIndex = m.index + m[0].length;
      const x = capEn.exec(brut);
      if (x && !BOUT_SANS_HOTEL.test(x[0]) && !estMaison(x[0]) && !lieuSansHebergement(x[0], MOT_HEBERGEMENT)) { hote = x[0].trim(); break; }
    }
  }
  // « Lanta Sand Resort », « Sea Breeze Bungalows » : des noms propres suivis du mot-clé. Les mots d'une phrase (« We », « Pickup ») ne font pas partie du nom.
  if (!hote) {
    const re = new RegExp(`((?:${MOT_NOM}[ \\t]+){1,4})(?:Resort|Hotel|Bungalows?|Villas?|Lodge|Guest ?house|Hostel|Homestay|Residence)(?:[ \\t]*&[ \\t]*Spa)?(?![\\p{L}])`, "gu");
    for (const m of brut.matchAll(re)) {
      const mots1 = m[1].trim().split(/[ \t]+/);
      while (mots1.length && (DEBUTS_PHRASE.test(mots1[0]) || /['’]/.test(mots1[0]))) mots1.shift();
      if (!mots1.length) continue;
      const nom = `${mots1.join(" ")} ${m[0].slice(m[1].length)}`;
      if (!estMaison(nom)) { hote = nom; break; }
    }
  }
  // « hotel sunset » écrit en minuscules : le mot-clé et au plus quatre mots, jusqu'à un mot de liaison, un chiffre ou une ponctuation.
  if (!hote) {
    const STOP = new Set(["on", "for", "from", "and", "the", "with", "at", "to", "please", "tomorrow", "demain", "le", "la", "les", "pour", "du", "de", "et", "avec", "dans", "since", "until", "till", "we", "i", "nous", "je", "is", "est", "are", "pickup", "pick", "pick-up", "transfer", "transfers", "near", "nearby", "close", "proche", "navette", "ramassage", "tour", "trip", "booking", "reservation", "address", "adresse", "room", "chambre"]);
    const k = new RegExp(`\\b(?:${MOT_HEBERGEMENT})[ \\t]+((?:[\\p{L}'’-]+[ \\t]*){1,5})`, "iu").exec(brut);
    if (k) {
      const mots4 = [];
      for (const w of k[1].trim().split(/[ \t]+/)) {
        if (STOP.has(w.toLowerCase()) || mots4.length >= 4) break;
        mots4.push(w);
      }
      if (mots4.length) hote = `${/^\S+/.exec(k[0])[0]} ${mots4.join(" ")}`;
    }
  }
  d.hotel = hote;

  // Nom : « my name is Sophie Martin », « je suis Marc », sinon une signature en fin de message.
  const n1 = apres(/(?:my name is|i am|i'm|je m['’]appelle|je suis|this is|c['’]est|name:)[ \t]+/giu);
  if (n1 && !NON_NOMS.test(n1.texte)) d.nom = n1.texte.trim();
  else {
    // Signature : après une formule de politesse, ou seule sur sa ligne ou après un point. Le téléphone en fin de message ne compte pas.
    const sansTel = d.telephone ? brut.split(d.telephone).join(" ").trim() : brut;
    const politesse = new RegExp(`(?:merci|thanks?|thank you|cordialement|regards|best regards|best wishes|best|cheers|bien à vous|salutations)\\s*[,.!]?\\s+(${cap})\\s*$`, "iu");
    const m = politesse.exec(sansTel);
    const fin = m ? m[1] : sansTel.split(/[\n.!?]\s*/).map((x) => x.trim()).filter(Boolean).pop() || "";
    if (new RegExp(`^${cap}$`, "u").test(fin) && fin.split(/\s+/).length <= 3 && !NON_NOMS.test(fin)) d.nom = fin;
  }

  const reconnu = d.date || d.adultes || d.enfants || d.telephone || d.hotel || d.nom;
  if (!reconnu && brut.split(/\s+/).length < 4) return null;
  return d;
}

// Lecture d'un message : le formulaire des sites d'abord (lecture exacte), sinon le message libre.
// Un message qui porte la référence d'une page du carnet (« Ref: AON-… », « Réf : SAM-… », table REFS_CARNET) se lit comme une demande de cette page : la sortie et l'option se retrouvent
// par leur nom dans le message (carnet-colle.mjs), `d.carnet` les porte, les âges sont réglés comme pour une demande du site (enfant plus âgé que le barème = adulte), et le seuil de groupe
// et les extras suivent. Sans cette référence, ou avec un nom de sortie inconnu, rien ne change. `detecterCarnet: false` pour une demande du site, dont le contexte exact est déjà connu.
export function lireMessage(texte, aujourdhui, { detecterCarnet = true, demande = null } = {}) {
  const c = detecterCarnet ? carnetDuMessage(texte, { demande }) : null;
  const lu = lireDemande(c ? c.texte : texte, aujourdhui) || lireLibre(texte, aujourdhui);
  const d = lu && c ? ajusterAgesCarnet({ ...lu, carnet: c.carnet }) : lu;
  // Hors formulaire du site (lireSite a déjà son Pickup et son Drop-off) : les lignes étiquetées du message, recopiées (lireLieuxEtiquetes),
  // et les trajets écrits en texte libre, seulement proposés à Nani (lireTrajetsLibres).
  if (d && !d.site) {
    d.sens = lireLieuxEtiquetes(texte);
    d.trajetsLus = lireTrajetsLibres(texte);
  }
  return d;
}

// ---- Le pickup et le drop-off écrits dans un message (relecture de la PR 335) -----------------------------------------------------
// Deux lectures. Les lignes étiquetées (« Pickup: », « Drop-off: », « From: », « To: », « Prise en charge : », « Dépose : ») sont fiables :
// elles se recopient telles quelles (sansLien). Le texte libre (« taxi from X to Y », « X → Y », « pick us up at X ») ne remplit jamais un
// champ : la fiche le propose sous le champ vide, et seul le clic de Nani sur « Utiliser » le pose. « I'm from Germany and want to go to
// Ao Nang » ne doit rien proposer du tout.
const ESP = "[ \\t]+";
// Ce qui suit un lieu et n'en fait plus partie : une ponctuation, une date, une heure, le nombre de personnes, une formule.
const FIN_LIEU = `(?=$|[.,;!?\\n]|${ESP}(?:(?:on|for|tomorrow|today|tonight|next|this|with|please|by|and|around|then|le|pour|avec|demain|ce|cet|cette|et|puis|svp|merci|thanks?)\\b|(?:at|vers|à|a)[ \\t]+\\d)|${ESP}\\d{1,2}[ \\t]*(?:adults?|adultes?|pax|people|persons?|personnes?)\\b)`;
// Un bout seul (« from … ») s'arrête aussi devant « to » : « from the airport to our hotel » ne donne pas « the airport to our hotel ».
const FIN_BOUT = `(?=${ESP}(?:(?:to|vers)\\b|→|->)|${FIN_LIEU.slice(3)}`;
const LIEU = "([^\\n.,;!?]+?)";
// Un mot de course : « taxi from », « transfer to ». « go » et « going » n'en sont pas (« we want to go to the Old Town »).
const MOTS_COURSE = "taxi|cab|transfer|transfert|ride|car|minivan|van|course|navette|trajet|voiture|speedboat|boat|bateau";
// Début de phrase : début du texte ou d'une ligne, après une ponctuation de fin, ou après un deux-points.
const DEBUT = "(?:^|[\\n.!?:]|[\\n.!?:][ \\t]*(?:hi|hello|hey|bonjour|salut)?[ \\t,]*)";
// Un bout qui ne nomme aucun lieu : il ne se propose pas (« our hotel » n'est pas une adresse de dépose).
const LIEU_VAGUE = /^(?:(?:our|my|your|the|this|that|notre|mon|ma|votre|l['’]|le|la|cet|cette)[ \t]*)?(?:hotel|hôtel|hotels|resort|villa|place|accommodation|room|house|home|airport|aéroport|aeroport|pier|port|jetty|harbou?r|embarcad[èe]re|station|gare|terminal|beach|plage)?$|^(?:here|there|ici|là|la|chez nous)$/iu;
// Un verbe ou un pronom dans le bout : ce n'est pas un lieu (« Germany and want », « you »).
const PAS_UN_LIEU = /(?:^|[\s'’])(?:i|i'm|i’m|im|we|we're|you|your|he|she|they|them|us|me|my|our|it|want|wants|wanted|need|needs|go|goes|going|went|come|coming|like|would|could|can|will|shall|should|hear|hearing|looking|forward|book|booking|is|are|am|was|were|be|been|have|has|had|do|does|get|take|stay|staying|arrive|arrives|je|nous|vous|on|veux|voulons|voudrions|aller|allons|sommes|suis|est)(?=$|[\s'’])/iu;
function nettoyerLieu(x, { libre = false } = {}) {
  let t = sansLien(x).replace(new RegExp(`^(?:(?:private|shared|priv[ée]e?)${ESP})?(?:${MOTS_COURSE})(?:${ESP}|$)`, "iu"), "").replace(/^(?:the|a)[ \t]+(?=\p{Lu})/u, "").replace(/[ \t]*(?:please|svp|s'il vous plaît|stp)$/iu, "").replace(/[ \t:–-]+$/u, "").trim();
  if (!t || LIEU_VAGUE.test(t) || /^\d/.test(t) || lireHeureLibre(t) || lireDateLibre(t, "2026-01-01")) return "";
  if (libre && PAS_UN_LIEU.test(t)) return "";
  return t;
}

// La valeur d'une ligne étiquetée : coupée à la virgule (« Resort Exemple, room 12 » → « Resort Exemple »), sans lien. Écartée si elle porte
// une adresse e-mail (« John Smith <john@…> ») ou un verbe ou un pronom (« Germany and want »).
function valeurEtiquetee(v) {
  const t = sansLien(v).split(",")[0];
  if (/[@＠]/.test(t)) return "";
  return nettoyerLieu(t, { libre: true });
}
// Les lignes étiquetées sûres, recopiées sans clic : « Pickup: », « Pick-up: », « Pick-up location: », « Drop-off: », « Dropoff: »,
// « Prise en charge : », « Dépose : ». Rend { pickup, dropoff }, vide quand le message n'a pas la ligne.
const ETIQUETTE_PICKUP = /^[ \t]*(?:pick[- ]?up(?:[ \t]+(?:location|place|point|address))?|(?:lieu de )?prise en charge)[ \t]*:[ \t]*(.+)$/iu;
const ETIQUETTE_DROPOFF = /^[ \t]*(?:drop[- ]?off(?:[ \t]+(?:location|place|point|address))?|(?:lieu de )?d[ée]pose)[ \t]*:[ \t]*(.+)$/iu;
export function lireLieuxEtiquetes(texte) {
  const out = { pickup: "", dropoff: "" };
  for (const l of String(texte || "").split(/\r?\n/)) {
    let m;
    if ((m = ETIQUETTE_PICKUP.exec(l))) out.pickup = out.pickup || valeurEtiquetee(m[1]);
    else if ((m = ETIQUETTE_DROPOFF.exec(l))) out.dropoff = out.dropoff || valeurEtiquetee(m[1]);
  }
  return out;
}

// « From: », « To: », « Départ : », « Destination: » : trop souvent autre chose qu'un lieu (en-tête d'un e-mail transféré, signature,
// « Destination: Thailand holiday »). Ils ne remplissent rien : ils font un trajet proposé (« Utiliser »). Un « From: » ou un « To: » dans un
// bloc d'en-têtes (des lignes qui se suivent avec « Subject: », « Date: » ou « Sent: ») est ignoré. Rend { pickup, dropoff, debut } ou null.
function trajetDesEtiquettes(texte) {
  const lignes = String(texte || "").split(/\r?\n/);
  // Les blocs de lignes qui se suivent sans ligne vide : un bloc avec Subject, Date ou Sent est un en-tête d'e-mail.
  const enTete = new Set();
  let debutBloc = 0;
  for (let i = 0; i <= lignes.length; i++) {
    if (i === lignes.length || !lignes[i].trim()) {
      const bloc = lignes.slice(debutBloc, i);
      if (bloc.some((l) => /^[ \t]*(?:subject|objet|date|sent|envoyé)[ \t]*:/iu.test(l))) for (let k = debutBloc; k < i; k++) enTete.add(k);
      debutBloc = i + 1;
    }
  }
  const t = { pickup: "", dropoff: "", debut: -1 };
  let position = 0;
  lignes.forEach((l, i) => {
    let m;
    const depart = /^[ \t]*(from|d[ée]part)[ \t]*:[ \t]*(.+)$/iu.exec(l);
    const arrivee = !depart && /^[ \t]*(to|destination)[ \t]*:[ \t]*(.+)$/iu.exec(l);
    if ((m = depart || arrivee) && !(enTete.has(i) && /^(?:from|to)$/i.test(m[1]))) {
      const v = valeurEtiquetee(m[2]);
      if (v && depart && !t.pickup) t.pickup = v;
      if (v && arrivee && !t.dropoff) t.dropoff = v;
      if (v && t.debut < 0) t.debut = position;
    }
    position += l.length + 1;
  });
  return t.pickup || t.dropoff ? t : null;
}

// Les trajets écrits en texte libre, dans l'ordre du message : [{ pickup, dropoff }] (un bout peut manquer). Une paire « de … à … » n'est lue
// qu'après un mot de course ou en début de phrase ; un lieu qui contient un verbe ou un pronom est écarté. Sans aucune paire, les bouts seuls
// (« pick us up at … », « drop us at … », « taxi to … ») font un seul trajet.
export function lireTrajetsLibres(texte) {
  const brut = String(texte || "").replace(/(?:\bhttps?:\/\/|\bwww\.)\S+/gi, "\n");
  // Les lignes étiquetées sont lues à part : elles ne refont pas un trajet libre.
  const libre = brut.split(/\r?\n/).filter((l) => !/^[ \t]*[\p{L} -]{2,30}:[ \t]*\S/u.test(l) || /\b(?:taxi|transfer|from|to)\b.*\b(?:to|→)\b/i.test(l.split(":").slice(1).join(":"))).join("\n");
  // « … and from Lanta Sand to Krabi Airport » : le retour d'une même phrase de course.
  const AVANT = `(?:${DEBUT}[ \\t]*|\\b(?:${MOTS_COURSE}|and|et|then|puis)\\b[ \\t]*(?:(?:priv[ée]e?|private)[ \\t]+)?)`;
  const motifs = [
    // « Taxi from Krabi Airport to Resort Exemple », « From Krabi Airport to … » en début de phrase
    new RegExp(`${AVANT}(?:from|depuis)${ESP}${LIEU}${ESP}(?:to|→|->|à|a|au|aux|vers|jusqu['’]à|jusqu['’]au)${ESP}${LIEU}${FIN_LIEU}`, "giu"),
    // « taxi de l'aéroport de Krabi à l'hôtel … »
    new RegExp(`\\b(?:${MOTS_COURSE})${ESP}(?:priv[ée]e?${ESP})?(?:de|du|des|d['’])[ \\t]*${LIEU}${ESP}(?:à|a|au|aux|vers|jusqu['’]à|jusqu['’]au)${ESP}${LIEU}${FIN_LIEU}`, "giu"),
    // « Krabi Airport → Resort Exemple »
    new RegExp(`(?:${DEBUT}|\\b(?:${MOTS_COURSE})\\b)[ \\t]*${LIEU}[ \\t]*(?:→|->)[ \\t]*${LIEU}${FIN_LIEU}`, "giu"),
    // « Taxi Krabi Airport to Resort Exemple », « Krabi Airport to Resort Exemple » en tête de ligne : deux noms propres.
    new RegExp(`(?:^|[:\\n]|\\b(?:${MOTS_COURSE})${ESP})[ \\t]*((?:\\p{Lu}[\\p{L}\\d'’()&-]*[ \\t]+){0,5}\\p{Lu}[\\p{L}\\d'’()&-]*)${ESP}to${ESP}((?:the${ESP})?(?:\\p{Lu}[\\p{L}\\d'’()&-]*)(?:[ \\t]+(?:\\p{Lu}[\\p{L}\\d'’()&-]*|de|du|of|la|le))*)${FIN_LIEU}`, "gmu"),
  ];
  const trouves = [];
  for (const re of motifs)
    for (const m of libre.matchAll(re)) {
      const pickup = nettoyerLieu(m[1], { libre: true });
      const dropoff = nettoyerLieu(m[2], { libre: true });
      // Deux motifs qui lisent la même phrase ne font qu'un trajet.
      const fin = m.index + m[0].length;
      if ((pickup || dropoff) && !trouves.some((t) => t.debut < fin && m.index < t.fin)) trouves.push({ pickup, dropoff, debut: m.index, fin });
    }
  // Les lignes « From: », « To: », « Départ : », « Destination: » : un trajet proposé de plus, à sa place dans le message.
  const etiquettes = trajetDesEtiquettes(texte);
  if (etiquettes) trouves.push({ ...etiquettes, fin: etiquettes.debut });
  if (trouves.length) return trouves.sort((a, b) => a.debut - b.debut).map(({ pickup, dropoff }) => ({ pickup, dropoff }));
  const un = { pickup: "", dropoff: "" };
  const premier = (res, { libre: l = true } = {}) => {
    for (const re of res) {
      const m = re.exec(libre);
      const v = m ? nettoyerLieu(m[1], { libre: l }) : "";
      if (v) return v;
    }
    return "";
  };
  un.pickup = premier([new RegExp(`\\bpick(?:[- ]?up|${ESP}(?:me|us|them)${ESP}up)${ESP}(?:at|from)${ESP}${LIEU}${FIN_LIEU}`, "iu"), new RegExp(`${AVANT}(?:from|depuis)${ESP}${LIEU}${FIN_BOUT}`, "iu")]);
  un.dropoff = premier([new RegExp(`\\bdrop(?:[- ]?off)?(?:${ESP}(?:me|us|them)(?:${ESP}off)?)?${ESP}(?:at|in)${ESP}${LIEU}${FIN_LIEU}`, "iu"), new RegExp(`\\b(?:${MOTS_COURSE})${ESP}(?:back${ESP})?to${ESP}${LIEU}${FIN_LIEU}`, "iu"), new RegExp(`${DEBUT}[ \\t]*to${ESP}${LIEU}${FIN_LIEU}`, "iu")]);
  return un.pickup || un.dropoff ? [un] : [];
}

// Le lieu de base de l'entreprise (réglage assistant_voix.lieu, lot L7, GE-1) est le point de départ implicite d'un transfert (« un taxi vers
// l'aéroport ») : ses mots ne sont pas exigés dans la phrase. Posé par etat.mjs à chaque changement d'entreprise (reglerLieuBase) ; sans
// lieu réglé, aucun bout n'est sous-entendu. « Koh » et « Ko » s'écrivent l'un pour l'autre.
let MAISON = new Set();
export function reglerLieuBase(lieu) {
  const m = mots(String(lieu || "").replace(/\s*\([^)]*\)\s*$/, ""));
  MAISON = new Set(m.some((w) => w === "koh" || w === "ko") ? [...m, "koh", "ko"] : m);
  reglerIleBase(lieu);
}
const motDeBase = (w) => MAISON.has(w);
const estMaison = (lieu) => mots(lieu).length > 0 && mots(lieu).every((w) => MAISON.has(w));
const recouvrementSansMaison = (lib, texte) => {
  const utiles = mots(lib).filter((w) => !MAISON.has(w));
  if (!utiles.length || utiles.length === mots(lib).length) return 0;
  return recouvrement(utiles.join(" "), texte);
};

// Un lieu se reconnaît à ses mots distinctifs : « Koh » seul ne fait pas trouver Koh Lipe dans « from Koh Lanta ».
const motsLieu = (lieu) => {
  const m = mots(lieu);
  const utiles = m.filter((w) => w !== "koh" && w !== "ko");
  return utiles.length ? utiles : m;
};
const memeMot = (x, m) => x === m || (x.length > 3 && m.length > 3 && (x.startsWith(m) || m.startsWith(x)));
const lieuCite = (lieu, texte) => {
  const a = motsLieu(lieu);
  if (!a.length) return false;
  const t = mots(texte);
  return a.filter((m) => t.some((x) => memeMot(x, m))).length / a.length >= 0.5;
};
// Deux bouts d'un tarif de transfert : « Krabi Airport → Koh Lanta », « Koh Lanta to Phuket Airport ». Null si le libellé n'est pas un trajet.
const boutsLibelle = (lib) => {
  const b = String(lib || "").split(/\s*(?:→|->|\bto\b|\bvers\b)\s*/i).map((x) => x.trim()).filter(Boolean);
  return b.length === 2 ? { de: b[0], vers: b[1] } : null;
};
// Chaque bout est cité dans la phrase, ou, quand la phrase cite l'autre, sous-entendu (Koh Lanta) ou cité ailleurs dans le message.
const boutsCites = (de, vers, texte, contexte) => {
  const cDe = lieuCite(de, texte);
  const cVers = lieuCite(vers, texte);
  const ok = (cite, lieu, autre) => cite || (!!contexte && autre && (estMaison(lieu) || lieuCite(lieu, contexte)));
  return { ok: ok(cDe, de, cVers) && ok(cVers, vers, cDe), lesDeux: cDe && cVers };
};

// Sens d'un trajet dans la phrase : « from Koh Lanta to Krabi airport » est l'inverse de Krabi Airport → Koh Lanta. « from » et « to » font foi,
// sinon l'ordre des deux lieux. Un seul bout cité : son « from » ou son « to » suffit (« taxi to Krabi Airport » est l'inverse de
// Krabi Airport → Koh Lanta). Vide quand rien ne permet de trancher.
const DEPUIS = new Set(["from", "depuis"]);
const VERS_MOTS = new Set(["to", "vers", "towards", "au"]);
const ENTRE_MOT_ET_LIEU = new Set(["the", "l", "le", "la", "les", "de", "du", "d", "of", "airport", "aeroport", "pier", "port", "jetty", "terminal", "koh", "ko"]);
export function sensTrajet(de, vers, texte) {
  const jetons = sansAccents(texte).replace(/[^a-z0-9]+/g, " ").split(" ").filter(Boolean).map((m) => SYNONYMES[m] || m);
  const position = (lieu) => {
    const cles = motsLieu(lieu);
    const i = jetons.findIndex((x) => cles.some((m) => memeMot(x, m)));
    if (i < 0) return null;
    let j = i - 1;
    while (j >= 0 && ENTRE_MOT_ET_LIEU.has(jetons[j])) j--;
    return { i, avant: j >= 0 ? jetons[j] : "" };
  };
  const a = position(de);
  const b = position(vers);
  const unSeul = (bout, depuis) => (DEPUIS.has(bout.avant) ? depuis : VERS_MOTS.has(bout.avant) ? (depuis === "direct" ? "inverse" : "direct") : "");
  if (a && !b) return unSeul(a, "direct");
  if (b && !a) return unSeul(b, "inverse");
  if (!a || !b || a.i === b.i) return "";
  const direct = DEPUIS.has(a.avant) || VERS_MOTS.has(b.avant);
  const inverse = DEPUIS.has(b.avant) || VERS_MOTS.has(a.avant);
  if (direct !== inverse) return direct ? "direct" : "inverse";
  return a.i < b.i ? "direct" : "inverse";
}

// Offres de la base citées dans un message libre : tous les mots distinctifs d'un tarif (ou les deux bouts d'un trajet) doivent apparaître.
// `contexte` : le reste du message, qui complète une phrase où un seul bout du trajet est cité (« un taxi vers l'aéroport de Phuket » : l'autre bout est l'hôtel).
export function proposerOffresLibres(d, texte, { prestations = [], trajets = [], nomPartenaire = () => "", contexte = "", partenaires = [] } = {}) {
  const pax = { adultes: d.adultes || (d.enfants ? 0 : 1), enfants: d.enfants };
  const offres = [];
  // L'hôtel et le nom du client ne désignent pas le service : « Klong Dao » dans l'adresse ne doit pas faire trouver un trajet.
  for (const x of [d.hotel, d.nom, d.telephone]) if (x) texte = texte.replace(new RegExp(`(?<![\\p{L}\\d])${x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\d])`, "gu"), " ");
  const mt = mots(texte);
  const rang = (mot) => mt.findIndex((x) => x === mot || (x.length > 3 && mot.length > 3 && (x.startsWith(mot) || mot.startsWith(x))));
  for (const t of trajets) {
    if (!proposable(t, partenaires) || (d.date && !trajetDisponible(t, d.date))) continue;
    const de = mots(t.de);
    const vers = mots(t.vers);
    let rDe = recouvrement(t.de, texte);
    let rVers = recouvrement(t.vers, texte);
    // Un bout cité dans la phrase, l'autre dans le reste du message : le trajet compte, jamais sur le seul contexte.
    if (contexte && Math.max(rDe, rVers) >= 0.5 && Math.min(rDe, rVers) < 0.5) {
      const ensemble = `${texte} ${contexte}`;
      if (rDe < 0.5) rDe = Math.max(recouvrement(t.de, ensemble), estMaison(t.de) ? 0.5 : 0);
      else rVers = Math.max(recouvrement(t.vers, ensemble), estMaison(t.vers) ? 0.5 : 0);
    }
    if (!de.length || !vers.length || Math.min(rDe, rVers) < 0.5) continue;
    // Les deux bouts par leurs mots distinctifs, et jamais dans le sens inverse de la demande (on ne réserve pas Krabi → Lanta pour Lanta → Krabi).
    const bouts = boutsCites(t.de, t.vers, texte, contexte);
    if (!bouts.ok || sensTrajet(t.de, t.vers, texte) === "inverse") continue;
    let score = Math.min(rDe, rVers);
    const iDe = Math.min(...de.map(rang).filter((i) => i >= 0), 1e9);
    const iVers = Math.min(...vers.map(rang).filter((i) => i >= 0), 1e9);
    if (iDe > iVers) score -= 0.1;
    const mode = sansAccents(t.mode);
    // « speedboat » demandé : le speedboat d'abord, le ferry reste proposé derrière (même trajet, autre bateau).
    if (d.vehicule === "speedboat") score += /speed/.test(mode) ? 0.3 : /bateau|boat|ferry/.test(mode) ? 0.1 : -0.6;
    if (d.vehicule === "ferry") score += /ferry/.test(mode) ? 0.3 : /bateau|boat/.test(mode) ? 0.1 : -0.6;
    if (d.vehicule === "minivan") score += /van|minibus|voiture|car|taxi/.test(mode) ? 0.3 : -0.6;
    if (score < 0.5) continue;
    if (d.mode === "join" && /partag|shared/.test(mode)) score += 0.1;
    if (d.mode === "private" && /priv/.test(mode)) score += 0.1;
    const { total, avertissement } = prixTrajet(t, pax);
    offres.push({ genre: "trajet", id: t.id, source: t, titre: `${t.de} → ${t.vers}${t.depart ? `, ${t.depart}` : ""}`, detail: [t.mode, nomPartenaire(t.partenaire_id)].filter(Boolean).join(" · "), total, avertissement, score });
  }
  for (const p of prestations) {
    // Les frais de parc (à payer sur place) et les tarifs enfant se rattachent à une excursion, ils ne se proposent pas seuls.
    // Une option d'un service (migration 130) non plus : elle se choisit sous son service.
    if (!proposable(p, partenaires) || p.famille === "option" || p.famille === "frais" || p.sur_place || p.unite === "ch" || p.unite === "sup" || (Array.isArray(p.option_de) && p.option_de.length)) continue;
    const groupe = sansAccents(p.groupe || p.libelle);
    let score = 0;
    let motsCommuns = 0;
    for (const lib of [p.libelle_en, p.libelle]) {
      if (!lib) continue;
      let r = recouvrement(lib, texte);
      // Une prestation de transfert dont un seul bout est dans la phrase : le reste du message complète l'autre.
      if (contexte && p.famille === "transfert" && r < 0.5) r = Math.max(r, r > 0 ? recouvrement(lib, `${texte} ${contexte}`) : 0, recouvrementSansMaison(lib, texte) >= 1 ? 0.6 : 0);
      if (r > score) {
        score = r;
        motsCommuns = Math.round(r * mots(lib).length);
      }
    }
    // Un seul mot commun ne suffit que si le tarif n'en a qu'un et qu'il est assez long pour être précis.
    if (score < 0.5 || (motsCommuns < 2 && !(mots(p.libelle_en || p.libelle).length === 1 && mots(p.libelle_en || p.libelle)[0].length >= 5))) continue;
    // Un tarif de transfert : ses deux bouts cités (Koh Lanta → Phuket Airport ne répond pas à « Koh Lanta to Krabi airport »), dans le bon sens.
    const bouts = p.famille === "transfert" ? boutsLibelle(p.libelle_en) || boutsLibelle(p.libelle) : null;
    if (bouts) {
      // Un bateau demandé (« speedboat », « ferry ») : un transfert en voiture ne répond pas, comme pour les trajets.
      if ((d.vehicule === "speedboat" || d.vehicule === "ferry") && !/speed|boat|bateau|ferry/.test(sansAccents(`${p.groupe} ${p.libelle} ${p.libelle_en}`))) continue;
      const c = boutsCites(bouts.de, bouts.vers, texte, contexte);
      if (!c.ok || sensTrajet(bouts.de, bouts.vers, texte) === "inverse") continue;
    }
    if (d.mode === "join") score += groupeJoin(groupe) ? 0.2 : -0.1;
    if (d.mode === "private") score += groupePrive(groupe) ? 0.2 : -0.1;
    offres.push({ genre: "prestation", id: p.id, source: p, titre: p.libelle_en || libelleClient(p.libelle), detail: [p.groupe, libelleUnite(p.unite, true), nomPartenaire(p.partenaire_id)].filter(Boolean).join(" · "), total: prixPrestation(p, pax), avertissement: p.sur_place ? "sur_place" : "", score });
  }
  return offres.map((o) => completerSupplement(completerEnfant(o, pax, prestations), pax, prestations)).sort((a, b) => b.score - a.score || (a.total ?? Infinity) - (b.total ?? Infinity)).slice(0, 6);
}

// ---- Plusieurs services dans un même message ------------------------------------------------------------------------------------
// « le tour des 4 îles le 20 novembre, du kayak le 22 et un taxi vers l'aéroport de Phuket le 24 à 9h » : trois services, chacun avec sa date, son
// heure et ses personnes, rattachés par la phrase où le service est cité. Rien n'est deviné : une date, une heure ou un service que la phrase ne
// donne pas reste vide, et un service que la base ne connaît pas devient une ligne « à préciser ».
const VERBES_DEMANDE = /\b(?:want|wants|would like|we'd like|i'd like|need|book|reserve|looking for|interested|price|quote|how much|souhait\w*|voudr\w*|aimer\w*|besoin|r[ée]serv\w*|cherch\w*|int[ée]ress\w*|prix|tarif|devis|combien)/i;
const COUPURES = /\s*(?:[,;]|\b(?:and|et|then|puis|plus|also|aussi)\b)\s*/i;

// Le texte sans ce qui n'est pas un service : l'hôtel, le nom et le téléphone (« Sunset » ne doit pas faire trouver un coucher de soleil).
function sansIdentite(texte, d) {
  let t = texte;
  for (const x of [d.hotel, d.nom, d.telephone]) if (x) t = t.replace(new RegExp(`(?<![\\p{L}\\d])${x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\d])`, "gu"), " ");
  return t.replace(/\bh[oô]tel[ \t]*:?/giu, " ");
}

// « and again on 25 november », « et encore le 25 » : un fragment sans autre mot que sa date et un « encore » demande le même service à une autre date.
// « 1 child (8 years) on 20 November », « with 2 kids aged 5 and 7 » : un fragment qui ne dit que des personnes, des âges ou une date complète le service
// d'avant. Un fragment daté qui nomme autre chose (« paragliding on 21 november ») est un service que la base ne connaît pas.
const MARQUES_REPETITION = /\b(?:again|also|same|once more|encore|aussi|de nouveau|idem|pareil|egalement)\b/i;
const MOTS_COMPLEMENT = new RegExp(`\\b(?:${UNITES_PERSONNES}|years?|yrs?|y\\.?o|old|aged?|ages|ans|months?|mois|with|avec|pour|including|dont|only|just|seulement|more|morning|afternoon|evening|night|matin|soir|apres-midi|tomorrow|demain|today|tonight|please|thanks?)\\b`, "g");
function estRepetition(fragment) {
  if (MARQUES_REPETITION.test(sansAcc(fragment))) return true;
  const reste = sansAcc(fragment).replace(new RegExp(`\\b(?:${MOIS_TXT})\\b`, "g"), " ").replace(MOTS_COMPLEMENT, " ").replace(/\b\d+(?:st|nd|rd|th|er)?\b/g, " ");
  return !mots(reste).some((m) => m.length >= 4);
}
// Un fragment daté qui nomme un transport ou une sortie est un service, même quand la base n'en a pas le tarif (ou seulement dans l'autre sens).
const PRISE_EN_CHARGE = /^(?:please\s+|can you\s+|could you\s+)?pick(?:[- ]?up|\s+(?:me|us)\s+up)\s+(?:at|from)\s+(.+)$/;
const SALUTATION = /^(?:hi|hello|hey|dear|bonjour|bonsoir|salut|hola|good (?:morning|afternoon|evening))[\s!.,]*$/i;
const RETOUR = /\b(?:back|return(?:ing)?|retour|revenir|rentrer)\b/;
const MOTS_SERVICE = /\b(?:transfers?|transferts?|taxi|minivan|van|ferry|speed ?boat|boat|bateau|tour|trip|excursion|activity|activite|navette|shuttle|ride|rental|location|scooter)\b/;

// Offres d'un service du message, recalculées à chaque correction de sa date ou de ses personnes (les prix en dépendent, les départs aussi).
// `service` : { phrase, date, adultes, enfants }. Le message du formulaire du site se lit par ses lignes, le message libre par la phrase du service.
export function offresDuService(d, texte, service, contexte) {
  // Retour au point de départ du site : aucune grille, le prix se fixe au cas par cas.
  if (!d.libre && d.retourDepart) return [];
  if (!d.libre) return offresPour({ ...d, date: service.date, adultes: service.adultes, enfants: service.enfants }, texte, contexte).slice(0, 4);
  const base = { adultes: service.adultes, enfants: service.enfants, bebes: d.bebes, date: service.date || "", hotel: "", nom: "", telephone: "" };
  const propres = modeEtVehicule(service.phrase);
  const choix = { vehicule: propres.vehicule || service.vehicule || "", mode: propres.mode || service.mode || "" };
  return proposerOffresLibres({ ...base, ...choix }, service.phrase, { ...contexte, contexte: sansIdentite(texte, d) }).slice(0, 4);
}

export function decouperServices(texte, d, contexte, aujourdhui) {
  if (!d) return [];
  const offresDe = (phrase, sur = {}) => offresDuService(d, texte, { phrase, adultes: d.adultes, enfants: d.enfants, date: "", ...sur }, contexte);
  // Message du formulaire du site (ou de l'ancien) : une seule demande, lue par ses lignes.
  if (!d.libre) return [{ phrase: texte, date: d.date || "", heure: d.heure || "", adultes: d.adultes, enfants: d.enfants, offres: offresDuService(d, texte, { phrase: texte, date: d.date || "", adultes: d.adultes, enfants: d.enfants }, contexte), copie: false, retourDepart: d.retourDepart || null }];

  const sans = sansIdentite(texte, d);
  const phrases = sans.split(/(?<=[.!?])\s+|\n+/).map((x) => x.trim()).filter(Boolean);
  const dateDe = (t, ref = "") => lireDateLibre(t, aujourdhui, ref);
  const groupes = []; // dans l'ordre du message
  for (const phrase of phrases) {
    const frags = phrase.split(COUPURES).map((x) => x.trim()).filter(Boolean);
    const dansPhrase = [];
    const libres = [];
    const enAttente = [];
    frags.forEach((f, i) => {
      // « please pick up from Koh Lanta Old Town » : le lieu de prise en charge du service qui suit, pas un service (sauf un aéroport ou un port).
      const lieu = PRISE_EN_CHARGE.exec(sansAcc(f));
      if (lieu && !dateDe(f) && !MOTS_SERVICE.test(sansAcc(f)) && !BOUT_SANS_HOTEL.test(lieu[1])) { libres.push({ f, i }); return; }
      const offres = offresDe(f);
      if (offres.length) dansPhrase.push({ texte: f, i, copie: false });
      else libres.push({ f, i });
    });
    for (const { f, i } of libres) {
      // Le plus proche avant et le plus proche après : `dansPhrase` n'est pas trié tant que les services inconnus s'y ajoutent.
      const avant = dansPhrase.filter((g) => g.i < i).sort((a, b) => b.i - a.i)[0];
      const apres = dansPhrase.filter((g) => g.i > i).sort((a, b) => a.i - b.i)[0];
      const dateF = dateDe(f);
      if (avant) {
        // Un nouveau service que la base ne connaît pas : une ligne à préciser. Sinon la même chose à une autre date (« et encore le 25 ») : une copie.
        if (VERBES_DEMANDE.test(f) || (dateF && !estRepetition(f))) dansPhrase.push({ texte: f, i, inconnu: true });
        else if (dateF && (avant.dateFixe || dateDe(avant.texte)) && (avant.dateFixe || dateDe(avant.texte)) !== dateF) dansPhrase.push({ texte: `${avant.base || avant.texte} ${f}`, base: avant.base || avant.texte, i, copie: true, dateFixe: dateF, heureFixe: lireHeureLibre(f) });
        else avant.texte += ` ${f}`;
      } else if (apres && !(dateF && !estRepetition(f) && MOTS_SERVICE.test(sansAcc(f)))) {
        // Placé devant le service, après ce qui y a déjà été placé : l'ordre du message (« please pick up from …, taxi to … »).
        const n = apres.devant || 0;
        apres.texte = `${apres.texte.slice(0, n)}${f} ${apres.texte.slice(n)}`;
        apres.devant = n + f.length + 1;
      } else if (VERBES_DEMANDE.test(f) || (dateF && MOTS_SERVICE.test(sansAcc(f)))) dansPhrase.push({ texte: [...enAttente.splice(0), f].join(" "), i, inconnu: true });
      // Ni service avant ni service connu après (« pick up from Koh Lanta Old Town, taxi to … » sans le trajet dans la base) : le fragment attend
      // le service inconnu qui suit. Une salutation seule ne compte pas.
      else if (!SALUTATION.test(f)) enAttente.push(f);
    }
    dansPhrase.sort((a, b) => a.i - b.i);
    // La phrase d'origine et le nombre de services qu'elle porte : de quoi lire un « retour au point de départ » (« and back », « wait for us »)
    // dont les mots ont été coupés en fragments.
    for (const g of dansPhrase) (g.source = phrase), (g.nbDansPhrase = dansPhrase.length);
    // Une seule date dans la phrase : tous ses services la prennent.
    const datesPhrase = [...new Set(dansPhrase.map((g) => g.dateFixe || dateDe(g.texte)).filter(Boolean))];
    for (const g of dansPhrase) {
      g.dateSurPhrase = datesPhrase.length === 1 ? datesPhrase[0] : "";
      groupes.push(g);
    }
  }
  if (!groupes.length) {
    // Aucun service reconnu, mais une course aller-retour au même endroit (« can you take us to Old Town and back? ») : un service à prix libre.
    const r = retourDuService({ nbDansPhrase: 1, source: texte, texte }, { texte, nbServices: 1, dateDe, taxi: !!(contexte && contexte.taxi), offres: [] });
    return r ? [{ phrase: sans.replace(/\s{2,}/g, " ").trim(), date: d.date || "", heure: d.heure || "", adultes: d.adultes, enfants: d.enfants, vehicule: "", mode: "", offres: [], copie: false, retourDepart: r }] : [];
  }
  // Une seule date dans tout le message : les services sans date la prennent.
  const toutesDates = [...new Set(groupes.map((g) => g.dateFixe || dateDe(g.texte) || g.dateSurPhrase).filter(Boolean))];
  let derniere = "";
  let precedent = null;
  return groupes.map((g) => {
    const propre = g.dateFixe || dateDe(g.texte, derniere) || g.dateSurPhrase;
    const date = propre || (toutesDates.length === 1 ? toutesDates[0] : "");
    if (date) derniere = date;
    const gens = personnesDetail(g.texte);
    // « for 3 » quand le message dit 2 adultes et 1 enfant : le même groupe, pas 3 adultes.
    const memeGroupe = gens.total && (gens.total === d.adultes + d.enfants || gens.total === d.adultes + d.enfants + d.bebes);
    const adultes = memeGroupe ? d.adultes : gens.adultes || d.adultes;
    // « for 2 adults » dans le fragment, « and 1 child » ailleurs : le même groupe garde ses enfants. Un autre nombre d'adultes est un autre groupe.
    const enfants = memeGroupe ? d.enfants : gens.enfants || (gens.adultes && gens.adultes !== d.adultes ? 0 : d.enfants);
    // Une heure ne se partage pas entre services : elle vaut pour celui dont la phrase la donne.
    const heure = g.heureFixe || lireHeureLibre(g.texte) || (groupes.length === 1 ? d.heure : "");
    // « and back from Phi Phi » : le retour garde le bateau et le mode de l'aller quand sa phrase n'en cite pas.
    const propres = modeEtVehicule(g.texte);
    const herite = precedent && RETOUR.test(sansAcc(g.texte)) ? { vehicule: propres.vehicule ? "" : precedent.vehicule, mode: propres.mode ? "" : precedent.mode } : { vehicule: "", mode: "" };
    precedent = { vehicule: propres.vehicule || herite.vehicule, mode: propres.mode || herite.mode };
    const offres = g.inconnu ? [] : offresDe(g.texte, { date, adultes, enfants, ...herite });
    // Retour au point de départ : pas d'offre de la base, le prix se fixe à la main.
    const retourDepart = retourDuService(g, { texte, nbServices: groupes.length, dateDe, taxi: !!(contexte && contexte.taxi), offres });
    return { phrase: g.texte.replace(/\s+([.,!?])/g, "$1").replace(/\s{2,}/g, " ").trim(), date, heure, adultes, enfants, ...herite, offres: retourDepart ? [] : offres, copie: !!g.copie, retourDepart };
  });
}

// Retour au point de départ dans un message libre (16.11.2026) : « taxi to Old Town and back », « drive us around and wait for us », « nous ramener à
// l'hôtel ». Seulement pour une course en voiture (un mot de véhicule, ou une demande faite à Taxi) et jamais pour un aller-retour classique : deux dates dans
// la phrase (« to Krabi on the 12th and back on the 15th ») font deux services, comme avant. Le programme est la phrase utile, la durée celle citée.
const MOTS_VOITURE = /\b(?:taxi|transfers?|transferts?|driver|chauffeur|car|voiture|van|minivan|songthaew|tuk ?tuk|ride|drive|driving|take (?:us|me)|emmener|nous conduire)\b/;
function retourDuService(g, { texte, nbServices, dateDe, taxi, offres }) {
  const seul = g.nbDansPhrase === 1;
  const zone = seul ? g.source : g.texte;
  // Une offre de la base qui n'est pas un transfert (une sortie, un tour en bateau) : c'est elle, pas une course aller-retour.
  if (offres.some((o) => o.genre === "trajet" || (o.source && o.source.famille && o.source.famille !== "transfert"))) return null;
  const nbDates = (t) => new Set(t.split(COUPURES).map((f) => dateDe(f)).filter(Boolean)).size;
  const voiture = (t) => taxi || MOTS_VOITURE.test(sansAcc(t));
  let r = voiture(zone) ? lireRetourDepartLibre(zone, { nbDates: nbDates(zone) }) : null;
  // Un seul service dans le message : les autres phrases (« The driver can wait for us. ») le décrivent aussi.
  if (!r && nbServices === 1 && voiture(texte)) r = lireRetourDepartLibre(texte, { nbDates: nbDates(texte) });
  if (!r) return null;
  // Le programme se lit dans le message d'origine (le nom de l'hôtel y est encore) quand il n'y a qu'un service.
  return nbServices === 1 ? { ...r, programme: phraseProgramme(texte) } : r;
}

// Langue de la réponse à une demande collée : en excursions (Secret et Taxi) toujours l'anglais, comme tout ce que voit le client ;
// ailleurs, celle du message du client.
export const langueReponse = (texte, excursions = false) => (excursions ? "en" : langueDuMessage(texte));

// Langue du client d'après son message : le français quand il l'emporte, l'anglais sinon (les documents de Secret sont en anglais).
export function langueDuMessage(texte) {
  const t = ` ${sansAcc(texte)} `;
  const compte = (re) => (t.match(re) || []).length;
  const fr = compte(/\b(?:bonjour|bonsoir|nous|voudrions|voulons|aimerions|souhaitons|merci|pour|avec|adultes?|enfants?|demain|le|la|les|des|une?|svp|sommes|logeons|serait|aussi|encore)\b/g);
  const en = compte(/\b(?:hello|hi|we|would|like|want|please|thanks?|thank|adults?|children|the|for|with|tomorrow|are|and|tour|trip|also|again)\b/g);
  return fr > en ? "fr" : "en";
}

const nombreLangue = (n, langue) => nombreTexte(n, langue === "fr" ? "fr" : "en");

// Variables du modèle « réponse au client » : un seul message qui reprend chaque service avec SA date, son prix, et le total. Tout est dans la langue
// demandée, un prix ou une date inconnus sont dits en toutes lettres, jamais laissés vides. `services` : [{ offre, phrase, date, adultes, enfants, bebes }].
export function varsReponse({ d, services, devise = "", langue = "en", entreprise = {}, partenaireDe = () => null, destinations = [] }) {
  const fr = langue === "fr";
  const prenom = prenomDe(d.nom);
  let total = 0;
  let complet = services.length > 0;
  const blocs = services.map((s) => {
    const o = s.offre;
    const titre = o ? (fr && o.genre === "prestation" && o.source && o.source.libelle ? o.source.libelle : o.titre) : `${fr ? "Service à préciser : " : "Service to be specified: "}« ${(s.phrase || "").trim()} »`;
    const date = s.date ? dateTexte(s.date, langue) : fr ? "date à confirmer" : "date to be confirmed";
    const gens = personnesTexte({ adultes: s.adultes, enfants: s.enfants, bebes: s.bebes }, langue) || (fr ? "personnes à confirmer" : "people to be confirmed");
    const prixConnu = o && o.total !== null && o.total !== undefined;
    if (prixConnu) total += o.total;
    else complet = false;
    const prix = prixConnu ? `${devise} ${nombreLangue(o.total, langue)}` : fr ? "prix à confirmer" : "price to be confirmed";
    let bloc = `• ${titre}\n  ${date} · ${gens} · ${prix}`;
    // Trajet vers ou depuis une destination à passeport (réglages) : passeport et check-in à lire avant de réserver.
    const note = o ? notePasseport({ de: o.source && o.source.de, vers: o.source && o.source.vers, libelle: o.titre, partenaire: o.source ? partenaireDe(o.source.partenaire_id) : null, destinations, langue }) : "";
    if (note) bloc += `\n  ${note}`;
    return bloc;
  });
  return {
    bonjour: `${fr ? "Bonjour" : "Hello"}${prenom ? ` ${prenom}` : ""},`,
    prenom: prenom || "",
    client: d.nom || "",
    services: blocs.join("\n"),
    total: complet ? `${devise} ${nombreLangue(total, langue)}` : fr ? "à confirmer" : "to be confirmed",
    entreprise: entreprise.nom || "",
    telephone: entreprise.telephone || "",
  };
}

// Les offres d'une lecture, quelle que soit son origine : formulaire du site ou message libre.
export const offresPour = (d, texte, contexte) => (d.libre ? proposerOffresLibres(d, texte, contexte) : proposerOffres(d, contexte));

// Clients déjà connus qui ressemblent à celui du message : même téléphone d'abord, puis même nom. Évite les doublons.
const cleTelephone = (t) => {
  const n = String(t || "").replace(/\D/g, "");
  return n.length >= 8 ? n.slice(-9) : "";
};
const cleNom = (c) => sansAcc(`${c.prenom || ""} ${c.nom || ""}`).split(/\s+/).filter(Boolean).sort().join(" ");
// Les clients indexés par numéro (une seule fois pour une liste de demandes) : la clé est celle de clientsProches (les 9 derniers chiffres). Un numéro partagé
// par deux fiches garde la première.
export function indexClientsParTelephone(clients) {
  const index = new Map();
  for (const c of clients) {
    const cle = cleTelephone(c.telephone);
    if (cle && !index.has(cle)) index.set(cle, c);
  }
  return index;
}
export const clientParTelephone = (index, telephone) => index.get(cleTelephone(telephone)) || null;
// La recherche d'une fiche par numéro, dont l'index n'est construit qu'au premier appel (`clients` : une fonction qui rend les fiches) : une liste sans demande du
// carnet n'index rien, une liste avec plusieurs ne l'index qu'une fois.
export function fichesParNumero(clients) {
  let index = null;
  return (telephone) => {
    if (!index) index = indexClientsParTelephone(clients());
    return clientParTelephone(index, telephone);
  };
}
export function clientsProches(d, clients) {
  const tel = cleTelephone(d.telephone);
  const nom = cleNom({ prenom: "", nom: d.nom || "" });
  const trouves = [];
  for (const c of clients) {
    if (tel && cleTelephone(c.telephone) === tel) trouves.push({ client: c, raison: "telephone", rang: 0 });
    else if (nom && cleNom(c) === nom) trouves.push({ client: c, raison: "nom", rang: 1 });
  }
  return trouves.sort((a, b) => a.rang - b.rang).map(({ client, raison }) => ({ client, raison }));
}

// ---- Propositions de prix --------------------------------------------------------------------------------------------
const MOTS_VIDES = new Set(["the", "a", "an", "and", "to", "from", "of", "with", "in", "at", "by", "for", "on", "per", "or", "into", "par", "pour", "sur", "aeroport", "aeroports", "de", "du", "la", "le", "les", "et", "en", "tour", "trip", "airport", "pier"]);
// Passage de l'anglais du formulaire au français de la base, pour les mots qui reviennent le plus.
const SYNONYMES = { islands: "iles", island: "ile", boat: "bateau", sunset: "coucher", mangroves: "mangrove", diving: "plongee", scuba: "plongee", cooking: "cuisine", elephant: "elephant", rental: "location", scooter: "scooter" };
const mots = (texte) =>
  sansAccents(texte)
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((m) => m && !MOTS_VIDES.has(m))
    .map((m) => SYNONYMES[m] || m);
const recouvrement = (cherche, texte) => {
  const a = mots(cherche);
  if (!a.length) return 0;
  const t = new Set(mots(texte));
  return a.filter((m) => t.has(m) || [...t].some((x) => x.length > 3 && m.length > 3 && (x.startsWith(m) || m.startsWith(x)))).length / a.length;
};

// Prix total d'une prestation selon son unité. Les bébés ne comptent pas. `null` : prix à définir ou à payer sur place.
export function prixPrestation(p, { adultes, enfants }) {
  if (p.sur_place || p.prix_vente === null || p.prix_vente === undefined) return null;
  const prix = Number(p.prix_vente);
  switch (p.unite) {
    case "pp": return prix * (adultes + enfants);
    case "ad": return prix * adultes;
    case "ch": return prix * enfants;
    case "sup": return prix * personnesSupplementaires({ adultes, enfants });
    default: return prix; // par bateau, véhicule, groupe, session, jour : un seul prix
  }
}

export function prixTrajet(t, { adultes, enfants }) {
  const adulte = Number(t.prix_adulte);
  if (t.prix_adulte === null || t.prix_adulte === undefined || Number.isNaN(adulte)) return { total: null, avertissement: "prix_a_definir" };
  const enfantPrix = t.prix_enfant === null || t.prix_enfant === undefined ? null : Number(t.prix_enfant);
  if (enfants > 0 && enfantPrix === null) return { total: adulte * adultes, avertissement: "sans_tarif_enfant" };
  return { total: adulte * adultes + (enfantPrix || 0) * enfants, avertissement: "" };
}

// Le groupe d'une prestation dit si l'excursion est en groupe (join) ou privée, en français (anciennes données) comme en anglais. `groupe` est sans accents, en minuscules.
export const groupeJoin = (groupe) => /join|collectif|partag|shared/.test(groupe);
export const groupePrive = (groupe) => /priv/.test(groupe);

// Tarif enfant d'une excursion (décision de Jérémy du 17.11.2026) :
// 1. le champ « Prix enfant » de la prestation (`details.enfant`), qui donne un tarif enfant « virtuel » : même prestation (même id, donc même réservation
//    et même net, dont le net enfant est lu par `netDeLigne`), unité « par enfant », marqué `enfant_de` ;
// 2. sinon, comme avant, la prestation « enfant » séparée du même partenaire et du même groupe, au même nom avant la virgule (les anciennes continuent de marcher).
// Un frais réglé sur place n'a pas de ligne enfant à part : sa note dit déjà le prix enfant.
const nomCourt = (l) => sansAccents(l).split(",")[0].trim();
export const prixEnfantDe = (p) => {
  const v = p && p.details ? p.details.enfant : null;
  return v !== null && v !== undefined && v !== "" && Number.isFinite(Number(v)) ? Number(v) : null;
};
export function prestationEnfant(p, prestations = []) {
  if (!["pp", "ad"].includes(p.unite)) return null;
  const prix = prixEnfantDe(p);
  if (prix !== null && !p.sur_place) return { ...p, unite: "ch", prix_vente: prix, enfant_de: p.id };
  return prestationEnfantSeparee(p, prestations);
}
export function prestationEnfantSeparee(p, prestations = []) {
  if (!["pp", "ad"].includes(p.unite)) return null;
  return prestations.find((q) => q.id !== p.id && q.actif !== false && q.unite === "ch" && q.partenaire_id === p.partenaire_id && q.famille === p.famille && (q.groupe || "") === (p.groupe || "") && nomCourt(q.libelle) === nomCourt(p.libelle)) || null;
}

// Prix vendu d'un service d'après son tarif du catalogue et ses personnes (revue de la PR 217) : sert au « Vendu au client » figé de Mook, qui
// ne peut pas le corriger à la main. Prestation : par jour × jours, par personne ou par adulte avec le prix enfant quand il existe (prix enfant
// de la prestation ou prestation enfant séparée), sinon la quantité du formulaire (quantiteParDefaut). Trajet : adultes au prix adulte, enfants
// au prix enfant, ou au prix adulte quand le trajet n'en a pas. null quand le tarif n'a pas de prix.
export function venteDuTarif({ prestation = null, trajet = null, adultes = 0, enfants = 0, jours = null, prestations = [] } = {}) {
  const a = Math.max(0, Number(adultes) || 0);
  const e = Math.max(0, Number(enfants) || 0);
  const prix = (v) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
  const arr = (x) => Math.round(x * 100) / 100;
  if (trajet) {
    const pa = prix(trajet.prix_adulte);
    if (pa === null) return null;
    const pe = prix(trajet.prix_enfant);
    return arr(a * pa + e * (pe ?? pa));
  }
  if (!prestation) return null;
  const pv = prix(prestation.prix_vente);
  if (pv === null) return null;
  if (prestation.unite === "day") return arr(pv * Math.max(1, Number(jours) || 1));
  if (["pp", "ad"].includes(prestation.unite) && e > 0) {
    const enf = prestationEnfant(prestation, prestations);
    const pe = enf ? prix(enf.prix_vente) : null;
    if (pe !== null) return arr(a * pv + e * pe);
  }
  return arr(pv * quantiteParDefaut(prestation.unite, { adultes: a, enfants: e }));
}

// Prix d'une prestation avec ses enfants : adultes au tarif adulte, enfants au tarif enfant s'il existe. Sans tarif enfant, les enfants
// sont comptés au tarif adulte (par personne) et l'avertissement le dit.
export function completerEnfant(offre, pax, prestations) {
  const p = offre.source;
  if (offre.genre !== "prestation" || !pax.enfants || p.sur_place) return offre;
  // Le « Prix enfant » de la prestation d'abord (décision du 17.11.2026), puis le tarif enfant que le site relie à l'option cochée, puis le nom.
  const site = offre.enfantSite && ["pp", "ad"].includes(p.unite) ? offre.enfantSite : null;
  const e = (prixEnfantDe(p) !== null ? prestationEnfant(p, prestations) : null) || site || prestationEnfant(p, prestations);
  if (e && e.prix_vente !== null && e.prix_vente !== undefined && offre.total !== null) return { ...offre, enfant: e, total: Number(p.prix_vente) * pax.adultes + Number(e.prix_vente) * pax.enfants };
  if (!e && p.unite === "pp" && offre.total !== null) return { ...offre, avertissement: offre.avertissement || "enfant_plein_tarif" };
  // Tarif par adulte sans tarif enfant : les enfants ne sont pas comptés. On le dit (audit n° 18), sans rien deviner.
  if (!e && p.unite === "ad" && offre.total !== null) return { ...offre, avertissement: offre.avertissement || "enfant_non_compte" };
  return offre;
}

// Supplément « par personne supplémentaire » d'une excursion : la prestation du même partenaire, du même groupe et du même nom avant la virgule
// (« Programme B : Private Fishing & Seafood, Base 1-2 pers » et « …, Personne supplémentaire »).
export function prestationSupplement(p, prestations = []) {
  if (p.unite !== "grp") return null;
  const memes = prestations.filter((q) => q.id !== p.id && q.actif !== false && q.unite === "sup" && q.partenaire_id === p.partenaire_id && q.famille === p.famille && (q.groupe || "") === (p.groupe || ""));
  // Le même nom avant la virgule d'abord, le nom du programme (« Programme B ») seulement à défaut.
  return memes.find((q) => nomCourt(q.libelle) === nomCourt(p.libelle)) || memes.find((q) => prefixeProgramme(q.libelle) && prefixeProgramme(q.libelle) === prefixeProgramme(p.libelle)) || null;
}

// Prix de base pour 1 ou 2 personnes, puis le supplément pour chaque personne en plus : le total de l'offre les additionne, `supplement` garde la
// prestation et la quantité pour fabriquer la ligne de facture. Sans prix de supplément, l'offre est signalée plutôt que sous-estimée.
export function completerSupplement(offre, pax, prestations) {
  const p = offre.source;
  if (offre.genre !== "prestation" || p.sur_place) return offre;
  const s = prestationSupplement(p, prestations);
  const qte = personnesSupplementaires(pax);
  if (!s || !qte) return offre;
  if (s.prix_vente === null || s.prix_vente === undefined || offre.total === null) return { ...offre, avertissement: offre.avertissement || "supplement_a_definir" };
  return { ...offre, supplement: { source: s, qte }, total: offre.total + Number(s.prix_vente) * qte };
}

// ---- Tarif de l'option cochée sur le site ----------------------------------------------------------------------------
// Le message du site dit le produit et l'option (« Booking request: Koh Rok & Koh Haa – Day trip », « Rental request: Big bikes »). La page produit
// du site (site-produits.mjs, recopié depuis le site avec src/_data/gestion-keys.json) relie chaque ligne de prix de l'option à un tarif de Gestion.
// Ce tarif-là est proposé en premier, sans deviner (18.11.2026). Rien n'est imposé quand l'option n'est pas reconnue ou que son tarif n'est pas en base.
// Supplément à cocher ou personne en plus : ils s'ajoutent au tarif de base (completerSupplement), ils ne le remplacent pas.
const LIGNE_A_PART = /^(?:add\b|each extra person\b|extra\b)/i;
// « 1 to 3 people », « 1 or 2 people, the raft » : la tranche de groupe d'un bateau privé.
const trancheGroupe = (ligne) => {
  const m = /^(\d+)\s*(?:to|or|-|–)\s*(\d+)\s+(?:people|persons?|pax)\b/i.exec(ligne || "");
  return m ? [Number(m[1]), Number(m[2])] : null;
};
// Ce qui distingue une ligne d'une autre une fois l'âge retiré : « Adult rider » et « Child rider, 6 to 12 » donnent « rider ».
const fondLigne = (l) => cleTexte(l).replace(/\b(?:adults?|child(?:ren)?|from|age|to|and|per|person|\d+)\b/g, " ").replace(/\s+/g, " ").trim();

// L'option du site citée par le message : { produit, option }, ou null (message libre, produit ou option inconnus).
// Un message envoyé avant un changement de nom de l'option se lit par ses anciens titres.
// Deux sources, jamais mélangées : une demande d'une page du carnet porte son identifiant (`d.carnet`) et se lit parmi les sorties du carnet ; tout autre message
// (collé, ou venu du site Secret) se lit par son nom parmi les sorties du site Secret seulement.
// Un message collé sans identifiant du carnet ne retrouve jamais une sortie du carnet par son nom : c'est voulu (deux sorties peuvent porter le même nom,
// et le tarif d'une autre entreprise ne se devine pas).
export function optionDuSite(d) {
  if (!d || !d.site || d.libre) return null;
  // Une demande d'une page privée du carnet dit la sortie (product_id) et l'option cochée : l'identifiant d'abord. Une sortie connue dont l'option n'est pas
  // reconnue ne donne aucun tarif (on ne devine pas une autre sortie) ; un identifiant inconnu se cherche par le nom, dans les sorties du carnet seulement,
  // jamais parmi celles du site Secret (deux sorties peuvent porter le même nom).
  if (d.carnet && d.carnet.produit) {
    // La résolution du carnet (carnet-ages.mjs) : identifiant puis option, la même que pour l'âge. Une sortie connue dont l'option n'est pas reconnue ne donne aucun
    // tarif ; un identifiant inconnu se cherche par le nom, dans les sorties du carnet seulement.
    return resoudreSortie(d) || (sortieParId(d.carnet.produit) ? null : optionParNom(d, PRODUITS_CARNET));
  }
  if (!d.prestation) return null;
  return optionParNom(d, PRODUITS_SITE);
}
// Le produit et l'option d'un message qui les nomme (« Booking request: Produit – Option », « Rental request: Modèle »), cherchés par leur nom parmi `catalogue` seulement.
function optionParNom(d, catalogue) {
  if (!d.prestation) return null;
  const location = d.type === "location";
  if (!location && d.type !== "tour") return null;
  const nom = cleTexte(d.prestation);
  const produits = location ? catalogue.filter((p) => p.section === "rental") : catalogue.filter((p) => p.marque === "secret" && cleTexte(p.nom) === nom);
  const titre = location ? nom : cleTexte(d.option);
  for (const produit of produits) {
    if (!titre && produit.options.length === 1) return { produit, option: produit.options[0] };
    const option = produit.options.find((o) => cleTexte(o.titre) === titre) || produit.options.find((o) => (o.anciens || []).some((a) => cleTexte(a) === titre));
    if (titre && option) return { produit, option };
  }
  return null;
}

// Le tarif de Gestion d'une ligne du site : par son identifiant, sinon (démonstration, tarif recréé) par son libellé quand un seul tarif actif le porte.
// Un tarif trouvé par son identifiant mais masqué ne se remplace pas par un autre du même nom.
// Un tarif recopié d'une autre entreprise (le catalogue de VIP Taxi Lanta, copie de celui de Secret) garde l'identifiant de l'original dans
// details.copie_de : c'est cet identifiant que portent les clés du site.
function tarifDeLigne(t, prestations, partenaires) {
  const parId = prestations.find((p) => p.id === t.prestation) || prestations.find((p) => p.details && p.details.copie_de === t.prestation);
  if (parId) return proposable(parId, partenaires) ? parId : null;
  const l = cleTexte(t.libelle);
  const memes = l ? prestations.filter((p) => proposable(p, partenaires) && (cleTexte(p.libelle_en) === l || cleTexte(p.libelle) === l)) : [];
  return memes.length === 1 ? memes[0] : null;
}

// Les offres de l'option cochée, dans l'ordre de la page, avec le tarif enfant de la même option (`enfantSite`). En tête : la ligne citée par
// le message (cours, karts, véhicule), puis la tranche de groupe qui contient le nombre de personnes (les moins de 4 ans ne comptent pas, comme
// sur le site). Les tarifs enfant et les suppléments ne se proposent pas seuls. Location : seul le véhicule cité par le message impose son tarif
// (le champ « Model » du site est facultatif) ; sans véhicule reconnu, rien n'est imposé et le recouvrement propose les modèles proches.
export function tarifsDuSite(d, { prestations = [], partenaires = [], nomPartenaire = () => "" } = {}) {
  const trouve = optionDuSite(d);
  if (!trouve || !(trouve.option.tarifs || []).length) return [];
  const pax = { adultes: d.adultes || (d.enfants ? 0 : 1), enfants: d.enfants || 0 };
  // Le barème d'âge de la sortie (demande du carnet) : son âge minimum dit à partir de quel âge un enfant compte dans le groupe d'un tarif par tranche (radeaux : 3 ans) ;
  // sans barème, comme sur le site : à partir de 4 ans. Une option qui le dit elle-même (`groupeDes`, radeaux : 3 ans) passe avant.
  const bareme = d.carnet ? baremeEnfant(trouve.produit, trouve.option) : null;
  const seuil = trouve.option.groupeDes ?? (bareme ? bareme.min : 4);
  const groupe = pax.adultes + (d.ages && d.ages.length ? d.ages.filter((a) => a >= seuil).length : pax.enfants);
  const cite = ` ${cleTexte([...(d.lignesService || []), d.vehiculeNom || ""].join(" "))} `;
  const lignes = trouve.option.tarifs;
  const enfants = lignes.filter((t) => LIGNE_ENFANT.test(t.ligne));
  const offres = [];
  lignes.forEach((t, i) => {
    if (LIGNE_ENFANT.test(t.ligne) || LIGNE_A_PART.test(t.ligne)) return;
    const p = tarifDeLigne(t, prestations, partenaires);
    if (!p || p.unite === "ch" || p.unite === "sup" || offres.some((o) => o.id === p.id)) return;
    const citee = cite.includes(` ${cleTexte(t.ligne)} `);
    if (d.type === "location" && !citee) return;
    const tranche = trancheGroupe(t.ligne);
    const ligneEnfant = enfants.length === 1 ? enfants[0] : enfants.find((e) => fondLigne(e.ligne) === fondLigne(t.ligne));
    const enfant = ligneEnfant ? tarifDeLigne(ligneEnfant, prestations, partenaires) : null;
    const score = 10 + (citee ? 1 : 0) + (tranche && groupe >= tranche[0] && groupe <= tranche[1] ? 0.5 : 0) - i / 1000;
    offres.push(offreSite(p, t, score, pax, nomPartenaire, { ...(tranche ? { tranche } : {}), ...(enfant && enfant.unite === "ch" ? { enfantSite: enfant } : {}) }));
  });
  // Bateau privé : un groupe plus grand que toutes les tranches actives ne prend pas le prix de la plus petite. La plus grande tranche passe
  // devant et l'offre le dit, le prix est à vérifier avec le prestataire.
  if (offres.length && offres.every((o) => o.tranche) && !offres.some((o) => groupe >= o.tranche[0] && groupe <= o.tranche[1])) {
    for (const o of offres) {
      o.avertissement = o.avertissement || "groupe_hors_tranche";
      if (groupe > o.tranche[1]) o.score += o.tranche[1] / 1000;
    }
  }
  // Sortie du carnet : l'âge d'un enfant est jugé d'après la règle de chaque sortie (celle du partenaire, `enfant` dans carnet-produits.mjs), pas d'après
  // le seuil unique du site. Au-dessus du barème, l'enfant a déjà été compté adulte (ajusterAgesCarnet) ; en dessous, aucun tarif n'est publié :
  // l'offre le signale, Nani vérifie avec le partenaire.
  // Les âges de moins de 3 ans sont des bébés (comptés à part par le message, gratuits) : ils ne sont pas jugés ici, seul un vrai enfant (3 ans et plus) sous le barème
  // l'est. Une sortie sans ligne enfant (adulte seul) le dit autrement : cet enfant n'a aucun tarif propre.
  // Des enfants annoncés sans âge : le tarif enfant dépend de l'âge, on le dit plutôt que de se taire.
  if (bareme && (d.enfants || 0) > (d.ages || []).filter((a) => a >= 3).length) {
    for (const o of offres) (o.avertissement = o.avertissement || "ages_manquants"), (o.bareme = bareme);
  } else if (bareme && (d.ages || []).some((a) => a >= 3 && a < bareme.min)) {
    for (const o of offres) {
      const sansEnfant = !o.enfantSite && !prestationEnfant(o.source, prestations);
      o.avertissement = o.avertissement || (sansEnfant ? "age_enfant_sans_tarif" : "age_enfant");
      o.bareme = bareme;
    }
  }
  return offres.sort((a, b) => b.score - a.score);
}

// ---- Pages trajet de VIP Taxi Lanta ---------------------------------------------------------------------------------------
// Une demande de trajet du site (« Transfer request: Koh Lanta to Krabi Airport ») vient d'une page /taxi/ qui porte son tarif (site-produits.mjs,
// clés « taxi|trajet|ligne » du site). Le catalogue Taxi nomme le seul bout qui n'est pas Koh Lanta (« Krabi Airport ») : le recouvrement de mots
// ne le trouvait pas et la demande restait « À préciser » (19.11.2026). La page est celle dont les deux bouts sont la prise en charge et la dépose
// du message, dans un sens ou dans l'autre (une page sert les deux sens). Un lieu que la page ne connaît pas (le nom d'un hôtel) se lit dans le
// titre, au même bout. Le titre d'une page est son propre trajet, d'où un petit avantage quand il lui correspond mot pour mot.
const VIDES_BOUT = new Set(["koh", "ko", "and", "the", "of", "to", "on", "in", "at", "your", "kbv", "hkt", "urt"]);
const motsBout = (lieu) => cleTexte(String(lieu || "")).split(" ").filter((w) => w && !VIDES_BOUT.has(w));
// Mots qui disent la sorte de lieu, pas le lieu : seuls, ils ne font rien trouver (« Nakhon Si Thammarat Airport » n'est pas Phuket Airport).
const GENERIQUES_BOUT = new Set(["airport", "pier", "town", "station", "terminal", "bus", "city", "international"]);
// Part des mots du lieu de la page présents dans le texte, et part des mots du texte que la page explique (pour départager « Phuket » et « Phuket Airport »).
// Au moins un mot propre au lieu doit y être.
function citeBout(lieu, texte) {
  const a = motsBout(lieu);
  const t = motsBout(texte);
  if (!a.length || !t.length) return null;
  const trouves = a.filter((m) => t.some((x) => memeMot(x, m)));
  if (!trouves.some((m) => !GENERIQUES_BOUT.has(m))) return null;
  const part = trouves.length / a.length;
  const couvert = t.filter((x) => a.some((m) => memeMot(x, m))).length / t.length;
  return part >= 0.5 ? { part, couvert } : null;
}
const scoreBout = (lieu, ligne, titre) => {
  const l = citeBout(lieu, ligne);
  const t = citeBout(lieu, titre);
  return Math.max(l ? 2 + l.part + l.couvert / 100 : 0, t ? 1 + t.part + t.couvert / 100 : 0);
};

// La page taxi du site d'une demande de trajet, ou null (message libre, retour au point de départ, minivan partagé, songthaew, trajet inconnu).
export function pageTaxiDuSite(d) {
  if (!d || !d.site || d.libre || d.type !== "transfer" || d.retourDepart || d.mode === "shared" || d.vehicule === "speedboat" || /songthaew/i.test(d.option || "")) return null;
  const journee = /\bday trip\b/i.test(d.option || "");
  const titre = cleTexte(`${d.de} ${d.vers}`);
  let meilleure = null;
  for (const page of PRODUITS_SITE) {
    if (page.marque !== "taxi" || !page.de || !page.vers || !!page.journee !== journee) continue;
    for (const [a, b] of [[page.de, page.vers], [page.vers, page.de]]) {
      const sa = scoreBout(a, d.pickup, d.de);
      const sb = scoreBout(b, d.dropoff, d.vers);
      if (!sa || !sb) continue;
      const score = sa + sb + (titre === cleTexte(`${a} ${b}`) ? 0.5 : 0);
      if (!meilleure || score > meilleure.score) meilleure = { page, score };
    }
  }
  return meilleure ? meilleure.page : null;
}

// Une offre tirée d'une ligne de prix du site (option d'une sortie ou page taxi).
const offreSite = (p, t, score, pax, nomPartenaire, extra = {}) => ({
  genre: "prestation",
  id: p.id,
  source: p,
  titre: p.libelle_en || libelleClient(p.libelle),
  detail: [p.groupe, libelleUnite(p.unite, true), nomPartenaire(p.partenaire_id)].filter(Boolean).join(" · "),
  total: prixPrestation(p, pax),
  avertissement: p.sur_place ? "sur_place" : "",
  score,
  ligneSite: t.ligne,
  ...extra,
});

// Les tarifs de la page taxi, la ligne de prix du lieu cité en tête (« Patong, Kata and Karon » pour une dépose à Patong), sinon dans l'ordre de la page.
// Le prix est celui du catalogue (par véhicule) ; un tarif sans prix dans le catalogue laisse le prix à saisir.
export function tarifsTaxiDuSite(d, { prestations = [], partenaires = [], nomPartenaire = () => "" } = {}) {
  const page = pageTaxiDuSite(d);
  if (!page || !(page.tarifs || []).length) return [];
  const pax = { adultes: d.adultes || (d.enfants ? 0 : 1), enfants: d.enfants || 0 };
  // Les lieux de la prise en charge et de la dépose comptent avant ceux du titre (« Koh Lanta to Phuket » cite Phuket, la dépose cite Patong).
  const lieux = motsBout(`${d.pickup} ${d.dropoff}`);
  const titre = motsBout(`${d.de} ${d.vers}`);
  const cites = (ligne, dans) => motsBout(ligne).filter((m) => !GENERIQUES_BOUT.has(m) && dans.some((x) => memeMot(x, m))).length;
  const offres = [];
  page.tarifs.forEach((t, i) => {
    const p = tarifDeLigne(t, prestations, partenaires);
    if (!p || offres.some((o) => o.id === p.id)) return;
    const score = t.ligne === "from" ? 0 : cites(t.ligne, lieux) / 100 + cites(t.ligne, titre) / 10000;
    offres.push(offreSite(p, t, 10 + score - i / 100000, pax, nomPartenaire, { pageSite: page.id }));
  });
  return offres.sort((a, b) => b.score - a.score);
}

// La demande que la page du carnet a enregistrée pour ce texte : celle dont la référence est la dernière ligne du bloc collé (« Réf : AON-AB12 »), la plus récente si la page l'a envoyée deux
// fois. `demandes` : les demandes du site que l'utilisateur peut déjà lire (ses droits, rien de plus) ; `entiteId` : l'entreprise du dossier en cours, la seule dont une demande compte
// (la référence d'une demande d'une autre entreprise n'est jamais reprise). null sans référence de la page, ou sans demande enregistrée.
export function demandeEnregistree(texte, demandes = [], { entiteId = null } = {}) {
  const ref = refDeLaPage(texte);
  if (!ref) return null;
  const memes = (demandes || []).filter((x) => x && estCarnet(x) && String(x.ref || "").toUpperCase() === ref && (!entiteId || x.entite_id === entiteId));
  return memes.sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")))[0] || null;
}
// Le texte que la fenêtre de création lit (la seule fonction qu'elle appelle pour lire un message). Trois cas :
//   1. une demande du site du carnet connaît déjà sa sortie et son option (`depuisSite.carnet`) : la référence du message n'est pas relue ;
//   2. un texte collé se lit TOUJOURS d'après son propre contenu : la sortie par le titre de l'offre (carnet-colle.mjs), puis personnes, âges, date, pickup, extras, estimation et nom du texte ;
//   3. quand le titre ne suffit pas (la page l'a renommé depuis), la demande enregistrée pour la même référence (`demandes`, de l'entreprise `entiteId`) dit seulement la sortie et l'option,
//      et seulement si le texte et elle disent la même date et le même nombre de personnes (carnetDuMessage) ; sinon elle est ignorée.
export function lireDuTexte(texte, aujourdhui, depuisSite = null, { demandes = [], entiteId = null } = {}) {
  const carnet = depuisSite && depuisSite.carnet ? depuisSite.carnet : null;
  const demande = carnet ? null : demandeEnregistree(texte, demandes, { entiteId });
  const lu = lireMessage(texte, aujourdhui, { detecterCarnet: !carnet, demande });
  return lu && carnet ? ajusterAgesCarnet({ ...lu, carnet }) : lu;
}

// Les extras du site que la demande d'une page du carnet nomme (la ligne « Extras: » du message, chaque extra comparé ENTIER) : ceux qui sont possibles pour sa sortie et son option (`voulus`,
// entrées de EXTRAS_DU_SITE : leur ligne s'ajoute au service, une seule fois, et leur prix entre dans le total) et ceux qui ne le sont pas (`impossibles`, leurs libellés : le join-in a déjà
// Kradan dans la sortie, le VIP Set n'existe qu'en option économique, la lunch box est comprise dans Luxury et absente de Prestige). Rien d'ajouté pour ceux-là : l'offre les signale. Les mêmes
// lignes pour tous les chemins (fenêtre de création, réponse, « Modifier »). Seule une demande du carnet (`d.carnet`) les porte : le site Secret ordinaire écrit l'extension à sa façon et Gestion n'y
// touche pas. Option non reconnue : rien ne peut s'ajouter, tout extra connu nommé est signalé. Dans une liste de sorties, ce sont les extras de la première sortie, celle qui est préparée.
export function extrasDeLaDemande(d) {
  const vide = { voulus: [], impossibles: [] };
  if (!d || !d.carnet || !d.extras) return vide;
  // Seuls comptent les extras du guide de la sortie : un « Lunch box » écrit dans une demande d'un autre guide est un texte du client, laissé tel quel.
  const connus = extrasDuGuide(guideDeSortie(d.carnet.produit));
  if (!connus.length) return vide;
  const trouve = optionDuSite(d);
  const demandes = extrasEnElements(d.extras).map((x) => cleTexte(x.texte));
  const nommes = [...new Set(connus.map((x) => x.ligne))].filter((l) => demandes.includes(cleTexte(l)));
  const voulus = [];
  const impossibles = [];
  for (const ligne of nommes) {
    const possible = trouve ? connus.find((x) => x.ligne === ligne && x.option === trouve.option.id && x.produits.includes(trouve.produit.id)) : null;
    if (possible) voulus.push(possible);
    else impossibles.push(ligne);
  }
  return { voulus, impossibles };
}
export const extrasDemandes = (d) => extrasDeLaDemande(d).voulus;
// Les extras qui ont réellement une ligne dans le service créé (la fenêtre a pu en supprimer une) : leur libellé, d'après la ligne de chaque prestation. Sert la réponse de confirmation.
export function extrasCrees(lignes, prestations = []) {
  const libelles = [];
  for (const l of lignes || []) {
    const p = l.prestation_id ? prestations.find((x) => x.id === l.prestation_id) : null;
    const x = p ? EXTRAS_DU_SITE.find((e) => estLExtra(p, e)) : null;
    if (x && !libelles.includes(x.ligne)) libelles.push(x.ligne);
  }
  return libelles;
}
// Ce que la confirmation et l'apprentissage des prix retiennent d'un service créé : ses extras ET son total viennent des MÊMES lignes créées (une ligne Kradan supprimée dans la fenêtre
// ne reste pas dans le total). `base` : titre, date, heure, personnes.
export function serviceCree(base, lignes, prestations = []) {
  const chiffrees = (lignes || []).filter((l) => l.kind !== "texte");
  const somme = chiffrees.reduce((t, l) => t + (Number(l.unite) || 0) * (Number(l.qte) || 0), 0);
  return { ...base, total: chiffrees.length ? Math.round(somme * 100) / 100 : null, extras: extrasCrees(lignes, prestations) };
}
// Pas de doublon : un extra déjà porté par l'offre (tranche, supplément ou extra déjà ajouté) n'est pas ajouté deux fois. Sans tarif en base (SQL du guide pas encore passé) ou impossible pour
// la sortie : l'offre le dit dans `extrasManquants`, EN PLUS de son avertissement principal (un groupe hors tranche ne cache pas un extra manquant). Un extra « par personne » compte
// toutes les personnes (adultes, enfants et bébés, au moins une : comme l'estimation de la page), une seule ligne de cette quantité ; un extra « par bateau » une seule fois.
function ajouterExtras(offre, { voulus, impossibles }, personnes, { prestations, partenaires }) {
  if (!voulus.length && !impossibles.length) return offre;
  // Une offre qui n'est pas celle d'une option du site (recouvrement de mots, trajet) ne peut porter aucune ligne d'extra : l'offre le dit, l'extra ne disparaît pas en silence.
  if (offre.genre !== "prestation" || offre.ligneSite === undefined) return { ...offre, extrasManquants: [...(offre.extrasManquants || []), ...voulus.map((x) => x.ligne), ...impossibles] };
  let sortie = impossibles.length ? { ...offre, extrasManquants: [...(offre.extrasManquants || []), ...impossibles] } : offre;
  for (const x of voulus) {
    const tarif = prestations.find((p) => estLExtra(p, x) && proposable(p, partenaires));
    if (!tarif) {
      sortie = { ...sortie, extrasManquants: [...(sortie.extrasManquants || []), x.ligne] };
      continue;
    }
    const deja = tarif.id === sortie.source.id || (sortie.supplement && sortie.supplement.source.id === tarif.id) || (sortie.extras || []).some((e) => e.source.id === tarif.id);
    if (deja) continue;
    const qte = x.par === "personne" ? personnes : 1;
    const prix = tarif.sur_place || tarif.prix_vente === null || tarif.prix_vente === undefined ? null : Number(tarif.prix_vente) * qte;
    sortie = { ...sortie, extras: [...(sortie.extras || []), { source: tarif, qte, ligne: x.ligne }], total: sortie.total === null || sortie.total === undefined || prix === null ? sortie.total : sortie.total + prix };
  }
  return sortie;
}

// Offres de la base qui correspondent à la demande, la plus proche en premier. Au plus six.
// `nomPartenaire(id)` renvoie le nom du partenaire.
// `partenaires` : un partenaire masqué ne se propose plus (ses tarifs et trajets non plus).
export function proposerOffres(d, { prestations = [], trajets = [], nomPartenaire = () => "", partenaires = [] } = {}) {
  const pax = { adultes: d.adultes || (d.enfants ? 0 : 1), enfants: d.enfants };
  const offres = [];
  if (d.type === "transfer" || (d.de && d.vers)) {
    // Demande d'une page taxi du site : son tarif passe devant, les autres offres viennent après (sans doublon).
    const site = tarifsTaxiDuSite(d, { prestations, partenaires, nomPartenaire });
    offres.push(...site);
    const deja = new Set(site.map((o) => o.id));
    for (const t of trajets) {
      if (!proposable(t, partenaires) || (d.date && !trajetDisponible(t, d.date))) continue;
      const direct = Math.min(recouvrement(d.de, t.de), recouvrement(d.vers, t.vers));
      const inverse = Math.min(recouvrement(d.de, t.vers), recouvrement(d.vers, t.de));
      let score = Math.max(direct, inverse);
      if (score < 0.5) continue;
      if (inverse > direct) score -= 0.1;
      const mode = sansAccents(t.mode);
      if (d.vehicule === "speedboat") score += /speed|bateau|boat|ferry/.test(mode) ? 0.3 : -0.6;
      if (d.vehicule === "minivan") score += /van|minibus|voiture|car|taxi/.test(mode) ? 0.3 : -0.6;
      // Le véhicule demandé écarte les autres : un minivan ne se propose pas en speedboat.
      if (score < 0.5) continue;
      if (d.mode === "shared" && /partag|shared/.test(mode)) score += 0.1;
      if (d.mode === "private" && /priv/.test(mode)) score += 0.1;
      const { total, avertissement } = prixTrajet(t, pax);
      offres.push({ genre: "trajet", id: t.id, source: t, titre: `${t.de} → ${t.vers}${t.depart ? `, ${t.depart}` : ""}`, detail: [t.mode, nomPartenaire(t.partenaire_id)].filter(Boolean).join(" · "), total, avertissement, score });
    }
    for (const p of prestations) {
      if (deja.has(p.id) || !proposable(p, partenaires) || p.famille !== "transfert" || p.unite === "sup") continue;
      const texte = `${p.libelle} ${p.libelle_en || ""} ${p.groupe || ""}`;
      const score = Math.min(recouvrement(d.de, texte), recouvrement(d.vers, texte));
      if (score < 0.5) continue;
      offres.push({ genre: "prestation", id: p.id, source: p, titre: p.libelle_en || libelleClient(p.libelle), detail: [libelleUnite(p.unite, true), nomPartenaire(p.partenaire_id)].filter(Boolean).join(" · "), total: prixPrestation(p, pax), avertissement: p.sur_place ? "sur_place" : "", score });
    }
  } else if (d.prestation) {
    // Demande du site : le tarif de l'option cochée passe devant (tarifsDuSite). Le recouvrement de mots ne propose plus que les autres tarifs.
    const site = tarifsDuSite(d, { prestations, partenaires, nomPartenaire });
    offres.push(...site);
    const deja = new Set(site.map((o) => o.id));
    for (const p of prestations) {
      // Le tarif enfant d'une excursion se rattache à son tarif adulte (completerEnfant) : il ne se propose pas seul, et ne passe jamais en tête.
      if (deja.has(p.id) || !proposable(p, partenaires) || p.unite === "sup" || p.unite === "ch") continue;
      const texte = `${p.libelle} ${p.libelle_en || ""} ${p.groupe || ""}`;
      let score = recouvrement(d.type === "location" && d.vehiculeNom ? `${d.prestation} ${d.vehiculeNom}` : d.prestation, texte);
      if (score < 0.5) continue;
      const groupe = sansAccents(p.groupe || p.libelle);
      if (d.mode === "join") score += groupeJoin(groupe) ? 0.2 : -0.1;
      if (d.mode === "private") score += groupePrive(groupe) ? 0.2 : -0.1;
      offres.push({ genre: "prestation", id: p.id, source: p, titre: p.libelle_en || libelleClient(p.libelle), detail: [p.groupe, libelleUnite(p.unite, true), nomPartenaire(p.partenaire_id)].filter(Boolean).join(" · "), total: prixPrestation(p, pax), avertissement: p.sur_place ? "sur_place" : "", score });
    }
  }
  const extrasVoulus = extrasDeLaDemande(d);
  return offres.map((o) => ajouterExtras(completerSupplement(completerEnfant(o, pax, prestations), pax, prestations), extrasVoulus, Math.max(1, (d.adultes || 0) + (d.enfants || 0) + (d.bebes || 0)), { prestations, partenaires })).sort((a, b) => b.score - a.score || (a.total ?? Infinity) - (b.total ?? Infinity)).slice(0, 6);
}

// ---- Réponse au client ---------------------------------------------------------------------------------------------
const prenomDe = (nom) => (nom || "").trim().split(/\s+/)[0] || "";
const nombre = (n) => nombreTexte(n, "en");

// Texte anglais à envoyer au client : ce qui a été demandé, le prix de la base, et la question de la réservation. Rien d'autre.
export function reponsePrix(d, offre, { devise = "", partenaire = null, destinations = [] } = {}) {
  const prenom = prenomDe(d.nom);
  const lignes = [`Hello${prenom ? ` ${prenom}` : ""},`, ""];
  lignes.push(offre.titre);
  if (d.date) lignes.push(`Date: ${dateTexte(d.date, "en")}`);
  if (d.heure) lignes.push(`Pickup time: ${d.heure}`);
  const gens = personnesTexte({ adultes: d.adultes, enfants: d.enfants, bebes: d.bebes }, "en");
  if (gens) lignes.push(`People: ${gens}`);
  if (offre.total !== null && offre.total !== undefined) lignes.push(`Price: ${devise} ${nombre(offre.total)}`);
  // Trajet vers ou depuis une destination à passeport (réglages) : passeport et check-in à lire avant de réserver.
  const passeport = notePasseport({ de: offre.source && offre.source.de, vers: offre.source && offre.source.vers, libelle: offre.titre, partenaire, destinations });
  if (passeport) lignes.push("", passeport);
  lignes.push("", "Would you like me to book it?");
  return lignes.join("\n");
}

// Les sièges d'une demande (formulaire du site ou message collé) : le nombre donné, sinon 1 pour « Child seat needed » ou « Baby seat
// needed » (relecture de la PR 327). Posés sur le voucher du service par la fiche de création.
export const siegesDemande = (d = {}) => ({ sieges: Number(d.sieges) || (d.siegeEnfant ? 1 : 0), sieges_bebe: Number(d.siegesBebe) || (d.siegeBebe ? 1 : 0) });

// Notes internes d'un dossier créé depuis une demande : ce que le client a demandé et qui n'a pas de champ à lui.
// `surLeVoucher` (Secret et Taxi, 22.11.2026) : les sièges et les bagages vont sur le voucher du service, plus dans les notes.
export function notesDemande(d, { surLeVoucher = false } = {}) {
  return [
    d.heure ? `Pickup time: ${d.heure}` : "",
    d.vol ? `Flight or ferry: ${d.vol}` : "",
    d.siegeEnfant && !surLeVoucher ? "Child seat needed" : "",
    d.siegeBebe && !surLeVoucher ? "Baby seat needed" : "",
    d.bebes ? `Babies (0-2): ${d.bebes}` : "",
    (d.agesDeclares || d.ages) && (d.agesDeclares || d.ages).length ? `Child ages: ${(d.agesDeclares || d.ages).map((a) => (a === 0 ? "under 1" : a)).join(", ")}` : "",
    d.bagages && !surLeVoucher ? `Bags: ${d.bagages}` : "",
    d.formule ? `Formula: ${d.formule}` : "",
    d.creneau ? `Slot: ${d.creneau}` : "",
    d.extras || d.extrasListe ? `Extras: ${[d.extrasListe, d.extras].filter(Boolean).join(", ")}` : "",
    d.transfertHotel ? `Hotel transfer: ${d.transfertHotel}` : "",
    d.parc ? `Park fee (paid on site): ${d.parc}` : "",
    d.remarque ? `Client message: ${d.remarque}` : "",
    d.vehiculeNom ? `Vehicle: ${d.vehiculeNom}${d.vehicules > 1 ? ` × ${d.vehicules}` : ""}` : "",
    d.jusqua ? `Rental until: ${d.jusqua}` : "",
    d.billet ? `Ticket: ${d.billet}${d.retour ? `, return ${d.retour}` : ""}` : "",
    d.saison ? `Season: ${d.saison}` : "",
    d.sorties && d.sorties.length ? `Other trips: ${d.sorties.join(" | ")}` : "",
    d.prixSite ? `Price on the site: ${d.prixSite}` : "",
  ]
    .filter(Boolean)
    .join(". ");
}

// Prénom et nom d'un nom saisi sur le site (« Anna Keller ») : le premier mot est le prénom, le reste le nom.
export function separerNom(nom) {
  const m = (nom || "").trim().split(/\s+/).filter(Boolean);
  return m.length <= 1 ? { prenom: "", nom: m[0] || "" } : { prenom: m[0], nom: m.slice(1).join(" ") };
}
