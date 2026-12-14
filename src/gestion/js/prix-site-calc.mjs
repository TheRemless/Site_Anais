// « Prix du site » (migration 330) : la logique pure, partagée par l'écran, la démonstration et les tests. Trois états pour une ligne de prix :
//   - site    : ce que le site montre aujourd'hui (sa liste, prix-site.json) ;
//   - publié  : ce que la dernière publication lui demande (sans choix publié : le prix des fichiers du site) ;
//   - brouillon : les choix en cours, partagés entre administratrices (sans choix : le prix des fichiers).
// « À publier » compare le brouillon au publié. « À regarder » compare le brouillon aux tarifs de Gestion. Aucune dépendance au navigateur.

export const VERSION_LISTE = 1;
export const MODES = ["gestion", "autre", "demande", "masque"];
export const MONTANT_PLUS_HAUT = 10000000;
// Le site écarte une réécriture plus longue, avec « < » ou « > », ou avec une tournure que son contrôle refuse : la phrase qui citait un
// montant retiré disparaîtrait alors de la page. Mêmes règles que scripts/prix-site/phrases.mjs et scripts/mots-bannis.mjs du dépôt du site
// (les tournures propres à un lieu ou à une marque ne sont pas recopiées : « écartée » se voit après la construction).
export const PHRASE_MAX = 1000;
const REFUSES = [
  /[<>]/, /TODO\(client\)|\[À (CONFIRMER|VÉRIFIER)/, /\bno hidden fees\b/i, /\bdiscover(?! basic diver)\w*/i, /\bexplor(?:e|es|ed|ing|ation)\b/i,
  /\b(?:unforgettable|breathtaking|stunning|paradise|nestled|vibrant|curated|memories|nobody)\b/i, /\bhidden gems?\b/i, /\bcrystal[- ]clear\b/i,
  /\bimmers(?:e|es|ed|ing|ive|ion)\b/i, /\bembark\w*/i, /\bseamless\w*/i, /\b(?:hassle|stress)[- ]free\b/i, /\bworld[- ]class\b/i, /\bdream\w*/i,
  /\bwhether you(?:'|’)re\b/i, /\blook no further\b/i, /\bready to [^?.!<]{1,60}\?/i, /\bplanning a [^?.!<]{1,60}\?/i, /\bsomething else in mind\b/i,
  /\ba bit of everything\b/i, /\btime to do nothing\b/i, /\bthe way the island does it\b/i, /\blearn more\b/i, /\bquestions we get about this trip\b/i,
  /\b\d{1,2}h\d{2}\b/, /\bbook now\b/i, /→/, /——/,
];
// La tournure refusée par le site, ou "".
export const refuseParLeSite = (t) => (REFUSES.map((re) => re.exec(String(t))).find(Boolean) || [""])[0];
// Une construction du site prend quelques minutes : au-delà, l'écran le dit et propose de relancer.
export const ATTENTE_BUILD_MS = 10 * 60 * 1000;

const texte = (v) => (typeof v === "string" ? v : "");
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
      });
    }
    const phrases = [];
    for (const f of Array.isArray(p.phrases) ? p.phrases : []) {
      if (!f || typeof f.id !== "string" || !f.id || typeof f.texte !== "string" || !Array.isArray(f.cles)) continue;
      phrases.push({ id: f.id, ou: texte(f.ou), texte: f.texte, publie: typeof f.texte_publie === "string" ? f.texte_publie : f.texte, cles: f.cles.filter((c) => typeof c === "string") });
    }
    if (!lignes.length && !phrases.length) continue;
    pages.push({ id: texte(p.id), marque: texte(p.marque), nom: texte(p.nom) || texte(p.id), url: texte(p.url), appel: typeof p.appel === "string" ? p.appel : null, lignes, phrases });
  }
  if (!pages.some((p) => p.lignes.length)) return { erreur: "illisible" };
  return { liste: { publication: typeof json.publication === "string" ? json.publication : null, construitLe: texte(json.construit_le), pages } };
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
// liste : lireListe().liste ; etat : prix_site_ouvrir() ; tarifs : Map des tarifs des entreprises du site.
export function composer({ liste, etat, tarifs }) {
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
      // Le bouton enfoncé : le choix, sinon ce que le prix des fichiers ressemble le plus à.
      const bouton = row ? row.mode : base.mode === "demande" ? "demande" : tarif.etat === "ok" && tarif.prix === base.montant && !base.about ? "gestion" : "autre";
      let alerte = null;
      if (affiche.t === "prix") {
        if (tarif.etat === "inactif" || tarif.etat === "efface") alerte = !row || row.vu_actif !== false ? tarif.etat : null;
        else if (tarif.etat === "ok" || tarif.etat === "sans_prix") {
          const vu = row && row.vu_gestion !== null && row.vu_gestion !== undefined ? Number(row.vu_gestion) : null;
          if (affiche.montant !== tarif.prix && (!row || vu !== tarif.prix)) alerte = tarif.etat === "sans_prix" ? "sans_prix" : "ecart";
        }
      }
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
        ecart: affiche.t === "prix" && tarif.prix !== undefined && tarif.prix !== null && affiche.montant !== tarif.prix,
        phraseAFaire: false,
      };
      parCle.set(l.cle, o);
      return o;
    });
    return { ...p, lignes };
  });

  // ---- Les phrases qui citent un montant ----
  const construit = !!etat.publication && liste.publication === etat.publication.id;
  const phrases = new Map();
  for (const p of pages)
    for (const f of p.phrases) {
      if (phrases.has(f.id)) continue;
      const lignes = f.cles.map((c) => parCle.get(c)).filter(Boolean);
      const sansPrix = lignes.filter((l) => l.affiche.t !== "prix");
      const brouillon = reecrites.get(f.id) || null;
      const requise = sansPrix.length > 0;
      const pub = phrasesPubliees[f.id] || null;
      // Le site a construit cette publication et ne montre pas la réécriture : il l'a écartée.
      const ecartee = !!pub && construit && pub.source === f.texte && f.publie.trim() !== pub.texte.trim();
      let raison = requise ? raisonPhrase(f, brouillon, montantsDisparus(lignes)) : null;
      if (requise && !raison && ecartee && brouillon.texte === pub.texte) raison = "ecartee";
      const changee = requise && !raison && (!pub || pub.texte !== brouillon.texte || pub.source !== brouillon.source);
      phrases.set(f.id, { ...f, page: p.nom, lignes, requise, raison, brouillon, version: brouillon ? Number(brouillon.version) : 0, changee });
    }
  for (const f of phrases.values()) if (f.requise && f.raison) for (const l of f.lignes) if (l.affiche.t !== "prix") l.phraseAFaire = true;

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

