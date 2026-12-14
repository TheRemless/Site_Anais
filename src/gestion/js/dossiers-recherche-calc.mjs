// Recherche et totaux de la liste des dossiers (refonte, D16) : calculs purs, sans écran.

const sansAccents = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const chiffres = (s) => String(s || "").replace(/\D/g, "");
// Un numéro de vol ou une référence s'écrit avec ou sans espace ni tiret (« FD 3217 », « FD3217 », « LT-2211 », « lt2211 »).
const serre = (s) => sansAccents(s).replace(/[\s.\/_-]+/g, "");

// Les mots de la recherche, dans n'importe quel ordre : « keller scuba », « scuba keller » et « 0136 keller » trouvent le même dossier.
export function motsRecherche(q) {
  return sansAccents(q).split(/\s+/).filter(Boolean);
}

// Un mot qui ressemble à un bout de numéro : rien d'autre que des chiffres, + - . ( ).
// « 79 123 », « +41 79 », « 079123 » : on les compare aux seuls chiffres du téléphone, quelle que soit la façon dont il est écrit.
const FORME_TELEPHONE = /^[\d+().-]+$/;

// Ce qu'on peut chercher dans un dossier : un texte (nom, référence, pays, intitulé, services, hôtels) et les chiffres de ses téléphones.
// Aucun e-mail ni adresse complète : la recherche porte sur ce qu'on tape d'habitude, et rien de plus n'est gardé en mémoire.
export function fondDeRecherche({ nom = "", ref = "", pays = "", bandeau = "", services = [], hotels = [], telephones = [], codes = [] } = {}) {
  return {
    texte: sansAccents([nom, ref, pays, bandeau, ...services, ...hotels, ...codes].filter(Boolean).join(" ")),
    chiffres: telephones.map(chiffres).filter(Boolean),
    codes: codes.map(serre).filter(Boolean),
  };
}

// Un code (vol, référence du prestataire) se retrouve écrit autrement : trois caractères au moins, pour qu'un tiret seul ne trouve pas tout.
const dansCodes = (codes, mot) => {
  const m = serre(mot);
  return m.length >= 3 && (codes || []).some((c) => c.includes(m));
};

// Tous les mots doivent se retrouver (texte ou téléphone). Un numéro écrit avec le 0 national (« 079… ») retrouve le « +41 79… ».
// Des morceaux de numéro séparés par des espaces (« 79 123 ») se lisent aussi d'un seul tenant, comme dans le téléphone ; ils se lisent
// toujours un à un dans le texte (« 2026 0136 » retrouve la référence EX-2026-0136).
export function dossierCorrespond(fond, mots) {
  if (!mots.length) return true;
  const dansTexte = (mot) => fond.texte.includes(mot) || dansCodes(fond.codes, mot);
  // Un numéro se cherche à partir de 5 chiffres (« 79 123 », « 0791234 ») ou par son indicatif (« +41 », « +66 8 »), jamais avec 3 ou 4
  // chiffres seuls : « 0136 » est une référence, pas un bout de téléphone. Le 0 national est retiré (« 079… » retrouve « +41 79… »).
  const dansTelephone = (brut) => {
    const c = chiffres(brut);
    if (brut.startsWith("+")) return c.length >= 2 && fond.chiffres.some((t) => t.startsWith(c));
    const sansZero = c.replace(/^0+/, "");
    return c.length >= 5 && fond.chiffres.some((t) => t.includes(c) || (sansZero.length >= 5 && t.includes(sansZero)));
  };
  // Les mots qui se suivent et ressemblent à des morceaux de numéro forment un groupe.
  const groupes = [];
  for (const mot of mots) {
    const dernier = groupes[groupes.length - 1];
    const numerique = FORME_TELEPHONE.test(mot);
    if (numerique && dernier && dernier.numerique) dernier.mots.push(mot);
    else groupes.push({ mots: [mot], numerique });
  }
  return groupes.every((g) => {
    if (g.mots.every(dansTexte)) return true;
    return g.numerique && dansTelephone(g.mots.join(""));
  });
}

