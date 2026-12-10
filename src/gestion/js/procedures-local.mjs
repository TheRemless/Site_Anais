// Les procédures de l'Assistant en démonstration (?demo, store-local.mjs) : mêmes données et mêmes règles que la migration 310 (droits,
// refus, limites, titre unique, version lue avant une correction). Tout reste dans le navigateur. Testé par tests/gestion-procedures.test.js.
import { ACTIVES_MAX, TOTAL_MAX, cleTitre, validerProcedure } from "./procedures-calc.mjs";

const refus = (raison) => new Error(`procedure_refusee:${raison}`);

// `data` : les tables de la démo (agent_procedures) ; `permsDe(entiteId)` : les droits de la personne ; `maintenant()` : date ISO.
export function proceduresLocales({ data, permsDe, userId, uid, maintenant = () => new Date().toISOString() }) {
  data.agent_procedures = data.agent_procedures || [];
  const lit = (e) => permsDe(e).includes("dossiers.ecrire") || permsDe(e).includes("reglages.ecrire");
  const ecrit = (e) => permsDe(e).includes("reglages.ecrire");
  const interdit = () => new Error("procedure_non_permise");
  const trouver = (id) => data.agent_procedures.find((p) => p.id === id);
  function controler(entiteId, p, sauf = null) {
    const v = validerProcedure(p);
    if (v.erreur) throw refus(v.erreur);
    const memes = data.agent_procedures.filter((x) => x.entite_id === entiteId && x.id !== sauf);
    if (memes.some((x) => cleTitre(x.titre) === cleTitre(v.titre))) throw refus("titre_existe");
    return { v, memes };
  }
  return {
    lister(entiteId) {
      if (!lit(entiteId)) return [];
      return structuredClone(data.agent_procedures.filter((p) => p.entite_id === entiteId)).sort((a, b) => a.titre.localeCompare(b.titre, "fr"));
    },
    lire(id) {
      const p = trouver(id);
      return p && lit(p.entite_id) ? structuredClone(p) : null;
    },
    creer(entiteId, valeurs, source = "ecran") {
      if (!ecrit(entiteId)) throw interdit();
      const actif = valeurs.actif !== false;
      const { v, memes } = controler(entiteId, valeurs);
      if (memes.length >= TOTAL_MAX) throw refus("plein");
      if (actif && memes.filter((x) => x.actif).length >= ACTIVES_MAX) throw refus("trop_actives");
      const t = maintenant();
      const p = { id: uid(), entite_id: entiteId, titre: v.titre, quand: v.quand, corps: v.corps, actif, source, auteur: userId(), modifie_par: userId(), cree_le: t, modifie_le: t };
      data.agent_procedures.push(p);
      return structuredClone(p);
    },
    // `vuLe` : la version lue avant de modifier. Changée entre-temps : refus, rien n'est écrasé.
    modifier(id, valeurs, vuLe = null) {
      const p = trouver(id);
      if (!p || !ecrit(p.entite_id)) throw interdit();
      if (vuLe && p.modifie_le !== vuLe) throw refus("changee");
      const apres = { titre: p.titre, quand: p.quand, corps: p.corps, actif: p.actif, ...valeurs };
      const { v, memes } = controler(p.entite_id, apres, p.id);
      if (apres.actif && !p.actif && memes.filter((x) => x.actif).length >= ACTIVES_MAX) throw refus("trop_actives");
      Object.assign(p, { titre: v.titre, quand: v.quand, corps: v.corps, actif: apres.actif !== false, modifie_par: userId(), modifie_le: new Date(Math.max(Date.parse(maintenant()), Date.parse(p.modifie_le) + 1)).toISOString() });
      return structuredClone(p);
    },
    supprimer(id) {
      const p = trouver(id);
      if (!p || !ecrit(p.entite_id)) throw interdit();
      data.agent_procedures = data.agent_procedures.filter((x) => x.id !== id);
      return true;
    },
  };
}

// La phrase de démonstration qui fait proposer une procédure : « Ajoute la procédure : Titre. Étapes… », ou "".
export function procedureDemandee(texte) {
  const m = /^\s*(?:ajoute|cr[ée]e|note|add)\s+(?:(?:la|une|the|a)\s+)?proc[ée]dure\s*:\s*(.+)$/is.exec(String(texte || ""));
  if (!m) return null;
  const tout = m[1].trim();
  const coupe = /^(.{3,80}?)[.\n]\s*(.+)$/s.exec(tout);
  const titre = (coupe ? coupe[1] : tout.slice(0, 80)).trim();
  return { titre, quand: `Quand la demande parle de « ${titre.slice(0, 120)} »`, corps: (coupe ? coupe[2] : tout).trim() };
}

// Les procédures posées dans une démo neuve (fictives).
export function proceduresDemo({ entiteId, uid, maintenant = new Date() }) {
  const t = (jours) => new Date(maintenant.getTime() - jours * 86400000).toISOString();
  const ligne = (titre, quand, corps, jours, actif = true) => ({ id: uid(), entite_id: entiteId, titre, quand, corps, actif, source: "ecran", auteur: null, modifie_par: null, cree_le: t(jours), modifie_le: t(jours) });
  return [
    ligne("Transfert d'aéroport", "Un client demande un trajet depuis ou vers un aéroport", "1. Demander le numéro du vol et la date.\n2. Pickup à l'arrivée : l'heure d'atterrissage, jamais devinée.\n3. Demander le nombre de bagages et s'il faut un siège enfant.", 20),
    ligne("Client déjà connu", "Avant de créer un dossier", "Chercher d'abord le client par son nom puis par son téléphone. S'il existe, ajouter au dossier ouvert au lieu de créer une seconde fiche.", 12),
    ligne("Sortie en bateau en basse saison", "Une demande de bateau entre mai et octobre", "Vérifier que le départ circule ce mois-là avant de le proposer.", 40, false),
  ];
}
