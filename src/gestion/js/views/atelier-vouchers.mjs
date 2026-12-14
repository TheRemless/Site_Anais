// L'atelier des vouchers (#/atelier, 14.12.2026) : pour chaque modèle, les lignes affichées, leur ordre, leur intitulé, ses propres lignes et
// textes avec des variables, et l'heure « around » ; pour toute l'entreprise, un genre de service ou un partenaire. L'aperçu à droite (ou sur
// l'onglet « Aperçu » au téléphone) est le voucher lui-même, avec des données d'exemple. Rien n'est écrit avant « Enregistrer », et un voucher
// déjà envoyé garde la mise en page de son envoi (views/voucher.mjs). Règles : atelier-calc.mjs.
import { etat, reglages, entiteActive, enregistrerReglages, peut, modeExcursions, modeTaxi, organisationActiveId, poserGarde } from "../etat.mjs";
import { h, champ, confirmer, toast, icone } from "../ui.mjs";
import { tr, N_, pluriel } from "../i18n.mjs";
import { sectionsDe, coucheDe, fusionner, avecCouche, porteesReglees, ordreSection, estMasque, libelleChoisi, nouvelIdAjout, texteAjout, LIGNES_ESSENTIELLES, MAX_AJOUTS, LONGUEUR_LIBELLE, LONGUEUR_TEXTE } from "../atelier-calc.mjs";
import { boutonsVariables, variableDuChamp, variablesInconnues, VARIABLES_VOUCHER, RE_VARIABLE_CHAMP } from "../variables-agence-calc.mjs";
import { textesVoucher, LANGUES_VOUCHER } from "../textes-voucher.mjs";
import { genresService, genresProposes } from "../genres-service-calc.mjs";
import { prestataires } from "../apporteurs-calc.mjs";
import { bookingDirect } from "../documents-reglages-calc.mjs";
import { TITRES_VOUCHER } from "../operations-calc.mjs";
import { voucherExempleDonnees } from "../exemples.mjs";
import { motsDe } from "../voucher-mots.mjs";
import { renderVoucher } from "./voucher.mjs";
import { ajusterBooking } from "./voucher-taxi.mjs";
import { apercuA4 } from "./commun.mjs";
import { chargerChamps } from "./champs.mjs";

function chargerFeuille() {
  if (document.querySelector('link[data-feuille="atelier"]')) return;
  document.head.append(h("link", { rel: "stylesheet", "data-feuille": "atelier", href: new URL("css/atelier.css", document.baseURI || "http://localhost/gestion/").href }));
}

const nomModele = (m) => (m === "confirmation" ? tr("Confirmation de réservation") : TITRES_VOUCHER[m]);
// Les modèles que cette entreprise imprime.
export const modelesProposes = (regl, taxi) => (taxi ? ["confirmation"] : ["billet", "bateau", "transfert", "activite", "location", ...(bookingDirect(regl) ? ["confirmation"] : [])]);

