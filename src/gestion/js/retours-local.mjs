// Le lot Signaler dans la démonstration (06.12.2026) : les mêmes gestes que les fonctions des migrations 275 à 277, sur les données du navigateur.
// Les règles qui comptent sont reprises (qui voit quoi, ce que l'auteur peut faire, ce que l'éditeur seul peut faire, accord, pause, effacement du
// journal, codes connus). Aucun modèle n'est appelé : les questions et le résumé viennent des règles simples de retours-calc.mjs. Rien ne quitte la page.
import { etat } from "./etat.mjs";
import { identifiant, questionsLocales, resumeLocal, aggregerTaches, GRAVITES, ETATS } from "./retours-calc.mjs";
import { ECRANS, GESTES, TACHES, GENRES, ISSUES_ASSISTANT } from "./retours-codes.mjs";

const CLE = "gestion-demo-retours";
const lire = () => {
  try {
    const x = JSON.parse(localStorage.getItem(CLE) || "null");
    if (x && Array.isArray(x.retours)) return x;
  } catch {
    // stockage indisponible ou abîmé : on repart de zéro
  }
  return { retours: [], usage: {}, graines: [] };
};
let memoire = null;
const donnees = () => (memoire ||= lire());
const sauve = () => {
  try {
    localStorage.setItem(CLE, JSON.stringify(memoire));
  } catch {
    // trop gros (images) : les images des anciens retours partent d'abord
    try {
      memoire.retours.forEach((r, i) => i < memoire.retours.length - 1 && delete r.image_demo);
      localStorage.setItem(CLE, JSON.stringify(memoire));
    } catch {
      // rien d'autre à faire
    }
  }
};
const moi = () => etat.session.id;
const orgDemo = () => (etat.moi && etat.moi.organisation_id) || "";
const maintenant = () => new Date().toISOString();
const prenom = () => String((etat.moi && (etat.moi.nom || etat.moi.email)) || "Démo").split(/[\s@]/)[0];
const usageDe = (uid) => (donnees().usage[uid] ||= { accepte_le: null, pause_depuis: null, efface_le: null, lignes: [], taches: [], propositions: [], prenom: prenom() });

// Deux retours d'exemple, une seule fois par personne : de quoi voir l'état, la réponse et le fil.
function semer() {
  const d = donnees();
  const uid = moi();
  if (d.graines.includes(uid)) return;
  d.graines.push(uid);
  const base = { user_id: uid, auteur: prenom(), organisation_id: orgDemo(), entite_id: etat.entiteId, exemple: true, mots: [], etapes: [], sans_questions: true, image_chemin: null, ticket_numero: null, ticket_url: null, regle: false };
  const il = (jours) => new Date(Date.now() - jours * 864e5).toISOString();
  d.retours.push(
    { ...base, id: identifiant(), etat: "fait", gravite: "detail", titre: "Le lieu de prise en charge est coupé", passe: "Sur le téléphone, l'hôtel est coupé au milieu dans la liste du jour.", attendu: "Le voir en entier.", ou: "Aujourd'hui", mots: ["le nom de l'hôtel on le voit pas en entier sur mon téléphone"], contexte: { ecran: "tableau", appareil: "tel", langue: "fr", mode: "" }, envoye_le: il(3), lu_par_auteur: false, fil: [{ de: "editeur", texte: "Corrigé, réessaie", cree_le: il(2.6) }] },
    { ...base, id: identifiant(), etat: "encours", gravite: "genant", titre: "La recherche ne trouve pas un numéro tapé sans espaces", passe: "Je colle le numéro depuis WhatsApp et il ne trouve rien.", attendu: "Trouver le client avec ou sans les espaces.", ou: "Recherche", mots: ["je colle le numéro de whatsapp et ça trouve rien alors qu'il est client"], contexte: { ecran: "dossiers", appareil: "tel", langue: "fr", mode: "" }, envoye_le: il(1), lu_par_auteur: true, fil: [{ de: "editeur", texte: "Je regarde ce soir", cree_le: il(0.9) }] },
  );
  sauve();
}

const iaIndisponible = () => {
  try {
    return localStorage.getItem("gestion-demo-ia-indisponible") === "1";
  } catch {
    return false;
  }
};
const trouver = (id) => donnees().retours.find((r) => r.id === id) || null;
const refus = (erreur) => ({ erreur });
// L'éditeur : le compte plateforme seul, comme peut_voir_retours() de la migration 275 (décision du 06.12.2026). Une administratrice ne lit que les siens.
const jeremy = () => !!(etat.moi && etat.moi.plateforme && etat.moi.actif);
const copie = (r) => structuredClone(r);

