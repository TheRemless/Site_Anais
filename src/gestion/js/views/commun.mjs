import { h, vider, ajouter, modal, icone, saisie, suivreLargeur, puces as fabriquePuces } from "../ui.mjs";
import { trier, tranche, compterFiltres } from "../mobile-calc.mjs";
import { tr, pluriel, N_ } from "../i18n.mjs";
import { libelleStatut, sommePaiements, nomFichier, formatDate } from "../calc.mjs";
import { etat, imprimer, nomPartenaire, nomClient, peut } from "../etat.mjs";
import { agentActif } from "../agent-calc.mjs";
import { renderDocument } from "../document.mjs";

// Titre d'un service, d'une tâche ou d'un dossier qui mène au dossier : zone tactile de 44 px (voir .titre-lien), focus visible,
// et un complément lu seulement par les lecteurs d'écran (« Ouvrir le dossier de … ») sans changer le texte visible.
// Sans dossier connu, le contenu reste tel quel.
export function lienDossier(contenu, dossierId, { classe = "" } = {}) {
  const d = dossierId ? etat.db.dossiers.find((x) => x.id === dossierId) : null;
  if (!d) return contenu;
  const client = etat.db.clients.find((x) => x.id === d.client_id);
  return h("a", { class: ["titre-lien", classe].filter(Boolean).join(" "), href: `#/dossier/${d.id}` }, contenu, h("span", { class: "visuellement-cache" }, ` (${tr("Ouvrir le dossier de {nom}", { nom: client ? nomClient(client) : d.ref })})`));
}

// Le statut est toujours écrit en toutes lettres, le point de couleur ne fait que l'accompagner.
export function pastille(code) {
  return h("span", { class: `statut s-${code}` }, h("span", { class: "point", "aria-hidden": "true" }), libelleStatut(code));
}

export function vide(titre, texte, action) {
  return h("div", { class: "vide" }, h("h2", null, titre), h("p", null, texte), action || null);
}
// Fiche introuvable (identifiant supprimé, faux ou d'une autre entreprise) : le même état vide, marqué data-introuvable. La coque
// (app.mjs) le remplace par l'accueil et une ligne qui le dit ; un état vide sans cette marque (accès réservé, client en nom seul) reste.
export function introuvable(titre, texte, action) {
  const n = vide(titre, texte, action);
  n.dataset.introuvable = "";
  return n;
}

// « HM20261028 Thaïlande · novembre 2026 » : la référence puis l'intitulé, sans répéter le pays que la référence porte déjà.
export function sousTitreDossier(d) {
  const intitule = voyageTexte(d.bandeau, d.pays);
  const pays = (d.pays || "").trim();
  const complement = pays && intitule.toLowerCase().startsWith(pays.toLowerCase()) ? intitule.slice(pays.length).replace(/^\s*-\s*/, "") : intitule;
  return [d.ref, complement].filter(Boolean).join(" · ");
}

// Liste en cartes pour le téléphone, à côté d'un tableau réservé au grand écran (classe `seulement-bureau`).
// `carte` renvoie le contenu d'une carte : au besoin une case à cocher, puis un lien `.carte-lien`.
export function cartes(items, carte) {
  return h("ul", { class: "cartes seulement-mobile" }, items.map((x) => h("li", { class: "carte" }, carte(x))));
}

