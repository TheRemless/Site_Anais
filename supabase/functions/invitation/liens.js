// Lien de mot de passe d'un compte, partagé par « lien_mot_de_passe » et « reprendre_client ». Sans dépendance : `service` est le client
// Supabase de la fonction (clé de service), ou un faux client dans les tests.
import { adresseDuCompte, memeOrganisation } from "./calc.js";

// Le compte est désigné par son identifiant seul. Son organisation se lit dans « profils », son adresse dans le service
// d'authentification. Rend { ok: true, lien, email, nom, langue } ou { ok: false, erreur, statut }.
// Un compte d'une autre organisation, ou celui de l'éditeur du logiciel demandé par quelqu'un d'autre, répond comme un compte inconnu.
// `refuser()` : appelée quand l'adresse du compte ne correspond pas à celle du profil, pour l'écrire au journal (sans adresse).
export async function lienDeMotDePasse({ service, userId, organisation, appelant, retour, refuser = async () => {} }) {
  const inconnue = { ok: false, erreur: "personne_inconnue", statut: 404 };
  const { data: profil, error } = await service.from("profils").select("user_id, email, nom, langue, plateforme, organisation_id").eq("user_id", userId).maybeSingle();
  if (error) return { ok: false, erreur: "base", statut: 500 };
  if (!memeOrganisation(organisation, profil) || (profil.plateforme && userId !== appelant)) return inconnue;
  const { data: compte, error: errCompte } = await service.auth.admin.getUserById(userId);
  if (errCompte || !compte?.user) return inconnue;
  const email = adresseDuCompte(profil, compte.user);
  if (!email) {
    await refuser();
    return { ok: false, erreur: "compte_a_verifier", statut: 409 };
  }
  const lien = await service.auth.admin.generateLink({ type: "recovery", email, options: { redirectTo: retour } });
  if (lien.error) return { ok: false, erreur: "lien_impossible", statut: 500 };
  // Le lien rendu est bien celui du compte demandé.
  if (lien.data?.user?.id !== userId) {
    await refuser();
    return { ok: false, erreur: "compte_a_verifier", statut: 409 };
  }
  return { ok: true, lien: lien.data.properties.action_link, email, nom: profil.nom || "", langue: profil.langue || "en" };
}
