// « Demandes du site » : les demandes de réservation envoyées par le formulaire du site (migration 30), une carte par demande.
// Anaïs reçoit une notification, ouvre la carte, et en un geste confirme (le dossier se crée comme avec « Coller une demande »), modifie
// (date, heure, option, prix) puis confirme, ou refuse en proposant autre chose. Chaque fois une réponse anglaise pour le client.
// Depuis la migration 41, la feuille du site donne le numéro WhatsApp : « Écrire sur WhatsApp » ouvre sa conversation avec la réponse déjà
// écrite (lien wa.me, Anaïs relit et envoie elle-même), et « Il n'a pas écrit » prépare un mot quand son message n'est jamais arrivé.
// Sans numéro (demande plus ancienne), la réponse se copie et la référence en grand sert à retrouver la conversation.
// Rien ne part tout seul, ni au client ni au prestataire (règle du 14.11.2026). Module « Demandes du site » ; chaque entreprise ne voit que ses demandes.
import { etat, modifier, peut, modeTaxi, modeExcursions, naviguer, recharger, moduleActif, entiteActive, appliquerLignes, clientsProposes, nomClient, etiquetteClient } from "../etat.mjs";
import { h, modal, toast, champ, puces, confirmer, icone } from "../ui.mjs";
import { aujourdhui, formatMontant } from "../calc.mjs";
import { tr, N_, pluriel, localeActive } from "../i18n.mjs";
import { fichesParNumero } from "../demande-base.mjs";
import { copierTexte } from "./partage.mjs";
import { vide } from "./commun.mjs";
import {
  STATUTS_DEMANDE, MOTIFS_REFUS, titreDemande, titreOption, texteDemande, changements, finalDeConfirmation, reponseConfirmation, reponseRefus,
  trierDemandes, aTraiter, cheminPage, numeroWhatsApp, lienWhatsAppClient, numeroAffiche, reponseSansMessage,
  estCarnet, libelleCarnet, carnetDeLaDemande, titreCarnet, champsCarnet, autresSorties,
} from "../demandes-site-calc.mjs";
import { boutonMessageClient } from "./message-client.mjs";
import { relierConversationApresDemande, avertissementDossier, accordSecondDossier, boutonDelier } from "./demandes-whatsapp.mjs";

let onglet = "a_traiter";
let periode = "30";
const rafraichir = () => window.dispatchEvent(new HashChangeEvent("hashchange"));

// Module « Demandes du site » (entreprise qui publie sur le site), pour qui lit les dossiers (comme la base : lit_demandes_site).
// Les gestes d'une demande, pour la demande dépliée d'Aujourd'hui (refonte fidèle, 07.12.2026) : mêmes fenêtres, mêmes gardes, même menu « … ».
export const gestesDemande = { confirmer: (d) => confirmer_(d), menu: (bouton, d) => ouvrirMenuDemande(bouton, d, autresGestes(d)) };
// Ce qui se lit avant de répondre, sur Aujourd'hui comme sur la ligne : le dossier récent du même numéro, le lieu qui manque, le message du client.
export async function reperesDemande() {
  const [{ lieuManquant }, { chargerListesCss }] = await Promise.all([import("./demandes-site-suite.mjs"), import("./listes-css.mjs")]);
  chargerListesCss();
  return (d) => [avertissementDossier(d), lieuManquant(d), boutonMessageClient(d, { classe: "aj-lien" })].filter(Boolean);
}
export const demandesVisibles = () => moduleActif("demandes_site") && peut("dossiers.lire");