// ---- L'exemple de l'aperçu : toutes les lignes remplies, pour voir ce que chaque réglage change -----------------------------------------
export function exempleAtelier(regl, modele, { portee, langue, disposition, defs = [], taxi = false }) {
  const x = motsDe(langue).exemple || voucherExempleDonnees(organisationActiveId());
  const type = modele === "confirmation" ? "transfert" : modele;
  const partenaire = portee.type === "partenaire" ? etat.db.partenaires.find((p) => p.id === portee.id) : null;
  const exemplesChamps = (objet) => Object.fromEntries(defs.filter((d) => d.objet === objet && !d.masque_le).map((d) => [d.cle, d.type === "liste" ? (d.choix || [])[0] || "" : d.type === "nombre" ? 2 : d.type === "date" ? "2026-12-10" : d.type === "oui_non" ? true : d.libelle]));
  const imprimes = defs.filter((d) => d.objet === "reservation" && !d.masque_le && d.sur_documents).map((d) => `${d.libelle}: ${exemplesChamps("reservation")[d.cle] === true ? "Yes" : exemplesChamps("reservation")[d.cle]}`).join("\n");
  const details = {
    remarques: langue === "fr" ? "Merci d'apporter un chapeau." : "Please bring a hat.",
    champs_voucher: imprimes,
    bagages: "2",
    ...(type === "billet" ? { embarquement: x.embarquement, checkin: langue === "fr" ? "Présentez-vous 30 minutes avant le départ." : "Please check in 30 minutes before departure.", remarques_paiement: "" } : {}),
    ...(type === "transfert" ? { drop_off: x.hotel, vol: x.vol, sieges: 1 } : {}),
    // Privé : un minivan partagé n'imprime pas d'heure de départ.
    ...(modele === "transfert" ? { type_transfert: "minivan" } : {}),
    ...(type === "activite" ? { programme: langue === "fr" ? "Cours du matin" : "Morning class", heure_service: "09:00" } : {}),
    ...(type === "location" ? { retour_date: "2026-12-13", retour_heure: "10:00", retour_lieu: x.hotel, permis: "CH 1234567", equipement: langue === "fr" ? "2 casques" : "2 helmets", caution: "1 000", conditions: langue === "fr" ? "Casque obligatoire." : "Helmet required." } : {}),
    ...(portee.type === "genre" ? { genre: portee.id } : {}),
  };
  const prestation = {
    bateau: { famille: "excursion", groupe: "Join tour", details: { parc: x.parc, bateau: x.typeBateau, horaires: "09:00 - 16:00", duree: "7 h" } },
    location: { famille: "location", groupe: "Scooters", libelle: x.location, unite: "day", details: { moteur: "125 cc" } },
    activite: { famille: "activite", groupe: "", libelle: x.activite, unite: "pp", details: { duree: "3 h" } },
  }[type] || null;
  const reservation = {
    id: "apercu",
    libelle: type === "billet" ? x.billet : type === "transfert" ? x.transfert : type === "location" ? x.location : type === "activite" ? x.activite : x.bateau,
    date_service: "2026-12-10", heure_pickup: "08:00", lieu_pickup: x.hotel,
    personnes: { adultes: 2, enfants: 1, bebes: 0 }, statut: "confirme", reference_partenaire: "REF-4821", montant_vente: 3600, notes: "",
    paye_sur_place: true, partenaire_id: partenaire ? partenaire.id : modele === "confirmation" ? null : "exemple",
    // Un transfert d'un trajet du catalogue a son heure de départ : la ligne « Departure Time » se voit dans l'exemple.
    trajet_id: type === "billet" || modele === "transfert" ? "exemple" : null, champs: exemplesChamps("reservation"), details,
  };
  const operateur = partenaire || { nom: modele === "confirmation" && !taxi ? "" : "Example Operator", contact: {}, regles: {} };
  return renderVoucher(
    { reservation, prestation, type, index: 1 },
    {
      reglages: regl, exemple: true, langue, disposition,
      partenaire: modele === "confirmation" && !taxi ? null : operateur,
      trajet: type === "billet" ? { de: x.de, vers: x.vers, depart: "10:30", arrivee: "13:30", mode: x.mode || "Speedboat" } : modele === "transfert" ? { depart: "10:30" } : null,
      dossier: { ref: "INV-2026-001", champs: exemplesChamps("dossier") },
      client: { prenom: "Jane", nom: "Example", telephone: "+44 7000 000000", adresse: "Hotel Example, Room 12", champs: exemplesChamps("client") },
      resume: { total: 3600, recu: 1000, parts: { apercu: { verse: 1000, reste: 2600 } } },
    }
  );
}

