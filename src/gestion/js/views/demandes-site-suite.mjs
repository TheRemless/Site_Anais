// Demandes du site, D18 : ce qui s'ajoute sous une carte (qui a traité la demande et quand, ce que devient le dossier créé, le lieu qui manque).
// Chargé à la demande par views/demandes-site.mjs : l'accueil, qui montre ces demandes, n'en a pas besoin. Rien ne s'écrit ici : l'écran ne défait
// ni une confirmation ni un refus (voir demandes-site-suite-calc.mjs : ce que l'écran permet, et pourquoi).
import { etat, modeTaxi, modifier, peut, appliquerLignes } from "../etat.mjs";
import { h, icone, toast, confirmer, puces } from "../ui.mjs";
import { chargerListesCss } from "./listes-css.mjs";
import { tr, localeActive } from "../i18n.mjs";
import { STATUTS_DEMANDE, titreDemande, chiffresDemandes } from "../demandes-site-calc.mjs";
import { lieuRenseigne } from "../operations-calc.mjs";
import { avancementDossier, casDeLaDemande, traceTraitement, numeroAppel, lieuExigePourDemande, refusRouvrir } from "../demandes-site-suite-calc.mjs";

const RAISONS = { paiement: () => tr("paiement reçu"), voucher: () => tr("voucher envoyé"), devis: () => tr("devis envoyé") };

