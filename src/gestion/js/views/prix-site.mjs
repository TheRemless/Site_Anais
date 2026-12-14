// « Prix du site » (migration 330) : pour chaque ligne de prix du site public, ce qu'il montre (le tarif de Gestion, un autre montant,
// « On request » ou rien). Les choix forment un brouillon partagé ; rien ne change sur le site sans « Publier ». La liste des lignes vient
// du site (prix-site.json), les tarifs sont ceux déjà lus par l'outil (en lecture seule ici). Les calculs sont dans prix-site-calc.mjs, les
// écritures dans des fonctions de la base (prix_site_*), qui contrôlent les droits et l'état lu.
import { etat, poserGarde, synchroniser, reglagesDe } from "../etat.mjs";
import { h, modal, toast, icone, confirmer } from "../ui.mjs";
import { tr, N_, pluriel, localeActive } from "../i18n.mjs";
import { formatNombre } from "../calc.mjs";
import { lireMontant } from "../montant-calc.mjs";
import { refusSaisie } from "./champ-montant.mjs";
import { vide } from "./commun.mjs";
import {
  lireListe, composer, comptes, passeFiltre, passeRecherche, enAttente, bloquees, revue, montantSaisi, tropLoin, etatBuild,
  lireErreur, raisonSaisie, montantsFaux, memeVisible, estCourse, refuseParLeSite, PHRASE_MAX,
} from "../prix-site-calc.mjs";
import { libelleUnite } from "../partenaires-calc.mjs";

const CSS = "css/prix-site.css";
const FILTRES = [["regarder", N_("À regarder")], ["ecarts", N_("Écarts")], ["sansprix", N_("Sans prix")], ["tout", N_("Tout")]];
const OU = {
  titre: N_("Titre Google"), meta: N_("Description Google"), chapeau: N_("Chapeau de la page"), accroche: N_("Accroche de la carte"),
  faits: N_("Encadré des faits"), faq: N_("Questions fréquentes"), option: N_("Texte d'une option"), journee: N_("Déroulé de la journée"),
  accueil: N_("Page d'accueil"), texte: N_("Texte de la page"),
};
const REFUS_SAISIE = { entier: N_("Un nombre entier, sans centimes."), zero: N_("Le montant doit être plus grand que zéro."), trop_grand: N_("Montant trop grand.") };