// Pourquoi une phrase n'est pas réécrite : "vide", "perimee" (le texte du site a changé depuis), "montant" (elle cite encore un montant
// retiré), "longue" ou "refusee" (le site l'écarterait) ; null quand elle est prête.
export function raisonPhrase(f, brouillon, disparus) {
  if (!brouillon || !String(brouillon.texte).trim()) return "vide";
  if (brouillon.source !== f.texte) return "perimee";
  if (String(brouillon.texte).trim() === f.texte.trim()) return "vide";
  if (disparus.some((m) => citeMontant(brouillon.texte, m))) return "montant";
  if (String(brouillon.texte).trim().length > PHRASE_MAX) return "longue";
  return refuseParLeSite(brouillon.texte) ? "refusee" : null;
}
export const montantsRetires = (phrase) => montantsDisparus(phrase.lignes);

// « 1000 », « 1,000 », « 1’000 » ou « 1 000 », jamais un morceau d'un autre nombre.
export function motifMontant(n) {
  const groupes = String(Math.trunc(n)).replace(/\B(?=(\d{3})+(?!\d))/g, " ").split(" ");
  return new RegExp(`(^|[^\\d.,'’])(${groupes.join("[ \\u00a0\\u202f,.'’]?")})(?![\\d]|[.,'’]\\d)`, "g");
}
export const citeMontant = (t, n) => motifMontant(n).test(String(t));

