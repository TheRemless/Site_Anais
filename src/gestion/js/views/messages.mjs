// Messages types : la fenêtre « Copier un message » (depuis une réservation ou un dossier) et l'écran qui les gère.
import { reglages, estAdmin, enregistrerReglages, modeTaxi } from "../etat.mjs";
import { h, champ, modal, confirmer, toast, icone } from "../ui.mjs";
import { uid, messagesDefautPour } from "../defauts.mjs";
import { usagesPerso, variableDuChamp, RE_VARIABLE_CHAMP } from "../variables-agence-calc.mjs";
import { definitionsConnues, chargerChamps } from "./champs.mjs";
import { remplirGabarit, destinataireMessage, gabaritsPropose, gabaritsManquants, gabaritsRemis, langueClient } from "../operations-calc.mjs";
import { chiffres, sansAccents } from "../partenaires-calc.mjs";
import { barreFiltres, plierSections } from "./commun.mjs";
import { tr, N_ } from "../i18n.mjs";
import { teteSection } from "./listes-commun.mjs";

export const LANGUES = [
  ["fr", "Français"],
  ["en", "English"],
  ["th", "ไทย"],
];
export const messagesTypes = () => (reglages().messages || []).filter((m) => m && m.corps);
// Le message utilisé sous le voucher (operations-calc.mjs, gabaritConfirmationVoucher) : { id, titre, defaut } ou null.
export function messageSousVoucher(stockes, defauts) {
  for (const cle of ["voucher", "confirmation"]) {
    const choisi = gabaritsPropose(stockes, defauts, { pour: "client", langue: "en", cle }).choisi;
    if (choisi && choisi.corps) return choisi;
  }
  return null;
}
export const DESTINATAIRES = [
  ["client", N_("Au client")],
  ["partenaire", N_("Au partenaire")],
];
// Anaïs écrit elle-même aux prestataires (Jérémy, 14.11.2026) : plus de messages types vers eux à l'écran, sauf la commission de Taxi demandée
// au chauffeur. Les modèles restent en base et dans les défauts (rien n'est effacé).
// Taxi : le seul message vers un partenaire est la commission du chauffeur, la puce le dit (contrôle du 17.11.2026, D11).
const destinataires = () => (modeTaxi() ? DESTINATAIRES.map(([pour, nom]) => [pour, pour === "partenaire" ? N_("Au chauffeur") : nom]) : DESTINATAIRES.filter(([pour]) => pour !== "partenaire"));
const COMMISSIONS = new Set(["commission", "commissions"]);
const visible = (m) => destinataireMessage(m) !== "partenaire" || (modeTaxi() && COMMISSIONS.has(m.cle));
// Noms lisibles des variables, pour dire ce qui manque.
export const NOMS_VARIABLES = { email: N_("e-mail de l'entreprise"), adresse: N_("adresse de l'entreprise"), whatsapp: N_("WhatsApp de l'entreprise"), client: N_("nom du client"), prenom: N_("prénom"), date: N_("date"), hotel: N_("hôtel"), heure: N_("heure de pickup"), personnes: N_("personnes"), prestation: N_("service"), partenaire: N_("partenaire"), reference: N_("référence"), lien_avis: N_("lien d'avis Google"), contact: N_("contact du partenaire"), dropoff: N_("lieu de dépose"), prix: N_("prix"), entreprise: N_("entreprise"), services: N_("services"), total: N_("total"), bonjour: N_("formule d'appel") };
// Modèles par défaut de l'entreprise ouverte. Celle dont le client lit l'anglais (Secret, Taxi) n'en reçoit jamais en français.
export const defautsEntreprise = () => messagesDefautPour(reglages()).filter((m) => langueClient(reglages()) !== "en" || m.langue !== "fr");
const nomLangue = (code) => (LANGUES.find(([c]) => c === code) || [code, code])[1];

