// Liste « reste à faire » sur l'accueil d'une organisation neuve (lot L17, migration 176). Elle remplace le bandeau « réglages pas
// terminés » : chaque étape mène à son écran, les étapes humaines (taxes, numérotation) se confirment ici. Seul l'administrateur de
// l'organisation la voit et peut la masquer ; elle disparaît d'elle-même quand la base passe l'organisation « prête ».
// Sans la migration, en démo, pour les autres comptes ou une fois prête : le bandeau d'avant, tel quel, si des réglages manquent.
import { etat, reglages, estAdmin, estSuperAdmin, entiteActive, moduleActif, organisation } from "../etat.mjs";
import { reglagesIncomplets } from "../defauts.mjs";
import { CONFIG } from "../config.mjs";
import { h, toast, confirmer } from "../ui.mjs";
import { tr, N_, pluriel } from "../i18n.mjs";
import { listeAccueil, listeVisible, messagePret, definition } from "../mise-en-route-calc.mjs";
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
async function appeler(fonction, params, { delai = 4000 } = {}) {
  const t = jeton();
  if (!t) throw new Error("session");
  const rep = await fetch(`${CONFIG.SUPABASE_URL}/rest/v1/rpc/${fonction}`, {
    method: "POST",
    headers: { apikey: CONFIG.SUPABASE_ANON_KEY, Authorization: `Bearer ${t}`, "Content-Type": "application/json" },
    body: JSON.stringify(params || {}),
    // Base lente ou muette : une lecture abandonne au bout de 4 s, l'accueil garde le bandeau d'avant (R381-07). Une écriture attend plus.
    signal: typeof AbortSignal !== "undefined" && AbortSignal.timeout ? AbortSignal.timeout(delai) : undefined,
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

// Organisation prête et message fermé : gardé sur cet appareil pour ne plus interroger la base à chaque accueil (R381-07).
const CLE_FINIE = (org) => `gestion-mise-en-route-finie:${org}`;
const finie = (org) => { try { return localStorage.getItem(CLE_FINIE(org)) === "1"; } catch { return false; } };
const noterFinie = (org) => { try { localStorage.setItem(CLE_FINIE(org), "1"); } catch { /* stockage refusé : on relira la base */ } };

// Les deux emplacements de l'accueil : `haut` au-dessus du titre (bandeau, liste masquée), `bas` sous le titre (liste, message « prête »).
// Les emplacements de chaque accueil dessiné (il peut l'être plusieurs fois de suite).
const ZONES = new WeakMap();
// Après un geste, l'écran n'est pas redessiné en entier : le focus revient à la ligne touchée et une zone qui reste en place, hors des
// emplacements remplis, annonce le résultat (R381-09). `deplie` garde ouvertes au téléphone les étapes faites que la personne a dépliées.
let apresGeste = null;
let deplie = false;
function annoncer(texte) {
  let zone = document.getElementById("annonces-mise-en-route");
  if (!zone) {
    zone = h("div", { id: "annonces-mise-en-route", class: "visuellement-cache", role: "status", "aria-live": "polite" });
    document.body.append(zone);
  }
  zone.textContent = "";
  setTimeout(() => (zone.textContent = texte), 50);
}
function rendreFocus() {
  if (!apresGeste) return;
  const { etape } = apresGeste;
  apresGeste = null;
  const ligne = etape && document.querySelector(`.mise-en-route [data-etape="${etape}"]`);
  // Le bouton de la ligne d'abord (« C'est réglé » après une annulation, « Annuler » après une coche), sinon son lien.
  const cible = (ligne && (ligne.querySelector("button") || ligne.querySelector("a")))
    || document.querySelector(".mise-en-route-masquee button") || document.getElementById("titre-mise-en-route");
  // Message fermé ou liste masquée sans ligne à suivre : le titre de la page reçoit le focus.
  const titre = !cible && document.querySelector("main h1");
  if (titre && !titre.hasAttribute("tabindex")) titre.setAttribute("tabindex", "-1");
  (cible || titre)?.focus();
}
const nomEtape = (etape) => { const d = definition(etape); return d ? tr(d.libelle) : ""; };
async function cocher(etape, entite, fait, bouton) {
  bouton.disabled = true;
  try {
    await appeler("cocher_mise_en_route", { p_etape: etape, p_entite: entite, p_fait: fait }, { delai: 15000 });
    apresGeste = { etape: ["taxes", "numerotation"].includes(etape) ? etape : null };
    annoncer(etape === "liste_masquee" ? (fait ? tr("Liste de mise en route masquée.") : tr("Liste de mise en route affichée."))
      : etape === "pret_vu" ? tr("Message fermé.")
      : fait ? tr("{etape} : fait.", { etape: nomEtape(etape) }) : tr("{etape} : à faire.", { etape: nomEtape(etape) }));
    // L'accueil a pu être redessiné pendant l'appel ou la confirmation : on remplit les emplacements affichés, sinon on le redessine.
    const affichees = [...document.querySelectorAll(".mise-en-route-bas")].map((x) => ZONES.get(x)).filter(Boolean);
    if (affichees.length) await Promise.all(affichees.map(remplir));
    else window.dispatchEvent(new HashChangeEvent("hashchange"));
  } catch (err) {
    bouton.disabled = false;
    toast(tr("Enregistrement impossible : {message}", { message: err.message }), true);
  }
}

function ligneEtape(l) {
  const nom = tr(l.libelle);
  const etatTexte = l.fait ? tr("Fait") : l.obligatoire ? tr("À faire") : tr("Facultatif");
  const action = l.humaine
    ? l.fait
      ? h("button", { class: "lien", type: "button", "aria-label": tr("Annuler : {etape}", { etape: nom }), onclick: (e) => cocher(l.etape, l.entite_id, false, e.currentTarget) }, tr("Annuler"))
      : h("span", { class: "entete-actions" },
          h("a", { class: "bouton secondaire petit", href: l.lien, "aria-label": tr("Ouvrir : {etape}", { etape: nom }) }, tr("Ouvrir")),
          h("button", { class: "principal petit", type: "button", "aria-label": tr("C'est réglé : {etape}", { etape: nom }), onclick: (e) => cocher(l.etape, l.entite_id, true, e.currentTarget) }, tr("C'est réglé")))
    : l.fait || !l.lien
      ? null
      : h("a", { class: "bouton secondaire petit", href: l.lien, "aria-label": tr("Ouvrir : {etape}", { etape: nom }) }, tr("Ouvrir"));
  return h(
    "li",
    { class: l.fait ? "etape fait" : "etape", "data-etape": l.etape },
    h("span", { class: "etape-etat" }, etatTexte),
    h("div", { class: "etape-texte" }, h("strong", null, nom), h("span", null, tr(l.aide))),
    action
  );
}

// Ce que montre l'accueil d'après l'état lu dans la base : { haut, bas }.
function rendu(acc) {
  // Liste masquée avant d'être prête : une ligne pour la retrouver, toujours (l'administrateur peut revenir sur son geste).
  if (!acc.pret && acc.masquee) {
    return { haut: h("p", { class: "bandeau-info mise-en-route-masquee", role: "status" },
      pluriel(acc.restantes, N_("Mise en route masquée : il reste {n} étape obligatoire. "), N_("Mise en route masquée : il reste {n} étapes obligatoires. ")),
      h("button", { class: "lien", type: "button", onclick: (e) => cocher("liste_masquee", null, false, e.currentTarget) }, tr("Afficher la liste"))), bas: null };
  }
  if (messagePret(acc)) {
    return { haut: bandeauReglages(), bas: h("section", { class: "mise-en-route", "aria-labelledby": "titre-mise-en-route" },
      h("h2", { id: "titre-mise-en-route", tabindex: "-1" }, tr("Votre agence est prête")),
      h("p", { class: "sous" }, tr("Les étapes obligatoires sont faites. Vous pouvez travailler sur vos vrais dossiers.")),
      h("p", { class: "entete-actions" },
        h("a", { class: "bouton principal", href: "#/dossiers/nouveau" }, tr("Nouveau dossier")),
        h("button", { class: "secondaire", type: "button", onclick: (e) => cocher("pret_vu", null, true, e.currentTarget) }, tr("Fermer")))) };
  }
  if (!listeVisible(acc)) return { haut: bandeauReglages(), bas: null };
  const liste = h("ul", { class: "etapes" }, acc.etapes.map(ligneEtape));
  const section = h(
    "section",
    { class: "mise-en-route", "aria-labelledby": "titre-mise-en-route" },
    h("h2", { id: "titre-mise-en-route", tabindex: "-1" }, tr("Mise en route"),
      h("span", { class: "tag", "aria-label": tr("{faites} étapes obligatoires faites sur {total}", { faites: acc.obligatoiresFaites, total: acc.obligatoiresTotal }) }, `${acc.obligatoiresFaites}/${acc.obligatoiresTotal}`)),
    h("p", { class: "sous" }, acc.restantesIci
      ? pluriel(acc.restantesIci, N_("Il reste {n} étape obligatoire avant de travailler."), N_("Il reste {n} étapes obligatoires avant de travailler."))
      : tr("Les étapes obligatoires d'ici sont faites.")),
    liste,
    acc.autresEntreprises ? h("p", { class: "sous" }, pluriel(acc.autresEntreprises, N_("{n} étape reste à faire dans une autre entreprise : changez d'entreprise pour la voir."), N_("{n} étapes restent à faire dans les autres entreprises : changez d'entreprise pour les voir."))) : null,
    // Masquer : seulement quand plus rien ne se confirme dans la liste seule, et après confirmation (réversible par « Afficher la liste »).
    acc.humainesRestantes ? null : h("p", { class: "plus" }, h("button", { class: "secondaire petit", type: "button", onclick: async (e) => {
      const bouton = e.currentTarget;
      if (await confirmer(tr("Masquer la liste de mise en route ? Une ligne sur l'accueil permet de la réafficher."), tr("Masquer la liste"))) cocher("liste_masquee", null, true, bouton);
    } }, tr("Masquer la liste")))
  );
  return { haut: null, bas: section, liste };
}

// Lit l'état dans la base et remplit les deux emplacements. En cas d'échec (migration absente, réseau, délai) : le bandeau d'avant.
// Dernier état lu, par organisation, pour cette page : une lecture lente ou coupée (retour d'un autre écran sur un réseau faible)
// réaffiche cet état au lieu de faire disparaître la liste.
const derniers = new Map();
async function remplir(z) {
  const org = organisation().id;
  let r;
  try {
    let lignes;
    try {
      lignes = await appeler("etat_mise_en_route", { p_org: org });
      derniers.set(org, lignes);
    } catch (err) {
      if (!derniers.has(org)) throw err;
      lignes = derniers.get(org);
    }
    const acc = listeAccueil(Array.isArray(lignes) ? lignes : [], { entiteId: etat.entiteId, partenaires: moduleActif("partenaires"), site: moduleActif("demandes_site") });
    if (acc.pret && acc.pretVu) noterFinie(org);
    r = rendu(acc);
  } catch {
    r = { haut: bandeauReglages(), bas: null };
  }
  z.haut.replaceChildren(...(r.haut ? [r.haut] : []));
  z.bas.replaceChildren(...(r.bas ? [r.bas] : []));
  // Au téléphone, les étapes faites se replient, sauf si la personne les a dépliées (elles le restent après un geste).
  // Un geste vient d'avoir lieu : la ligne touchée reste visible pour recevoir le focus.
  if (apresGeste) deplie = true;
  if (r.liste && !deplie) {
    resumerEtapes(r.liste);
    const voir = r.liste.previousElementSibling;
    if (voir && voir.classList.contains("etapes-voir")) voir.addEventListener("click", () => (deplie = !r.liste.classList.contains("etapes-resumees")));
  }
  rendreFocus();
}

// L'accueil reçoit tout de suite ses deux emplacements et ne s'attarde jamais sur la base (R381-07) :
// démo, autres comptes, organisation finie sur cet appareil : le bandeau d'avant, sans appel. Sinon, la base remplit les emplacements.
export function zonesMiseEnRoute() {
  // Sans appel à la base, l'accueil d'avant à l'identique : le bandeau seul, sans emplacement ajouté.
  if (!etat.store || etat.store.mode !== "supabase" || !estSuperAdmin() || !organisation() || finie(organisation().id)) return { haut: bandeauReglages(), bas: null };
  const haut = h("div", { class: "mise-en-route-haut" });
  const bas = h("div", { class: "mise-en-route-bas" });
  const z = { haut, bas };
  ZONES.set(haut, z);
  ZONES.set(bas, z);
  remplir(z);
  return z;
}
