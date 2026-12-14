// « Prix du site » (migration 330) : la logique pure, partagée par l'écran, la démonstration et les tests. Trois états pour une ligne de prix :
//   - site    : ce que le site montre aujourd'hui (sa liste, prix-site.json) ;
//   - publié  : ce que la dernière publication lui demande (sans choix publié : le prix des fichiers du site) ;
//   - brouillon : les choix en cours, partagés entre administratrices (sans choix : le prix des fichiers).
// « À publier » compare le brouillon au publié. « À regarder » compare le brouillon aux tarifs de Gestion. Aucune dépendance au navigateur.
// Un tarif à périodes : « Gestion » publie le prix habituel (les montants sont figés, un prix de saison resterait après la saison). La ligne
// est « à regarder » quand la période en cours, ou finie depuis le choix, ne dit plus ce que le site montre.
import { tarifApplicable, saisonsDe, paliersDe, saisonContient, nombrePrix } from "./prix-calc.mjs";
import { aujourdhui as jourDe } from "./calc.mjs";

export const VERSION_LISTE = 1;
export const MODES = ["gestion", "autre", "demande", "masque"];
export const MONTANT_PLUS_HAUT = 10000000;
// Le site écarte une réécriture plus longue, avec « < » ou « > », ou avec une tournure que son contrôle refuse : la phrase qui citait un
// montant retiré disparaîtrait alors de la page. Mêmes règles que scripts/prix-site/phrases.mjs du dépôt du site. Les tournures propres au
// site arrivent avec sa liste (« refus ») ; celles-ci, générales, valent aussi pour une liste qui ne les dit pas.
export const PHRASE_MAX = 1000;
const REFUSES = [
  /[<>]/, /TODO\(client\)|\[À (CONFIRMER|VÉRIFIER)/, /\bno hidden fees\b/i, /\bdiscover(?! basic diver)\w*/i, /\bexplor(?:e|es|ed|ing|ation)\b/i,
  /\b(?:unforgettable|breathtaking|stunning|paradise|nestled|vibrant|curated|memories|nobody)\b/i, /\bhidden gems?\b/i, /\bcrystal[- ]clear\b/i,
  /\bimmers(?:e|es|ed|ing|ive|ion)\b/i, /\bembark\w*/i, /\bseamless\w*/i, /\b(?:hassle|stress)[- ]free\b/i, /\bworld[- ]class\b/i, /\bdream\w*/i,
  /\bwhether you(?:'|’)re\b/i, /\blook no further\b/i, /\bready to [^?.!<]{1,60}\?/i, /\bplanning a [^?.!<]{1,60}\?/i, /\bsomething else in mind\b/i,
  /\ba bit of everything\b/i, /\btime to do nothing\b/i, /\bthe way the island does it\b/i, /\blearn more\b/i, /\bquestions we get about this trip\b/i,
  /\b\d{1,2}h\d{2}\b/, /\bbook now\b/i, /→/, /——/,
];
// Les espaces comme le site les écrit.
export const lisser = (t) => String(t ?? "").replace(/\s+/g, " ").trim();
// La tournure refusée par le site, ou "". `refus` : celles que la liste du site annonce.
export const refuseParLeSite = (t, refus = []) => ([...REFUSES, ...refus].map((re) => re.exec(lisser(t))).find(Boolean) || [""])[0];

// La monnaie du site est celle que sa liste annonce (trois lettres) : ses textes écrivent « 1,400 » suivi d'elle.
const NB = "\\d+(?:[,. \\u00a0\\u202f]\\d{3})*";
// Tous les montants d'un texte, comme le site les lit : « 1,400 XXX », « 1400 baht », « XXX 1,400 », « 1,400 or 1,600 XXX », « ฿ ».
export function montantsCites(t, monnaie) {
  if (!monnaie) return [];
  const m = `(?:${monnaie}|bahts?|฿)`;
  const sommes = new RegExp(`(?:${NB}(?:\\s*(?:to|or|and|-|–|/)\\s*))*${NB}\\s*${m}(?![a-z])|(?:${monnaie}|฿)\\s*${NB}`, "gi");
  return [...lisser(t).matchAll(sommes)].flatMap((x) => [...x[0].matchAll(new RegExp(NB, "g"))].map((n) => Number(n[0].replace(/\D/g, ""))));
}
// Une construction du site prend quelques minutes : au-delà, l'écran le dit et propose de relancer.
export const ATTENTE_BUILD_MS = 10 * 60 * 1000;

const texte = (v) => (typeof v === "string" ? v : "");
// Une tournure annoncée par la liste, illisible : ignorée.
const motif = (x) => {
  try {
    return Array.isArray(x) && typeof x[1] === "string" && x[1] ? new RegExp(x[1], String(x[2] || "").replace(/[^imsu]/g, "")) : null;
  } catch {
    return null;
  }
};
// Les montants d'une phrase et leurs lignes, tels que la liste les dit ; null quand elle ne les dit pas.
const montantsDits = (v) =>
  Array.isArray(v) ? v.map((m) => ({ valeur: m && m.valeur, termes: m && Array.isArray(m.termes) ? m.termes.filter((t) => Array.isArray(t) && typeof t[0] === "string" && typeof t[1] === "number") : null })) : null;
const nombre = (v) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);

// La liste que le site publie. Rend { liste } ou { erreur : "illisible" | "version" }. Une ligne ou une phrase mal formée est écartée, une
// clé en double ne compte qu'une fois.
export function lireListe(json) {
  if (!json || typeof json !== "object" || !Array.isArray(json.pages)) return { erreur: "illisible" };
  if (json.version !== VERSION_LISTE) return { erreur: "version" };
  const cles = new Set();
  const pages = [];
  for (const p of json.pages) {
    if (!p || typeof p !== "object") continue;
    const lignes = [];
    for (const l of Array.isArray(p.lignes) ? p.lignes : []) {
      if (!l || typeof l.cle !== "string" || !l.cle.includes("|") || l.cle.length > 200 || cles.has(l.cle)) continue;
      cles.add(l.cle);
      lignes.push({
        cle: l.cle,
        option: texte(l.option),
        ligne: texte(l.ligne),
        montant: nombre(l.montant),
        about: l.about === true,
        mode: ["fichier", ...MODES].includes(l.mode) ? l.mode : "fichier",
        montantFichier: nombre(l.montant_fichier === undefined && (l.mode === undefined || l.mode === "fichier") ? l.montant : l.montant_fichier),
        aboutFichier: typeof l.about_fichier === "boolean" ? l.about_fichier : l.about === true,
        prestation: typeof l.prestation === "string" && l.prestation ? l.prestation : null,
        // Autres tarifs couverts par la même ligne (matin et après-midi).
        aussi: Array.isArray(l.aussi) ? l.aussi.filter((x) => typeof x === "string" && x) : [],
        // Peut-elle devenir le prix d'appel de la page ? Sans réponse de la liste : tout sauf un enfant.
        appelPossible: typeof l.appel_possible === "boolean" ? l.appel_possible : !/child|infant|baby|nanny|kid/i.test(texte(l.ligne)),
      });
    }
    const phrases = [];
    for (const f of Array.isArray(p.phrases) ? p.phrases : []) {
      if (!f || typeof f.id !== "string" || !f.id || typeof f.texte !== "string" || !Array.isArray(f.cles)) continue;
      phrases.push({ id: f.id, ou: texte(f.ou), texte: f.texte, publie: typeof f.texte_publie === "string" ? f.texte_publie : f.texte, cles: f.cles.filter((c) => typeof c === "string"), montants: montantsDits(f.montants) });
    }
    if (!lignes.length && !phrases.length) continue;
    const appel = typeof p.appel_fichier === "string" ? p.appel_fichier : typeof p.appel === "string" ? p.appel : null;
    pages.push({ id: texte(p.id), marque: texte(p.marque), nom: texte(p.nom) || texte(p.id), url: texte(p.url), appel, lignes, phrases });
  }
  if (!pages.some((p) => p.lignes.length)) return { erreur: "illisible" };
  const refus = (Array.isArray(json.refus) ? json.refus : []).map(motif).filter(Boolean);
  const monnaie = /^[A-Za-z]{3}$/.test(texte(json.monnaie)) ? json.monnaie : "";
  return { liste: { publication: typeof json.publication === "string" ? json.publication : null, construitLe: texte(json.construit_le), monnaie, refus, pages } };
}

// ---------- Ce que le site montre ----------
export function visible(c) {
  if (!c) return { t: "demande" };
  if (c.mode === "masque") return { t: "masque" };
  if (c.mode === "demande" || c.montant === null || c.montant === undefined) return { t: "demande" };
  return { t: "prix", montant: Number(c.montant), about: c.about === true };
}
export const memeVisible = (a, b) => a.t === b.t && (a.t !== "prix" || (a.montant === b.montant && a.about === b.about));
// La ligne telle que la base la compare pour savoir si elle « change » (prix_site_montre).
const memeProjection = (a, b) => !!a && !!b && a.mode === b.mode && (a.montant ?? null) === (b.montant === null || b.montant === undefined ? null : Number(b.montant)) && (a.about === true) === (b.about === true);

// Le prix des fichiers du site, quand aucun choix ne le remplace.
const fichier = (l) => ({ mode: l.montantFichier === null ? "demande" : "fichier", montant: l.montantFichier, about: l.aboutFichier });

// Le tarif de Gestion rattaché à la ligne par la liste du site. tarifs : Map id → { prix, actif, libelle, partenaire, entiteId, partenaireId }.
export function tarifDe(prestation, tarifs) {
  if (!prestation) return { etat: "non_relie" };
  const t = tarifs.get(prestation);
  if (!t) return { etat: "efface", id: prestation };
  const prix = nombre(t.prix === null || t.prix === undefined || t.prix === "" ? null : Number(t.prix));
  return { ...t, id: prestation, prix, etat: t.actif === false ? "inactif" : prix === null ? "sans_prix" : "ok" };
}

// ---------- Composer l'écran ----------
// Le premier jour de la période en cours (une période annuelle : sa dernière reprise).
export function debutPeriode(s, ajd) {
  if (!s.annuel) return s.du;
  const d = `${ajd.slice(0, 4)}-${s.du.slice(-5)}`;
  return d > ajd ? `${Number(ajd.slice(0, 4)) - 1}-${s.du.slice(-5)}` : d;
}
// Le prix du tarif ce jour-là quand une période le change, sinon null.
function periodeDe(tarif, ajd) {
  if (!tarif.details) return null;
  const a = tarifApplicable({ prix_vente: tarif.prix, details: tarif.details }, { date: ajd });
  return a.saison && a.prix !== null && a.prix !== tarif.prix ? { ...a.saison, prix: a.prix } : null;
}

// liste : lireListe().liste ; etat : prix_site_ouvrir() ; tarifs : Map des tarifs des entreprises du site ; ajd : aujourd'hui.
export function composer({ liste, etat, tarifs, ajd = jourDe() }) {
  const choix = new Map((etat.choix || []).map((c) => [c.cle, c]));
  const publies = (etat.publication && etat.publication.lignes) || {};
  const reecrites = new Map((etat.phrases || []).map((f) => [f.id, f]));
  const phrasesPubliees = (etat.publication && etat.publication.phrases) || {};
  const parCle = new Map();
  const pages = liste.pages.map((p) => {
    const lignes = p.lignes.map((l) => {
      const row = choix.get(l.cle) || null;
      const pub = publies[l.cle] || null;
      const tarif = tarifDe(l.prestation, tarifs);
      const base = fichier(l);
      const brouillon = row ? { mode: row.mode, montant: row.montant === null || row.montant === undefined ? null : Number(row.montant), about: row.about === true } : base;
      const affiche = visible(brouillon);
      const publie = visible(pub || base);
      const site = visible(l.mode === "masque" ? { mode: "masque" } : { mode: l.mode, montant: l.montant, about: l.about });
      const attente = !memeVisible(affiche, publie);
      // Le bouton enfoncé : le choix, sinon ce que le prix des fichiers ressemble le plus à. Aucun quand les fichiers et le tarif
      // diffèrent : personne n'a encore choisi.
      const bouton = row ? row.mode : base.mode === "demande" ? "demande" : tarif.etat === "ok" && !base.about ? (tarif.prix === base.montant ? "gestion" : null) : "autre";
      const periode = tarif.etat === "ok" ? periodeDe(tarif, ajd) : null;
      const courant = periode ? periode.prix : tarif.prix;
      let periodeFinie = null;
      let alerte = null;
      if (affiche.t === "prix") {
        if (tarif.etat === "inactif" || tarif.etat === "efface") alerte = !row || row.vu_actif !== false ? tarif.etat : null;
        else if (tarif.etat === "ok" || tarif.etat === "sans_prix") {
          const vu = row && row.vu_gestion !== null && row.vu_gestion !== undefined ? Number(row.vu_gestion) : null;
          // Un prix « About » sans tarif chiffré n'en a jamais eu : rien à signaler.
          const jamais = tarif.etat === "sans_prix" && !row && l.aboutFichier;
          if (affiche.montant !== tarif.prix && (!row || vu !== tarif.prix) && !jamais) alerte = tarif.etat === "sans_prix" ? "sans_prix" : "ecart";
        }
      }
      if (!alerte && affiche.t === "prix" && tarif.etat === "ok" && affiche.montant !== courant) {
        const choisiLe = row && row.le ? jourDe(new Date(row.le)) : "";
        if (periode) alerte = !row || choisiLe < debutPeriode(periode, ajd) ? "saison" : null;
        else if (row) {
          // Le site montre encore le prix d'une période pendant laquelle il a été choisi.
          periodeFinie = saisonsDe({ details: tarif.details }).find((s) => nombrePrix(s.prix) === affiche.montant && saisonContient(s, choisiLe)) || null;
          if (periodeFinie) alerte = "saison_finie";
        }
      }
      const aussiDiff = affiche.t === "prix" ? (l.aussi || []).map((id) => tarifDe(id, tarifs)).filter((t) => t.etat === "ok" && t.prix !== affiche.montant) : [];
      // « Publier » le refuserait : un choix « Gestion » qui part doit dire le tarif d'aujourd'hui, actif.
      const bloque = !!row && row.mode === "gestion" && !memeProjection(pub, row) && (tarif.etat !== "ok" || tarif.prix !== brouillon.montant) ? (tarif.etat === "ok" ? "tarif_bouge" : `tarif_${tarif.etat === "efface" || tarif.etat === "non_relie" ? "absent" : tarif.etat}`) : null;
      const o = {
        ...l,
        page: p,
        row,
        version: row ? Number(row.version) : 0,
        tarif,
        brouillon,
        affiche,
        publie,
        site,
        attente,
        bouton,
        alerte,
        bloque,
        vuGestion: row && row.vu_gestion !== null && row.vu_gestion !== undefined ? Number(row.vu_gestion) : null,
        periode,
        periodeFinie,
        paliers: !!tarif.details && paliersDe(tarif.details).length > 0,
        courant,
        aussiDiff,
        ecart: (affiche.t === "prix" && courant !== undefined && courant !== null && affiche.montant !== courant) || aussiDiff.length > 0,
        phraseAFaire: false,
        phraseEcartee: false,
      };
      parCle.set(l.cle, o);
      return o;
    });
    // Chaque ligne connaît sa page composée (ses voisines avec leur état).
    const page = { ...p, lignes };
    for (const o of lignes) o.page = page;
    return page;
  });

  // ---- Les phrases qui citent un montant ----
  const construit = !!etat.publication && liste.publication === etat.publication.id;
  const phrases = new Map();
  for (const p of pages)
    for (const f of p.phrases) {
      if (phrases.has(f.id)) continue;
      const lignes = f.cles.map((c) => parCle.get(c)).filter(Boolean);
      const lue = { ...f, monnaie: liste.monnaie };
      const sansPrix = lignes.filter((l) => l.affiche.t !== "prix");
      const brouillon = reecrites.get(f.id) || null;
      const pub = phrasesPubliees[f.id] || null;
      const auto = texteAutomatique(lue, parCle);
      const permis = montantsPermis(lue, parCle);
      // Seules les phrases à réécrire partent avec « Publier » : ailleurs le site écrit la sienne, et une réécriture gardée est laissée.
      const requise = sansPrix.length > 0 || auto.retire;
      const abandonnee = !requise && [brouillon, pub].some((r) => !!r && r.source === f.texte);
      const phrase = { ...lue, page: p.nom, lignes, requise, abandonnee, auto, permis, refus: liste.refus, brouillon, version: brouillon ? Number(brouillon.version) : 0 };
      const raison = requise ? raisonPhrase(f, brouillon, montantsDisparus(lignes), phrase) : null;
      // Le site a construit cette publication et ne montre pas la réécriture : dit, sans bloquer le reste.
      const ecartee = requise && !raison && !!pub && construit && pub.source === f.texte && brouillon.texte === pub.texte && lisser(f.publie) !== lisser(pub.texte);
      const changee = requise && !raison && (!pub || pub.texte !== brouillon.texte || pub.source !== brouillon.source);
      phrases.set(f.id, { ...phrase, raison, ecartee, changee });
    }
  for (const f of phrases.values()) {
    if (!f.requise || (!f.raison && !f.ecartee)) continue;
    // Les lignes à signaler : sans prix, sinon celles qui ont bougé.
    const sans = f.lignes.filter((l) => l.affiche.t !== "prix");
    const bougees = f.lignes.filter((l) => l.affiche.t === "prix" && l.affiche.montant !== l.montantFichier);
    for (const l of sans.length ? sans : bougees.length ? bougees : f.lignes) (f.raison ? (l.phraseAFaire = true) : (l.phraseEcartee = true));
  }

  // Lignes qui ont un choix mais que le site n'a plus. La base relit quand même le tarif d'un choix « Gestion » qui part : s'il a bougé,
  // « Publier » serait refusé pour une ligne qu'on ne voit plus, à oublier d'abord.
  const disparues = [];
  for (const [cle, row] of choix) {
    if (parCle.has(cle)) continue;
    const tarif = row.mode === "gestion" ? tarifDe(row.prestation, tarifs) : null;
    const bloque = !!tarif && !memeProjection(publies[cle], row) && (tarif.etat !== "ok" || tarif.prix !== Number(row.montant));
    disparues.push({ cle, row, version: Number(row.version), affiche: visible(row), bloque });
  }

  return { pages, lignes: pages.flatMap((p) => p.lignes), phrases: [...phrases.values()], parCle, disparues: disparues.sort((a, b) => a.cle.localeCompare(b.cle)) };
}

// Les montants qu'une phrase pourrait encore citer à tort : ceux des lignes qui n'ont plus de prix, sauf s'ils restent montrés par une autre.
function montantsDisparus(lignes) {
  const montres = new Set(lignes.filter((l) => l.affiche.t === "prix").map((l) => l.affiche.montant));
  const avant = lignes.filter((l) => l.affiche.t !== "prix").flatMap((l) => [l.montantFichier, l.montant, l.publie.t === "prix" ? l.publie.montant : null]);
  return [...new Set(avant.filter((m) => m !== null && m >= 20 && !montres.has(m)))];
}

// Pourquoi une phrase n'est pas réécrite : "vide", "perimee" (le texte du site a changé depuis), "montant" (elle cite un montant que la
// page ne montre pas), "longue" ou "refusee" (le site l'écarterait) ; null quand elle est prête.
export function raisonPhrase(f, brouillon, disparus, { permis = null, refus = [], monnaie = "" } = {}) {
  if (!brouillon || !String(brouillon.texte).trim()) return "vide";
  if (brouillon.source !== f.texte) return "perimee";
  if (String(brouillon.texte).trim() === f.texte.trim()) return "vide";
  if (disparus.some((m) => citeMontant(brouillon.texte, m))) return "montant";
  if (permis && montantsCites(brouillon.texte, monnaie).some((n) => !permis.has(n))) return "montant";
  if (lisser(brouillon.texte).length > PHRASE_MAX) return "longue";
  return refuseParLeSite(brouillon.texte, refus) ? "refusee" : null;
}
// La même règle pour un texte en cours de frappe, et les montants qu'il cite à tort.
export const raisonSaisie = (f, saisie) => raisonPhrase(f, { texte: saisie, source: f.texte }, montantsDisparus(f.lignes), f);
export const montantsFaux = (f, saisie) => {
  const disparus = montantsDisparus(f.lignes).filter((m) => citeMontant(saisie, m));
  return [...new Set([...disparus, ...montantsCites(saisie, f.monnaie).filter((n) => !f.permis.has(n))])];
};

// « 1000 », « 1,000 », « 1’000 » ou « 1 000 », jamais un morceau d'un autre nombre.
export function motifMontant(n) {
  const groupes = String(Math.trunc(n)).replace(/\B(?=(\d{3})+(?!\d))/g, " ").split(" ");
  return new RegExp(`(^|[^\\d.,'’])(${groupes.join("[ \\u00a0\\u202f,.'’]?")})(?![\\d]|[.,'’]\\d)`, "g");
}
export const citeMontant = (t, n) => motifMontant(n).test(String(t));

// ---------- Le texte que le site écrira de lui-même (scripts/prix-site/phrases.mjs du dépôt du site) ----------
const ecrit = (monnaie) => new RegExp(`(?<![\\d.,])(\\d{1,3}(?:,\\d{3})+|\\d+)(?=[\\s\\u00a0]?${monnaie}\\b)`, "g");
// Chaque montant du texte et les lignes qui le composent : ce que la liste dit, sinon la première ligne qui portait ce montant.
function occurrences(f, parCle) {
  return (f.monnaie ? [...f.texte.matchAll(ecrit(f.monnaie))] : []).map((m, i) => {
    const valeur = Number(m[1].replace(/,/g, ""));
    const dit = f.montants && f.montants[i] && f.montants[i].valeur === valeur ? f.montants[i] : null;
    const seule = dit ? null : f.cles.map((c) => parCle.get(c)).find((l) => l && l.montantFichier === valeur);
    const termes = dit ? dit.termes : seule ? [[seule.cle, 1]] : null;
    return { index: m.index, brut: m[1], valeur, termes: termes && termes.length && termes.every(([c]) => parCle.has(c)) ? termes : null };
  });
}
const somme = (termes, parCle) => (termes.every(([c]) => parCle.get(c).affiche.t === "prix") ? termes.reduce((t, [c, n]) => t + parCle.get(c).affiche.montant * n, 0) : null);

// Les montants qu'une réécriture peut citer : ceux des lignes de la phrase, les totaux recalculés, les montants hors lignes (frais).
export function montantsPermis(f, parCle) {
  const permis = new Set();
  for (const c of f.cles) if (parCle.has(c) && parCle.get(c).affiche.t === "prix") permis.add(parCle.get(c).affiche.montant);
  for (const o of occurrences(f, parCle)) {
    const n = o.termes ? somme(o.termes, parCle) : o.valeur;
    if (n !== null) permis.add(n);
  }
  return permis;
}

// Rend { morceaux: [{ t, neuf }], retire } : les montants remplacés (surlignés), la phrase retirée quand un de ses montants disparaît ou
// quand deux montants différents deviennent égaux ou changent d'ordre.
export function texteAutomatique(f, parCle) {
  const montants = occurrences(f, parCle);
  const bornes = [];
  let debut = 0;
  for (const m of f.texte.matchAll(/(?<=[.!?])\s+/g)) (bornes.push([debut, m.index + m[0].length]), (debut = m.index + m[0].length));
  bornes.push([debut, f.texte.length]);
  let retire = false;
  const morceaux = [];
  for (const [a, b] of bornes) {
    const ici = montants.filter((x) => x.index >= a && x.index < b && x.termes).map((x) => ({ ...x, apres: somme(x.termes, parCle) }));
    const disparu = ici.some((x) => x.apres === null) || ici.some((x) => ici.some((y) => x.valeur !== y.valeur && Math.sign(x.apres - y.apres) !== Math.sign(x.valeur - y.valeur)));
    if (disparu) {
      retire = true;
      continue;
    }
    let i = a;
    for (const o of ici) {
      const bouge = o.termes.some(([c]) => parCle.get(c).affiche.montant !== parCle.get(c).montantFichier);
      if (!bouge || o.apres === o.valeur) continue;
      morceaux.push({ t: f.texte.slice(i, o.index), neuf: false }, { t: o.apres.toLocaleString("en-US"), neuf: true });
      i = o.index + o.brut.length;
    }
    morceaux.push({ t: f.texte.slice(i, b), neuf: false });
  }
  const net = morceaux.filter((x) => x.t);
  if (retire && net.length) net[net.length - 1] = { ...net[net.length - 1], t: net[net.length - 1].t.trimEnd() };
  return { morceaux: net, texte: net.map((x) => x.t).join(""), retire };
}

// Une ligne de course (transfert) : ses clés commencent par « taxi| » (contrat avec le site).
export const estCourse = (cle) => cle.startsWith("taxi|");

// ---------- Filtres et comptes ----------
export const FILTRES = ["regarder", "ecarts", "sansprix", "tout"];
export const aRegarder = (l) => !!l.alerte || l.attente || l.phraseAFaire || l.phraseEcartee;
export const passeFiltre = (l, filtre) => (filtre === "regarder" ? aRegarder(l) : filtre === "ecarts" ? l.ecart : filtre === "sansprix" ? l.affiche.t !== "prix" : true);
// Chaque mot tapé se cherche à part (« child kayak »).
export function passeRecherche(l, q) {
  const mots = String(q || "").toLowerCase().split(/\s+/).filter(Boolean);
  const tout = `${l.page.nom} ${l.option} ${l.ligne} ${l.tarif.libelle || ""} ${l.tarif.partenaire || ""}`.toLowerCase();
  return mots.every((m) => tout.includes(m));
}
export const comptes = (vue, marque = "") => {
  const lignes = vue.lignes.filter((l) => !marque || l.page.marque === marque);
  return Object.fromEntries(FILTRES.map((f) => [f, lignes.filter((l) => passeFiltre(l, f)).length]));
};

// Ce qui part avec « Publier » : les lignes qui changent, et les phrases réécrites dont aucune ligne ne change.
export function enAttente(vue) {
  const lignes = vue.lignes.filter((l) => l.attente);
  const phrases = vue.phrases.filter((f) => f.changee && !f.lignes.some((l) => l.attente));
  return { lignes, phrases, n: lignes.length + phrases.length };
}
// Les lignes dont « Publier » serait refusé.
export const bloquees = (vue) => [...vue.lignes, ...vue.disparues].filter((l) => l.bloque);

// ---------- La relecture avant publication ----------
// Le prix d'appel d'une page : sa ligne, sinon (retirée ou sur demande) la première ligne adulte qui garde un prix, comme le site.
export function prixAppel(page, quoi) {
  if (!page.appel) return null;
  const sienne = page.lignes.find((l) => l.cle === page.appel);
  if (sienne && sienne[quoi].t === "prix") return sienne[quoi].montant;
  const autre = page.lignes.find((l) => l.appelPossible && l[quoi].t === "prix");
  return autre ? autre[quoi].montant : null;
}

export function revue(vue) {
  const { lignes: changees } = enAttente(vue);
  const changements = changees.map((l) => ({ ligne: l, avant: l.publie, apres: l.affiche }));

  const avertissements = [];
  const pages = [];
  for (const p of vue.pages) {
    if (!p.lignes.some((l) => l.attente)) continue;
    const ici = [];
    const videe = p.lignes.every((l) => l.affiche.t === "masque");
    for (const o of new Set(p.lignes.map((l) => l.option))) {
      const ls = p.lignes.filter((l) => l.option === o);
      if (videe || !ls.some((l) => l.attente)) continue;
      if (ls.every((l) => l.affiche.t === "masque")) ici.push({ genre: "option", page: p, option: o });
      // Il ne reste qu'un tarif enfant ou un supplément : l'option se vendrait sans son prix principal.
      else if (ls.some((l) => l.appelPossible && l.affiche.t === "masque") && !ls.some((l) => l.appelPossible && l.affiche.t !== "masque"))
        ici.push({ genre: "enfant_seul", page: p, option: o, lignes: ls.filter((l) => l.affiche.t !== "masque") });
    }
    // Toute la page retirée : le site la garde, avec « Price on WhatsApp ».
    if (videe) ici.push({ genre: "page", page: p });
    const avant = prixAppel(p, "publie");
    const apres = prixAppel(p, "affiche");
    if (avant !== apres) ici.push(apres === null ? { genre: "appel_disparait", page: p, avant } : { genre: "appel", page: p, avant, apres });
    avertissements.push(...ici);
    pages.push({ page: p, changements: changements.filter((c) => c.ligne.page === p), avertissements: ici });
  }

  // Les phrases : celles à réécrire d'abord (publication bloquée tant qu'elles ne le sont pas), puis celles dont le montant suit.
  const aReecrire = vue.phrases.filter((f) => f.requise && (f.raison || f.changee || f.ecartee || f.lignes.some((l) => l.attente)));
  const suivent = [];
  for (const f of vue.phrases) {
    if (f.requise || !f.lignes.some((l) => l.attente)) continue;
    if (f.auto.texte !== f.publie) suivent.push({ ...f, morceaux: f.auto.morceaux });
  }

  const manquantes = vue.phrases.filter((f) => f.requise && f.raison);
  return { changements, pages, avertissements, aReecrire, suivent, manquantes, requises: vue.phrases.filter((f) => f.requise).map((f) => f.id) };
}

// ---------- Saisie ----------
// Le montant tapé : lu par lireMontant (montant-calc.mjs), puis entier et plus grand que zéro. Rend { valeur } ou { erreur }.
export function montantSaisi(brut, lire) {
  const lu = lire(brut);
  if (lu.erreur) return lu;
  if (!Number.isInteger(lu.valeur)) return { erreur: "entier" };
  if (lu.valeur <= 0) return { erreur: "zero" };
  if (lu.valeur > MONTANT_PLUS_HAUT) return { erreur: "trop_grand" };
  return { valeur: lu.valeur };
}
export const tropLoin = (montant, prix) => !!prix && (montant > prix * 2 || montant < prix / 2);

// Après « Publier » : le site a-t-il fini sa construction ? "en_ligne", "construit" (en cours), "tarde" ou null (jamais publié).
export function etatBuild({ publication, liste, maintenant = Date.now() }) {
  if (!publication) return null;
  if (liste && liste.publication === publication.id) return "en_ligne";
  const depuis = Date.parse(publication.demande_le || publication.le);
  return maintenant - depuis > ATTENTE_BUILD_MS ? "tarde" : "construit";
}

// L'erreur d'une fonction prix_site_* : { code, cle }.
export function lireErreur(message) {
  const m = /prix_site:([a-z_]+)(?::(.*))?$/.exec(String(message || "").trim());
  return m ? { code: m[1], cle: m[2] || null } : null;
}
