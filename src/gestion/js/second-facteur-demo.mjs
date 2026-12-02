// Second facteur en démonstration (?demo) : les mêmes gestes que second-facteur.mjs, sans Supabase. Le code accepté est fictif et l'écran le dit.
// Tout reste dans cette page : un rechargement revient à « aucun second facteur ».
import { tr } from "./i18n.mjs";
import { erreurClaire, nettoyerCode, nettoyerSecours, droitsObligeants, accesObligeants } from "./second-facteur.mjs";
import { DEPART } from "./droits-sensibles-calc.mjs";

export const CODE_DEMO = "123456";
const JOUR = 24 * 3600 * 1000;

// Un carré qui ressemble à un QR sans en être un : aucune application ne peut le lire, rien de vrai n'est caché dedans.
function carreFictif() {
  const n = 25;
  const dans = (x, y, a, b) => x >= a && x < a + 7 && y >= b && y < b + 7;
  const repere = (x, y, a, b) => (x === a || x === a + 6 || y === b || y === b + 6 || (x > a + 1 && x < a + 5 && y > b + 1 && y < b + 5));
  let cases = "";
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const coin = [[0, 0], [n - 7, 0], [0, n - 7]].find(([a, b]) => dans(x, y, a, b));
      if (coin ? repere(x, y, coin[0], coin[1]) : (x * 7 + y * 13 + x * y * 3) % 5 < 2) cases += `M${x} ${y}h1v1h-1z`;
    }
  return `data:image/svg+xml;utf-8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="-2 -2 ${n + 4} ${n + 4}"><path fill="white" d="M-2-2h${n + 4}v${n + 4}h-${n + 4}z"/><path d="${cases}"/></svg>`)}`;
}

// `contexte()` rend { moi, profils, roles } : la personne choisie dans le bandeau de démonstration, les comptes de la démo et roles(id), les rôles d'une personne.
export function gestesDemo(contexte, { maintenant = () => Date.now() } = {}) {
  const comptes = new Map(); // user_id → { appareils, codes }
  const exigences = new Map(); // organisation_id ou « editeur » → date
  let compteur = 0;
  const de = (id) => comptes.get(id) || comptes.set(id, { appareils: [], codes: [] }).get(id);
  const moi = () => contexte().moi;
  const cle = (org) => org || "editeur";
  const DROITS = droitsObligeants([...DEPART.personne, ...DEPART.role]);
  const acces = (p) => accesObligeants(contexte().roles ? contexte().roles(p.user_id) : [], DROITS);
  const dateDe = (p) => [p.plateforme ? exigences.get("editeur") : null, p.super_admin || acces(p).length ? exigences.get(p.organisation_id) : null].filter(Boolean).sort()[0] || null;
  const verifierCode = (code) => {
    if (nettoyerCode(code) !== CODE_DEMO) throw erreurClaire("code_faux");
  };
  const reserve = (org) => {
    if (!(moi().plateforme || (org && moi().super_admin && moi().organisation_id === org))) throw erreurClaire("droit");
  };
  return {
    demo: true,
    async etat() {
      const c = de(moi().user_id);
      const le = dateDe(moi());
      const actif = c.appareils.length > 0;
      const exige = !!le && Date.parse(le) <= maintenant();
      return { niveau: actif ? "aal2" : "aal1", actif, admise: actif || !exige, fermee: false, exige_le: le, exige, codes: c.codes.length };
    },
    appareils: async () => de(moi().user_id).appareils.map((a) => ({ ...a })),
    async commencer(nom) {
      if (de(moi().user_id).appareils.some((a) => a.nom === nom)) throw erreurClaire("nom_pris");
      const id = `demo-${++compteur}`;
      this.enAttente = { id, nom };
      return { id, qr: carreFictif(), cle: "DEMODEMODEMODEMO", uri: "" };
    },
    async confirmer(id, code) {
      verifierCode(code);
      if (this.enAttente && this.enAttente.id === id) de(moi().user_id).appareils.push({ id, nom: this.enAttente.nom, cree_le: new Date(maintenant()).toISOString() });
      this.enAttente = null;
    },
    verifier: async (code) => verifierCode(code),
    async retirer(id, code) {
      verifierCode(code);
      const c = de(moi().user_id);
      c.appareils = c.appareils.filter((a) => a.id !== id);
    },
    async codes() {
      const c = de(moi().user_id);
      c.codes = Array.from({ length: 10 }, (_, i) => `DEMO-DEMO-DEMO-${String(i + 1).padStart(4, "0")}`);
      return [...c.codes];
    },
    async secours(code) {
      const c = de(moi().user_id);
      const i = c.codes.findIndex((x) => nettoyerSecours(x) === nettoyerSecours(code));
      if (i < 0) throw erreurClaire("secours_faux");
      c.codes.splice(i, 1);
      c.appareils = [];
      return { ok: true, codes: c.codes.length };
    },
    async equipe(org) {
      reserve(org);
      const chezMoi = moi().super_admin && moi().organisation_id === org;
      let liste = contexte().profils.filter((p) => p.actif !== false && (org ? p.organisation_id === org : p.plateforme));
      // L'éditeur ne charge pas les fiches d'un client : son administration vient de la liste des clients, comme dans la vraie base.
      if (org && !liste.length && contexte().clients) liste = (await contexte().clients()).filter((c) => c.id === org && c.admin_email).map((c) => ({ user_id: `admin-${c.id}`, nom: c.admin_email, super_admin: true }));
      const comptes = liste
        .map((p) => ({ user_id: p.user_id, nom: p.nom || p.email, admin: !!p.super_admin, plateforme: !!p.plateforme, actif: de(p.user_id).appareils.length > 0, moi: p.user_id === moi().user_id, acces: org ? acces(p) : [] }))
        .map((c) => ({ ...c, concerne: !org || c.admin || c.acces.length > 0 }))
        .sort((a, b) => Number(b.concerne) - Number(a.concerne) || Number(b.admin) - Number(a.admin) || a.nom.localeCompare(b.nom));
      const concernes = comptes.filter((c) => c.concerne);
      return {
        exige_le: exigences.get(cle(org)) || null,
        droits: DROITS,
        concernes: concernes.length,
        manquent: concernes.filter((c) => !c.actif).length,
        comptes: comptes.filter((c) => !org || chezMoi || c.admin),
      };
    },
    async retirerPour(userId) {
      if (userId === moi().user_id || !(moi().super_admin || moi().plateforme)) throw erreurClaire("droit");
      if ((exigences.has(moi().organisation_id) || (moi().plateforme && exigences.has("editeur"))) && !de(moi().user_id).appareils.length) throw erreurClaire("facteur_requis");
      const avait = de(userId).appareils.length > 0;
      comptes.delete(userId);
      return avait;
    },
    async regler(org, actif, jours = 14) {
      reserve(org);
      if (!actif && !exigences.has(cle(org))) return;
      if (!de(moi().user_id).appareils.length) throw erreurClaire("facteur_requis");
      if (!actif) return void exigences.delete(cle(org));
      const le = new Date(maintenant() + jours * JOUR).toISOString();
      exigences.set(cle(org), le);
      return le;
    },
    // Pour essayer l'écran : un collègue qui a déjà un second facteur, à rétablir.
    simulerCollegue(userId) {
      if (!de(userId).appareils.length) de(userId).appareils.push({ id: `demo-${++compteur}`, nom: tr("Téléphone"), cree_le: new Date(maintenant()).toISOString() });
    },
  };
}
