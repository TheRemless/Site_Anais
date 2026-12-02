// Fonction « invitation » de Gestion : la logique pure (lecture et contrôle de la demande), sans dépendance.
// Le même fichier sert à la fonction Supabase (Deno) et aux tests (node --test).
//
// Trois gestes, réservés à l'administrateur d'une organisation (vérifié côté serveur par est_super_admin() avec la session de la personne),
// et toujours limités aux comptes et aux entreprises de SON organisation (migration 42) :
//   * « inviter » : crée le compte, son nom, sa langue et ses accès, et rend un lien d'invitation à envoyer soi-même (WhatsApp, e-mail) ;
//   * « lien_mot_de_passe » : rend un lien pour choisir un nouveau mot de passe (mot de passe oublié, invitation expirée) ;
//   * « supprimer » : supprime le compte. Ses dossiers restent, sans responsable ; ses accès partent avec lui.
// Un quatrième, « creer_client », est réservé à l'éditeur du logiciel (est_plateforme()) : il crée le compte du futur administrateur d'un client
// et son organisation (creer_organisation), pendant l'appel de mise en route. Un cinquième, « reprendre_client », lui aussi réservé à l'éditeur,
// rend un nouveau lien pour la première administratrice d'un client créé à moitié, tant que personne de ce client ne s'est connecté
// (client_a_reprendre, migration 45).
// La fonction n'envoie aucun e-mail : elle ne dépend pas du serveur d'envoi de Supabase. Le lien n'est jamais écrit dans le journal.

export const ACTIONS = ["inviter", "lien_mot_de_passe", "supprimer", "annuler_invitation", "creer_client", "reprendre_client"];
// Langues d'une personne (profils.langue, migration 237 pour le thaï). Une organisation n'a que le français ou l'anglais.
export const LANGUES = ["fr", "en", "th"];
export const LANGUES_ORGANISATION = ["fr", "en"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]{2,}$/;

export const estUuid = (v) => typeof v === "string" && UUID.test(v);
export const normaliserEmail = (v) => (typeof v === "string" ? v.trim().toLowerCase() : "");
export const emailValide = (v) => v.length <= 254 && EMAIL.test(v);

// L'adresse de retour du lien doit être l'outil lui-même : jamais une adresse choisie par la demande hors de la liste.
export function redirectionAutorisee(url, origines) {
  if (typeof url !== "string" || url.length > 500) return false;
  let u;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  return (origines || []).includes(u.origin) && !u.username && !u.password;
}

// Lit et contrôle la demande. Renvoie { ok: true, action, ... } ou { ok: false, erreur }.
export function lireDemande(demande, { origines = [] } = {}) {
  if (!demande || typeof demande !== "object") return { ok: false, erreur: "demande_invalide" };
  const { action } = demande;
  if (!ACTIONS.includes(action)) return { ok: false, erreur: "action_inconnue" };
  if (action === "supprimer" || action === "annuler_invitation") {
    if (!estUuid(demande.user_id)) return { ok: false, erreur: "personne_invalide" };
    return { ok: true, action, userId: demande.user_id };
  }
  if (!redirectionAutorisee(demande.retour, origines)) return { ok: false, erreur: "retour_refuse" };
  if (action === "reprendre_client") {
    if (!estUuid(demande.organisation_id)) return { ok: false, erreur: "organisation_invalide" };
    return { ok: true, action, organisationId: demande.organisation_id, retour: demande.retour };
  }
  if (action === "lien_mot_de_passe") {
    if (!estUuid(demande.user_id)) return { ok: false, erreur: "personne_invalide" };
    return { ok: true, action, userId: demande.user_id, retour: demande.retour };
  }
  const email = normaliserEmail(demande.email);
  if (!emailValide(email)) return { ok: false, erreur: "email_invalide" };
  const nom = typeof demande.nom === "string" ? demande.nom.trim().slice(0, 120) : "";
  const langue = LANGUES.includes(demande.langue) ? demande.langue : null;
  if (action === "creer_client") {
    const organisation = typeof demande.organisation === "string" ? demande.organisation.trim().slice(0, 120) : "";
    if (!organisation) return { ok: false, erreur: "organisation_invalide" };
    const fuseau = typeof demande.fuseau === "string" && /^[A-Za-z_]+(\/[A-Za-z0-9_+-]+){0,2}$/.test(demande.fuseau) && demande.fuseau.length <= 60 ? demande.fuseau : "Asia/Bangkok";
    return { ok: true, action, email, nom, langue: LANGUES_ORGANISATION.includes(langue) ? langue : "en", organisation, fuseau, retour: demande.retour };
  }
  const acces = Array.isArray(demande.acces) ? demande.acces : [];
  if (acces.length > 30) return { ok: false, erreur: "acces_invalide" };
  const vus = new Set();
  for (const a of acces) {
    if (!a || !estUuid(a.entite_id) || !estUuid(a.role_id) || vus.has(a.entite_id)) return { ok: false, erreur: "acces_invalide" };
    vus.add(a.entite_id);
  }
  return { ok: true, action, email, nom, langue, acces: acces.map((a) => ({ entite_id: a.entite_id, role_id: a.role_id })), retour: demande.retour };
}

