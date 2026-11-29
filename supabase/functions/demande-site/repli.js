// Repli transitoire du lot L12 (R378-02), retiré par la migration 175 avec les secrets SITE_ORGANISATION, SITE_ORIGINES et TURNSTILE_*.
// Seul fichier où restent l'organisation, les adresses et le carnet de Zwald d'avant la table « sites » : il reproduit exactement le comportement de master.
//   - Table présente, origine inconnue d'elle : le site des secrets (organisation SITE_ORGANISATION, adresses SITE_ORIGINES, localhost pour les essais),
//     avec le carnet de ZTP et ses règles si c'est l'organisation de Zwald, comme master. Sans SITE_ORGANISATION, aucun repli.
//   - Table absente (fonction déployée avant la migration 159, la lecture répond « fonction introuvable ») : le chemin de master tel quel,
//     organisation de Zwald par défaut et adresses du site Secret par défaut. Ce cas n'existe que sur le projet de Zwald, qui seul avait ces défauts.
// Logique pure, sans dépendance, testée par tests/gestion-demandes-site.test.js et tests/gestion-carnet-produits.test.js.
import { lireOrigines, originesDuSite, origineLocale } from "./calc.js";

const ORGANISATION_ZWALD = "00000000-0000-0000-0000-00000000a000"; // code-en-dur: repli transitoire L12, retiré par la migration 175
const ORIGINES_SECRET = ["https://secrettravelandtour.com", "https://www.secrettravelandtour.com"]; // code-en-dur: repli transitoire L12, retiré par la migration 175
const PAGE_CARNET = { origines: ["https://zwaldtravelplanner.com", "https://www.zwaldtravelplanner.com"], chemin: "/carnet/", marques: ["secret"], libelle: "Carnet ZTP" }; // code-en-dur: repli transitoire L12, retiré par la migration 175
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// La lecture de la table a échoué parce que la fonction SQL n'existe pas (migration 159 pas encore appliquée).
export const tableAbsente = (error) => !!error && (error.code === "PGRST202" || error.code === "42883" || /Could not find the function|function .* does not exist/i.test(error.message || ""));

// `avant159` : la table n'existe pas encore, on garde les défauts de master.
export function siteDeRepli({ organisation = "", origines = "" } = {}, { avant159 = false } = {}) {
  const pose = String(organisation || "").trim();
  const org = UUID.test(pose) ? pose : avant159 ? ORGANISATION_ZWALD : null;
  if (!org) return null;
  const listees = lireOrigines(origines);
  return {
    id: null,
    organisation_id: org,
    origines: listees.length ? listees : avant159 ? ORIGINES_SECRET : [],
    marques: null,
    pages_privees: org === ORGANISATION_ZWALD ? [PAGE_CARNET] : [],
    turnstile_obligatoire: false,
    turnstile: false,
    repli: true,
  };
}
// Le site de repli ne sert que pour ses propres origines (pages du carnet comprises) et pour la machine de développement.
export const repliPour = (repli, origine) => (repli && origine && (originesDuSite(repli).includes(origine) || origineLocale(origine)) ? repli : null);
// L'organisation du repli pour bandeau-site (appel sans site reconnu) : celle de SITE_ORGANISATION, ou Zwald si la table n'existe pas encore.
export const organisationDeRepli = (env, opts) => (siteDeRepli(env, opts) || {}).organisation_id || null;
