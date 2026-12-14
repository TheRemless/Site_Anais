// « Prix du site » dans la démonstration : les mêmes règles que la migration 330, sur les données du navigateur, et un site imaginaire qui
// publie sa liste de lignes. « Publier » simule la construction du site (quelques secondes). Rien ne quitte la page, tout est inventé.
import { texteAutomatique } from "./prix-site-calc.mjs";
import { pagesSitePrixDemo, MONNAIE_SITE_DEMO } from "./demo-site.mjs";

export const DELAI_CONSTRUCTION_MS = 3000;
const copie = (x) => JSON.parse(JSON.stringify(x));
const refus = (code, cle) => {
  throw new Error(`prix_site:${code}${cle ? `:${cle}` : ""}`);
};

const entitesPrix = (data) => data.entites.filter((e) => e.prix_du_site);

// Le brouillon et l'historique de la démonstration, posés à la première visite avec les pages du site imaginaire (demo-site.mjs).
function preparer(data, uid) {
  if (data.prix_site) return data.prix_site;
  const ids = new Set(entitesPrix(data).map((e) => e.id));
  data.prix_site = { site: uid(), rev: 0, publication_id: null, choix: [], phrases: [], publications: [], pages: pagesSitePrixDemo(data.prestations.filter((p) => ids.has(p.entite_id))) };
  return data.prix_site;
}

// La liste que le site imaginaire publie : la dernière publication « construite » est appliquée aux fichiers.
function listeDuSite(p, maintenant) {
  const construites = p.publications.filter((x) => maintenant - Date.parse(x.demande_le) >= DELAI_CONSTRUCTION_MS);
  const pub = construites[construites.length - 1] || null;
  const lignes = (pub && pub.lignes) || {};
  const phrases = (pub && pub.phrases) || {};
  return {
    version: 1,
    construit_le: new Date(maintenant).toISOString(),
    publication: pub ? pub.id : null,
    monnaie: MONNAIE_SITE_DEMO,
    pages: p.pages.map((page) => {
      const l = page.lignes.map((x) => {
        const c = lignes[x.cle];
        return { cle: x.cle, option: x.option, ligne: x.ligne, montant: c ? c.montant : x.montant, about: c ? c.about : x.about, mode: c ? c.mode : "fichier", montant_fichier: x.montant, about_fichier: x.about, prestation: x.prestation };
      });
      const montres = new Map(l.map((x) => [x.cle, { cle: x.cle, montantFichier: x.montant_fichier, affiche: { t: x.montant === null ? "demande" : "prix", montant: x.montant } }]));
      return {
        id: page.id, marque: page.marque, nom: page.nom, url: page.url, appel: page.appel, appel_fichier: page.appel_fichier ?? page.appel, lignes: l,
        phrases: page.phrases.map((f) => {
          const r = phrases[f.id];
          return { ...f, texte_publie: r && r.source === f.texte ? r.texte : texteAutomatique({ ...f, monnaie: MONNAIE_SITE_DEMO }, montres).texte };
        }),
      };
    }),
  };
}

