// Les liens que l'Assistant écrit vers les écrans de la comptabilité (03.12.2026), découpés dans un texte pour que l'écran les rende
// cliquables. LISTE BLANCHE : seulement les adresses internes ci-dessous, à la forme exacte rendue par les outils (agent-compta-lecture.mjs,
// banque-lecture.js), avec leur entreprise. Jamais un lien externe, jamais une autre adresse, jamais le libellé écrit par le modèle : le
// mot du lien est celui de l'écran. Un lien d'une entreprise que la personne n'a pas reste du texte. Logique pure, testée.
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const MOIS = "20\\d{2}-(?:0[1-9]|1[0-2])";
// Un classement préparé (banque_preparer_classement) : la ligne, la nature, la recherche et la catégorie, rien d'autre.
const PREPARE = "(?:&ligne=[0-9a-f]{8}&nature=[a-z_]{3,20}(?:&q=(?:[A-Za-z0-9_~'*()!-]|%[0-9A-Fa-f]{2}){1,480})?(?:&categorie=[a-z0-9_]{2,40})?)?";
const FORMES = [
  { ecran: "banque", re: `#/banque\\?compte=${UUID}&mois=(${MOIS})&vue=(?:mouvements|depenses)&entite=(${UUID})${PREPARE}`, mois: 1, entite: 2 },
  { ecran: "releves", re: `#/fiduciaire/releves/(${MOIS})(?:/${UUID})?\\?entite=(${UUID})`, mois: 1, entite: 2 },
  { ecran: "fiduciaire", re: `#/fiduciaire\\?entite=(${UUID})`, entite: 1 },
  { ecran: "dossier", re: `#/dossier/(${UUID})\\?entite=(${UUID})`, dossier: 1, entite: 2 },
  { ecran: "encaisser", re: `#/encaisser\\?entite=(${UUID})`, entite: 1 },
  { ecran: "du", re: `#/du\\?entite=(${UUID})`, entite: 1 },
  { ecran: "analyses", re: `#/analyses\\?entite=(${UUID})`, entite: 1 },
];
const UNE = FORMES.map((f) => f.re.replace(/\((?!\?)/g, "(?:")).join("|");
// Ni précédée d'un morceau d'adresse (« https://exemple.test/#/du » reste du texte), ni suivie de quoi que ce soit qui la prolonge. Les
// habillages que le modèle ajoute parfois (« [mot](adresse) », « `adresse` ») sont retirés avec elle : le mot affiché est celui d'ici.
const LIEN = new RegExp(`(?:\\[[^\\]\\n]{0,80}\\]\\((${UNE})\\)|\`(${UNE})\`|(?<![\\w/.:=&?#%@)-])(${UNE})(?![0-9a-z&=/_%#-]|\\?\\w))`, "gi");

// L'écran Comptabilité commun (PR 472) devient l'endroit où mener. Les outils et les messages gardent les adresses ci-dessus, qui continuent
// de marcher : seul le clic change de destination.
export const ECRAN_COMPTABILITE = true;

// La même destination dans la Comptabilité : #/comptabilite/AAAA-MM/<onglet>?e=<entreprise>. Les listes « à ce jour » gardent tous les mois,
// comme leurs anciennes adresses (tout=1). Un dossier n'est pas dans la Comptabilité : son adresse ne change pas.
export function adresseEcran(adresse, comptabilite = ECRAN_COMPTABILITE) {
  const lu = comptabilite ? lireLienEcran(adresse) : null;
  if (!lu || lu.ecran === "dossier" || lu.ecran === "analyses") return adresse;
  const q = new URLSearchParams(String(adresse).split("?")[1] || "");
  const releve = /^#\/fiduciaire\/releves\/[^/?]+\/([^/?]+)/i.exec(adresse);
  const prepare = Object.fromEntries(["ligne", "nature", "q", "categorie"].filter((k) => q.get(k)).map((k) => [k, q.get(k)]));
  const extra = lu.ecran === "banque" ? { compte: q.get("compte"), vue: q.get("vue"), ...prepare } : ["fiduciaire", "encaisser", "du"].includes(lu.ecran) ? { tout: "1" } : {};
  const chemin = ["#/comptabilite", lu.mois, lu.ecran, releve && releve[1]].filter(Boolean).join("/");
  return `${chemin}?${new URLSearchParams({ e: lu.entite, ...extra })}`;
}

export function lireLienEcran(adresse) {
  for (const f of FORMES) {
    const m = new RegExp(`^${f.re}$`, "i").exec(adresse);
    if (!m) continue;
    return { ecran: f.ecran, entite: m[f.entite].toLowerCase(), ...(f.mois ? { mois: m[f.mois] } : {}), ...(f.dossier ? { dossier: m[f.dossier].toLowerCase() } : {}) };
  }
  return null;
}

// Rend [{ texte }] et [{ lien, ecran, entite, mois?, dossier? }] dans l'ordre. `permis(entite)` : l'entreprise est-elle à la personne ?
export function morceauxLiens(texte = "", permis = () => true) {
  const t = String(texte || "");
  const out = [];
  let i = 0;
  for (const m of t.matchAll(LIEN)) {
    const adresse = m[1] || m[2] || m[3];
    const lu = lireLienEcran(adresse);
    if (!lu || !permis(lu.entite)) continue;
    if (m.index > i) out.push({ texte: t.slice(i, m.index) });
    out.push({ lien: adresse, ...lu });
    i = m.index + m[0].length;
  }
  if (i < t.length || !out.length) out.push({ texte: t.slice(i) });
  return out;
}