// Chaque rôle demandé appartient bien à l'entreprise demandée (rôles lus en base par la fonction).
export function accesCoherents(acces, roles) {
  return acces.every((a) => (roles || []).some((r) => r.id === a.role_id && r.entite_id === a.entite_id));
}

// Un compte d'une autre organisation est traité comme inconnu : l'administrateur d'un client n'apprend même pas qu'il existe.
export const memeOrganisation = (organisationAppelant, cible) => !!organisationAppelant && !!cible && cible.organisation_id === organisationAppelant;

// Inviter une adresse (sécurité, 17.11.2026) : refusé si elle a déjà un compte dans une autre organisation, ou dans aucune (l'administrateur
// d'un nouveau client avant sa première entreprise). Sinon un administrateur prendrait, par un nouveau lien d'invitation, le compte pas
// encore confirmé d'une personne d'un autre client. `existant` : le profil de cette adresse, ou null.
export const invitationPermise = (organisation, existant) => !!organisation && (!existant || existant.organisation_id === organisation);
// Après la création du lien, contrôle sur le compte réellement touché (par son identifiant, quelle que soit la casse de l'adresse) :
// un compte tout neuf n'a pas d'organisation ou a déjà celle de l'appelant ; un compte d'une autre organisation n'est jamais rattaché.
export const rattachementPermis = (organisation, profil) => !!organisation && (!profil || profil.organisation_id == null || profil.organisation_id === organisation);

// Chaque entreprise demandée appartient à l'organisation de l'appelant (entreprises lues en base par la fonction).
export const entreprisesDeLOrganisation = (acces, entites, organisation) => acces.every((a) => (entites || []).some((e) => e.id === a.entite_id && e.organisation_id === organisation));

// Supprimer un compte : jamais le sien, jamais un compte d'une autre organisation, jamais le dernier administrateur actif de l'organisation.
export function suppressionPermise({ appelant, cible, superAdminsActifs, organisation = undefined }) {
  if (!cible) return { ok: false, erreur: "personne_inconnue" };
  if (organisation !== undefined && !memeOrganisation(organisation, cible)) return { ok: false, erreur: "personne_inconnue" };
  // Le compte de l'éditeur du logiciel ne se gère pas depuis une organisation.
  if (cible.plateforme && cible.user_id !== appelant) return { ok: false, erreur: "personne_inconnue" };
  if (cible.user_id === appelant) return { ok: false, erreur: "soi_meme" };
  if (cible.super_admin && cible.actif && superAdminsActifs <= 1) return { ok: false, erreur: "derniere_administratrice" };
  return { ok: true };
}

// L'erreur de Supabase quand l'adresse a déjà un compte (le texte varie selon les versions).
export const dejaInscrit = (message) => /already (been )?registered|already exists|email_exists|user_already_exists/i.test(String(message || ""));

// Reprise d'un client (éditeur) : le lien va à la première administratrice de l'organisation, la plus ancienne, active.
// `profils` : les profils de l'organisation lus par la fonction. null si aucune.
export function premiereAdministratrice(profils, organisation) {
  const admins = (profils || []).filter((p) => p && p.super_admin && p.actif !== false && p.email && p.organisation_id === organisation);
  admins.sort((a, b) => String(a.created_at || "").localeCompare(String(b.created_at || "")));
  return admins[0] || null;
}

// Durée de validité d'un lien (migration 230 : invitations en attente avec leur fin). Elle doit valoir celle du service
// d'authentification (Auth, Email OTP expiration), que la fonction ne peut pas lire. À changer ici avec elle.
// 24 heures, le maximum du service (décision de Jérémy du 01.12.2026) : Email OTP Expiration = 86400 secondes.
export const HEURES_LIEN = 24;
export const finDuLien = (maintenant, heures = HEURES_LIEN) => new Date(maintenant.getTime() + heures * 3600e3).toISOString();

// Quota d'invitations (R398-12) : 50 par organisation et par 24 heures glissantes, comptées au journal (action « invite »). Au-delà, la
// fonction refuse avant de créer le moindre compte Auth : une administratrice ne remplit pas le service d'authentification.
export const INVITATIONS_PAR_JOUR = 50;
export const invitationsPermises = (dejaEnvoyees) => (Number(dejaEnvoyees) || 0) < INVITATIONS_PAR_JOUR;

// Annuler une invitation (R398-14) : seulement un compte qui ne s'est jamais connecté. Entre l'affichage de la liste et le clic, la
// personne a pu ouvrir son lien : son compte n'est alors plus une invitation et n'est pas supprimé par ce geste.
export const annulationPermise = (utilisateurAuth) => !!utilisateurAuth && !utilisateurAuth.last_sign_in_at;

// Adresse d'un compte : celle du service d'authentification, jamais celle recopiée dans « profils ». Rend null si les deux diffèrent ou si
// l'une manque : la fonction refuse alors le geste.
export function adresseDuCompte(profil, utilisateurAuth) {
  if (!profil || !utilisateurAuth || !utilisateurAuth.id || utilisateurAuth.id !== profil.user_id) return null;
  const compte = normaliserEmail(utilisateurAuth.email);
  return compte && compte === normaliserEmail(profil.email) ? compte : null;
}
