// « Copier » une règle pour l'envoyer au client (audit du 07.12.2026) : le texte sans nom de partenaire ni net. Logique pure.

const sansAccents = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

// Des mots trop communs pour désigner à eux seuls un prestataire (« Thanara Tour » se cherche aussi par « Thanara », pas par « Tour »).
const COMMUNS = new Set("tour tours travel transport company co ltd speedboat speed boat boats ferry ferries taxi transfer transfers express service services agency agence the le la les de des du koh island islands demo".split(" "));

const motEntier = (texte, mot) => new RegExp(`(^|[^a-z0-9])${mot.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^a-z0-9])`).test(texte);

// Ce qui, dans ce texte, ne doit pas partir chez un client : les noms de partenaires cités et les mots du prix d'achat. Rend la liste des
// mots à retirer, telle qu'on la montre (vide : le texte peut partir).
export function aRetirer(texte, partenaires = []) {
  const t = sansAccents(texte);
  const trouves = [];
  for (const p of partenaires) {
    const nom = sansAccents(p.nom).trim();
    if (!nom) continue;
    const propres = nom.split(/[^a-z0-9]+/).filter((m) => m.length >= 4 && !COMMUNS.has(m));
    if (motEntier(t, nom) || propres.some((m) => motEntier(t, m)) || (p.nom_thai && String(texte).includes(p.nom_thai))) trouves.push(p.nom);
  }
  for (const [mot, forme] of [["net", /(^|[^a-z])nets?($|[^a-z])/], ["commission", /commission/], ["marge", /(^|[^a-z])(marges?|margins?|markup)($|[^a-z])/]]) if (forme.test(t)) trouves.push(mot);
  return [...new Set(trouves)];
}

// Les frais de parc écrits pour le client, dans la langue qu'il lit (celle de ses messages). `adulte` et `enfant` : montants déjà mis en
// forme (« 200 THB »), vides si inconnus. Jamais la note ni les partenaires concernés : ce sont des notes de l'agence.
const MOTS_CLIENT = {
  fr: { adulte: "{prix} par adulte", enfant: "{prix} par enfant", fin: "à payer en espèces sur place", deux: " : " },
  en: { adulte: "{prix} per adult", enfant: "{prix} per child", fin: "to be paid in cash on site", deux: ": " },
};
// Le nom d'un frais : son groupe puis son libellé (« National park fees, 4 Islands »), sans répéter un groupe que le libellé contient déjà.
export const nomFrais = ({ libelle = "", groupe = "" } = {}) => (groupe && !sansAccents(libelle).includes(sansAccents(groupe)) ? [groupe, libelle].filter(Boolean).join(", ") : libelle);

export function fraisPourClient({ libelle = "", groupe = "", adulte = "", enfant = "" } = {}, langue = "fr") {
  const mots = MOTS_CLIENT[langue] || MOTS_CLIENT.fr;
  const montants = [adulte && mots.adulte.replace("{prix}", adulte), enfant && mots.enfant.replace("{prix}", enfant)].filter(Boolean);
  return `${nomFrais({ libelle, groupe })}${mots.deux}${[...montants, mots.fin].join(", ")}.`;
}

// Le texte d'une carte de règle, une ligne par règle.
export function texteRegle(valeur) {
  if (Array.isArray(valeur)) return valeur.map((x) => (x && typeof x === "object" ? [x.lieu, x.ou].filter(Boolean).join(" : ") : String(x || "").trim())).filter(Boolean).join("\n");
  return String(valeur || "").trim();
}
