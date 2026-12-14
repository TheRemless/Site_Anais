// Champs propres à l'agence (constat AU-07, migration 187). Deux parties :
//   * l'écran de réglage (#/champs), réservé à l'administratrice de l'organisation ;
//   * les blocs que la fiche client, le dossier et la réservation insèrent : saisie, lecture, texte cherchable.
// Une organisation sans champ (Zwald) : aucun bloc n'est jamais ajouté au DOM, les écrans restent identiques au pixel.
import { etat, estSuperAdmin, organisationActiveId } from "../etat.mjs";
import { h, champ, modal, confirmer, toast, erreurChamp, focusPremiereErreur, squelette } from "../ui.mjs";
import { tr, N_, pluriel, langueActive } from "../i18n.mjs";
import { formatDate } from "../calc.mjs";
import { OBJETS_CHAMPS, TYPES_CHAMPS, PLAFOND_ACTIFS, actives, masquees, valeurDepuisSaisie, texteValeur, champsAEcrire, aCompleter, champRempli, erreursDefinition, cleDepuisLibelle, choixDepuisTexte, deplacerChamp, texteRecherche, LONGUEUR_TEXTE, LONGUEUR_LIBELLE } from "../champs-calc.mjs";
import { vide } from "./commun.mjs";
import { chargerFeuillePilotage } from "./pilotage-tete.mjs";

// ---- Cache des définitions de l'organisation ------------------------------------------------------------------------------------
let cache = { cle: null, defs: null, promesse: null };
const cleCache = () => `${(etat.session || {}).id || ""}|${organisationActiveId() || ""}`;
export const definitionsConnues = () => (cache.cle === cleCache() ? cache.defs : null);
export function chargerChamps({ forcer = false } = {}) {
  const cle = cleCache();
  if (!forcer && cache.cle === cle && (cache.defs || cache.promesse)) return cache.promesse || Promise.resolve(cache.defs);
  cache = { cle, defs: null, promesse: null };
  const p = (etat.store.champsDefinitions ? etat.store.champsDefinitions() : Promise.resolve([]))
    .catch(() => [])
    .then((defs) => {
      if (cache.cle === cle) cache = { cle, defs: defs || [], promesse: null };
      return defs || [];
    });
  cache.promesse = p;
  return p;
}
const libelleObjet = (o) => tr((OBJETS_CHAMPS.find(([c]) => c === o) || [, o])[1]);
const libelleType = (t) => tr((TYPES_CHAMPS.find(([c]) => c === t) || [, t])[1]);
const texte = (d, v) => texteValeur(d, v, { oui: tr("Oui"), non: tr("Non"), date: (x) => formatDate(x), nombre: (x) => Number(x).toLocaleString(langueActive() === "en" ? "en-GB" : "fr-CH") });

// Texte cherchable des champs propres d'une fiche (vide tant que les définitions ne sont pas lues).
export const texteChampsPropres = (objet, ligne) => (definitionsConnues() ? texteRecherche(definitionsConnues(), objet, (ligne && ligne.champs) || {}) : "");

// Place `noeud` une fois les définitions lues, relativement à `ancre` (un contrôle déjà dans le formulaire) : avant son champ (`avant`), ou
// après sa grille (`apres`). Rien n'est ajouté si l'objet n'a aucun champ actif.
function placer(objet, ancre, fabriquer, position = "avant") {
  const poser = (defs) => {
    if (!ancre || !actives(defs, objet).length) return;
    const cible = position === "apres" ? ancre.closest(".grille-form") || ancre.closest(".champ") || ancre : position === "section" ? ancre.closest("section") || ancre : ancre.closest(".champ") || ancre;
    if (!cible.parentNode) return;
    const n = fabriquer(defs);
    if (!n) return;
    chargerFeuilleImport();
    if (position === "apres") cible.after(n);
    else cible.before(n);
  };
  const connues = definitionsConnues();
  // Toujours après la construction du formulaire (le champ de l'ancre n'existe pas encore au moment de l'appel).
  if (connues) queueMicrotask(() => poser(connues));
  else chargerChamps().then(poser);
}

