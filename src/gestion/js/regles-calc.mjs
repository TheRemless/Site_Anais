// « Copier » une règle pour l'envoyer au client (audit du 07.12.2026) : le texte sans nom de partenaire ni net. Logique pure.

const sansAccents = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

// Des mots trop communs pour désigner à eux seuls un prestataire (« Corail Tour » se cherche aussi par « Corail », pas par « Tour »).
const COMMUNS = new Set("tour tours travel transport company co ltd speedboat speed boat boats ferry ferries taxi transfer transfers express service services agency agence the le la les de des du koh island islands demo".split(" "));

const motEntier = (texte, mot) => new RegExp(`(^|[^a-z0-9])${mot.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^a-z0-9])`).test(texte);

// Les mots du prix d'achat, comme on les écrit dans une note de l'agence. « No extra cost » reste permis : seul un coût « à nous » compte.
const PRIX_D_ACHAT = [
  ["net", /(^|[^a-z])nett?s?($|[^a-z])/],
  ["commission", /commission|(^|[^a-z.])comm?\.?\s*\d+([.,]\d+)?\s*%/],
  ["marge", /(^|[^a-z])(marges?|margins?|markup)($|[^a-z])/],
  ["prix d'achat", /prix d.achat|prix achat|cost price|our cost|buying price/],
];
// Un numéro de téléphone (« +66 81 234 5678 », « 081-234-5678 ») : neuf chiffres au moins, une date n'en a que huit.
const NUMERO = /(?:\+\d|(?<![\d.\/])0)(?:[ -]?\d){8,11}/;

// Ce qui, dans ce texte, ne doit pas partir chez un client : les noms de partenaires et de leurs contacts, un numéro de téléphone, les mots
// du prix d'achat. Un nom de lieu ne désigne pas à lui seul un prestataire (« Zebra Quad Lanta » ne fait pas de « Lanta » un nom à retirer) :
// les `lieux` de l'entreprise (trajets) et les embarquements des autres prestataires. Les siens ne comptent pas : un nom commercial saisi
// comme lieu resterait sinon copié sans un mot. Rend la liste à retirer, telle qu'on la montre (vide : le texte peut partir).
export function aRetirer(texte, partenaires = [], lieux = []) {
  const t = sansAccents(texte);
  const decouper = (l) => sansAccents(l).split(/[^a-z0-9]+/);
  const geographie = new Set(lieux.flatMap(decouper));
  const embarquements = partenaires.map((p) => ((p.regles && p.regles.points_embarquement) || []).flatMap((x) => decouper(x.lieu)));
  const trouves = [];
  for (const [i, p] of partenaires.entries()) {
    const nom = sansAccents(p.nom).trim();
    if (!nom) continue;
    const mots = nom.split(/[^a-z0-9]+/).filter(Boolean);
    const ailleurs = (m) => geographie.has(m) || embarquements.some((e, j) => j !== i && e.includes(m));
    const propres = mots.filter((m) => m.length >= 4 && !COMMUNS.has(m) && !ailleurs(m));
    const colle = mots.join("");
    if (motEntier(t, nom) || (colle.length >= 5 && motEntier(t, colle)) || propres.some((m) => motEntier(t, m)) || (p.nom_thai && String(texte).includes(p.nom_thai))) trouves.push(p.nom);
    const personne = String((p.contact && p.contact.personne) || "").trim();
    if (personne.length >= 4 && motEntier(t, sansAccents(personne))) trouves.push(personne);
  }
  const numero = NUMERO.exec(String(texte || ""));
  if (numero) trouves.push(numero[0]);
  for (const [mot, forme] of PRIX_D_ACHAT) if (forme.test(t)) trouves.push(mot);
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
