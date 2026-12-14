// La feuille « Dire » (refonte de la coque, 06.12.2026, maquette D-reunie validée par Jérémy) : ouverte par « Dire » au centre de la barre du
// bas (téléphone), « Dire ou coller » en haut de la colonne (ordinateur) ou window.G_DIRE.ouvrir({ dossierId, texte }) depuis un autre écran.
// Chargée à la demande (budget du premier écran). Elle ne réécrit pas l'Assistant : un texte en vrac part à la fonction « agent » comme depuis
// l'écran Assistant (même corps, même registre des réponses en cours, agent-envois.mjs) ; la réponse se lit ici ou dans sa conversation.
// Les suggestions du moment ouvrent des écrans déjà instantanés, sans modèle. Logique sans écran : dire-calc.mjs.
import { etat, peut, moduleActif, modeTaxi, naviguer, nomClient, changerEntite } from "./etat.mjs";
import { h, modal, icone, toast } from "./ui.mjs";
import { tr, N_, langueActive } from "./i18n.mjs";
import { suggestionsDire, corpsDire, refusTexte, lireEnvoi, phaseAttente, ATTENTE_LONGUE_MS, RENVOYABLES, SANS_ASSISTANT, CLE_AIDE_DICTEE, montrerAideDictee, TEXTE_MAX } from "./dire-calc.mjs";
import { lancerEnvoi, suivreEnvoi, oublierEnvoi, pastilleVue } from "./agent-envois.mjs";
import { CAPACITE_SOUVENIR } from "./agent-memoire.mjs";
import { messageQuotaAtteint } from "./quota-ia-calc.mjs";

// Les mêmes textes que l'écran Assistant (views/agent.mjs) pour les mêmes refus : une seule traduction, une seule façon de le dire.
const ERREURS = {
  hors_ligne: N_("Pas de connexion : le message n'est pas parti."),
  credit_epuise: N_("Le service d'IA de l'assistant est indisponible pour l'instant. Le reste de l'outil marche normalement."),
  plafond_du_mois: N_("Le plafond du mois de l'assistant est atteint : il reprend le 1er du mois prochain, ou plus tôt si l'administration relève le plafond."),
  limite_du_jour: N_("Limite d'échanges du jour atteinte : l'assistant reprend demain."),
  agent_eteint: N_("L'onglet Assistant est éteint pour cette entreprise (Réglages)."),
  droit_manquant: N_("Votre rôle ne permet pas d'utiliser l'assistant ici."),
  non_configure: N_("L'assistant n'est pas encore activé sur le serveur."),
  occupe: N_("L'assistant est très demandé : réessayez dans une minute."),
  non_connecte: N_("Votre session a expiré : reconnectez-vous. Votre message reste dans la zone de saisie."),
  coupure: N_("La connexion a coupé pendant la réponse : rouvrez la conversation."),
  arret: N_("Réponse arrêtée."),
  message_invalide: N_("Le message est vide ou trop long."),
};
const texteErreur = (code, detail) => {
  if (code === "quota_atteint") {
    const m = messageQuotaAtteint(detail || {}, langueActive());
    return tr(m.cle, m.valeurs);
  }
  return tr(ERREURS[code] || N_("L'assistant ne répond pas pour l'instant. Votre message reste dans la zone de saisie : renvoyez-le dans un instant."));
};