// La feuille de style de l'import et des champs, chargée à la première utilisation (les écrans sans champ ne la chargent jamais).
// Relative à la page (gestion/), elle se trouve au même endroit dans les sources et dans le build.
export function chargerFeuilleImport() {
  if (typeof document === "undefined" || document.getElementById("feuille-import")) return;
  document.head.append(h("link", { id: "feuille-import", rel: "stylesheet", href: new URL("css/import.css", document.baseURI).href }));
}

// Bloc de saisie des champs propres d'une fiche (client, dossier, réservation). `ancre` : contrôle du formulaire près duquel il se place.
// Rend { valeurs(), verifier() } : `valeurs()` → { champs } seulement si quelque chose a changé ; `verifier()` → faux et focus sur la
// première erreur (champ obligatoire vide, nombre ou date illisible).
// `visible(def, valeur)` et `requis(def)` : les champs d'un genre de service ne se montrent que pour lui. `actualiser()` les rejoue quand le genre change.
export function blocChampsPropres(objet, ligne, { ancre, position = "avant", lectureSeule = false, visible = () => true, requis = (d) => !!d.obligatoire } = {}) {
  const avant = (ligne && ligne.champs) || {};
  let controles = [];
  let defsVues = [];
  let cadre = null;
  const montre = (d) => visible(d, avant[d.cle]);
  const actualiser = () => {
    if (!cadre) return;
    for (const { d, c } of controles) {
      const boite = c.closest(".champ");
      if (boite) boite.hidden = !montre(d);
      const etiquette = boite && boite.querySelector("label");
      if (etiquette) etiquette.textContent = requis(d) ? tr("{libelle} (obligatoire)", { libelle: d.libelle }) : d.libelle;
      c.setAttribute("aria-required", requis(d) ? "true" : "false");
    }
    cadre.hidden = !controles.some(({ d }) => montre(d));
  };
  placer(objet, ancre, (defs) => {
    defsVues = actives(defs, objet);
    const manquants = ligne && ligne.id ? defsVues.filter((d) => montre(d) && requis(d) && !champRempli(avant[d.cle])) : [];
    controles = defsVues.map((d) => ({ d, c: controle(d, avant[d.cle], { lectureSeule, prefixe: `cp-${objet}` }) }));
    for (const x of controles) x.depart = x.c.value;
    cadre = h(
      "fieldset",
      { class: "champs-propres", "data-objet": objet },
      h("legend", null, tr("Champs de l'agence")),
      manquants.length ? h("p", { class: "aide champs-propres-manque", role: "note" }, tr("À compléter : {champs}.", { champs: manquants.map((d) => d.libelle).join(", ") })) : null,
      h("div", { class: "grille-form" }, controles.map(({ d, c }) => champ(d.libelle, c, d.type === "liste" && avant[d.cle] && !(d.choix || []).includes(avant[d.cle]) ? tr("« {valeur} » n'est plus dans la liste.", { valeur: avant[d.cle] }) : null)))
    );
    actualiser();
    return cadre;
  }, position);
  const lire = () => {
    const saisies = {};
    const erreurs = [];
    for (const { d, c } of controles) {
      erreurChamp(c, null);
      if (!montre(d)) continue;
      const r = valeurDepuisSaisie(d, c.value);
      if (r.erreur) erreurs.push([c, phrase(tr(r.erreur))]);
      else if (requis(d) && (r.valeur === null || r.valeur === undefined)) erreurs.push([c, tr("Champ obligatoire.")]);
      else saisies[d.cle] = r.valeur;
    }
    return { saisies, erreurs };
  };
  return {
    actualiser,
    // Une saisie dans ces champs depuis leur pose (ils arrivent après le formulaire : leur état de départ ne se lit qu'ici).
    modifie: () => controles.some((x) => x.c.value !== x.depart),
    verifier() {
      if (!controles.length) return true;
      const { erreurs } = lire();
      for (const [c, m] of erreurs) erreurChamp(c, m);
      if (erreurs.length) focusPremiereErreur(erreurs[0][0].closest("form") || document);
      return !erreurs.length;
    },
    valeurs() {
      if (!controles.length) return {};
      const { saisies, erreurs } = lire();
      if (erreurs.length) return {};
      const champs = champsAEcrire(avant, saisies, defsVues.length ? [...defsVues, ...masqueesDe(objet)] : [], objet);
      return champs ? { champs } : {};
    },
  };
}
// « nombre attendu » → « Nombre attendu. » sous le champ.
const phrase = (t) => `${t.charAt(0).toUpperCase()}${t.slice(1)}.`;
const masqueesDe = (objet) => masquees(definitionsConnues() || [], objet);

