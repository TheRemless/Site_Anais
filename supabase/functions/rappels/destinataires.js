// Destinataires du suivi des améliorations (migration 156, IS-6 et NO-12 de l'audit du 29.11.2026). « Prête à relire » ou « échec » partait
// chez tous les administrateurs généraux actifs, toutes organisations confondues, avec le titre de la demande. Désormais : les comptes
// éditeurs actifs (profils.plateforme) et les administrateurs généraux actifs de l'organisation de la demande seulement. Logique pure.
export function destinatairesRelecture({ profils = [], organisation = null }) {
  const ids = new Set();
  for (const p of profils) {
    if (!p.actif) continue;
    if (p.plateforme || (organisation && p.super_admin && p.organisation_id === organisation)) ids.add(p.user_id);
  }
  return [...ids];
}
