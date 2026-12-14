// La carte « Rappels » de l'Assistant (06.12.2026, tâche 5 « Qui part demain ? ») : le résumé d'un jour, avec les règles du Point du soir : hors services annulés,
// hors dossiers annulés, hors frais de parc, une ligne par client, la trace d'un rappel déjà envoyé (details.pickup_annonce). L'Assistant ne recalcule rien d'autre :
// il compte ce que le Point du soir montrera, puis y mène.
// Les quelques fonctions du Point du soir qu'il faut (heureNormalisee, minutesDe, annonceDe, le filtre de pickupsDuPoint et de servicesSansHeure) sont COPIÉES ici :
// importer point-soir-calc.mjs depuis un écran chargé à la demande coupe en deux le morceau du premier écran qui le contient (budget de vitesse, +0,7 Ko). Un test
// (tests/gestion-agent-rappels.test.js) compare les deux sur une matrice de cas : si le Point du soir change, il échoue ici.
// Calcul pur : ni écran, ni requête, ni traduction.
import { fraisAvec } from "./operations-calc.mjs";

export function heureNormalisee(heure) {
  const m = /^(\d{1,2})(?:\s*[:hH.]\s*(\d{2})?)?\s*$/.exec(String(heure || "").trim());
  if (!m) return "";
  const h = Number(m[1]);
  const mi = Number(m[2] || 0);
  if (h > 23 || mi > 59) return "";
  return `${String(h).padStart(2, "0")}:${String(mi).padStart(2, "0")}`;
}
export const minutesDe = (heure) => {
  const n = heureNormalisee(heure);
  return n ? Number(n.slice(0, 2)) * 60 + Number(n.slice(3)) : 24 * 60;
};
export const annonceDe = (r) => {
  const a = r && r.details && r.details.pickup_annonce;
  if (!a || typeof a.le !== "string") return null;
  const jour = r.date_service;
  if (!jour) return a;
  if (a.pour) return a.pour === jour ? a : null;
  return Date.parse(jour) - Date.parse(a.le.slice(0, 10)) > 2 * 86400000 ? null : a;
};

// Les services d'UN jour qui partent : comme pickupsDuPoint (sans le filtre des heures passées d'aujourd'hui), triés en vraies heures.
export function servicesDuJour(reservations = [], date, { ecartes = new Set(), prestationDe = null } = {}) {
  const estFrais = fraisAvec(prestationDe);
  return (reservations || [])
    .filter((r) => r && r.date_service === date && r.statut !== "annule" && !ecartes.has(r.dossier_id) && !estFrais(r))
    .sort((a, b) => minutesDe(a.heure_pickup) - minutesDe(b.heure_pickup) || String(a.libelle || "").localeCompare(String(b.libelle || "")));
}

// `lu` : { reservations, ecartes (Set des dossiers annulés), prestationDe, dossierDe(id), clientDe(dossier) }. Un client par dossier.
export function resumeDepart(date, lu) {
  const options = { ecartes: lu.ecartes || new Set(), prestationDe: lu.prestationDe || null };
  const services = servicesDuJour(lu.reservations, date, options);
  const parDossier = new Map();
  for (const r of services) {
    if (!parDossier.has(r.dossier_id)) parDossier.set(r.dossier_id, []);
    parDossier.get(r.dossier_id).push(r);
  }
  const clients = [...parDossier.entries()]
    .map(([dossierId, rs]) => {
      const dossier = lu.dossierDe ? lu.dossierDe(dossierId) : null;
      const c = (dossier && lu.clientDe ? lu.clientDe(dossier) : null) || {};
      const heures = rs.map((r) => heureNormalisee(r.heure_pickup)).filter(Boolean).sort((a, b) => minutesDe(a) - minutesDe(b));
      return { dossier_id: dossierId, nom: [c.prenom, c.nom].filter(Boolean).join(" "), services: rs.length, premier: heures[0] || "", sansNumero: !String(c.telephone || "").trim(), dejaAnnonce: rs.every((r) => !!annonceDe(r)) };
    })
    .sort((a, b) => (a.premier ? minutesDe(a.premier) : 9999) - (b.premier ? minutesDe(b.premier) : 9999) || a.nom.localeCompare(b.nom));
  return {
    date,
    services: services.length,
    clients,
    sansHeure: services.filter((r) => !heureNormalisee(r.heure_pickup)).length,
    sansNumero: clients.filter((c) => c.sansNumero).length,
    deja: clients.filter((c) => c.dejaAnnonce).length,
    aEnvoyer: clients.filter((c) => !c.dejaAnnonce && !c.sansNumero).length,
  };
}
