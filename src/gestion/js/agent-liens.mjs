// Les liens que l'Assistant écrit vers les écrans de la comptabilité (03.12.2026), découpés dans un texte pour que l'écran les rende
// cliquables. LISTE BLANCHE : seulement les adresses internes ci-dessous, à la forme exacte rendue par les outils (agent-compta-lecture.mjs,
// banque-lecture.js), avec leur entreprise. Jamais un lien externe, jamais une autre adresse, jamais le libellé écrit par le modèle : le
// mot du lien est celui de l'écran. Un lien d'une entreprise que la personne n'a pas reste du texte. Logique pure, testée.
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const MOIS = "20\\d{2}-(?:0[1-9]|1[0-2])";
const FORMES = [
  { ecran: "banque", re: `#/banque\\?compte=${UUID}&mois=(${MOIS})&vue=(?:mouvements|depenses)&entite=(${UUID})`, mois: 1, entite: 2 },
  { ecran: "releves", re: `#/fiduciaire/releves/(${MOIS})(?:/${UUID})?\\?entite=(${UUID})`, mois: 1, entite: 2 },
  { ecran: "fiduciaire", re: `#/fiduciaire\\?entite=(${UUID})`, entite: 1 },
  { ecran: "dossier", re: `#/dossier/(${UUID})\\?entite=(${UUID})`, dossier: 1, entite: 2 },
  { ecran: "encaisser", re: `#/encaisser\\?entite=(${UUID})`, entite: 1 },
  { ecran: "du", re: `#/du\\?entite=(${UUID})`, entite: 1 },
];
const UNE = FORMES.map((f) => f.re.replace(/\((?!\?)/g, "(?:")).join("|");
// Ni précédée d'un morceau d'adresse (« https://exemple.test/#/du » reste du texte), ni suivie de quoi que ce soit qui la prolonge. Les
// habillages que le modèle ajoute parfois (« [mot](adresse) », « `adresse` ») sont retirés avec elle : le mot affiché est celui d'ici.
const LIEN = new RegExp(`(?:\\[[^\\]\\n]{0,80}\\]\\((${UNE})\\)|\`(${UNE})\`|(?<![\\w/.:=&?#%@)-])(${UNE})(?![0-9a-z&=/_%#-]|\\?\\w))`, "gi");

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