// Usages d'un message, en liste fermée (audit n° 41) : c'est l'usage qui dit quand l'outil propose le message (le bouton « Message client »
// d'une réservation propose « confirmation » ou « rappel », la carte « Hier » propose « avis »…). Un usage tapé à la main ne servait jamais.
// `modes` : les entreprises où l'usage sert. Vers un partenaire, seule la commission de Taxi reste (Anaïs écrit elle-même aux prestataires).
export const USAGES = [
  { cle: "confirmation", pour: "client", libelle: N_("Confirmation de la réservation"), modes: ["excursions", "taxi"] },
  // Le message sous le voucher ou la Booking confirmation envoyés au client (22.11.2026).
  { cle: "voucher", pour: "client", libelle: N_("Message avec le voucher"), modes: ["excursions", "taxi"] },
  { cle: "rappel", pour: "client", libelle: N_("Rappel de la veille"), modes: ["excursions", "taxi"] },
  { cle: "avis", pour: "client", libelle: N_("Demande d'avis"), modes: ["excursions", "taxi"] },
  { cle: "meteo", pour: "client", libelle: N_("Météo, report ou annulation"), modes: ["excursions", "taxi"] },
  { cle: "reponse", pour: "client", libelle: N_("Réponse à une demande"), modes: ["excursions", "taxi"] },
  { cle: "envoi_facture", pour: "client", libelle: N_("Envoi de la facture (message)"), modes: ["sur_mesure", "excursions"] },
  { cle: "objet_facture", pour: "client", libelle: N_("Envoi de la facture (objet de l'e-mail)"), modes: ["sur_mesure", "excursions"] },
  { cle: "renvoi_facture", pour: "client", libelle: N_("Renvoi de la facture corrigée (message)"), modes: ["sur_mesure", "excursions"] },
  { cle: "objet_renvoi_facture", pour: "client", libelle: N_("Renvoi de la facture corrigée (objet de l'e-mail)"), modes: ["sur_mesure", "excursions"] },
  { cle: "envoi_devis", pour: "client", libelle: N_("Envoi du devis (message)"), modes: ["sur_mesure"] },
  { cle: "objet_devis", pour: "client", libelle: N_("Envoi du devis (objet de l'e-mail)"), modes: ["sur_mesure"] },
  { cle: "commission", pour: "partenaire", libelle: N_("Commission d'une course (au chauffeur)"), modes: ["taxi"] },
  { cle: "commissions", pour: "partenaire", libelle: N_("Commissions de plusieurs courses (au chauffeur)"), modes: ["taxi"] },
];
// D6 (06.12.2026) : le service reporté (date à fixer) ou annulé, depuis le bouton WhatsApp de la fiche, dans les entreprises où sert le message météo.
// D21 (06.12.2026) : le client dont le solde est en retard, Agence seulement.
const modesMeteo = USAGES.find((u) => u.cle === "meteo").modes;
USAGES.push(
  { cle: "report_meteo", pour: "client", libelle: N_("Report, date à fixer (météo ou autre raison)"), modes: modesMeteo },
  { cle: "annulation_meteo", pour: "client", libelle: N_("Annulation (météo ou autre raison)"), modes: modesMeteo },
  { cle: "relance_solde", pour: "client", libelle: N_("Relance du solde en retard"), modes: ["sur_mesure"] }
);
export const modeEntreprise = () => (modeTaxi() ? "taxi" : reglages().fonctionnement === "excursions" ? "excursions" : "sur_mesure");
export const usagesProposes = (mode) => USAGES.filter((u) => u.modes.includes(mode));
export const libelleUsage = (cle) => {
  const u = USAGES.find((x) => x.cle === cle);
  const perso = u ? null : usagesPerso(reglages()).find((x) => x.cle === cle);
  return u ? tr(u.libelle) : perso ? perso.libelle : cle ? tr("« {cle} » (ancien usage)", { cle }) : tr("Aucun : seulement choisi à la main");
};

async function copier(texte) {
  try {
    await navigator.clipboard.writeText(texte);
    toast(tr("Message copié."));
  } catch {
    toast(tr("Copie impossible dans ce navigateur : sélectionnez le texte à la main."), true);
  }
}

