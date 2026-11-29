// Recherche de la boîte WhatsApp (WA-08, vague 2 du 29.11.2026) : la logique sans écran, testée par node --test
// (tests/gestion-whatsapp-recherche.test.js). Dans la liste : les conversations en mémoire tout de suite (nom, numéro, dernier message),
// puis les messages trouvés par la base (whatsapp_rechercher, migration 70 : droits et entreprise appliqués par la base). Dans le fil : les
// messages affichés, surlignés, de l'un à l'autre.

// Sans casse ni accents (« Réservé » = « reserve »). Rend aussi, pour chaque caractère du texte réduit, sa position dans le texte d'origine.
export function reduire(texte = "") {
  const t = String(texte || "");
  let sortie = "";
  const pos = [];
  for (let i = 0; i < t.length; i++) {
    const r = t[i].normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
    for (const c of r) (sortie += c), pos.push(i);
  }
  return { texte: sortie, pos };
}
export const normaliser = (t) => reduire(t).texte;
export const RECHERCHE_MIN = 2;
// La recherche tapée, nettoyée : rien sous 2 caractères.
export const requete = (q) => {
  const t = String(q || "").replace(/\s+/g, " ").trim().slice(0, 100);
  return t.length >= RECHERCHE_MIN ? t : "";
};

// Les passages trouvés dans un texte : [[début, fin]] dans le texte d'origine, sans chevauchement, dans l'ordre. Toute la requête, telle
// quelle (sans casse ni accents).
export function occurrences(texte, q) {
  const cherche = normaliser(requete(q));
  if (!cherche || !texte) return [];
  const { texte: r, pos } = reduire(texte);
  const res = [];
  for (let i = r.indexOf(cherche); i >= 0; i = r.indexOf(cherche, i + cherche.length)) res.push([pos[i], pos[i + cherche.length - 1] + 1]);
  return res;
}

// Une conversation correspond si chaque mot de la recherche est dans son nom, son dernier message ou le nom de sa fiche ; ou si 4 chiffres
// au moins sont dans son numéro.
export function conversationCorrespond({ nom = "", telephone = "", apercu = "" } = {}, q = "") {
  const r = requete(q);
  if (!r) return false;
  const chiffres = r.replace(/\D/g, "");
  if (chiffres.length >= 4 && chiffres.length >= r.replace(/[\s+().-]/g, "").length - 1 && String(telephone).replace(/\D/g, "").includes(chiffres)) return true;
  const botte = normaliser(`${nom} ${apercu}`);
  return normaliser(r)
    .split(" ")
    .every((mot) => botte.includes(mot));
}

// Un texte coupé en morceaux, trouvés ou non, pour l'afficher avec <mark>.
export function morceaux(texte, q) {
  const t = String(texte || "");
  const occ = occurrences(t, q);
  const res = [];
  let i = 0;
  for (const [a, b] of occ) {
    if (a > i) res.push({ texte: t.slice(i, a), trouve: false });
    res.push({ texte: t.slice(a, b), trouve: true });
    i = b;
  }
  if (i < t.length) res.push({ texte: t.slice(i), trouve: false });
  return res;
}

// Un extrait d'environ `n` caractères autour du premier passage trouvé, avec « … » aux coupes. Le texte entier s'il est court.
export function extrait(texte, q, n = 140) {
  const t = String(texte || "").replace(/\s+/g, " ").trim();
  if (t.length <= n) return t;
  const occ = occurrences(t, q);
  const centre = occ.length ? occ[0][0] : 0;
  let debut = Math.max(0, centre - Math.floor(n / 3));
  const fin = Math.min(t.length, debut + n);
  debut = Math.max(0, fin - n);
  return `${debut > 0 ? "…" : ""}${t.slice(debut, fin).trim()}${fin < t.length ? "…" : ""}`;
}

// Résultats de la base : une ligne par message, les plus récents d'abord, ceux d'une conversation connue seulement (la RLS a déjà choisi).
export function resultatsMessages(lignes = [], conversations = new Map()) {
  const vus = new Set();
  return (lignes || [])
    .filter((l) => l && l.message_id && conversations.has(l.conversation_id) && !vus.has(l.message_id) && vus.add(l.message_id))
    .sort((a, b) => String(b.envoye_le).localeCompare(String(a.envoye_le)));
}

// Dans le fil : la position suivante (pas +1) ou précédente (pas -1), en boucle.
export const positionSuivante = (i, total, pas = 1) => (total ? (((i + pas) % total) + total) % total : -1);