// Liste adaptative : une seule description des colonnes, rendue en tableau sur ordinateur (dès 720 px) et en cartes empilées sur
// téléphone. Tri (en-têtes cliquables ou menu « Trier par »), affichage progressif au-delà de `pas` lignes (50 par défaut).
//   listeAdaptative({
//     items,                       // les lignes
//     colonnes: [{ cle, titre, rendu: (x) => Node|texte, tri: (x) => valeur, num: true, mobile: "titre"|"droite"|"sous"|"pied"|false }],
//     lien: (x) => "#/dossier/…",  // la carte entière et le texte de la première colonne mènent à cette adresse
//     actions: (x) => Node,        // boutons de fin de ligne (pied de carte sur téléphone)
//     tri: { cle, decroissant },   // tri de départ
//     vide: Node,                  // affiché sans ligne
//     pas: 50,
//   })  →  { noeud, mettre(items) }
// `rendu_mobile: (x) => …` donne un contenu plus court pour la carte (une ville au lieu de l'adresse entière).
// Rôle mobile : « titre » (une colonne, la première par défaut), « droite » (montant ou date), « sous » (détails sur une ligne,
// séparés par · ), « pied » (statuts, étiquettes), `false` (colonne réservée au tableau). `tableau: false` : colonne réservée à la carte.
export function listeAdaptative({ items, colonnes, lien = null, actions = null, tri = null, vide = null, pas = 50 }) {
  let lignes = items;
  let pages = 1;
  let ordre = tri ? { cle: tri.cle, decroissant: !!tri.decroissant } : { cle: null, decroissant: false };
  const triables = colonnes.filter((c) => c.tri);
  // `tableau: false` : colonne réservée à la carte du téléphone (un bloc dépliable, par exemple), absente du tableau.
  const colonnesTableau = colonnes.filter((c) => c.tableau !== false);
  const racine = h("div", { class: "liste-adaptative" });
  const contenu = (c, x) => {
    const v = c.rendu ? c.rendu(x) : x[c.cle];
    return v === null || v === undefined || v === "" ? null : v;
  };
  const roleMobile = (c, i) => (c.mobile !== undefined ? c.mobile : i === 0 ? "titre" : "sous");
  const carte = (x) => {
    const parRole = (r) => colonnes.filter((c, i) => roleMobile(c, i) === r).map((c) => (c.rendu_mobile ? c.rendu_mobile(x) ?? null : contenu(c, x))).filter((v) => v !== null);
    const titre = parRole("titre");
    const droite = parRole("droite");
    const sous = parRole("sous");
    const pied = parRole("pied");
    const act = actions ? actions(x) : null;
    const corps = [
      h("span", { class: "carte-titre" }, titre),
      droite.length ? h("span", { class: "carte-droite" }, droite.map((v) => (v instanceof Node ? v : h("strong", null, v)))) : null,
      sous.length ? h("span", { class: "carte-sous" }, sous.flatMap((v, i) => (i ? [" · ", v] : [v]))) : null,
      pied.length ? h("span", { class: "carte-pied" }, pied) : null,
    ];
    const href = lien ? lien(x) : null;
    return h("li", { class: "carte" }, href ? h("a", { class: "carte-lien", href }, corps) : h("div", { class: "carte-lien statique" }, corps), act ? h("div", { class: "carte-actions-fin" }, act) : null);
  };
  const dessiner = () => {
    const tries = trier(lignes, ordre.cle ? triables.find((c) => c.cle === ordre.cle)?.tri : null, ordre.decroissant);
    const { visibles, reste, total } = tranche(tries, pas, pages);
    vider(racine);
    if (!total) return void racine.append(vide || h("p", { class: "vide-court" }, tr("Rien à afficher.")));
    if (triables.length) {
      racine.append(
        h(
          "div",
          { class: "tri-mobile seulement-mobile" },
          h("label", { for: "tri-liste" }, tr("Trier par")),
          h(
            "select",
            { id: "tri-liste", onchange: (e) => ((ordre = { cle: e.target.value.split(":")[0], decroissant: e.target.value.endsWith(":desc") }), (pages = 1), dessiner(), document.getElementById("tri-liste")?.focus()) },
            h("option", { value: ":asc", selected: !ordre.cle }, tr("Ordre d'origine")),
            triables.flatMap((c) => [
              h("option", { value: `${c.cle}:asc`, selected: ordre.cle === c.cle && !ordre.decroissant }, tr("{colonne}, croissant", { colonne: c.titre })),
              h("option", { value: `${c.cle}:desc`, selected: ordre.cle === c.cle && ordre.decroissant }, tr("{colonne}, décroissant", { colonne: c.titre })),
            ])
          )
        )
      );
    }
    racine.append(
      h("ul", { class: "cartes seulement-mobile" }, visibles.map(carte)),
      h(
        "table",
        { class: "tableau seulement-bureau" },
        h(
          "thead",
          null,
          h(
            "tr",
            null,
            colonnesTableau.map((c) =>
              h(
                "th",
                { scope: "col", class: c.num ? "num" : null, "aria-sort": ordre.cle === c.cle ? (ordre.decroissant ? "descending" : "ascending") : c.tri ? "none" : null },
                c.tri
                  ? h("button", { type: "button", class: "tri-entete", onclick: () => ((ordre = { cle: c.cle, decroissant: ordre.cle === c.cle && !ordre.decroissant }), (pages = 1), dessiner()) }, c.titre, h("span", { class: "tri-sens", "aria-hidden": "true" }, ordre.cle === c.cle ? (ordre.decroissant ? "↓" : "↑") : ""))
                  : c.titre
              )
            ),
            actions ? h("th", { scope: "col" }, h("span", { class: "visuellement-cache" }, tr("Actions"))) : null
          )
        ),
        h(
          "tbody",
          null,
          visibles.map((x) =>
            h(
              "tr",
              null,
              colonnesTableau.map((c, i) => {
                const v = contenu(c, x);
                const href = lien && i === 0 && v !== null && !(v instanceof Node && v.querySelector && v.querySelector("a")) ? lien(x) : null;
                return h("td", { class: c.num ? "num" : null, "data-label": c.titre }, href ? h("a", { href }, v) : v);
              }),
              actions ? h("td", { class: "action-cellule" }, actions(x)) : null
            )
          )
        )
      )
    );
    if (reste > 0) {
      racine.append(
        h(
          "div",
          { class: "liste-suite" },
          h("p", { class: "aide", role: "status" }, tr("{n} affichés sur {total}", { n: visibles.length, total })),
          h("button", { type: "button", class: "secondaire", onclick: () => (pages++, dessiner()) }, tr("Afficher {n} de plus", { n: Math.min(pas, reste) }))
        )
      );
    }
  };
  dessiner();
  return {
    noeud: racine,
    mettre(nouveaux) {
      lignes = nouveaux;
      pages = 1;
      dessiner();
    },
  };
}

