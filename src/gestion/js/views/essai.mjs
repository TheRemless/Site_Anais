// « Demander un essai » (constat MR-01, migration 194) : l'écran public, lisible sans compte, ouvert depuis l'écran de connexion.
// La vente se fait après un appel (décision du 29.11.2026) : le prospect laisse de quoi être rappelé, la fonction demande-essai dépose sa
// demande et prévient l'éditeur. Aucun mot de passe, aucun paiement, aucun prix ; aucune organisation ni aucun compte créé ici.
// Tout texte saisi est posé en texte (h(), textContent), jamais en HTML. La vérification anti-robot (Cloudflare Turnstile) ne se charge que sur
// cet écran, et seulement quand la plateforme a posé sa clé ; sans clé, le formulaire dit qu'il n'est pas encore ouvert.
import { etat } from "../etat.mjs";
import { h, champ, erreurChamp, focusPremiereErreur } from "../ui.mjs";
import { tr, langueActive, localeActive } from "../i18n.mjs";
import { indicatifDuPays } from "../defauts-organisation.mjs";
import { codesPays, AUTRE_PAYS, activites, validerEssai, issueEnvoi, paysDuNavigateur, LIMITES } from "../essai-calc.mjs";
import { MODELES } from "../modeles-metier.mjs";

const TURNSTILE = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
// Les réponses déjà tapées survivent à un changement de langue (l'écran est refait) et à un rechargement de l'écran, pas à la fermeture de l'onglet.
let brouillon = null;
let cleEnvoi = null;

function feuilleDeStyle() {
  if (document.getElementById("css-essai")) return;
  document.head.append(h("link", { id: "css-essai", rel: "stylesheet", href: new URL("css/essai.css", document.baseURI).href }));
}

// Le script de Cloudflare, une seule fois. Rend window.turnstile, ou null s'il ne vient pas (bloqueur, réseau, politique de sécurité).
let chargementTurnstile = null;
function chargerTurnstile() {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (!chargementTurnstile) {
    chargementTurnstile = new Promise((ok) => {
      const s = h("script", { src: TURNSTILE, async: true, defer: true });
      s.addEventListener("load", () => ok(window.turnstile || null));
      s.addEventListener("error", () => ((chargementTurnstile = null), ok(null)));
      document.head.append(s);
      setTimeout(() => ok(window.turnstile || null), 15000);
    });
  }
  return chargementTurnstile;
}

function nomPays(code) {
  if (code === AUTRE_PAYS) return tr("Autre pays");
  try {
    return new Intl.DisplayNames([localeActive()], { type: "region" }).of(code) || code;
  } catch {
    return code;
  }
}

function ecranSimple(titre, texte, langues, ...autres) {
  return h("div", { class: "connexion essai" }, h("h1", null, titre), h("p", { class: "sous" }, texte), ...autres, h("p", null, h("a", { class: "essai-lien", href: "#/" }, tr("Retour à la connexion"))), langues);
}

// `langues` : le choix de la langue de l'écran de connexion (app.mjs), déjà relié au rendu.
export function vueEssai({ langues = null } = {}) {
  feuilleDeStyle();
  const zone = h("div", { class: "connexion essai", "aria-busy": "true" }, h("h1", null, tr("Demander un essai")), h("p", { class: "sous", role: "status" }, tr("Chargement…")));
  const racine = h("div", null, zone);
  racine.garder = () => {};
  const charger = async () => {
    const cfg = await etat.store.configEssai();
    // Pas de réponse avec le navigateur hors ligne : le réseau. Sinon (fonction absente, origine refusée, panne) : le formulaire lui-même (R393-07).
    const horsLigne = !cfg && navigator.onLine === false;
    if (!cfg || cfg.indisponible) {
      const reessayer = h("button", { class: "secondaire", type: "button", onclick: () => charger() }, tr("Réessayer"));
      const texte = horsLigne ? tr("Pas de connexion pour l'instant. Le formulaire s'affichera quand le réseau reviendra.") : tr("Le formulaire n'est pas disponible pour l'instant. Réessayez plus tard.");
      racine.replaceChildren(ecranSimple(tr("Demander un essai"), texte, langues, h("div", { class: "actions gauche" }, reessayer)));
      if (horsLigne) window.addEventListener("online", () => racine.isConnected && charger(), { once: true });
      return;
    }
    if (!cfg.pret) {
      racine.replaceChildren(ecranSimple(tr("Demander un essai"), tr("Les demandes d'essai ne sont pas ouvertes pour l'instant. Revenez dans quelques jours."), langues));
      return;
    }
    const f = formulaire(cfg, langues);
    racine.replaceChildren(f);
    racine.garder = () => f.garder();
  };
  charger();
  return racine;
}