// « Refusée le mar. 3 déc., 14:05 par Anaïs » : le statut, quand, et par qui quand la base le dit et que le profil est connu.
function trace(d) {
  const t = traceTraitement(d);
  if (!t) return null;
  const quand = new Date(t.le).toLocaleString(localeActive(), { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const profil = t.par ? ((etat.brut && etat.brut.profils) || []).find((p) => p.user_id === t.par) : null;
  const nom = profil ? profil.nom || profil.email || "" : "";
  const statut = tr(STATUTS_DEMANDE[d.statut]);
  return h("p", { class: "aide dsite-trace" }, nom ? tr("{statut} le {quand} par {nom}", { statut, quand, nom }) : tr("{statut} le {quand}", { statut, quand }));
}

// « Appeler » : le même geste que sur Aujourd'hui et la fiche client (lien tel:, 44 px). Le numéro tapé sans indicatif (« à vérifier ») s'appelle tel qu'il est écrit.
function appeler(d) {
  const numero = numeroAppel(d);
  // Dans la ligne de la maquette : une icône de 44 px, le mot « Appeler » reste pour le lecteur d'écran.
  return numero ? h("p", { class: "dsite-joindre" }, h("a", { class: "bouton secondaire petit dsite-ico", href: `tel:${numero}`, "aria-label": tr("Appeler {nom}", { nom: d.nom || titreDemande(d) }), title: tr("Appeler") }, icone("telephone", 18), h("span", { class: "visuellement-cache" }, tr("Appeler")))) : null;
}

// Le lieu de pickup que le client n'a pas donné : sans lui, le voucher ne partira pas (D20). Dit dès la demande, pour le demander au client avant de confirmer.
export function lieuManquant(d) {
  if (d.statut !== "nouvelle" || lieuRenseigne(d.pickup) || !lieuExigePourDemande(d)) return null;
  return h("p", { class: "dsite-lieu-manque", role: "status" }, modeTaxi() ? tr("Pas de lieu de prise en charge : demandez-le au client, la confirmation de réservation ne partira pas sans lui.") : tr("Pas d'hôtel ni de lieu de pickup : demandez-le au client, le voucher ne partira pas sans lui."));
}

// Ce que dit une demande déjà traitée : où est le dossier créé et ce qui en a bougé, ou ce qu'une demande refusée ou classée permet.
function phrase(cas, dossier, reservations) {
  const ref = (dossier && dossier.ref) || "";
  const lien = dossier ? h("a", { class: "dsite-ouvrir", href: `#/dossier/${dossier.id}` }, tr("Ouvrir le dossier")) : null;
  if (cas === "confirmee_ouvert") return [h("p", { class: "aide" }, tr("Pour revenir sur cette confirmation, annulez ou corrigez le dossier {ref} depuis sa fiche. La demande reste « Confirmée ».", { ref })), lien];
  if (cas === "confirmee_avance") {
    const raisons = avancementDossier(dossier, reservations).raisons.map((k) => RAISONS[k]()).join(", ");
    return [h("p", { class: "aide" }, tr("Le dossier {ref} a déjà avancé ({raisons}). Il ne se défait pas depuis cet écran : corrigez-le depuis sa fiche.", { ref, raisons })), lien];
  }
  if (cas === "confirmee_annule") return [h("p", { class: "aide" }, tr("Le dossier {ref} est annulé. Remise en attente, la demande redevient à traiter et quitte ce dossier.", { ref })), lien];
  if (cas === "confirmee_absent") return [h("p", { class: "aide" }, tr("Le dossier créé par cette confirmation n'est plus disponible (supprimé, ou hors de vos droits). Remise en attente, la demande redevient à traiter.")), null];
  if (cas === "refusee") return [h("p", { class: "aide" }, tr("Si ce refus était une erreur, remettez la demande en attente : elle redevient à traiter.")), null];
  if (cas === "classee") return [h("p", { class: "aide" }, tr("Cette demande est classée sans réponse. Remise en attente, elle redevient à traiter.")), null];
  return [null, null];
}

// Les nœuds à poser sous la carte `d` (de l'entreprise ouverte).
export function suiteCarte(d) {
  chargerListesCss();
  const dossier = d.dossier_id ? ((etat.db && etat.db.dossiers) || []).find((x) => x.id === d.dossier_id) || null : null;
  const reservations = (etat.db && etat.db.reservations) || [];
  const cas = casDeLaDemande(d, { dossier, reservations });
  return [appeler(d), lieuManquant(d), trace(d), ...(cas ? phrase(cas, dossier, reservations) : []), boutonRouvrir(d, dossier)].filter(Boolean);
}

// D18 (b) : « Remettre en attente » (maquette, demande traitée). La base relit la demande et son dossier sous verrou (migration 280) ; l'écran ne
// montre le bouton que si la même règle le permet. Confirmé avant d'écrire, rien ne part au client.
const REFUS_ROUVRIR = {
  deja: () => tr("Cette demande est déjà à traiter."),
  dossier_actif: () => tr("Son dossier existe encore : annulez-le ou corrigez-le depuis sa fiche."),
  corbeille: () => tr("Son dossier est dans la corbeille : rétablissez-le, ou supprimez-le définitivement, avant de remettre la demande en attente."),
  droit: () => tr("Votre rôle ne permet pas ce geste."),
};
function boutonRouvrir(d, dossier) {
  if (!etat.store.demandeSiteRouvrir || refusRouvrir(d, { ecrit: peut("dossiers.ecrire"), dossier })) return null;
  return h("div", { class: "dsite-actions" }, h("button", { class: "secondaire petit", type: "button", onclick: (e) => rouvrir(d, e.currentTarget) }, tr("Remettre en attente")));
}
async function rouvrir(d, bouton) {
  // Grisé dès le toucher : un double toucher n'ouvre pas deux confirmations.
  if (bouton.disabled) return;
  bouton.disabled = true;
  if (!(await confirmer(tr("Remettre cette demande en attente ? Elle redevient à traiter, dans la liste et les chiffres. Rien n'est envoyé au client."), tr("Remettre en attente")))) return void (bouton.disabled = false);
  let x;
  try {
    x = (await appliquerLignes(async () => {
      const r = await etat.store.demandeSiteRouvrir(d.id);
      return { resultat: r, lignes: r && r.demande ? { demandes_site: [r.demande] } : {} };
    })).resultat;
  } catch (err) {
    bouton.disabled = false;
    return void toast(tr("La demande n'a pas pu être remise en attente : {message}", { message: err.message }), true);
  }
  if (!x) return void ((bouton.disabled = false), toast(tr("La base n'est pas à jour pour ce geste : la mise en ligne n'est pas terminée."), true));
  if (!x.ok) return void ((bouton.disabled = false), toast((REFUS_ROUVRIR[x.motif] || (() => tr("Cette demande ne peut pas être remise en attente.")))(), true), window.dispatchEvent(new HashChangeEvent("hashchange")));
  toast(tr("Demande remise en attente : elle est de nouveau à traiter."));
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}

// « Classer » (sans réponse) : la demande est relue juste avant (`dejaTraitee`, locale puis en base), la version lue à l'ouverture sert de verrou, comme « Refuser ».
export async function classer(d, dejaTraitee, rafraichir) {
  if (await dejaTraitee()) return void (toast(tr("Cette demande a déjà été traitée."), true), rafraichir());
  if (!(await confirmer(tr("Classer cette demande sans réponse ? Elle sort de la liste et des chiffres (essai, doublon, message déjà traité ailleurs)."), tr("Classer")))) return;
  try {
    await modifier("demandes_site", d.id, { statut: "classee" }, { verrou: true, version: d.updated_at });
  } catch (err) {
    toast(err.conflit ? tr("Quelqu'un a traité cette demande pendant ce temps.") : err.message, true);
  }
  rafraichir();
}

// ---- Chiffres (déplacés de demandes-site.mjs, qui est dans le code de l'accueil : l'onglet « Chiffres » se charge à la demande) -------------------------------------------------------------------------------------------------------------
// `periode` : « 30 », « 90 » ou « tout » ; `choisir(v)` : la personne change de période (l'écran se redessine).
export function blocChiffres(demandes, periode, choisir) {
  const depuis = periode === "tout" ? "" : new Date(Date.now() - Number(periode) * 86400000).toISOString().slice(0, 10);
  const c = chiffresDemandes(demandes, { depuis });
  const tuile = (valeur, libelle) => h("div", { class: "chiffre" }, h("p", { class: "chiffre-libelle" }, libelle), h("p", { class: "chiffre-valeur" }, valeur));
  const tableau = (titre, lignes, nomCol) =>
    h(
      "section",
      { class: "dsite-tableau" },
      h("h2", null, titre),
      lignes.length
        ? h(
            "table",
            { class: "tableau simple" },
            h("thead", null, h("tr", null, [nomCol, tr("Reçues"), tr("Confirmées"), tr("Refusées")].map((t, i) => h("th", { scope: "col", class: i ? "num" : "" }, t)))),
            h("tbody", null, lignes.map((l) => h("tr", null, h("td", null, l.nom), h("td", { class: "num" }, l.recues), h("td", { class: "num" }, l.confirmees), h("td", { class: "num" }, l.refusees))))
          )
        : h("p", { class: "vide-court" }, tr("Aucune demande sur cette période."))
    );
  const choixPeriode = puces({ libelle: tr("Période"), valeur: periode, options: [{ valeur: "30", libelle: tr("30 jours") }, { valeur: "90", libelle: tr("90 jours") }, { valeur: "tout", libelle: tr("Depuis le début") }], onchange: choisir });
  return h(
    "div",
    { class: "dsite-chiffres" },
    choixPeriode.noeud,
    h("div", { class: "chiffres compacts" }, tuile(c.recues, tr("Reçues")), tuile(c.confirmees, tr("Confirmées")), tuile(c.refusees, tr("Refusées")), tuile(c.taux === null ? "-" : `${c.taux} %`, tr("Taux de confirmation"))),
    h("p", { class: "aide" }, tr("Le taux compte les demandes confirmées parmi celles qui ont reçu une réponse. Les demandes classées ne comptent pas.")),
    tableau(modeTaxi() ? tr("Par trajet") : tr("Par sortie"), c.parProduit, modeTaxi() ? tr("Trajet") : tr("Sortie")),
    tableau(tr("Par page d'origine"), c.parPage, tr("Page"))
  );
}

