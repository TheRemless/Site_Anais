// Mise à jour sur place de l'écran WhatsApp (29.11.2026) : un message reçu, un statut « lu » ou une relecture ne refont plus tout l'écran.
// L'écran neuf est construit en mémoire, puis comparé à celui affiché, morceau par morceau :
//   - un morceau identique reste tel quel (même nœud : image chargée, défilement, focus, curseur, texte en cours de frappe) ;
//   - un morceau changé est remplacé, sauf s'il contient le focus (champ en cours de saisie, bouton touché) : il attend que le focus parte ;
//   - les lignes de la liste et les bulles du fil sont rangées par identifiant : une ligne qui remonte est déplacée, pas refaite.
// Rien ici ne lit les données : seulement des nœuds. Testé par tests/gestion-whatsapp-fluide.test.js (DOM minimal de tests/aides-dom.mjs).

// Ce qu'un morceau montre, sans ce que l'outil ou la personne y ajoute après coup : la hauteur d'un champ qui suit son texte, un bloc déplié,
// une ligne marquée « en ouverture » au toucher, les indices de défilement d'une rangée (app.mjs, indicesDefilement) et les actions grisées
// hors connexion (marquerHorsLigne). Sans cela, un morceau identique serait refait à chaque mise à jour.
const CLASSES_VOLATILES = ["en-ouverture", "suite-droite", "suite-gauche"];
export function signature(n) {
  if (!n || n.nodeType !== 1) return n ? `#${n.textContent}` : "";
  const copie = n.cloneNode(true);
  const tous = [];
  const parcourir = (x) => (tous.push(x), [...x.children].forEach(parcourir));
  parcourir(copie);
  for (const x of tous) {
    if (x.tagName === "TEXTAREA") x.removeAttribute("style");
    if (x.tagName === "DETAILS") x.removeAttribute("open");
    for (const c of CLASSES_VOLATILES) if (x.classList && x.classList.contains(c)) x.classList.remove(c);
    if (x.getAttribute("class") === "") x.removeAttribute("class");
    x.removeAttribute("data-indice");
    if (x.hasAttribute("data-hors-ligne")) {
      const titre = x.getAttribute("data-hors-ligne");
      x.removeAttribute("data-hors-ligne");
      x.removeAttribute("aria-disabled");
      if (titre === "-") x.removeAttribute("title");
      else x.setAttribute("title", titre);
    }
  }
  return copie.outerHTML;
}

export const contientFocus = (n) => {
  const a = typeof document !== "undefined" ? document.activeElement : null;
  return !!a && a !== document.body && !!n && (n === a || (typeof n.contains === "function" && n.contains(a)));
};

// Les blocs <details> ouverts par la personne restent ouverts dans le morceau qui remplace l'ancien (même ordre).
function garderOuverts(ancien, neuf) {
  const a = ancien.tagName === "DETAILS" ? [ancien] : [...ancien.querySelectorAll("details")];
  const b = neuf.tagName === "DETAILS" ? [neuf] : [...neuf.querySelectorAll("details")];
  a.forEach((d, i) => b[i] && d.open && (b[i].open = true));
}

// Clé d'un enfant : son identifiant (data-message, data-conv, data-jour, data-cle), sinon sa balise, sa première classe et son rang parmi ses
// semblables. Seule la première classe compte : un état (« repliee », « en-cours », « echec ») ne fait pas d'un bloc un autre bloc, sinon
// l'ancien, gardé parce qu'il a le focus, et le neuf s'afficheraient l'un sous l'autre. Deux écrans qui montrent la même chose donnent les
// mêmes clés.
export function cles(enfants) {
  const vus = new Map();
  return enfants.map((n) => {
    if (n.nodeType !== 1) return `#texte:${n.textContent}`;
    const attr = (k) => n.getAttribute(`data-${k}`);
    if (attr("cle")) return `cle:${attr("cle")}`;
    const id = attr("message") || attr("conv") || attr("jour");
    if (id) return `id:${id}`;
    const base = `${n.tagName}.${String(n.getAttribute("class") || "").trim().split(/\s+/)[0]}`;
    const rang = vus.get(base) || 0;
    vus.set(base, rang + 1);
    return `${base}#${rang}`;
  });
}

