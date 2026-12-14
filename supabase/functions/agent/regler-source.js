// Ce que les réglages de l'Assistant (regler.js) lisent de la base, avec la session de la personne (règles RLS), et à la demande : rien n'est
// lu tant que l'Assistant n'appelle pas un de ces outils. Aucune écriture. Les nets ne sont lus qu'avec leurs droits.
import { CONSIGNES_REGLER, droitsRegler, lireOutil, outilsRegler, proposerOutil } from "./regler.js";

const paginer = async (requete) => {
  const lignes = [];
  for (let de = 0; de < 20000; de += 1000) {
    const { data, error } = await requete().range(de, de + 999);
    // Table pas encore créée (migration absente) : rien à lire.
    if (error) {
      if (error.code === "42P01" || error.code === "PGRST205") return lignes;
      throw new Error(error.message);
    }
    lignes.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  return lignes;
};
const COLONNES_TARIFS = "id, libelle, libelle_en, groupe, famille, prix_vente, unite, actif, partenaire_id, entite_id, genre:details->>genre, saisons:details->saisons, paliers:details->paliers, enfant:details->>enfant";

// La capacité envoyée par l'écran : seul un écran qui sait afficher la carte d'un réglage la déclare. Sans elle (écran ancien, en cache), ces
// outils ne sont pas proposés : jamais de carte vide.
export const CAPACITE_REGLAGES = "reglages_outil";
export const ecranMontreReglages = (demande) => !!demande && Array.isArray(demande.capacites) && demande.capacites.includes(CAPACITE_REGLAGES);

export function creerRegler(sb, { entiteId, organisationId, reglages, permissions = [], aujourdhui }) {
  const base = { entiteId, reglages: reglages || {}, permissions, aujourdhui };
  const outils = outilsRegler(base);
  if (!outils.length) return null;
  let lu = null;
  const monde = () =>
    (lu ||= (async () => {
      const d = droitsRegler(base);
      const [champs, prestations, nets, partenaires, admin] = await Promise.all([
        organisationId ? paginer(() => sb.from("champs_definitions").select("id, objet, cle, libelle, type, choix, ordre, obligatoire, sur_documents, masque_le").eq("organisation_id", organisationId).order("id")) : [],
        paginer(() => sb.from("prestations").select(COLONNES_TARIFS).eq("entite_id", entiteId).order("id")),
        d.nets ? paginer(() => sb.from("prestations_nets").select("prestation_id, saisons:details->saisons, paliers:details->paliers").eq("entite_id", entiteId).order("prestation_id")) : [],
        permissions.includes("partenaires.lire") ? paginer(() => sb.from("partenaires").select("id, nom, actif, entite_id").eq("entite_id", entiteId).order("id")) : [],
        sb.rpc("est_super_admin"),
      ]);
      return {
        ...base,
        champs,
        prestations: prestations.map(({ genre, saisons, paliers, enfant, ...p }) => ({ ...p, details: { ...(genre ? { genre } : {}), ...(saisons ? { saisons } : {}), ...(paliers ? { paliers } : {}), ...(enfant !== null && enfant !== undefined ? { enfant: Number(enfant) } : {}) } })),
        nets: nets.map((n) => ({ prestation_id: n.prestation_id, details: { ...(n.saisons ? { saisons: n.saisons } : {}), ...(n.paliers ? { paliers: n.paliers } : {}) } })),
        partenaires,
        superAdmin: !admin.error && admin.data === true,
      };
    })());
  return {
    outils,
    consignes: CONSIGNES_REGLER,
    executer: async (nom, entree, memo) => (nom === "lire_outil" ? lireOutil(entree, await monde()) : proposerOutil(nom, entree, await monde(), memo)),
  };
}