const majuscule = (t) => t.charAt(0).toUpperCase() + t.slice(1);
const quand = (iso) => new Date(iso).toLocaleString(localeActive(), { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
const horsLigne = () => typeof navigator !== "undefined" && navigator.onLine === false;
const identifiant = () => (globalThis.crypto && crypto.randomUUID ? crypto.randomUUID() : "xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx".replace(/x/g, () => Math.floor(Math.random() * 16).toString(16)));

function chargerCss() {
  if (!document.querySelector(`link[data-feuille="prix-site"]`)) document.head.append(h("link", { rel: "stylesheet", "data-feuille": "prix-site", href: new URL(CSS, document.baseURI).href }));
}

// Ce que la personne a sous les yeux (filtre, recherche, pages ouvertes, hauteur) et la dernière lecture, gardés d'une visite à l'autre.
let memoire = null;
function memoireDe() {
  const cle = (etat.session || {}).id || "";
  if (!memoire || memoire.cle !== cle) memoire = { cle, filtre: "regarder", marque: "", q: "", ouverts: new Set(), donnees: null, luLe: 0, saisies: new Map(), hauteur: null };
  return memoire;
}

// La liste que le site publie à chaque construction. En démonstration, elle vient du navigateur.
async function telecharger(url) {
  const arret = new AbortController();
  const delai = setTimeout(() => arret.abort(), 12000);
  try {
    const rep = await fetch(url, { cache: "no-store", credentials: "omit", signal: arret.signal });
    if (!rep.ok) throw new Error(String(rep.status));
    return await rep.json();
  } finally {
    clearTimeout(delai);
  }
}
async function lireLaListe(etatSite) {
  let json;
  try {
    json = etat.store.mode === "demo" ? await etat.store.prixSite("liste") : await telecharger(etatSite.liste_url);
  } catch {
    return { listeErreur: "absente" };
  }
  const r = lireListe(json);
  return r.liste ? { liste: r.liste } : { listeErreur: r.erreur };
}
async function lireDonnees() {
  const etatSite = await etat.store.prixSite("ouvrir");
  if (!etatSite) return { acces: false };
  return { acces: true, etat: etatSite, ...(await lireLaListe(etatSite)) };
}

function tarifsDe(etatSite) {
  const entites = new Set(etatSite.entites);
  const noms = new Map((etat.brut.partenaires || []).map((p) => [p.id, p.nom]));
  return new Map((etat.brut.prestations || []).filter((p) => entites.has(p.entite_id)).map((p) => [p.id, { prix: p.prix_vente, actif: p.actif, libelle: p.libelle_en || p.libelle, partenaire: noms.get(p.partenaire_id) || "", partenaireId: p.partenaire_id, entiteId: p.entite_id, unite: p.unite, details: p.details }]));
}

const hote = (url) => {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
};

export function vuePrixSite() {
  chargerCss();
  const m = memoireDe();
  const racine = h("div", { class: "px", "data-titre": tr("Prix du site"), "data-large": true });
  let vueCalc = null; // composer() de la dernière lecture
  let file = Promise.resolve(); // les écritures passent l'une après l'autre
  let enCours = 0;
  let fenetre = null; // { fermer, rafraichir() } de la fenêtre « Revoir »
  let surprise = false; // un collègue a écrit entre deux de nos écritures
  // La devise des entreprises du site (les montants du site sont dans leur monnaie).
  let devise = "";
  // Le montant et sa devise ne se coupent jamais à la ligne.
  const thb = (n) => `${formatNombre(n)}\u00a0${devise}`;
  // Ce que le site montre. « On request » et « About » sont les mots du site (en anglais).
  const montre = (v) => (v.t === "demande" ? "On request" : v.t === "masque" ? tr("Masqué") : `${v.about ? "About " : ""}${thb(v.montant)}`);
  // Versions posées par nos écritures depuis le dernier dessin : l'écran montre encore les anciennes.
  const mesVersions = new Map();
  const enFile = new Map(); // phrases dont l'enregistrement attend son tour
  // Un redessin pendant un appui (la saisie enregistrée à la sortie du champ) remplacerait le bouton visé : le clic serait perdu.
  let appui = false;
  let aDessiner = false;
  const appuyer = () => (appui = true);
  const relacher = () => setTimeout(() => {
    appui = false;
    if (aDessiner) dessiner();
  }, 0);

  // ---------- Parties fixes ----------
  const sous = h("p", { class: "sous" });
  const voirSite = h("a", { class: "px-voir", target: "_blank", rel: "noopener", hidden: true }, tr("Voir le site"));
  const zonePub = h("div", { class: "px-pub", role: "status", "aria-live": "polite" });
  const boutonsFiltre = FILTRES.map(([cle, libelle]) => h("button", { type: "button", "data-filtre": cle, "data-f": `filtre-${cle}`, "aria-pressed": "false", onclick: () => ((m.filtre = cle), dessiner()) }, tr(libelle), h("b", null, "")));
  const choixMarque = h("select", { class: "px-marque", "aria-label": tr("Marque"), onchange: (e) => ((m.marque = e.target.value), dessiner()) });
  const recherche = h("input", { class: "px-recherche", type: "search", placeholder: tr("Chercher"), "aria-label": tr("Chercher une ligne"), oninput: (e) => {
    m.q = e.target.value;
    if (m.q && m.filtre !== "tout") m.filtre = "tout";
    dessiner();
  } });
  const outils = h("div", { class: "px-outils", "data-pas-saisie": true, hidden: true }, h("div", { class: "px-filtres", role: "group", "aria-label": tr("Filtre") }, boutonsFiltre), choixMarque, recherche);
  const colonnes = h("div", { class: "px-colonnes", "aria-hidden": "true", hidden: true }, h("span", null, tr("Ligne du site")), h("span", null, tr("Prix de Gestion")), h("span", null, tr("Sur le site")), h("span", null, tr("Ce que le site montre")));
  const zone = h("div", { class: "px-liste" });
  const barre = h("div", { class: "px-barre", role: "region", "aria-label": tr("Changements à publier"), hidden: true });
  racine.append(h("div", { class: "entete" }, h("div", null, h("h1", null, tr("Prix du site")), sous), h("div", { class: "entete-actions" }, voirSite)), zonePub, outils, colonnes, zone, barre);

  // ---------- Lecture ----------
  async function recharger({ silencieux = false } = {}) {
    try {
      const d = await lireDonnees();
      m.donnees = d;
      m.luLe = Date.now();
      calculer();
    } catch (err) {
      // Une relecture silencieuse qui échoue garde ce qui est à l'écran.
      if (silencieux && m.donnees && m.donnees.acces) return;
      m.donnees = { erreur: err };
    }
    dessiner();
  }
  // Seulement la liste du site : pour suivre la construction après « Publier ».
  async function relireListe() {
    if (!m.donnees || !m.donnees.etat) return;
    const r = await lireLaListe(m.donnees.etat);
    if (r.liste) ((m.donnees.liste = r.liste), delete m.donnees.listeErreur);
    calculer();
    dessiner();
  }

  // ---------- Écritures ----------
  const nomLigne = (cle) => {
    const l = vueCalc && vueCalc.parCle.get(cle);
    return l ? [l.page.nom, nomCourt(l)].filter(Boolean).join(", ") : cle;
  };
  // La ligne « From » d'un trajet est son prix d'appel.
  const libelleLigne = (l) => (l.cle.startsWith("taxi|") && l.cle.endsWith("|from") ? tr("Prix d'appel") : l.ligne);
  const nomCourt = (l) => [l.option, libelleLigne(l)].filter(Boolean).join(", ");
  function messageErreur(err) {
    if (horsLigne() || /failed to fetch|networkerror|load failed/i.test(String(err && err.message))) return tr("Hors connexion : rien n'a été enregistré.");
    const e = lireErreur(err && err.message);
    if (!e) return String((err && err.message) || err);
    const ligne = e.cle ? nomLigne(e.cle) : "";
    const phrases = {
      collegue: tr("Un collègue a changé quelque chose entre-temps. La liste est relue : vérifiez, puis recommencez."),
      tarif_bouge: tr("Le tarif de « {ligne} » vient de changer dans Gestion. La liste est relue : choisissez à nouveau.", { ligne }),
      tarif_inactif: tr("Le tarif de « {ligne} » est désactivé dans Gestion.", { ligne }),
      tarif_absent: tr("Le tarif de « {ligne} » n'existe plus dans Gestion.", { ligne }),
      tarif_sans_prix: tr("Le tarif de « {ligne} » n'a pas de prix.", { ligne }),
      tarif_centimes: tr("Le tarif de « {ligne} » a des centimes : le site ne montre que des nombres entiers.", { ligne }),
      montant: tr("Le montant de « {ligne} » doit être un nombre entier plus grand que zéro.", { ligne }),
      phrase: tr("Une phrase du site reste à réécrire avant de publier."),
      phrase_longue: tr("Cette phrase est trop longue ({max} caractères au plus).", { max: PHRASE_MAX }),
      rien: tr("Rien n'a changé depuis la dernière publication."),
      droit: tr("Les prix du site se règlent par l'administration des entreprises du site."),
      publication: tr("Cette publication n'existe plus."),
      trop_tot: tr("La construction vient d'être demandée. Attendez deux minutes."),
    };
    return phrases[e.code] || tr("La demande a été refusée.");
  }
  // L'état composé suit chaque réponse, même quand le dessin attend (un appui en cours).
  function calculer() {
    const d = m.donnees;
    vueCalc = null;
    if (!d || !d.etat || !d.liste) return;
    devise = (reglagesDe(d.etat.entites[0]) || {}).devise || "";
    vueCalc = composer({ liste: d.liste, etat: d.etat, tarifs: tarifsDe(d.etat) });
  }
  function appliquer(r) {
    const avant = m.donnees.etat.rev;
    if (r.rev_avant !== undefined && r.rev_avant !== avant) surprise = true;
    m.donnees.etat = r;
    calculer();
  }
  // Une écriture à la fois ; `faire` est appelée à son tour, avec l'état d'alors.
  function ecrire(faire, { succes = null, silencieux = false } = {}) {
    if (horsLigne()) return toast(tr("Hors connexion : rien ne s'enregistre pour l'instant."), true), Promise.resolve(false);
    enCours++;
    racine.dataset.occupe = "";
    const suite = file.then(async () => {
      try {
        const r = await faire();
        if (r) appliquer(r);
        if (r && surprise && !silencieux && !fenetre) toast(tr("Un collègue a changé un choix : la liste est à jour."));
        if (succes) succes();
        return true;
      } catch (err) {
        toast(messageErreur(err), true);
        const e = lireErreur(err && err.message);
        // L'état à l'écran n'était plus le bon : tarifs (outil) et brouillon (base) sont relus.
        if (e && e.code.startsWith("tarif")) await synchroniser().catch(() => {});
        if (e) await recharger({ silencieux: true });
        if (e && e.code === "collegue") surprise = true;
        // La fenêtre « Revoir » montre l'état relu (ce que la personne a tapé reste dans ses champs).
        if (e && fenetre) fenetre.remplir();
        return false;
      }
    }).finally(() => {
      if (!--enCours) delete racine.dataset.occupe;
      if (fenetre) fenetre.majPied();
      dessiner();
    });
    file = suite.catch(() => {});
    return suite;
  }
  const site = () => m.donnees.etat.site;
  const lu = (cle, vue) => (mesVersions.has(cle) ? mesVersions.get(cle) : vue);
  // `gestes` : une liste, ou une fonction qui la fabrique à son tour (un montant tapé juste avant est alors pris en compte).
  async function poserChoix(gestes, options) {
    return ecrire(async () => {
      const liste = (typeof gestes === "function" ? gestes() : gestes).map((g) => ({ ...g, lu: lu(g.cle, g.lu) }));
      const r = await etat.store.prixSite("ecrire", { p_site: site(), p_gestes: liste });
      for (const g of liste) mesVersions.set(g.cle, ((r.choix || []).find((c) => c.cle === g.cle) || {}).version || 0);
      return r;
    }, options);
  }
  // `l` : la ligne que la personne a touchée (la version qu'elle a vue, le tarif qu'elle a vu).
  const geste = (l, mode, extra = {}) => ({ cle: l.cle, lu: l.version, mode, prestation: l.prestation, ...extra });
  const alors = (l) => (vueCalc && vueCalc.parCle.get(l.cle)) || l;

  // Le montant à reprendre quand on passe à « Autre » : celui montré, sinon le publié, sinon celui des fichiers, sinon le tarif.
  const montantDepart = (l) => (l.affiche.t === "prix" ? l.affiche.montant : l.publie.t === "prix" ? l.publie.montant : l.montantFichier ?? (l.tarif.prix && Number.isInteger(l.tarif.prix) ? l.tarif.prix : null));
  function choisir(l, mode) {
    m.ouverts.add(l.page.id);
    m.saisies.delete(l.cle);
    if (mode === "gestion") return poserChoix([geste(l, "gestion", { attendu: l.tarif.prix })]);
    if (mode === "autre") {
      if (montantDepart(alors(l)) === null) {
        m.saisies.set(l.cle, { ouvert: true, texte: "" });
        dessiner();
        return zone.querySelector(`[data-f="montant:${CSS_echappe(l.cle)}"]`)?.focus();
      }
      return poserChoix(() => {
        const x = alors(l);
        return [geste(l, "autre", { montant: montantDepart(x), about: x.affiche.t === "prix" && x.affiche.about })];
      });
    }
    return poserChoix([geste(l, mode)]);
  }
  const garder = (l) => poserChoix(() => {
    const x = alors(l);
    return [geste(l, "autre", { montant: montantDepart(x), about: x.affiche.t === "prix" && x.affiche.about })];
  });
  const retirer = (lignes) => (m.ouverts.add(lignes[0].page.id), poserChoix(() => lignes.map((l) => geste(alors(l), "masque"))));
  const annulerLigne = (l) => (m.saisies.delete(l.cle), poserChoix([{ cle: l.cle, lu: l.version, geste: "annuler" }]));
  async function annulerTout() {
    const lignes = vueCalc.lignes.filter((l) => l.attente);
    const phrases = enAttente(vueCalc).phrases;
    const n = lignes.length + phrases.length;
    if (!(await confirmer(pluriel(n, N_("Annuler le changement non publié ? S'il vient d'un collègue, il part aussi."), N_("Annuler les {n} changements non publiés ? Ceux d'un collègue partent aussi.")), tr("Annuler les changements"), true, tr("Garder")))) return;
    m.saisies.clear();
    if (lignes.length) await poserChoix(lignes.map((l) => ({ cle: l.cle, lu: l.version, geste: "annuler" })));
    const publiees = (m.donnees.etat.publication && m.donnees.etat.publication.phrases) || {};
    if (phrases.length) await ecrire(() => etat.store.prixSite("reecrire", { p_site: site(), p_phrases: phrases.map((f) => ({ id: f.id, lu: f.version, texte: (publiees[f.id] || {}).texte || "", source: (publiees[f.id] || {}).source || f.texte })) }));
  }

  // ---------- Saisie d'un montant ----------
  function saisirMontant(l, entree) {
    const brut = entree.value;
    if (!brut.trim() && !l.row) return void (m.saisies.delete(l.cle), dessiner());
    const r = montantSaisi(brut, lireMontant);
    if (r.erreur) {
      m.saisies.set(l.cle, { ouvert: true, texte: brut, erreur: REFUS_SAISIE[r.erreur] ? tr(REFUS_SAISIE[r.erreur]) : r.erreur === "vide" ? tr("Écrivez le montant à montrer.") : refusSaisie(brut, r.erreur) });
      return dessiner();
    }
    m.saisies.delete(l.cle);
    if (l.row && l.row.mode === "autre" && Number(l.row.montant) === r.valeur) return dessiner();
    return poserChoix(() => [geste(l, "autre", { montant: r.valeur, about: alors(l).brouillon.about })]);
  }

  // ---------- Une ligne ----------
  const lienTarif = (l) => (l.tarif.partenaireId ? `#/partenaire/${l.tarif.partenaireId}?entite=${l.tarif.entiteId}` : `#/tarifs?entite=${l.tarif.entiteId}`);
  function celluleGestion(l) {
    const t = l.tarif;
    const etiquette = h("span", { class: "px-etiq" }, tr("Gestion"));
    if (t.etat === "non_relie") return h("div", { class: "px-val" }, etiquette, h("em", { class: "vide-prix" }, tr("Pas relié")), h("span", null, tr("à un tarif Gestion")));
    if (t.etat === "efface") return h("div", { class: "px-val" }, etiquette, h("em", { class: "vide-prix" }, tr("Effacé")), h("span", null, tr("tarif supprimé")));
    const montant = t.prix === null ? h("em", { class: "vide-prix" }, tr("Aucun prix")) : h("em", { class: l.ecart ? "ecart" : "" }, thb(t.prix));
    // L'unité du tarif se lit sous son prix : un tarif pour un groupe n'est pas un prix par personne.
    const sousTexte = t.etat === "inactif" ? tr("Tarif désactivé") : [t.unite ? libelleUnite(t.unite) : "", t.partenaire || t.libelle].filter(Boolean).join(", ");
    const enPlus = [
      l.periode ? h("span", { class: "px-periode" }, tr("En ce moment {prix} ({periode})", { prix: thb(l.periode.prix), periode: l.periode.nom || tr("période") })) : null,
      !l.periode && l.paliers ? h("span", null, tr("Prix de groupe à part")) : null,
      ...l.aussiDiff.map((a) => h("span", { class: "px-periode" }, tr("Aussi {prix} ({tarif})", { prix: thb(a.prix), tarif: a.libelle }))),
    ];
    return h("a", { class: "px-val px-tarif", href: lienTarif(l), "data-f": `tarif:${l.cle}`, title: [t.partenaire, t.libelle].filter(Boolean).join(", "), "aria-label": tr("Voir le tarif de {ligne}", { ligne: nomLigne(l.cle) }), onclick: () => (m.hauteur = window.scrollY) }, etiquette, montant, h("span", { class: "px-source" }, sousTexte), enPlus);
  }

  function alerteDe(l) {
    const message = (t) => h("span", { class: "px-message" }, t);
    const fort = (libelle, action, cle) => h("button", { type: "button", class: "fort", "data-f": `${cle}:${l.cle}`, onclick: action }, libelle);
    const doux = (libelle, action, cle) => h("button", { type: "button", "data-f": `${cle}:${l.cle}`, onclick: action }, libelle);
    const montant = l.affiche.t === "prix" ? montre(l.affiche) : "";
    if (l.alerte === "ecart") {
      const prix = thb(l.tarif.prix);
      const passe = l.vuGestion !== null && l.vuGestion !== l.tarif.prix;
      const phrase = l.attente
        ? passe ? tr("Gestion est passé à {prix}. Après publication : {montant}.", { prix, montant }) : tr("Gestion dit {prix}. Après publication : {montant}.", { prix, montant })
        : passe ? tr("Gestion est passé à {prix}. Le site montre encore {montant}.", { prix, montant }) : tr("Gestion dit {prix}. Le site montre {montant}.", { prix, montant });
      const entier = Number.isInteger(l.tarif.prix);
      const unite = l.tarif.unite ? tr(" Ce prix est {unite}.", { unite: libelleUnite(l.tarif.unite) }) : "";
      return [message(entier ? `${phrase}${unite}` : tr("{phrase} Le tarif a des centimes : le site ne montre que des nombres entiers.", { phrase })), entier ? fort(tr("Prendre {montant}", { montant: prix }), () => choisir(l, "gestion"), "prendre") : null, doux(tr("Garder {montant}", { montant }), () => garder(l), "garder")];
    }
    if (l.alerte === "sans_prix") return [message(tr("Le tarif n'a plus de prix dans Gestion. Le site montre {montant}.", { montant })), fort("On request", () => choisir(l, "demande"), "demande"), doux(tr("Garder {montant}", { montant }), () => garder(l), "garder")];
    if (l.alerte === "saison" || l.alerte === "saison_finie") {
      const prix = thb(l.courant);
      const phrase = l.alerte === "saison"
        ? tr("« {periode} » est en cours : Gestion vend {prix}. Le site montre {montant}.", { periode: l.periode.nom || tr("période"), prix, montant })
        : tr("« {periode} » est finie : Gestion vend {prix}. Le site montre encore {montant}.", { periode: l.periodeFinie.nom || tr("période"), prix, montant });
      // Le prix habituel reste relié au tarif ; un prix de période est un montant écrit, à reprendre après la période.
      const prendre = () => (l.courant === l.tarif.prix ? choisir(l, "gestion") : (m.ouverts.add(l.page.id), poserChoix([geste(l, "autre", { montant: l.courant, about: l.brouillon.about })])));
      return [message(phrase), Number.isInteger(l.courant) ? fort(tr("Prendre {montant}", { montant: prix }), prendre, "prendre") : null, doux(tr("Garder {montant}", { montant }), () => garder(l), "garder")];
    }
    if (l.alerte === "inactif" || l.alerte === "efface") {
      // Retirer la ligne principale d'une option laisserait son tarif enfant seul : toute l'option part.
      const soeurs = l.page.lignes.filter((x) => x.option === l.option && x.cle !== l.cle && x.affiche.t !== "masque");
      const seule = l.appelPossible && soeurs.length && !soeurs.some((x) => x.appelPossible);
      return [message(l.alerte === "inactif" ? tr("Ce tarif a été désactivé dans Gestion. Le site le vend toujours à {montant}.", { montant }) : tr("Ce tarif a été supprimé de Gestion. Le site le vend toujours à {montant}.", { montant })), seule ? fort(tr("Retirer toute l'option"), () => retirer([l, ...soeurs]), "retirer") : fort(tr("Retirer du site"), () => choisir(l, "masque"), "retirer"), doux(tr("Laisser en vente"), () => garder(l), "laisser")];
    }
    return null;
  }

  function saisieDe(l) {
    const s = m.saisies.get(l.cle);
    const valeur = s ? s.texte : l.affiche.t === "prix" ? formatNombre(l.affiche.montant) : "";
    const lue = s ? null : l.affiche.t === "prix" ? l.affiche.montant : null;
    const avert = lue !== null && l.tarif.prix && tropLoin(lue, l.tarif.prix) ? tr("Plus du double ou moins de la moitié du prix de Gestion. À vérifier.") : null;
    const entree = h("input", { type: "text", inputmode: "numeric", autocomplete: "off", enterkeyhint: "done", value: valeur, "data-avant": valeur, "data-f": `montant:${l.cle}`, "aria-invalid": s && s.erreur ? "true" : null, onchange: (e) => saisirMontant(l, e.target), onkeydown: (e) => e.key === "Enter" && e.target.blur() });
    return [
      s && s.erreur ? h("span", { class: "px-message", role: "alert" }, s.erreur) : avert ? h("span", { class: "px-message" }, avert) : null,
      h("label", null, tr("Prix montré"), " ", entree, ` ${devise}`),
      estCourse(l.cle) ? h("label", { class: "case" }, h("input", { type: "checkbox", "data-f": `about:${l.cle}`, checked: l.brouillon.about, disabled: l.affiche.t !== "prix", onchange: (e) => {
        const coche = e.target.checked;
        poserChoix(() => [geste(l, "autre", { montant: montantDepart(alors(l)), about: coche })]);
      } }), tr("avec « About »")) : null,
    ];
  }

  function ligneDe(l) {
    const t = l.tarif;
    const bouton = (mode, libelle, off, titre) => h("button", { type: "button", "data-f": `${mode}:${l.cle}`, "data-mode": mode, "aria-pressed": String(l.bouton === mode), disabled: off, title: titre || null, onclick: () => choisir(l, mode) }, libelle);
    const gestionFermee = t.etat !== "ok" || !Number.isInteger(t.prix);
    const raisonFermee = t.etat === "non_relie" ? tr("Cette ligne n'est reliée à aucun tarif.") : t.etat === "efface" ? tr("Ce tarif a été supprimé.") : t.etat === "inactif" ? tr("Ce tarif est désactivé.") : t.etat === "sans_prix" ? tr("Ce tarif n'a pas de prix.") : tr("Le tarif a des centimes.");
    const change = !memeVisible(l.affiche, l.site);
    const nom = estCourse(l.cle) ? [l.option || l.page.nom, libelleLigne(l)] : [l.ligne, l.option];
    const alerte = alerteDe(l);
    let dessous = null;
    if (alerte) dessous = h("div", { class: "px-sous" }, alerte);
    else if (l.phraseEcartee && !l.attente) dessous = h("div", { class: "px-sous" }, h("span", { class: "px-message" }, tr("Le site a écarté une réécriture et montre son propre texte.")), h("button", { type: "button", "data-f": `reecrire:${l.cle}`, onclick: () => ouvrirRevue() }, tr("Réécrire")));
    else if (l.phraseAFaire && !l.attente) dessous = h("div", { class: "px-sous" }, h("span", { class: "px-message" }, tr("Une phrase du site est à réécrire.")), h("button", { type: "button", class: "fort", "data-f": `reecrire:${l.cle}`, onclick: () => ouvrirRevue() }, tr("Réécrire")));
    const saisie = !alerte && (l.bouton === "autre" || m.saisies.has(l.cle)) ? h("div", { class: "px-sous saisie" }, saisieDe(l)) : null;
    const pied = l.attente
      ? h("div", { class: "px-sous px-par" }, h("span", null, l.row ? tr("Modifié par {nom}, {quand}", { nom: l.row.par || tr("quelqu'un"), quand: quand(l.row.le) }) : ""), h("button", { type: "button", "data-f": `annuler:${l.cle}`, onclick: () => annulerLigne(l) }, tr("Annuler cette ligne")))
      : null;
    return h(
      "div",
      { class: `px-ligne${alerte || ((l.phraseAFaire || l.phraseEcartee) && !l.attente) ? " alerte" : ""}${l.attente ? " attente" : ""}`, "data-cle": l.cle },
      h("div", { class: "px-nom" }, h("b", null, nom[0] || nom[1]), nom[0] && nom[1] ? h("span", null, nom[1]) : null),
      celluleGestion(l),
      h("div", { class: "px-val" }, h("span", { class: "px-etiq" }, tr("Sur le site")), h("em", null, montre(l.site)), change ? h("span", { class: "px-suite" }, tr("puis {montant}", { montant: montre(l.affiche) })) : null),
      h("div", { class: "px-choix", role: "group", "aria-label": tr("Ce que le site montre pour {ligne}", { ligne: nomLigne(l.cle) }) }, bouton("gestion", tr("Gestion"), gestionFermee, gestionFermee ? raisonFermee : null), bouton("autre", tr("Autre")), bouton("demande", "On request"), bouton("masque", tr("Masqué"))),
      saisie,
      dessous,
      pied
    );
  }

  // ---------- Les pages ----------
  function pageDe(p, lignes) {
    const ouvert = m.filtre === "regarder" || !!m.q || m.ouverts.has(p.id);
    const alertes = lignes.filter((l) => l.alerte || ((l.phraseAFaire || l.phraseEcartee) && !l.attente)).length;
    const attentes = lignes.filter((l) => l.attente).length;
    const tete = h("button", { type: "button", class: "px-tete", "data-f": `page:${p.id}`, "aria-expanded": String(ouvert), onclick: () => {
      if (m.filtre === "regarder" || m.q) return;
      m.ouverts.has(p.id) ? m.ouverts.delete(p.id) : m.ouverts.add(p.id);
      dessiner();
    } },
      h("strong", null, p.nom),
      h("small", null, pluriel(lignes.length, N_("{n} ligne"), N_("{n} lignes"))),
      h("small", { class: "px-url" }, p.url),
      h("span", { class: "px-droite" }, alertes ? h("span", { class: "px-puce alerte" }, tr("{n} à regarder", { n: alertes })) : null, attentes ? h("span", { class: "px-puce attente" }, tr("{n} à publier", { n: attentes })) : null, m.filtre === "regarder" || m.q ? null : icone("chevron", 18))
    );
    return h("section", { class: "px-groupe" }, tete, ouvert ? lignes.map(ligneDe) : null);
  }

  function disparues() {
    if (!vueCalc.disparues.length || !["regarder", "tout"].includes(m.filtre) || m.q) return null;
    return h("section", { class: "px-groupe px-disparues" }, h("h2", null, tr("Lignes qui ne sont plus sur le site")), vueCalc.disparues.map((d) =>
      h("div", { class: "px-ligne" }, h("div", { class: "px-nom" }, h("b", null, d.cle.split("|").join(", ")), h("span", null, tr("Choix gardé : {choix}. Le site ne le lit plus.", { choix: montre(d.affiche) }))), h("div", { class: "px-sous" }, h("button", { type: "button", "data-f": `oublier:${d.cle}`, onclick: () => poserChoix([{ cle: d.cle, lu: d.version, geste: "oublier" }]) }, tr("Oublier"))))
    ));
  }

  // ---------- La publication en cours ----------
  function etatPublication() {
    const d = m.donnees;
    const pub = d.etat.publication;
    const historique = (d.etat.historique || []).length ? h("button", { type: "button", class: "lien", "data-f": "historique", onclick: ouvrirHistorique }, tr("Revenir à une publication précédente")) : null;
    if (!pub) return [h("span", null, tr("Aucune publication : le site montre les prix de ses fichiers.")), d.etat.branche ? null : h("span", { class: "px-attention" }, tr("La construction du site n'est pas encore branchée."))];
    const valeurs = { quand: quand(pub.le), nom: pub.par || tr("quelqu'un") };
    const build = d.liste ? etatBuild({ publication: pub, liste: d.liste }) : null;
    const relancer = h("button", { type: "button", class: "secondaire", "data-f": "relancer", onclick: () => ecrire(() => etat.store.prixSite("reconstruire", { p_site: site() }), { succes: () => toast(tr("Construction redemandée.")) }) }, tr("Relancer la construction"));
    let texte;
    if (build === "en_ligne") texte = [h("span", null, tr("En ligne. Dernière publication {quand} par {nom}.", valeurs))];
    else if (pub.build === "non_branche") texte = [h("span", { class: "px-attention" }, tr("Publication enregistrée {quand} par {nom}, mais la construction du site n'est pas branchée : le site ne changera pas tout seul.", valeurs)), d.etat.branche ? relancer : null];
    else if (pub.build === "echec" || pub.build === "refuse") texte = [h("span", { class: "px-attention" }, tr("La demande de construction a échoué (publication {quand} par {nom}).", valeurs)), relancer];
    else if (build === "tarde") texte = [h("span", { class: "px-attention" }, tr("Le site ne s'est pas mis à jour depuis plus de 10 minutes (publication {quand} par {nom}).", valeurs)), relancer];
    else if (build === "construit") texte = [h("span", { class: "px-attente" }, tr("Le site se reconstruit, environ 2 minutes. Publié {quand} par {nom}.", valeurs))];
    else texte = [h("span", null, tr("Dernière publication {quand} par {nom}.", valeurs))];
    return [...texte, historique];
  }

  // ---------- Dessin ----------
  function dessiner() {
    if (appui) return void (aDessiner = true);
    aDessiner = false;
    const actif = document.activeElement && racine.contains(document.activeElement) ? document.activeElement.dataset.f : null;
    const d = m.donnees;
    const url = d && d.etat ? d.etat.liste_url : "";
    voirSite.hidden = !hote(url);
    if (hote(url)) voirSite.href = `https://${hote(url)}/`;
    sous.textContent = tr("Ce que {site} montre. Rien ne bouge tant que vous n'avez pas publié.", { site: hote(url) || tr("votre site") });
    const montrer = (oui) => ((outils.hidden = !oui), (colonnes.hidden = !oui));
    barre.hidden = true;
    zonePub.replaceChildren();
    vueCalc = null;
    if (!d) {
      montrer(false);
      zone.replaceChildren(h("p", { class: "sous", role: "status" }, tr("Chargement…")));
      return;
    }
    const reessayer = h("button", { type: "button", class: "secondaire", "data-f": "reessayer", onclick: () => ((m.donnees = null), dessiner(), recharger()) }, tr("Réessayer"));
    if (d.erreur) {
      montrer(false);
      const manque = /PGRST202|Could not find the function|prix_site_ouvrir/i.test(String(d.erreur.message || ""));
      zone.replaceChildren(vide(tr("Les prix du site ne se lisent pas"), manque ? tr("La base n'a pas encore le prix du site (migration 330 à appliquer).") : horsLigne() ? tr("Hors connexion : rien ne peut être publié. Réessayez quand le réseau revient.") : String(d.erreur.message || d.erreur), reessayer));
      return;
    }
    if (!d.acces) {
      montrer(false);
      zone.replaceChildren(vide(tr("Accès réservé"), tr("Les prix du site se règlent par l'administration des entreprises du site.")));
      return;
    }
    if (!d.liste) {
      montrer(false);
      zonePub.replaceChildren(...etatPublication().filter(Boolean));
      zone.replaceChildren(vide(tr("La liste des prix du site n'est pas lisible"), d.listeErreur === "version" ? tr("Le site publie une version de la liste que cet outil ne connaît pas. Rechargez Gestion ; si cela dure, prévenez le support.") : horsLigne() ? tr("Hors connexion : rien ne peut être publié.") : tr("Le site ne publie pas encore sa liste, ou il ne répond pas. Rien ne peut être choisi ni publié tant qu'elle ne se lit pas."), reessayer));
      return;
    }
    calculer();
    mesVersions.clear();
    montrer(true);
    zonePub.replaceChildren(...[horsLigne() ? h("span", { class: "px-attention" }, tr("Hors connexion : rien ne peut être publié.")) : null, ...etatPublication()].filter(Boolean));
    // Les marques que le site publie : « Secret et Taxi », puis chacune seule.
    const marques = [...new Set(vueCalc.pages.map((p) => p.marque).filter(Boolean))];
    choixMarque.hidden = marques.length < 2;
    if (!marques.includes(m.marque)) m.marque = "";
    if (marques.length > 1 && choixMarque.dataset.marques !== marques.join()) {
      choixMarque.dataset.marques = marques.join();
      choixMarque.replaceChildren(h("option", { value: "" }, tr("{a} et {b}", { a: majuscule(marques[0]), b: marques.slice(1).map(majuscule).join(", ") })), ...marques.map((x) => h("option", { value: x }, tr("{marque} seul", { marque: majuscule(x) }))));
    }
    choixMarque.value = m.marque;
    if (recherche.value !== m.q) recherche.value = m.q;
    const n = comptes(vueCalc, m.marque);
    for (const b of boutonsFiltre) {
      b.setAttribute("aria-pressed", String(b.dataset.filtre === m.filtre));
      b.querySelector("b").textContent = n[b.dataset.filtre];
    }
    const pages = vueCalc.pages
      .filter((p) => !m.marque || p.marque === m.marque)
      .map((p) => [p, p.lignes.filter((l) => passeFiltre(l, m.filtre) && passeRecherche(l, m.q))])
      .filter(([, l]) => l.length);
    const aucune = h("div", { class: "px-vide" }, m.q ? tr("Aucune ligne ne correspond à « {recherche} ».", { recherche: m.q.trim() }) : m.filtre === "regarder" ? tr("Rien à regarder. Le site est d'accord avec vos choix.") : tr("Aucune ligne pour ce filtre."));
    colonnes.hidden = !pages.length;
    // Deux marques à l'écran : chacune sous son nom.
    const rang = (x) => marques.indexOf(x);
    const groupes = [...pages].sort((a, b) => rang(a[0].marque) - rang(b[0].marque));
    const titres = new Set(groupes.map(([p]) => p.marque)).size > 1;
    const blocs = groupes.flatMap(([p, l], i) => [titres && (!i || groupes[i - 1][0].marque !== p.marque) ? h("h2", { class: "px-marque-titre" }, majuscule(p.marque)) : null, pageDe(p, l)]);
    zone.replaceChildren(...[...blocs, pages.length ? null : aucune, disparues()].filter(Boolean));
    const att = enAttente(vueCalc);
    barre.hidden = !att.n;
    document.documentElement.classList.toggle("a-barre-action", racine.isConnected && !barre.hidden);
    if (att.n) {
      barre.replaceChildren(
        h("strong", null, tr("{n} à publier", { n: att.n })),
        h("button", { type: "button", "data-f": "annuler-tout", onclick: annulerTout }, tr("Annuler")),
        h("button", { type: "button", class: "fort", "data-f": "revoir", "aria-label": tr("Revoir et publier"), onclick: () => ouvrirRevue() }, tr("Revoir"), h("span", { class: "px-long" }, ` ${tr("et publier")}`))
      );
    }
    if (actif) zone.parentNode.querySelector(`[data-f="${CSS_echappe(actif)}"]`)?.focus({ preventScroll: true });
    if (m.hauteur !== null && racine.isConnected) {
      const y = m.hauteur;
      m.hauteur = null;
      requestAnimationFrame(() => window.scrollTo(0, y));
    }
  }

  // ---------- Revoir avant de publier ----------
  async function ouvrirRevue() {
    if (fenetre) return;
    await file;
    // Ce qu'un collègue a fait depuis l'ouverture de l'écran se voit avant de publier.
    await recharger({ silencieux: true });
    if (!vueCalc || fenetre) return;
    surprise = false;
    const demande = identifiant();
    const corps = h("div", { class: "modal-corps px-revue" });
    let publication = null; // bouton
    let motif = null;
    const textes = new Map(); // textes de la fenêtre pas encore enregistrés
    let envoi = false;

    const manque = () => {
      if (!vueCalc) return tr("La liste des prix du site n'est pas lisible.");
      if (horsLigne()) return tr("Hors connexion : rien ne peut être publié.");
      if (bloquees(vueCalc).length) return tr("Des lignes attendent une décision.");
      const r = revue(vueCalc);
      const reste = vueCalc.phrases.filter((f) => f.requise).filter((f) => (textes.has(f.id) ? raisonSaisie(f, textes.get(f.id)) : f.raison)).length;
      if (reste) return pluriel(reste, N_("{n} phrase reste à réécrire."), N_("{n} phrases restent à réécrire."));
      if (!r.changements.length && !enAttente(vueCalc).phrases.length && !textes.size) return tr("Rien à publier.");
      return null;
    };
    const majPied = () => {
      if (!publication) return;
      const t = manque();
      publication.disabled = !!t || envoi;
      motif.textContent = t || "";
    };

    function enregistrerPhrase(f, valeur) {
      if (enFile.get(f.id) === valeur) return;
      const brouillon = ((vueCalc && vueCalc.phrases.find((x) => x.id === f.id)) || f).brouillon;
      if (!enFile.has(f.id) && (brouillon ? brouillon.texte === valeur.trim() && brouillon.source === f.texte : !valeur.trim() || valeur.trim() === f.texte.trim())) return void (textes.delete(f.id), majPied());
      textes.set(f.id, valeur);
      enFile.set(f.id, valeur);
      return ecrire(async () => {
        const actuel = (vueCalc && vueCalc.phrases.find((x) => x.id === f.id)) || f;
        const r = await etat.store.prixSite("reecrire", { p_site: site(), p_phrases: [{ id: f.id, texte: valeur, source: f.texte, lu: actuel.version }] });
        if (textes.get(f.id) === valeur) textes.delete(f.id);
        return r;
      }, { silencieux: true }).finally(() => enFile.get(f.id) === valeur && enFile.delete(f.id));
    }

    function blocPhrase(f) {
      const enregistree = f.brouillon && f.brouillon.source === f.texte ? f.brouillon.texte : f.texte;
      const retenue = textes.has(f.id) ? textes.get(f.id) : enregistree;
      const raison = h("p", { class: "px-raison", role: "status" });
      const saisi = () => textes.get(f.id) ?? (f.brouillon || {}).texte ?? "";
      const dire = (r) => {
        const dit = {
          vide: f.lignes.some((l) => l.affiche.t !== "prix") ? tr("Le montant disparaît : réécrivez la phrase sans lui.") : tr("Les montants de cette phrase ne vont plus ensemble : réécrivez-la."),
          perimee: tr("Le texte du site a changé depuis votre réécriture : à reprendre."),
          montant: tr("La phrase cite un montant que la page ne montre pas ({montants}).", { montants: montantsFaux(f, saisi()).map((n) => thb(n)).join(", ") }),
          longue: tr("Au plus {max} caractères : le site écarterait la phrase.", { max: PHRASE_MAX }),
          refusee: tr("Le site refuse « {mot} » : choisissez d'autres mots.", { mot: refuseParLeSite(saisi(), f.refus) }),
        };
        const ecartee = !r && f.ecartee && saisi() === (f.brouillon || {}).texte;
        raison.textContent = dit[r] || (ecartee ? tr("Le site a écarté cette réécriture et montre son propre texte. Vous pouvez la changer.") : tr("Phrase prête."));
        raison.classList.toggle("pret", !r && !ecartee);
      };
      dire(f.raison);
      const zoneTexte = h("textarea", { rows: 4, lang: "en", "aria-label": tr("Nouvelle phrase, {ou}", { ou: libelleOu(f) }), "data-phrase": f.id,
        oninput: (e) => {
          textes.set(f.id, e.target.value);
          dire(raisonSaisie(f, e.target.value));
          majPied();
        },
        onchange: (e) => enregistrerPhrase(f, e.target.value),
      }, retenue);
      const auteur = f.brouillon && f.brouillon.par ? (retenue === enregistree ? tr("Réécrite par {nom}", { nom: f.brouillon.par }) : tr("Texte enregistré par {nom} : {texte}", { nom: f.brouillon.par, texte: f.brouillon.texte })) : null;
      const aujourdhui = !f.publie ? h("p", { class: "px-avant" }, tr("Aujourd'hui le site retire cette phrase.")) : f.publie !== retenue ? h("p", { class: "px-avant", lang: "en" }, tr("Aujourd'hui : {texte}", { texte: f.publie })) : null;
      return h("div", { class: "px-phrase a-reecrire" }, h("small", null, libelleOu(f)), aujourdhui, zoneTexte, raison, auteur ? h("small", null, auteur) : null);
    }
    const libelleOu = (f) => [f.ou === "accueil" ? null : f.page, OU[f.ou] ? tr(OU[f.ou]) : tr("Texte de la page")].filter(Boolean).join(", ");

    function remplir() {
      const r = vueCalc ? revue(vueCalc) : null;
      const blocs = [];
      if (surprise) blocs.push(h("p", { class: "px-alerte-bloc", role: "alert" }, tr("Un collègue a changé un choix : revoyez avant de publier.")));
      surprise = false;
      if (r) {
        const retenues = bloquees(vueCalc);
        if (retenues.length) blocs.push(h("div", { class: "px-alerte-bloc", role: "alert" }, h("strong", null, tr("À décider avant de publier")), h("ul", null, retenues.map((l) => h("li", null, nomLigne(l.cle), " : ", l.bloque === true ? tr("elle n'est plus sur le site : touchez « Oublier » dans la liste") : l.bloque === "tarif_bouge" ? tr("le tarif de Gestion a changé") : l.bloque === "tarif_inactif" ? tr("le tarif est désactivé") : l.bloque === "tarif_sans_prix" ? tr("le tarif n'a plus de prix") : tr("le tarif n'existe plus"))))));
        // Page par page : ses lignes, son prix d'appel, ce qu'il faut savoir.
        const dire = (a) => {
          if (a.genre === "option") return tr("« {option} » n'aura plus aucune ligne : l'option disparaît de la page. D'autres textes peuvent encore la nommer.", { option: a.option });
          if (a.genre === "page") return tr("La page n'aura plus aucun prix : le site la garde avec « Price on WhatsApp ».");
          if (a.genre === "appel") return tr("Prix d'appel de la page : {avant} → {apres}.", { avant: a.avant === null ? tr("aucun") : thb(a.avant), apres: thb(a.apres) });
          if (a.genre === "appel_disparait") return tr("La page n'aura plus de prix d'appel ({avant} aujourd'hui).", { avant: thb(a.avant) });
          return [
            tr("« {option} » ne montrera plus que : {lignes}.", { option: a.option, lignes: a.lignes.map(libelleLigne).join(", ") }),
            " ",
            h("button", { type: "button", class: "secondaire", "data-f": `retirer-option:${a.page.id}:${a.option}`, onclick: () => retirer(a.lignes).then(() => fenetre && fenetre.remplir()) }, tr("Retirer toute l'option")),
          ];
        };
        for (const g of r.pages) {
          blocs.push(h("div", { class: "px-page-revue" }, h("h4", null, g.page.nom),
            g.changements.map(({ ligne: l, avant, apres }) => h("div", { class: "px-chg" }, h("span", null, nomCourt(l)), h("b", null, `${montre(avant)} → ${montre(apres)}`))),
            g.avertissements.map((a) => h("p", { class: a.genre === "appel" ? "px-appel" : "px-avert" }, dire(a)))));
        }
        if (r.aReecrire.length) blocs.push(h("h3", null, tr("Phrases à réécrire")), ...r.aReecrire.map(blocPhrase));
        if (r.suivent.length) blocs.push(h("h3", null, tr("Phrases du site qui suivent ces montants")), ...r.suivent.map((f) => h("div", { class: "px-phrase" }, h("small", null, libelleOu(f)), h("p", { lang: "en" }, f.morceaux.map((x) => (x.neuf ? h("ins", null, x.t) : x.t))), f.abandonnee ? h("small", null, tr("Votre réécriture ne sert plus : le site reprend son propre texte.")) : null)));
        if (!r.changements.length && !r.aReecrire.length && !enAttente(vueCalc).phrases.length) blocs.push(h("p", { class: "sous" }, tr("Aucun changement à publier.")));
      }
      corps.querySelector(".px-revue-contenu").replaceChildren(...blocs);
      majPied();
    }

    async function publier(btn) {
      if (envoi || manque()) return;
      envoi = true;
      btn.disabled = true;
      // Les textes encore dans la fenêtre sont enregistrés d'abord.
      for (const zoneTexte of corps.querySelectorAll("textarea[data-phrase]")) {
        const f = vueCalc.phrases.find((x) => x.id === zoneTexte.dataset.phrase);
        if (f && textes.has(f.id)) enregistrerPhrase(f, zoneTexte.value);
      }
      await file;
      if (surprise || manque()) {
        envoi = false;
        return remplir();
      }
      const ok = await ecrire(async () => {
        const e = m.donnees.etat;
        return etat.store.prixSite("publier", { p_site: e.site, p_rev: e.rev, p_publication: e.publication ? e.publication.id : null, p_demande: demande, p_phrases: revue(vueCalc).requises });
      }, { silencieux: true });
      envoi = false;
      // Refusée par la base : la fenêtre a déjà été redessinée avec l'état relu et sa raison.
      if (!ok) return majPied();
      surprise = false;
      textes.clear();
      fenetre.fermer();
      const pub = m.donnees.etat.publication;
      toast(pub && pub.build === "demande" ? tr("Publication partie. Le site se reconstruit, environ 2 minutes.") : tr("Publication enregistrée."));
      dessiner();
    }

    publication = h("button", { type: "button", class: "principal", "data-f": "publier", onclick: (e) => publier(e.currentTarget) }, tr("Publier sur le site"));
    motif = h("p", { class: "px-motif", role: "status" });
    let fermer = null;
    corps.append(h("div", { class: "px-revue-contenu" }), h("div", { class: "px-pied" }, motif, h("button", { type: "button", class: "secondaire", onclick: () => fenetre.fermer() }, tr("Revenir")), publication));
    fermer = modal(tr("Revoir avant de publier"), corps, { large: true, protege: false, classe: "px-fenetre", retenue: { attend: () => textes.size > 0, demander: () => confirmer(tr("Une phrase écrite n'est pas enregistrée. Fermer quand même ?"), tr("Fermer sans enregistrer"), true, tr("Continuer la saisie")) }, ferme: () => (fenetre = null) });
    fenetre = { fermer: () => (fermer(), (fenetre = null)), majPied, remplir };
    remplir();
  }

  // ---------- Revenir à une publication précédente ----------
  function ouvrirHistorique() {
    const e = m.donnees.etat;
    const courante = e.publication && e.publication.id;
    const resume = (h_) => {
      const lignes = (h_.changements || []).filter((c) => c.cle);
      const phrases = (h_.changements || []).filter((c) => c.phrase).length;
      const decrit = (c) => {
        const v = (x) => (x ? montre(x.mode === "demande" ? { t: "demande" } : x.mode === "masque" ? { t: "masque" } : { t: "prix", montant: x.montant, about: x.about }) : tr("prix du fichier"));
        return `${nomLigne(c.cle)} : ${v(c.avant)} → ${v(c.apres)}`;
      };
      return [
        h("ul", null, lignes.slice(0, 6).map((c) => h("li", null, decrit(c)))),
        lignes.length > 6 ? h("p", { class: "aide" }, pluriel(lignes.length - 6, N_("et {n} autre ligne"), N_("et {n} autres lignes"))) : null,
        phrases ? h("p", { class: "aide" }, pluriel(phrases, N_("{n} phrase réécrite"), N_("{n} phrases réécrites"))) : null,
      ];
    };
    let fermer;
    const revenir = async (id) => {
      if (!(await confirmer(tr("Le brouillon actuel sera remplacé. Rien ne change sur le site tant que vous n'avez pas publié."), tr("Préparer ce retour")))) return;
      fermer();
      m.saisies.clear();
      const ok = await ecrire(() => etat.store.prixSite("revenir", { p_site: m.donnees.etat.site, p_publication: id, p_rev: m.donnees.etat.rev }), { silencieux: true });
      surprise = false;
      if (!ok) return;
      m.filtre = "regarder";
      m.q = "";
      dessiner();
      const n = enAttente(vueCalc).n;
      toast(n ? tr("Le retour est prêt : revoyez et publiez.") : tr("Rien ne change : le site montre déjà ces prix."));
    };
    const entrees = (e.historique || []).map((h_) => h("li", { class: "px-version" }, h("strong", null, majuscule(quand(h_.le))), h("span", null, tr("par {nom}", { nom: h_.par || tr("quelqu'un") })), resume(h_), h_.id === courante ? h("span", { class: "px-puce attente" }, tr("Publication actuelle")) : h("button", { type: "button", class: "secondaire", onclick: () => revenir(h_.id) }, tr("Revenir à celle-ci"))));
    // La plus ancienne gardée est la première publication : avant elle, le site montrait ses fichiers.
    if ((e.historique || []).length < 20) entrees.push(h("li", { class: "px-version" }, h("strong", null, tr("Avant la première publication")), h("span", null, tr("les prix des fichiers du site")), h("button", { type: "button", class: "secondaire", onclick: () => revenir(null) }, tr("Revenir à celle-ci"))));
    fermer = modal(tr("Publications précédentes"), h("div", { class: "modal-corps px-historique" }, h("ul", null, entrees)), { large: true, protege: false });
  }

  // ---------- Vie de l'écran ----------
  const saisieEnCours = () => [...racine.querySelectorAll('input[type="text"]')].some((i) => i.value !== i.dataset.avant);
  const garde = () => racine.isConnected && (enCours > 0 || [...m.saisies.values()].some((s) => s.erreur) || saisieEnCours());
  garde.message = N_("Un montant du prix du site n'est pas enregistré. Quitter sans enregistrer ?");
  poserGarde(garde);
  // Hors connexion, retour du réseau, retour sur l'onglet, et toutes les quelques secondes : l'écran se relit tant qu'il est affiché.
  let tic = 0;
  const reseau = () => (dessiner(), fenetre && fenetre.majPied());
  const ecoutes = [["online", reseau], ["offline", reseau], ["pointerdown", appuyer], ["pointerup", relacher], ["pointercancel", relacher]];
  const visible = () => document.visibilityState === "visible" && racine.isConnected && !enCours && !fenetre && !document.querySelector(".modal-fond") && !racine.contains(document.activeElement && document.activeElement.matches("input, textarea") ? document.activeElement : null);
  const horloge = setInterval(() => {
    if (!racine.isConnected) {
      clearInterval(horloge);
      for (const [type, f] of ecoutes) window.removeEventListener(type, f, true);
      return;
    }
    tic++;
    const d = m.donnees;
    if (!d || !d.etat || !visible()) return;
    const enConstruction = d.etat.publication && d.liste && etatBuild({ publication: d.etat.publication, liste: d.liste }) !== "en_ligne";
    if (tic % 6 === 0) recharger({ silencieux: true });
    else if (enConstruction) relireListe();
  }, etat.store.mode === "demo" ? 2000 : 10000);
  for (const [type, f] of ecoutes) window.addEventListener(type, f, true);

  dessiner();
  // Une fois dans la page : la mémoire a montré l'écran tout de suite, la relecture suit (et la hauteur de lecture revient).
  setTimeout(() => {
    if (!m.donnees || Date.now() - m.luLe > 5000) recharger({ silencieux: true });
    else dessiner();
  }, 0);
  return racine;
}

// Une valeur d'attribut dans un sélecteur CSS (les clés portent des virgules et des espaces).
const CSS_echappe = (v) => String(v).replace(/["\\]/g, "\\$&");
