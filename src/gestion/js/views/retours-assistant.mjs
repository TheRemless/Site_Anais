// « Assistant » (#/retours/assistant), à côté de la Boîte : les problèmes de l'Assistant notés par la base (migration 290), pour l'éditeur seul.
// Un problème : ce que la personne a dit, ce que l'Assistant a compris, la carte telle qu'elle était, son état, la cause, la PR. La correction
// se fait hors de l'outil (docs/gestion/assistant-incidents.md) : rien ne part d'ici vers le dépôt, qui est public.
import { etat } from "../etat.mjs";
import { h, vider, toast, confirmer } from "../ui.mjs";
import { tr } from "../i18n.mjs";
import { vide } from "./commun.mjs";
import { quand } from "./retours.mjs";
import { ETATS_INCIDENT, ETATS_MODIFIABLES, LIBELLE_ETAT, LIBELLE_SOURCE, LIBELLE_GENRE, PR_VALIDE, compter, parEtat, lignesCarte, commandeEnquete } from "../incidents-calc.mjs";

const ERREURS = { pr_invalide: () => tr("Le lien de la PR n'est pas reconnu (https://…/pull/12)."), cause_trop_longue: () => tr("La cause est trop longue."), introuvable: () => tr("Ce problème n'existe plus."), droit: () => tr("Ce compte n'a pas le droit de le faire.") };
const STATUT_CARTE = { proposee: () => tr("proposée"), validee: () => tr("validée"), ecartee: () => tr("écartée") };
const mobile = () => !matchMedia("(min-width: 900px)").matches;

// Les problèmes lus une fois pour le compteur des onglets et pour l'écran : null (illisible ou démo sans méthode) ou une liste.
export async function lireIncidents() {
  if (!etat.store.incidentsAssistant) return null;
  return etat.store.incidentsAssistant().catch(() => null);
}

