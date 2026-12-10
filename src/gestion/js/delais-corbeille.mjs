// Combien de jours un dossier ou un document supprimé se restaure vraiment (migration 248) : 90, ou moins si l'agence a réglé et allumé une durée plus courte.
import { etat } from "./etat.mjs";
export const delaisCorbeille = async () => (etat.store.delaisCorbeille ? etat.store.delaisCorbeille(etat.entiteId).catch(() => ({ dossiers: 90, documents: 90 })) : { dossiers: 90, documents: 90 });
