// Confirmation de course (Jérémy, 18.11.2026) : la confirmation écrite sur WhatsApp (« 📢 New booking confirmation: VIP TAXI LANTA, Name:…,
// Date:… ») devient un dossier et sa Booking confirmation. Depuis le 20.11.2026 elle n'a plus d'entrée à elle : on la colle dans l'onglet
// Assistant, l'agent en fait une carte « Course » dont cette fenêtre est la validation (d'un geste, `auto`, ou affichée pour corriger).
// Lecture : confirmation-calc.mjs. Création : creation-course.mjs, la même que l'écran « Nouveau voucher » de Mook. Rien n'est envoyé tout seul :
// l'image se partage ou se télécharge d'un geste, le dossier s'ouvre d'un lien.
import { etat, naviguer, changerEntite, entitesAccessibles, reglagesDe, permissionsDe, nomClient, clientsPartages, sigleDe, organisationActiveId } from "../etat.mjs";
import { confirmationExemple } from "../exemples.mjs";
import { h, modal, toast, icone } from "../ui.mjs";
import { tr, N_ } from "../i18n.mjs";
import { ERREURS_TRAJET } from "./champs-voucher.mjs";
import { aujourdhui, formatDate } from "../calc.mjs";
import { lireConfirmation, erreursConfirmation, entreprisesConfirmation, clientsCandidats, reperesClient, chercherFiches } from "../confirmation-calc.mjs";
import { donneesVoucher, valeursVides } from "../voucher-rapide-calc.mjs";
import { RETOUR_DEPART } from "../trajet-calc.mjs";
import { estBookingConfirmation } from "../taxi-calc.mjs";
import { numeroVoucher } from "../operations-calc.mjs";
import { textesVoucher } from "../textes-voucher.mjs";
import { nomFichierLangue } from "../voucher-langue-calc.mjs";
import { langueDeLaReservation } from "./voucher.mjs";
import { creerCourse } from "./creation-course.mjs";
import { imageVoucher } from "./voucher-envoi.mjs";
import { moyen, partager, enregistrer, copierImage } from "./partage.mjs";

// Exemple en gris : le vrai message de VIP Taxi Lanta chez Anaïs, un message neutre ailleurs (exemples.mjs).

// Les erreurs de l'écran de Mook, en français pour qui colle la confirmation.
const ERREURS = {
  e_vide: N_("À remplir."),
  e_thai: N_("En anglais : le client ne lit pas le thaï."),
  e_date: N_("Date illisible : choisissez-la."),
  e_heure: N_("Heure illisible : choisissez-la."),
  e_adultes: N_("Au moins un adulte."),
  e_passagers: N_("Nombre de passagers absent : indiquez au moins un adulte."),
  e_nombre: N_("Un nombre entier."),
  e_prix: N_("Prix absent ou illisible : écrivez-le en chiffres."),
  e_sieges: N_("Plus de sièges que d'enfants."),
  e_sieges_choix: ERREURS_TRAJET.e_sieges_choix,
  e_tel: N_("Numéro incorrect."),
  e_duree: N_("Durée en heures, par exemple 3."),
};

const entreprises = (marque) => entreprisesConfirmation({ entites: entitesAccessibles(), reglages: (id) => reglagesDe(id), permissions: (id) => permissionsDe(id), marque });