// Range les enfants de `parent` comme `voulus`, en déplaçant le moins possible (un nœud déjà à sa place n'est pas touché). Le nœud qui a le
// focus ne bouge jamais : déplacer un champ le ferait perdre au navigateur (clavier du téléphone refermé). Les autres se rangent autour de lui.
export function ranger(parent, voulus) {
  const garder = new Set(voulus);
  for (const n of [...parent.childNodes]) if (!garder.has(n)) n.remove();
  const i = voulus.findIndex((n) => n.parentNode === parent && contientFocus(n));
  if (i < 0) {
    voulus.forEach((n, k) => {
      const ici = parent.childNodes[k];
      if (ici !== n) parent.insertBefore(n, ici || null);
    });
    return;
  }
  let ref = voulus[i];
  for (let k = i - 1; k >= 0; k--) {
    if (voulus[k].nextSibling !== ref || voulus[k].parentNode !== parent) parent.insertBefore(voulus[k], ref);
    ref = voulus[k];
  }
  ref = voulus[i];
  for (let k = i + 1; k < voulus.length; k++) {
    if (ref.nextSibling !== voulus[k]) parent.insertBefore(voulus[k], ref.nextSibling);
    ref = voulus[k];
  }
}

// Compare les enfants de `ancien` (affiché) à ceux de `neuf` (construit en mémoire) et met `ancien` à jour.
// `recursifs` : les morceaux à comparer dedans plutôt qu'en bloc (la zone des messages, une journée de messages, la colonne de la liste).
// `garderToujours` : un nœud affiché à garder même absent de l'écran neuf (le bouton « Nouveaux messages », tenu par le suivi du défilement).
// Rend { remplaces, differes } : combien de morceaux ont changé, et ceux qui attendent que le focus les quitte.
// Un morceau affiché qu'on ne remplace pas maintenant : il a le focus, ou il montre un retour bref (data-ephemere : « Copié », « Préparation
// demandée… ») et le morceau neuf est du même type. Un bloc qui change de type (la réponse préparée arrive à la place de « Préparer une
// réponse ») passe tout de suite, retour bref ou non.
const premiereClasse = (n) => (n && n.nodeType === 1 ? String(n.getAttribute("class") || "").trim().split(/\s+/)[0] : "");
const ephemere = (n) => n.nodeType === 1 && (n.hasAttribute("data-ephemere") || !!n.querySelector("[data-ephemere]"));
export const aRetenir = (n, neuf = null) => contientFocus(n) || (!!neuf && ephemere(n) && premiereClasse(n) === premiereClasse(neuf));

export function transposer(ancien, neuf, { recursifs = () => false, garderToujours = () => false, apresRemplacement = null } = {}) {
  const bilan = { remplaces: 0, differes: [] };
  const defilements = [];
  const anciens = [...ancien.childNodes];
  const neufs = [...neuf.childNodes];
  const parCle = new Map();
  cles(anciens).forEach((k, i) => parCle.set(k, anciens[i]));
  const voulus = [];
  cles(neufs).forEach((k, i) => {
    const n = neufs[i];
    const a = parCle.get(k);
    parCle.delete(k);
    if (!a) {
      // Un repère vers un nœud affiché (bulle reprise) : le nœud lui-même.
      voulus.push(n.vivant || n);
      bilan.remplaces++;
      return;
    }
    if (a === n || n.vivant === a) return void voulus.push(a);
    if (a.nodeType === 1 && n.nodeType === 1 && a.tagName === n.tagName && recursifs(a, n)) {
      const b = transposer(a, n, { recursifs, garderToujours, apresRemplacement });
      // Les attributs du conteneur suivent (classe, état), sans toucher à ses enfants.
      copierAttributs(a, n);
      bilan.remplaces += b.remplaces;
      bilan.differes.push(...b.differes);
      return void voulus.push(a);
    }
    if (signature(a) === signature(n)) return void voulus.push(a);
    if (aRetenir(a, n)) {
      bilan.differes.push(a);
      return void voulus.push(a);
    }
    if (a.nodeType === 1 && n.nodeType === 1) {
      garderOuverts(a, n);
      // Un rang de puces défilé de côté, une liste défilée : le morceau neuf reprend la position.
      if (a.scrollLeft || a.scrollTop) defilements.push([n, a.scrollLeft, a.scrollTop]);
      if (apresRemplacement) apresRemplacement(a, n);
    }
    bilan.remplaces++;
    voulus.push(n);
  });
  // Ce qui n'est plus dans l'écran neuf part, sauf ce qu'il faut garder (bouton « Nouveaux messages ») ou ce qui a le focus.
  for (const a of parCle.values()) {
    if (garderToujours(a)) voulus.push(a);
    else if (aRetenir(a)) (bilan.differes.push(a), voulus.push(a));
    else bilan.remplaces++;
  }
  ranger(ancien, voulus);
  for (const [n, x, y] of defilements) (n.scrollLeft = x), (n.scrollTop = y);
  return bilan;
}

export function copierAttributs(cible, source) {
  for (const { name } of [...cible.attributes]) if (!source.hasAttribute(name) && name !== "style") cible.removeAttribute(name);
  for (const { name, value } of [...source.attributes]) if (cible.getAttribute(name) !== value) cible.setAttribute(name, value);
}