// `vars` : valeurs des variables, ou une fonction de la langue choisie (un message qui change de langue refait ses variables, sans mot de l'autre langue) ; `cle` : gabarit proposé d'abord ; `telephone` : destinataire WhatsApp ;
// `pour` : « client » ou « partenaire », seuls les messages de ce destinataire sont proposés.
// `suite` : paragraphe ajouté en fin de texte. `surEnvoi` : appelée quand le message part (WhatsApp ouvert) ou est copié, par exemple pour passer une réservation à « Demandée ».
// `modeles` : la liste des modèles à proposer, quand l'appelant l'a composée (le bouton WhatsApp d'un dossier, messages-dossier.mjs) ; sinon celle de l'entreprise.
export function ouvrirMessage({ titre = tr("Copier un message"), vars = {}, cle = "", langue = "fr", telephone = "", pour = "client", surEnvoi = null, suite = "", modeles = null }) {
  const varsDe = (l) => (typeof vars === "function" ? vars(l) : vars);
  // Les modèles de la base ; l'usage demandé (« relance »…) y manque-t-il, son modèle par défaut est proposé, jamais le premier modèle venu.
  const tous = modeles || gabaritsPropose(messagesTypes(), defautsEntreprise(), { pour, langue, cle }).liste;
  if (!tous.length) return toast(pour === "partenaire" ? tr("Aucun message type pour les partenaires. Créez-en dans l'écran Messages.") : tr("Aucun message type pour les clients. Créez-en dans l'écran Messages."), true);
  const texte = h("textarea", { id: "msg-texte", rows: 11 });
  // Les noms des champs de l'agence, pour dire lesquels manquent dans ce message.
  chargerChamps();
  // La langue choisie la dernière fois pour ce numéro est reprise : Anaïs ne la rechoisit pas à chaque message au même client.
  const empreinte = (t) => [...t].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) | 0, 7).toString(36); // le numéro lui-même ne s'écrit pas dans le stockage
  // Numéro d'un partenaire thaï : le format local (081…) prend +66 ; celui d'un client, jamais deviné.
  const normalise = (t) => chiffres(t, { thaiLocal: pour === "partenaire" });
  const cleLangue = normalise(telephone) ? `gestion-langue-msg:${empreinte(normalise(telephone))}` : "";
  const memoire = { lire: () => { try { return cleLangue ? localStorage.getItem(cleLangue) || "" : ""; } catch { return ""; } }, ecrire: (v) => { try { if (cleLangue) localStorage.setItem(cleLangue, v); } catch { /* stockage refusé : tant pis */ } } };
  const selLangue = h("select", { id: "msg-langue", onchange: () => (memoire.ecrire(selLangue.value), remplirGabarits()) }, LANGUES.filter(([c]) => tous.some((m) => m.langue === c)).map(([c, l]) => h("option", { value: c }, l)));
  const souvenir = memoire.lire();
  // La langue retenue pour ce numéro ne sert que si elle a un modèle de l'usage demandé (une relance du solde n'existe qu'en français).
  const modeleDe = (l) => tous.some((m) => m.langue === l && (!cle || m.cle === cle));
  selLangue.value = tous.some((m) => m.langue === souvenir) && modeleDe(souvenir) ? souvenir : tous.some((m) => m.langue === langue) ? langue : selLangue.firstChild.value;
  const selGabarit = h("select", { id: "msg-gabarit", onchange: () => remplir() });
  function remplirGabarits() {
    const prefere = tous.find((m) => m.langue === selLangue.value && m.cle === cle);
    // Aucun modèle pour cet usage dans cette langue : le choix reste vide, le texte aussi, plutôt que de proposer un message qui n'a rien à voir.
    selGabarit.replaceChildren(...(cle && !prefere ? [h("option", { value: "" }, tr("Choisir un message"))] : []), ...tous.filter((m) => m.langue === selLangue.value).map((m) => h("option", { value: m.id }, m.defaut ? tr("{titre} (modèle par défaut)", { titre: m.titre }) : m.titre)));
    selGabarit.value = prefere ? prefere.id : cle ? "" : selGabarit.value;
    remplir();
  }
  // Ce que le gabarit réclame et que la réservation ne donne pas (heure, hôtel…) : dit avant l'envoi plutôt que découvert par le client.
  const manque = h("p", { class: "bandeau-info", role: "status", hidden: true });
  // Un mot resté entre accolades partirait tel quel : dit tant qu'il est dans le texte.
  const brut = h("p", { class: "bandeau-info", role: "alert", hidden: true });
  const majBrut = () => {
    const restes = [...new Set(texte.value.match(/\{\w+\}/g) || [])];
    brut.hidden = !restes.length;
    brut.textContent = restes.length ? tr("Non rempli : {liste}. Corrigez le texte avant de l'envoyer.", { liste: restes.join(" ") }) : "";
  };
  texte.addEventListener("input", majBrut);
  const aucun = h("p", { class: "bandeau-info", role: "status", hidden: true }, tr("Aucun message « {usage} » dans cette langue : choisissez-en un, ou créez-le dans l'écran Messages.", { usage: cle }));
  const nomVariable = (k) => {
    if (NOMS_VARIABLES[k]) return tr(NOMS_VARIABLES[k]);
    const d = (definitionsConnues() || []).find((x) => k === variableDuChamp(x));
    return d ? d.libelle : k;
  };
  function remplir() {
    const m = tous.find((x) => x.id === selGabarit.value);
    // `suite` : un paragraphe ajouté après le modèle, quel que soit le modèle choisi (la note du passeport pour Langkawi, par exemple).
    const vars = varsDe(selLangue.value);
    // Une variable vide (informations de paiement absentes, remboursement non écrit) ne laisse pas de paragraphe vide.
    texte.value = m ? `${remplirGabarit(m.corps, vars)}${suite ? `\n\n${suite}` : ""}`.replace(/\n{3,}/g, "\n\n").trim() : "";
    majBrut();
    aucun.hidden = !!m || !cle;
    const vides = m ? [...new Set([...m.corps.matchAll(/\{(\w+)\}/g)].map((x) => x[1]))].filter((k) => (k in vars || RE_VARIABLE_CHAMP.test(k)) && !String(vars[k] ?? "").trim() && !["a_heure", "telephone", "moyens", "remboursement", "le_date", "raison", "signature"].includes(k)) : [];
    manque.hidden = !vides.length;
    manque.textContent = vides.length ? tr("À compléter dans le texte : {liste}.", { liste: vides.map(nomVariable).join(", ") }) : "";
  }
  remplirGabarits();
  const numero = normalise(telephone);
  const fermer = modal(
    titre,
    h(
      "div",
      { class: "modal-corps message-apercu" },
      h("div", { class: "grille-form" }, champ(tr("Langue"), selLangue), champ(tr("Message type"), selGabarit)),
      aucun,
      manque,
      brut,
      champ(tr("Texte, modifiable avant l'envoi"), texte),
      h(
        "div",
        { class: "actions" },
        numero ? h("a", { class: "bouton principal", href: "#", onclick: (e) => { e.preventDefault(); window.open(`https://wa.me/${numero.replace("+", "")}?text=${encodeURIComponent(texte.value)}`, "_blank", "noopener"); if (surEnvoi) surEnvoi(); } }, icone("whatsapp"), tr("Ouvrir dans WhatsApp")) : null,
        h("button", { class: numero ? "secondaire" : "principal", type: "button", onclick: () => (copier(texte.value), surEnvoi && surEnvoi()) }, icone("copier"), tr("Copier"))
      ),
      h("p", { class: "aide" }, tr("Les variables entre accolades sont remplies d'après la réservation ou le dossier."), tous.some((m) => m.langue === "th") ? ` ${tr("Les textes thaïs sont des propositions à faire relire avant usage.")}` : "")
    )
  );
  return fermer;
}

