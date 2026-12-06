// La carte « Rappels » de l'Assistant (06.12.2026, tâche 5 « Qui part demain ? ») : le résumé d'un jour, calculé avec les fonctions du Point du soir
// (pickupsDuPoint, servicesSansHeure, annonceDe). L'Assistant ne recalcule rien : il compte ce que le Point du soir montrera, puis y mène.
// Calcul pur : ni écran, ni requête, ni traduction.
import { pickupsDuPoint, servicesSansHeure, annonceDe, heureNormalisee, minutesDe } from "./point-soir-calc.mjs";

// `lu` : { reservations, ecartes (Set des dossiers annulés), prestationDe, dossierDe(id), clientDe(dossier) }. Un client par dossier.
export function resumeDepart(date, lu) {
  const options = { ecartes: lu.ecartes || new Set(), prestationDe: lu.prestationDe || null };
  const services = pickupsDuPoint(lu.reservations || [], [date], options);
  const parDossier = new Map();
  for (const r of services) {
    if (!parDossier.has(r.dossier_id)) parDossier.set(r.dossier_id, []);
    parDossier.get(r.dossier_id).push(r);
  }
  const clients = [...parDossier.entries()].map(([dossierId, rs]) => {
    const dossier = lu.dossierDe ? lu.dossierDe(dossierId) : null;
    const c = (dossier && lu.clientDe ? lu.clientDe(dossier) : null) || {};
    const heures = rs.map((r) => heureNormalisee(r.heure_pickup)).filter(Boolean).sort((a, b) => minutesDe(a) - minutesDe(b));
    return { dossier_id: dossierId, nom: [c.prenom, c.nom].filter(Boolean).join(" "), services: rs.length, premier: heures[0] || "", sansNumero: !String(c.telephone || "").trim(), dejaAnnonce: rs.every((r) => !!annonceDe(r)) };
  }).sort((a, b) => (a.premier ? minutesDe(a.premier) : 9999) - (b.premier ? minutesDe(b.premier) : 9999) || a.nom.localeCompare(b.nom));
  return {
    date,
    services: services.length,
    clients,
    sansHeure: servicesSansHeure(lu.reservations || [], [date], options).length,
    sansNumero: clients.filter((c) => c.sansNumero).length,
    deja: clients.filter((c) => c.dejaAnnonce).length,
    aEnvoyer: clients.filter((c) => !c.dejaAnnonce && !c.sansNumero).length,
  };
}