export function controle(d, v, { lectureSeule, prefixe }) {
  const id = `${prefixe}-${d.cle}`;
  const commun = { id, disabled: lectureSeule, "aria-required": d.obligatoire ? "true" : null };
  if (d.type === "oui_non") return h("select", { ...commun, value: v === true ? "oui" : v === false ? "non" : "" }, h("option", { value: "" }, "—"), h("option", { value: "oui" }, tr("Oui")), h("option", { value: "non" }, tr("Non")));
  if (d.type === "liste") {
    const choix = [...(d.choix || [])];
    if (v && !choix.includes(v)) choix.push(v);
    return h("select", { ...commun, value: v || "" }, h("option", { value: "" }, "—"), choix.map((x) => h("option", { value: x }, x)));
  }
  if (d.type === "date") return h("input", { ...commun, type: "date", value: v || "" });
  if (d.type === "nombre") return h("input", { ...commun, inputmode: "decimal", autocomplete: "off", value: v === null || v === undefined ? "" : String(v) });
  return h("input", { ...commun, maxlength: LONGUEUR_TEXTE, autocomplete: "off", value: v || "" });
}

// Lecture des champs propres remplis d'une fiche (dossier) : une section placée avant `ancre`'s section. Rien sans champ actif.
export function ficheChampsPropres(objet, ligne, { ancre }) {
  placer(objet, ancre, (defs) => {
    const champs = (ligne && ligne.champs) || {};
    const liste = actives(defs, objet);
    const manquants = aCompleter(defs, objet, champs);
    return h(
      "section",
      { class: "champs-propres-fiche" },
      h("h2", null, tr("Champs de l'agence")),
      h("dl", { class: "champs-propres-liste" }, liste.map((d) => [h("dt", null, d.libelle), h("dd", null, texte(d, champs[d.cle]) || "—")])),
      manquants.length ? h("p", { class: "aide champs-propres-manque", role: "note" }, tr("À compléter : {champs}.", { champs: manquants.map((d) => d.libelle).join(", ") })) : null
    );
  }, "section");
}

// ---- Écran de réglage -----------------------------------------------------------------------------------------------------------
export async function vueChamps() {
  chargerFeuillePilotage();
  chargerFeuilleImport();
  const racine = h("div", { class: "champs-ecran pil-ecran", "data-titre": tr("Champs de l'agence") });
  if (!estSuperAdmin()) return vide(tr("Réservé à l'administratrice"), tr("Les champs de l'agence se règlent par l'administratrice de l'organisation."));
  const zone = h("div", { "aria-live": "polite" }, squelette(3, { cartes: false }));
  racine.append(
    h("div", { class: "entete" }, h("h1", null, tr("Champs de l'agence"))),
    h("p", { class: "aide champs-intro" }, tr("Ajoutez vos propres champs à la fiche client, au dossier et à la réservation : passeport, régime alimentaire, point de vente. Ils apparaissent dans les formulaires, la fiche, la recherche et l'import. Vingt champs actifs au plus par fiche.")),
    // La sauvegarde d'une entreprise (Réglages) emporte les valeurs, pas les définitions (relecture R388-14) ; la clé d'un champ vient de son
    // libellé : recréer le champ sous le même libellé, dans la même fiche, fait réapparaître ses valeurs.
    h("p", { class: "aide champs-intro" }, tr("La sauvegarde d'une entreprise emporte les valeurs de ces champs, pas les champs eux-mêmes. Pour retrouver les valeurs après une restauration dans une autre base, recréez chaque champ avec le même libellé, sur la même fiche.")),
    banniereHorsLigne(),
    zone
  );
  const dessiner = async (forcer = false) => {
    let defs;
    try {
      defs = await chargerChamps({ forcer });
    } catch {
      defs = null;
    }
    if (!defs) {
      zone.replaceChildren(h("div", { class: "vide", role: "alert" }, h("h2", null, tr("Lecture impossible")), h("p", null, tr("Les champs n'ont pas pu être lus. Vérifiez la connexion, puis réessayez.")), h("button", { type: "button", class: "secondaire", onclick: () => dessiner(true) }, tr("Réessayer"))));
      return;
    }
    zone.replaceChildren(...OBJETS_CHAMPS.map(([o]) => sectionObjet(o, defs, () => dessiner(true))));
  };
  await dessiner(true);
  return racine;
}

