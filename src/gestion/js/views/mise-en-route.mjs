// Liste « reste à faire » sur l'accueil d'une organisation neuve (lot L17, migration 176). Elle remplace le bandeau « réglages pas
// terminés » : chaque étape mène à son écran, les étapes humaines (taxes, numérotation) se confirment ici. Seul l'administrateur de
// l'organisation la voit et peut la masquer ; elle disparaît d'elle-même quand la base passe l'organisation « prête ».
// Sans la migration, en démo, pour les autres comptes ou une fois prête : le bandeau d'avant, tel quel, si des réglages manquent.
import { etat, reglages, estAdmin, estSuperAdmin, entiteActive, moduleActif, organisation } from "../etat.mjs";
import { reglagesIncomplets } from "../defauts.mjs";
import { CONFIG } from "../config.mjs";
import { h, toast, confirmer } from "../ui.mjs";
import { tr, N_, pluriel } from "../i18n.mjs";
import { listeAccueil, listeVisible, messagePret } from "../mise-en-route-calc.mjs";
import { resumerEtapes } from "./commun.mjs";

// Appel d'une fonction de la base avec la session ouverte. Le magasin (store-supabase.mjs) n'a pas d'appel générique et appartient à
// d'autres travaux en cours : le jeton est relu là où la bibliothèque le garde, jamais rafraîchi ici. À reprendre dans le magasin plus tard.
// Jeton absent ou expiré : null, l'accueil retombe sur le bandeau d'avant.
function jeton() {
  try {
    const cle = `sb-${new URL(CONFIG.SUPABASE_URL).hostname.split(".")[0]}-auth-token`;
    const s = JSON.parse(localStorage.getItem(cle) || "null");
    const t = s && (s.access_token ? s : s.currentSession);
    if (!t || !t.access_token || (t.expires_at && t.expires_at * 1000 < Date.now() + 10000)) return null;
    return t.access_token;
  } catch {
    return null;
  }
}
async function appeler(fonction, params) {
  const t = jeton();
  if (!t) throw new Error("session");
  const rep = await fetch(`${CONFIG.SUPABASE_URL}/rest/v1/rpc/${fonction}`, {
    method: "POST",
    headers: { apikey: CONFIG.SUPABASE_ANON_KEY, Authorization: `Bearer ${t}`, "Content-Type": "application/json" },
    body: JSON.stringify(params || {}),
  });
  const corps = rep.status === 204 ? null : await rep.json().catch(() => null);
  if (!rep.ok) throw new Error((corps && corps.message) || `HTTP ${rep.status}`);
  return corps;
}

// Le bandeau d'avant la liste : ce qui manque dans les réglages de l'entreprise active.
export function bandeauReglages() {
  const manque = reglagesIncomplets(reglages());
  if (!manque.length) return null;
  return h("div", { class: "bandeau-info", role: "status" }, tr("Les réglages de {nom} ne sont pas terminés : il manque {liste}. ", { nom: entiteActive().nom, liste: manque.map((x) => tr(x)).join(", ") }), estAdmin() ? h("a", { href: "#/reglages" }, tr("Les compléter")) : tr("Prévenez l'administratrice."));
}

const rafraichir = () => window.dispatchEvent(new HashChangeEvent("hashchange"));
async function cocher(etape, entite, fait, bouton) {
  bouton.disabled = true;
  try {
    await appeler("cocher_mise_en_route", { p_etape: etape, p_entite: entite, p_fait: fait });
    rafraichir();
  } catch (err) {
    bouton.disabled = false;
    toast(tr("Enregistrement impossible : {message}", { message: err.message }), true);
  }
}

function ligneEtape(l) {
  const etatTexte = l.fait ? tr("Fait") : l.obligatoire ? tr("À faire") : tr("Facultatif");
  const action = l.humaine
    ? l.fait
      ? h("button", { class: "lien", type: "button", onclick: (e) => cocher(l.etape, l.entite_id, false, e.currentTarget) }, tr("Annuler"))
      : h("span", { class: "entete-actions" },
          h("a", { class: "bouton secondaire petit", href: l.lien }, tr("Ouvrir")),
          h("button", { class: "principal petit", type: "button", onclick: (e) => cocher(l.etape, l.entite_id, true, e.currentTarget) }, tr("C'est réglé")))
    : l.fait || !l.lien
      ? null
      : h("a", { class: "bouton secondaire petit", href: l.lien }, tr("Ouvrir"));
  return h(
    "li",
    { class: l.fait ? "etape fait" : "etape", "data-etape": l.etape },
    h("span", { class: "etape-etat" }, etatTexte),
    h("div", { class: "etape-texte" }, h("strong", null, tr(l.libelle)), h("span", null, tr(l.aide))),
    action
  );
}