// « mar. 18 nov. » dans la langue de l'interface.
const jourCourt = (iso) => (iso ? new Date(`${iso}T00:00:00Z`).toLocaleDateString(localeActive(), { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }) : "");
function recue(iso) {
  const min = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (min < 1) return tr("à l'instant");
  if (min < 60) return tr("il y a {n} min", { n: min });
  if (min < 24 * 60) return tr("il y a {n} h", { n: Math.floor(min / 60) });
  const d = new Date(iso);
  return d.toLocaleString(localeActive(), { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}
const personnes = (d) => [d.adultes ? pluriel(d.adultes, N_("adulte"), N_("adultes")) : "", d.enfants ? pluriel(d.enfants, N_("enfant"), N_("enfants")) : ""].filter(Boolean).join(", ");

// ---- Réponse au client ---------------------------------------------------------------------------------------------
// Le bouton « Écrire sur WhatsApp » : un vrai lien (pas window.open après une attente, que Safari bloque), tenu à jour avec le texte.
// `surOuverture` : ce qui suit l'appui (marquer la demande refusée), sans retenir l'ouverture de WhatsApp.
function boutonWhatsApp(d, zone, { libelle = tr("Écrire sur WhatsApp"), surOuverture = null } = {}) {
  if (!numeroWhatsApp(d)) return null;
  const lien = h("a", { class: "bouton principal dsite-wa", target: "_blank", rel: "noopener", href: lienWhatsAppClient(d, zone.value), onclick: () => surOuverture && surOuverture() }, icone("whatsapp", 18), libelle);
  zone.addEventListener("input", () => (lien.href = lienWhatsAppClient(d, zone.value)));
  return lien;
}

// Texte anglais modifiable, « Écrire sur WhatsApp » quand la demande a un numéro, un bouton Copier, la référence en grand.
function ouvrirReponse(d, texte, { titre, dossierId = null, apresCopie = null } = {}) {
  const zone = h("textarea", { id: "dsite-reponse", rows: 12, lang: "en", spellcheck: "true" }, texte);
  zone.value = texte;
  const wa = boutonWhatsApp(d, zone);
  let fermer;
  const copier = h("button", { class: "principal", type: "button", onclick: async () => {
    await copierTexte(zone.value);
    if (apresCopie) await apresCopie(zone.value);
  } }, icone("copier", 18), tr("Copier"));
  if (wa) copier.className = "secondaire";
  const corps = h(
    "div",
    { class: "modal-corps dsite-reponse" },
    blocReference(d),
    h("p", { class: "aide" }, wa ? tr("« Écrire sur WhatsApp » ouvre la conversation de {numero} avec la réponse déjà écrite : relisez-la et envoyez-la dans WhatsApp.", { numero: numeroAffiche(numeroWhatsApp(d)) }) : tr("Ouvrez la conversation WhatsApp de ce client, collez la réponse et envoyez-la. Le texte reste modifiable ici.")),
    champ(tr("Réponse en anglais"), zone),
    h("div", { class: "barre-modal" }, wa, copier, dossierId ? h("button", { class: "secondaire", type: "button", onclick: () => (fermer(), naviguer(`#/dossier/${dossierId}`)) }, tr("Ouvrir le dossier")) : null)
  );
  fermer = modal(titre, corps, { protege: false });
}

// La référence WhatsApp en grand ; sans référence (ancien site), le nom et l'heure d'envoi pour retrouver le message.
function blocReference(d) {
  return h("div", { class: "dsite-reperes" }, blocRef(d), blocNumero(d));
}
// Le numéro WhatsApp donné sur le site ; ce qui a été tapé quand la fonction n'a pas pu le lire ; rien d'inventé sinon.
function blocNumero(d) {
  const numero = numeroWhatsApp(d);
  if (numero) return h("p", { class: "dsite-numero" }, icone("whatsapp", 16), h("span", null, numeroAffiche(numero)));
  if (d.telephone_saisi) return h("p", { class: "dsite-numero a-verifier" }, tr("Numéro à vérifier : {saisi}", { saisi: d.telephone_saisi }));
  return h("p", { class: "dsite-numero sans" }, tr("Pas de numéro WhatsApp"));
}
function blocRef(d) {
  return d.ref
    ? h("p", { class: "dsite-ref" }, h("span", { class: "dsite-ref-libelle" }, tr("Réf. WhatsApp")), h("strong", null, d.ref))
    : h("p", { class: "dsite-ref sans" }, h("span", { class: "dsite-ref-libelle" }, tr("Sans référence")), h("strong", null, tr("Message de {nom}, {quand}", { nom: d.nom || tr("nom inconnu"), quand: recue(d.created_at) })));
}

// ---- Les trois gestes ----------------------------------------------------------------------------------------------
// Confirmer, ou confirmer avec les changements de « Modifier » : la fenêtre « Coller une demande » s'ouvre avec le message du site
// (et les changements posés dessus), le dossier se crée d'un tap, puis la réponse anglaise est prête à copier.
// Deux personnes peuvent avoir la même demande sous les yeux (téléphone d'Anaïs, ordinateur de Jérémy) : la version lue à l'ouverture
// sert de verrou. Une demande traitée entre-temps n'est pas réécrite, et on dit quel dossier vient d'être créé en double.
function dejaTraitee(d) {
  const actuelle = (etat.brut.demandes_site || []).find((x) => x.id === d.id);
  return actuelle && actuelle.statut !== "nouvelle" ? actuelle : null;
}
// Relue en base (migration 72) : l'Assistant a pu la relier à un dossier depuis WhatsApp, sur un autre appareil, sans que cet écran le sache
// encore. Traitée : la ligne locale est mise à jour, aucun second dossier n'est créé. Base injoignable : on s'en tient à l'état local.
async function dejaTraiteeEnBase(d) {
  if (!etat.store.demandeSite) return null;
  const lue = await etat.store.demandeSite(d.id).catch(() => null);
  if (!lue || lue.statut === "nouvelle") return null;
  await appliquerLignes(async () => ({ lignes: { demandes_site: [lue] } })).catch(() => null);
  return lue;
}
async function confirmer_(d, modifs = {}) {
  const ref = d.ref || titreDemande(d);
  if (dejaTraitee(d) || (await dejaTraiteeEnBase(d))) return void (toast(tr("Cette demande a déjà été traitée."), true), rafraichir());
  // La fenêtre de création et la lecture des messages se chargent au moment de confirmer : l'accueil, qui montre ces demandes, n'en a pas besoin.
  const { ouvrirDemande } = await import("./demande.mjs");
  ouvrirDemande({
    titre: Object.keys(modifs).length ? tr("Confirmer {ref} avec les changements", { ref }) : tr("Confirmer {ref}", { ref }),
    texte: texteDemande(d, modifs),
    telephone: numeroWhatsApp(d),
    prixImpose: modifs.prix ?? null,
    // Demande d'une page du carnet : la sortie et l'option de la page donnent le tarif de Gestion (carnet-produits.mjs).
    carnet: carnetDeLaDemande(d),
    // Juste avant d'écrire le dossier : la demande est-elle toujours à traiter ? Une autre demande du même client a-t-elle déjà son dossier
    // (moins de 30 jours) ? Rend le motif d'arrêt, ou null pour créer (pas de second dossier sans l'accord de Nani).
    avantCreer: async () => {
      if (await dejaTraiteeEnBase(d)) return tr("Cette demande a été traitée entre-temps (depuis WhatsApp ou l'Assistant) : aucun dossier n'a été créé. Fermez cette fenêtre.");
      if (!(await accordSecondDossier({ telephones: [numeroWhatsApp(d)], entites: [d.entite_id], exclure: d.id }))) return tr("Aucun dossier créé.");
      return null;
    },
    surCree: async ({ dossier, services, total }) => {
      // Ce que la fenêtre a réellement créé (services, extras compris) : la réponse ne dit que cela (finalDeConfirmation).
      const final = finalDeConfirmation(d, modifs, { services, total, devise: (etat.db.reglages && etat.db.reglages.devise) || d.devise || "THB" });
      const decision = { changements: changements(d, final), final };
      let confirmee = null;
      try {
        confirmee = await modifier("demandes_site", d.id, { statut: "confirmee", dossier_id: dossier.id, decision }, { verrou: true, version: d.updated_at });
      } catch (err) {
        toast(err.conflit ? tr("Quelqu'un a traité cette demande pendant ce temps : le dossier {ref} est peut-être en double, vérifiez-le.", { ref: dossier.ref }) : tr("Dossier créé, mais la demande n'a pas pu être marquée confirmée : {erreur}", { erreur: err.message }), true);
      }
      // La conversation WhatsApp du même numéro se relie au client et au dossier (migration 72), sans écraser une liaison déjà posée.
      if (confirmee) await relierConversationApresDemande({ ...d, ...confirmee }, { dossier });
      rafraichir();
      ouvrirReponse(d, reponseConfirmation(d, final, { aujourdhui: aujourdhui() }), { titre: tr("Réponse de confirmation"), dossierId: dossier.id });
    },
  });
}

// « Modifier » : sa fenêtre ne se charge qu'au clic, avec celle de la création (l'accueil, qui montre ces demandes, n'en a pas besoin).
async function ouvrirModifier(d) {
  if (dejaTraitee(d)) return void (toast(tr("Cette demande a déjà été traitée."), true), rafraichir());
  const { ouvrirModifier: fenetre } = await import("./demande.mjs");
  fenetre(d, confirmer_, (etat.db.reglages && etat.db.reglages.devise) || d.devise || "THB", d.total_estime ? formatMontant(d.total_estime, d.devise || "THB") : "");
}

// « Refuser ou proposer autre chose » : un motif, une autre date ou une autre sortie, et la réponse se rédige à mesure.
function ouvrirRefus(d) {
  if (dejaTraitee(d)) return void (toast(tr("Cette demande a déjà été traitée."), true), rafraichir());
  const etatRefus = { motif: "complet", alternative: {} };
  const apercu = h("textarea", { id: "dsite-refus", rows: 9, lang: "en" });
  let majLien = () => {};
  const majApercu = () => ((apercu.value = reponseRefus(d, etatRefus, { aujourdhui: aujourdhui() })), majLien());
  const motifs = puces({ libelle: tr("Motif"), valeur: etatRefus.motif, options: Object.entries(MOTIFS_REFUS).map(([valeur, l]) => ({ valeur, libelle: tr(l) })), onchange: (v) => ((etatRefus.motif = v), majApercu()) });
  const autreDate = h("input", { type: "date", min: aujourdhui(), onchange: (e) => ((etatRefus.alternative.date = e.target.value || undefined), majApercu()) });
  // Autres sorties de la même marque (la liste des produits du site ne connaît que celles de Zwald : vide pour une autre marque) ; celles du même guide pour une demande du carnet.
  const autres = autresSorties(d);
  const autreSortie = h("select", { onchange: (e) => ((etatRefus.alternative.produit_id = e.target.value || undefined), majApercu()) }, h("option", { value: "" }, tr("Aucune")), autres.map((p) => h("option", { value: p.id }, p.nom)));
  majApercu();
  let fermer;
  const erreur = h("p", { class: "erreur-form", role: "alert" });
  let copieRatee = false;
  // Le lien suit l'aperçu : il change à chaque motif ou proposition, pas seulement à la frappe.
  const wa = boutonWhatsApp(d, apercu, { libelle: tr("Refuser sur WhatsApp"), surOuverture: () => marquer("whatsapp") });
  majLien = () => wa && (wa.href = lienWhatsAppClient(d, apercu.value));
  // Un second appui (WhatsApp touché deux fois, ou WhatsApp puis Copier) ne remarque pas la demande : le verrou de version y verrait un conflit.
  let marquee = false;
  const marquer = async (comment) => {
    if (marquee) return;
    marquee = true;
    try {
      await modifier("demandes_site", d.id, { statut: "refusee", decision: { motif: etatRefus.motif, alternative: etatRefus.alternative } }, { verrou: true, version: d.updated_at });
    } catch (err) {
      fermer();
      toast(err.conflit ? tr("Quelqu'un a traité cette demande pendant ce temps.") : err.message, true);
      return rafraichir();
    }
    fermer();
    toast(comment === "whatsapp" ? tr("Demande refusée : WhatsApp s'ouvre avec la réponse.") : comment === "copiee" ? tr("Demande refusée : la réponse est copiée.") : tr("Demande refusée. La réponse reste dans « Revoir la réponse »."));
    rafraichir();
  };
  // Copie refusée par le navigateur : le texte est sélectionné pour une copie à la main, la demande n'est marquée qu'au second appui.
  const copierPuisMarquer = async (btn) => {
    if (copieRatee) return marquer("");
    try {
      await navigator.clipboard.writeText(apercu.value);
      await marquer("copiee");
    } catch {
      copieRatee = true;
      apercu.focus();
      apercu.select();
      erreur.textContent = tr("Copie impossible dans ce navigateur : le texte est sélectionné, copiez-le à la main puis touchez le bouton pour marquer la demande refusée.");
      btn.replaceChildren(tr("Marquer refusée"));
    }
  };
  fermer = modal(
    tr("Refuser ou proposer autre chose"),
    h(
      "div",
      { class: "modal-corps dsite-refus" },
      blocReference(d),
      h("fieldset", { class: "dsite-groupe" }, h("legend", null, tr("Motif")), motifs.noeud),
      h("div", { class: "grille-form compacte" }, champ(tr("Proposer une autre date"), autreDate), champ(d.marque === "taxi" ? tr("Proposer un autre trajet") : tr("Proposer une autre sortie"), autreSortie)),
      champ(tr("Réponse en anglais"), apercu),
      erreur,
      h("div", { class: "barre-modal" }, wa, h("button", { class: wa ? "secondaire" : "principal", type: "button", onclick: (e) => copierPuisMarquer(e.currentTarget) }, icone("copier", 18), tr("Copier et marquer refusée")))
    ),
    { protege: false }
  );
}

// « Il n'a pas écrit » : la demande est dans Gestion, son message WhatsApp jamais arrivé. Un mot au client, la demande reste à traiter.
function ouvrirSansMessage(d) {
  if (dejaTraitee(d)) return void (toast(tr("Cette demande a déjà été traitée."), true), rafraichir());
  const zone = h("textarea", { id: "dsite-sans-message", rows: 8, lang: "en", spellcheck: "true" });
  zone.value = reponseSansMessage(d, { aujourdhui: aujourdhui() });
  const wa = boutonWhatsApp(d, zone);
  modal(
    tr("Son message WhatsApp n'est pas arrivé"),
    h(
      "div",
      { class: "modal-corps dsite-reponse" },
      blocReference(d),
      h("p", { class: "aide" }, tr("Pour un client dont la demande est arrivée ici mais pas son message. La demande reste « à traiter » : quand il répond, confirmez-la comme d'habitude.")),
      champ(tr("Message en anglais"), zone),
      h("div", { class: "barre-modal" }, wa, h("button", { class: wa ? "secondaire" : "principal", type: "button", onclick: () => copierTexte(zone.value) }, icone("copier", 18), tr("Copier")))
    ),
    { protege: false }
  );
}

// Réponse déjà envoyée : on la retrouve, avec la décision gardée.
function revoirReponse(d) {
  const dec = d.decision || {};
  if (d.statut === "confirmee" && dec.final) return ouvrirReponse(d, reponseConfirmation(d, dec.final, { aujourdhui: aujourdhui() }), { titre: tr("Réponse de confirmation"), dossierId: d.dossier_id });
  if (d.statut === "refusee") return ouvrirReponse(d, reponseRefus(d, { motif: dec.motif || "autre", alternative: dec.alternative || {} }, { aujourdhui: aujourdhui() }), { titre: tr("Réponse de refus") });
  return null;
}

// ---- Carte ---------------------------------------------------------------------------------------------------------------
// Fiche d'une demande venue d'une page du carnet : tout ce que le client a envoyé, une ligne par champ (date, personnes et âges, hôtel, nom, WhatsApp, total estimé).
// Le libellé de la page privée vient de la demande (page_privee, ligne « sites » de l'organisation). Seul celui que la migration 159 reprend pour Zwald
// passe par tr() et garde sa traduction anglaise ; un libellé choisi par une agence s'affiche tel quel (jamais une clé du dictionnaire, R378-11).
const LIBELLE_REPRIS = N_("Carnet ZTP");
const libelleAffiche = (d) => {
  const l = libelleCarnet(d);
  return l === LIBELLE_REPRIS ? tr(LIBELLE_REPRIS) : l;
};
function champsDuCarnet(d) {
  const c = champsCarnet(d);
  const ligne = (libelle, valeur, manque = false) => (valeur ? h("div", { class: `dsite-champ${manque ? " manque" : ""}` }, h("dt", null, libelle), h("dd", null, valeur)) : null);
  const enfants = c.enfants ? `${c.enfants} (${c.ages.length ? tr("âges : {ages}", { ages: c.ages.map((a) => (a === 0 ? tr("moins de 1 an") : a)).join(", ") }) : tr("âges manquants")})` : "";
  const quand = [jourCourt(c.date), c.heure].filter(Boolean).join(" · ");
  return h(
    "dl",
    { class: "dsite-champs" },
    ligne(tr("Prestation"), c.prestation),
    // Une demande sans date ou sans nom le dit, comme les autres demandes du site.
    ligne(tr("Date"), c.date ? quand : [tr("Date à préciser"), c.heure].filter(Boolean).join(" · "), !c.date),
    ligne(tr("Adultes"), c.adultes ? String(c.adultes) : ""),
    ligne(tr("Enfants"), enfants),
    ligne(tr("Hôtel"), c.hotel),
    ligne(tr("Extras"), c.extras),
    ligne(tr("Transfert depuis l'hôtel"), c.transfert),
    ligne(tr("Nom"), c.nom || tr("Nom non donné"), !c.nom),
    ligne(tr("WhatsApp"), c.whatsapp ? numeroAffiche(c.whatsapp) : ""),
    ligne(tr("Total estimé"), c.total !== null ? formatMontant(c.total, c.devise) : "")
  );
}
// Le client est-il déjà connu par son numéro WhatsApp ? Une fiche de ZTP (partagée avec Secret pour les administrateurs) est retrouvée comme une fiche d'ici ;
// « Créer le dossier » la reprend sans créer de doublon (la fenêtre de création fait la même recherche). `trouverFiche` : la recherche par numéro de la liste
// (fichesParNumero), dont l'index n'est construit qu'à la première demande du carnet rencontrée.
const ficheConnue = (d, trouverFiche) => (numeroWhatsApp(d) ? trouverFiche(numeroWhatsApp(d)) : null);

// Sous la carte, chargé à la demande (demandes-site-suite.mjs) : « Appeler » (toute demande qui a un numéro, sans droit d'écriture), qui a traité la demande et quand,
// ce que devient le dossier créé, le lieu de pickup qui manque.
// `appel` : la cellule « Contacter » de la ligne, où « Appeler » se pose (en icône) quand la suite arrive.
function suiteDeLaCarte(d, appel = null) {
  const zone = h("div", { class: "dsite-suite" });
  import("./demandes-site-suite.mjs").then((m) => {
    const noeuds = m.suiteCarte(d);
    const joindre = noeuds.find((n) => n.classList && n.classList.contains("dsite-joindre"));
    if (joindre && appel) appel.replaceWith(joindre);
    zone.replaceChildren(...noeuds.filter((n) => n !== joindre || !appel));
  }, (err) => console.error("demandes du site : suite de la carte", err));
  return zone;
}

// Une demande = une ligne dense de la maquette D (refonte fidèle, 07.12.2026) : réf., client et l'heure de réception, prestation, date voulue,
// personnes, Appeler et WhatsApp, puis « Confirmer » et « … » (Modifier, Refuser, Il n'a pas écrit, Classer). Au bureau les cellules s'alignent en
// colonnes sous un en-tête ; au téléphone elles s'empilent comme la ligne de la maquette. Ce qui ne tient pas dans une cellule (fiche retrouvée,
// champs du carnet, état d'une demande traitée, dossier récent du même numéro, suite D18) passe dans la ligne du dessous, en petit.
const demainDe = (iso) => new Date(Date.parse(`${iso}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
function quandDemande(d) {
  if (!d.date_service) return h("span", { class: "du" }, tr("Date à préciser"));
  const ajd = aujourdhui();
  if (d.date_service === ajd) return h("span", { class: "alerte" }, tr("Part aujourd'hui"));
  if (d.date_service === demainDe(ajd)) return h("span", { class: "alerte" }, tr("Part demain"));
  return h("span", null, jourCourt(d.date_service));
}
// Les gestes derrière « … » : une seule liste, pour la ligne de cet écran et pour Aujourd'hui.
function autresGestes(d) {
  const numero = numeroWhatsApp(d);
  const classer = () => import("./demandes-site-suite.mjs").then((m) => m.classer(d, async () => dejaTraitee(d) || (await dejaTraiteeEnBase(d)), rafraichir));
  return [
    [tr("Modifier"), () => ouvrirModifier(d)],
    [tr("Refuser"), () => ouvrirRefus(d)],
    ...(numero ? [[tr("Il n'a pas écrit"), () => ouvrirSansMessage(d)]] : []),
    [tr("Classer"), classer],
  ];
}
// Le menu « … » de la ligne : ancré sous le bouton à la souris, en feuille au doigt (même règle que les menus de l'Assistant).
async function ouvrirMenuDemande(bouton, d, entrees) {
  const titre = tr("Plus d'actions : {libelle}", { libelle: d.nom || titreDemande(d) });
  // La feuille des listes porte le style du menu : sur Aujourd'hui, elle n'est pas forcément posée.
  const [m, { chargerListesCss }] = await Promise.all([import("./agent-menu.mjs"), import("./listes-css.mjs")]);
  chargerListesCss();
  // Bouton remplacé pendant le chargement (la colonne d'Aujourd'hui s'est redessinée) : ancré sur lui, le menu s'ouvrirait hors de l'écran.
  if (m.menuAncrePossible() && bouton.isConnected) {
    let fermer = () => {};
    const contenu = h("div", null, entrees.map(([libelle, faire]) => h("button", { type: "button", onclick: () => (fermer(), faire()) }, libelle)));
    fermer = m.menuAncre(bouton, titre, contenu);
    return;
  }
  let fermer = () => {};
  fermer = modal(titre, h("div", { class: "modal-corps dsite-menu" }, entrees.map(([libelle, faire]) => h("button", { class: "secondaire", type: "button", onclick: () => (fermer(), faire()) }, libelle))), { feuille: true, protege: false });
}

function carte(d, trouverFiche) {
  const ecrit = peut("dossiers.ecrire");
  const carnet = estCarnet(d);
  const connue = carnet && d.statut === "nouvelle" ? ficheConnue(d, trouverFiche) : null;
  const option = titreOption(d);
  const dossier = d.dossier_id ? etat.db.dossiers.find((x) => x.id === d.dossier_id) : null;
  const changes = (d.decision && d.decision.changements) || [];
  const numero = numeroWhatsApp(d);
  const nom = d.nom || tr("Nom non donné");
  // Le détail de la prestation en petit : lieu de pickup, prix indiqué sur le site, page, le message du client.
  const detail = [!carnet && d.pickup ? d.pickup : "", !carnet && d.total_estime ? tr("Prix indiqué sur le site : {prix}", { prix: formatMontant(d.total_estime, d.devise || "THB") }) : "", d.page_url ? tr("Page : {page}", { page: carnet ? titreCarnet(d) : cheminPage(d.page_url) }) : ""].filter(Boolean);
  // Le message du client tel qu'il l'a envoyé, sur chaque ligne, traitée ou non, quel que soit le droit d'écrire (Jérémy, 19.11.2026).
  const voirMessage = h("p", { class: "dsite-voir-message" }, boutonMessageClient(d));
  const actions =
    d.statut === "nouvelle" && ecrit
      ? h(
          "div",
          { class: "dsite-actions" },
          h("button", { class: "principal petit", type: "button", onclick: () => confirmer_(d) }, carnet ? tr("Créer le dossier") : tr("Confirmer")),
          h("button", { class: "secondaire petit bouton-menu dsite-plus-gestes", type: "button", "aria-haspopup": "menu", "aria-label": tr("Plus d'actions : {libelle}", { libelle: nom }), title: tr("Plus d'actions"), onclick: (e) => gestesDemande.menu(e.currentTarget, d) }, icone("ellipsis", 20))
        )
      : d.statut === "confirmee" && d.decision && d.decision.relie && boutonDelier(d)
        ? h("div", { class: "dsite-actions" }, boutonDelier(d))
        : (d.statut === "confirmee" && d.decision && d.decision.final) || d.statut === "refusee"
          ? h("div", { class: "dsite-actions" }, h("button", { class: "secondaire petit", type: "button", onclick: () => revoirReponse(d) }, icone("copier", 16), tr("Revoir la réponse")))
          : null;
  const contact = h("div", { class: "dsite-contact" }, h("span", { class: "dsite-appel" }), numero ? h("a", { class: "bouton secondaire dsite-ico", href: `https://wa.me/${numero.replace(/^\+/, "")}`, target: "_blank", rel: "noopener", "aria-label": tr("Écrire à {nom} sur WhatsApp", { nom }), title: tr("WhatsApp") }, icone("whatsapp", 18)) : null);
  const suite = suiteDeLaCarte(d, contact.querySelector(".dsite-appel"));
  return h(
    "li",
    { class: `dsite-carte s-${d.statut}`, "data-id": d.id },
    h("div", { class: "dsite-c-ref" }, blocRef(d), blocNumero(d)),
    h("div", { class: "dsite-c-client" }, h("strong", { class: "dsite-nom" }, nom), h("small", null, carnet ? h("span", { class: "tag dsite-source" }, libelleAffiche(d)) : null, tr("reçue {quand}", { quand: recue(d.created_at) }))),
    h("div", { class: "dsite-c-quoi" }, h("h3", { class: "dsite-produit" }, titreDemande(d), option ? h("span", null, option) : null), detail.length ? h("small", { class: "dsite-detail" }, detail.join(" · ")) : null),
    carnet ? h("div", { class: "dsite-c-date" }) : h("div", { class: "dsite-c-date" }, quandDemande(d), d.heure ? h("small", null, d.heure) : null, personnes(d) ? h("small", { class: "dsite-eff-tel" }, personnes(d)) : null),
    h("div", { class: "dsite-c-eff" }, carnet ? null : personnes(d)),
    contact,
    h(
      "div",
      { class: "dsite-c-plus" },
      // Le message du client tel qu'il l'a envoyé, sur chaque ligne, traitée ou non (Jérémy, 19.11.2026).
      voirMessage,
      carnet ? champsDuCarnet(d) : null,
      connue ? h("p", { class: "dsite-detail dsite-fiche" }, tr("Fiche retrouvée par son numéro : {nom}", { nom: nomClient(connue) }), etiquetteClient(connue) ? ` (${etiquetteClient(connue)})` : "") : null,
      // Carnet : Nani valide d'abord avec le partenaire, en dehors de l'outil ; la demande reste une demande tant que le dossier n'est pas créé.
      carnet && d.statut === "nouvelle" ? h("p", { class: "aide dsite-carnet-aide" }, tr("Validez d'abord avec le partenaire, en dehors de l'outil. La demande reste à traiter tant que le dossier n'est pas créé.")) : null,
      d.statut !== "nouvelle"
        ? h(
            "p",
            { class: "dsite-etat" },
            h("span", { class: `tag dsite-statut s-${d.statut}` }, tr(STATUTS_DEMANDE[d.statut])),
            dossier ? h("a", { href: `#/dossier/${dossier.id}` }, tr("Dossier {ref}", { ref: dossier.ref })) : null,
            changes.length ? h("span", { class: "dsite-detail" }, pluriel(changes.length, N_("changement"), N_("changements"))) : null,
            // Reliée par le dossier créé depuis WhatsApp ou l'Assistant (migration 72) : pas de réponse préparée ici.
            d.decision && d.decision.relie ? h("span", { class: "dsite-detail" }, tr("Reliée au dossier créé depuis WhatsApp ou l'Assistant")) : null
          )
        : null,
      // Avant « Confirmer » : le même numéro a déjà un dossier récent dans cette entreprise (migration 72).
      d.statut === "nouvelle" ? avertissementDossier(d) : null,
      suite
    ),
    actions || h("div", { class: "dsite-actions" })
  );
}

// Les cartes d'une liste, avec la recherche de fiche partagée.
const carteAvec = (trouverFiche) => (d) => carte(d, trouverFiche);

// ---- Chiffres : l'onglet vit dans demandes-site-suite.mjs (blocChiffres), chargé à la demande : cet écran est dans le code de l'accueil ----

// ---- Écran ------------------------------------------------------------------------------------------------------------------
// `dansDossiers` : l'onglet « Demandes » de Dossiers (refonte fidèle, 07.12.2026) l'appelle sans son en-tête ; l'adresse #/demandes garde
// l'écran entier, sous le même en-tête de section que Dossiers (titre et onglets « Dossiers / Par date / Demandes »).
export async function vueDemandesSite({ dansDossiers = false } = {}) {
  // « Voir la demande » (toast après un lien posé depuis l'Assistant) : « ?onglet=traitees », pris une fois puis retiré de l'adresse.
  const voulu = new URLSearchParams(location.hash.split("?")[1] || "").get("onglet");
  if (["a_traiter", "traitees", "toutes"].includes(voulu)) {
    onglet = voulu;
    try {
      history.replaceState(null, "", dansDossiers ? "#/dossiers?vue=demandes" : "#/demandes");
    } catch {
      // adresse non modifiable : l'onglet reste choisi pour cet affichage
    }
  }
  // Une notification ouvre l'écran dans l'entreprise de la demande (« ?entite=… ») : app.mjs y passe avant d'afficher.
  const demandes = etat.db.demandes_site || [];
  const nouvelles = aTraiter(demandes);
  const liste = trierDemandes(onglet === "a_traiter" ? nouvelles : onglet === "traitees" ? demandes.filter((d) => d.statut !== "nouvelle" && d.statut !== "classee") : demandes);
  const choix = puces({
    libelle: tr("Afficher"),
    valeur: onglet,
    options: [{ valeur: "a_traiter", libelle: tr("À traiter"), nombre: nouvelles.length }, { valeur: "traitees", libelle: tr("Traitées") }, { valeur: "toutes", libelle: tr("Toutes") }, { valeur: "chiffres", libelle: tr("Chiffres") }],
    onchange: (v) => ((onglet = v), rafraichir()),
  });
  const simuler =
    etat.store.mode === "demo" && etat.store.simulerDemandeSite
      ? h("button", { class: "lien dsite-simuler", type: "button", onclick: async () => {
          await etat.store.simulerDemandeSite(etat.entiteId);
          await recharger();
          onglet = "a_traiter";
          rafraichir();
          toast(tr("Nouvelle demande du site (démonstration)."));
        } }, tr("Simuler une demande"))
      : null;
  const explication = h("p", { class: "sous dsite-explication" }, tr("Demandes envoyées par le formulaire du site pour « {nom} ». Le client a aussi écrit sur WhatsApp.", { nom: (entiteActive() || {}).nom || "" }));
  // L'en-tête de Dossiers, chargé à la demande (listes-commun.mjs n'est pas dans le code de l'accueil, qui importe ce fichier).
  const tete = dansDossiers ? null : (await import("./listes-commun.mjs")).teteSection({
    titre: modeTaxi() ? tr("Courses") : tr("Dossiers"),
    onglets: [
      { libelle: modeTaxi() ? tr("Liste") : tr("Dossiers"), href: "#/dossiers" },
      ...(modeTaxi() || modeExcursions() ? [{ libelle: tr("Par date"), href: "#/dossiers?vue=date" }] : []),
      { libelle: tr("Demandes"), href: "#/demandes", actif: true, n: nouvelles.length },
    ],
  });
  return h(
    "div",
    { "data-titre": tr("Demandes du site"), class: `dsite lst${dansDossiers ? " dsite-integre" : ""}`, ...(dansDossiers ? {} : { "data-large": "1" }) },
    tete,
    h("div", { class: "dsite-haut" }, choix.noeud, simuler),
    explication,
    etat.brut.site_disponible === false ? h("p", { class: "bandeau-info", role: "status" }, tr("La base n'a pas encore les demandes du site (migration 30 à appliquer).")) : null,
    onglet === "chiffres"
      ? (await import("./demandes-site-suite.mjs")).blocChiffres(demandes, periode, (v) => ((periode = v), rafraichir()))
      : liste.length
        ? h(
            "ul",
            { class: "dsite-liste" },
            // Les titres de colonnes du bureau (la maquette) ; masqués au téléphone, et pour le lecteur d'écran chaque cellule dit déjà ce qu'elle est.
            h("li", { class: "dsite-entetes", "aria-hidden": "true" }, [tr("Réf."), tr("Client"), tr("Prestation"), tr("Date voulue"), tr("Personnes"), tr("Contacter"), tr("Répondre")].map((t) => h("span", null, t))),
            liste.map(carteAvec(fichesParNumero(clientsProposes)))
          )
        : vide(onglet === "a_traiter" ? tr("Aucune demande à traiter") : tr("Aucune demande"), onglet === "a_traiter" ? tr("Les demandes envoyées depuis le site arrivent ici, avec une notification sur le téléphone si la cloche est activée.") : tr("Les demandes traitées apparaîtront ici."))
  );
}

// Section de l'accueil « Aujourd'hui » : le nombre de demandes à traiter et la plus récente.
export function sectionDemandesAccueil() {
  if (!demandesVisibles()) return null;
  const nouvelles = trierDemandes(aTraiter(etat.db.demandes_site || []));
  if (!nouvelles.length) return null;
  const d = nouvelles[0];
  return h(
    "section",
    { class: "section-jour dsite-accueil" },
    h("h2", null, tr("Demandes du site"), h("span", { class: "tag badge-tag" }, nouvelles.length)),
    h(
      "a",
      { class: "dsite-accueil-lien", href: "#/demandes" },
      h("span", null, h("strong", null, d.ref || titreDemande(d)), " ", [titreDemande(d), jourCourt(d.date_service), personnes(d)].filter(Boolean).join(" · ")),
      h("span", { class: "dsite-accueil-plus" }, nouvelles.length > 1 ? tr("Voir les {n} demandes", { n: nouvelles.length }) : tr("Traiter la demande"), icone("chevron", 16))
    )
  );
}

