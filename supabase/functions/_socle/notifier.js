// Enveloppe de notifier() (migration 177) pour les fonctions de Gestion (lot L19, 29.11.2026). Les émetteurs (lot L21 : rappels, demandes
// du site, WhatsApp, Assistant) l'appellent avec la clé de service ; aucun n'est encore branché.
//
//   import { notifier } from "../_socle/notifier.js";
//   await notifier(db, {
//     organisation, type: "site.demande_recue",
//     cible: { permission: "dossiers.ecrire", entites: [entiteId] },
//     texte: (langue) => ({ titre: …, corps: …,          // appelé pour chaque langue de l'outil
//                           titre_push: …, corps_push: … }), // écran verrouillé, sans nom ni montant (facultatif)
//     lien: "#/demandes?d=…", entite: entiteId, donnees: { demande: id },
//     cleUnique: `demande:${id}`, cleGroupe: `demandes:${entiteId}`,
//   });
//
// La mise en forme se fait ici, une fois par langue ; la base garde pour chaque personne le texte de sa langue (profils.langue, sinon celle
// de l'organisation). Une notification urgente réveille le distributeur aussitôt, sans attendre le cron de la minute.
// Ce module ne lit l'environnement qu'au moment de réveiller le distributeur : il s'importe aussi dans les tests sous Node.

import { CATALOGUE, LANGUES, typeConnu } from "./notifications-catalogue.js";

const LIMITES = { titre: 120, corps: 400 };

const uneLigne = (x) => String(x ?? "").replace(/\s+/g, " ").trim().slice(0, LIMITES.titre);
const unCorps = (x) => String(x ?? "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, LIMITES.corps);

// Un texte propre : une ligne de titre, un corps sans espaces superflus, coupés aux limites de la table (le push iOS tient en 4 Ko).
// titre_push et corps_push (écran verrouillé) ne sont gardés que s'ils sont donnés.
export function nettoyer(texte) {
  const t = texte && typeof texte === "object" ? texte : {};
  const sortie = { titre: uneLigne(t.titre), corps: unCorps(t.corps) };
  if (uneLigne(t.titre_push)) sortie.titre_push = uneLigne(t.titre_push);
  if (t.corps_push != null) sortie.corps_push = unCorps(t.corps_push);
  return sortie;
}

// Les textes de chaque langue demandée (celles de l'outil par défaut). `texte` est une fonction (langue) => { titre, corps } ou un objet
// { fr: {…}, en: {…} }.
export function textesParLangue(texte, langues = LANGUES) {
  const sortie = {};
  for (const langue of langues) {
    const brut = typeof texte === "function" ? texte(langue) : texte && texte[langue];
    const propre = nettoyer(brut);
    if (propre.titre) sortie[langue] = propre;
  }
  if (!Object.keys(sortie).length) throw new Error("notifier : aucun titre");
  // Lot L16 : une personne en thaï lit l'anglais quand le type n'a pas de texte thaï (la base, sans texte dans sa langue, prendrait le
  // français). Un texte thaï fourni par l'appelant (partenaire chauffeur, L34) reste le sien.
  if (!sortie.th && sortie.en) sortie.th = sortie.en;
  return sortie;
}

// Les paramètres de l'appel SQL, vérifiés avant de partir (un appel mal formé échoue ici, avec un message clair, plutôt qu'en base).
export function parametres({ organisation, type, cible, texte, langues = LANGUES, lien = null, entite = null, donnees = {}, cleUnique = null, cleGroupe = null }) {
  if (!organisation) throw new Error("notifier : organisation manquante");
  if (!typeConnu(type)) throw new Error(`notifier : type inconnu « ${type} »`);
  if (!cible || typeof cible !== "object" || Array.isArray(cible) || !Object.keys(cible).length) throw new Error("notifier : cible manquante");
  if (lien != null && !/^(#\/|\/gestion\/|https:\/\/github\.com\/)/.test(lien)) throw new Error("notifier : lien hors de l'outil");
  if (lien != null && String(lien).length > 500) throw new Error("notifier : lien trop long (500 caractères au plus)");
  if (!Array.isArray(langues) || !langues.length || !langues.every((l) => /^[a-z]{2}$/.test(l))) throw new Error("notifier : langues invalides");
  if (cible.langue != null && !/^[a-z]{2}$/.test(cible.langue)) throw new Error("notifier : langue invalide");
  const p_donnees = { ...(donnees || {}), textes: textesParLangue(texte, langues) };
  if (lien) p_donnees.lien = lien;
  if (entite) p_donnees.entite = entite;
  return {
    p_org: organisation,
    p_type: type,
    p_cible: cible,
    p_donnees,
    p_cle_unique: cleUnique ? String(cleUnique).slice(0, 200) : null,
    p_cle_groupe: cleGroupe ? String(cleGroupe).slice(0, 200) : null,
  };
}

const env = (nom) => (globalThis.Deno ? globalThis.Deno.env.get(nom) : globalThis.process?.env?.[nom]) || "";

// Réveille le distributeur (fonction « notifications ») : un push urgent part dans la seconde. Une panne ici n'empêche rien :
// le cron de la minute reprendra l'envoi.
export async function reveillerDistributeur({ url = env("SUPABASE_URL"), cle = env("SUPABASE_SERVICE_ROLE_KEY"), fetchImpl = globalThis.fetch } = {}) {
  if (!url || !cle || !fetchImpl) return false;
  try {
    const r = await fetchImpl(`${url}/functions/v1/notifications`, {
      method: "POST",
      headers: { Authorization: `Bearer ${cle}`, "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "distribuer" }),
      signal: AbortSignal.timeout(10_000),
    });
    return r.ok;
  } catch {
    return false;
  }
}

// L'appel complet. `db` : client Supabase créé avec la clé de service. Rend le résultat de notifier() :
// { creees, doublons, coupees, envois, immediats, reveil } (reveil : true ou false une fois fait, « lance » s'il continue en arrière-plan).
export async function notifier(db, options, { reveil = reveillerDistributeur } = {}) {
  const { data, error } = await db.rpc("notifier", parametres(options));
  if (error) throw new Error(`notifier : ${error.message}`);
  const resultat = { ...(data || {}) };
  resultat.reveil = resultat.reveil_sql ? "base" : false;
  // La base a déjà réveillé le distributeur (pg_net, R382-10) : pas de second appel.
  if (resultat.immediats > 0 && !resultat.reveil_sql) {
    // Sur Supabase, le réveil continue après la réponse de l'émetteur (un webhook ne l'attend pas) ; ailleurs, il est attendu.
    const enCours = reveil();
    const runtime = globalThis.EdgeRuntime;
    if (runtime && typeof runtime.waitUntil === "function") {
      runtime.waitUntil(enCours);
      resultat.reveil = "lance";
    } else resultat.reveil = await enCours;
  }
  return resultat;
}

export { CATALOGUE };