function banniereHorsLigne() {
  const b = h("p", { class: "import-hors-ligne", role: "status", hidden: navigator.onLine !== false }, tr("Hors connexion : rien ne peut être enregistré avant le retour du réseau."));
  const maj = () => (b.isConnected ? (b.hidden = navigator.onLine !== false) : (removeEventListener("online", maj), removeEventListener("offline", maj)));
  addEventListener("online", maj);
  addEventListener("offline", maj);
  return b;
}

function sectionObjet(objet, defs, redessiner) {
  const liste = actives(defs, objet);
  const caches = masquees(defs, objet);
  const plein = liste.length >= PLAFOND_ACTIFS;
  const enregistrer = async (def, message) => {
    try {
      await etat.store.enregistrerChamp(def);
      toast(message);
      redessiner();
    } catch (err) {
      toast(tr("Enregistrement impossible : {message}", { message: err.message }), true);
    }
  };
  const deplacer = async (d, sens) => {
    const ecrire = deplacerChamp(defs, objet, d.id, sens);
    try {
      for (const x of ecrire) await etat.store.enregistrerChamp(x);
      redessiner();
    } catch (err) {
      toast(tr("Enregistrement impossible : {message}", { message: err.message }), true);
    }
  };
  const titre = `champs-${objet}`;
  return h(
    "section",
    { class: "champs-objet", "aria-labelledby": titre },
    h("div", { class: "champs-objet-entete" }, h("h2", { id: titre }, libelleObjet(objet)), h("span", { class: "champs-compte" }, tr("{n} sur {max}", { n: liste.length, max: PLAFOND_ACTIFS })), h("button", { type: "button", class: "secondaire", disabled: plein, "aria-label": tr("Ajouter un champ : {objet}", { objet: libelleObjet(objet) }), onclick: () => editer({ objet }, defs, enregistrer) }, tr("Ajouter un champ"))),
    plein ? h("p", { class: "aide" }, tr("Vingt champs actifs au plus : supprimez-en un pour en ajouter un autre.")) : null,
    liste.length
      ? h(
          "ol",
          { class: "champs-liste" },
          liste.map((d, i) =>
            h(
              "li",
              { class: "champs-ligne" },
              h("div", { class: "champs-ligne-texte" }, h("strong", null, d.libelle), h("span", { class: "aide" }, [libelleType(d.type), d.type === "liste" ? tr("{n} choix", { n: (d.choix || []).length }) : null, d.obligatoire ? tr("obligatoire") : null].filter(Boolean).join(" · "))),
              h(
                "div",
                { class: "champs-ligne-actions" },
                h("button", { type: "button", class: "secondaire icone-seule", disabled: i === 0, "aria-label": tr("Monter « {libelle} »", { libelle: d.libelle }), onclick: () => deplacer(d, -1) }, "↑"),
                h("button", { type: "button", class: "secondaire icone-seule", disabled: i === liste.length - 1, "aria-label": tr("Descendre « {libelle} »", { libelle: d.libelle }), onclick: () => deplacer(d, 1) }, "↓"),
                h("button", { type: "button", class: "secondaire", "aria-label": tr("Modifier « {libelle} »", { libelle: d.libelle }), onclick: () => editer(d, defs, enregistrer) }, tr("Modifier")),
                h("button", {
                  type: "button",
                  class: "secondaire danger-texte",
                  "aria-label": tr("Supprimer « {libelle} »", { libelle: d.libelle }),
                  onclick: async () => {
                    if (await confirmer(tr("Supprimer le champ « {libelle} » ? Il disparaît des formulaires. Ses valeurs restent gardées et reviennent si vous le restaurez.", { libelle: d.libelle }), tr("Supprimer le champ"), true)) await enregistrer({ id: d.id, masque_le: new Date().toISOString() }, tr("Champ supprimé. Ses valeurs sont gardées."));
                  },
                }, tr("Supprimer"))
              )
            )
          )
        )
      : h("p", { class: "vide-court" }, tr("Aucun champ sur cette fiche.")),
    caches.length
      ? h(
          "details",
          { class: "champs-masques" },
          h("summary", null, pluriel(caches.length, N_("{n} champ supprimé, valeurs gardées"), N_("{n} champs supprimés, valeurs gardées"))),
          h(
            "ul",
            { class: "champs-liste" },
            caches.map((d) =>
              h(
                "li",
                { class: "champs-ligne" },
                h("div", { class: "champs-ligne-texte" }, h("strong", null, d.libelle), h("span", { class: "aide" }, tr("Supprimé le {date}", { date: formatDate(String(d.masque_le).slice(0, 10)) }))),
                h(
                  "div",
                  { class: "champs-ligne-actions" },
                  h("button", { type: "button", class: "secondaire", disabled: plein, "aria-label": tr("Restaurer « {libelle} »", { libelle: d.libelle }), onclick: () => enregistrer({ id: d.id, masque_le: null }, tr("Champ restauré avec ses valeurs.")) }, tr("Restaurer")),
                  h("button", { type: "button", class: "secondaire danger-texte", "aria-label": tr("Effacer « {libelle} » et ses valeurs", { libelle: d.libelle }), onclick: () => purger(d, redessiner) }, tr("Effacer les valeurs"))
                )
              )
            )
          )
        )
      : null
  );
}