// Le brouillon de la feuille vit dans la session (effacé à la déconnexion avec les autres « gestion-brouillon: », ui.mjs) ; l'aide de la dictée
// vue une fois, sur l'appareil. Lire localStorage ou sessionStorage peut lever (stockage bloqué) : tout passe par ces deux fonctions.
// Une place par entreprise et par dossier (« aucun » hors dossier) : fermer la feuille d'un dossier ne touche jamais au brouillon d'un autre.
const cleBrouillon = (entiteId, dossierId) => `gestion-brouillon:dire:${entiteId || "aucune"}:${dossierId || "aucun"}`;
const stockage = (genre) => (genre === "session" ? window.sessionStorage : window.localStorage);
const lire = (cle, genre) => {
  try {
    return stockage(genre).getItem(cle) || "";
  } catch {
    return "";
  }
};
const ecrire = (cle, valeur, genre) => {
  try {
    if (valeur) stockage(genre).setItem(cle, valeur);
    else stockage(genre).removeItem(cle);
  } catch {
    // stockage refusé (navigation privée) : rien n'est gardé, rien d'autre ne change
  }
};
// Le brouillon garde son entreprise et son dossier : un texte tapé pour un client ne revient jamais relié à un autre.
const lireBrouillon = (entiteId, dossierId) => lire(cleBrouillon(entiteId, dossierId), "session");
const garderBrouillon = (entiteId, dossierId, texte) => ecrire(cleBrouillon(entiteId, dossierId), String(texte || "").trim() ? String(texte) : "", "session");
const nouvelEnvoi = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}`);

// L'Assistant fermé pour la visite après un refus (crédit, plafond, quota, droit) : la feuille le dit dès l'ouverture suivante.
let assistantFerme = null;
// Une seule feuille à la fois : un second appel la remet au premier plan avec son texte.
let ouverte = null;

// `ctx` vient de app.mjs (sans import circulaire) : agentVisible(), voitEncaisser(), telephone().
export function ouvrirDire({ dossierId = null, texte = "" } = {}, ctx) {
  if (ouverte) return ouverte.reprendre({ dossierId, texte });
  const telephone = ctx.telephone();
  const assistant = ctx.agentVisible();
  const dossier = dossierId && etat.db ? etat.db.dossiers.find((d) => d.id === dossierId) || null : null;
  const client = dossier ? etat.db.clients.find((c) => c.id === dossier.client_id) || null : null;
  let lie = dossier ? dossier.id : null;
  // L'entreprise de la feuille : le brouillon et la réponse lui restent, même si le menu change d'entreprise entre-temps.
  const entite = etat.entiteId;
  let envoi = null;
  let envoiId = null;
  let desabonner = null;
  let minuterie = null;
  let debut = 0;
  let annulee = false;
  let fermee = false;

  // ---- Au repos : suggestions, nouveau dossier, signaler, puis le champ ----
  let quitteEcran = false;
  const aller = (hash) => ((quitteEcran = true), fermer(), naviguer(hash));
  const suggestions = suggestionsDire({ pointDuSoir: moduleActif("reservations"), encaisser: ctx.voitEncaisser() });
  const listeSuggestions = h(
    "ul",
    { class: "dire-sugg", "aria-label": tr("Réponses tout de suite") },
    suggestions.map((s) => h("li", null, h("button", { type: "button", "data-sugg": s.cle, onclick: () => aller(s.href) }, h("span", null, tr(s.libelle)), icone("chevron-droite", 18))))
  );
  const nouveau = peut("dossiers.ecrire") ? h("button", { type: "button", class: "secondaire dire-nouveau", onclick: () => aller("#/dossiers/nouveau") }, icone("ajouter", 18), h("span", null, modeTaxi() ? tr("Nouvelle course") : tr("Nouveau dossier"))) : null;
  const signaler =
    typeof window !== "undefined" && window.G_SIGNALER && typeof window.G_SIGNALER.ouvrir === "function"
      ? h("button", { type: "button", class: "secondaire dire-signaler", onclick: () => (fermer(), window.G_SIGNALER.ouvrir({ ecran: location.hash || "#/", dossierId: lie })) }, icone("drapeau", 18), h("span", null, tr("Ce truc ne va pas")))
      : null;
  const paire = nouveau || signaler ? h("div", { class: ["dire-paire", nouveau && signaler ? "deux" : ""].filter(Boolean).join(" ") }, nouveau, signaler) : null;

  const aideVue = lire(CLE_AIDE_DICTEE, "local") === "1";
  const aide = montrerAideDictee({ telephone, dejaVue: aideVue });
  if (aide) ecrire(CLE_AIDE_DICTEE, "1", "local");
  const placeholder = aide ? tr("Touchez le micro du clavier pour dicter") : client ? tr("Pour {nom} : ce qui change…", { nom: nomClient(client) }) : tr("Un message à coller, ou ce qui change");
  const champ = h("textarea", { id: "dire-champ", class: "dire-champ", rows: "2", placeholder, autocomplete: "off", autocapitalize: "sentences", "aria-label": tr("Dire ou coller"), "data-autofocus": assistant ? "" : null });
  champ.value = texte || lireBrouillon(entite, lie);
  const note = h("p", { class: "dire-note", role: "status", "aria-live": "polite", hidden: true });
  const dire = (message, { erreur = false } = {}) => {
    note.textContent = message || "";
    note.hidden = !message;
    note.classList.toggle("erreur", !!erreur);
    // La note est dans le bloc collé en bas : sa hauteur change ce qui tient au-dessus (relecture du 07.12.2026).
    tenir();
  };
  const coller = h("button", { type: "button", class: "secondaire dire-coller", onclick: () => collerTexte() }, icone("coller", 18), h("span", null, tr("Coller")));
  const envoyerBouton = h("button", { type: "submit", class: "principal dire-envoyer" }, tr("Envoyer"));
  const formulaire = h(
    "form",
    { class: "dire-compo", autocomplete: "off", onsubmit: (e) => (e.preventDefault(), envoyer()) },
    note,
    champ,
    h("div", { class: "dire-ligne" }, coller, envoyerBouton)
  );
  champ.addEventListener("keydown", (e) => {
    // Ordinateur : Entrée envoie, Maj+Entrée va à la ligne. Au téléphone, Entrée va à la ligne (un message collé en a plusieurs).
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing && !ctx.telephone()) (e.preventDefault(), envoyer());
  });
  // Clavier ouvert (classe posée par ui.mjs, suivreClavier) : le champ grandit moins, le reste défile dedans.
  const clavierOuvert = () => document.documentElement.classList.contains("clavier");
  const ajuster = () => {
    champ.style.height = "auto";
    champ.style.height = `${Math.min(champ.scrollHeight + 2, clavierOuvert() ? 120 : 240)}px`;
    tenir();
  };
  // Clavier ouvert, la feuille doit tenir sans défiler : sinon le champ collé en bas coupe les raccourcis en deux (vu au simulateur,
  // 07.12.2026). Ils s'effacent alors le temps du clavier (classe « serre ») et reviennent clavier fermé. Mesuré à chaque changement.
  function tenir() {
    const m = champ.closest(".modal");
    const d = champ.closest(".modal-defile");
    if (!m || !d) return;
    const avant = m.classList.contains("serre");
    m.classList.remove("serre");
    if (!clavierOuvert()) return;
    // Une ligne de marge avant de les rendre : un champ qui passe de deux à trois lignes et revient ne les fait pas clignoter.
    const manque = d.scrollHeight - d.clientHeight;
    if (manque > 1 || (avant && manque > -24)) m.classList.add("serre");
  }
  champ.addEventListener("input", () => (ajuster(), note.classList.contains("erreur") && dire("")));

  const sansAssistant = h("p", { class: "dire-note" }, tr("L'Assistant n'est pas allumé ici : les raccourcis ci-dessus marchent sans lui."));
  const repos = h("div", { class: "dire-repos" }, listeSuggestions, paire, assistant ? formulaire : sansAssistant);

  // ---- En attente, puis la réponse ----
  const zone = h("div", { class: "dire-zone", hidden: true, "aria-live": "polite" });
  const pour = client ? h("p", { class: "dire-pour" }, tr("Pour"), " ", h("strong", null, nomClient(client)), dossier.ref ? h("span", { class: "ref" }, ` ${dossier.ref}`) : null) : null;
  const contenu = h("div", { class: "dire-contenu" }, pour, repos, zone);

  const ferme = modal(tr("Dire ou coller"), contenu, { protege: false, classe: "dire", ferme: () => quitter() });
  document.documentElement.classList.add("dire-ouvert");
  ajuster();
  const vv = window.visualViewport;
  if (vv) vv.addEventListener("resize", ajuster);
  const placerCurseur = () => champ.setSelectionRange && champ.setSelectionRange(champ.value.length, champ.value.length);
  if (champ.value) placerCurseur();

  function fermer() {
    if (!fermee) ferme();
  }
  // Fermée (croix, retour, fond, Échap, lien) : le texte non envoyé reste pour la prochaine ouverture ; une réponse en cours continue et
  // arrive dans l'Assistant (pastille de l'onglet).
  function quitter() {
    fermee = true;
    ouverte = null;
    document.documentElement.classList.remove("dire-ouvert");
    window.removeEventListener("online", reseau);
    window.removeEventListener("offline", reseau);
    arreterRelecture();
    if (vv) vv.removeEventListener("resize", ajuster);
    // Pendant une réponse, seul ce qui a été ajouté après l'envoi est gardé (le texte parti n'est pas un brouillon).
    garderBrouillon(entite, lie, envoi && !envoi.fini && champ.value.trim() === (envoi.texteDire || "") ? "" : champ.value);
    clearInterval(minuterie);
    // Une réponse en cours garde son écoute : un échec arrivé après la fermeture remet le texte en brouillon (finir).
    if (desabonner && !(envoi && !envoi.fini)) desabonner();
    if (!quitteEcran) retourFocus();
    if (envoi && !envoi.fini && !annulee) {
      const parti = envoi;
      toast(tr("La réponse arrivera dans l'Assistant."), false, { action: tr("Ouvrir"), faire: () => ouvrirConversation(parti) });
    }
  }

  // La conversation d'une réponse, dans son entreprise (le menu a pu changer d'entreprise depuis l'envoi) ; sans conversation encore, l'Assistant.
  function ouvrirConversation(parti) {
    if (parti.entiteId && parti.entiteId !== etat.entiteId) changerEntite(parti.entiteId, { naviguer: false });
    naviguer(parti.conversationId ? `#/agent/${parti.conversationId}` : "#/agent");
  }
  // Rendre le focus au bouton qui a ouvert la feuille (le champ d'amorce du clavier iPhone n'existe plus), sauf après un changement d'écran.
  const retourFocus = () => {
    const b = ctx.retour && ctx.retour();
    if (b && document.contains(b) && b.getClientRects().length) b.focus({ preventScroll: true });
  };

  // Hors connexion : la feuille le dit, rien ne part, le texte reste.
  const horsLigne = () => navigator.onLine === false;
  // L'app installée sur iPhone, juste ouverte, peut se dire hors ligne un instant sans jamais envoyer « online » ensuite (vu au simulateur,
  // 07.12.2026 : la note restait affichée en ligne). Tant que la note est là, on relit l'état chaque seconde.
  let relecture = null;
  const arreterRelecture = () => (clearInterval(relecture), (relecture = null));
  function reseau() {
    if (!assistant || envoi || fermee) return arreterRelecture();
    if (horsLigne()) {
      dire(tr("Pas de connexion : rien ne part. Votre texte reste ici."));
      if (!relecture) relecture = setInterval(() => !horsLigne() && reseau(), 1000);
      return;
    }
    arreterRelecture();
    if (note.textContent === tr("Pas de connexion : rien ne part. Votre texte reste ici.")) dire("");
  }
  window.addEventListener("online", reseau);
  window.addEventListener("offline", reseau);
  reseau();
  if (assistant && assistantFerme && !horsLigne()) dire(texteErreur(assistantFerme.code, assistantFerme.detail), { erreur: true });

  // ---- Coller : le collage du navigateur demande un toucher, on ne le cache pas ----
  async function collerTexte() {
    let lu = null;
    try {
      lu = navigator.clipboard && navigator.clipboard.readText ? await navigator.clipboard.readText() : null;
    } catch {
      lu = null;
    }
    if (lu === null) {
      dire(tr("Le navigateur ne donne pas le presse-papiers : touchez le champ longuement, puis « Coller »."));
      champ.focus();
      return;
    }
    if (!lu.trim()) return void dire(tr("Rien à coller : le presse-papiers est vide."));
    champ.value = champ.value.trim() ? `${champ.value.trimEnd()}\n${lu.trim()}` : lu.trim();
    ajuster();
    dire("");
    // Le texte collé se relit avant de partir : rien ne part sans « Envoyer ».
    envoyerBouton.focus({ preventScroll: true });
  }

  // ---- Envoyer à l'Assistant ----
  function envoyer() {
    if (envoi) return;
    const texteEnvoye = champ.value.trim();
    const refus = refusTexte(texteEnvoye);
    if (refus === "vide") return void champ.focus();
    if (refus === "trop_long") return void dire(tr("Le texte dépasse {n} caractères : raccourcissez-le.", { n: TEXTE_MAX.toLocaleString(langueActive() === "en" ? "en-US" : "fr-FR") }), { erreur: true });
    if (horsLigne()) return void dire(tr("Pas de connexion : rien ne part. Votre texte reste ici."), { erreur: true });
    // Le même texte renvoyé après un échec garde son identifiant : le serveur ne le garde qu'une fois (migration 141).
    if (!envoiId || envoiId.texte !== texteEnvoye) envoiId = { texte: texteEnvoye, id: nouvelEnvoi() };
    const corps = corpsDire({ entiteId: entite, texte: texteEnvoye, dossierId: lie, langue: langueActive(), envoiId: envoiId.id, capacites: [CAPACITE_SOUVENIR, "reglages_outil"] });
    const executer = (surEvenement) => etat.store.agentEnvoyer(corps, surEvenement).catch(() => ({ erreur: "coupure" }));
    // Une clé à la feuille (pas « nouvelle », celle de l'écran Assistant) : une conversation neuve ouverte là-bas ne prend pas cette réponse.
    // Elle suit l'id de la conversation dès sa création (agent-envois.mjs), où l'écran Assistant la retrouve.
    // Ce qui doit avoir lieu même si personne ne regarde, comme pour l'écran Assistant : bandeau du crédit relu, titre de la conversation au
    // nom du client dès qu'une carte le donne.
    const apres = async (x) => {
      (await import("./views/bandeau-credit.mjs")).rafraichirBandeauCredit();
      if (!x.conversationId || !etat.store.agentFil || !etat.store.agentMajConversation) return;
      const lu = await etat.store.agentFil(x.conversationId).catch(() => null);
      const titre = ((await etat.store.agentConversations(entite).catch(() => null)) || []).find((c) => c.id === x.conversationId);
      // agent-calc.mjs est gros (47 Ko) : chargé seulement ici, après la réponse, hors du paquet de la feuille.
      const { titreAutomatique, nomDepuisCartes } = await import("./agent-calc.mjs");
      const nom = lu && titre && titreAutomatique(titre.titre) ? nomDepuisCartes(lu.cartes) : "";
      if (nom && nom !== titre.titre) await etat.store.agentMajConversation(x.conversationId, { titre: nom }).catch(() => null);
    };
    const lance = lancerEnvoi({ cle: `dire-${envoiId.id}`, executer, apres });
    if (!lance) return void dire(tr("Une autre demande à l'Assistant est en cours : attendez sa réponse, votre texte reste ici."), { erreur: true });
    lance.entiteId = entite;
    lance.conversationId = null;
    // Le texte rappelé au-dessus de la réponse (« Vous : … »).
    lance.texteDire = texteEnvoye;
    envoi = lance;
    annulee = false;
    assistantFerme = null;
    debut = Date.now();
    champ.blur();
    dire("");
    repos.hidden = true;
    zone.hidden = false;
    dessinerAttente(texteEnvoye);
    desabonner = suivreEnvoi(envoi, (ev) => (ev.t === "__fin" ? finir() : majAttente()));
    minuterie = setInterval(majAttente, 1000);
    // L'écran Assistant arrive pendant l'attente : une carte s'y ouvre sans second temps de chargement.
    import("./views/agent.mjs").catch(() => {});
  }

  const ditBloc = (t) => h("p", { class: "dire-dit" }, h("span", { class: "dire-dit-titre" }, tr("Vous :")), " ", t.length > 140 ? `${t.slice(0, 140)}…` : t);
  let attenteStatut = null;
  let attenteTexte = null;
  let attenteLong = null;
  let attenteActions = null;
  function dessinerAttente(t) {
    attenteStatut = h("p", { class: "dire-statut" }, h("span", { class: "dire-points", "aria-hidden": "true" }, h("i"), h("i"), h("i")), h("span", null, tr("L'Assistant lit votre message…")));
    attenteTexte = h("div", { class: "dire-reponse", hidden: true });
    attenteLong = h("p", { class: "dire-note", hidden: true }, tr("C'est plus long que d'habitude. Vous pouvez fermer : la réponse arrivera dans l'Assistant."));
    attenteActions = h("div", { class: "dire-actions" }, h("button", { type: "button", class: "secondaire", onclick: () => annuler() }, tr("Annuler")), h("button", { type: "button", class: "lien", onclick: () => fermer() }, tr("Fermer, la réponse viendra")));
    zone.replaceChildren(ditBloc(t), attenteStatut, attenteTexte, attenteLong, attenteActions);
    majAttente();
  }
  function majAttente() {
    if (!envoi || envoi.fini || !attenteStatut) return;
    const e = lireEnvoi(envoi);
    if (e.texte.trim()) (attenteTexte.textContent = e.texte), (attenteTexte.hidden = false);
    const longue = phaseAttente(Date.now() - debut) === "longue";
    attenteLong.hidden = !longue;
    zone.classList.toggle("longue", longue);
  }

  // « Annuler » : la réponse s'arrête côté serveur (comme le bouton Arrêter de l'Assistant), le texte revient dans le champ. Avant que la
  // conversation existe (premières centaines de millisecondes), l'arrêt part dès qu'elle est créée.
  // Rend vrai si le serveur a bien arrêté la réponse.
  const demanderArret = async (entiteId, id) => {
    let rep = null;
    const r = await etat.store.agentEnvoyer({ entite_id: entiteId, conversation_id: id, arreter: true }, (ev) => ev && ev.t === "arret" && (rep = ev)).catch(() => null);
    return !!r && !r.erreur && !!rep && rep.ok === true;
  };
  function annuler() {
    if (!envoi || envoi.fini) return;
    annulee = true;
    if (desabonner) desabonner();
    clearInterval(minuterie);
    const parti = envoi;
    envoi = null;
    desabonner = null;
    // Un renvoi du même texte est une nouvelle demande : nouvel identifiant (sinon le serveur répond « déjà reçu »).
    envoiId = null;
    // La réponse arrêtée n'est pas une réponse à lire : elle ne compte pas dans la pastille. Un arrêt refusé (réponse déjà finie, réseau) le dit,
    // et la réponse reste à lire dans l'Assistant.
    const issue = (ok) => {
      if (ok) return void parti.promesse.then(() => oublierEnvoi(parti));
      toast(tr("L'arrêt n'a pas pu être demandé : la réponse continue."), true, { action: tr("Ouvrir"), faire: () => ouvrirConversation(parti) });
    };
    if (parti.conversationId) demanderArret(parti.entiteId, parti.conversationId).then(issue);
    else {
      const stop = suivreEnvoi(parti, (ev) => {
        if (ev.t === "conversation" && ev.id) (stop(), demanderArret(parti.entiteId, ev.id).then(issue));
        else if (ev.t === "__fin") (stop(), issue(false));
      });
    }
    revenirAuRepos(tr("Demande annulée. Votre texte est resté ici."));
  }
  function revenirAuRepos(message, erreur = false) {
    zone.hidden = true;
    zone.replaceChildren();
    repos.hidden = false;
    if (assistant) dire(message, { erreur });
    if (!fermee) (champ.focus({ preventScroll: true }), placerCurseur());
  }

  function finir() {
    clearInterval(minuterie);
    if (desabonner) desabonner();
    desabonner = null;
    const parti = envoi;
    const e = lireEnvoi(parti);
    envoi = null;
    if (annulee) return;
    if (e.etat === "erreur") {
      oublierEnvoi(parti);
      if (SANS_ASSISTANT.includes(e.erreur)) assistantFerme = { code: e.erreur, detail: e.detail };
      // Feuille déjà fermée (« la réponse viendra ») : le message n'est pas parti, il revient en brouillon et un message le dit.
      if (fermee) {
        if (!lireBrouillon(entite, lie)) garderBrouillon(entite, lie, parti.texteDire || "");
        return void toast(texteErreur(e.erreur, e.detail), true, entite === etat.entiteId ? { action: tr("Dire ou coller"), faire: () => window.G_DIRE && window.G_DIRE.ouvrir({ dossierId: lie }) } : {});
      }
      return revenirAuRepos(texteErreur(e.erreur, e.detail), true);
    }
    // Envoyé : le texte a quitté le champ (sauf ce qu'un autre écran y a ajouté pendant l'attente).
    if (champ.value.trim() === (parti.texteDire || "")) champ.value = "";
    if (fermee) return;
    envoiId = null;
    garderBrouillon(entite, lie, champ.value);
    if (e.ouvrir === "conversation") {
      // Une réponse sans conversation suivie ici (renvoi « déjà reçu ») : l'écran Assistant la relit en base, elle ne reste pas en pastille.
      if (!parti.conversationId) oublierEnvoi(parti);
      return aller(`#/agent/${e.conversationId}`);
    }
    // Un texte seul : lu ici, la conversation est marquée vue.
    oublierEnvoi(parti);
    if (e.conversationId) {
      pastilleVue(e.conversationId);
      if (typeof etat.store.agentReponseVue === "function") etat.store.agentReponseVue(e.conversationId).catch(() => {});
    }
    zone.replaceChildren(
      ditBloc(parti.texteDire || ""),
      h("div", { class: "dire-reponse" }, e.texte.trim()),
      h(
        "div",
        { class: "dire-actions" },
        e.conversationId ? h("button", { type: "button", class: "principal", onclick: () => aller(`#/agent/${e.conversationId}`) }, tr("Ouvrir la conversation")) : null,
        h("button", { type: "button", class: "secondaire", onclick: () => revenirAuRepos("") }, tr("Dire autre chose"))
      )
    );
  }

  ouverte = {
    reprendre({ dossierId: autre, texte: t }) {
      // Un autre dossier : la feuille repart pour lui (son nom en tête, son lien), le texte non envoyé est gardé en brouillon.
      if (autre && autre !== lie && !envoi) return (fermer(), ouvrirDire({ dossierId: autre, texte: t }, ctx));
      // Une réponse affichée laisse la place au champ ; un texte apporté s'ajoute à ce qui est tapé, sans l'écraser. Pendant une réponse en
      // cours, il attend dans le champ et paraît au retour.
      if (!envoi && !zone.hidden) revenirAuRepos("");
      if (t && !champ.value.includes(t)) champ.value = champ.value.trim() ? `${champ.value.trimEnd()}\n${t}` : t;
      ajuster();
      if (!envoi) (champ.focus({ preventScroll: true }), placerCurseur());
    },
  };
  return ouverte;
}