// Barre de recherche et de filtres d'une liste : recherche collante en haut, puces pour le filtre principal, bouton « Filtrer »
// qui ouvre une feuille pour les autres filtres sur téléphone ; sur ordinateur tous les champs restent à plat.
//   barreFiltres({
//     recherche: { valeur, placeholder, libelle },            // facultatif
//     puces: { options: [{ valeur, libelle, nombre }], valeur, libelle },   // facultatif
//     filtres: [{ cle, libelle, type: "select"|"date"|"texte", options: [{ valeur, libelle }], valeur, neutre: "" }],
//     onchange: (valeurs) => …   // valeurs : { recherche, puces, [cle]: valeur }, appelée à chaque changement
//   })  →  { noeud, valeurs(), definir(partiel), nombres({ valeur: n }), options(cle, options) }
export function barreFiltres({ recherche = null, puces = null, filtres = [], onchange }) {
  const v = { recherche: recherche ? recherche.valeur || "" : "", puces: puces ? puces.valeur : null };
  for (const f of filtres) v[f.cle] = f.valeur ?? f.neutre ?? "";
  const prevenir = () => onchange && onchange({ ...v });
  // Une croix de 44 px efface la recherche et relance le filtre ; elle n'apparaît que sur un champ rempli (audit mobile, n° 1). La croix
  // native du champ « search » est masquée (trop petite au doigt, absente de Firefox).
  const champSaisie = recherche ? saisie(h("input", { id: "filtre-recherche", type: "search", placeholder: recherche.placeholder || tr("Rechercher"), value: v.recherche, oninput: (e) => ((v.recherche = e.target.value), majCroix(), prevenir()) }), "recherche") : null;
  const croix = recherche ? h("button", { type: "button", class: "bouton-icone effacer-recherche", "aria-label": tr("Effacer la recherche"), title: tr("Effacer la recherche"), hidden: !v.recherche, onclick: () => { champSaisie.value = v.recherche = ""; majCroix(); champSaisie.focus(); prevenir(); } }, icone("fermer", 18)) : null;
  function majCroix() {
    if (croix) croix.hidden = !v.recherche;
  }
  const champRecherche = recherche ? h("div", { class: "champ recherche" }, h("label", { for: "filtre-recherche", class: "visuellement-cache" }, recherche.libelle || tr("Rechercher")), h("div", { class: "recherche-zone" }, champSaisie, croix)) : null;
  const rangeePuces = puces ? fabriquePuces({ options: puces.options, valeur: puces.valeur, libelle: puces.libelle, onchange: (x) => ((v.puces = x), prevenir()) }) : null;
  const controle = (f, id) => {
    const maj = (e) => {
      v[f.cle] = e.target.value;
      miseAJourBouton();
      prevenir();
    };
    if (f.type === "select") return h("select", { id, onchange: maj, value: v[f.cle] }, f.options.map((o) => h("option", { value: o.valeur }, o.libelle)));
    if (f.type === "date") return h("input", { id, type: "date", value: v[f.cle], onchange: maj });
    return saisie(h("input", { id, type: "text", value: v[f.cle], oninput: maj }), "texte");
  };
  const enLigne = filtres.length ? h("div", { class: "filtres-ligne seulement-bureau" }, filtres.map((f, i) => h("div", { class: "champ" }, h("label", { for: `filtre-b-${i}` }, f.libelle), controle(f, `filtre-b-${i}`)))) : null;
  const bouton = filtres.length ? h("button", { type: "button", class: "secondaire bouton-filtrer seulement-mobile", onclick: ouvrirFeuille, "aria-haspopup": "dialog" }) : null;
  function miseAJourBouton() {
    if (!bouton) return;
    const n = compterFiltres(filtres, v);
    ajouter(vider(bouton), [icone("filtrer", 18), h("span", null, tr("Filtrer")), n ? h("span", { class: "puce-nombre", "aria-label": pluriel(n, N_("filtre actif"), N_("filtres actifs")) }, n) : null]);
  }
  function ouvrirFeuille() {
    let ferme;
    const champs = filtres.map((f, i) => h("div", { class: "champ" }, h("label", { for: `filtre-f-${i}` }, f.libelle), controle(f, `filtre-f-${i}`)));
    ferme = modal(
      tr("Filtrer"),
      h(
        "div",
        { class: "modal-corps feuille-filtres" },
        champs,
        h(
          "div",
          { class: "actions" },
          h("button", { type: "button", class: "secondaire", onclick: () => (definir(Object.fromEntries(filtres.map((f) => [f.cle, f.neutre ?? ""]))), ferme()) }, tr("Réinitialiser")),
          h("button", { type: "button", class: "principal", "data-autofocus": "", onclick: () => ferme() }, tr("Appliquer"))
        )
      ),
      { protege: false }
    );
  }
  function definir(partiel) {
    Object.assign(v, partiel);
    if (champRecherche && "recherche" in partiel) ((champSaisie.value = v.recherche), majCroix());
    if (rangeePuces && "puces" in partiel) rangeePuces.definir(v.puces);
    if (enLigne) filtres.forEach((f, i) => { const c = enLigne.querySelector(`#filtre-b-${i}`); if (c) c.value = v[f.cle]; });
    miseAJourBouton();
    prevenir();
  }
  // Les comptes des puces et les choix d'un filtre suivent la recherche et les autres filtres (une puce annonce ce qu'elle montrerait) :
  // `nombres({ valeur: n })` met à jour les puces, `options(cle, [{ valeur, libelle }])` refait la liste d'un filtre (au bureau et dans la feuille).
  function nombres(parValeur) {
    if (!rangeePuces || !puces) return;
    const boutons = [...rangeePuces.noeud.querySelectorAll(".puce")];
    puces.options.forEach((o, i) => {
      const n = parValeur[o.valeur];
      if (!boutons[i] || n === undefined) return;
      let pastille = boutons[i].querySelector(".puce-nombre");
      if (!pastille) boutons[i].append((pastille = h("span", { class: "puce-nombre" })));
      pastille.textContent = n;
    });
  }
  function options(cle, nouvelles) {
    const i = filtres.findIndex((f) => f.cle === cle);
    if (i < 0) return;
    filtres[i].options = nouvelles;
    const choix = enLigne && enLigne.querySelector(`#filtre-b-${i}`);
    if (!choix) return;
    choix.replaceChildren(...nouvelles.map((o) => h("option", { value: o.valeur }, o.libelle)));
    choix.value = v[cle];
  }
  miseAJourBouton();
  const noeud = h("div", { class: "barre-filtres" }, h("div", { class: "barre-filtres-haut" }, champRecherche, bouton), rangeePuces ? rangeePuces.noeud : null, enLigne);
  return { noeud, valeurs: () => ({ ...v }), definir, nombres, options };
}

