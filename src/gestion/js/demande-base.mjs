// Les petites règles de demande-calc.mjs dont l'outil a besoin dès l'ouverture : lieu de base, prix d'un service avec ses enfants, client déjà
// connu. À part (02.12.2026) parce que demande-calc.mjs, les sorties du site et celles du carnet pèsent plus de 100 Ko et ne servent qu'à lire une
// demande : etat.mjs et les réservations les entraînaient tous dans le premier écran. demande-calc.mjs les réexporte : mêmes noms, même code.
import { sansAccents, quantiteParDefaut, prefixeProgramme } from "./partenaires-calc.mjs";
import { reglerIleBase } from "./trajet-calc.mjs";
import { tarifAu } from "./prix-calc.mjs";

export const sansAcc = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

const MOTS_VIDES = new Set(["the", "a", "an", "and", "to", "from", "of", "with", "in", "at", "by", "for", "on", "per", "or", "into", "par", "pour", "sur", "aeroport", "aeroports", "de", "du", "la", "le", "les", "et", "en", "tour", "trip", "airport", "pier"]);
// Passage de l'anglais du formulaire au français de la base, pour les mots qui reviennent le plus.
export const SYNONYMES = { islands: "iles", island: "ile", boat: "bateau", sunset: "coucher", mangroves: "mangrove", diving: "plongee", scuba: "plongee", cooking: "cuisine", elephant: "elephant", rental: "location", scooter: "scooter" };
export const mots = (texte) =>
  sansAccents(texte)
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((m) => m && !MOTS_VIDES.has(m))
    .map((m) => SYNONYMES[m] || m);

// Le lieu de base de l'entreprise (réglage assistant_voix.lieu, lot L7, GE-1) est le point de départ implicite d'un transfert (« un taxi vers
// l'aéroport ») : ses mots ne sont pas exigés dans la phrase. Posé par etat.mjs à chaque changement d'entreprise (reglerLieuBase) ; sans
// lieu réglé, aucun bout n'est sous-entendu. « Koh » et « Ko » s'écrivent l'un pour l'autre.
export let MAISON = new Set();
export function reglerLieuBase(lieu) {
  const m = mots(String(lieu || "").replace(/\s*\([^)]*\)\s*$/, ""));
  MAISON = new Set(m.some((w) => w === "koh" || w === "ko") ? [...m, "koh", "ko"] : m);
  reglerIleBase(lieu);
}

// Clients déjà connus qui ressemblent à celui du message : même téléphone d'abord, puis même nom. Évite les doublons.
const cleTelephone = (t) => {
  const n = String(t || "").replace(/\D/g, "");
  return n.length >= 8 ? n.slice(-9) : "";
};
const cleNom = (c) => sansAcc(`${c.prenom || ""} ${c.nom || ""}`).split(/\s+/).filter(Boolean).sort().join(" ");
// Les clients indexés par numéro (une seule fois pour une liste de demandes) : la clé est celle de clientsProches (les 9 derniers chiffres). Un numéro partagé
// par deux fiches garde la première.
export function indexClientsParTelephone(clients) {
  const index = new Map();
  for (const c of clients) {
    const cle = cleTelephone(c.telephone);
    if (cle && !index.has(cle)) index.set(cle, c);
  }
  return index;
}
export const clientParTelephone = (index, telephone) => index.get(cleTelephone(telephone)) || null;
// La recherche d'une fiche par numéro, dont l'index n'est construit qu'au premier appel (`clients` : une fonction qui rend les fiches) : une liste sans demande du
// carnet n'index rien, une liste avec plusieurs ne l'index qu'une fois.
export function fichesParNumero(clients) {
  let index = null;
  return (telephone) => {
    if (!index) index = indexClientsParTelephone(clients());
    return clientParTelephone(index, telephone);
  };
}
export function clientsProches(d, clients) {
  const tel = cleTelephone(d.telephone);
  const nom = cleNom({ prenom: "", nom: d.nom || "" });
  const trouves = [];
  for (const c of clients) {
    if (tel && cleTelephone(c.telephone) === tel) trouves.push({ client: c, raison: "telephone", rang: 0 });
    else if (nom && cleNom(c) === nom) trouves.push({ client: c, raison: "nom", rang: 1 });
  }
  return trouves.sort((a, b) => a.rang - b.rang).map(({ client, raison }) => ({ client, raison }));
}