export async function vueIncidents(deja = undefined) {
  const racine = h("div", { class: "rt-page rt-boite rt-incidents" });
  const V = { filtre: "nouveau", sel: null, vu: false };
  let lignes = [];
  const trouver = (id) => lignes.find((x) => x.id === id) || null;

  async function charger(lues = undefined) {
    const l = lues === undefined ? await lireIncidents() : lues;
    if (l && l.absente) return vider(racine).append(vide(tr("Pas encore activé"), tr("La base n'a pas encore le carnet des problèmes de l'Assistant (migration 290).")));
    if (!Array.isArray(l)) {
      vider(racine).append(h("p", { class: "erreur-form", role: "alert" }, tr("Impossible de lire les problèmes pour l'instant.")), h("button", { class: "secondaire", type: "button", onclick: () => charger() }, tr("Réessayer")));
      return;
    }
    lignes = l;
    rendre();
  }

  async function noter(x, patch, message) {
    const r = await etat.store.incidentAssistantNoter(x.id, patch).catch(() => null);
    if (!r || !r.ok) {
      toast((r && ERREURS[r.erreur] && ERREURS[r.erreur]()) || tr("Pas enregistré. Réessayez dans un instant."), true);
      return false;
    }
    if (patch.etat) V.filtre = patch.etat;
    toast(message);
    await charger();
    majCompteur();
    return true;
  }
  async function supprimer(x) {
    if (!(await confirmer(tr("Supprimer ce problème ? La discussion reste, seule la note disparaît."), tr("Supprimer"), true))) return;
    const r = await etat.store.incidentAssistantSupprimer(x.id).catch(() => null);
    if (!r || !r.ok) return toast(tr("Pas supprimé. Réessayez dans un instant."), true);
    V.sel = null;
    toast(tr("Problème supprimé"));
    await charger();
    majCompteur();
  }
  // Le compteur de l'onglet suit sans recharger la page.
  function majCompteur() {
    const a = document.querySelector('.rt-onglets a[href="#/retours/assistant"]');
    if (!a) return;
    const n = compter(lignes, "nouveau");
    const puce = a.querySelector(".n");
    if (!n) return void (puce && puce.remove());
    if (puce) puce.textContent = String(n);
    else a.append(h("span", { class: "n" }, String(n)));
  }
  async function copierCommande(x) {
    const texte = commandeEnquete(x.id);
    try {
      await navigator.clipboard.writeText(texte);
      toast(tr("Copié : collez-la dans la session de correction"));
    } catch {
      toast(texte);
    }
  }

  const carteHtml = (c) =>
    h("div", { class: "rt-inc-carte" },
      h("p", null, h("strong", null, tr(LIBELLE_GENRE[c.genre] || c.genre)), `, ${(STATUT_CARTE[c.statut] || (() => c.statut))()}`, c.titre ? h("span", null, ` : ${c.titre}`) : null),
      lignesCarte(c).length ? h("ul", null, lignesCarte(c).map((l) => h("li", null, l))) : null,
      (c.avertissements || []).length ? h("p", { class: "rt-doux" }, `${tr("Avertissements")} : ${c.avertissements.join(", ")}`) : null);

  function detail(x) {
    const etats = h("div", { class: "rt-etats", role: "group", "aria-label": tr("État") }, ETATS_MODIFIABLES.map((v) => h("button", { type: "button", "aria-pressed": String(x.etat === v), onclick: () => x.etat !== v && noter(x, { etat: v, ...saisie() }, tr("État changé")) }, tr(LIBELLE_ETAT[v]))));
    const cause = h("textarea", { name: "cause", rows: "3", maxlength: "2000", "aria-label": tr("Cause présumée"), placeholder: tr("Cause présumée : le code ou la consigne en cause") });
    cause.value = x.cause || "";
    const pr = h("input", { name: "pr", type: "url", inputmode: "url", maxlength: "200", "aria-label": tr("Lien de la PR"), placeholder: tr("Lien de la PR (…/pull/12)") });
    pr.value = x.pr || "";
    const err = h("p", { class: "rt-erreur", role: "alert" });
    // Ce qui est tapé et pas encore enregistré part avec le changement d'état : l'écran se redessine.
    const saisie = () => ({ cause: cause.value.trim(), ...(!pr.value.trim() || PR_VALIDE.test(pr.value.trim()) ? { pr: pr.value.trim() } : {}) });
    const autres = (x.signaux || []).filter((s) => s.message && s.message !== x.message);
    return h("div", { class: "rt-detail-j" },
      h("p", { class: "rt-meta" }, h("span", { class: "rt-grav" }, tr(LIBELLE_SOURCE[x.source] || x.source)), h("span", null, [x.auteur ? `${tr("de")} ${x.auteur}` : null, x.entreprise || null].filter(Boolean).join(", "), ", ", h("span", { class: "num" }, quand(x.cree_le)))),
      etats,
      x.etat === "verifie" ? h("p", { class: "rt-ticket" }, tr("Vérifié par le banc de rejeu, cas {cas}", { cas: x.cas })) : null,
      h("button", { type: "button", class: "principal rt-large", onclick: () => copierCommande(x) }, tr("Copier la demande de correction")),
      h("h3", null, tr("Ce que la personne a dit")),
      x.message ? h("blockquote", null, h("p", null, x.message)) : h("p", { class: "rt-doux" }, tr("Aucun message : la carte a été écartée sans un mot.")),
      autres.length ? h("ol", { class: "rt-etapes" }, autres.map((s) => h("li", null, h("span", { class: "num" }, quand(s.le)), s.message))) : null,
      x.constat ? [h("h3", null, tr("Ce que l'Assistant a compris")), h("p", null, x.constat)] : null,
      h("h3", null, (x.cartes || []).length > 1 ? tr("Les cartes") : tr("La carte")),
      (x.cartes || []).length ? x.cartes.map(carteHtml) : h("p", { class: "rt-doux" }, tr("Aucune carte : c'est une réponse qui est contestée.")),
      x.entite_id === etat.entiteId ? h("p", null, h("a", { class: "rt-inc-lien", href: `#/agent/${x.conversation_id}` }, tr("Ouvrir la discussion"))) : null,
      h("form", { class: "rt-reponse rt-inc-suivi", novalidate: "", onsubmit: (e) => {
        e.preventDefault();
        const lien = pr.value.trim();
        err.textContent = lien && !PR_VALIDE.test(lien) ? ERREURS.pr_invalide() : "";
        if (err.textContent) return pr.focus();
        noter(x, { cause: cause.value.trim(), pr: lien }, tr("Enregistré"));
      } }, h("h3", null, tr("Correction")), h("label", { class: "rt-f" }, h("span", null, tr("Cause présumée")), cause), h("label", { class: "rt-f" }, h("span", null, tr("Lien de la PR")), pr), h("button", { type: "submit", class: "secondaire" }, tr("Enregistrer")), err),
      h("button", { type: "button", class: "lien lien-danger", onclick: () => supprimer(x) }, tr("Supprimer ce problème")));
  }

  function rendre() {
    // Première vue : sans rien de nouveau, la liste s'ouvre sur ce qui est en analyse.
    if (!V.vu && V.filtre === "nouveau" && !compter(lignes, "nouveau") && compter(lignes, "analyse")) V.filtre = "analyse";
    V.vu = true;
    const l = parEtat(lignes, V.filtre);
    const sel = trouver(V.sel) && trouver(V.sel).etat === V.filtre ? trouver(V.sel) : null;
    vider(racine);
    const filtres = h("div", { class: "rt-filtres", role: "group", "aria-label": tr("État") }, ETATS_INCIDENT.map(([v, nom]) => h("button", { type: "button", "aria-pressed": String(V.filtre === v), onclick: () => ((V.filtre = v), (V.sel = null), rendre()) }, tr(nom), h("span", { class: "n" }, String(compter(lignes, v))))));
    const titre = (x) => x.constat || x.message || tr(LIBELLE_SOURCE[x.source] || x.source);
    if (mobile() && sel) {
      racine.append(h("button", { type: "button", class: "secondaire mini rt-inc-retour", onclick: () => ((V.sel = null), rendre()) }, tr("Tous les problèmes")), h("h2", { class: "rt-inc-titre" }, titre(sel)), detail(sel));
      return;
    }
    const ul = l.length
      ? h("ul", { class: "boite rt-l" }, l.map((x) => h("li", null, h("button", { type: "button", "aria-current": String(x.id === V.sel), onclick: () => ((V.sel = x.id), rendre(), mobile() && window.scrollTo(0, 0)) },
          h("span", { class: "rt-grav" }, tr(LIBELLE_GENRE[((x.cartes || [])[0] || {}).genre] || "Réponse")),
          h("span", { class: "rt-l-t" }, h("strong", { class: "rt-inc-extrait" }, titre(x)), h("small", null, [x.entreprise, tr(LIBELLE_SOURCE[x.source] || x.source)].filter(Boolean).join(", "))),
          h("span", { class: "rt-l-d" }, h("span", { class: "num" }, quand(x.maj_le)))))))
      : vide(V.filtre === "nouveau" ? tr("Aucun nouveau problème") : tr("Rien ici"), V.filtre === "nouveau" ? tr("Les cartes écartées ou contestées arriveront ici.") : "");
    const panneau = sel ? h("aside", { class: "rt-panneau" }, h("h2", { class: "rt-inc-titre" }, titre(sel)), detail(sel))
      // Sur le téléphone, la liste seule : un panneau vide dessous ne sert à rien.
      : mobile() ? null : h("aside", { class: "rt-panneau rt-panneau-vide" }, h("p", { class: "rt-doux" }, tr("Choisissez un problème")));
    racine.append(filtres, h("div", { class: "rt-deux-colonnes" }, ul, panneau));
  }
  await charger(deja);
  return racine;
}