// Sections repliables d'une fiche : chaque `section` enfant de `racine` qui a un titre h2 devient un bloc <details> (titre en tête, chevron).
// `ouverts` : titres des sections ouvertes d'emblée sur téléphone ; sur grand écran tout reste ouvert comme avant.
// Le titre d'origine est masqué dans le corps (il passe dans le résumé), les boutons voisins du titre restent. Le choix de la personne
// est gardé par fiche tant que la page n'est pas rechargée. Une ancre vers un champ caché (#form-paiement) ouvre sa section avant d'y aller.
const etatsRepli = new Map();
export function plierSections(racine, { cle, ouverts = new Set() }) {
  const large = window.matchMedia("(min-width: 720px)");
  const reperes = [];
  let n = 0;
  for (const section of [...racine.children].filter((e) => e.tagName === "SECTION")) {
    const titre = section.querySelector(":scope > h2, :scope > .petit-entete > h2");
    if (!titre) continue;
    const nom = titre.textContent;
    const memo = etatsRepli.get(`${cle}|${nom}`);
    // Le titre reste un titre pour un lecteur d'écran (navigation par titres) : un h2 qui contient le bouton de repli.
    const idCorps = `repli-${cle}-${n++}`.replace(/[^A-Za-z0-9_-]/g, "-");
    const bouton = h("button", { type: "button", class: "repli-titre", "aria-controls": idCorps }, h("span", null, nom), icone("chevron", 18));
    const corps = h("div", { class: "repli-corps", id: idCorps });
    while (section.firstChild) corps.append(section.firstChild);
    let ouvert = memo ?? ouverts.has(nom);
    const maj = () => {
      const tout = large.matches;
      const vu = tout || ouvert;
      corps.hidden = !vu;
      // Au-dessus de 720 px tout reste ouvert et le titre n'est plus un bouton : seulement un titre.
      bouton.setAttribute("aria-disabled", String(tout));
      bouton.tabIndex = tout ? -1 : 0;
      if (tout) bouton.removeAttribute("aria-expanded");
      else bouton.setAttribute("aria-expanded", String(ouvert));
    };
    const ouvrir = (v) => { ouvert = v; etatsRepli.set(`${cle}|${nom}`, ouvert); maj(); };
    bouton.addEventListener("click", () => !large.matches && ouvrir(!ouvert));
    section.className = [section.className, "repli-section"].filter(Boolean).join(" ");
    section.append(h("h2", { class: "repli-h" }, bouton), corps);
    section._repli = { ouvrir, estOuvert: () => ouvert };
    reperes.push(maj);
    maj();
  }
  // Rotation d'une tablette ou fenêtre élargie : au-dessus de 720 px les titres ne se cliquent plus, tout s'ouvre.
  suivreLargeur("(min-width: 720px)", racine, () => reperes.forEach((maj) => maj()));
  racine.addEventListener(
    "click",
    (e) => {
      const lien = e.target.closest && e.target.closest('a[href^="#"]');
      const cible = lien && lien.getAttribute("href").length > 1 ? racine.querySelector(`[id="${lien.getAttribute("href").slice(1)}"]`) : null;
      const parent = cible && cible.closest(".repli-section");
      if (parent && parent._repli && !parent._repli.estOuvert()) parent._repli.ouvrir(true);
    },
    true
  );
  return racine;
}