// ---- Depuis un dossier (D21 et D6) : le code est dans messages-dossier.mjs, chargé à l'appel (le premier écran n'en a pas besoin) --------------------
// « Relancer le solde » (Aujourd'hui, fiche du dossier) : ouvre le message prérempli pour le client, en français. Rend une promesse de la fonction qui ferme la fenêtre.
export const ouvrirRelanceSolde = (args) => import("./messages-dossier.mjs").then((m) => m.ouvrirRelanceSolde(args));
// « Écrire sur WhatsApp » depuis la fiche d'un dossier : le choix des modèles pertinents, puis le message prêt à ouvrir ou à copier.
export const ouvrirModelesWhatsApp = (args) => import("./messages-dossier.mjs").then((m) => m.ouvrirModelesWhatsApp(args));

// ---- Écran de gestion des messages types -----------------------------------------------------------------
// Le formulaire (usage, variables, aperçu) et les usages de l'agence sont dans message-editeur.mjs, chargé à l'ouverture.
const editeur = () => import("./message-editeur.mjs");

export function vueMessages() {
  const admin = estAdmin();
  const rafraichir = () => window.dispatchEvent(new HashChangeEvent("hashchange"));
  const echec = (err) => toast(err.message, true);
  const ouvrir = (m) => editeur().then((e) => { const fermer = modal(m.id ? tr("Modifier le message") : tr("Nouveau message type"), e.formulaireMessage(m, () => (fermer(), rafraichir())), { large: true }); }, echec);
  const tous = messagesTypes();
  // Le message qui part sous le voucher et la Booking confirmation (22.11.2026) : le « voucher » en anglais, sinon la « confirmation »,
  // comme gabaritConfirmationVoucher. Marqué « Utilisé sous le voucher » ; encore le modèle de départ, une ligne le dit.
  const sousVoucher = messageSousVoucher(tous, defautsEntreprise());
  // Les modèles par défaut dont l'usage manque (une relance, une annulation…). Une entreprise dont les documents sont en anglais n'y gagne pas de français.
  const manquants = admin ? gabaritsManquants(tous, defautsEntreprise()).filter(visible) : [];
  const ajouterManquants = async () => {
    if (!(await confirmer(tr("Ajouter {n} modèles qui manquent ? Les modèles que vous avez modifiés ne sont pas touchés.", { n: manquants.length }), tr("Ajouter")))) return;
    try {
      await enregistrerReglages({ ...reglages(), messages: [...messagesTypes(), ...manquants.map((m) => ({ ...m, id: uid() }))] });
      toast(tr("Modèles ajoutés."));
      rafraichir();
    } catch (err) {
      toast(tr("Enregistrement impossible : {message}", { message: err.message }), true);
    }
  };
  // Remettre les modèles de départ sans effacer ceux de l'entreprise : seuls les modèles d'origine reprennent leur texte, les autres restent.
  // Seuls les modèles visibles sont remis : jamais de modèle vers le prestataire (audit n° 51). Un message désactivé le reste.
  const remettre = async () => {
    const remis = gabaritsRemis(tous.filter(visible), defautsEntreprise().filter(visible));
    const desactives = new Set(tous.filter((m) => m.actif === false).map((m) => m.id));
    const r = { ...remis, liste: [...remis.liste.map((m) => (desactives.has(m.id) ? { ...m, actif: false } : m)), ...tous.filter((m) => !visible(m))] };
    const texte = r.gardes
      ? tr("Remettre le texte de départ de {remis} modèles et ajouter {ajoutes} modèles manquants ? Vos {gardes} modèles créés à part sont gardés.", { remis: r.remis, ajoutes: r.ajoutes, gardes: r.gardes })
      : tr("Remettre le texte de départ de {remis} modèles et ajouter {ajoutes} modèles manquants ? Les modifications de ces modèles seront perdues.", { remis: r.remis, ajoutes: r.ajoutes });
    if (!(await confirmer(texte, tr("Remettre")))) return;
    try {
      await enregistrerReglages({ ...reglages(), messages: structuredClone(r.liste) });
      rafraichir();
    } catch (err) {
      toast(tr("Enregistrement impossible : {message}", { message: err.message }), true);
    }
  };
  // Trente modèles ne se lisent pas d'une traite sur téléphone : une recherche, des puces (client, partenaire) et des sections repliées.
  const filtre = { recherche: "", pour: "tous" };
  const zone = h("div", { class: "messages-zone" });
  const correspond = (m) => !filtre.recherche.trim() || sansAccents(`${m.titre} ${m.cle} ${m.corps}`).includes(sansAccents(filtre.recherche.trim()));
  const sections = () =>
    destinataires().filter(([pour]) => filtre.pour === "tous" || filtre.pour === pour).flatMap(([pour, nomPour]) => LANGUES.map(([code, nom]) => {
      const du = tous.filter((m) => visible(m) && destinataireMessage(m) === pour && m.langue === code && correspond(m));
      if (!du.length) return null;
      return h(
        "section",
        null,
        h("h2", null, tr("{pour}, {langue}", { pour: tr(nomPour), langue: { fr: tr("en français"), en: tr("en anglais"), th: tr("en thaï") }[code] || nom })),
        code === "th" ? h("p", { class: "aide" }, tr("Propositions à faire relire par une personne qui lit le thaï avant usage réel.")) : null,
        h("ul", { class: "cartes" }, du.map((m) => h("li", { class: `carte${m.actif === false ? " archive" : ""}` }, h("div", { class: "carte-lien statique" }, h("span", { class: "carte-titre" }, m.titre, h("span", { class: "tag" }, libelleUsage(m.cle)), sousVoucher && !sousVoucher.defaut && sousVoucher.id === m.id ? h("span", { class: "tag tag-voucher" }, tr("Utilisé sous le voucher")) : null, m.actif === false ? h("span", { class: "tag" }, tr("Désactivé")) : null), h("pre", { class: "message-texte" }, m.corps), h("span", { class: "carte-pied" }, h("span"), h("span", { class: "carte-actions" }, h("button", { class: "secondaire petit", type: "button", onclick: () => copier(m.corps) }, tr("Copier")), admin ? h("button", { class: "secondaire petit", type: "button", onclick: () => ouvrir(m) }, tr("Modifier")) : null))))))
      );
    }));

  function dessiner() {
    // Conteneur neuf à chaque fois : les écouteurs posés par plierSections partent avec lui au lieu de s'empiler sur la même zone.
    const frais = h("div");
    const contenu = sections().filter(Boolean);
    frais.append(...contenu, ...(contenu.length || !tous.length ? [] : [h("p", { class: "vide-court" }, tr("Aucun message ne correspond."))]));
    // Pendant une recherche tout s'ouvre : un résultat caché derrière un titre replié ne sert à rien.
    const cherche = filtre.recherche.trim();
    plierSections(frais, { cle: cherche ? `messages|${cherche}` : "messages", ouverts: cherche ? new Set([...frais.querySelectorAll(":scope > section > h2")].map((t) => t.textContent)) : new Set() });
    zone.replaceChildren(frais);
  }
  let minuteur = null;
  const barre = barreFiltres({ recherche: { placeholder: tr("Titre, usage ou texte"), libelle: tr("Chercher un message") }, puces: { libelle: tr("Destinataire"), valeur: "tous", options: [{ valeur: "tous", libelle: tr("Tous") }, ...destinataires().map(([valeur, libelle]) => ({ valeur, libelle: tr(libelle) }))] }, onchange: (v) => { filtre.recherche = v.recherche; filtre.pour = v.puces; clearTimeout(minuteur); minuteur = setTimeout(dessiner, 200); } });
  dessiner();
  return h(
    "div",
    { class: "lst lst-sec lst-messages", "data-titre": tr("Messages types") },
    teteSection({ titre: tr("Messages types") }),
    h("div", { class: "entete" }, h("div", null, h("h1", null, tr("Messages types")), h("p", { class: "sous" }, modeTaxi() ? tr("Au client : confirmation, avis. Au chauffeur : la commission des courses de la veille. À copier depuis une réservation.") : tr("Au client : confirmation, rappel de la veille, avis, météo, réponse à une demande. À copier depuis une réservation ou une demande."))), admin ? h("div", { class: "entete-actions" }, manquants.length ? h("button", { class: "secondaire", type: "button", onclick: ajouterManquants }, tr("Ajouter les modèles manquants")) : null, h("button", { class: "secondaire", type: "button", onclick: remettre }, tr("Remettre ceux de départ")), usagesPerso(reglages()).length ? h("button", { class: "secondaire", type: "button", onclick: () => editeur().then((e) => e.ouvrirUsages(rafraichir), echec) }, tr("Vos usages")) : null, h("button", { class: "principal", type: "button", onclick: () => ouvrir({}) }, tr("Nouveau message"))) : null),
    sousVoucher && sousVoucher.defaut ? h("p", { class: "aide note-voucher" }, tr("Utilisé sous le voucher : le modèle de départ « {titre} ».", { titre: sousVoucher.titre }), admin ? ` ${tr("Ajoutez les modèles manquants pour le modifier.")}` : "") : null,
    tous.length > 4 ? barre.noeud : null,
    zone,
    !tous.length ? h("p", { class: "vide-court" }, tr("Aucun message type.")) : null,
    h("p", { class: "aide" }, `${tous.length > 1 ? tr("Langues :") : tr("Langue :")} ${[...new Set(tous.map((m) => nomLangue(m.langue)))].join(", ")}. ${admin ? "" : tr("Seuls les administrateurs modifient les messages.")}`)
  );
}
