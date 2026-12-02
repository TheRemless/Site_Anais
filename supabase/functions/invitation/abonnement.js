// L'agence peut-elle encore créer un compte ? En lecture seule ou suspendue (migration 251), elle ne peut pas inviter : la base refuserait l'écriture d'un
// compte connecté, mais cette fonction écrit avec la clé de service. « sb » porte la session de la personne : organisation_ecrit() ne répond que sur elle.
// Rend null pour continuer, sinon { statut, erreur }. Base sans la migration 251 : il n'y a pas d'abonnement, rien à refuser. Toute autre panne refuse.
export async function refusAbonnement(sb) {
  const { data, error } = await sb.rpc("organisation_ecrit");
  if (error) return error.code === "PGRST202" || error.code === "42883" ? null : { statut: 500, erreur: "base" };
  return data === true ? null : { statut: 403, erreur: "abonnement" };
}
