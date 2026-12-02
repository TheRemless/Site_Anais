// Supprimer un compte par le service d'authentification, partagé par « supprimer » et « annuler_invitation ». Sans dépendance : `service` est le
// client Supabase de la fonction (clé de service), ou un faux client dans les tests.
//
// La base peut refuser (garder_une_administration) : dernière administration de l'organisation, ou un autre geste en cours sur ses comptes. Le
// service d'authentification ne transmet pas sa raison : on réessaie une fois, puis on relit la fiche pour dire la bonne.
// Rend { ok: true } ou { ok: false, erreur, statut }.
export async function supprimerCompte({ service, userId, organisation, attendre = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  for (let essai = 0; essai < 2; essai++) {
    if (essai) await attendre(800);
    const { error } = await service.auth.admin.deleteUser(userId);
    if (!error) return { ok: true };
  }
  const { data: reste, error } = await service.from("profils").select("user_id, super_admin, actif").eq("user_id", userId).eq("organisation_id", organisation).maybeSingle();
  if (error) return { ok: false, erreur: "suppression_impossible", statut: 500 };
  // Supprimé entre-temps par un autre geste : c'est fait.
  if (!reste) return { ok: true };
  if (!reste.super_admin || !reste.actif) return { ok: false, erreur: "suppression_impossible", statut: 500 };
  const { count, error: e2 } = await service.from("profils").select("user_id", { count: "exact", head: true }).eq("super_admin", true).eq("actif", true).eq("organisation_id", organisation);
  if (e2) return { ok: false, erreur: "suppression_impossible", statut: 500 };
  return (count || 0) <= 1 ? { ok: false, erreur: "derniere_administratrice", statut: 400 } : { ok: false, erreur: "geste_simultane", statut: 409 };
}