// Groupes repliables d'un formulaire (les `fieldset` de Réglages) : la légende reste la légende du groupe et contient un bouton avec aria-expanded.
// Au-dessus de 720 px tout reste ouvert. `filtrer(q)` ne laisse que les groupes qui contiennent le texte cherché (et les ouvre) ; renvoie leur nombre.
export function plierGroupes(racine, { ouverts = (nom, i, fs) => fs.parentElement.querySelector("fieldset") === fs } = {}) {
  const large = window.matchMedia("(min-width: 720px)");
  const groupes = [];
  let forcer = false;
  racine.querySelectorAll("fieldset").forEach((fs, i) => {
    const legende = fs.querySelector(":scope > legend");
    if (!legende) return;
    const nom = legende.textContent;
    const corps = h("div", { class: "repli-corps" });
    [...fs.childNodes].filter((n) => n !== legende).forEach((n) => corps.append(n));
    const bouton = h("button", { type: "button", class: "repli-titre repli-groupe" }, h("span", null, nom), icone("chevron", 18));
    legende.replaceChildren(bouton);
    fs.append(corps);
    fs.classList.add("repli-groupe-fs");
    let ouvert = ouverts(nom, i, fs);
    const g = { fs, texte: "", maj() { const vu = large.matches || forcer || ouvert; corps.hidden = !vu; bouton.setAttribute("aria-disabled", String(large.matches)); bouton.tabIndex = large.matches ? -1 : 0; if (large.matches) bouton.removeAttribute("aria-expanded"); else bouton.setAttribute("aria-expanded", String(vu)); } };
    bouton.addEventListener("click", () => { if (large.matches) return; ouvert = !(forcer || ouvert); g.maj(); });
    groupes.push(g);
    g.maj();
  });
  suivreLargeur("(min-width: 720px)", racine, () => groupes.forEach((g) => g.maj()));
  const norm = (t) => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  return {
    filtrer(q) {
      const mots = norm(q).split(/\s+/).filter(Boolean);
      forcer = mots.length > 0;
      let n = 0;
      for (const g of groupes) {
        const t = norm(g.fs.textContent);
        const ok = mots.every((m) => t.includes(m));
        g.fs.hidden = !ok;
        if (ok) n++;
        g.maj();
      }
      return n;
    },
  };
}