function formulaire(cfg, langues) {
  const b = brouillon || {};
  if (!cleEnvoi) cleEnvoi = crypto.randomUUID();
  const nom = h("input", { id: "essai-nom", required: true, maxlength: LIMITES.nom, autocomplete: "name", value: b.nom || "" });
  const agence = h("input", { id: "essai-agence", required: true, maxlength: LIMITES.agence, autocomplete: "organization", value: b.agence || "" });
  const email = h("input", { id: "essai-email", type: "email", required: true, maxlength: LIMITES.email, autocomplete: "email", inputmode: "email", spellcheck: "false", value: b.email || "" });
  const codes = codesPays().sort((x, y) => (x === AUTRE_PAYS ? 1 : y === AUTRE_PAYS ? -1 : nomPays(x).localeCompare(nomPays(y), localeActive())));
  const pays = h("select", { id: "essai-pays", required: true, autocomplete: "country" }, h("option", { value: "" }, tr("Choisir")), ...codes.map((c) => h("option", { value: c }, nomPays(c))));
  pays.value = b.pays ?? paysDuNavigateur(navigator.languages || [navigator.language]);
  const indicatif = h("input", { id: "essai-indicatif", type: "tel", required: true, maxlength: 5, inputmode: "tel", autocomplete: "tel-country-code", placeholder: "+…", value: b.indicatif ?? indicatifDuPays(pays.value), "aria-label": tr("Indicatif du pays") });
  let indicatifAuto = !b.indicatif || b.indicatif === indicatifDuPays(b.pays);
  indicatif.addEventListener("input", () => (indicatifAuto = false));
  pays.addEventListener("change", () => {
    if (indicatifAuto || !indicatif.value) indicatif.value = indicatifDuPays(pays.value);
    if (pays.value === AUTRE_PAYS && indicatifAuto) indicatif.value = "";
  });
  const telephone = h("input", { id: "essai-telephone", type: "tel", required: true, maxlength: 30, autocomplete: "tel-national", inputmode: "tel", value: b.telephone || "" });
  const whatsapp = h("input", { id: "essai-whatsapp", type: "checkbox", checked: b.whatsapp !== false });
  const activite = h("select", { id: "essai-activite", required: true }, h("option", { value: "" }, tr("Choisir")), ...activites().map((a) => h("option", { value: a.id }, tr(a.nom))));
  activite.value = b.activite || "";
  const aideActivite = h("p", { class: "aide", id: "essai-activite-aide" });
  const decrire = () => {
    const m = MODELES.find((x) => x.id === activite.value);
    aideActivite.textContent = m ? tr(m.description) : activite.value === "autre" ? tr("Dites-en deux mots dans le message.") : "";
  };
  activite.setAttribute("aria-describedby", "essai-activite-aide");
  activite.addEventListener("change", decrire);
  decrire();
  const personnes = h("input", { id: "essai-personnes", type: "number", required: true, min: 1, max: LIMITES.personnes, step: 1, inputmode: "numeric", value: b.personnes || "" });
  const message = h("textarea", { id: "essai-message", rows: 4, maxlength: LIMITES.message }, b.message || "");
  const compteur = h("p", { class: "aide essai-compteur", "aria-live": "polite" });
  const compter = () => (compteur.textContent = tr("{n} caractères sur {max}", { n: Array.from(message.value).length, max: LIMITES.message }));
  message.addEventListener("input", compter);
  compter();
  const consentement = h("input", { id: "essai-consentement", type: "checkbox", required: true, checked: b.consentement === true });
  // Champ leurre : hors de l'écran, hors du clavier et des lecteurs d'écran. Une personne ne le voit pas, un robot le remplit.
  // Nom et libellé sans rien de ce qu'un remplissage automatique cherche (site, adresse, URL…) : seul un robot le remplit (R393-14).
  const leurre = h("input", { id: "essai-controle", name: "controle_vide", type: "text", tabindex: "-1", autocomplete: "off", "data-lpignore": "true", "data-1p-ignore": "true", value: "" });
  const zoneTurnstile = h("div", { class: "essai-turnstile" });
  const statut = h("p", { class: "essai-statut", role: "status", "aria-live": "polite" });
  const bouton = h("button", { class: "principal", type: "submit" }, tr("Envoyer la demande"));

  const valeurs = () => ({ nom: nom.value, agence: agence.value, email: email.value, pays: pays.value, indicatif: indicatif.value, telephone: telephone.value, whatsapp: whatsapp.checked, activite: activite.value, personnes: personnes.value === "" ? "" : Number(personnes.value), message: message.value, consentement: consentement.checked, controle_vide: leurre.value });
  const controles = { nom, agence, email, pays, telephone, activite, personnes, message, consentement };
  // Une erreur s'efface dès que la personne corrige le champ (l'envoi suivant revérifie tout).
  for (const c of Object.values(controles)) for (const ev of ["input", "change"]) c.addEventListener(ev, () => c.getAttribute("aria-invalid") === "true" && erreurChamp(c, null));
  indicatif.addEventListener("input", () => telephone.getAttribute("aria-invalid") === "true" && erreurChamp(telephone, null));

  let jeton = null;
  let widget = null;
  let turnstile = null;
  const verifie = !!cfg.cle_site;
  if (verifie) {
    zoneTurnstile.append(h("p", { class: "aide" }, tr("Chargement de la vérification anti-robot…")));
    chargerTurnstile().then((t) => {
      zoneTurnstile.replaceChildren();
      if (!t) return void zoneTurnstile.append(h("p", { class: "erreur-champ", role: "alert" }, tr("La vérification anti-robot ne s'est pas chargée. Un bloqueur de contenu peut l'empêcher : désactivez-le pour cette page, puis rechargez.")));
      turnstile = t;
      widget = t.render(zoneTurnstile, {
        sitekey: cfg.cle_site,
        language: langueActive(),
        action: "demande-essai",
        callback: (x) => (jeton = x),
        "expired-callback": () => (jeton = null),
        "error-callback": () => ((jeton = null), true),
      });
    });
  }
  const refaireVerification = () => {
    jeton = null;
    if (turnstile && widget !== null) turnstile.reset(widget);
  };

  let envoiEnCours = false;
  const form = h(
    "form",
    {
      class: "essai-form",
      novalidate: true,
      // Pas de restauration par le navigateur au rechargement (les cases reprenaient leur ancien état) ; chaque champ garde son autocomplete.
      autocomplete: "off",
      onsubmit: async (e) => {
        e.preventDefault();
        if (envoiEnCours) return;
        statut.textContent = "";
        statut.classList.remove("erreur");
        for (const c of Object.values(controles)) erreurChamp(c, null);
        const { erreurs, corps } = validerEssai(valeurs(), { langue: langueActive(), cle: cleEnvoi, jeton });
        for (const [k, m] of Object.entries(erreurs)) erreurChamp(controles[k], tr(m));
        if (!corps) return void focusPremiereErreur(form);
        if (verifie && !jeton) {
          statut.classList.add("erreur");
          statut.textContent = tr("La vérification anti-robot n'est pas encore faite. Attendez qu'elle soit cochée, puis renvoyez.");
          return;
        }
        if (navigator.onLine === false) {
          statut.classList.add("erreur");
          statut.textContent = tr(issueEnvoi(null).texte);
          return;
        }
        envoiEnCours = true;
        bouton.disabled = true;
        form.setAttribute("aria-busy", "true");
        bouton.textContent = tr("Envoi…");
        const issue = issueEnvoi(await etat.store.demanderEssai(corps));
        envoiEnCours = false;
        bouton.disabled = false;
        form.removeAttribute("aria-busy");
        bouton.textContent = tr("Envoyer la demande");
        if (issue.type === "ok") {
          const fin = confirmation(cfg, corps.email);
          brouillon = null;
          cleEnvoi = null;
          form.closest(".essai").replaceWith(fin);
          fin.querySelector("h1").focus();
          return;
        }
        if (issue.type === "ferme") {
          form.closest(".essai").replaceWith(ecranSimple(tr("Demander un essai"), tr("Les demandes d'essai ne sont pas ouvertes pour l'instant. Revenez dans quelques jours."), langues));
          return;
        }
        // Le serveur vérifie le jeton avant les quotas et l'écriture : après toute réponse autre que « reçue », le jeton est usé.
        refaireVerification();
        if (issue.champ && controles[issue.champ]) erreurChamp(controles[issue.champ], tr("Réponse refusée : vérifiez ce champ."));
        statut.classList.add("erreur");
        statut.textContent = tr(issue.texte);
        if (issue.champ && controles[issue.champ]) focusPremiereErreur(form);
      },
    },
    champ(tr("Votre nom"), nom),
    champ(tr("Nom de l'agence"), agence),
    champ(tr("Adresse e-mail"), email),
    champ(tr("Pays"), pays),
    // La case WhatsApp dans son propre bloc : l'erreur du numéro (erreurChamp, en fin de bloc) se pose juste sous le numéro (R393-08).
    h("div", { class: "champ essai-champ-telephone" }, h("label", { for: "essai-telephone" }, tr("Téléphone")), h("div", { class: "essai-telephone" }, indicatif, telephone)),
    h("div", { class: "champ" }, h("label", { class: "case" }, whatsapp, tr("Ce numéro est aussi sur WhatsApp"))),
    h("div", { class: "champ" }, h("label", { for: "essai-activite" }, tr("Type d'activité")), activite, aideActivite),
    champ(tr("Nombre de personnes qui utiliseraient l'outil"), personnes),
    h("div", { class: "champ" }, h("label", { for: "essai-message" }, tr("Message (facultatif)")), message, compteur),
    h("div", { class: "essai-leurre", "aria-hidden": "true" }, h("label", { for: "essai-controle" }, tr("Laisser vide")), leurre),
    h("div", { class: "champ" }, h("label", { class: "case case-haut" }, consentement, tr("J'accepte que vous me rappeliez par téléphone ou WhatsApp, ou que vous m'écriviez par e-mail, au sujet de cet essai."))),
    h("p", { class: "aide" }, tr("Vos coordonnées servent seulement à vous rappeler. Elles sont effacées au plus tard six mois après votre demande.")),
    zoneTurnstile,
    statut,
    bouton
  );
  const auRetourDuReseau = () => {
    if (!form.isConnected) return void window.removeEventListener("online", auRetourDuReseau);
    if (statut.classList.contains("erreur")) statut.textContent = tr("Le réseau est revenu. Vous pouvez renvoyer la demande.");
  };
  window.addEventListener("online", auRetourDuReseau);
  const vue = h(
    "div",
    { class: "connexion essai" },
    h("h1", null, tr("Demander un essai")),
    h("p", { class: "sous" }, tr("Laissez vos coordonnées. Nous vous appelons pour voir comment travaille votre agence, puis nous ouvrons votre essai de Gestion.")),
    h("p", { class: "aide" }, tr("Aucun compte à créer et aucun paiement à cette étape.")),
    form,
    h("p", null, h("a", { class: "essai-lien", href: "#/" }, tr("Retour à la connexion"))),
    langues
  );
  vue.garder = () => (brouillon = valeurs());
  return vue;
}

// Ce qui va se passer, sans promesse en dur : le délai vient du réglage de la plateforme (essai_reglages.delai_jours).
function confirmation(cfg, email) {
  const n = cfg.delai_jours;
  return h(
    "div",
    { class: "connexion essai" },
    h("h1", { tabindex: "-1" }, tr("Demande reçue")),
    h("p", { class: "sous" }, n === 1 ? tr("Nous vous appelons le prochain jour ouvré au numéro indiqué.") : tr("Nous vous appelons dans les {n} jours ouvrés au numéro indiqué.", { n })),
    h("h2", null, tr("La suite")),
    h(
      "ol",
      { class: "essai-suite" },
      h("li", null, tr("Pendant l'appel, nous regardons ensemble comment travaille votre agence.")),
      h("li", null, tr("Si l'outil vous convient, nous ouvrons votre espace. Vous recevez un lien pour choisir votre mot de passe.")),
      h("li", null, tr("Vous essayez ensuite Gestion avec vos propres dossiers."))
    ),
    h("p", { class: "aide" }, tr("Si nous ne vous joignons pas, nous écrivons à {email}.", { email })),
    h("p", null, h("a", { class: "essai-lien", href: "#/" }, tr("Retour à la connexion")))
  );
}