// Le texte tel que le site l'écrira : le site part du texte de ses fichiers et y remplace chaque montant par celui de sa ligne (la première
// qui porte ce montant). Rend des morceaux [{ t, neuf }] pour surligner ce qui change. Un seul passage : un montant remplacé ne l'est
// jamais une seconde fois. L'écriture du montant (avec ou sans séparateur de milliers) est gardée.
export function suivreMontants(t, lignes) {
  const vus = new Set();
  const nouveaux = [];
  let texte = String(t);
  for (const l of lignes) {
    const avant = l.montantFichier;
    if (l.affiche.t !== "prix" || avant === null || vus.has(avant)) continue;
    vus.add(avant);
    if (l.affiche.montant === avant) continue;
    texte = texte.replace(motifMontant(avant), (tout, debut, trouve) => {
      const sep = (trouve.match(/[^\d]/) || [""])[0];
      nouveaux.push(String(l.affiche.montant).replace(/\B(?=(\d{3})+(?!\d))/g, sep));
      return `${debut}\u0000${nouveaux.length - 1}\u0000`;
    });
  }
  return texte.split("\u0000").map((x, i) => (i % 2 ? { t: nouveaux[Number(x)], neuf: true } : { t: x, neuf: false })).filter((x) => x.t);
}

// Une ligne de course (transfert) : ses clés commencent par « taxi| » (contrat avec le site).
export const estCourse = (cle) => cle.startsWith("taxi|");

// ---------- Filtres et comptes ----------
export const FILTRES = ["regarder", "ecarts", "sansprix", "tout"];
export const aRegarder = (l) => !!l.alerte || l.attente || l.phraseAFaire;
export const passeFiltre = (l, filtre) => (filtre === "regarder" ? aRegarder(l) : filtre === "ecarts" ? l.ecart : filtre === "sansprix" ? l.affiche.t !== "prix" : true);
export function passeRecherche(l, q) {
  const t = String(q || "").trim().toLowerCase();
  if (!t) return true;
  return `${l.page.nom} ${l.option} ${l.ligne} ${l.tarif.libelle || ""} ${l.tarif.partenaire || ""}`.toLowerCase().includes(t);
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
export function revue(vue) {
  const { lignes: changees } = enAttente(vue);
  const changements = changees.map((l) => ({ ligne: l, avant: l.publie, apres: l.affiche }));

  const avertissements = [];
  for (const p of vue.pages) {
    const videe = p.lignes.length > 0 && p.lignes.every((l) => l.affiche.t === "masque");
    for (const o of new Set(p.lignes.map((l) => l.option))) {
      const ls = p.lignes.filter((l) => l.option === o);
      if (!videe && ls.some((l) => l.attente) && ls.every((l) => l.affiche.t === "masque")) avertissements.push({ genre: "option", page: p, option: o });
    }
    // Toute la page retirée : le site la garde, avec « Price on WhatsApp ».
    if (videe && p.lignes.some((l) => l.attente)) avertissements.push({ genre: "page", page: p });
    const appel = p.appel ? p.lignes.find((l) => l.cle === p.appel) : null;
    if (appel && appel.attente && appel.publie.t === "prix") avertissements.push(appel.affiche.t === "prix" ? { genre: "appel", page: p, avant: appel.publie.montant, apres: appel.affiche.montant } : { genre: "appel_disparait", page: p, avant: appel.publie.montant });
  }

  // Les phrases : celles à réécrire d'abord (publication bloquée tant qu'elles ne le sont pas), puis celles dont le montant suit.
  const aReecrire = vue.phrases.filter((f) => f.requise && (f.raison || f.changee || f.lignes.some((l) => l.attente)));
  const suivent = [];
  for (const f of vue.phrases) {
    if (f.requise || !f.lignes.some((l) => l.attente)) continue;
    const morceaux = suivreMontants(f.texte, f.lignes);
    if (morceaux.map((m) => m.t).join("") !== f.publie) suivent.push({ ...f, morceaux });
  }

  const manquantes = vue.phrases.filter((f) => f.requise && f.raison);
  return { changements, avertissements, aReecrire, suivent, manquantes, requises: vue.phrases.filter((f) => f.requise).map((f) => f.id) };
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
