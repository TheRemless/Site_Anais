import { dossierCorrespond, fondDeRecherche } from "./dossiers-recherche-calc.mjs";

// Demandes du site dans la palette « / » (D16) : celles qui correspondent aux mots saisis, les « à traiter » d'abord, les plus récentes
// avant les autres. `titre(d)` donne ce que le client demande (titreDemande). La palette (app.mjs) pose le groupe, l'icône et le lien.
export function demandesPourPalette(demandes, mots, { titre = (d) => d.produit || "", limite = 5 } = {}) {
  if (!mots.length) return [];
  return (demandes || [])
    .filter((d) => dossierCorrespond(fondDeRecherche({ nom: d.nom, services: [titre(d)], telephones: [d.telephone || d.telephone_saisi] }), mots))
    .sort((a, b) => Number(b.statut === "nouvelle") - Number(a.statut === "nouvelle") || String(b.created_at || "").localeCompare(String(a.created_at || "")))
    .slice(0, limite);
}
