// Recherche et totaux de la liste des dossiers (refonte, D16) : calculs purs, sans écran.

const sansAccents = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const chiffres = (s) => String(s || "").replace(/\D/g, "");

// Les mots de la recherche, dans n'importe quel ordre : « keller scuba », « scuba keller » et « 0136 keller » trouvent le même dossier.
export function motsRecherche(q) {
  return sansAccents(q).split(/\s+/).filter(Boolean);
}

// Un mot qui ressemble à un bout de numéro : au moins trois chiffres, et rien d'autre que des chiffres, des espaces, + - . ( ).
// « 79 123 », « +41 79 », « 079123 » : on les compare aux seuls chiffres du téléphone, quelle que soit la façon dont il est écrit.
const FORME_TELEPHONE = /^[\d+().-]+$/;
export function motTelephone(mot) {
  return FORME_TELEPHONE.test(mot) && chiffres(mot).length >= 3;
}

// Ce qu'on peut chercher dans un dossier : un texte (nom, référence, pays, intitulé, services, hôtels) et les chiffres de ses téléphones.
// Aucun e-mail ni adresse complète : la recherche porte sur ce qu'on tape d'habitude, et rien de plus n'est gardé en mémoire.
export function fondDeRecherche({ nom = "", ref = "", pays = "", bandeau = "", services = [], hotels = [], telephones = [] } = {}) {
  return {
    texte: sansAccents([nom, ref, pays, bandeau, ...services, ...hotels].filter(Boolean).join(" ")),
    chiffres: telephones.map(chiffres).filter(Boolean),
  };
}

// Tous les mots doivent se retrouver (texte ou téléphone). Un numéro écrit avec le 0 national (« 079… ») retrouve le « +41 79… ».
// Des morceaux de numéro séparés par des espaces (« 79 123 ») se lisent aussi d'un seul tenant, comme dans le téléphone ; ils se lisent
// toujours un à un dans le texte (« 2026 0136 » retrouve la référence EX-2026-0136).
export function dossierCorrespond(fond, mots) {
  if (!mots.length) return true;
  const dansTexte = (mot) => fond.texte.includes(mot);
  const dansTelephone = (c) => {
    const sansZero = c.replace(/^0+/, "");
    return c.length >= 3 && fond.chiffres.some((t) => t.includes(c) || (sansZero.length >= 3 && t.includes(sansZero)));
  };
  // Les mots qui se suivent et ressemblent à des morceaux de numéro forment un groupe.
  const groupes = [];
  for (const mot of mots) {
    const dernier = groupes[groupes.length - 1];
    if (FORME_TELEPHONE.test(mot) && dernier && dernier.numerique) dernier.mots.push(mot);
    else groupes.push({ mots: [mot], numerique: FORME_TELEPHONE.test(mot) });
  }
  return groupes.every((g) => {
    if (g.mots.every(dansTexte)) return true;
    return g.numerique && dansTelephone(chiffres(g.mots.join("")));
  });
}

// Totaux du pied de liste, par devise (jamais d'addition entre devises). Un dossier annulé ou sans suite compte dans le nombre
// de lignes mais pas dans les sommes : son total n'est plus dû, et son reste est déjà une alerte à part.
const HORS_SOMMES = new Set(["annule", "sans_suite"]);
export function totauxListe(lignes) {
  const parDevise = new Map();
  for (const r of lignes) {
    if (HORS_SOMMES.has(r.statut) || !r.total) continue;
    const devise = r.devise || "";
    const t = parDevise.get(devise) || { devise, total: 0, reste: 0, dossiers: 0 };
    t.total += Number(r.total) || 0;
    t.reste += Number(r.reste) > 0 ? Number(r.reste) : 0;
    t.dossiers += 1;
    parDevise.set(devise, t);
  }
  return [...parDevise.values()].map((t) => ({ ...t, total: Math.round(t.total * 100) / 100, reste: Math.round(t.reste * 100) / 100 }));
}

// Voisin dans la liste affichée (précédent -1, suivant +1) : la liste, pas la base, dicte l'ordre. Renvoie l'id, ou null au bout.
export function voisinDansListe(ids, courant, sens) {
  const i = ids.indexOf(courant);
  if (i < 0) return null;
  const j = i + (sens < 0 ? -1 : 1);
  return j >= 0 && j < ids.length ? ids[j] : null;
}

// Demandes du site dans la palette « / » (D16) : celles qui correspondent aux mots saisis, les « à traiter » d'abord, les plus récentes
// avant les autres. `titre(d)` donne ce que le client demande (titreDemande). La palette (app.mjs) pose le groupe, l'icône et le lien.
export function demandesPourPalette(demandes, mots, { titre = (d) => d.produit || "", limite = 5 } = {}) {
  if (!mots.length) return [];
  return (demandes || [])
    .filter((d) => dossierCorrespond(fondDeRecherche({ nom: d.nom, services: [titre(d)], telephones: [d.telephone || d.telephone_saisi] }), mots))
    .sort((a, b) => Number(b.statut === "nouvelle") - Number(a.statut === "nouvelle") || String(b.created_at || "").localeCompare(String(a.created_at || "")))
    .slice(0, limite);
}
