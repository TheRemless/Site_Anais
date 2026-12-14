// Nouveau dossier en mode excursions (Secret Travel & Tour) : le client, ses services pris dans la base partenaires,
// et la facture créée dans la foulée avec une réservation par service. Pas de devis, pas d'acompte.
import { genresService } from "../genres-service-calc.mjs";
import { etat, exemple, naviguer, reglages, peut, nomPartenaire, netPrestation, nomClient, clientsProposes, synchroniser, inserer } from "../etat.mjs";
import { redaterLignes } from "../redatage-calc.mjs";
import { h, champ, vider, toast } from "../ui.mjs";
import { formatMontant, formatDate } from "../calc.mjs";
import { descriptionService, personnesTexte } from "../operations-calc.mjs";
import { vide } from "./commun.mjs";
import { selecteurClient } from "./selecteur-client.mjs";
import { choisirPrestation } from "./choix-prestation.mjs";
import { estTaxi } from "../taxi-calc.mjs";
import { prixVenteFige } from "../partenaires-calc.mjs";
import { creerDossierExcursions, langueDocuments, refProposee as refPropose, refExiste, refDefinitive } from "./creation-excursions.mjs";
import { lireBrouillon, viderBrouillon } from "./demande.mjs";
import { entreeMontant, montrerCompris, refusMontant } from "./champ-montant.mjs";
import { lireMontant } from "../montant-calc.mjs";
import { clientsProches } from "../demande-base.mjs";
import { tr } from "../i18n.mjs";
import { identiteDepuisSaisie, verifierTelephoneClient } from "../client-calc.mjs";
import { servicesCreation, saisieDepuisDemande, saisieDuService, parServiceCreation, blocOuvert, libelleCourseSuivi, boutsDuTrajet, avecSiegesRequis, erreursServices } from "../creation-voucher-calc.mjs";
import { blocServiceCreation, ERREURS_TRAJET } from "./champs-voucher.mjs";
import { ouvrirCourseLibre } from "./course-libre.mjs";
import { suivreErreurs, boutonEnCours, apresLeClic } from "../erreurs-formulaire.mjs";
import { erreurClient, erreurNomClient, erreurTelephone, erreurNombre, erreurNavigateur, erreurNumero, gardeEnvoi, aReprendre, estDoublonNumero, messageEchec, relireVraiment, avecDelai, ATTENTE, ecrireUneFois, envoiGarde, identifiantPour } from "../formulaires-calc.mjs";
import { libellesDossier } from "../libelles-modele.mjs";
import { teteSection } from "./listes-commun.mjs";
import { brouillonEcran } from "../brouillon-ecran.mjs";
import { noteBrouillon } from "./brouillon-note.mjs";
import { appliquerFormulaire } from "./ecrans-formulaires.mjs";