// Une liste d'étapes (« Fait » / « À faire ») : sur téléphone, les étapes faites se replient derrière un bouton pour laisser la place à la suite.
export function resumerEtapes(liste) {
  if (window.matchMedia("(min-width: 720px)").matches) return;
  const faites = [...liste.querySelectorAll(":scope > .etape.fait")];
  if (faites.length < 2) return;
  liste.classList.add("etapes-resumees");
  const bouton = h("button", { type: "button", class: "lien etapes-voir", "aria-expanded": "false", onclick: () => ((liste.classList.toggle("etapes-resumees")), bouton.setAttribute("aria-expanded", liste.classList.contains("etapes-resumees") ? "false" : "true"), (bouton.textContent = liste.classList.contains("etapes-resumees") ? pluriel(faites.length, N_("Voir {n} étape faite"), N_("Voir les {n} étapes faites")) : tr("Masquer les étapes faites"))) }, pluriel(faites.length, N_("Voir {n} étape faite"), N_("Voir les {n} étapes faites")));
  liste.before(bouton);
}

export function telecharger(nom, contenu, type) {
  const url = URL.createObjectURL(new Blob([contenu], { type }));
  const a = h("a", { href: url, download: nom });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Montant reçu affiché sur une facture : valeur figée si le document est envoyé, sinon somme des paiements.
export function montantRecu(doc, paiements) {
  if (doc.type !== "facture") return 0;
  return doc.contenu.montant_recu != null ? Number(doc.contenu.montant_recu) : sommePaiements(paiements);
}

export function feuille(doc) {
  const dossier = etat.db.dossiers.find((d) => d.id === doc.dossier_id);
  const client = etat.db.clients.find((c) => c.id === dossier.client_id);
  const paiements = etat.db.paiements.filter((p) => p.dossier_id === dossier.id);
  return { noeud: renderDocument({ type: doc.type, doc, dossier, client, reglages: etat.db.reglages, recu: montantRecu(doc, paiements), nomPartenaire }), dossier, client };
}

export function pdf(doc) {
  const { noeud, dossier, client } = feuille(doc);
  imprimer(noeud, nomFichier(doc.type, doc, dossier, client));
}

// « VOYAGE EN THAÏLANDE - DÉCEMBRE 2026 » devient « Thaïlande - décembre 2026 ».
export function voyageTexte(bandeau, pays) {
  if (!bandeau) return pays || "";
  // Un titre tout en capitales (« VOYAGE EN THAÏLANDE - DÉCEMBRE 2026 ») est remis en minuscules ; un titre déjà
  // écrit normalement (liste de services en mode excursions) reste tel quel.
  const sans = bandeau.replace(/^VOYAGE (EN|AU)\s+/i, "");
  const t = sans === sans.toUpperCase() ? sans.toLowerCase() : sans;
  return t.charAt(0).toUpperCase() + t.slice(1);
}

// Aperçu A4 réduit à la largeur disponible. `fabrique` renvoie une feuille neuve à chaque appel.
export function apercuA4(fabrique) {
  const echelle = h("div", { class: "apercu-echelle" });
  const cadre = h("div", { class: "apercu-cadre" }, echelle);
  const zone = h("div", { class: "apercu" }, cadre);
  const ajuster = () => {
    const largeur = zone.clientWidth;
    if (!largeur || !echelle.firstChild) return;
    const s = Math.min(1, (largeur - 2) / 794);
    echelle.style.transform = `scale(${s})`;
    cadre.style.height = `${echelle.firstChild.offsetHeight * s}px`;
    cadre.style.width = `${794 * s}px`;
  };
  const redessiner = () => {
    vider(echelle).append(fabrique());
    ajuster();
  };
  new ResizeObserver(() => requestAnimationFrame(ajuster)).observe(zone);
  redessiner();
  return { zone, redessiner };
}

// L'Assistant sur ordinateur (20.11.2026), à côté de « Nouveau dossier » : la seule entrée des demandes et des confirmations collées,
// à la place de « Coller une demande » et « Coller une confirmation ». Mêmes règles que l'onglet.
export const boutonAssistant = () =>
  agentActif(etat.db && etat.db.reglages) && peut("partenaires.lire") && peut("dossiers.ecrire") ? h("a", { class: "bouton secondaire seulement-bureau", href: "#/agent/nouvelle" }, tr("Assistant")) : null;

// Éditeur du logiciel : ses clients (clients_plateforme, migration 45), relus à chaque affichage pour qu'un client créé apparaisse tout de suite.
// Sa propre organisation (Zwald, ou celle de la démo) n'est pas un client. « Reprendre » tant que personne du client ne s'est connecté.
// Affichée sur l'écran d'un compte sans entreprise et dans Administration (admin : titre au format de l'écran, phrase quand la liste est vide).
export function listeClientsPlateforme({ apres = () => {}, admin = false } = {}) {
  // Dans Administration, le titre est là dès l'affichage : plierSections replie la section par son h2 et le contenu arrive dans « corps ».
  const corps = h("div");
  const section = admin ? h("section", { class: "liste-clients" }, h("h2", null, tr("Clients")), corps) : h("section", { class: "liste-clients", "aria-label": tr("Clients"), style: "margin-top:1.5rem;text-align:left" }, corps);
  const lire = etat.store.clientsPlateforme ? etat.store.clientsPlateforme() : Promise.resolve((etat.brut && etat.brut.organisations) || []);
  lire
    .then((toutes) => {
      const liste = (toutes || []).filter((o) => o.id !== (etat.moi && etat.moi.organisation_id));
      if (!liste.length) {
        if (admin) corps.append(h("p", { class: "aide" }, tr("Aucun client pour l'instant. « Nouveau client » crée son organisation et son administrateur.")));
        return;
      }
      corps.append(
        admin ? h("p", { class: "aide" }, pluriel(liste.length, N_("{n} client."), N_("{n} clients."))) : h("h2", { style: "font-size:1rem;margin:0 0 .5rem" }, tr("Clients ({n})", { n: liste.length })),
        h(
          "ul",
          { style: "list-style:none;margin:0;padding:0" },
          ...liste.map((o) =>
            h(
              "li",
              { style: "display:flex;gap:.75rem;align-items:center;justify-content:space-between;padding:.5rem 0;border-top:1px solid rgba(0,0,0,.08)" },
              h(
                "div",
                null,
                h("strong", null, o.nom),
                h("div", { class: "aide" }, [o.langue === "fr" ? "FR" : "EN", o.fuseau, o.created_at ? formatDate(String(o.created_at).slice(0, 10)) : "", o.neuve ? (o.entreprises ? tr("pas encore connecté") : tr("entreprise à installer")) : null].filter(Boolean).join(" · "))
              ),
              o.neuve ? h("button", { class: "secondaire", type: "button", onclick: async () => (await import("./admin.mjs")).reprendreClientModal(o, apres) }, tr("Reprendre")) : null
            )
          )
        )
      );
    })
    .catch((err) => corps.append(h("p", { class: "aide" }, tr("Liste des clients indisponible : {message}", { message: err.message }))));
  return section;
}
