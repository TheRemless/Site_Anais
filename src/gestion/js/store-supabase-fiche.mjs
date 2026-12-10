// La vraie base : les gestes de la fiche dossier passent par les fonctions des migrations 265 (paiement retiré), 266 (garder le reste) et 267 (annuler des
// services). Chaque fonction relit l'état sous verrou et rend { ok, raison, … } : l'écran dit ce qui a bougé, rien ne s'écrit à moitié.
// Les contenus de documents partent SANS leurs prix nets (comme tout document : documents_nets ne bouge pas).
import { separerNets } from "./nets-documents.mjs";

const absente = (e) => !!e && (e.code === "PGRST202" || e.code === "42883" || e.code === "42P01" || e.code === "PGRST205" || /Could not find the function|does not exist|Could not find the table/i.test(e.message || ""));

export function methodesFicheBase({ sb, verifie }) {
  // Un interblocage ou un conflit de sérialisation (40P01, 40001) avec une écriture directe d'une autre personne : la base a défait notre geste sans rien écrire, on le refait (deux fois au plus).
  const rpc = async (nom, args, migration) => {
    for (let essai = 0; ; essai++) {
      const { data, error } = await sb.rpc(nom, args);
      if (!error) return data;
      if (absente(error)) throw new Error(`migration_${migration}_manquante`);
      if ((error.code === "40P01" || error.code === "40001") && essai < 2) continue;
      throw new Error(error.message);
    }
  };
  const sansNets = (documents) => (documents || []).map((x) => ({ id: x.id, vu: x.vu ?? null, contenu: separerNets(x.contenu).contenu }));
  return {
    async paiementRetirer(id, motif, vu = null) {
      return rpc("paiement_retirer", { p_id: id, p_motif: motif, p_vu: vu }, 265);
    },
    async paiementRetablir(retireId) {
      return rpc("paiement_retablir", { p_retire: retireId }, 265);
    },
    async resteGarder(dossierId, motif, vu) {
      return rpc("reste_garder", { p_dossier: dossierId, p_motif: motif, p_vu: vu }, 266);
    },
    async resteRouvrir(dossierId) {
      return rpc("reste_rouvrir", { p_dossier: dossierId }, 266);
    },
    async servicesAnnuler({ dossierId, services, motif, documents = [], annulerDossier = false }) {
      return rpc("services_annuler", { p_dossier: dossierId, p_services: services, p_motif: motif, p_documents: sansNets(documents), p_annuler_dossier: !!annulerDossier }, 267);
    },
    async annulationDefaire(id) {
      return rpc("annulation_defaire", { p_annulation: id }, 267);
    },
    async annulationPrevenue(id) {
      return rpc("annulation_prevenue", { p_annulation: id }, 267);
    },
    async servicesRetablir({ dossierId, services = [], documents = [], reactiverDossier = false }) {
      return rpc("services_retablir", { p_dossier: dossierId, p_services: services, p_documents: sansNets(documents), p_reactiver_dossier: !!reactiverDossier }, 267);
    },
    // Les paiements retirés (qui lit les finances) et la trace des annulations du dossier. Une migration pas encore jouée : rien, sans erreur.
    async annexesDossier(dossierId) {
      const lire = async (table, tri) => {
        const { data, error } = await sb.from(table).select("*").eq("dossier_id", dossierId).order(tri);
        if (error) {
          if (absente(error)) return [];
          throw new Error(error.message);
        }
        return data || [];
      };
      const [retires, annulations, gardes] = await Promise.all([lire("paiements_retires", "retire_le"), lire("dossier_annulations", "fait_le"), lire("dossiers_gardes", "garde_le")]);
      return { retires, annulations, garde: gardes[0] || null };
    },
  };
}