export function nouveauDossierExcursions() {
  if (!peut("dossiers.ecrire")) return vide(tr("Accès réservé"), tr("Votre rôle ne permet pas de créer un dossier."), h("a", { class: "bouton secondaire", href: "#/dossiers" }, tr("Retour aux dossiers")));
  const params = new URLSearchParams(location.hash.split("?")[1] || "");
  const regl = reglages();
  // Prévenir sans bloquer (D15) : le code des avertissements arrive juste après l'ouverture de l'écran (le premier écran n'en porte rien) ; les lignes
  // déjà posées (demande collée) sont alors redessinées avec leurs avertissements.
  let avertir = null;
  import("./avertissements-saisie.mjs").then((m) => ((avertir = m), lignes.length && dessiner()));
  const langue = langueDocuments(regl);
  // Taxi : pas de facture, une course payée au chauffeur ; les mots de l'écran suivent le modèle métier (libelles-modele.mjs).
  const taxi = estTaxi(regl);
  const mots = libellesDossier(regl);
  // Une demande collée peut avoir reconnu un client déjà connu.
  const demande = params.get("demande") ? lireBrouillon() : null;
  const selClient = selecteurClient({ valeur: params.get("client") || (demande && demande.client_id) || "", avecNouveau: peut("clients.ecrire"), surChangement: () => majClient() });
  // Les coordonnées sont celles d'un client, pas de la personne qui saisit : aucun remplissage automatique du navigateur.
  const duClient = (attrs) => h("input", { autocomplete: "off", enterkeyhint: "go", ...attrs });
  const nvPrenom = duClient({ id: "prenom", autocapitalize: "words", spellcheck: "false" });
  const nvNom = duClient({ id: "nom", autocapitalize: "words", spellcheck: "false", "aria-required": "true" });
  const nvTel = duClient({ id: "tel", type: "tel", inputmode: "tel", placeholder: "+33 6 00 00 00 00" });
  const nvHotel = duClient({ id: "hotel", autocapitalize: "words", placeholder: exemple("hotel") });
  const nvChambre = duClient({ id: "chambre" });
  const blocNouveau = h("div", { class: "grille-form" }, champ(tr("Prénom"), nvPrenom), champ(tr("Nom de famille"), nvNom), champ(tr("WhatsApp"), nvTel, tr("Facultatif. Avec l'indicatif du pays.")), champ(tr(mots.hotel), nvHotel), champ(tr("Chambre"), nvChambre));
  const saisieClient = selClient.noeud.querySelector("input");
  if (saisieClient) for (const [k, v] of [["enterkeyhint", "go"], ["autocapitalize", "words"], ["spellcheck", "false"]]) saisieClient.setAttribute(k, v);
  // Un client qui existe déjà (même téléphone ou même nom) : on le propose avant d'en créer un second.
  const doublon = h("p", { class: "demande-client", role: "status", hidden: true });
  const chercherDoublon = () => {
    const x = clientsProches({ nom: [nvPrenom.value, nvNom.value].filter(Boolean).join(" "), telephone: nvTel.value }, clientsProposes())[0];
    doublon.hidden = !x;
    if (!x) return;
    doublon.replaceChildren(h("span", null, x.raison === "telephone" ? tr("Ce numéro est déjà celui de {nom}.", { nom: nomClient(x.client) }) : tr("Un client porte déjà ce nom : {nom}.", { nom: nomClient(x.client) })), h("button", { class: "secondaire petit", type: "button", onclick: () => selClient.choisirId(x.client.id) }, tr("Utiliser ce client")));
  };
  for (const i of [nvPrenom, nvNom, nvTel]) i.addEventListener("input", chercherDoublon);
  let controle = null; // l'affichage des erreurs, posé une fois le formulaire construit
  // Brouillon : quitter l'écran n'efface plus rien (audit du 07.12.2026). Branché une fois l'écran construit.
  let noterBrouillon = null;
  function noter() {
    if (noterBrouillon) noterBrouillon();
  }
  const majClient = () => {
    blocNouveau.hidden = !selClient.nouveau;
    // Après le choix : les erreurs des champs masqués s'en vont, celle du choix aussi.
    if (controle) queueMicrotask(controle.rafraichir);
    // Un client choisi ou retiré d'un clic ne passe par aucune frappe dans le formulaire.
    queueMicrotask(noter);
    if (!selClient.nouveau) return void (doublon.hidden = true);
    // Le nom tapé dans la recherche est repris (prénom et nom séparés), sans écraser ce qui est déjà écrit dans ces champs.
    if (!nvPrenom.value && !nvNom.value && selClient.texteSaisi) {
      const id = identiteDepuisSaisie(selClient.texteSaisi);
      nvPrenom.value = id.prenom;
      nvNom.value = id.nom;
    }
    chercherDoublon();
  };

  // Demande collée : le client, l'hôtel et les services sont déjà remplis, il reste à vérifier et à créer.
  if (demande && !demande.client_id) {
    selClient.nouveauClient();
    nvPrenom.value = demande.prenom;
    nvNom.value = demande.nom;
    nvTel.value = demande.telephone || "";
    nvHotel.value = demande.hotel;
  }
  const lignes = demande ? [...demande.lignes] : [];
  // Ce que chaque service portera sur sa réservation et son voucher (heure, lieu de pickup, drop-off, vol, remarques…), rangé sous une de ses
  // lignes. Une demande collée en a déjà lu une partie : prérempli, et modifiable.
  const saisies = new Map();
  if (demande) for (const e of demande.parService || (demande.reservation ? [{ ...demande.reservation, ligneIds: lignes.map((l) => l.id) }] : [])) if (e.ligneIds && e.ligneIds.length) saisies.set(e.ligneIds[0], saisieDepuisDemande(e));
  const services = () => servicesCreation(lignes, { prestations: etat.db.prestations, partenaires: etat.db.partenaires, trajets: etat.db.trajets, genres: genresService(reglages()) });
  // Courses Taxi hors catalogue : leur libellé suit le pickup et le drop-off, tant qu'il n'a pas été réécrit à la main (`description_fixe`).
  // Le service ajouté en dernier reste déplié sur téléphone.
  const coursesLibres = new Set();
  let dernierAjout = null;
  const telephone = () => !!(window.matchMedia && window.matchMedia("(max-width: 719px)").matches);
  const suivreCourse = (sv) => (s) => {
    for (const l of lignes.filter((x) => coursesLibres.has(x.id) && !x.description_fixe && sv.ligneIds.includes(x.id))) {
      const nouveau = libelleCourseSuivi(l, s);
      if (!nouveau) continue;
      l.titre = l.libelle = nouveau;
      const i = lignes.indexOf(l);
      const titre = document.getElementById(`s${i}-titre`);
      if (titre) titre.textContent = nouveau;
      const desc = document.getElementById(`s${i}-desc`);
      if (desc) desc.value = descriptionService({ ...l, libelle: nouveau }, langue);
    }
  };
  // Adultes et enfants du dossier (Secret, contrôle du 17.11.2026, D8) : le prix enfant et le nombre de personnes servent dès l'ajout d'un service,
  // et un service sans tarif enfant ou par véhicule compte les enfants du dossier. Une demande collée les préremplit.
  const pDemande = (demande && demande.personnes) || {};
  const nombre = (attrs) => h("input", { type: "number", min: "0", step: "1", inputmode: "numeric", autocomplete: "off", enterkeyhint: "go", ...attrs });
  const nbAdultes = nombre({ id: "nd-adultes", value: pDemande.adultes ?? "" });
  const nbEnfants = nombre({ id: "nd-enfants", value: pDemande.enfants ?? "" });
  const personnesSaisies = () => {
    const a = Math.max(0, Math.floor(Number(nbAdultes.value) || 0));
    const e = Math.max(0, Math.floor(Number(nbEnfants.value) || 0));
    return taxi || !(a + e) ? null : { adultes: a, enfants: e };
  };
  // Une date ou un groupe qui changent : le prix et le net venus du catalogue suivent (périodes et paliers), un montant tapé reste.
  const totalSaisi = () => { const p = personnesSaisies(); return p ? p.adultes + p.enfants : null; };
  let groupeVu = totalSaisi();
  const suivreCatalogue = (modifier) => {
    const avant = lignes.map((x) => ({ ...x }));
    const ancien = groupeVu;
    if (modifier) modifier();
    groupeVu = totalSaisi();
    for (const x of redaterLignes(avant, lignes, { prestations: etat.db.prestations, netDe: netPrestation, groupeAvant: () => ancien, groupeApres: () => groupeVu })) if (x.prix) refusees.delete(`${x.ligne.id}-p`);
  };
  for (const x of [nbAdultes, nbEnfants]) x.addEventListener("change", () => (suivreCatalogue(), dessiner()));
  // Le service suivant se fait en général le même jour et pour les mêmes personnes que le précédent.
  const defautsAjout = () => {
    const l = [...lignes].reverse().find((x) => x.date_service);
    return { date: l ? l.date_service : "", ...(demande && demande.personnes ? demande.personnes : {}), ...(personnesSaisies() || {}) };
  };
  // Service hors catalogue à prix de groupe (18.11.2026) : pas de quantité, le prix est le total ; ses participants restent modifiables.
  const parGroupeLibre = (l) => !!l.libre && l.par === "grp";
  // Prix par personne hors catalogue : la quantité suit les participants tant qu'elle était leur nombre.
  // Participants refusés : la saisie reste sur la ligne et revient à chaque redessin, avec son message.
  const refusees = new Map(); // « ligne-clé » → texte saisi
  const participant = (l, cle) => refusees.get(`${l.id}-${cle}`) ?? ((l.personnes && l.personnes[cle]) || 0);
  const changerParticipants = (l, cle, entree) => {
    const valeur = entree.value;
    // Un nombre refusé reste dans le champ, avec son message : rien n'est corrigé en silence.
    if (erreurNombre(valeur, { entier: true, illisible: entree.validity && entree.validity.badInput })) return void refusees.set(`${l.id}-${cle}`, valeur);
    refusees.delete(`${l.id}-${cle}`);
    const avant = { adultes: 0, enfants: 0, ...(l.personnes || {}) };
    const apres = { ...avant, [cle]: Math.max(0, Math.floor(Number(valeur) || 0)) };
    if (l.par === "pp" && Number(l.qte) === avant.adultes + avant.enfants && apres.adultes + apres.enfants > 0) l.qte = apres.adultes + apres.enfants;
    if (apres.adultes + apres.enfants) l.personnes = { adultes: apres.adultes, enfants: apres.enfants };
    else delete l.personnes;
    redessiner();
  };
  // Le prix d'une ligne, lu comme partout. Refusé : la ligne reste sans prix, le texte revient à chaque redessin avec sa raison.
  const champPrix = (l, i) => {
    const fige = prixVenteFige(l, etat.db, { droitPrix: peut("partenaires.prix") });
    const entree = entreeMontant({ id: `s${i}-p`, enterkeyhint: "go", value: refusees.get(`${l.id}-p`) ?? l.unite ?? "", disabled: fige, title: fige ? tr("Prix du catalogue : votre rôle ne permet pas de le changer.") : null, onchange: () => {
      const lu = lireMontant(entree.value);
      if (lu.erreur && lu.erreur !== "vide") refusees.set(`${l.id}-p`, entree.value);
      else refusees.delete(`${l.id}-p`);
      l.unite = lu.erreur ? null : lu.valeur;
      redessiner();
    } });
    const bloc = champ(parGroupeLibre(l) ? tr("Prix du groupe ({devise})", { devise: regl.devise }) : tr("Prix ({devise})", { devise: regl.devise }), entree);
    if (!fige) montrerCompris(entree, regl.devise, lireMontant);
    return bloc;
  };
  const liste = h("div");
  const total = h("p", { class: "total-edition" });
  // Redessin après une saisie dans une ligne : au tour suivant (le focus a fini de se déplacer), et pour une date en cours de frappe, quand
  // on la quitte seulement (la redessiner à chaque chiffre de l'année interromprait la saisie).
  let aDessiner = null;
  function redessiner() {
    if (aDessiner) return;
    // Après le relâchement d'un clic en cours : le bouton visé n'est pas remplacé sous la souris.
    aDessiner = true;
    apresLeClic(() => {
      if (!aDessiner) return;
      const a = document.activeElement;
      if (a && a.type === "date" && liste.contains(a)) {
        aDessiner = null;
        return void a.addEventListener("blur", redessiner, { once: true });
      }
      dessiner();
    });
  }
  const vidangerDessin = () => aDessiner && dessiner();
  function dessiner() {
    aDessiner = null;
    // Le champ qui a le curseur le retrouve après le redessin.
    const actif = document.activeElement && liste.contains(document.activeElement) ? document.activeElement.id : "";
    vider(liste);
    if (!lignes.length) liste.append(h("p", { class: "vide-court" }, tr(mots.aucunService)));
    // La description sur la facture se recalcule (prestation, personnes, date) tant qu'elle n'a pas été corrigée à la main.
    const description = (l) => (l.description_fixe ? l.description : descriptionService({ ...l, libelle: l.titre || l.libelle }, langue));
    // Le bloc du voucher se pose sous la première ligne du service (une ligne enfant partage celui de sa ligne adulte).
    const tous = services();
    const parLigne = new Map(tous.map((sv) => [sv.cle, sv]));
    const blocVoucher = (l) => {
      const sv = parLigne.get(l.id);
      if (!sv) return null;
      // Taxi : le pickup et le drop-off montrent d'emblée les deux bouts du trajet, ce que la Booking confirmation imprimera.
      const saisie = saisieDuService(saisies, sv);
      if (taxi) boutsDuTrajet(saisie, sv);
      return blocServiceCreation({ service: sv, saisie, taxi, prefixe: `s-${l.id}`, aideLieu: tr("Vide : l'adresse du client."), ouvert: blocOuvert({ telephone: telephone(), nbServices: tous.length, service: sv, dernier: dernierAjout }), surSaisie: suivreCourse(sv) });
    };
    lignes.forEach((l, i) =>
      liste.append(
        h(
          "div",
          { class: "carte-ligne" },
          h("div", { class: "carte-ligne-tete" }, h("strong", { id: `s${i}-titre` }, l.kind === "texte" ? tr("Note") : l.titre || l.libelle), h("span", { class: "calc" }, l.kind === "texte" ? "" : formatMontant((Number(l.unite) || 0) * (Number(l.qte) || 0))), h("span", { class: "outils" }, h("button", { class: "lien danger-texte", type: "button", id: `s${i}-retirer`, "aria-label": tr("Retirer « {titre} »", { titre: l.kind === "texte" ? tr("Note") : l.titre || l.libelle }), onclick: () => retirer(i) }, tr("Retirer")))),
          l.kind === "texte"
            ? h("p", { class: "aide" }, l.libelle)
            : [
                h("div", { class: "grille-form compacte" }, champ(tr("Date du service"), h("input", { id: `s${i}-d`, type: "date", autocomplete: "off", value: l.date_service || "", onchange: (e) => { if (e.target.validity && e.target.validity.badInput) return; suivreCatalogue(() => (l.date_service = e.target.value || null)); redessiner(); } })), parGroupeLibre(l) ? null : champ(tr("Quantité"), nombre({ id: `s${i}-q`, min: "1", value: l.qte, onchange: (e) => { if (e.target.validity && e.target.validity.badInput) return; suivreCatalogue(() => (l.qte = e.target.value === "" ? 1 : Number(e.target.value))); redessiner(); } })), champPrix(l, i)),
                l.libre && l.par ? h("div", { class: "grille-form compacte" }, champ(tr("Adultes"), nombre({ id: `s${i}-a`, value: participant(l, "adultes"), onchange: (e) => changerParticipants(l, "adultes", e.target) })), champ(tr("Enfants"), nombre({ id: `s${i}-e`, value: participant(l, "enfants"), onchange: (e) => changerParticipants(l, "enfants", e.target) }))) : null,
                champ(tr(mots.libelleLigne), h("input", { id: `s${i}-desc`, autocomplete: "off", enterkeyhint: "go", value: description(l), oninput: (e) => ((l.description = e.target.value), (l.description_fixe = true)) }), [l.partenaire_id ? nomPartenaire(l.partenaire_id) : "", langue === "en" ? tr("Texte vu par le client, en anglais. Modifiable.") : tr("Texte vu par le client. Modifiable.")].filter(Boolean).join(" · ")),
                blocVoucher(l),
              ]
        )
      )
    );
    // Date passée, net au-dessus du prix, contrat échu (D15) : le net ne se compare qu'avec le droit des nets, jamais en Taxi.
    if (avertir) avertir.poserAvertissements(liste, lignes, { voitNets: peut("partenaires.nets"), taxi, devise: regl.devise });
    const somme = lignes.filter((l) => l.kind !== "texte").reduce((s, l) => s + (Number(l.unite) || 0) * (Number(l.qte) || 0), 0);
    total.textContent = !lignes.length ? "" : tr(mots.total, { montant: formatMontant(somme) });
    // Les champs partagés du voucher : pas de remplissage automatique (ce sont les données d'un client), Entrée envoie le formulaire.
    for (const x of liste.querySelectorAll('.creation-voucher input:not([type="checkbox"])')) {
      x.setAttribute("autocomplete", "off");
      x.setAttribute("enterkeyhint", "go");
    }
    if (actif) {
      const x = document.getElementById(actif);
      if (x) x.focus({ preventScroll: true });
    }
    if (controle) controle.rafraichir();
    // Un service ajouté depuis une fenêtre, ou retiré, ne passe par aucune frappe dans le formulaire.
    noter();
  }
  // Service retiré : le focus passe au suivant, sinon au précédent, sinon au bouton d'ajout.
  function retirer(i) {
    lignes.splice(i, 1);
    dessiner();
    const suite = document.getElementById(`s${Math.min(i, lignes.length - 1)}-retirer`) || document.getElementById("nd-ajouter");
    if (suite) suite.focus({ preventScroll: true });
  }
  dessiner();

  const ref = h("input", { id: "ref", value: refPropose(regl), autocomplete: "off", autocapitalize: "none", spellcheck: "false", enterkeyhint: "go", "aria-required": "true" });
  const refProposee = ref.value;
  // Note interne du dossier (`dossiers.notes`, 19.11.2026) : la même que « Coller une confirmation » et l'écran de Mook, jamais imprimée.
  const notes = h("textarea", { id: "notes", rows: 2, enterkeyhint: "enter", placeholder: tr(mots.exempleNote) });
  if (demande) notes.value = demande.notes;
  // Échec de l'enregistrement : le message près du bouton, tout ce qui est saisi reste.
  const erreur = h("div", { class: "erreur-envoi", role: "alert" });
  const patience = h("p", { class: "aide", role: "status" });
  const libelleCreer = () => tr(mots.creer);
  const bouton = h("button", { class: "principal", type: "submit", id: "nd-creer" }, libelleCreer());
  const ajouterService = h("button", { class: "principal petit", type: "button", id: "nd-ajouter", onclick: () => choisirPrestation({ langue, devise: regl.devise, sansCompagnie: true, defauts: defautsAjout(), onAjout: (nouvelles) => { nouvelles.forEach((l) => lignes.push({ ...l, titre: l.kind === "texte" ? undefined : l.libelle })); dernierAjout = (nouvelles.find((l) => l.kind !== "texte") || {}).id || dernierAjout; dessiner(); } }) }, tr(mots.ajouter));

  // Toutes les erreurs du moment, champ par champ (règles dans formulaires-calc.mjs).
  let refusNumero = null;
  function collecter() {
    const out = [];
    const noter = (id, message, contexte = "") => message && out.push({ id, message, contexte });
    const illisible = (id) => {
      const x = document.getElementById(id);
      return !!(x && x.validity && x.validity.badInput);
    };
    const saisi = (id) => (document.getElementById(id) || {}).value;
    noter("client", erreurClient({ choisi: selClient.valeur, nouveau: selClient.nouveau, tape: saisieClient ? saisieClient.value : "" }));
    if (selClient.nouveau) {
      noter("nom", erreurNomClient(nvNom.value));
      noter("tel", erreurTelephone(nvTel.value));
    }
    if (mots.personnes) for (const x of [nbAdultes, nbEnfants]) noter(x.id, erreurNombre(x.value, { entier: true, illisible: x.validity && x.validity.badInput }));
    lignes.forEach((l, i) => {
      if (l.kind === "texte") return;
      const titre = l.titre || l.libelle;
      if (illisible(`s${i}-d`)) noter(`s${i}-d`, erreurNavigateur({ type: "date", illisible: true }), titre);
      // La valeur à l'écran, avant même que la ligne la reprenne (à la sortie du champ) : l'erreur part dès qu'elle est valide.
      noter(`s${i}-q`, erreurNombre(saisi(`s${i}-q`) ?? l.qte, { min: 1, entier: true, illisible: illisible(`s${i}-q`) }), titre);
      const prix = lireMontant(saisi(`s${i}-p`) ?? l.unite ?? "");
      if (!prixVenteFige(l, etat.db, { droitPrix: peut("partenaires.prix") }) && prix.erreur && prix.erreur !== "vide") noter(`s${i}-p`, refusMontant(prix.erreur), titre);
      for (const k of ["a", "e"]) noter(`s${i}-${k}`, erreurNombre(saisi(`s${i}-${k}`), { entier: true, illisible: illisible(`s${i}-${k}`) }), titre);
    });
    if (!lignes.some((l) => l.kind !== "texte")) noter("nd-ajouter", tr(mots.serviceManquant));
    // Retour au point de départ sans programme (ou durée illisible), sièges : 10 au plus, et avec un enfant ou un bébé sur un transfert,
    // child seat, baby seat ou aucun siège (relecture de la PR 327).
    const parService = avecSiegesRequis(services(), parServiceCreation(services(), saisies), { taxi });
    for (const e of erreursServices(parService)) {
      const cle = e.ligneIds.find((id) => document.getElementById(`s-${id}-${e.suffixe}`));
      // Champ absent du bloc : le message se pose sur la ligne du service, qui bloque quand même la création.
      const repli = `s${Math.max(0, lignes.findIndex((l) => e.ligneIds.includes(l.id)))}-desc`;
      noter(cle ? `s-${cle}-${e.suffixe}` : repli, tr(ERREURS_TRAJET[e.code]), titreDe(e.ligneIds));
    }
    // Ce que le navigateur refuserait seul dans les champs du voucher (heure à moitié saisie, nombre illisible).
    for (const x of liste.querySelectorAll(".creation-voucher input")) if (x.validity && (x.validity.badInput || x.validity.patternMismatch)) noter(x.id, erreurNavigateur({ type: x.type, illisible: x.validity.badInput, motif: x.validity.patternMismatch }), titreDe([x.id]));
    noter("ref", erreurNumero(ref.value, { existe: refExiste, manquant: tr(mots.numeroManquant), refus: refusNumero }));
    return out;
  }
  const titreDe = (ids) => {
    const l = lignes.find((x) => ids.some((id) => id === x.id || String(id).startsWith(`s-${x.id}-`)));
    return l ? l.titre || l.libelle : "";
  };

  // Un échec a pu laisser une partie écrite (le client, puis le dossier) : on la retrouve avant de réessayer, sans rien créer deux fois.
  const garde = gardeEnvoi();
  let avantEnvoi = null;
  let nouveauSaisi = null;
  let refEnvoyee = ""; // le numéro réellement parti : c'est lui que la reprise cherche, même s'il a été changé depuis
  let aEchoue = false;
  function reprendre() {
    const r = aReprendre({ avant: avantEnvoi, clients: etat.db.clients, dossiers: etat.db.dossiers, clientChoisi: selClient.valeur, nouveau: selClient.nouveau ? nouveauSaisi : null, ref: refEnvoyee || ref.value });
    if (r.clientId && selClient.nouveau) selClient.choisirId(r.clientId);
    if (!r.dossier) return false;
    viderBrouillon();
    oublierBrouillon();
    // Le numéro est désormais celui de ce dossier : plus d'erreur à montrer sur ce formulaire.
    controle.oublier();
    const lien = h("a", { class: "bouton principal", href: `#/dossier/${r.dossier.id}` }, tr("Ouvrir le dossier {ref}", { ref: r.dossier.ref }));
    erreur.replaceChildren(h("p", null, tr("Le dossier {ref} est créé, mais l'enregistrement s'est interrompu. Ouvrez-le pour le compléter.", { ref: r.dossier.ref })));
    bouton.replaceWith(lien);
    lien.focus();
    return true;
  }

  // Pendant l'envoi, les champs ne se touchent plus ; le curseur va sur la phrase qui le dit, jamais au sommet de la page.
  function geler(oui) {
    for (const f of formulaire.querySelectorAll("fieldset")) f.inert = oui;
    racine.toggleAttribute("data-occupe", oui);
    if (oui) {
      patience.textContent = tr("Enregistrement en cours.");
      patience.setAttribute("tabindex", "-1");
      patience.focus({ preventScroll: true });
    } else {
      const surLaPhrase = document.activeElement === patience || document.activeElement === document.body;
      patience.textContent = "";
      if (surLaPhrase && bouton.isConnected) bouton.focus({ preventScroll: true });
    }
  }
  const ouvrir = (d) => ({ action: tr("Ouvrir"), faire: () => naviguer(`#/dossier/${d.id}`) });
  function reussie(d) {
    viderBrouillon();
    oublierBrouillon();
    // La personne est partie ailleurs : on le lui dit sans la ramener de force.
    if (!formulaire.isConnected) return toast(tr("Dossier {ref} créé.", { ref: d.ref }), false, ouvrir(d));
    naviguer(`#/dossier/${d.id}`);
  }
  function echec(err) {
    console.warn(err);
    if (!formulaire.isConnected) {
      const r = aReprendre({ avant: avantEnvoi, clients: etat.db.clients, dossiers: etat.db.dossiers, clientChoisi: selClient.valeur, nouveau: selClient.nouveau ? nouveauSaisi : null, ref: refEnvoyee || ref.value });
      if (r.dossier) oublierBrouillon();
      else reprendreLaGarde();
      if (r.dossier) return toast(tr("Le dossier {ref} est créé, mais l'enregistrement s'est interrompu. Ouvrez-le pour le compléter.", { ref: r.dossier.ref }), true, ouvrir(r.dossier));
      const reste = r.clientId && selClient.nouveau ? tr("Seul le client a été enregistré.") : "";
      return toast([tr("Le dossier n'a pas été créé."), reste, messageEchec(err)].filter(Boolean).join(" "), true);
    }
    // Le client a pu être écrit avant le refus : on le reprend dans tous les cas, jamais un second.
    aEchoue = true;
    // Le brouillon revient ; la reprise l'efface de nouveau si le dossier a bien été créé.
    reprendreLaGarde();
    if (reprendre()) return;
    if (estDoublonNumero(err)) {
      refusNumero = { valeur: ref.value, message: tr("Ce numéro existe déjà. Modifiez-le.") };
      controle.soumettre();
      return;
    }
    erreur.replaceChildren(h("p", null, messageEchec(err)));
    erreur.scrollIntoView({ block: "nearest" });
  }
  // Un envoi sans réponse reste « en vol » : « Réessayer » attend sa réponse au lieu d'en lancer un second.
  let enVol = null;
  async function attendreEnvoi(promesse, attente) {
    erreur.replaceChildren();
    geler(true);
    const finir = async () => {
      await attente.fin(tr("Réessayer"));
      geler(false);
    };
    let reponse;
    try {
      reponse = await avecDelai(promesse, ATTENTE.long);
    } catch (err) {
      enVol = null;
      await finir();
      return echec(err);
    }
    if (reponse.fini) {
      enVol = null;
      return reussie(reponse.valeur);
    }
    const premiere = enVol !== promesse;
    enVol = promesse;
    await finir();
    erreur.replaceChildren(h("p", null, tr("Pas de réponse pour l'instant. « Réessayer » attend celle de l'envoi en cours : rien n'est créé deux fois.")));
    // La réponse arrive sans nouvel essai : on la traite quand même (pendant un essai, c'est lui qui la traite).
    if (premiere)
      promesse.then(
        (d) => enVol === promesse && !garde.occupe && ((enVol = null), reussie(d)),
        (err) => enVol === promesse && !garde.occupe && ((enVol = null), echec(err))
      );
  }

  // Le nouveau client est écrit d'ici, avec un identifiant fixé avant l'envoi : un nouvel essai, un retour sur l'écran ou un rechargement
  // retombent sur la même ligne. Mêmes champs que creerDossierExcursions, à qui l'on passe ensuite le client existant.
  const enAttente = envoiGarde(() => sessionStorage, `gestion-nouveau-client:${etat.session.id}:${etat.entiteId}`);
  async function assurerClient(c) {
    const personne = [c.prenom.trim(), c.nom.trim(), c.telephone.trim()];
    const garde_ = enAttente.lire();
    const id = identifiantPour(garde_, personne, () => crypto.randomUUID());
    const reprise = !!garde_ && garde_.id === id;
    enAttente.garder({ id, personne: JSON.stringify(personne) });
    const ici = () => etat.db.clients.some((x) => x.id === id);
    const adresse = [c.hotel.trim(), c.chambre.trim() ? `Room ${c.chambre.trim()}` : ""].filter(Boolean).join(", ");
    const r = await ecrireUneFois({
      existe: async () => {
        if (reprise && !ici() && !(await relireVraiment(synchroniser))) throw new Error("Failed to fetch");
        return ici();
      },
      inserer: () => inserer("clients", { id, civilite: "", prenom: c.prenom.trim(), nom: c.nom.trim(), adresse, telephone: verifierTelephoneClient(c.telephone.trim(), "").valeur, email: "", notes: "" }),
    });
    if (r === "deja" && !ici()) await synchroniser();
    return id;
  }

  async function creer(e) {
    e.preventDefault();
    await garde.lancer(async () => {
      if (!bouton.isConnected) return;
      if (enVol) return attendreEnvoi(enVol, boutonEnCours(bouton, { attente: tr("Vérification…") }));
      vidangerDessin();
      if (aEchoue) {
        const relecture = boutonEnCours(bouton, { attente: tr("Vérification…"), long: patience });
        const relu = await relireVraiment(synchroniser);
        await relecture.fin(tr("Réessayer"));
        if (!relu) return void erreur.replaceChildren(h("p", null, tr("Impossible de vérifier ce qui a déjà été enregistré : rien n'est créé. Vérifiez le réseau, puis réessayez.")));
        if (reprendre()) return;
      }
      erreur.replaceChildren();
      if (!controle.soumettre()) return;
      suspendreBrouillon();
      const attente = boutonEnCours(bouton, { attente: tr("Création…") });
      avantEnvoi ||= { clients: new Set(etat.db.clients.map((c) => c.id)), dossiers: new Set(etat.db.dossiers.map((d) => d.id)) };
      if (selClient.nouveau) nouveauSaisi = { prenom: nvPrenom.value, nom: nvNom.value, telephone: nvTel.value };
      // Ce qui part est lu maintenant, d'un bloc.
      const demandeEnvoi = { client: selClient.valeur ? { id: selClient.valeur } : { prenom: nvPrenom.value, nom: nvNom.value, telephone: nvTel.value, hotel: nvHotel.value, chambre: nvChambre.value }, lignes: [...lignes], notes: notes.value, parService: parServiceCreation(services(), saisies), personnes: personnesSaisies() };
      const envoi = (async () => {
        ref.value = await refDefinitive(ref.value, refProposee, regl);
        refEnvoyee = ref.value;
        const client = demandeEnvoi.client.id ? demandeEnvoi.client : { id: await assurerClient(demandeEnvoi.client) };
        const d = await creerDossierExcursions({ ...demandeEnvoi, client, ref: ref.value });
        enAttente.oublier();
        return d;
      })();
      await attendreEnvoi(envoi, attente);
    });
  }
  majClient();

  const formulaire = h(
    "form",
    { class: "formulaire formulaire-dossier", id: "nouveau-dossier", "data-sans-attente": "", onsubmit: creer },
    h("fieldset", null, h("legend", null, tr("Client")), selClient.noeud, doublon, blocNouveau),
    h("fieldset", null, h("legend", null, tr(mots.services)), mots.personnes ? h("div", { class: "grille-form compacte" }, champ(tr("Adultes"), nbAdultes), champ(tr("Enfants"), nbEnfants, tr("Le prix enfant du catalogue sert dès l'ajout d'un service."))) : null, liste, h("div", { class: "ajouts" }, ajouterService, taxi ? h("button", { class: "secondaire petit", type: "button", onclick: () => ouvrirCourseLibre({ date: defautsAjout().date, onAjout: ({ ligne, saisie }) => { lignes.push(ligne); saisies.set(ligne.id, saisie); coursesLibres.add(ligne.id); dernierAjout = ligne.id; dessiner(); } }) }, tr("Course hors catalogue")) : null), total),
    h("fieldset", null, h("legend", null, tr(mots.document)), h("div", { class: "grille-form" }, champ(tr("Numéro"), ref, tr("Numéro suivant de l'année pour cette entreprise, modifiable.")), champ(tr("Note interne du dossier (jamais imprimée)"), notes, tr(mots.aideNote)))),
    erreur,
    patience,
    h("div", { class: "actions" }, h("a", { class: "bouton secondaire", href: "#/dossiers", onclick: () => oublierBrouillon() }, tr("Annuler")), bouton)
  );
  controle = suivreErreurs(formulaire, collecter, { titreResume: (n) => tr("{n} points à corriger avant de créer", { n }) });

  // Les réglages de l'agence (« Personnaliser ») : le dossier, et la fiche du client créée ici. Avant le brouillon, qui passe après.
  appliquerFormulaire("dossier", formulaire, { nouveau: true });
  appliquerFormulaire("client", blocNouveau, { nouveau: true, lien: false });
  const brouillon = brouillonEcran(`nouveau:${etat.session.id}:${etat.entiteId}:${location.hash.split("?")[1] || ""}`, demande ? JSON.stringify(demande) : "");
  const champsGardes = { prenom: nvPrenom, nom: nvNom, telephone: nvTel, hotel: nvHotel, chambre: nvChambre, adultes: nbAdultes, enfants: nbEnfants, notes };
  const saisieEnCours = () => ({
    client: selClient.valeur,
    nouveau: selClient.nouveau,
    recherche: selClient.valeur ? "" : selClient.nouveau ? selClient.texteSaisi : saisieClient ? saisieClient.value : "",
    ...Object.fromEntries(Object.entries(champsGardes).map(([k, c]) => [k, c.value])),
    lignes,
    saisies: [...saisies],
    coursesLibres: [...coursesLibres],
    refusees: [...refusees],
    // Le numéro proposé n'est pas gardé : un autre dossier a pu le prendre entre-temps.
    ref: ref.value === refProposee ? null : ref.value,
  });
  function reprendreBrouillon(v) {
    if (saisieClient) saisieClient.value = v.recherche || "";
    if (v.nouveau) selClient.nouveauClient();
    else if (v.client) selClient.choisirId(v.client);
    for (const [k, c] of Object.entries(champsGardes)) if (typeof v[k] === "string") c.value = v[k];
    lignes.splice(0, lignes.length, ...v.lignes);
    saisies.clear();
    for (const [k, s] of v.saisies) saisies.set(k, s);
    coursesLibres.clear();
    for (const id of v.coursesLibres) coursesLibres.add(id);
    refusees.clear();
    for (const [k, t] of v.refusees) refusees.set(k, t);
    if (typeof v.ref === "string") ref.value = v.ref;
    groupeVu = totalSaisi();
    majClient();
    dessiner();
  }
  // Une copie : les lignes et leurs saisies sont modifiées sur place pendant la saisie.
  let auDepart = JSON.parse(JSON.stringify(saisieEnCours()));
  const oublierBrouillon = () => ((auDepart = null), brouillon.oublier());
  // Pendant l'envoi, pas de brouillon : revenir sur l'écran ne doit pas permettre de créer le dossier deux fois. Il revient si rien n'est créé,
  // sauf quand un brouillon plus récent a été commencé entre-temps.
  let departSuspendu = null;
  const suspendreBrouillon = () => ((departSuspendu = auDepart || departSuspendu), oublierBrouillon());
  const reprendreLaGarde = () => {
    if (!departSuspendu || (!formulaire.isConnected && brouillon.lire())) return;
    auDepart = departSuspendu;
    noter();
  };
  const garde_ = brouillon.lire();
  if (garde_) {
    reprendreBrouillon(garde_);
    formulaire.prepend(noteBrouillon(() => (oublierBrouillon(), naviguer(location.hash))));
  }
  noterBrouillon = () => auDepart && brouillon.garder(saisieEnCours(), auDepart);
  formulaire.addEventListener("input", noter);
  formulaire.addEventListener("change", noter);

  // Dessiné comme la maquette D (refonte fidèle, 07.12.2026) : titre moyen, une boîte par partie (Client, Services, Dossier), la barre du bas
  // avec le total et « Créer » (listes.css).
  const racine = h(
    "div",
    { class: "lst lst-nouveau-ecran", "data-titre": tr("Nouveau dossier") },
    teteSection({ titre: tr("Nouveau dossier") }),
    h("p", { class: "aide lst-aide-cat" }, tr(mots.presentation)),
    formulaire
  );
  return racine;
}

export { personnesTexte, formatDate };