// `texteInitial` : la confirmation collée dans l'Assistant, lue dès l'ouverture. `options` : { auto, surCree }. `auto` crée sans afficher la
// fenêtre si tout est lu (champs valides, entreprise trouvée, client sans ambiguïté) et rend { ok, fait } ; sinon rien n'est créé et la
// fenêtre rend { ok: false, motif }. `surCree(fait)` prend la suite d'une création.
export function ouvrirConfirmation(texteInitial = "", options = {}) {
  const auto = !!options.auto;
  const depart = etat.entiteId;
  let fermer;
  let essai = { clientId: null, dossierId: null, entite: null };
  let lu = null;
  const zone = h("textarea", { id: "cc-texte", rows: 9, placeholder: confirmationExemple(organisationActiveId(), { marque: (entitesAccessibles().find((e) => e.id === etat.entiteId) || {}).nom, devise: (reglagesDe(etat.entiteId) || {}).devise }), autocomplete: "off", spellcheck: "false" });
  const apercu = h("div", { class: "cc-apercu", "aria-live": "polite" });

  // ---- Champs modifiables -------------------------------------------------------------------------------------------------
  const champs = {};
  const erreurs = {};
  const champ = (cle, libelle, controle, classe = "") => {
    controle.id = `cc-${cle}`;
    champs[cle] = controle;
    erreurs[cle] = h("p", { class: "cc-erreur", id: `cc-${cle}-erreur`, role: "alert", hidden: true });
    controle.setAttribute("aria-describedby", `cc-${cle}-erreur`);
    controle.addEventListener("input", () => {
      erreurs[cle].hidden = true;
      controle.removeAttribute("aria-invalid");
    });
    return h("div", { class: `champ ${classe}`.trim() }, h("label", { for: controle.id }, libelle), controle, erreurs[cle]);
  };
  const texte = () => h("input", { type: "text", autocomplete: "off" });
  const nombre = () => h("input", { type: "text", inputmode: "numeric", autocomplete: "off" });
  const blocChamps = h(
    "div",
    { class: "grille-form" },
    champ("nom", tr("Nom du client"), texte()),
    champ("telephone", tr("WhatsApp du client (facultatif)"), h("input", { type: "tel", autocomplete: "off" })),
    champ("date", tr("Date"), h("input", { type: "date" })),
    champ("heure", tr("Heure de prise en charge"), h("input", { type: "time", step: 300 })),
    champ("trajet", tr("Trajet"), h("select", null, h("option", { value: "" }, tr("Aller simple")), h("option", { value: RETOUR_DEPART }, tr("Aller puis retour au point de départ")))),
    champ("pickup", tr("Prise en charge"), texte()),
    champ("dropoff", tr("Dépose"), texte(), "cc-si-simple"),
    champ("programme", tr("Programme (en anglais)"), texte(), "cc-si-retour"),
    champ("duree", tr("Durée en heures (facultatif)"), h("input", { type: "text", inputmode: "decimal", autocomplete: "off" }), "cc-si-retour"),
    champ("vol", tr("Vol ou bateau (facultatif)"), texte()),
    champ("adultes", tr("Adultes"), nombre()),
    champ("enfants", tr("Enfants"), nombre()),
    champ("bagages", tr("Bagages"), texte()),
    // Sièges par type (22.11.2026) : child seats, baby seats, ou « Aucun siège » quand un enfant voyage sans.
    champ("sieges", tr("Sièges enfant"), nombre()),
    champ("sieges_bebe", tr("Sièges bébé"), nombre()),
    champ("sans_siege", tr("Aucun siège"), h("input", { type: "checkbox" }), "cc-case"),
    champ("prix", tr("Prix (payé au chauffeur)"), h("input", { type: "text", inputmode: "decimal", autocomplete: "off" })),
    champ("remarques", tr("Remarque imprimée sur la confirmation de réservation"), h("textarea", { rows: 2 }), "cc-large"),
    champ("notes", tr("Note interne du dossier (jamais imprimée)"), h("textarea", { rows: 2 }), "cc-large")
  );
  const majTrajet = () => {
    const retour = champs.trajet.value === RETOUR_DEPART;
    for (const n of blocChamps.querySelectorAll(".cc-si-simple")) n.hidden = retour;
    for (const n of blocChamps.querySelectorAll(".cc-si-retour")) n.hidden = !retour;
  };
  champs.trajet.addEventListener("change", majTrajet);

  // Entreprise : celle de la ligne de marque (« VIP TAXI LANTA », « SECRET TRAVEL & TOUR »), Taxi par défaut, modifiable.
  const choixEntreprise = h("div", { class: "cc-entreprises" });
  const entrepriseChoisie = () => (choixEntreprise.querySelector("input:checked") || {}).value || null;
  const dessinerEntreprises = (marque) => {
    const { liste, choisie, introuvable } = entreprises(marque);
    choixEntreprise.replaceChildren(...liste.map((e) => h("label", { class: "cc-entreprise" }, h("input", { type: "radio", name: "cc-entreprise", value: e.id, checked: !!choisie && e.id === choisie.id, onchange: () => dessinerClient() }), h("span", null, e.nom))));
    if (introuvable) choixEntreprise.append(h("p", { class: "cc-erreur" }, tr("La confirmation est pour une entreprise où vous ne créez pas de dossier : choisissez-en une.")));
  };

  // Client déjà connu (18.11.2026) : même WhatsApp -> la fiche est choisie d'office, comme avant. Sinon, les fiches au même nom, de l'entreprise
  // ou partagées (ZTP, administration seulement), avec de quoi les reconnaître, et rien de présélectionné : on choisit une fiche ou
  // « Créer un nouveau client » (confirmations sans WhatsApp, Varrin par exemple : pas de doublon, pas d'homonyme servi d'office).
  // La liste des fiches se redessine (pendant la frappe du nom, du WhatsApp ou de la recherche) ; le champ de recherche, lui, reste en place.
  const listeClients = h("div", { class: "cc-fiches", "aria-live": "polite" });
  const recherche = h("input", { id: "cc-recherche-client", type: "search", autocomplete: "off", spellcheck: "false", placeholder: tr("Nom ou WhatsApp") });
  const blocClient = h("div", { class: "cc-client" }, listeClients, h("div", { class: "champ cc-recherche" }, h("label", { for: "cc-recherche-client" }, tr("Chercher un client existant")), recherche));
  let candidats = { parTelephone: null, parNom: [] };
  let fichesAffichees = 0;
  const choixClient = () => (listeClients.querySelector("input[name=cc-client]:checked") || {}).value || "";
  const repere = (c, id) => {
    const r = reperesClient(c, { dossiers: etat.brut.dossiers || [], sigle: c.entite_id !== id ? sigleDe(c.entite_id) : "" });
    return [r.whatsapp ? `WhatsApp ${r.whatsapp}` : tr("sans WhatsApp"), r.ville, r.dernier ? tr("dernier dossier {ref} ({date})", { ref: r.dernier.ref, date: formatDate(r.dernier.date) }) : tr("aucun dossier")].filter(Boolean).join(" · ");
  };
  const texteClient = (c, id) => h("span", null, h("strong", null, nomClient(c)), c.entite_id !== id ? h("span", { class: "etiquette-partage" }, sigleDe(c.entite_id)) : null, h("span", { class: "cc-repere" }, repere(c, id)));
  const ligneClient = (c, id, coche) => h("label", { class: "case cc-candidat" }, h("input", { type: "radio", name: "cc-client", value: c.id, checked: coche }), texteClient(c, id));
  const dessinerClient = () => {
    const id = entrepriseChoisie();
    // Le choix déjà fait est gardé quand la liste se redessine et que la fiche y est encore.
    const avant = choixClient();
    const sources = id ? { propres: etat.brut.clients.filter((c) => c.entite_id === id && !c.nom_seul), partages: clientsPartages(id), dossiers: etat.brut.dossiers || [] } : null;
    candidats = sources ? clientsCandidats({ nom: champs.nom.value, telephone: champs.telephone.value, ...sources }) : { parTelephone: null, parNom: [] };
    const q = recherche.value.trim();
    const trouvees = sources && q ? chercherFiches({ q, ...sources }) : [];
    const nouveau = () => h("label", { class: "case" }, h("input", { type: "radio", name: "cc-client", value: "nouveau" }), tr("Créer un nouveau client"));
    const contenu = q
      ? trouvees.length
        ? [h("p", null, tr("Fiches trouvées pour « {q} » :", { q })), ...trouvees.map((c) => ligneClient(c, id, false)), nouveau()]
        : [h("p", { class: "aide" }, tr("Aucune fiche pour « {q} ».", { q }))]
      : candidats.parTelephone
        ? [h("p", null, tr("Client déjà connu (même WhatsApp) :")), ligneClient(candidats.parTelephone, id, true), nouveau()]
        : candidats.parNom.length
          ? [h("p", null, candidats.parNom.length > 1 ? tr("Plusieurs fiches ressemblent à ce nom : choisissez la bonne, ou un nouveau client.") : tr("Une fiche ressemble à ce nom : est-ce le même client ?")), ...candidats.parNom.map((c) => ligneClient(c, id, false)), nouveau()]
          : [];
    fichesAffichees = q ? trouvees.length : candidats.parTelephone ? 1 : candidats.parNom.length;
    listeClients.replaceChildren(...contenu);
    const reprise = avant && listeClients.querySelector(`input[name=cc-client][value="${CSS.escape(avant)}"]`);
    if (reprise) reprise.checked = true;
  };
  // Pendant la frappe (léger délai), pas seulement à la sortie du champ : le nom tapé ou corrigé relance la recherche des fiches.
  let attenteClient = null;
  const relancer = () => {
    clearTimeout(attenteClient);
    attenteClient = setTimeout(dessinerClient, 250);
  };
  for (const c of [champs.nom, champs.telephone, recherche]) c.addEventListener("input", relancer);

  const ignorees = h("div", { class: "cc-ignorees" });
  const etatCreation = h("div", { class: "cc-etat", role: "status" });
  const bouton = h("button", { class: "principal", type: "button", onclick: () => creer() }, tr("Créer le dossier et la confirmation de réservation"));

  // ---- Lecture du texte ---------------------------------------------------------------------------------------------------
  function lire() {
    const t = zone.value;
    if (!t.trim()) {
      lu = null;
      apercu.replaceChildren();
      return;
    }
    lu = lireConfirmation(t, { aujourdhui: aujourdhui() });
    const v = lu.valeurs;
    for (const cle of Object.keys(champs)) {
      if (cle === "notes") continue;
      const val = v[cle] ?? "";
      // Une date ou une heure illisible reste vide : le champ le signale, et ce qui a été écrit est montré à côté.
      if (champs[cle].type === "checkbox") champs[cle].checked = val === "oui";
      else champs[cle].value = (cle === "date" && !/^\d{4}-\d{2}-\d{2}$/.test(val)) || (cle === "heure" && !/^\d{2}:\d{2}$/.test(val)) ? "" : val;
      erreurs[cle].hidden = true;
      champs[cle].removeAttribute("aria-invalid");
    }
    majTrajet();
    // Une nouvelle confirmation collée : la recherche manuelle d'avant ne masque pas les fiches proposées pour ce nom.
    recherche.value = "";
    dessinerEntreprises(lu.marque);
    dessinerClient();
    ignorees.replaceChildren(...(lu.ignorees.length ? [h("p", { class: "aide" }, tr("Lignes non reprises (à recopier dans un champ si besoin) :")), h("ul", null, lu.ignorees.map((l) => h("li", null, l)))] : []));
    // Rien de vérifié avant le premier essai de création : les erreurs s'affichent alors toutes, sous chaque champ.
    verifier(false);
    apercu.replaceChildren(
      h("h3", null, tr("Ce qui a été compris")),
      h("p", { class: "aide" }, tr("Corrigez ce qui doit l'être. Rien n'est créé avant le bouton.")),
      h("fieldset", { class: "cc-groupe" }, h("legend", null, tr("Entreprise")), choixEntreprise),
      blocChamps,
      blocClient,
      ignorees,
      etatCreation,
      h("div", { class: "actions" }, bouton)
    );
  }
  zone.addEventListener("input", () => {
    clearTimeout(zone._t);
    zone._t = setTimeout(lire, 250);
  });

  // Les valeurs du formulaire, au format de l'écran de Mook ; `afficher` : les erreurs sous les champs.
  const lireChamp = (c) => (champs[c].type === "checkbox" ? (champs[c].checked ? "oui" : "") : champs[c].value);
  const valeurs = () => ({ ...valeursVides(), ...Object.fromEntries(Object.keys(champs).map((c) => [c, lireChamp(c)])) });
  function verifier(afficher = true) {
    const v = valeurs();
    const e = erreursConfirmation(v);
    if (!afficher) return e;
    for (const c of Object.keys(champs)) {
      erreurs[c].hidden = !e[c];
      erreurs[c].textContent = e[c] ? tr(ERREURS[e[c]] || ERREURS.e_vide) : "";
      champs[c].toggleAttribute("aria-invalid", !!e[c]);
    }
    return e;
  }

  // ---- Création -----------------------------------------------------------------------------------------------------------
  async function creer() {
    const e = verifier(true);
    const premiere = Object.keys(champs).find((c) => e[c]);
    if (premiere) return champs[premiere].focus(), { ok: false, motif: tr("À compléter : {champ}.", { champ: (blocChamps.querySelector(`label[for="cc-${premiere}"]`) || {}).textContent || premiere }) };
    const cible = entrepriseChoisie();
    if (!cible) return toast(tr("Choisissez l'entreprise du dossier."), true), { ok: false, motif: tr("Choisissez l'entreprise du dossier.") };
    // Des fiches au même nom sont proposées sans présélection : il faut en choisir une, ou « Créer un nouveau client ».
    if (fichesAffichees && !choixClient()) {
      blocClient.scrollIntoView({ block: "center" });
      toast(tr("Choisissez le client : une des fiches proposées, ou « Créer un nouveau client »."), true);
      return { ok: false, motif: tr("Plusieurs fiches ressemblent à ce client : choisissez la bonne.") };
    }
    // Une autre entreprise que lors du premier essai : on repart de zéro (le client et le dossier déjà créés appartiennent à l'autre).
    if (essai.entite !== cible) essai = { clientId: null, dossierId: null, entite: cible };
    // Carte de l'Assistant (migration 133) : toujours prise par moi juste avant d'écrire, sinon rien n'est créé.
    const arret = options.avantCreer ? await options.avantCreer().catch(() => tr("La carte n'a pas pu être vérifiée : rien n'a été enregistré, réessayez.")) : null;
    if (arret) {
      etatCreation.replaceChildren(h("p", { class: "cc-erreur" }, arret));
      if (!auto) toast(arret, true);
      return { ok: false, motif: arret };
    }
    bouton.disabled = true;
    bouton.textContent = tr("Création…");
    etatCreation.replaceChildren();
    try {
      // La création se fait dans l'entreprise du dossier, avec ses réglages, sa numérotation et ses droits.
      if (etat.entiteId !== cible) changerEntite(cible, { naviguer: false });
      const v = valeurs();
      const choix = choixClient();
      const existant = choix && choix !== "nouveau" ? choix : "";
      const x = donneesVoucher({ ...v, client_id: existant });
      const fait = await creerCourse(x, essai, { notes: champs.notes.value.trim() });
      resultat(fait);
      if (options.surCree) options.surCree(fait);
      return { ok: true, fait };
    } catch (err) {
      console.error(err);
      const nom = (entitesAccessibles().find((x) => x.id === cible) || {}).nom || "";
      etatCreation.replaceChildren(h("p", { class: "cc-erreur" }, tr("La création dans {entreprise} n'a pas abouti : {message}. Rien n'est créé deux fois : réessayez.", { entreprise: nom, message: err.message })));
      bouton.disabled = false;
      bouton.textContent = tr("Créer le dossier et la confirmation de réservation");
      return { ok: false, motif: tr("La création dans {entreprise} n'a pas abouti : {message}.", { entreprise: nom, message: err.message }) };
    }
  }

  // Après création : la Booking confirmation, à partager ou télécharger d'un geste, et le lien du dossier. Rien ne part tout seul.
  function resultat(v) {
    const d = v.dossier;
    const ouvrir = h("button", { class: "principal", type: "button", onclick: () => (fermer(), naviguer(`#/dossier/${d.id}`)) }, tr("Ouvrir le dossier {ref}", { ref: d.ref || "" }));
    corps.replaceChildren(h("p", { class: "cc-succes" }, icone("coche", 20), tr("Dossier {ref} créé pour {nom}, le {date}.", { ref: d.ref || "", nom: nomClient(v.client), date: formatDate(v.reservation.date_service) })), blocBookingConfirmation(v), h("div", { class: "actions" }, ouvrir));
  }

  const corps = h(
    "div",
    { class: "modal-corps confirmation-collee" },
    h("p", { class: "aide" }, tr("La confirmation de course telle qu'elle est écrite sur WhatsApp. L'entreprise se lit sur la ligne de marque (VIP TAXI LANTA, SECRET TRAVEL & TOUR), Taxi par défaut.")),
    h("div", { class: "champ" }, h("label", { for: "cc-texte" }, tr("Confirmation")), zone),
    apercu
  );
  // Fermée après une création dans une autre entreprise : l'écran se redessine dans celle du dossier.
  // Fermée après une création dans une autre entreprise : l'écran se redessine dans celle du dossier.
  // `options.ferme` (carte de l'Assistant, « Vérifier avant ») : appelé à la fermeture, course créée ou non.
  fermer = modal(tr("Confirmation de course"), corps, { large: true, protege: false, cache: auto, ferme: () => (options.ferme && options.ferme(), etat.entiteId !== depart && window.dispatchEvent(new HashChangeEvent("hashchange"))) });
  if (typeof texteInitial === "string" && texteInitial.trim()) {
    zone.value = texteInitial;
    lire();
  } else zone.focus();
  if (!auto) return Promise.resolve({ ok: false, ouverte: true });
  // D'un geste : seulement si tout est lu sans doute. Sinon rien n'est créé, la carte garde le motif et propose d'ouvrir la fenêtre.
  return (async () => {
    const e = lu ? verifier(false) : { texte: "e_vide" };
    const premiere = Object.keys(champs).find((c) => e[c]);
    const motif = !lu
      ? tr("Rien de lu dans cette confirmation.")
      : premiere
        ? tr("À compléter : {champ}.", { champ: (blocChamps.querySelector(`label[for="cc-${premiere}"]`) || {}).textContent || premiere })
        : !entrepriseChoisie()
          ? tr("Choisissez l'entreprise du dossier.")
          : entrepriseChoisie() !== etat.entiteId
            ? tr("Cette course est pour {entreprise} : passez-y pour la créer.", { entreprise: (entitesAccessibles().find((x) => x.id === entrepriseChoisie()) || {}).nom || "" })
          : fichesAffichees && !choixClient()
            ? tr("Plusieurs fiches ressemblent à ce client : choisissez la bonne.")
            : "";
    // D'un geste, jamais dans une autre entreprise que celle de la conversation : la carte propose d'y passer.
    const autre = entrepriseChoisie() && entrepriseChoisie() !== etat.entiteId ? entitesAccessibles().find((x) => x.id === entrepriseChoisie()) || null : null;
    const r = motif ? { ok: false, motif } : await creer();
    fermer();
    return r && r.ok ? r : { ok: false, motif: (r && r.motif) || motif || tr("Le dossier n'a pas pu être créé."), ...(autre ? { entreprise: { id: autre.id, nom: autre.nom } } : {}) };
  })();
}