// Une fiche (client, partenaire) : ses textes et ses téléphones, avec la même lecture des numéros que la liste des dossiers. Avant (audit du
// 07.12.2026), chaque morceau du numéro se cherchait seul : « 79 000 00 04 » sortait aussi le « …01 », et « 0790000004 » ne trouvait personne.
export function ficheCorrespond({ textes = [], telephones = [] } = {}, q = "") {
  const fond = fondDeRecherche({ services: textes, telephones });
  const mots = motsRecherche(q);
  if (dossierCorrespond(fond, mots)) return true;
  // « 5678 » : les derniers chiffres d'une fiche. Un mot de 3 ou 4 chiffres seulement, des morceaux de 2 chiffres ne désignent personne.
  return mots.every((m) => fond.texte.includes(m) || (/^\d{3,4}$/.test(m) && fond.chiffres.some((t) => t.includes(m))));
}
// Une fiche client : son nom et ce qu'on lui connaît d'autre (e-mail, adresse, champs de l'agence).
export const clientCorrespond = ({ nom = "", telephone = "", autres = [] } = {}, q = "") => ficheCorrespond({ textes: [nom, ...autres], telephones: [telephone] }, q);

// Ce qu'on cherche d'un partenaire : nom, personne, e-mails et tous ses numéros, guichets compris. `international` ajoute la forme avec
// indicatif d'un numéro écrit au format local (« 081… » se retrouve aussi par « +66 81… »).
export function recherchePartenaire(p, international = () => "") {
  const c = p.contact || {};
  const guichets = c.guichets || [];
  const numeros = [...(c.telephones || []).map((t) => t.numero), ...guichets.flatMap((g) => g.telephones || [])].filter(Boolean);
  return {
    textes: [p.nom, p.nom_thai, p.categorie, p.role, c.zone, ...Object.values(c.champs || {}).filter((v) => typeof v !== "boolean").map(String), c.personne, c.line, ...(c.emails || []), ...numeros, ...guichets.flatMap((g) => [g.lieu, g.email])],
    telephones: numeros.flatMap((n) => [n, international(n)]),
  };
}

// Ce qu'un client ou un prestataire cite d'un service : le numéro de vol et la référence donnée par le partenaire.
const volsDe = (x) => (x.details && x.details.vol ? [String(x.details.vol)] : []);
const referencesDe = (x) => (x.reference_partenaire ? [String(x.reference_partenaire)] : []);

// Pourquoi un dossier est sorti : le vol ou la référence qui répond à la saisie, quand le nom et la référence du dossier ne suffisent pas.
// Rend { type: "vol" | "reference", valeur } ou null.
export function codeTrouve(reservations, q, dejaVisible = "") {
  const mots = motsRecherche(q).filter((m) => !sansAccents(dejaVisible).includes(m));
  if (!mots.length) return null;
  for (const [type, lire] of [["vol", volsDe], ["reference", referencesDe]])
    for (const x of reservations)
      for (const valeur of lire(x))
        if (mots.some((m) => sansAccents(valeur).includes(m) || dansCodes([serre(valeur)], m))) return { type, valeur };
  return null;
}

// Les dossiers qui répondent à la recherche, tous onglets confondus. Les services et l'hôtel ne se lisent qu'une fois par appel.
export function lignesTrouvees(resumes, q, { reservations = [], avecLieux = false, entiteId = null, nomClient = () => "" } = {}) {
  const mots = motsRecherche(q);
  const parDossier = new Map();
  for (const x of reservations) {
    if (!parDossier.has(x.dossier_id)) parDossier.set(x.dossier_id, []);
    parDossier.get(x.dossier_id).push(x);
  }
  return resumes.filter((r) => {
    const rs = parDossier.get(r.dossier.id) || [];
    // L'adresse d'une fiche partagée d'une autre entreprise n'est pas un hôtel d'ici.
    const adresse = avecLieux && r.client && r.client.adresse && !(r.client.entite_id && r.client.entite_id !== entiteId) ? String(r.client.adresse).split("\n")[0] : "";
    return dossierCorrespond(fondDeRecherche({ nom: nomClient(r.client), ref: r.dossier.ref, pays: r.dossier.pays, bandeau: r.dossier.bandeau, services: rs.map((x) => x.libelle), codes: rs.flatMap((x) => [...volsDe(x), ...referencesDe(x)]), hotels: avecLieux ? [adresse, ...rs.flatMap((x) => [x.lieu_pickup, x.details && x.details.drop_off])] : [], telephones: [r.client && r.client.telephone] }), mots);
  });
}