// Créer ou modifier un champ. La clé est tirée du libellé à la création ; le type et la fiche ne changent plus ensuite.
function editer(d, defs, enregistrer) {
  const creation = !d.id;
  const libelle = h("input", { id: "cp-libelle", value: d.libelle || "", maxlength: LONGUEUR_LIBELLE, autocomplete: "off", required: true });
  const type = h("select", { id: "cp-type", disabled: !creation, value: d.type || "texte" }, TYPES_CHAMPS.map(([v, l]) => h("option", { value: v }, tr(l))));
  const choix = h("textarea", { id: "cp-choix", rows: 4 });
  choix.value = (d.choix || []).join("\n");
  const zoneChoix = h("div", null, champ(tr("Choix, un par ligne"), choix, tr("Retirer un choix ne change pas les fiches qui l'ont déjà : elles le gardent.")));
  const obligatoire = h("input", { id: "cp-obligatoire", type: "checkbox", checked: !!d.obligatoire });
  // « Imprimé sur le voucher » (14.12.2026) : les champs de réservation s'impriment sur le voucher et la confirmation. La fiche client et le
  // dossier n'impriment rien : la case ne s'y montre pas (décision R388-13).
  const imprime = d.objet === "reservation" ? h("input", { id: "cp-imprime", type: "checkbox", checked: !!d.sur_documents }) : null;
  const majType = () => (zoneChoix.hidden = type.value !== "liste");
  type.addEventListener("change", majType);
  majType();
  const erreur = h("p", { class: "erreur-form", role: "alert" });
  const fermer = modal(
    creation ? tr("Ajouter un champ : {objet}", { objet: libelleObjet(d.objet) }) : tr("Modifier le champ « {libelle} »", { libelle: d.libelle }),
    h(
      "form",
      {
        class: "modal-corps",
        onsubmit: async (e) => {
          e.preventDefault();
          erreur.textContent = "";
          const def = { ...(creation ? { objet: d.objet, type: type.value, cle: cleDepuisLibelle(libelle.value, defs.filter((x) => x.objet === d.objet).map((x) => x.cle)), ordre: (Math.max(0, ...actives(defs, d.objet).map((x) => x.ordre || 0)) + 10) } : { id: d.id }), libelle: libelle.value.trim(), choix: (creation ? type.value : d.type) === "liste" ? choixDepuisTexte(choix.value) : [], obligatoire: obligatoire.checked, ...(imprime ? { sur_documents: imprime.checked } : {}) };
          const erreurs = erreursDefinition({ ...d, ...def }, defs, { creation });
          if (erreurs.length) {
            erreur.textContent = tr(erreurs[0]);
            return;
          }
          fermer();
          await enregistrer(def, creation ? tr("Champ ajouté.") : tr("Champ enregistré."));
        },
      },
      champ(tr("Libellé"), libelle, tr("Tel qu'il apparaît dans les formulaires.")),
      champ(tr("Type"), type, creation ? tr("Le type ne change plus après la création.") : tr("Le type ne change plus : créez un autre champ pour un autre type.")),
      zoneChoix,
      h("div", { class: "champs-case" }, h("label", { class: "case", for: "cp-obligatoire" }, obligatoire, tr("Obligatoire")), h("p", { class: "aide" }, tr("Exigé à l'enregistrement d'un formulaire et à l'import. Une fiche créée depuis WhatsApp ou l'Assistant le montre « à compléter »."))),
      imprime ? h("div", { class: "champs-case" }, h("label", { class: "case", for: "cp-imprime" }, imprime, tr("Imprimé sur le voucher")), h("p", { class: "aide" }, tr("Les réservations déjà enregistrées l'impriment après leur prochain enregistrement."))) : null,
      erreur,
      h("div", { class: "actions" }, h("button", { type: "button", class: "secondaire", onclick: () => fermer() }, tr("Annuler")), h("button", { type: "submit", class: "principal" }, creation ? tr("Ajouter le champ") : tr("Enregistrer")))
    )
  );
}