// Tarif enfant d'une excursion (décision de Jérémy du 17.11.2026) :
// 1. le champ « Prix enfant » de la prestation (`details.enfant`), qui donne un tarif enfant « virtuel » : même prestation (même id, donc même réservation
//    et même net, dont le net enfant est lu par `netDeLigne`), unité « par enfant », marqué `enfant_de` ;
// 2. sinon, comme avant, la prestation « enfant » séparée du même partenaire et du même groupe, au même nom avant la virgule (les anciennes continuent de marcher).
// Un frais réglé sur place n'a pas de ligne enfant à part : sa note dit déjà le prix enfant.
export const nomCourt = (l) => sansAccents(l).split(",")[0].trim();
export const prixEnfantDe = (p) => {
  const v = p && p.details ? p.details.enfant : null;
  return v !== null && v !== undefined && v !== "" && Number.isFinite(Number(v)) ? Number(v) : null;
};
// `quand` : { date, personnes } du service, pour les périodes et les paliers (prix-calc.mjs). Sans, le prix habituel.
export function prestationEnfant(p, prestations = [], quand = {}) {
  const jour = tarifAu(p, quand);
  if (!["pp", "ad"].includes(jour.unite)) return null;
  const prix = prixEnfantDe(jour);
  if (prix !== null && !jour.sur_place) return { ...jour, unite: "ch", prix_vente: prix, enfant_de: p.id };
  const separee = prestationEnfantSeparee(jour, prestations);
  return separee ? tarifAu(separee, quand) : null;
}
export function prestationEnfantSeparee(p, prestations = []) {
  if (!["pp", "ad"].includes(p.unite)) return null;
  return prestations.find((q) => q.id !== p.id && q.actif !== false && q.unite === "ch" && q.partenaire_id === p.partenaire_id && q.famille === p.famille && (q.groupe || "") === (p.groupe || "") && nomCourt(q.libelle) === nomCourt(p.libelle)) || null;
}

// Supplément « par personne supplémentaire » d'une excursion : la prestation du même partenaire, du même groupe et du même nom avant la virgule
// (« Programme B : Private Fishing & Seafood, Base 1-2 pers » et « …, Personne supplémentaire »).
export function prestationSupplement(p, prestations = []) {
  if (p.unite !== "grp") return null;
  const memes = prestations.filter((q) => q.id !== p.id && q.actif !== false && q.unite === "sup" && q.partenaire_id === p.partenaire_id && q.famille === p.famille && (q.groupe || "") === (p.groupe || ""));
  // Le même nom avant la virgule d'abord, le nom du programme (« Programme B ») seulement à défaut.
  return memes.find((q) => nomCourt(q.libelle) === nomCourt(p.libelle)) || memes.find((q) => prefixeProgramme(q.libelle) && prefixeProgramme(q.libelle) === prefixeProgramme(p.libelle)) || null;
}

// Prix vendu d'un service d'après son tarif du catalogue et ses personnes (revue de la PR 217) : sert au « Vendu au client » figé de Mook, qui
// ne peut pas le corriger à la main. Prestation : par jour × jours, par personne ou par adulte avec le prix enfant quand il existe (prix enfant
// de la prestation ou prestation enfant séparée), sinon la quantité du formulaire (quantiteParDefaut). Trajet : adultes au prix adulte, enfants
// au prix enfant, ou au prix adulte quand le trajet n'en a pas. null quand le tarif n'a pas de prix.
export function venteDuTarif({ prestation = null, trajet = null, adultes = 0, enfants = 0, jours = null, prestations = [], date = "" } = {}) {
  const a = Math.max(0, Number(adultes) || 0);
  const e = Math.max(0, Number(enfants) || 0);
  const prix = (v) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
  const arr = (x) => Math.round(x * 100) / 100;
  if (trajet) {
    const pa = prix(trajet.prix_adulte);
    if (pa === null) return null;
    const pe = prix(trajet.prix_enfant);
    return arr(a * pa + e * (pe ?? pa));
  }
  if (!prestation) return null;
  const quand = { date, personnes: a + e || null };
  const pv = prix(tarifAu(prestation, quand).prix_vente);
  if (pv === null) return null;
  if (prestation.unite === "day") return arr(pv * Math.max(1, Number(jours) || 1));
  if (["pp", "ad"].includes(prestation.unite) && e > 0) {
    const enf = prestationEnfant(prestation, prestations, quand);
    const pe = enf ? prix(enf.prix_vente) : null;
    if (pe !== null) return arr(a * pv + e * pe);
  }
  return arr(pv * quantiteParDefaut(prestation.unite, { adultes: a, enfants: e }));
}

// Prénom et nom d'un nom saisi sur le site (« Anna Keller ») : le premier mot est le prénom, le reste le nom.
export function separerNom(nom) {
  const m = (nom || "").trim().split(/\s+/).filter(Boolean);
  return m.length <= 1 ? { prenom: "", nom: m[0] || "" } : { prenom: m[0], nom: m.slice(1).join(" ") };
}
