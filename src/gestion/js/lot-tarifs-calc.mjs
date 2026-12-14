// Modification de plusieurs tarifs en une fois (14.12.2026) : hausse ou baisse en pour cent ou en montant avec arrondi, genre, groupe,
// masquer. Le calcul rend les lignes que tarifs_en_lot (migration 343) applique : les valeurs vues (`attendu`) et les nouvelles (`valeurs`).
// Aucune dépendance au navigateur.

export const PRIX_LOT = ["prix_vente", "enfant", "net", "net_enfant"];
export const PAS_ARRONDI = [0.01, 0.5, 1, 5, 10, 50, 100];

const nombre = (v) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const centimes = (v) => Math.round(v * 100) / 100;

// Une valeur après la règle { sens: 1 | -1, mode: "pct" | "montant", valeur, pas, haut }. Un prix absent ou à zéro (offert) ne change pas.
export function nouveauPrix(avant, regle) {
  const n = nombre(avant);
  if (n === null || n === 0 || !regle || !(regle.valeur > 0)) return n;
  const brut = regle.mode === "pct" ? n * (1 + (regle.sens * regle.valeur) / 100) : n + regle.sens * regle.valeur;
  const pas = regle.pas || 0.01;
  // La marge d'erreur des nombres à virgule (1,15 × 100 = 114,999…) ne doit pas changer l'arrondi.
  const unites = brut / pas;
  return centimes((regle.haut ? Math.ceil(unites - 1e-7) : Math.round(unites + 1e-7)) * pas);
}

// Les valeurs d'aujourd'hui d'un tarif, comme la base les compare.
export function valeursTarif(x, net) {
  return {
    prix_vente: nombre(x.prix_vente),
    enfant: nombre((x.details || {}).enfant),
    net: nombre(net && net.net),
    net_enfant: nombre(net && net.net_enfant),
    genre: (x.details || {}).genre || null,
    groupe: x.groupe || "",
    actif: x.actif !== false,
  };
}

// `changement` : { prix: { regle, champs: [...] } | null, genre: undefined | null | clé, groupe: undefined | texte, actif: undefined | booléen }.
// Rend { lignes: [{ id, libelle, attendu, valeurs }], inchanges, sansPrix, negatifs }.
export function preparerLot(tarifs, netDe, changement) {
  const lignes = [];
  let inchanges = 0;
  let sansPrix = 0;
  let negatifs = 0;
  for (const x of tarifs) {
    const avant = valeursTarif(x, netDe(x));
    const valeurs = {};
    if (changement.prix) {
      const champs = changement.prix.champs.filter((c) => avant[c] !== null);
      if (!champs.length || champs.every((c) => avant[c] === 0)) sansPrix++;
      for (const c of champs) {
        const apres = nouveauPrix(avant[c], changement.prix.regle);
        if (apres < 0) negatifs++;
        if (apres !== avant[c]) valeurs[c] = apres;
      }
    }
    for (const c of ["genre", "groupe", "actif"]) if (changement[c] !== undefined && changement[c] !== avant[c]) valeurs[c] = changement[c];
    if (!Object.keys(valeurs).length) inchanges++;
    else lignes.push({ id: x.id, libelle: x.libelle, attendu: Object.fromEntries(Object.keys(valeurs).map((c) => [c, avant[c]])), valeurs });
  }
  return { lignes, inchanges, sansPrix, negatifs };
}

// Pour « Annuler » : les mêmes lignes à l'envers.
export const inverserLot = (lignes) => lignes.map((l) => ({ id: l.id, libelle: l.libelle, attendu: l.valeurs, valeurs: l.attendu }));
