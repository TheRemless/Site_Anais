// Second facteur de connexion (migration 247) : la logique, sans écran. Les écrans sont dans views/second-facteur.mjs, la démonstration dans
// second-facteur-demo.mjs. Document : docs/gestion/second-facteur.md.
//
// Le code à six chiffres (TOTP) est vérifié par Supabase Auth, qui fait passer la session du niveau « aal1 » (mot de passe) au niveau « aal2 ».
// La base décide seule de ce qu'une session peut lire (session_admise()). Cet écran demande le code au bon moment, il ne protège rien à lui seul.
// Bibliothèque : supabase-js 2.45.4 (auth-js 2.65.0), auth.mfa.{enroll, challengeAndVerify, unenroll, listFactors, getAuthenticatorAssuranceLevel}.
import { tr, N_ } from "./i18n.mjs";

export const nettoyerCode = (v) => String(v || "").replace(/\D/g, "").slice(0, 6);
export const codeComplet = (v) => /^\d{6}$/.test(nettoyerCode(v));
// Un code de secours : seize signes, recopiés avec ou sans tirets, en majuscules ou non.
export const nettoyerSecours = (v) => String(v || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
export const secoursComplet = (v) => nettoyerSecours(v).length === 16;
// La clé à recopier dans l'application, par groupes de quatre.
export const grouperCle = (v) => String(v || "").replace(/\s/g, "").replace(/(.{4})(?=.)/g, "$1 ");

const JOUR = 24 * 3600 * 1000;
export const joursRestants = (exigeLe, maintenant = Date.now()) => Math.max(0, Math.ceil((Date.parse(exigeLe) - maintenant) / JOUR));

// Ce que l'écran doit montrer pour un état rendu par mon_second_facteur() : null (rien), « code », « activer » (exigé, pas encore activé) ou
// « annoncer » (délai de grâce). Un état absent (migration 247 pas encore jouée, coupure) ne demande rien : la base, elle, décide.
export function etapePour(etat, maintenant = Date.now()) {
  if (!etat) return null;
  if (etat.admise === false) return etat.actif ? "code" : "activer";
  return !etat.actif && etat.exige_le && Date.parse(etat.exige_le) > maintenant ? "annoncer" : null;
}

// Déjà en vigueur : un nouveau délai suspend l'obligation jusqu'à sa date, l'écran le fait confirmer. Pas encore en vigueur, avancer ou repousser
// ne retire rien à personne.
export const suspendObligation = (exigeLe, maintenant = Date.now()) => !!exigeLe && Date.parse(exigeLe) <= maintenant;

// À qui s'applique l'obligation d'une organisation (migration 259) : l'administration, un rôle « tous droits », un rôle qui porte un de ces cinq
// droits. La base décide (second_facteur_droits(), un test compare les deux listes) ; ici, de quoi le dire avant d'enregistrer un rôle, et la démonstration.
export const DROITS_OBLIGEANTS = Object.freeze(["banque.rapprocher", "banque.regler", "banque.voir", "salaires.gerer", "salaires.voir"]);
export const accesObligeants = (roles, droits) => [...new Set(roles.filter(Boolean).flatMap((r) => [...(r.tous_droits ? ["tous_droits"] : []), ...(r.permissions || []).filter((c) => droits.includes(c))]))].sort();
// Les raisons à montrer, une par domaine. « Tous les droits » dit déjà le reste.
export const raisonsAcces = (acces) => (acces || []).includes("tous_droits") ? [N_("Tous les droits")] : [[/^salaires\./, N_("Salaires")], [/^banque\./, N_("Banque")]].filter(([m]) => (acces || []).some((c) => m.test(c))).map(([, t]) => t);
// Un compte est-il concerné ? La base d'avant la 259 ne le dit pas : seule l'administration l'était.
export const estConcerne = (c, org) => (c.concerne === undefined ? !!(org ? c.admin : c.plateforme) : c.concerne);
// Les personnes sans second facteur qu'un changement de rôle ferait entrer dans l'obligation. `apres(id)` : les rôles qu'elles auraient.
export const aPrevenir = (equipe, ids, apres) => (equipe && equipe.exige_le && equipe.droits ? equipe.comptes.filter((c) => ids.includes(c.user_id) && !c.actif && !c.admin && accesObligeants(apres(c.user_id), equipe.droits).length) : []);

export const ERREURS = {
  code_faux: N_("Ce code n'est pas le bon. Prenez celui qui s'affiche maintenant dans l'application et vérifiez que l'heure de votre téléphone est automatique."),
  secours_faux: N_("Ce code de secours n'est pas valable, ou il a déjà servi."),
  trop_essais: N_("Trop d'essais. Attendez quinze minutes, puis recommencez."),
  secours_attente: N_("Trop de codes faux : attendez {n} minutes avant d'en essayer un autre. Un bon code passe tout de suite."),
  sans_facteur: N_("Ce compte n'a pas de second facteur : rechargez la page."),
  reseau: N_("Pas de réponse du serveur. Vérifiez la connexion, puis recommencez."),
  session: N_("Votre session a expiré : reconnectez-vous, puis recommencez."),
  nom_pris: N_("Un de vos appareils porte déjà ce nom. Choisissez-en un autre."),
  trop_appareils: N_("Dix appareils au plus. Retirez-en un, puis recommencez."),
  desactive: N_("Le second facteur n'est pas disponible sur ce serveur. Prévenez l'éditeur de l'outil."),
  facteur_requis: N_("Activez d'abord votre propre second facteur, dans « Mon compte »."),
  droit: N_("Ce geste est réservé à l'administration de l'organisation ou à l'éditeur de l'outil."),
  autre: N_("L'opération n'a pas abouti. Réessayez dans un moment."),
};
// Les codes d'erreur du service d'authentification et de la base, ramenés à nos messages.
const CODES = {
  mfa_verification_failed: "code_faux", mfa_challenge_expired: "code_faux", mfa_ip_address_mismatch: "code_faux", over_request_rate_limit: "trop_essais",
  mfa_factor_name_conflict: "nom_pris", too_many_enrolled_mfa_factors: "trop_appareils", mfa_totp_enroll_not_enabled: "desactive", mfa_totp_verify_not_enabled: "desactive",
  mfa_factor_not_found: "sans_facteur", session_not_found: "session", session_expired: "session", bad_jwt: "session", insufficient_aal: "session",
};
export function raisonErreur(error) {
  const message = String((error && error.message) || "");
  if (/facteur_requis/.test(message)) return "facteur_requis";
  if (error && CODES[error.code]) return CODES[error.code];
  if ((error && error.status === 429) || /rate limit/i.test(message)) return "trop_essais";
  if (/invalid totp/i.test(message)) return "code_faux";
  if (/fetch|network|load failed|retryable/i.test(`${(error && error.name) || ""} ${message}`)) return "reseau";
  if (error && error.code === "42501") return "droit";
  return "autre";
}
export function erreurClaire(raison, vars) {
  return Object.assign(new Error(tr(ERREURS[raison] || ERREURS.autre, vars)), { raison });
}
const ou = ({ data, error }) => {
  if (error) throw Object.assign(erreurClaire(raisonErreur(error)), { cause: error });
  return data;
};
const absente = (e) => !!e && (e.code === "PGRST202" || e.code === "42883" || /Could not find the function/i.test(e.message || ""));

// Les gestes, pour la vraie base. La démonstration offre les mêmes (second-facteur-demo.mjs).
export function gestes(sb) {
  const mfa = sb.auth.mfa;
  // Realtime garde le jeton de l'ouverture du canal : sans le nouveau, la base fermerait le direct à une session passée au second facteur.
  const suivre = async () => {
    const { data } = await sb.auth.getSession();
    if (data && data.session && sb.realtime && typeof sb.realtime.setAuth === "function") await sb.realtime.setAuth(data.session.access_token);
  };
  const tous = async () => ou(await mfa.listFactors()).all.filter((f) => f.factor_type === "totp");
  const actifs = async () => (await tous()).filter((f) => f.status === "verified");
  return {
    // null : la migration 247 n'est pas là, l'écran ne propose rien.
    async etat() {
      const { data, error } = await sb.rpc("mon_second_facteur");
      if (absente(error)) return null;
      return ou({ data, error });
    },
    appareils: async () => (await actifs()).map((f) => ({ id: f.id, nom: f.friendly_name || tr("Appareil"), cree_le: f.created_at })),
    // Un appareil commencé et jamais confirmé garde son nom : il part avant d'en commencer un autre.
    async commencer(nom) {
      for (const f of (await tous()).filter((x) => x.status !== "verified")) await mfa.unenroll({ factorId: f.id });
      const d = ou(await mfa.enroll({ factorType: "totp", friendlyName: nom, issuer: "Gestion" }));
      return { id: d.id, qr: d.totp.qr_code, cle: d.totp.secret, uri: d.totp.uri };
    },
    async confirmer(id, code) {
      ou(await mfa.challengeAndVerify({ factorId: id, code: nettoyerCode(code) }));
      await suivre();
    },
    // Plusieurs appareils : le code appartient à l'un d'eux, on les essaie dans l'ordre.
    async verifier(code, liste = null) {
      liste = liste || (await actifs());
      if (!liste.length) throw erreurClaire("sans_facteur");
      for (const f of liste) {
        const { error } = await mfa.challengeAndVerify({ factorId: f.id, code: nettoyerCode(code) });
        if (!error) return void (await suivre());
        if (raisonErreur(error) !== "code_faux") ou({ error });
      }
      throw erreurClaire("code_faux");
    },
    // Le code vient d'un appareil gardé, ou du dernier quand il n'en reste qu'un. La session tient à l'appareil qui l'a ouverte : retirer celui-là
    // la ferait retomber au niveau aal1 alors qu'un autre appareil est actif.
    async retirer(id, code) {
      const liste = await actifs();
      const gardes = liste.filter((f) => f.id !== id);
      await this.verifier(code, gardes.length ? gardes : liste);
      ou(await mfa.unenroll({ factorId: id }));
      await sb.auth.refreshSession();
      await suivre();
    },
    codes: async () => ou(await sb.rpc("creer_codes_secours")),
    async secours(code) {
      const r = ou(await sb.rpc("utiliser_code_secours", { p_code: nettoyerSecours(code) }));
      if (r && r.erreur === "trop_essais") throw erreurClaire("secours_attente", { n: r.minutes || 15 });
      if (!r || !r.ok) throw erreurClaire(r && r.erreur === "code_faux" ? "secours_faux" : (r && r.erreur) || "autre");
      // La session gardée ici connaît encore l'ancien appareil : elle est relue.
      await sb.auth.refreshSession();
      await suivre();
      return r;
    },
    equipe: async (org) => ou(await sb.rpc("second_facteur_equipe", { p_org: org })),
    retirerPour: async (userId) => ou(await sb.rpc("retirer_second_facteur", { p_user: userId })),
    regler: async (org, actif, jours = 14) => ou(await sb.rpc("regler_second_facteur", { p_org: org, p_actif: actif, p_jours: jours })),
  };
}

// Entoure le magasin de la vraie base (store-supabase.mjs) : la connexion, la lecture et le changement de mot de passe passent par ici.
//   demander(etape, gestes, etat) → true quand la session est admise, false quand la personne se déconnecte.
//   annoncer(etat, gestes) : le bandeau du délai de grâce.
//   temoin() : un client sans session gardée, pour vérifier le mot de passe actuel sans remplacer la session.
const RELIRE_APRES = 10 * 60 * 1000;
export function avecSecondFacteur(magasin, sb, { demander, annoncer = () => {}, temoin = null, maintenant = () => Date.now(), recharger = () => location.reload(), enLigne = () => typeof navigator === "undefined" || navigator.onLine !== false }) {
  if (!sb.auth || !sb.auth.mfa) return magasin;
  const g = gestes(sb);
  const avant = { session: magasin.session.bind(magasin), charger: magasin.charger.bind(magasin), changerMotDePasse: magasin.changerMotDePasse.bind(magasin) };
  const niveau = async () => (await sb.auth.mfa.getAuthenticatorAssuranceLevel()).data || {};
  const codeManque = (n) => n.nextLevel === "aal2" && n.currentLevel !== "aal2";
  // L'état lu dans la base. Une coupure ou une erreur ne bloque personne ici : la lecture des données, elle, échouera d'elle-même.
  let lu = null;
  let luA = 0;
  let pleine = false;
  const relire = () => {
    luA = maintenant();
    lu = g.etat().catch((e) => (console.warn("second facteur", e.message), null));
    return lu;
  };
  const sortir = async () => {
    await magasin.deconnecter().catch(() => {});
    recharger();
    return new Promise(() => {}); // la page se recharge sur l'écran de connexion
  };

  // La langue choisie sur l'écran du code ou de l'activation (g.langueChoisie). La base la refuse tant que la session n'est pas admise : elle
  // s'écrit sur le compte juste après, par la méthode de l'outil (definir_ma_langue, ou choisir_ma_langue avec la PR 421), et avant que les
  // données ne soient relues. Un échec ne bloque jamais l'ouverture, il est retenté au chargement suivant.
  const garderLangue = async () => {
    if (!g.langueChoisie || !magasin.definirMaLangue) return;
    try {
      await magasin.definirMaLangue(g.langueChoisie);
      g.langueChoisie = null;
    } catch (e) {
      console.warn("langue", e.message);
    }
  };

  magasin.secondFacteur = g;

  // Au démarrage et juste après la connexion. Le lien de mot de passe et l'invitation passent ici aussi, avant l'écran du nouveau mot de passe.
  magasin.session = async () => {
    const s = await avant.session();
    if (!s) return s;
    if (codeManque(await niveau())) {
      // Sans réseau le code ne se vérifie pas : même erreur qu'une lecture impossible, l'outil montre la feuille gardée sur ce téléphone.
      if (!enLigne()) throw new Error("Failed to fetch");
      if (!(await demander("code", g, null))) {
        await magasin.deconnecter().catch(() => {});
        return null;
      }
      await garderLangue();
    }
    // Pas d'attente : la réponse se lit avec le premier chargement.
    relire();
    return s;
  };

  // Une session non admise lit des tables vides, sans erreur. On ne laisse jamais l'écran se vider : on demande ce qui manque, puis on relit.
  // L'état se relit toutes les dix minutes, et dès qu'un compte qui avait des entreprises n'en a plus (réglage allumé, facteur ajouté ailleurs).
  magasin.charger = async (options) => {
    if (!lu || maintenant() - luA > RELIRE_APRES) relire();
    const [lecture, premier] = await Promise.allSettled([avant.charger(options), lu]);
    let etat = premier.value;
    const vide = lecture.status === "fulfilled" && !((lecture.value && lecture.value.entites) || []).length;
    if (lecture.status === "rejected" || (vide && pleine)) etat = await relire();
    const etape = etapePour(etat, maintenant());
    // Session fermée ailleurs (code de secours, retrait par une autre personne) : un code n'y peut plus rien, il faut se reconnecter.
    if (etat && etat.fermee) return sortir();
    if (etape === "code" || etape === "activer") {
      if (!(await demander(etape, g, etat))) return sortir();
      await garderLangue();
      relire();
      // Tout est relu : la copie précédente a pu être lue à moitié.
      return avant.charger();
    }
    if (lecture.status === "rejected") throw lecture.reason;
    await garderLangue();
    pleine = !vide;
    if (etape === "annoncer") annoncer(etat, g);
    return lecture.value;
  };

  // Avec une session au niveau aal2, vérifier le mot de passe actuel en se reconnectant la ferait retomber au niveau aal1, et Supabase refuserait
  // alors le nouveau mot de passe. Le contrôle passe par un client à part. Pour un compte sans second facteur, rien ne change.
  magasin.changerMotDePasse = async (nouveau, actuel = null) => {
    if (actuel !== null && temoin && (await niveau()).currentLevel === "aal2") {
      const { data } = await sb.auth.getSession();
      const t = temoin();
      const { error } = await t.auth.signInWithPassword({ email: data.session.user.email, password: actuel });
      if (error) throw new Error(raisonErreur(error) === "reseau" ? tr(ERREURS.reseau) : tr("Le mot de passe actuel n'est pas le bon."));
      await t.auth.signOut({ scope: "local" }).catch(() => {});
      return avant.changerMotDePasse(nouveau, null);
    }
    return avant.changerMotDePasse(nouveau, actuel);
  };
  return magasin;
}

// Les écrans ne se chargent qu'au moment où ils servent.
export const ECRANS = {
  demander: async (etape, g, etat) => (await import("./views/second-facteur.mjs")).demanderSecondFacteur(etape, g, etat),
  annoncer: (etat, g) => void import("./views/second-facteur.mjs").then((m) => m.annoncerSecondFacteur(etat, g)).catch((e) => console.warn(e)),
};