export function vueAtelier() {
  chargerFeuille();
  // Une entreprise de transferts n'a qu'un document, sa confirmation de réservation : l'écran le dit.
  const titre = modeTaxi() ? tr("Composer la confirmation de réservation") : tr("Composer les vouchers");
  const racine = h("div", { class: "atelier", "data-titre": titre, "data-large": "1" });
  const retour = h("p", { class: "at-retour" }, h("a", { href: "#/reglages?r=vouchers", class: "lien" }, icone("chevron-gauche", 18), " ", tr("Réglages")));
  const refus = !peut("reglages.ecrire") ? tr("Il faut le droit « Modifier les réglages de l'entreprise » pour composer les vouchers.") : !(modeExcursions() || modeTaxi()) ? tr("Cette entreprise n'envoie pas de vouchers : rien à composer ici.") : "";
  if (refus) {
    racine.append(retour, h("h1", null, titre), h("p", { class: "vide-court" }, refus));
    return racine;
  }
  const taxi = modeTaxi();
  const params = new URLSearchParams(location.hash.split("?")[1] || "");
  let edites = structuredClone(reglages());
  let versionLue = (etat.brut.reglages_maj || {})[etat.entiteId];
  let defs = [];
  const modeles = modelesProposes(edites, taxi);
  let modele = modeles.includes(params.get("modele")) ? params.get("modele") : modeles.includes("bateau") ? "bateau" : modeles[0];
  let portee = { type: "entreprise", id: "" };
  let langue = (edites.voucher || {}).langue === "fr" ? "fr" : "en";
  let ouverte = null; // la ligne dont le réglage est ouvert

  const atelierEnBase = () => JSON.stringify(((reglages() || {}).voucher || {}).atelier || null);
  const atelierEdite = () => JSON.stringify((edites.voucher || {}).atelier || null);
  const modifie = () => atelierEdite() !== atelierEnBase();
  const garde = () => racine.isConnected && modifie();
  garde.message = N_("La mise en page des vouchers n'est pas enregistrée. Quitter sans enregistrer ?");
  poserGarde(garde);

  // La couche en cours de modification, et ce qu'elle recouvre (pour un genre ou un partenaire : le réglage de toute l'entreprise).
  const couche = () => coucheDe(edites, modele, portee);
  const dessous = () => (portee.type === "entreprise" ? {} : coucheDe(edites, modele));
  const effective = () => fusionner(dessous(), couche());
  const poser = (c) => {
    edites = avecCouche(edites, modele, portee, c);
    majEtat();
    dessinerApercu();
  };

  // ---- Les trois choix : modèle, portée, langue ------------------------------------------------------------------------------------------
  const selModele = h("select", { id: "at-modele" }, modeles.map((m) => h("option", { value: m }, nomModele(m))));
  selModele.value = modele;
  const genres = () => genresProposes(genresService(edites));
  // La confirmation d'un taxi indépendant ne sort que sans partenaire : pas de réglage par partenaire pour elle.
  const partenaires = () => (modele === "confirmation" && !taxi ? [] : prestataires(etat.db.partenaires).filter((p) => p.actif !== false).sort((a, b) => a.nom.localeCompare(b.nom)));
  const selPortee = h("select", { id: "at-portee" });
  const clePortee = (p) => (p.type === "entreprise" ? "" : `${p.type}:${p.id}`);
  const remplirPortees = () => {
    const g = genres();
    const p = partenaires();
    selPortee.replaceChildren(h("option", { value: "" }, tr("Toute l'entreprise")), ...(g.length ? [h("optgroup", { label: tr("Un genre de service") }, g.map((x) => h("option", { value: `genre:${x.cle}` }, x.nom)))] : []), ...(p.length ? [h("optgroup", { label: tr("Un partenaire") }, p.map((x) => h("option", { value: `partenaire:${x.id}` }, x.nom)))] : []));
    if (![...selPortee.querySelectorAll("option")].some((o) => o.value === clePortee(portee))) portee = { type: "entreprise", id: "" };
    selPortee.value = clePortee(portee);
  };
  const selLangue = h("select", { id: "at-langue" }, LANGUES_VOUCHER.map((l) => h("option", { value: l.code }, l.nom)));
  selLangue.value = langue;
  const nomPortee = (p) => (p.type === "genre" ? (genres().find((g) => g.cle === p.id) || {}).nom : p.type === "partenaire" ? (etat.db.partenaires.find((x) => x.id === p.id) || {}).nom : "");
  const aidePortee = h("p", { class: "aide at-aide-portee" });
  const particuliers = h("div", { class: "at-particuliers" });
  const dessinerPortee = () => {
    const autres = porteesReglees(edites, modele).filter((p) => nomPortee(p));
    aidePortee.textContent = portee.type === "entreprise"
      ? taxi ? tr("Ces réglages valent pour toutes les confirmations de réservation.") : tr("Ces réglages valent pour tous les vouchers de ce modèle.")
      : tr("En plus du réglage de toute l'entreprise, seulement pour « {nom} ». Ce que vous ne changez pas ici continue de suivre l'entreprise.", { nom: nomPortee(portee) });
    particuliers.hidden = !autres.length;
    particuliers.replaceChildren(h("span", { class: "aide" }, pluriel(autres.length, N_("Réglage particulier sur ce modèle :"), N_("Réglages particuliers sur ce modèle :"))), ...autres.map((p) => h("button", { type: "button", class: "secondaire petit", "aria-pressed": clePortee(p) === clePortee(portee) ? "true" : "false", onclick: () => ((portee = p), (selPortee.value = clePortee(p)), (ouverte = null), dessiner()) }, nomPortee(p))));
  };
  selModele.addEventListener("change", () => ((modele = selModele.value), (ouverte = null), dessiner()));
  selPortee.addEventListener("change", () => {
    const [type, id] = selPortee.value.split(":");
    portee = selPortee.value ? { type, id } : { type: "entreprise", id: "" };
    ouverte = null;
    dessiner();
  });
  selLangue.addEventListener("change", () => ((langue = selLangue.value), dessiner()));

  // ---- Aperçu ------------------------------------------------------------------------------------------------------------------------------
  const fabrique = () => exempleAtelier(edites, modele, { portee, langue, disposition: effective(), defs, taxi });
  const { zone, redessiner } = apercuA4(fabrique);
  let attente = false;
  const dessinerApercu = () => {
    if (attente) return;
    attente = true;
    requestAnimationFrame(() => {
      attente = false;
      redessiner();
      ajusterBooking(zone);
    });
  };

  // ---- Les lignes --------------------------------------------------------------------------------------------------------------------------
  const lignes = h("div", { class: "at-lignes" });

  const boutonIcone = (nom, libelle, faire, { inactif = false, classe = "", presse = null } = {}) =>
    h("button", { type: "button", class: `at-icone ${classe}`.trim(), "aria-label": libelle, title: libelle, disabled: inactif, ...(presse === null ? {} : { "aria-expanded": presse ? "true" : "false" }), onclick: faire }, icone(nom, 18));

  const masquer = (id, visible) => {
    const c = couche();
    const masques = { ...(c.masques || {}) };
    // Ce qui est déjà vrai dessous ne se répète pas dans la couche : elle continue de suivre l'entreprise.
    if (estMasque(dessous(), id) === !visible) delete masques[id];
    else masques[id] = !visible;
    poser({ ...c, masques });
    dessiner();
  };
  const deplacer = (section, id, sens) => {
    const ordre = ordreSection(section, effective());
    const i = ordre.indexOf(id);
    const j = i + sens;
    if (i < 0 || j < 0 || j >= ordre.length) return;
    [ordre[i], ordre[j]] = [ordre[j], ordre[i]];
    const c = couche();
    poser({ ...c, ordre: { ...(c.ordre || {}), [section.id]: ordre } });
    dessiner();
    const bouton = lignes.querySelector(`[data-id="${id}"] .at-${sens < 0 ? "monter" : "descendre"}`);
    if (bouton && !bouton.disabled) bouton.focus();
  };

  // Les boutons de variables : ils écrivent à l'endroit du curseur, dans le dernier champ de texte touché.
  function variables(cibles) {
    let cible = cibles[cibles.length - 1];
    for (const c of cibles) c.addEventListener("focus", () => (cible = c));
    const inserer = (cle) => {
      const debut = cible.selectionStart ?? cible.value.length;
      const fin = cible.selectionEnd ?? debut;
      cible.value = `${cible.value.slice(0, debut)}{${cle}}${cible.value.slice(fin)}`;
      cible.focus();
      cible.setSelectionRange(debut + cle.length + 2, debut + cle.length + 2);
      cible.dispatchEvent(new Event("input", { bubbles: true }));
    };
    return h("details", { class: "at-variables", open: true }, h("summary", null, tr("Insérer une variable")), boutonsVariables(VARIABLES_VOUCHER, defs).map((g) => h("div", { class: "at-variables-groupe" }, h("span", { class: "aide" }, tr(g.nom)), g.variables.map((v) => h("button", { type: "button", class: "at-variable", onclick: () => inserer(v.cle) }, v.libre ? v.nom : tr(v.nom))))));
  }

  function editionAjout(a) {
    const changer = (cle, valeur) => {
      const c = couche();
      poser({ ...c, ajouts: (c.ajouts || []).map((x) => (x.id === a.id ? { ...x, [cle]: { ...(x[cle] || {}), [langue]: valeur } } : x)) });
    };
    const courant = () => (couche().ajouts || []).find((x) => x.id === a.id) || a;
    const repli = (cle) => (langue === "fr" ? (courant()[cle] || {}).en || "" : "");
    const libelle = h("input", { id: `at-lib-${a.id}`, maxlength: LONGUEUR_LIBELLE, autocomplete: "off", placeholder: repli("libelle") || (a.type === "ligne" ? tr("Meeting point, Dress code…") : "") });
    libelle.value = (courant().libelle || {})[langue] || "";
    const texte = h("textarea", { id: `at-txt-${a.id}`, rows: a.type === "texte" ? 4 : 2, maxlength: LONGUEUR_TEXTE, placeholder: repli("texte") });
    texte.value = (courant().texte || {})[langue] || "";
    const alerte = h("p", { class: "bandeau-info", role: "status" });
    const majAlerte = () => {
      const inconnues = variablesInconnues(`${libelle.value} ${texte.value}`, VARIABLES_VOUCHER, defs);
      alerte.hidden = !inconnues.length;
      alerte.textContent = inconnues.length ? tr("Variables inconnues pour un voucher : {liste}. Corrigez-les avant d'enregistrer.", { liste: inconnues.map((k) => `{${k}}`).join(" ") }) : "";
    };
    libelle.addEventListener("input", () => (changer("libelle", libelle.value), majAlerte()));
    texte.addEventListener("input", () => (changer("texte", texte.value), majAlerte()));
    majAlerte();
    return [
      a.type === "ligne" ? champ(tr("Intitulé"), libelle) : null,
      champ(a.type === "ligne" ? tr("Contenu") : tr("Texte"), texte, langue === "fr" ? tr("Vide : le voucher français imprime le texte anglais.") : tr("Une ligne dont toutes les variables sont vides ne s'imprime pas.")),
      alerte,
      variables(a.type === "ligne" ? [libelle, texte] : [texte]),
      h("button", { type: "button", class: "lien danger-texte", onclick: async () => {
        if ((texte.value || libelle.value) && !(await confirmer(tr("Supprimer cet ajout et son texte ?"), tr("Supprimer"), true))) return;
        const c = couche();
        poser({ ...c, ajouts: (c.ajouts || []).filter((x) => x.id !== a.id) });
        ouverte = null;
        dessiner();
      } }, tr("Supprimer")),
    ];
  }

  function editionLigne(l, texteCommun) {
    const elements = [];
    if (l.cle) {
      const champLibelle = h("input", { id: `at-int-${l.id}`, maxlength: LONGUEUR_LIBELLE, autocomplete: "off", placeholder: libelleChoisi(dessous(), l.id, langue) || texteCommun });
      champLibelle.value = libelleChoisi(couche(), l.id, langue);
      champLibelle.addEventListener("input", () => {
        const c = couche();
        poser({ ...c, libelles: { ...(c.libelles || {}), [l.id]: { ...((c.libelles || {})[l.id] || {}), [langue]: champLibelle.value } } });
      });
      elements.push(champ(tr("Intitulé sur ce modèle"), champLibelle, tr("Vide : « {texte} ».", { texte: libelleChoisi(dessous(), l.id, langue) || texteCommun })));
    }
    if (l.heure) {
      const booking = modele === "confirmation";
      const sel = h("select", { id: `at-environ-${l.id}` }, h("option", { value: "" }, booking ? tr("L'heure seule, comme au départ") : tr("Comme au départ : « around » pour un ramassage partagé")), h("option", { value: "toujours" }, tr("Toujours « around » devant l'heure")), booking ? null : h("option", { value: "jamais" }, tr("Jamais « around »")));
      sel.value = couche().environ || "";
      sel.addEventListener("change", () => poser({ ...couche(), environ: sel.value }));
      elements.push(champ(tr("Devant l'heure de pickup"), sel, tr("Le message envoyé avec le voucher dit la même chose.")));
    }
    return elements;
  }

  function ligneAtelier(section, l, ordre, t) {
    const d = effective();
    const ici = couche();
    const commun = l.cle ? t(l.cle) : "";
    const nom = libelleChoisi(d, l.id, langue) || commun || tr(l.nom);
    const titre = l.cle ? nom : tr(l.nom);
    const change = (ici.masques && l.id in ici.masques) || (ici.libelles && l.id in ici.libelles) || (l.heure && ici.environ);
    const coche = h("input", { type: "checkbox", id: `at-v-${section.id}-${l.id}`, checked: !estMasque(d, l.id), onchange: async () => {
      // L'argent, l'heure et le lieu ne disparaissent pas d'un voucher sans le dire.
      const essentiel = LIGNES_ESSENTIELLES[l.id];
      if (!coche.checked && essentiel && !(await confirmer(tr("Masquer « {nom} » ? Le client ne verra plus {quoi} sur ces vouchers.", { nom: titre, quoi: tr(essentiel) }), tr("Masquer"), true))) return void (coche.checked = true);
      masquer(l.id, coche.checked);
    } });
    const i = ordre.indexOf(l.id);
    const modifiable = l.cle || l.heure;
    const cle = `${section.id}/${l.id}`;
    return h(
      "li",
      { class: `at-ligne${l.avec ? " at-sous" : ""}${estMasque(d, l.id) ? " at-masquee" : ""}`, "data-id": l.id },
      h("div", { class: "at-rang" },
        h("label", { class: "case", for: coche.id }, coche, h("span", { class: "at-nom" }, titre, l.avec ? h("span", { class: "at-note" }, l.avec === "consignes" ? tr("dans ce paragraphe") : tr("sur la même ligne")) : null, l.rempli ? h("span", { class: "at-note" }, tr("si rempli")) : null, l.note ? h("span", { class: "at-note" }, tr(l.note)) : null, portee.type !== "entreprise" && change ? h("span", { class: "tag" }, tr("changé ici")) : null)),
        h("div", { class: "at-gestes" },
          l.avec || l.fixe ? null : [boutonIcone("chevron-droite", tr("Monter « {nom} »", { nom: titre }), () => deplacer(section, l.id, -1), { inactif: i <= 0, classe: "at-monter" }), boutonIcone("chevron-droite", tr("Descendre « {nom} »", { nom: titre }), () => deplacer(section, l.id, 1), { inactif: i < 0 || i >= ordre.length - 1, classe: "at-descendre" })],
          modifiable ? boutonIcone("crayon", tr("Modifier « {nom} »", { nom: titre }), () => ((ouverte = ouverte === cle ? null : cle), dessiner()), { classe: "at-modifier", presse: ouverte === cle }) : h("span", { class: "at-icone-vide" }))),
      ouverte === cle && modifiable ? h("div", { class: "at-edition" }, editionLigne(l, commun)) : null
    );
  }

  function ajoutAtelier(section, a, ordre) {
    const d = effective();
    const i = ordre.indexOf(a.id);
    const propre = (couche().ajouts || []).some((x) => x.id === a.id);
    const apercuTexte = texteAjout(a.libelle, langue) || texteAjout(a.texte, langue);
    const titre = apercuTexte ? apercuTexte.split("\n")[0] : a.type === "texte" ? tr("Nouveau texte") : tr("Nouvelle ligne");
    const coche = h("input", { type: "checkbox", id: `at-v-${section.id}-${a.id}`, checked: !estMasque(d, a.id), onchange: () => masquer(a.id, coche.checked) });
    const cle = `${section.id}/${a.id}`;
    return h(
      "li",
      { class: `at-ligne at-ajout${estMasque(d, a.id) ? " at-masquee" : ""}`, "data-id": a.id },
      h("div", { class: "at-rang" },
        h("label", { class: "case", for: coche.id }, coche, h("span", { class: "at-nom" }, h("span", { class: "at-titre-ajout" }, titre), h("span", { class: "tag" }, propre ? (a.type === "texte" ? tr("votre texte") : tr("votre ligne")) : tr("de toute l'entreprise")))),
        h("div", { class: "at-gestes" },
          boutonIcone("chevron-droite", tr("Monter « {nom} »", { nom: titre }), () => deplacer(section, a.id, -1), { inactif: i <= 0, classe: "at-monter" }),
          boutonIcone("chevron-droite", tr("Descendre « {nom} »", { nom: titre }), () => deplacer(section, a.id, 1), { inactif: i < 0 || i >= ordre.length - 1, classe: "at-descendre" }),
          propre ? boutonIcone("crayon", tr("Modifier « {nom} »", { nom: titre }), () => ((ouverte = ouverte === cle ? null : cle), dessiner()), { classe: "at-modifier", presse: ouverte === cle }) : h("span", { class: "at-icone-vide" }))),
      ouverte === cle && propre ? h("div", { class: "at-edition" }, editionAjout(a)) : null
    );
  }

  const ajouterAjout = (section, type) => {
    if ((effective().ajouts || []).length >= MAX_AJOUTS) return toast(tr("Trente ajouts au plus sur un modèle."), true);
    const c = couche();
    const id = nouvelIdAjout(effective());
    poser({ ...c, ajouts: [...(c.ajouts || []), { id, section: section.id, type, libelle: {}, texte: {} }] });
    ouverte = `${section.id}/${id}`;
    dessiner();
    const premier = lignes.querySelector(`[data-id="${id}"] .at-edition input, [data-id="${id}"] .at-edition textarea`);
    if (premier) premier.focus();
  };

  function dessinerLignes() {
    const t = textesVoucher(edites, langue);
    const d = effective();
    lignes.replaceChildren(
      ...sectionsDe(modele, { taxi }).map((section) => {
        const ordre = ordreSection(section, d);
        const ajouts = (d.ajouts || []).filter((a) => a.section === section.id);
        const fixes = section.lignes.filter((l) => l.fixe);
        const rangees = [
          ...fixes.filter((l) => l.id !== "contact").map((l) => ligneAtelier(section, l, ordre, t)),
          ...ordre.flatMap((id) => {
            const a = ajouts.find((x) => x.id === id);
            if (a) return [ajoutAtelier(section, a, ordre)];
            const l = section.lignes.find((x) => x.id === id);
            return [ligneAtelier(section, l, ordre, t), ...section.lignes.filter((x) => x.avec === id).map((x) => ligneAtelier(section, x, ordre, t))];
          }),
          ...fixes.filter((l) => l.id === "contact").map((l) => ligneAtelier(section, l, ordre, t)),
        ];
        return h("section", { class: "at-section", "data-section": section.id },
          h("h2", null, tr(section.nom)),
          h("ul", { class: "at-liste" }, rangees),
          section.ajouts.length ? h("div", { class: "at-ajouter" }, section.ajouts.includes("ligne") ? h("button", { type: "button", class: "secondaire petit", onclick: () => ajouterAjout(section, "ligne") }, icone("ajouter", 16), " ", tr("Ajouter une ligne")) : null, section.ajouts.includes("texte") ? h("button", { type: "button", class: "secondaire petit", onclick: () => ajouterAjout(section, "texte") }, icone("ajouter", 16), " ", tr("Ajouter un texte")) : null) : null);
      })
    );
  }

  // ---- Enregistrer, revenir ---------------------------------------------------------------------------------------------------------------
  const indicateur = h("span", { class: "etat-enregistrement", role: "status" });
  const enregistrer = h("button", { type: "button", class: "principal" }, tr("Enregistrer"));
  const annuler = h("button", { type: "button", class: "lien" }, tr("Annuler mes changements"));
  const depart = h("button", { type: "button", class: "secondaire" }, tr("Comme au départ"));
  const majEtat = () => {
    const m = modifie();
    indicateur.textContent = m ? tr("Modifications non enregistrées") : "";
    enregistrer.disabled = !m;
    annuler.hidden = !m;
    depart.disabled = !Object.keys(couche()).length;
  };
  annuler.addEventListener("click", () => {
    edites = structuredClone(reglages());
    versionLue = (etat.brut.reglages_maj || {})[etat.entiteId];
    ouverte = null;
    dessiner();
  });
  depart.addEventListener("click", async () => {
    const question = portee.type === "entreprise"
      ? tr("Remettre « {modele} » comme au départ pour toute l'entreprise ? Les lignes reprennent leur place et leur intitulé, vos ajouts sur ce modèle sont retirés. Les réglages particuliers d'un genre ou d'un partenaire restent.", { modele: nomModele(modele) })
      : tr("Retirer le réglage particulier de « {nom} » pour « {modele} » ? Ses vouchers reprennent le réglage de toute l'entreprise.", { nom: nomPortee(portee), modele: nomModele(modele) });
    if (!(await confirmer(question, tr("Comme au départ"), true))) return;
    ouverte = null;
    poser({});
    dessiner();
  });
  // Le premier ajout, tous modèles et portées confondus, dont une variable ne serait pas remplie. `champs` : ceux de l'agence, null s'ils
  // n'ont pas pu être lus (leurs variables ne sont alors pas jugées).
  const ajoutFautif = (champs) => {
    for (const m of modeles) {
      for (const p of [{ type: "entreprise", id: "" }, ...porteesReglees(edites, m)]) {
        for (const a of coucheDe(edites, m, p).ajouts || []) {
          for (const l of LANGUES_VOUCHER.map((x) => x.code)) {
            const inconnues = variablesInconnues(`${(a.libelle || {})[l] || ""} ${(a.texte || {})[l] || ""}`, VARIABLES_VOUCHER, champs || []).filter((k) => champs || !RE_VARIABLE_CHAMP.test(k));
            if (inconnues.length) return { modele: m, portee: p, ajout: a, langue: l, inconnues };
          }
        }
      }
    }
    return null;
  };
  // Y mène : le modèle, la portée, la langue et l'ajout ouvert. Le refus est dit sous le texte lui-même : un message volant couvrirait le
  // bouton au téléphone, et la barre d'enregistrement n'y montre pas son état.
  const montrerAjout = (f) => {
    modele = f.modele;
    portee = f.portee;
    langue = f.langue;
    selModele.value = modele;
    selLangue.value = langue;
    ouverte = `${f.ajout.section}/${f.ajout.id}`;
    corps.dataset.vue = "lignes";
    [...onglets.children].forEach((b, i) => b.setAttribute("aria-pressed", i ? "false" : "true"));
    dessiner();
    const zoneTexte = lignes.querySelector(`[data-id="${f.ajout.id}"] textarea`);
    const alerte = lignes.querySelector(`[data-id="${f.ajout.id}"] .at-edition .bandeau-info`);
    if (!zoneTexte || !alerte) return;
    alerte.hidden = false;
    alerte.textContent = tr("Rien n'est enregistré. Variables inconnues pour un voucher : {liste}. Corrigez le texte ouvert.", { liste: f.inconnues.map((k) => `{${k}}`).join(" ") });
    zoneTexte.focus({ preventScroll: true });
    alerte.scrollIntoView({ block: "center" });
  };
  enregistrer.addEventListener("click", async () => {
    enregistrer.disabled = true;
    const fautif = ajoutFautif(await chargerChamps().then((d) => d || [], () => null));
    if (fautif) {
      return montrerAjout(fautif);
    }
    const atelier = (edites.voucher || {}).atelier;
    const voucher = { ...((reglages() || {}).voucher || {}) };
    if (atelier) voucher.atelier = atelier;
    else delete voucher.atelier;
    try {
      await enregistrerReglages({ ...reglages(), voucher }, versionLue);
      versionLue = (etat.brut.reglages_maj || {})[etat.entiteId];
      edites = structuredClone(reglages());
      toast(tr("Vouchers enregistrés. Les prochains envois suivent ; les vouchers déjà partis gardent leur forme."));
    } catch (err) {
      if (err.conflit) toast(tr("Quelqu'un d'autre a enregistré les réglages pendant que vous les modifiiez. Rechargez la page pour voir sa version, puis refaites vos changements."), true);
      else toast(tr("Enregistrement impossible : {message}", { message: err.message }), true);
    }
    dessiner();
  });

  function dessiner() {
    remplirPortees();
    dessinerPortee();
    dessinerLignes();
    majEtat();
    dessinerApercu();
  }

  const corps = h("div", { class: "at-corps", "data-vue": "lignes" });
  const onglets = h("div", { class: "onglets at-onglets", role: "group", "aria-label": tr("Affichage") });
  for (const [vue, nom] of [["lignes", tr("Lignes")], ["apercu", tr("Aperçu")]])
    onglets.append(h("button", { type: "button", "aria-pressed": vue === "lignes" ? "true" : "false", onclick: (e) => {
      corps.dataset.vue = vue;
      for (const b of onglets.children) b.setAttribute("aria-pressed", b === e.currentTarget ? "true" : "false");
      if (vue === "apercu") dessinerApercu();
    } }, nom));
  const bas = h("div", { class: "at-bas" }, depart);
  corps.append(h("div", { class: "at-colonne" }, lignes, bas), h("div", { class: "at-apercu" }, h("p", { class: "aide" }, tr("Exemple avec des données fictives.")), zone));

  racine.append(
    retour,
    h("div", { class: "at-tete" }, h("h1", null, titre), h("span", { class: "pil-sous" }, entiteActive().nom)),
    h("div", { class: "grille-form at-choix" }, taxi ? null : champ(tr("Modèle"), selModele), champ(tr("Réglage pour"), selPortee), champ(taxi ? tr("Langue de la confirmation") : tr("Langue du voucher"), selLangue)),
    aidePortee,
    particuliers,
    onglets,
    corps,
    h("div", { class: "actions barre-fixe at-barre" }, indicateur, annuler, enregistrer)
  );
  dessiner();
  // Les champs de l'agence arrivent après : leurs boutons et leurs valeurs d'exemple s'ajoutent alors.
  chargerChamps().then((d) => {
    defs = d || [];
    if (defs.length) dessiner();
  }, () => {});
  return racine;
}