// Effacer pour de bon un champ supprimé et toutes ses valeurs : la personne recopie le libellé, comme confirmation écrite.
function purger(d, redessiner) {
  const saisie = h("input", { id: "cp-purge", autocomplete: "off" });
  const bouton = h("button", { type: "submit", class: "danger", disabled: true }, tr("Effacer définitivement"));
  saisie.addEventListener("input", () => (bouton.disabled = saisie.value.trim() !== d.libelle));
  const fermer = modal(
    tr("Effacer « {libelle} » et ses valeurs", { libelle: d.libelle }),
    h(
      "form",
      {
        class: "modal-corps",
        onsubmit: async (e) => {
          e.preventDefault();
          if (saisie.value.trim() !== d.libelle) return;
          try {
            const n = await etat.store.purgerChamp(d.id);
            fermer();
            toast(pluriel(Number(n) || 0, N_("Champ effacé, avec sa valeur sur {n} fiche."), N_("Champ effacé, avec ses valeurs sur {n} fiches.")));
            redessiner();
          } catch (err) {
            toast(tr("Effacement impossible : {message}", { message: err.message }), true);
          }
        },
      },
      h("p", null, tr("Toutes les valeurs de ce champ, dans toutes les entreprises de l'organisation, sont effacées. Rien ne pourra les rendre.")),
      champ(tr("Recopiez « {libelle} » pour confirmer", { libelle: d.libelle }), saisie),
      h("div", { class: "actions" }, h("button", { type: "button", class: "secondaire", onclick: () => fermer() }, tr("Annuler")), bouton)
    )
  );
}