export function creerAccesLocal() {
  return {
    mode: "demo",
    // Dans la démo, « Éditeur du logiciel » (compte plateforme) joue l'éditeur : de quoi voir les deux côtés en changeant de personne.
    async peutVoir() {
      return jeremy();
    },
    async noms() {
      if (!jeremy()) return refus("reserve_editeur");
      const db = etat.db || {};
      return { noms: [...(db.clients || []).flatMap((c) => [c.prenom, c.nom, c.hotel]), ...(db.partenaires || []).map((p) => p.nom)].filter((n) => n && String(n).length > 2) };
    },
    async supprimer(id) {
      if (!jeremy()) return refus("droit");
      const d = donnees();
      if (!trouver(id)) return refus("introuvable");
      d.retours = d.retours.filter((x) => x.id !== id);
      sauve();
      return { ok: true };
    },
    async mesRetours(uid) {
      semer();
      return donnees().retours.filter((r) => r.user_id === uid).map(copie).sort((a, b) => String(b.envoye_le).localeCompare(String(a.envoye_le)));
    },
    async tousLesRetours() {
      if (!jeremy()) return null;
      semer();
      return donnees().retours.map(copie).sort((a, b) => String(b.envoye_le).localeCompare(String(a.envoye_le)));
    },
    async envoyer(retour, { image = null }) {
      // Hors connexion, la démo se comporte comme la base : rien ne part, l'appelant garde le retour sur l'appareil.
      if (typeof navigator !== "undefined" && navigator.onLine === false) return { erreur: "hors_ligne" };
      const d = donnees();
      const deja = trouver(retour.id);
      if (deja) return { ok: true, retour: copie(deja) };
      if (d.retours.filter((r) => r.user_id === moi() && Date.now() - Date.parse(r.envoye_le) < 600_000).length >= 20) return refus("trop_de_retours");
      let imageDemo = null;
      if (image) imageDemo = await new Promise((f) => { const l = new FileReader(); l.onload = () => f(l.result); l.onerror = () => f(null); l.readAsDataURL(image); });
      const ligne = { ...retour, user_id: moi(), auteur: prenom(), organisation_id: orgDemo(), etat: "nouveau", regle: false, envoye_le: maintenant(), lu_par_auteur: true, fil: [], ticket_numero: null, ticket_url: null, image_chemin: imageDemo ? `demo/${retour.id}` : null, image_demo: imageDemo && imageDemo.length < 400_000 ? imageDemo : null };
      d.retours.push(ligne);
      sauve();
      return { ok: true, retour: copie(ligne), sansImage: !!image && !ligne.image_demo };
    },
    async preciser(id, texte, toujours) {
      const r = trouver(id);
      if (!r || r.user_id !== moi()) return refus("introuvable");
      r.fil.push({ de: "auteur", texte: toujours ? `Toujours pareil${texte ? `. ${texte}` : ""}` : texte, cree_le: maintenant() });
      if (toujours) Object.assign(r, { etat: "nouveau", regle: false, ticket_numero: null });
      r.lu_par_auteur = true;
      sauve();
      return { ok: true };
    },
    async regle(id) {
      const r = trouver(id);
      if (!r || r.user_id !== moi()) return refus("introuvable");
      if (r.etat !== "fait") return refus("etat");
      r.regle = true;
      r.fil.push({ de: "auteur", texte: "C'est réglé", cree_le: maintenant() });
      sauve();
      return { ok: true };
    },
    async retirer(id) {
      const d = donnees();
      const r = trouver(id);
      if (!r || r.user_id !== moi()) return refus("introuvable");
      if (r.etat !== "nouveau" || r.fil.some((m) => m.de === "editeur")) return refus("etat");
      d.retours = d.retours.filter((x) => x.id !== id);
      sauve();
      return { ok: true };
    },
    async marquerLus() {
      donnees().retours.filter((r) => r.user_id === moi()).forEach((r) => (r.lu_par_auteur = true));
      sauve();
      return { ok: true };
    },
    async etat(id, e) {
      const r = trouver(id);
      if (!jeremy()) return refus("droit");
      if (!r || !ETATS.includes(e)) return refus("etat");
      Object.assign(r, { etat: e, regle: false });
      sauve();
      return { ok: true };
    },
    async repondre(id, texte, e) {
      const r = trouver(id);
      if (!jeremy()) return refus("droit");
      if (!r || !String(texte || "").trim() || String(texte).length > 600) return refus("texte");
      r.fil.push({ de: "editeur", texte: String(texte).trim(), cree_le: maintenant() });
      if (e) Object.assign(r, { etat: e, regle: false });
      r.lu_par_auteur = false;
      sauve();
      return { ok: true };
    },
    async adresseImage(chemin) {
      const r = donnees().retours.find((x) => x.image_chemin === chemin);
      return r && r.image_demo ? r.image_demo : null;
    },
    // Aucun modèle en démo : les règles simples posent les questions et mettent les mots au propre.
    // La démo peut jouer le plafond atteint : la clé « gestion-demo-ia-indisponible » dans le stockage du navigateur (jamais posée par l'outil).
    async questions({ texte }) {
      if (iaIndisponible()) return { erreur: "plafond_du_mois" };
      return { questions: questionsLocales(texte) };
    },
    async resume({ texte, reponses = [], ou = "" }) {
      if (iaIndisponible()) return { erreur: "plafond_du_mois" };
      const rep = Object.fromEntries((reponses || []).map((x) => [x.id, x.valeur || x.reponse]));
      const mots = [texte, ...(reponses || []).filter((x) => x.id === "quoi").map((x) => x.reponse)].filter(Boolean);
      return { resume: resumeLocal({ mots, ou, reponses: { attendu: rep.attendu, gravite: GRAVITES.includes(rep.gravite) ? rep.gravite : "" } }) };
    },
    async ticket({ retour_id: id }) {
      if (!jeremy()) return refus("droit");
      const r = trouver(id);
      if (!r) return refus("introuvable");
      const numero = 214 + donnees().retours.filter((x) => x.ticket_numero).length;
      Object.assign(r, { ticket_numero: numero, ticket_url: null, etat: "encours", regle: false });
      sauve();
      return { ticket: { numero, url: null } };
    },
    // ---- Le journal ----
    async usageEtat() {
      const u = usageDe(moi());
      return { accepte_le: u.accepte_le, pause_depuis: u.pause_depuis, efface_le: u.efface_le, lignes: u.lignes.slice(-20).reverse() };
    },
    async usageAccepter() {
      Object.assign(usageDe(moi()), { accepte_le: maintenant(), pause_depuis: null });
      sauve();
      return { ok: true };
    },
    async usagePause(pause) {
      const u = usageDe(moi());
      if (!u.accepte_le) return refus("pas_accepte");
      u.pause_depuis = pause ? maintenant() : null;
      sauve();
      return { ok: true };
    },
    async usageRetirer() {
      const u = usageDe(moi());
      Object.assign(u, { accepte_le: null, pause_depuis: null, lignes: [], taches: [], propositions: [], efface_le: maintenant() });
      sauve();
      return { ok: true };
    },
    async usageEffacer() {
      const u = usageDe(moi());
      const n = u.lignes.length + u.taches.length + u.propositions.length;
      Object.assign(u, { lignes: [], taches: [], propositions: [], efface_le: maintenant() });
      sauve();
      return n;
    },
    async usageEnvoyer({ evenements = [], taches = [], propositions = [] }) {
      const u = usageDe(moi());
      if (!u.accepte_le) return { refuse: "pas_accepte" };
      if (u.pause_depuis) return { refuse: "en_pause" };
      const bon = (genre, code) => genre === "ecran" ? ECRANS.includes(code) : genre === "geste" ? GESTES.includes(code) : true;
      for (const e of evenements) if (!GENRES.includes(e.genre) || !ECRANS.includes(e.ecran) || (e.code && !bon(e.genre === "geste" ? "geste" : "ecran", e.code))) return refus("code_inconnu");
      for (const t of taches) if (!TACHES.includes(t.type)) return refus("code_inconnu");
      for (const p of propositions) if (!ISSUES_ASSISTANT.includes(p.issue)) return refus("code_inconnu");
      u.lignes.push(...evenements.map((e) => ({ cree_le: e.cree_le, ecran: e.ecran, genre: e.genre, code: e.code || null, entite_id: e.entite_id || null, appareil: e.appareil })));
      u.taches.push(...taches.map((t) => ({ ...t })));
      u.propositions.push(...propositions.map((p) => ({ ...p })));
      u.lignes = u.lignes.slice(-800);
      sauve();
      return { ok: true, recus: evenements.length + taches.length + propositions.length };
    },
    async usageSynthese({ entiteId = null } = {}) {
      if (!jeremy()) return refus("droit");
      const us = Object.values(donnees().usage);
      const taches = us.flatMap((u) => u.taches).filter((t) => !entiteId || t.entite_id === entiteId);
      const compte = {};
      for (const p of us.flatMap((u) => u.propositions).filter((x) => !entiteId || x.entite_id === entiteId)) compte[p.issue] = (compte[p.issue] || 0) + 1;
      return {
        taches: aggregerTaches(taches),
        assistant: Object.entries(compte).map(([issue, n]) => ({ issue, n })),
        personnes: Object.entries(donnees().usage).map(([, u]) => ({ prenom: u.prenom, accepte_le: u.accepte_le, pause_depuis: u.pause_depuis, efface_le: u.efface_le })),
        derniers: us.flatMap((u) => u.lignes).sort((a, b) => String(b.cree_le).localeCompare(String(a.cree_le))).slice(0, 100).map(({ cree_le, ecran, genre, code, entite_id, appareil }) => ({ cree_le, ecran, genre, code, entite_id, appareil })),
      };
    },
  };
}