// La section de l'accueil, ou le bandeau d'avant, ou rien.
export async function sectionMiseEnRoute() {
  if (!etat.store || etat.store.mode !== "supabase" || !estSuperAdmin() || !organisation()) return bandeauReglages();
  let lignes;
  try {
    lignes = await appeler("etat_mise_en_route", { p_org: organisation().id });
  } catch {
    // Migration 176 pas appliquée, réseau coupé, session à rafraîchir : rien ne casse, le bandeau d'avant.
    return bandeauReglages();
  }
  const acc = listeAccueil(Array.isArray(lignes) ? lignes : [], { entiteId: etat.entiteId, partenaires: moduleActif("partenaires"), site: moduleActif("demandes_site") });
  // Liste masquée avant d'être prête : une ligne pour la retrouver, toujours (l'administrateur peut revenir sur son geste).
  if (!acc.pret && acc.masquee) {
    return h("p", { class: "bandeau-info mise-en-route-masquee", role: "status" },
      pluriel(acc.restantes, N_("Mise en route masquée : il reste {n} étape obligatoire. "), N_("Mise en route masquée : il reste {n} étapes obligatoires. ")),
      h("button", { class: "lien", type: "button", onclick: (e) => cocher("liste_masquee", null, false, e.currentTarget) }, tr("Afficher la liste")));
  }
  if (messagePret(acc)) {
    return h("section", { class: "mise-en-route", "aria-labelledby": "titre-mise-en-route" },
      h("h2", { id: "titre-mise-en-route" }, tr("Votre agence est prête")),
      h("p", { class: "sous" }, tr("Les étapes obligatoires sont faites. Vous pouvez travailler sur vos vrais dossiers.")),
      h("p", { class: "entete-actions" },
        h("a", { class: "bouton principal", href: "#/dossiers/nouveau" }, tr("Nouveau dossier")),
        h("button", { class: "secondaire", type: "button", onclick: (e) => cocher("pret_vu", null, true, e.currentTarget) }, tr("Fermer"))));
  }
  if (!listeVisible(acc)) return bandeauReglages();
  const liste = h("ul", { class: "etapes" }, acc.etapes.map(ligneEtape));
  const section = h(
    "section",
    { class: "mise-en-route", "aria-labelledby": "titre-mise-en-route" },
    h("h2", { id: "titre-mise-en-route" }, tr("Mise en route"), h("span", { class: "tag" }, `${acc.faites}/${acc.etapes.length}`)),
    h("p", { class: "sous" }, acc.restantes
      ? pluriel(acc.restantes, N_("Il reste {n} étape obligatoire avant de travailler."), N_("Il reste {n} étapes obligatoires avant de travailler."))
      : tr("Les étapes obligatoires sont faites.")),
    liste,
    acc.autresEntreprises ? h("p", { class: "sous" }, pluriel(acc.autresEntreprises, N_("{n} étape reste à faire dans une autre entreprise : changez d'entreprise pour la voir."), N_("{n} étapes restent à faire dans les autres entreprises : changez d'entreprise pour les voir."))) : null,
    // Masquer : seulement quand plus rien ne se confirme dans la liste seule, et après confirmation (réversible par « Afficher la liste »).
    acc.humainesRestantes ? null : h("p", { class: "plus" }, h("button", { class: "secondaire petit", type: "button", onclick: async (e) => {
      const bouton = e.currentTarget;
      if (await confirmer(tr("Masquer la liste de mise en route ? Une ligne sur l'accueil permet de la réafficher."), tr("Masquer la liste"))) cocher("liste_masquee", null, true, bouton);
    } }, tr("Masquer la liste")))
  );
  resumerEtapes(liste);
  return section;
}