// La Booking confirmation d'une course créée (`fait` de creerCourse) : l'image avec de quoi la partager, la copier ou la télécharger.
// Aussi sous la carte de l'Assistant une fois la course validée.
export function blocBookingConfirmation(v) {
  const d = v.dossier;
  const image = h("div", { class: "cc-image" }, h("p", { class: "aide" }, tr("Préparation de l'image…")));
  const actions = h("div", { class: "actions" });
  const message = h("div", { role: "status" });
  imageVoucher({ reservation: v.reservation, prestation: null, type: v.type || "transfert", index: v.index || 1, numero: v.numero }, { client: v.client, dossier: d, resume: null })
    .then((blob) => {
      const nom = nomFichierLangue(v.numero || numeroVoucher(d.ref || "", v.index || 1), nomClient(v.client), estBookingConfirmation(v.reservation, v.type, etat.db.reglages), textesVoucher(etat.db.reglages, langueDeLaReservation(v.reservation, etat.db.reglages)));
      const fichier = new File([blob], nom, { type: "image/png" });
      const url = URL.createObjectURL(blob);
      image.replaceChildren(h("img", { src: url, alt: tr("Confirmation de réservation") }));
      const chemin = moyen([fichier]);
      const dire = (t, erreur = false) => message.replaceChildren(h("p", { class: erreur ? "cc-erreur" : "aide" }, t));
      // replaceChildren écrirait « null » : seulement les boutons qui ont un sens sur cet appareil.
      actions.replaceChildren(...[
        chemin === "natif"
          ? h("button", { class: "secondaire", type: "button", onclick: async () => {
              const r = await partager([fichier]);
              if (r !== "ok" && r !== "annule") dire(tr("Le partage n'a pas abouti : téléchargez l'image."), true);
            } }, icone("whatsapp", 18), tr("Partager (WhatsApp…)"))
          : null,
        chemin === "ordinateur"
          ? h("button", { class: "secondaire", type: "button", onclick: async () => dire((await copierImage(fichier)).ok ? tr("Image copiée : collez-la dans WhatsApp.") : tr("Copie impossible : téléchargez l'image."), false) }, tr("Copier l'image"))
          : null,
        h("button", { class: "secondaire", type: "button", onclick: () => enregistrer([fichier]) }, tr("Télécharger l'image")),
      ].filter(Boolean));
    })
    .catch((err) => image.replaceChildren(h("p", { class: "cc-erreur" }, tr("L'image n'a pas pu être faite ({message}) : elle reste disponible depuis le dossier.", { message: err.message }))));
  return h("div", { class: "cc-resultat" }, image, message, actions);
}