// droit(entiteId, code), voitTout(entiteId) : les droits de la personne de la démonstration.
export function prixSiteLocal({ data, action, args = {}, userId, nomDe, droit, voitTout, uid, maintenant = Date.now() }) {
  const entites = entitesPrix(data);
  const permis = entites.length > 0 && entites.every((e) => droit(e.id, "dossiers.lire") && voitTout(e.id) && !droit(e.id, "vouchers.seul") && droit(e.id, "dossiers.ecrire") && droit(e.id, "reglages.ecrire") && droit(e.id, "partenaires.lire"));
  if (!permis) {
    if (action === "ouvrir") return null;
    return refus("droit");
  }
  const p = preparer(data, uid);
  if (action === "liste") return copie(listeDuSite(p, maintenant));
  const ids = new Set(entites.map((e) => e.id));
  const tarif = (id) => data.prestations.find((x) => x.id === id && ids.has(x.entite_id)) || null;
  const publication = () => p.publications.find((x) => x.id === p.publication_id) || null;
  const montreDe = (l) => (l ? { mode: l.mode, montant: l.montant ?? null, about: l.about === true } : null);
  const meme = (a, b) => JSON.stringify(montreDe(a)) === JSON.stringify(montreDe(b));
  const etatSite = () => {
    const pub = publication();
    return copie({
      site: p.site,
      liste_url: "https://exemple.com/prix-site.json",
      entites: entites.map((e) => e.id),
      rev: p.rev,
      branche: true,
      publication: pub ? { id: pub.id, le: pub.publie_le, par: nomDe(pub.publie_par), build: "demande", demande_le: pub.demande_le, lignes: pub.lignes, phrases: pub.phrases } : null,
      choix: p.choix.map((c) => ({ ...c, par: nomDe(c.modifie_par), a_moi: c.modifie_par === userId })),
      phrases: p.phrases.map((f) => ({ ...f, par: nomDe(f.modifie_par) })),
      historique: [...p.publications].reverse().slice(0, 20).map((h) => ({ id: h.id, le: h.publie_le, par: nomDe(h.publie_par), changements: h.changements })),
    });
  };
  const rendre = (avant) => ({ ...etatSite(), rev_avant: avant });
  if (action === "ouvrir") return etatSite();
  if (args.p_site !== p.site) return refus("droit");

  const revDepart = p.rev;
  const le = new Date(maintenant).toISOString();
  if (action === "ecrire") {
    // Tout ou rien, comme la transaction de la base.
    const choix = copie(p.choix);
    const rev = p.rev + 1;
    for (const g of args.p_gestes) {
      const i = choix.findIndex((c) => c.cle === g.cle);
      const version = i >= 0 ? choix[i].version : 0;
      if (version !== (g.lu || 0) && version !== rev) return refus("collegue", g.cle);
      const retirer = () => {
        const j = choix.findIndex((c) => c.cle === g.cle);
        if (j >= 0) choix.splice(j, 1);
      };
      if (g.geste === "oublier") {
        retirer();
        continue;
      }
      if (g.geste === "annuler") {
        retirer();
        const pub = publication();
        if (pub && pub.lignes[g.cle]) choix.push({ cle: g.cle, ...copie(pub.lignes[g.cle]), version: rev, modifie_par: userId, le });
        continue;
      }
      const t = g.prestation ? tarif(g.prestation) : null;
      const prix = t && t.prix_vente !== null && t.prix_vente !== undefined ? Number(t.prix_vente) : null;
      let montant = null;
      if (g.mode === "gestion") {
        if (!t) return refus("tarif_absent", g.cle);
        if (!t.actif) return refus("tarif_inactif", g.cle);
        if (!prix) return refus("tarif_sans_prix", g.cle);
        if (!Number.isInteger(prix)) return refus("tarif_centimes", g.cle);
        if (g.attendu !== prix) return refus("tarif_bouge", g.cle);
        montant = prix;
      } else if (g.mode === "autre") {
        montant = g.montant;
        if (!Number.isInteger(montant) || montant <= 0 || montant > 10000000) return refus("montant", g.cle);
      } else if (!["demande", "masque"].includes(g.mode)) return refus("demande");
      retirer();
      choix.push({ cle: g.cle, mode: g.mode, montant, about: g.mode === "autre" && g.about === true, prestation: g.prestation || null, vu_gestion: prix, vu_actif: t ? t.actif !== false : g.prestation ? false : null, version: rev, modifie_par: userId, le });
    }
    p.choix = choix;
    p.rev = rev;
    return rendre(revDepart);
  }
  if (action === "reecrire") {
    const phrases = copie(p.phrases);
    const rev = p.rev + 1;
    for (const g of args.p_phrases) {
      const i = phrases.findIndex((f) => f.id === g.id);
      const version = i >= 0 ? phrases[i].version : 0;
      if (version !== (g.lu || 0) && version !== rev) return refus("collegue", g.id);
      if (i >= 0) phrases.splice(i, 1);
      const texte = String(g.texte || "").trim();
      if (texte.length > 1000) return refus("phrase_longue", g.id);
      if (texte && texte !== String(g.source || "").trim()) phrases.push({ id: g.id, texte, source: g.source, version: rev, modifie_par: userId, le });
    }
    p.phrases = phrases;
    p.rev = rev;
    return rendre(revDepart);
  }
  if (action === "revenir") {
    if (args.p_rev !== p.rev) return refus("collegue");
    const pub = args.p_publication ? p.publications.find((x) => x.id === args.p_publication) : null;
    if (args.p_publication && !pub) return refus("publication");
    const rev = p.rev + 1;
    p.choix = Object.entries((pub && pub.lignes) || {}).map(([cle, l]) => {
      const t = l.prestation ? tarif(l.prestation) : null;
      const prix = t && t.prix_vente !== null ? Number(t.prix_vente) : null;
      // Ce que la personne avait vu à la publication reste : un tarif qui a bougé depuis se signale encore.
      const mode = l.mode === "gestion" && (!t || t.actif === false || prix !== l.montant) ? "autre" : l.mode;
      return { ...copie(l), cle, mode, version: rev, modifie_par: userId, le };
    });
    p.phrases = Object.entries((pub && pub.phrases) || {}).map(([id, f]) => ({ id, ...f, version: rev, modifie_par: userId, le }));
    p.rev = rev;
    return rendre(revDepart);
  }
  if (action === "publier") {
    if (p.publications.some((x) => x.demande === args.p_demande)) return rendre(revDepart);
    if (args.p_rev !== p.rev || (args.p_publication || null) !== (p.publication_id || null)) return refus("collegue");
    const avant = publication() || { lignes: {}, phrases: {} };
    for (const c of p.choix) {
      if (c.mode !== "gestion" || meme(avant.lignes[c.cle], c)) continue;
      const t = tarif(c.prestation);
      if (!t) return refus("tarif_absent", c.cle);
      if (t.actif === false) return refus("tarif_inactif", c.cle);
      if (Number(t.prix_vente) !== c.montant) return refus("tarif_bouge", c.cle);
    }
    const textes = {};
    for (const id of args.p_phrases || []) {
      const f = p.phrases.find((x) => x.id === id);
      if (!f) return refus("phrase", id);
      textes[id] = { texte: f.texte, source: f.source };
    }
    const lignes = Object.fromEntries(p.choix.map((c) => [c.cle, { mode: c.mode, montant: c.montant, about: c.about, prestation: c.prestation, vu_gestion: c.vu_gestion, vu_actif: c.vu_actif }]));
    const changements = [...new Set([...Object.keys(avant.lignes), ...Object.keys(lignes)])].sort().filter((k) => !meme(avant.lignes[k], lignes[k])).map((k) => ({ cle: k, avant: montreDe(avant.lignes[k]), apres: montreDe(lignes[k]) }));
    for (const id of new Set([...Object.keys(textes), ...Object.keys(avant.phrases)])) if (JSON.stringify(textes[id]) !== JSON.stringify(avant.phrases[id])) changements.push({ phrase: id });
    if (!changements.length) return refus("rien");
    const pub = { id: uid(), demande: args.p_demande, publie_le: le, demande_le: le, publie_par: userId, lignes, phrases: textes, changements };
    p.publications.push(pub);
    p.publication_id = pub.id;
    p.rev += 1;
    return rendre(revDepart);
  }
  if (action === "reconstruire") {
    const pub = publication();
    if (!pub) return refus("publication");
    if (maintenant - Date.parse(pub.demande_le) < 120000) return refus("trop_tot");
    pub.demande_le = le;
    return rendre(revDepart);
  }
  return refus("demande");
}
