// Réglages de l'entreprise active : tout ce qui apparaît sur les documents et le fonctionnement des dossiers.
import { modulesReglables, moduleAllume, moduleDe, choixModule } from "../modules.mjs";
import { rappelAvantActif, modeRappel } from "../rappel-h1-calc.mjs";
import { etat, exemple, moduleActif, enregistrerReglages, corbeilleDossiers, restaurerDossier, recharger, resumes, resumeDossier, nomClient, naviguer, reglages, estAdmin, entiteActive, estSuperAdmin, peut, tousPaiements, tousDocuments, toutesTaches, historiqueReglages, equipe, thaiPresent, poserGarde } from "../etat.mjs";
import { voucherExemple } from "./voucher.mjs";
import { sectionVouchers } from "./reglages-vouchers.mjs";
import { blocReglagesWhatsApp } from "./whatsapp-reglages.mjs";
import { sectionOptionsAgence } from "./options-organisation.mjs";
import { sectionDoublons } from "./doublons-unifies.mjs";
import { h, champ, confirmer, toast, num, chargerImage, slug, icone } from "../ui.mjs";
import { chargerFeuillePilotage } from "./pilotage-tete.mjs";
import { aujourdhui, formatDate, STATUTS } from "../calc.mjs";
import { LIBELLES_FR, LIBELLES_EN, CGV_FACTURE, CONTENU_DEFAUT, nouvelleLigne } from "../defauts.mjs";
import { CONSIGNES_AGENCE, LIBELLES_ACCORDS_APPORTEUR, LIBELLES_LANGUES_REPONSE, METIERS_LIVRES, VOIX_LIVREES, signerDe } from "../agent-reglages.mjs";
// Lot C1 (devis et factures) : corbeille des documents, prochain numéro, noms des devises.
import { delaisCorbeille } from "../delais-corbeille.mjs";
import { sectionCorbeilleDocuments } from "./corbeille-documents.mjs";
import { blocProchainNumero } from "./prochain-numero.mjs";
import { champDevisesNoms } from "./devises-reglages.mjs";
import { renderDocument } from "../document.mjs";
import { exempleDocument } from "../documents-exemple-calc.mjs";
import { contrastesFaibles, LIBELLE_FISCAL } from "../documents-reglages-calc.mjs";
import { telecharger, vide, apercuA4, plierGroupes } from "./commun.mjs";
import { tr, N_, localeActive } from "../i18n.mjs";
import { etatRappels, heureDepart } from "../rappels-etat.mjs";
import { reglagesFid } from "../fiduciaire-calc.mjs";
// Lot D (équipe, réglages, messages) : historique, archives, moyens de paiement, textes thaïs de l'écran de Mook.
import { groupesModifies, nomGroupe, garderNomPartenaire, archiverVariante, reactiverVariante, variantesActives, identifiantMoyen } from "../reglages-calc.mjs";
import { ecransThaiPour, texteValide, variablesDe, prenomThai } from "../textes-thai.mjs";
// Migration 44 : la personne responsable, le libellé de licence et la voix de l'assistant viennent des réglages, plus du code.
import { responsableDe, remplirResponsable, prenomDe, administrateursDe } from "../noms-calc.mjs";
import { numeroLicenceDe } from "./reglages-vouchers.mjs";
import { clientsPourSauvegarde } from "../partage-clients-calc.mjs";
import { VERSION_SAUVEGARDE, pourSauvegarde, verifierSauvegarde, absentsDeLaSauvegarde, reservationsPerdantLeurPrestataire, fusionnerPartenairesImport } from "../sauvegarde.mjs";
import { statutRenomme } from "../ecrans-calc.mjs";

// Les tables des partenaires font partie de la sauvegarde et de l'import (nets compris pour qui a le droit de les lire).
const TABLES = ["clients", "dossiers", "documents", "paiements", "catalogue", "partenaires", "partenaires_prives", "prestations", "prestations_nets", "trajets", "trajets_nets", "reservations", "reservations_nets", "taches"];

// ---- Exports et sauvegardes (limités à l'entreprise active) -------------------------------------------------
function csv(lignes) {
  // Une cellule qui commence par = + - @ serait lue comme une formule par Excel.
  const cellule = (v) => {
    const texte = String(v ?? "");
    return `"${(typeof v === "string" && /^[=+\-@]/.test(texte) ? `'${texte}` : texte).replaceAll('"', '""')}"`;
  };
  return "﻿" + lignes.map((l) => l.map(cellule).join(";")).join("\r\n");
}

const nomFichierEntite = (base, ext) => `${base}-${entiteActive().slug}-${aujourdhui()}.${ext}`;

function exporterDossiers() {
  const lignes = [[tr("Référence"), tr("Client"), tr("Intitulé"), tr("Statut"), tr("Total"), tr("Reçu"), tr("Reste"), tr("Devise"), tr("Créé le"), tr("Accepté le"), tr("Début"), tr("Fin")]];
  for (const r of resumes()) {
    lignes.push([r.dossier.ref, nomClient(r.client), r.dossier.pays, statutRenomme("dossier", r.statut) || STATUTS[r.statut], r.total, r.recu, r.reste, r.devise || reglages().devise, formatDate(r.dossier.created_at), formatDate(r.dossier.accepte_le), formatDate(r.dossier.date_depart), formatDate(r.dossier.date_retour)]);
  }
  telecharger(nomFichierEntite("dossiers", "csv"), csv(lignes), "text/csv;charset=utf-8");
}

async function exporterPaiements() {
  const paiements = await tousPaiements();
  const lignes = [[tr("Date"), tr("Référence"), tr("Client"), tr("Type"), tr("Moyen"), tr("Montant"), tr("Devise"), tr("Montant d'origine"), tr("Devise d'origine"), tr("Note")]];
  for (const p of paiements) {
    const d = etat.db.dossiers.find((x) => x.id === p.dossier_id);
    const c = d && etat.db.clients.find((x) => x.id === d.client_id);
    lignes.push([formatDate(p.date), d ? d.ref : "", nomClient(c), p.type, p.moyen, p.montant, ((d && resumeDossier(d.id)) || {}).devise || reglages().devise, p.origine_montant ?? "", p.origine_devise, p.note]);
  }
  telecharger(nomFichierEntite("paiements", "csv"), csv(lignes), "text/csv;charset=utf-8");
}

async function exporterTout() {
  const sauvegarde = { version: VERSION_SAUVEGARDE, entreprise: entiteActive().slug, exporte_le: new Date().toISOString() };
  for (const t of TABLES) sauvegarde[t] = pourSauvegarde(t, etat.db[t]);
  // Ses propres fiches seulement : une fiche partagée par une autre entreprise (ZTP) reste dans la sauvegarde de son entreprise.
  sauvegarde.clients = pourSauvegarde("clients", clientsPourSauvegarde(etat.db.clients, etat.entiteId));
  // Les réglages de l'entreprise (textes des documents, coordonnées de paiement, numérotation) font partie de la sauvegarde.
  if (peut("reglages.ecrire")) sauvegarde.reglages = reglages();
  // Documents et paiements ne sont pas en mémoire : on les lit dans la base.
  sauvegarde.documents = await tousDocuments();
  sauvegarde.paiements = await tousPaiements();
  // Toutes les tâches, pas seulement celles gardées en mémoire (les terminées depuis plus d'un mois n'y sont pas).
  sauvegarde.taches = pourSauvegarde("taches", await toutesTaches());
  telecharger(nomFichierEntite("sauvegarde", "json"), JSON.stringify(sauvegarde, null, 2), "application/json");
  toast(tr("Sauvegarde téléchargée. Gardez ce fichier en lieu sûr : il contient les données clients. Les fichiers joints n'y sont pas."));
}

async function importer(fichier) {
  let data;
  try {
    data = JSON.parse(await fichier.text());
  } catch {
    toast(tr("Ce fichier n'est pas une sauvegarde valide."), true);
    return;
  }
  const verif = verifierSauvegarde(data, entiteActive().slug);
  if (!verif.ok) {
    toast(verif.erreur === "autre_entreprise" ? tr("Cette sauvegarde est celle de l'entreprise « {autre} » : elle ne peut pas être importée dans « {nom} ».", { autre: verif.entreprise, nom: entiteActive().nom }) : tr("Ce fichier n'a pas le format d'une sauvegarde."), true);
    return;
  }
  const resume = TABLES.map((t) => `${(data[t] || []).length} ${t}`).join(", ");
  const remplace = !!(data.partenaires && data.partenaires.length) && document.getElementById("import-remplacer") && document.getElementById("import-remplacer").checked;
  // Remplacer : on importe d'abord, puis on retire seulement ce que le fichier ne contient plus. On dit combien de réservations perdraient leur lien.
  const absents = remplace ? absentsDeLaSauvegarde({ partenaires: etat.db.partenaires, prestations: etat.db.prestations, trajets: etat.db.trajets }, data) : null;
  const perdent = remplace ? reservationsPerdantLeurPrestataire(etat.db.reservations, absents).length : 0;
  const phrase = remplace
    ? tr(" Ce que le fichier ne contient plus sera supprimé après l'import : {p} partenaires, {s} tarifs et {t} trajets (avec leurs nets). {r} réservations perdraient le lien avec leur prestataire ou leur tarif.", { p: absents.partenaires.length, s: absents.prestations.length, t: absents.trajets.length, r: perdent })
    : tr(" Les éléments qui ont le même identifiant seront remplacés, les autres sont conservés.");
  if (!(await confirmer(tr("Importer {resume} dans l'entreprise « {nom} » ?", { resume, nom: entiteActive().nom }) + phrase, tr("Importer"), !!perdent))) return;
  try {
    const rows = {};
    // Les tables de nets n'ont pas de date de création : une sauvegarde ou un import plus ancien peut en porter une.
    const SANS_DATE = ["partenaires_prives", "prestations_nets", "trajets_nets", "reservations_nets"];
    for (const t of TABLES) rows[t] = pourSauvegarde(t, data[t]).map(({ created_at, ...r }) => ({ ...r, ...(SANS_DATE.includes(t) ? {} : { created_at }), entite_id: etat.entiteId }));
    // Règles des partenaires (migration 43) : un fichier qui ne les porte pas n'efface pas celles de la base.
    rows.partenaires = fusionnerPartenairesImport(rows.partenaires, etat.db.partenaires);
    await etat.store.importer(rows);
    // L'import a réussi : seulement maintenant on retire ce que le fichier ne contient plus. Une erreur plus haut n'a rien supprimé.
    if (remplace) await etat.store.supprimerAbsents(etat.entiteId, absents);
    const caseReglages = document.getElementById("import-reglages");
    if (data.reglages && caseReglages && caseReglages.checked) await enregistrerReglages(garderNomPartenaire(data.reglages, reglages()));
    await recharger();
    toast(tr("Import terminé."));
    naviguer("#/dossiers");
  } catch (err) {
    toast(tr("Import impossible : {message}", { message: err.message }), true);
  }
}

// ---- Corbeille des dossiers supprimés ------------------------------------------------------------------------
// Un dossier supprimé reste récupérable 90 jours (migration 15) avec ses documents, paiements, réservations et tâches.
// Réglages des règles de destination (migration 43). `r.destinations_passeport` : [{ lieux, mentions, note_en, note_fr }] ;
// `r.compagnies` : noms que « par X » traduit en « by X » sur les vouchers, en plus des partenaires.
const versListe = (texte) => String(texte || "").split(",").map((x) => x.trim()).filter(Boolean);
function blocDestinations(r, marque, uid) {
  r.destinations_passeport = Array.isArray(r.destinations_passeport) ? r.destinations_passeport : [];
  const zone = h("div", { class: "destinations-passeport" });
  const dessiner = () => {
    zone.replaceChildren(
      ...[...r.destinations_passeport.map((d, i) => {
        const maj = (cle, valeur) => {
          r.destinations_passeport[i] = { ...r.destinations_passeport[i], [cle]: valeur };
          marque();
        };
        const lieux = h("input", { id: uid(), value: (d.lieux || []).join(", "), placeholder: tr("Lieux séparés par des virgules"), oninput: (e) => maj("lieux", versListe(e.target.value)) });
        const mentions = h("input", { id: uid(), value: (d.mentions || []).join(", "), placeholder: tr("Mots séparés par des virgules"), oninput: (e) => maj("mentions", versListe(e.target.value)) });
        const noteFr = h("textarea", { id: uid(), rows: 3, oninput: (e) => maj("note_fr", e.target.value) });
        noteFr.value = d.note_fr || "";
        const noteEn = h("textarea", { id: uid(), rows: 3, lang: "en", oninput: (e) => maj("note_en", e.target.value) });
        noteEn.value = d.note_en || "";
        const retirer = h("button", { class: "secondaire petit", type: "button", onclick: () => { r.destinations_passeport.splice(i, 1); marque(); dessiner(); } }, tr("Retirer cette destination"));
        return h(
          "div",
          { class: "destination-passeport" },
          h("div", { class: "grille-form" }, champ(tr("Départ ou arrivée"), lieux, tr("La consigne de check-in « passeport » de la compagnie s'imprime pour une ligne qui part de ces lieux ou y arrive.")), champ(tr("Autres mots du libellé"), mentions, tr("Ajoutent seulement la note au client, par exemple le nom du pays."))),
          h("div", { class: "grille-form" }, champ(tr("Note au client (français)"), noteFr), champ(tr("Note au client (anglais)"), noteEn, tr("Vouchers, confirmations, rappels et réponses en anglais."))),
          h("div", { class: "actions gauche" }, retirer)
        );
      }),
      r.destinations_passeport.length ? null : h("p", { class: "vide-court" }, tr("Aucune destination à passeport."))].filter(Boolean)
    );
  };
  dessiner();
  const ajouter = h("button", { class: "secondaire petit", type: "button", onclick: () => { r.destinations_passeport.push({ lieux: [], mentions: [], note_fr: "", note_en: "" }); marque(); dessiner(); zone.querySelector(".destination-passeport:last-of-type input")?.focus(); } }, tr("Ajouter une destination"));
  const compagnies = h("input", { id: uid(), value: (r.compagnies || []).join(", "), placeholder: tr("Noms séparés par des virgules"), oninput: (e) => ((r.compagnies = versListe(e.target.value)), marque()) });
  return h(
    "fieldset",
    null,
    h("legend", null, tr("Destinations à passeport")),
    h("p", { class: "aide" }, tr("Un trajet vers ou depuis une de ces destinations porte la note au client et la consigne de check-in « passeport » de la compagnie (fiche du partenaire).")),
    zone,
    h("div", { class: "actions gauche" }, ajouter),
    champ(tr("Compagnies citées dans les libellés"), compagnies, tr("« par X » devient « by X » sur les vouchers. Les noms des partenaires sont déjà connus : ajoutez seulement les autres compagnies."))
  );
}

function sectionCorbeille() {
  const aideCorbeille = h("p", { class: "aide" });
  const liste = h("div", null, h("p", { class: "aide" }, tr("Chargement…")));
  const dessiner = async () => {
    let lignes;
    const jours = (await delaisCorbeille()).dossiers;
    aideCorbeille.textContent = tr("Un dossier supprimé reste récupérable pendant {jours} jours, avec ses documents, ses paiements, ses réservations et ses tâches. Ensuite il disparaît pour de bon, paiements, factures et fichiers joints compris. Les fichiers joints ne reviennent pas à la restauration.", { jours });
    try {
      lignes = await corbeilleDossiers();
    } catch (err) {
      liste.replaceChildren(h("p", { class: "aide" }, tr("Corbeille indisponible : {message}", { message: err.message })));
      return;
    }
    if (!lignes.length) return liste.replaceChildren(h("p", { class: "vide-court" }, tr("Aucun dossier supprimé ces {jours} derniers jours.", { jours })));
    liste.replaceChildren(
      h(
        "ul",
        { class: "cartes" },
        lignes.map((x) => {
          const client = etat.db.clients.find((c) => c.id === x.ligne.client_id);
          return h(
            "li",
            { class: "carte" },
            h(
              "div",
              { class: "carte-lien statique" },
              h("span", { class: "carte-titre" }, x.ligne.ref),
              h("span", { class: "carte-sous" }, [client ? nomClient(client) : "", x.ligne.pays || x.ligne.bandeau || ""].filter(Boolean).join(" · ")),
              h(
                "span",
                { class: "carte-pied" },
                h("span", null, tr("Supprimé le {date}", { date: formatDate(x.supprime_le) })),
                h(
                  "span",
                  { class: "carte-actions" },
                  h(
                    "button",
                    {
                      class: "secondaire petit",
                      type: "button",
                      onclick: async () => {
                        if (!(await confirmer(tr("Restaurer le dossier « {ref} » avec ses documents, paiements et réservations ? Les fichiers joints ne reviennent pas.", { ref: x.ligne.ref }), tr("Restaurer")))) return;
                        try {
                          const id = await restaurerDossier(x.id);
                          toast(tr("Dossier restauré."));
                          naviguer(`#/dossier/${id}`);
                        } catch (err) {
                          toast(tr("Restauration impossible : {message}", { message: err.message }), true);
                        }
                      },
                    },
                    tr("Restaurer")
                  )
                )
              )
            )
          );
        })
      )
    );
  };
  dessiner();
  return h("section", null, h("h2", null, tr("Dossiers supprimés")), aideCorbeille, liste);
}

// ---- Page de réglages ---------------------------------------------------------------------------------------
const LIBELLES = [
  ["devis", N_("Titre du devis")],
  ["facture", N_("Titre de la facture")],
  ["facture_locale", N_("Titre de la facture locale (vide : comme la facture)")],
  ["ref_devis", N_("Texte devant le numéro (devis)")],
  ["ref_facture", N_("Texte devant le numéro (facture)")],
  ["date_emission", N_("Libellé de la date")],
  ["unite", N_("Colonne du prix unitaire")],
  ["qte", N_("Colonne de la quantité")],
  ["total", N_("Total")],
  ["colonne_montant", N_("Colonne des montants (vide : comme le total)")],
  ["total_final", N_("Barre du total final (vide : comme le total)")],
  ["sous_total", N_("Sous-total")],
  ["remise", N_("Remise")],
  ["montant_recu", N_("Montant reçu")],
  ["equivalent", N_("Début de la ligne d'équivalent indicatif")],
  ["conditions", N_("Titre des conditions de paiement")],
  ["signature_1", N_("Signature du client, première ligne (devis)")],
  ["signature_2", N_("Signature du client, seconde ligne")],
  ["coordonnees", N_("Titre du bloc de contact (pied de page)")],
  ["infos_paiement", N_("Titre du bloc de paiement (pied de page)")],
  ["pied_court", N_("Message de paiement du pied de page court")],
  ["qr_titre", N_("Titre au-dessus du QR code")],
  ["facture_a", N_("Étiquette au-dessus du client (vide : aucune)")],
  ["prestataire", N_("Étiquette du prestataire du service")],
  ["note_devise", N_("Ligne sous le total (ex. Currency: {devise} ({devise_nom}))")],
  ["pied_note", N_("Note en bas de page, sous les coordonnées")],
];
// Textes que « Remplir en français / en anglais » ne doit pas écraser : ils sont propres à l'entreprise.
const LIBELLES_PROPRES = ["qr_titre", "facture_locale", "facture_a", "note_devise", "pied_note"];
// Textes qui n'existent que sur un devis ZTP (ou sa facture locale) : absents des réglages de Secret.
const LIBELLES_DEVIS = ["devis", "ref_devis", "facture_locale", "equivalent", "signature_1", "signature_2"];
const garder = (libelles) => Object.fromEntries(LIBELLES_PROPRES.map((k) => [k, libelles[k]]));

const lire = (o, chemin) => chemin.split(".").reduce((a, k) => (a ? a[k] : undefined), o);
function ecrire(o, chemin, v) {
  const ks = chemin.split(".");
  const dernier = ks.pop();
  ks.reduce((a, k) => a[k], o)[dernier] = v;
}

export function vueReglages() {
  if (!estAdmin()) return vide(tr("Accès réservé"), tr("Les réglages d'une entreprise sont réservés à ses administrateurs."), h("a", { class: "bouton secondaire", href: "#/" }, tr("Retour au tableau de bord")));
  const r = structuredClone(reglages());
  // Chaque entreprise ne règle que ce qui la concerne (Jérémy, 12.11.2026) : ZTP (voyages sur mesure, devis), Secret (excursions, facture
  // directe et vouchers), Taxi (Booking confirmation payée au chauffeur, sans facture). Le mode lu est celui enregistré.
  const fon = ["excursions", "taxi"].includes(r.fonctionnement) ? r.fonctionnement : "sur_mesure";
  const ztp = fon === "sur_mesure";
  const taxi = fon === "taxi";
  let versionLue = (etat.brut.reglages_maj || {})[etat.entiteId];
  let modifie = false;
  const indicateur = h("span", { class: "etat-enregistrement", role: "status" }, "");
  const marque = () => {
    modifie = true;
    indicateur.textContent = tr("Modifications non enregistrées");
    redessinerApercu();
  };
  // Quitter avec des modifications non enregistrées (menu, recherche, autre entreprise, retour) demande d'abord : app.mjs lit cette garde (audit n° 38).
  const garde = () => modifie;
  // La palette « / » change de rubrique sans quitter l'écran : ces adresses-là ne demandent rien et ne perdent rien.
  garde.adresse = () => (/^#\/reglages\?/.test(location.hash) ? location.hash : "#/reglages");
  poserGarde(garde);

  // Champs liés à un chemin des réglages
  let compteur = 0;
  const uid = () => `rg${++compteur}`;
  const texte = (libelle, chemin, { aide, type = "text", multi = false, rows = 3, placeholder, step } = {}) => {
    const id = uid();
    const el = multi ? h("textarea", { id, rows, placeholder }) : h("input", { id, type, step, placeholder });
    el.value = lire(r, chemin) ?? "";
    el.addEventListener("input", () => {
      ecrire(r, chemin, type === "number" ? num(el.value) ?? 0 : el.value);
      marque();
    });
    return champ(tr(libelle), el, aide);
  };
  const reglesReponseChamp = () => {
    // Lot L5 : rien n'est écrit tant que la personne ne tape pas (une clé vide enregistrée empêcherait la reprise de la migration 158).
    if (!r.assistant_voix || typeof r.assistant_voix !== "object") r.assistant_voix = { lieu: "", fr: "", en: "" };
    return texte(N_("Règles de réponse au client"), "assistant_voix.regles_reponse", { multi: true, rows: 5, aide: tr("Une règle par ligne. L'assistant les applique dans chaque réponse au client qu'il prépare, quand elles concernent ce qu'il propose. Jamais de coordonnées bancaires ici.") });
  };
  // Les libellés des consignes viennent de agent-reglages.mjs (fichier partagé avec la fonction, sans tr) : marqués ici pour la traduction.
  void [
    N_("Lieux d'un transfert"),
    N_("Ajouté à la règle sur le pickup et la dépose. Exemple : un aller-retour n'a pas de dépose."),
    N_("Pied du voucher de transfert"),
    N_("Ce que le pied du voucher imprime déjà, pour que l'agent ne le répète pas dans la remarque. Vide : la note du voucher de transfert."),
    N_("Prix d'un service hors catalogue"),
    N_("Comment l'agent traite le prix d'un service qui n'est pas au catalogue."),
    N_("Demandes traitées ailleurs"),
    N_("Une demande que l'agent ne traite pas dans cette entreprise, et quoi dire."),
    N_("Règles de style des réponses au client"),
    N_("Ponctuation, tournures à éviter."),
    N_("Celle du client"),
    N_("Anglais (français si le client écrit en français)"),
    N_("Français (sa langue si le client en écrit une autre)"),
    N_("Non précisé"),
    N_("Aucun accord : l'apporteur ne touche rien"),
    N_("Un accord existe, l'équipe le gère"),
  ];
  // Consignes de l'agence pour l'assistant (lot L5, 29.11.2026) : tout ce que le code disait pour une seule agence vit ici, par entreprise.
  // Un champ vide : le texte livré (neutre, ou rien) s'applique ; « Revenir au texte livré » retire le texte de l'entreprise.
  const consignesAgenceChamps = () => {
    if (!r.assistant_voix || typeof r.assistant_voix !== "object") r.assistant_voix = { lieu: "", fr: "", en: "" };
    const av = r.assistant_voix;
    // L'objet des consignes n'est créé qu'à la première saisie : une clé vide enregistrée empêcherait la reprise de la migration 158.
    const objet = (dans, creer = false) => {
      if (!dans) return av;
      if (av[dans] && typeof av[dans] === "object") return av[dans];
      return creer ? (av[dans] = {}) : null;
    };
    const livre = (cle, libelle, { dans = null, multi = true, rows = 2, aide = "", placeholder = "" } = {}) => {
      const el = multi ? h("textarea", { id: uid(), rows, placeholder }) : h("input", { id: uid(), type: "text", placeholder });
      const lu = objet(dans);
      el.value = lu && typeof lu[cle] === "string" ? lu[cle] : "";
      el.addEventListener("input", () => {
        objet(dans, true)[cle] = el.value;
        marque();
      });
      const revenir = h("button", { type: "button", class: "secondaire petit", onclick: () => ((el.value = ""), objet(dans) && delete objet(dans)[cle], marque()) }, tr("Revenir au texte livré"));
      return h("div", null, champ(libelle, el, aide), h("div", { class: "actions gauche" }, revenir));
    };
    const choix = (cle, libelle, options, aide) => {
      const el = h("select", { id: uid() }, ...options.map(([v, t]) => h("option", { value: v }, t)));
      el.value = typeof av[cle] === "boolean" ? (av[cle] ? "oui" : "non") : typeof av[cle] === "string" ? av[cle] : "";
      el.addEventListener("change", () => {
        if (el.value === "") delete av[cle];
        else av[cle] = el.value === "oui" ? true : el.value === "non" ? false : el.value;
        marque();
      });
      return champ(libelle, el, aide);
    };
    // La voix livrée suit la signature réglée (assistant_voix.signer), sinon le métier.
    const signeLivre = signerDe(r);
    return h(
      "details",
      { class: "consignes-agence" },
      h("summary", null, tr("Consignes de l'agence pour l'assistant")),
      h("p", { class: "aide" }, tr("Ce que l'assistant sait de votre façon de travailler. Un champ vide laisse le texte livré, neutre ou absent.")),
      livre("metier", tr("Métier de l'entreprise"), { multi: false, placeholder: METIERS_LIVRES[fon] || "", aide: tr("Dit à l'assistant en une ligne, par exemple « une agence d'excursions en bateau ».") }),
      choix("signer", tr("Signature des réponses au client"), [["", signeLivre ? tr("Selon le métier : signées") : tr("Selon le métier : sans signature")], ["oui", tr("Signées (prénom et entreprise)")], ["non", tr("Sans signature")]]),
      choix("langue_reponse", tr("Langue des réponses au client"), Object.entries(LIBELLES_LANGUES_REPONSE).map(([v, t]) => [v, tr(t)])),
      h("label", { class: "case" }, h("input", { type: "checkbox", checked: av.suggestion_vente === true, onchange: (e) => ((e.target.checked ? (av.suggestion_vente = true) : delete av.suggestion_vente), marque()) }), tr("Suggérer une excursion du catalogue quand le séjour laisse des jours libres")),
      livre("fr", tr("Voix en français"), { rows: 4, placeholder: (signeLivre ? VOIX_LIVREES.signe : VOIX_LIVREES.conversation).fr, aide: tr("{prenom} et {entreprise} se remplissent seuls.") }),
      livre("en", tr("Voix en anglais"), { rows: 4, placeholder: (signeLivre ? VOIX_LIVREES.signe : VOIX_LIVREES.conversation).en }),
      ...CONSIGNES_AGENCE.map((c) => livre(c.cle, tr(c.libelle), { dans: "consignes", aide: `${tr(c.aide)} ${tr("{prenom} devient le prénom du responsable.")}` })),
      choix("accord_apporteur", tr("Accord avec les apporteurs d'affaires"), Object.entries(LIBELLES_ACCORDS_APPORTEUR).map(([v, t]) => [v, tr(t)]), tr("Ce que l'assistant sait d'un apporteur dont la fiche ne dit rien. Il n'en parle jamais au client ni à l'apporteur.")),
      ztp ? null : livre("prenom_whatsapp", tr("Prénom de la personne qui répond sur WhatsApp"), { multi: false, placeholder: (r.responsable && r.responsable.prenom) || "", aide: tr("Pour le tri, les résumés et la lecture des conversations. Vide : le prénom du responsable.") }),
      ztp ? null : livre("hors_catalogue_entreprise", tr("Ce que l'entreprise prend hors catalogue"), { multi: false, aide: tr("Quand plusieurs entreprises partagent un numéro : par exemple « une course, un taxi ou un transfert privé à prix libre ». Vide : l'assistant demande.") }),
      ztp ? null : livre("description_tri", tr("Description pour le tri des messages WhatsApp"), { multi: false, placeholder: METIERS_LIVRES[fon] || "", aide: tr("Ce que fait l'entreprise, pour reconnaître à qui va un message.") }),
      ztp ? null : livre("description_suivi", tr("Description pour les résumés WhatsApp"), { multi: false, aide: tr("Par exemple « agence d'excursions et de taxis ». Vide : rien.") })
    );
  };
  const liste = (libelle, chemin, aide) => {
    const el = h("textarea", { id: uid(), rows: 4 });
    el.value = lire(r, chemin).join("\n");
    el.addEventListener("input", () => {
      ecrire(r, chemin, el.value.split("\n").map((x) => x.trim()).filter(Boolean));
      marque();
    });
    return champ(tr(libelle), el, aide);
  };
  const image = (libelle, chemin, { maxPx = 800, aide } = {}) => {
    const apercu = h("div", { class: "vignette" });
    const info = h("p", { class: "aide" });
    const maj = () => {
      const v = lire(r, chemin);
      apercu.replaceChildren(v ? h("img", { src: v, alt: "" }) : h("span", { class: "aide" }, tr("Aucune image")));
      retirer.hidden = !v;
    };
    const retirer = h(
      "button",
      {
        class: "lien danger-texte",
        type: "button",
        onclick: () => {
          ecrire(r, chemin, "");
          maj();
          marque();
        },
      },
      tr("Retirer l'image")
    );
    const id = uid();
    const fichier = h("input", {
      id,
      type: "file",
      accept: "image/*",
      onchange: async (e) => {
        const f = e.target.files[0];
        if (!f) return;
        try {
          ecrire(r, chemin, await chargerImage(f, maxPx));
          info.textContent = "";
          maj();
          marque();
        } catch (err) {
          info.textContent = err.message;
        }
        e.target.value = "";
      },
    });
    maj();
    return h("div", { class: "champ" }, h("label", { for: id }, tr(libelle)), apercu, fichier, retirer, info, aide ? h("p", { class: "aide" }, aide) : null);
  };

  // Aperçu d'un document d'exemple avec les réglages en cours de saisie, dans la langue des documents de l'entreprise (lot L7, MR-07) ;
  // avertissement de contraste au-dessus (AU-08), jamais un blocage.
  const alerteContraste = h("p", { class: "bandeau-alerte", role: "status", hidden: true });
  const exemple = () => {
    const faibles = contrastesFaibles(r.apparence);
    alerteContraste.hidden = !faibles.length;
    alerteContraste.textContent = faibles.length ? tr("Contraste faible : le texte blanc sur {couleurs} est difficile à lire (minimum conseillé 4,5 pour 1). Choisissez une couleur plus foncée.", { couleurs: faibles.map((x) => tr("{couleur} ({ratio} pour 1)", { couleur: x.couleur, ratio: x.ratio.toLocaleString(localeActive()) })).join(", ") }) : "";
    return renderDocument({ ...exempleDocument(r, { aujourdhui: aujourdhui(), sur_mesure: ztp }), reglages: r, recu: 0 });
  };
  const { zone: zoneApercu, redessiner } = apercuA4(exemple);
  zoneApercu.prepend(alerteContraste);
  let typeApercuVoucher = taxi ? "transfert" : "bateau";
  const choixApercuVoucher = h("select", { id: "apercu-voucher-type", onchange: (e) => ((typeApercuVoucher = e.target.value), redessinerVoucher()) }, [["billet", tr("Boat Ticket")], ["bateau", tr("Boat Tour")], ["transfert", tr("Transfer")], ["activite", tr("Activity & Tour")], ["location", tr("Rental")]].map(([v, l]) => h("option", { value: v }, l)));
  const { zone: zoneVoucher, redessiner: redessinerVoucher } = apercuA4(() => voucherExemple(r, typeApercuVoucher));
  zoneVoucher.hidden = true;
  let minuteur = null;
  const redessinerApercu = () => {
    clearTimeout(minuteur);
    minuteur = setTimeout(() => (zoneVoucher.hidden ? redessiner() : redessinerVoucher()), 200);
  };

  // Variantes de conditions de paiement
  const blocVariantes = h("div");
  const dessinerVariantes = () => {
    blocVariantes.replaceChildren(
      ...r.textes.variantes.map((v, i) => {
        // Une variante n'est jamais supprimée : des devis et des factures la citent. Archivée, elle n'est plus proposée et se réactive (audit n° 37).
        const archiver = () => {
          const liste = archiverVariante(r.textes.variantes, v.id);
          if (!liste) return toast(tr("Gardez au moins une variante proposée."), true);
          r.textes.variantes = liste;
          dessinerVariantes();
          marque();
        };
        const nom = h("input", { id: `v${i}-nom`, value: v.nom, oninput: (e) => ((v.nom = e.target.value), marque()) });
        const corps = h("textarea", { id: `v${i}-corps`, rows: 8, oninput: (e) => ((v.corps = e.target.value), marque()) });
        corps.value = v.corps;
        const cloture = h("textarea", { id: `v${i}-clo`, rows: 3, oninput: (e) => ((v.cloture = e.target.value), marque()) });
        cloture.value = v.cloture;
        const corpsEn = h("textarea", { id: `v${i}-corps-en`, rows: 6, oninput: (e) => ((v.corps_en = e.target.value), marque()) });
        corpsEn.value = v.corps_en || "";
        const clotureEn = h("textarea", { id: `v${i}-clo-en`, rows: 3, oninput: (e) => ((v.cloture_en = e.target.value), marque()) });
        clotureEn.value = v.cloture_en || "";
        return h(
          "div",
          { class: `carte-ligne${v.archive ? " archive" : ""}` },
          h(
            "div",
            { class: "carte-ligne-tete" },
            h("strong", null, v.archive ? tr("Variante {x} (archivée)", { x: i + 1 }) : tr("Variante {x}", { x: i + 1 })),
            h("span", { class: "outils" }, v.archive
              ? h("button", { class: "lien", type: "button", onclick: () => ((r.textes.variantes = reactiverVariante(r.textes.variantes, v.id)), dessinerVariantes(), marque()) }, tr("Réactiver"))
              : variantesActives(r.textes.variantes).length > 1 ? h("button", { class: "lien", type: "button", title: tr("Elle n'est plus proposée aux nouveaux documents. Ceux qui l'utilisent la gardent."), onclick: archiver }, tr("Archiver")) : null)
          ),
          v.archive ? h("p", { class: "aide" }, tr("Plus proposée aux nouveaux documents. Les devis et factures qui l'utilisent la gardent telle quelle.")) : null,
          champ(tr("Nom (visible dans la liste du devis)"), nom),
          champ(tr("Conditions de paiement"), corps),
          champ(tr("Fin du texte"), cloture),
          champ(tr("Conditions de paiement en anglais (facultatif)"), corpsEn, tr("Utilisées quand le document est écrit en anglais. Vide : le texte ci-dessus est repris.")),
          champ(tr("Fin du texte en anglais (facultatif)"), clotureEn)
        );
      }),
      h("button", { class: "secondaire petit", type: "button", onclick: () => (r.textes.variantes.push({ id: `v-${Date.now().toString(36)}`, nom: tr("Nouvelle variante"), corps: "", cloture: "" }), dessinerVariantes(), marque()) }, tr("Ajouter une variante"))
    );
  };
  dessinerVariantes();

  // Autres informations de paiement (par exemple la banque thaïlandaise pour une facture en bahts). Chaque document choisit les siennes.
  const blocAutres = h("div");
  const dessinerAutres = () => {
    blocAutres.replaceChildren(
      ...r.paiement.autres.map((m, i) =>
        h(
          "div",
          { class: `carte-ligne${m.archive ? " archive" : ""}` },
          // Jamais supprimées : une facture qui les cite basculerait en silence sur le compte principal. Archivées, elles ne sont plus proposées (audit n° 37).
          h("div", { class: "carte-ligne-tete" }, h("strong", null, m.archive ? tr("{nom} (archivées)", { nom: m.nom || tr("Informations {x}", { x: i + 2 }) }) : m.nom || tr("Informations {x}", { x: i + 2 })), h("span", { class: "outils" }, h("button", { class: "lien", type: "button", onclick: () => ((m.archive = !m.archive), dessinerAutres(), marque()) }, m.archive ? tr("Réactiver") : tr("Archiver")))),
          m.archive ? h("p", { class: "aide" }, tr("Plus proposées aux nouveaux documents. Ceux qui les utilisent les impriment toujours.")) : null,
          texte(N_("Nom (visible dans la liste du document)"), `paiement.autres.${i}.nom`, { placeholder: exemple("banque", { devise: r.devise || "USD" }) }),
          texte(N_("Informations de paiement du pied de page"), `paiement.autres.${i}.texte`, { multi: true, rows: 5, aide: tr("Une ligne par information. **gras** possible.") }),
          image(N_("QR code (facultatif)"), `paiement.autres.${i}.qr_image`, { maxPx: 700 }),
          texte(N_("Texte à côté du QR code"), `paiement.autres.${i}.qr_pseudo`)
        )
      ),
      h("button", { class: "secondaire petit", type: "button", onclick: () => (r.paiement.autres.push({ id: `p-${Date.now().toString(36)}`, nom: "", texte: "", qr_image: "", qr_pseudo: "" }), dessinerAutres(), marque()) }, tr("Ajouter d'autres informations de paiement"))
    );
  };
  dessinerAutres();

  const entete = h("select", { id: uid(), onchange: (e) => ((r.apparence.entete = e.target.value), marque()) }, h("option", { value: "classique" }, tr("Classique : logo à droite, titre en grand")), h("option", { value: "centre" }, tr("Centrée : logo et titre du document au centre")));
  entete.value = r.apparence.entete;

  // Moyens de paiement : une ligne par moyen. Renommer garde l'identifiant (les paiements enregistrés le citent) ; un moyen ne se supprime pas,
  // il s'archive : il n'est plus proposé pour un nouveau paiement et garde son nom sur les anciens (audit n° 75).
  const moyens = h("div", { class: "liste-moyens" });
  const dessinerMoyens = () => {
    moyens.replaceChildren(
      ...r.listes.moyens.map((m, i) => {
        const nom = h("input", { id: `moyen-${i}`, value: m.label, "aria-label": tr("Nom du moyen de paiement"), oninput: (e) => ((m.label = e.target.value), marque()) });
        return h("div", { class: `ligne-moyen${m.archive ? " archive" : ""}` }, nom, m.archive ? h("span", { class: "tag" }, tr("archivé")) : null, h("button", { class: "lien", type: "button", onclick: () => ((m.archive = !m.archive), dessinerMoyens(), marque()) }, m.archive ? tr("Réactiver") : tr("Archiver")));
      }),
      h("button", { class: "secondaire petit", type: "button", onclick: () => {
        const label = tr("Nouveau moyen");
        r.listes.moyens.push({ id: identifiantMoyen(label, r.listes.moyens, slug), label });
        dessinerMoyens();
        marque();
        moyens.querySelector(`#moyen-${r.listes.moyens.length - 1}`).select();
      } }, tr("Ajouter un moyen de paiement"))
    );
  };
  dessinerMoyens();

  const modeNum = h("select", { id: uid(), onchange: (e) => ((r.numerotation.mode = e.target.value), (prefixe.hidden = chiffres.hidden = e.target.value !== "sequence"), marque()) }, h("option", { value: "sequence" }, tr("Numéro de séquence par année (ex. ST-2026-0001)")), ztp || r.numerotation.mode === "initiales" ? h("option", { value: "initiales" }, (thaiPresent() ? tr("Initiales, date et pays (ex. LD20261009 Thaïlande)") : tr("Initiales, date et destination (ex. LD20261009 Islande)"))) : null);
  modeNum.value = r.numerotation.mode;
  const prefixe = texte(N_("Préfixe des numéros"), "numerotation.prefixe", { aide: tr("Par exemple ST pour obtenir ST-2026-0001. Peut rester vide.") });
  prefixe.hidden = r.numerotation.mode !== "sequence";
  const chiffres = texte(N_("Nombre de chiffres du numéro"), "numerotation.chiffres", { type: "number", aide: tr("4 donne ST-2026-0001, 3 donne ST-2026-001.") });
  chiffres.hidden = r.numerotation.mode !== "sequence";

  const libellesGrille = h("div", { class: "grille-form" });
  // Les mêmes textes existent en deux versions : ceux de la langue principale et ceux des documents en anglais.
  // Secret et Taxi écrivent leurs documents en anglais (contenu.langue = "en") : leurs textes à modifier sont les textes anglais.
  let langueTextes = ztp ? "principale" : "en";
  const cibleTextes = () => (langueTextes === "en" ? r.libelles_en : r.libelles);
  const dessinerLibelles = () => {
    const cible = cibleTextes();
    // Le texte de départ en gris dans le champ, et un lien pour le reprendre : un libellé vidé par erreur se répare champ par champ (audit n° 73).
    const defauts = langueTextes === "en" ? LIBELLES_EN : LIBELLES_FR;
    libellesGrille.replaceChildren(
      ...LIBELLES.filter(([cle]) => ztp || !LIBELLES_DEVIS.includes(cle)).map(([cle, nom]) => {
        const defaut = defauts[cle] || "";
        const el = h("input", { id: `lb-${cle}`, value: cible[cle] ?? "", placeholder: defaut, oninput: (e) => ((cible[cle] = e.target.value), majLien(), marque()) });
        const lien = h("button", { class: "lien petit-lien", type: "button", onclick: () => ((el.value = cible[cle] = defaut), majLien(), marque()) }, tr("Valeur par défaut"));
        const majLien = () => (lien.hidden = !defaut || el.value === defaut);
        majLien();
        const bloc = champ(tr(nom), el, !defaut ? tr("Vide : rien ne s'imprime.") : null);
        el.after(lien);
        return bloc;
      })
    );
    const cgv = h("textarea", { id: "lb-cgv", rows: 4, placeholder: defauts.cgv, oninput: (e) => ((cible.cgv = e.target.value), marque()) });
    cgv.value = cible.cgv ?? "";
    // La phrase des conditions générales « du devis » (signature valant acceptation) ne concerne que ZTP.
    const avecLien = (bloc, champEl, lien) => (champEl.after(lien), bloc);
    const remettreCgv = h("button", { class: "lien petit-lien", type: "button", onclick: () => ((cgv.value = cible.cgv = defauts.cgv), marque()) }, tr("Valeur par défaut"));
    if (ztp) libellesGrille.append(h("div", { class: "pleine-largeur" }, avecLien(champ(tr("Phrase sur les conditions générales"), cgv, tr("Laissez vide pour ne pas l'afficher, ni sur les devis ni sur les factures. [texte](lien) crée un lien. {cgv_url} et {entreprise} se remplissent seuls.")), cgv, remettreCgv)));
    const cgvFacture = h("textarea", { id: "lb-cgv-facture", rows: 2, placeholder: CGV_FACTURE[langueTextes === "en" ? "en" : "fr"], oninput: (e) => ((cible.cgv_facture = e.target.value), marque()) });
    cgvFacture.value = cible.cgv_facture ?? "";
    // Ce que dit l'aide doit être vrai : la phrase de la facture ne s'imprime que si celle du devis n'est pas vide, et sans lien des conditions
    // générales (onglet Dossiers et listes), les mots entre crochets s'impriment sans lien.
    const aideCgvFacture = [tr("Vide : la phrase en gris ci-dessus. Même syntaxe que la phrase du devis.")];
    if (!(cible.cgv || "").trim()) aideCgvFacture.push(tr("Rien ne s'imprime tant que la phrase sur les conditions générales est vide."));
    if (!(r.conditions.cgv_url || "").trim()) aideCgvFacture.push(tr("Sans lien des conditions générales, le texte entre crochets s'imprime sans lien."));
    libellesGrille.append(h("div", { class: "pleine-largeur" }, champ(tr("Phrase sur les conditions générales, facture"), cgvFacture, aideCgvFacture.join(" "))));
  };
  const remplirTextes = (base) => {
    const cle = langueTextes === "en" ? "libelles_en" : "libelles";
    r[cle] = { ...r[cle], ...base, ...garder(r[cle]) };
    dessinerLibelles();
    marque();
  };
  const choixLangue = h(
    "select",
    { id: "lb-langue", "aria-label": tr("Langue des textes à modifier"), onchange: (e) => ((langueTextes = e.target.value), dessinerLibelles()) },
    h("option", { value: "principale" }, tr("Textes de la langue principale (documents habituels)")),
    h("option", { value: "en" }, tr("Textes des documents en anglais"))
  );
  dessinerLibelles();

  // État des rappels sur téléphone (migration 23) : dernière exécution et alerte s'il n'y a eu aucun rappel réussi depuis 24 h.
  const sectionRappels = h("div", { class: "etat-rappels" });
  if (etat.store.suiviRappels) {
    etat.store.suiviRappels().then((lignes) => {
      if (!lignes) return;
      const e = etatRappels(lignes);
      const quand = (l) => new Date(l.cree_le).toLocaleString(localeActive(), { dateStyle: "short", timeStyle: "short" });
      const texte = e.message === "aucune_execution" ? tr("Aucun rappel n'a encore été envoyé depuis la mise en place du suivi.")
        : e.statut === "ok" ? tr("Dernier rappel le {date} : {envoyes} envoyé(s), {echecs} échec(s).", { date: quand(e.derniere), envoyes: e.derniere.envoyes, echecs: e.derniere.echecs })
        : e.message === "derniere_en_echec" ? tr("Le dernier rappel (le {date}) a échoué : {erreur}", { date: quand(e.derniere), erreur: e.derniere.erreur || tr("{n} échec(s) d'envoi", { n: e.derniere.echecs }) })
        : tr("Aucun rappel n'a réussi depuis plus de 24 h. Dernière exécution : le {date}.", { date: quand(e.derniere) });
      sectionRappels.replaceChildren(h("h3", null, tr("Rappels sur téléphone")), h("p", { class: e.statut === "alerte" ? "ecart-facture alerte-rappels" : "aide", role: "status" }, texte));
    });
  }

  // ---- Personne responsable (migration 44) ----
  // Son prénom remplace celui d'Anaïs dans les textes de l'outil : écran de l'assistante, fiduciaire, WhatsApp qui reçoit les vouchers.
  // Par défaut, la première administratrice de l'entreprise.
  const donneesEquipe = () => ({ profils: etat.brut.profils || [], membres: etat.brut.membres || [], roles: etat.brut.roles || [], entiteId: etat.entiteId });
  const responsableIci = () => responsableDe(r, donneesEquipe());
  const numeroLicence = () => numeroLicenceDe(r);
  function blocResponsable() {
    const choix = h("select", { id: "responsable-qui" });
    const prenom = h("input", { id: "responsable-prenom", autocomplete: "off" });
    const prenomTh = h("input", { id: "responsable-prenom-th", lang: "th", autocomplete: "off" });
    const ecrire_ = () => {
      const user_id = choix.value || "";
      r.responsable = { ...(r.responsable || {}), user_id, prenom: prenom.value.trim(), prenom_th: prenomTh.value.trim() };
      marque();
    };
    let equipeLue = [];
    const remplirChoix = (equipe) => {
      equipeLue = equipe;
      const premier = administrateursDe(donneesEquipe())[0];
      const auto = premier ? tr("Automatique : {nom}", { nom: prenomDe(premier) }) : tr("Automatique : la première administratrice");
      choix.replaceChildren(h("option", { value: "" }, auto), ...equipe.map((p) => h("option", { value: p.user_id }, p.nom || p.email || p.user_id)));
      choix.value = (r.responsable && r.responsable.user_id) || "";
    };
    remplirChoix([]);
    equipe().then((liste) => remplirChoix(liste || [])).catch(() => {});
    const actuel = r.responsable || {};
    prenom.value = actuel.prenom || "";
    prenomTh.value = actuel.prenom_th || "";
    prenom.placeholder = responsableIci().prenom || "";
    choix.addEventListener("change", () => {
      // Le prénom vient de equipe_de : l'administration d'une entreprise ne lit pas tous les profils (RLS).
      const p = [...equipeLue, ...(etat.brut.profils || [])].find((x) => x.user_id === choix.value);
      prenom.value = p ? prenomDe(p) : "";
      prenomTh.value = "";
      ecrire_();
    });
    prenom.addEventListener("input", ecrire_);
    prenomTh.addEventListener("input", ecrire_);
    return h(
      "fieldset",
      null,
      h("legend", null, tr("Personne responsable")),
      h("p", { class: "aide" }, tr("Son prénom apparaît dans les textes de l'outil : « prévenez … », le WhatsApp qui reçoit les vouchers saisis.")),
      h("div", { class: "grille-form" }, champ(tr("Dans l'équipe"), choix), champ(tr("Prénom affiché"), prenom), ecransThai.length ? champ(tr("Prénom écrit en thaï (facultatif)"), prenomTh, tr("Pour l'écran de saisie en thaï. Vide : le prénom tel quel.")) : null)
    );
  }

  // ---- Textes thaïs de l'écran de Mook ----
  const ecransThai = thaiPresent() ? ecransThaiPour(fon) : [];
  const blocTextesThai = (ecran) => {
    const lignes = ecran.lignes.map((l) => {
      const actuel = ((r.textes_thai || {})[ecran.id] || {})[l.cle] || "";
      const alerte = h("p", { class: "erreur-form", role: "status" });
      const champThai = h("textarea", { id: `th-${ecran.id}-${l.cle}`, rows: 1, lang: "th", placeholder: remplirResponsable(l.depart, ecran.id === "fiduciaire" ? prenomThai(responsableIci()) : responsableIci(), { thai: true }), "aria-label": tr("Texte thaï : {fr}", { fr: remplirResponsable(l.fr, responsableIci()) }) });
      champThai.value = actuel;
      const remettre = h("button", { class: "lien petit-lien", type: "button", onclick: () => ((champThai.value = ""), enregistrer(), maj(), marque()) }, tr("Texte de départ"));
      const enregistrer = () => {
        const v = champThai.value.trim();
        r.textes_thai = r.textes_thai || {};
        const textes = (r.textes_thai[ecran.id] = { ...(r.textes_thai[ecran.id] || {}) });
        if (!v || v === l.depart) delete textes[l.cle];
        else textes[l.cle] = v;
      };
      // L'affichage seul ne touche pas aux réglages : seule une saisie écrit (sinon l'historique verrait un faux changement).
      const maj = () => {
        const v = champThai.value.trim();
        // Un texte qui perd ou ajoute une {variable} n'est pas utilisé : l'écran garde le texte de départ, et on le dit ici.
        const vars = variablesDe(l.depart);
        alerte.textContent = v && texteValide(l.depart, v) === null ? tr("Ce texte n'est pas utilisé : il doit contenir {liste}, comme le texte de départ.", { liste: vars.length ? vars.map((x) => `{${x}}`).join(" ") : tr("aucun mot entre accolades") }) : "";
        alerte.hidden = !alerte.textContent;
        remettre.hidden = !v;
      };
      champThai.addEventListener("input", () => (enregistrer(), maj(), marque()));
      maj();
      return h("div", { class: "ligne-thai" }, h("p", { class: "ligne-thai-fr" }, remplirResponsable(l.fr, responsableIci()) || l.cle), h("div", null, champThai, remettre, alerte));
    });
    return h("fieldset", null, h("legend", null, tr(ecran.nom)), h("div", { class: "grille-thai" }, ...lignes));
  };

  // ---- Historique des réglages ----
  const blocHistorique = h("div", null);
  const nomPersonne = (id) => {
    const p = id && etat.brut.profils.find((x) => x.user_id === id);
    return p ? p.nom || p.email : id ? tr("une personne qui n'a plus de compte") : tr("la base");
  };
  const quand = (d) => (d ? new Date(d).toLocaleString(localeActive(), { dateStyle: "medium", timeStyle: "short" }) : "");
  const dessinerHistorique = async () => {
    blocHistorique.replaceChildren(h("p", { class: "aide" }, tr("Chargement…")));
    let versions;
    try {
      versions = await historiqueReglages();
    } catch (err) {
      return blocHistorique.replaceChildren(h("p", { class: "aide" }, tr("Historique indisponible : {message}", { message: err.message })));
    }
    if (versions === null) return blocHistorique.replaceChildren(h("p", { class: "aide" }, tr("L'historique s'active avec la migration 38 de la base.")));
    if (!versions.length) return blocHistorique.replaceChildren(h("p", { class: "vide-court" }, tr("Aucune version précédente pour l'instant : la première sera gardée au prochain enregistrement.")));
    const actuelle = reglages();
    blocHistorique.replaceChildren(
      h(
        "ul",
        { class: "cartes" },
        versions.map((v) => {
          const groupes = groupesModifies(garderNomPartenaire(v.valeur, actuelle), actuelle);
          return h(
            "li",
            { class: "carte" },
            h(
              "div",
              { class: "carte-lien statique" },
              h("span", { class: "carte-titre" }, v.version_du ? tr("Version du {date}", { date: quand(v.version_du) }) : tr("Version d'avant le {date}", { date: quand(v.remplace_le) })),
              h("span", { class: "carte-sous" }, tr("Remplacée le {date} par {nom}", { date: quand(v.remplace_le), nom: nomPersonne(v.remplace_par) })),
              h("span", { class: "carte-sous" }, groupes.length ? tr("Différent d'aujourd'hui : {liste}", { liste: groupes.map((g) => tr(nomGroupe(g))).join(", ") }) : tr("Identique aux réglages d'aujourd'hui")),
              h(
                "span",
                { class: "carte-pied" },
                h("span"),
                h(
                  "span",
                  { class: "carte-actions" },
                  groupes.length
                    ? h("button", { class: "secondaire petit", type: "button", onclick: async () => {
                        const texte = tr("Revenir aux réglages de cette version ? Ce qui change : {liste}. La version actuelle est gardée dans l'historique : vous pourrez y revenir.", { liste: groupes.map((g) => tr(nomGroupe(g))).join(", ") }) + (modifie ? tr(" Les modifications non enregistrées de cet écran seront perdues.") : "");
                        if (!(await confirmer(texte, tr("Revenir à cette version")))) return;
                        try {
                          await enregistrerReglages(garderNomPartenaire(structuredClone(v.valeur), actuelle), versionLue);
                          modifie = false;
                          toast(tr("Réglages remis comme dans cette version."));
                          window.dispatchEvent(new HashChangeEvent("hashchange"));
                        } catch (err) {
                          toast(err.conflit ? tr("Quelqu'un d'autre a enregistré les réglages entre-temps. Rechargez la page, puis recommencez.") : tr("Enregistrement impossible : {message}", { message: err.message }), true);
                        }
                      } }, tr("Revenir à cette version"))
                    : null
                )
              )
            )
          );
        })
      )
    );
  };

  const sections = {
    entreprise: h(
      "div",
      null,
      h("fieldset", null, h("legend", null, tr("Identité sur les documents")), texte(N_("Nom de l'entreprise"), "emetteur.nom"), texte(N_("Sous-titre sous le nom (facultatif)"), "emetteur.sous_titre", { aide: tr("Par exemple « by Nom de la société mère ».") }), texte(N_("Adresse"), "emetteur.adresse", { multi: true, rows: 3 }), texte(N_("Téléphone affiché sous l'adresse"), "emetteur.telephone"), texte(N_("Numéro fiscal (facultatif)"), "emetteur.numero_fiscal", { aide: taxi ? tr("Imprimé sur les fiches de salaire.") : tr("Imprimé sur les fiches de salaire, et sur les devis et factures si la case ci-dessous est cochée.") }), taxi ? null : h("label", { class: "case", for: "r-fiscal" }, h("input", { id: "r-fiscal", type: "checkbox", checked: (r.documents || {}).numero_fiscal === true, onchange: (e) => ((r.documents = { ...(r.documents || {}), numero_fiscal: e.target.checked }), marque()) }), tr("L'imprimer sous l'adresse des devis, factures et avoirs")), taxi ? null : h("div", { class: "grille-form" }, texte(N_("Son intitulé en français"), "emetteur.numero_fiscal_libelle", { placeholder: LIBELLE_FISCAL.fr, aide: tr("Par exemple NIF, SIRET ou Numéro de TVA.") }), texte(N_("Son intitulé en anglais"), "emetteur.numero_fiscal_libelle_en", { placeholder: LIBELLE_FISCAL.en, aide: tr("Par exemple VAT number.") })), taxi ? null : texte(numeroLicence(), "emetteur.licence", { aide: ztp ? tr("Affiché sous l'adresse sur les devis et factures.") : tr("Affiché sous l'adresse sur les factures et sur les vouchers (sauf si le bloc Vouchers a le sien).") })),
      taxi ? null : h("fieldset", null, h("legend", null, tr("Intitulé de la licence")), h("div", { class: "grille-form" }, texte(N_("En français"), "emetteur.licence_libelle", { placeholder: "Licence" }), texte(N_("En anglais"), "emetteur.licence_libelle_en", { placeholder: "Licence" })), h("p", { class: "aide" }, tr("Imprimé devant le numéro de licence sur les devis et factures. Vide : « Licence »."))),
      blocResponsable(),
      // L'avis Google se demande par les messages et les cartes « Hier » de l'accueil : Secret et Taxi seulement.
      ztp ? null : h("fieldset", null, h("legend", null, tr("Avis des clients")), texte(N_("Lien d'avis Google"), "emetteur.lien_avis", { placeholder: "https://g.page/r/…/review", aide: tr("Le message « avis » le met dans le texte (variable {lien_avis}). Les cartes « Hier » de l'accueil proposent de le demander une fois par client.") })),
      h("fieldset", null, h("legend", null, tr("Bloc de contact du pied de page")), texte(N_("Une ligne par information"), "emetteur.contact", { multi: true, rows: 4, aide: tr("Nom de la personne, WhatsApp, e-mail, site… Ce que vous voulez voir en bas de chaque document.") }))
    ),
    paiement: h(
      "div",
      null,
      h("fieldset", null, h("legend", null, taxi ? tr("Devise") : tr("Devise et paiement")), texte(N_("Devise des montants"), "devise", { aide: tr("Code court affiché avec les montants, par exemple EUR ou USD. Changer la devise ne convertit pas les montants déjà saisis.") }), taxi ? null : texte(N_("Informations de paiement du pied de page"), "paiement.texte", { multi: true, rows: 5, aide: tr("Une ligne par information : banque, IBAN, titulaire… Ce texte s'affiche tel quel sur les documents.") }), taxi ? null : texte(N_("Nom de ces informations (liste du document)"), "paiement.nom", { placeholder: tr("Principal") })),
      // Taxi n'émet aucune facture client : ni autres informations de paiement, ni QR, ni équivalents.
      taxi ? null : h("fieldset", null, h("legend", null, tr("Autres informations de paiement")), h("p", { class: "aide" }, ztp && thaiPresent() ? tr("Utile quand certains documents se paient ailleurs, par exemple une facture locale en bahts avec une banque thaïlandaise. Chaque devis ou facture choisit les informations à afficher.") : tr("Utile quand certaines factures se paient ailleurs. Chaque facture choisit les informations à afficher.")), blocAutres),
      taxi ? null : h("fieldset", null, h("legend", null, tr("QR code de paiement")), image(N_("Image du QR code"), "apparence.qr_image", { maxPx: 700 }), texte(N_("Texte à côté du QR code"), "apparence.qr_pseudo", { aide: tr("Par exemple un pseudo Wise. Vide pour ne rien afficher.") })),
      !ztp ? null : h("fieldset", null, h("legend", null, tr("Équivalents indicatifs")), ...(thaiPresent() ? [h("p", { class: "aide" }, tr("Utilisés seulement quand vous affichez l'équivalent en euros et en bahts sur un devis. À mettre à jour de temps en temps.")), h("div", { class: "grille-form" }, texte(N_("1 unité de la devise en euros"), "taux.eur", { type: "number", step: "0.001" }), texte(N_("1 unité de la devise en bahts"), "taux.thb", { type: "number", step: "0.01" }))] : [h("p", { class: "aide" }, tr("Utilisés seulement quand vous affichez un équivalent dans une autre devise sur un document. À mettre à jour de temps en temps.")), h("div", { class: "grille-form" }, (r.listes.devises || []).filter((d) => d && d !== r.devise).map((d) => texte(tr("1 {devise} en {autre}", { devise: r.devise || tr("unité"), autre: d }), `taux.${d.toLowerCase()}`, { type: "number", step: "any" })))]))
    ),
    fonctionnement: h(
      "div",
      null,
      // Acompte et relance de devis : ZTP seulement. Taxi n'a ni facture ni conditions.
      // ZTP : acompte, délais et relance. Secret : le délai que {delai} imprime dans ses conditions (avant, il valait toujours 10, audit n° 42).
      taxi ? null : h("fieldset", null, h("legend", null, tr("Conditions")), ztp ? h("div", { class: "grille-form" }, texte(N_("Acompte demandé (%, 0 si aucun)"), "conditions.acompte_pct", { type: "number" }), texte(N_("Délai de paiement de l'acompte (jours)"), "conditions.delai_jours", { type: "number", aide: tr("Remplace {delai} dans les conditions de paiement.") }), texte(N_("Relancer un devis sans réponse après (jours)"), "conditions.relance_jours", { type: "number", placeholder: "7", aide: tr("0 : jamais de relance. Vide : 7 jours.") }), texte(N_("Solde à relever avant le départ (jours)"), "conditions.solde_jours", { type: "number", placeholder: "30", aide: tr("Tant que le carnet de voyage n'est pas noté envoyé, « À faire » rappelle le solde ce nombre de jours avant le départ. Vide : 30 jours.") })) : texte(N_("Délai de paiement (jours)"), "conditions.delai_jours", { type: "number", aide: tr("Remplace {delai} dans les conditions de paiement des factures.") }), texte(N_("Mention de TVA"), "conditions.tva_mention", { aide: tr("Par exemple « TVA non applicable ». Vide pour ne rien afficher.") }), texte(N_("Mention de TVA en anglais (facultatif)"), "conditions.tva_mention_en", { aide: tr("Pour les documents écrits en anglais. Vide : la mention ci-dessus est reprise.") }), texte(N_("Lien des conditions générales"), "conditions.cgv_url", { type: "url" })),
      h("fieldset", null, h("legend", null, tr("Dossiers")), champ(tr("Numérotation"), modeNum), prefixe, chiffres, r.numerotation.mode === "sequence" ? blocProchainNumero(r.numerotation) : null, ...(ztp ? [texte(N_("Nom du champ « pays »"), "dossier.libelle_pays", { aide: tr("Par exemple Pays, Service ou Trajet. C'est la liste proposée à la création d'un dossier.") }), liste(N_("Valeurs proposées, une par ligne"), "listes.pays"), texte(N_("Modèle du titre du document"), "dossier.modele_bandeau", { aide: tr("{PAYS} et {PERIODE} se remplissent avec le dossier. Exemple : VOYAGE EN {PAYS} - {PERIODE}.") })] : [])),
      // Civilités : formulaire client de ZTP seulement. Devises et moyens de paiement : pas en Taxi (rien n'est payé chez nous).
      taxi ? null : h("fieldset", null, h("legend", null, tr("Listes")), ztp ? liste(N_("Civilités des clients, une par ligne"), "listes.civilites") : null, liste(N_("Devises proposées pour un document, une par ligne"), "listes.devises", tr("Codes courts comme EUR, USD ou GBP. Servent aussi pour les équivalents indicatifs.")), champDevisesNoms(r, marque), champ(tr("Moyens de paiement, un par ligne"), moyens)),
      // Destinations à passeport et compagnies citées dans les libellés (migration 43) : excursions seulement, là où partent les billets de bateau.
      fon === "excursions" ? blocDestinations(r, marque, uid) : null,
    ),
    textes: h(
      "div",
      null,
      h("fieldset", null, h("legend", null, tr("Textes fixes des documents")), h("div", { class: "actions gauche" }, ztp ? h("button", { class: "secondaire petit", type: "button", onclick: () => remplirTextes(LIBELLES_FR) }, tr("Remplir en français")) : null, h("button", { class: "secondaire petit", type: "button", onclick: () => remplirTextes(LIBELLES_EN) }, tr("Remplir en anglais"))), ztp ? champ(tr("Langue des textes à modifier"), choixLangue, tr("Un document peut être écrit en anglais depuis son en-tête (par exemple la facture locale). Il utilise alors la version anglaise de ces textes.")) : null, libellesGrille),
      h("fieldset", null, h("legend", null, tr("Conditions de paiement proposées")), h("p", { class: "aide" }, ztp ? tr("Chaque devis choisit une de ces variantes, ou son propre texte. Une ligne commençant par « - » devient une puce. **gras**, _italique_. Les mots entre accolades se remplissent seuls : {acompte}, {solde}, {delai}, {total}, {indicatif}.") : tr("Chaque facture choisit une de ces variantes, ou son propre texte. Une ligne commençant par « - » devient une puce. **gras**, _italique_. Les mots entre accolades se remplissent seuls : {delai}, {total}.")), blocVariantes)
    ),
    apparence: h(
      "div",
      null,
      h("fieldset", null, h("legend", null, tr("Logo et titre")), champ(tr("Disposition de l'en-tête"), entete), image(N_("Logo"), "apparence.logo", { maxPx: 600 }), texte(N_("Titre en grand sur le document"), "apparence.titre_texte", { aide: tr("Le nom de l'entreprise si vide. Ignoré quand une image de titre est choisie.") }), image(N_("Image du titre (facultative)"), "apparence.titre_image", { maxPx: 1600, aide: tr("Pour un lettrage particulier. Elle remplace le titre écrit.") })),
      h(
        "fieldset",
        null,
        h("legend", null, tr("Couleurs")),
        h(
          "div",
          { class: "grille-form" },
          ...[[tr("Couleur principale (barre de total, titres)"), "apparence.couleur"], [tr("Couleur claire (bandeau)"), "apparence.couleur_clair"]].map(([libelle, chemin]) => {
            const el = h("input", { id: uid(), type: "color", value: lire(r, chemin), oninput: (e) => (ecrire(r, chemin, e.target.value), marque()) });
            el.className = "couleur";
            return champ(libelle, el);
          })
        )
      ),
      r.apparence.type_images ? h("fieldset", null, h("legend", null, tr("Titres en images")), h("p", { class: "aide" }, tr("Les mots DEVIS et FACTURE sont des images. Retirez-les pour les remplacer par les textes de l'onglet « Textes ».")), h("button", { class: "secondaire petit", type: "button", onclick: (e) => ((r.apparence.type_images = null), e.target.closest("fieldset").remove(), marque()) }, tr("Utiliser des textes à la place"))) : null
    ),
    ecrans: h(
      "div",
      null,
      // Options payantes de l'organisation (lot L8) : actives, ou « Disponible sur demande ».
      sectionOptionsAgence(),
      h(
        "fieldset",
        null,
        h("legend", null, tr("Écrans de cette entreprise")),
        h("p", { class: "aide" }, tr("Les écrans choisis ici n'apparaissent que pour « {nom} ». Chaque façon de travailler a ses écrans : seuls les siens sont proposés. Masquer un écran masque aussi ceux qui en dépendent.", { nom: entiteActive().nom })),
        h(
          "div",
          { class: "grille-form" },
          // Modules de la façon de travailler enregistrée (modules.mjs). Un choix ancien « Automatique » vaut « Affiché ».
          // Un module dont le module requis est masqué (Trajets sans Partenaires) est grisé et dit pourquoi, au lieu d'afficher « Affiché ».
          ...(() => {
            const publieSite = entiteActive().publie_site;
            const lignes = modulesReglables({ reglages: r, publieSite }).map((m) => {
              const sel = h("select", { id: `mod-${m.id}`, onchange: (e) => { r.modules = r.modules || {}; r.modules[m.id] = e.target.value === "non" ? false : true; marque(); majDependants(); } }, h("option", { value: "oui" }, tr("Affiché")), h("option", { value: "non" }, tr("Masqué")));
              sel.value = choixModule(m.id, r) ? "oui" : "non";
              const note = h("p", { class: "aide" });
              return { m, sel, note, noeud: h("div", null, champ(tr(m.nom), sel, m.aide ? tr(m.aide) : undefined), note) };
            });
            function majDependants() {
              for (const { m, sel, note } of lignes) {
                const ferme = !!m.requiert && !moduleAllume(m.requiert, { reglages: r, publieSite });
                sel.disabled = ferme;
                note.hidden = !ferme;
                note.textContent = ferme ? tr("Masqué avec « {nom} ».", { nom: tr(moduleDe(m.requiert).nom) }) : "";
              }
            }
            majDependants();
            return lignes.map((l) => l.noeud);
          })()
        ),
        h("p", { class: "aide" }, tr("Le menu se met à jour après l'enregistrement. Les droits des rôles s'appliquent toujours en plus."))
      ),
      h(
        "fieldset",
        null,
        h("legend", null, tr("Fonctionnement")),
        champ(
          tr("Façon de travailler"),
          (() => {
            // Changer la façon de travailler change tout l'outil de l'entreprise : confirmation forte, qui dit ce qui change (audit n° 71).
            const NOMS = { sur_mesure: tr("Voyages sur mesure"), excursions: tr("Excursions et transferts"), taxi: tr("Taxi") };
            const sel = h("select", { id: "fonctionnement", onchange: async (e) => {
              const avant = ["excursions", "taxi"].includes(r.fonctionnement) ? r.fonctionnement : "sur_mesure";
              const apres = e.target.value;
              e.target.value = avant;
              const ok = await confirmer(
                tr("Passer « {nom} » de « {avant} » à « {apres} » ? Après l'enregistrement, cela change pour toute l'équipe : les écrans et le menu, les documents créés (devis ou facture directe, vouchers, confirmation de réservation), les droits proposés dans les rôles, les messages types et l'écran de saisie des vouchers. Les dossiers et documents existants ne changent pas. À ne faire que pour une entreprise qui change vraiment de métier.", { nom: entiteActive().nom, avant: NOMS[avant], apres: NOMS[apres] }),
                tr("Changer la façon de travailler"),
                true
              );
              if (!ok) return;
              e.target.value = apres;
              r.fonctionnement = apres;
              marque();
            } }, h("option", { value: "sur_mesure" }, tr("Voyages sur mesure : devis, acompte, facture")), h("option", { value: "excursions" }, tr("Excursions et transferts : facture directe, puis vouchers")), h("option", { value: "taxi" }, tr("Taxi : réservations et voucher, payé au chauffeur, sans facture")));
            sel.value = ["excursions", "taxi"].includes(r.fonctionnement) ? r.fonctionnement : "sur_mesure";
            return sel;
          })(),
          tr("En mode excursions, un nouveau dossier crée la facture et les réservations d'un coup, sans devis ni acompte, et chaque réservation a son voucher pour le client et le prestataire. En mode taxi, pas de facture : chaque course a sa « confirmation de réservation » et se paie au chauffeur.")
        )
      ),
      // Rappels avant le service (migration 31), allumés par défaut : Secret et Taxi une heure avant chaque service, ZTP la veille du départ.
      h(
        "fieldset",
        null,
        h("legend", null, modeRappel(r) === "depart" ? tr("Rappel la veille du départ") : tr("Rappel 1 h avant chaque service")),
        h(
          "label",
          { class: "case" },
          h("input", { type: "checkbox", id: "rappel-h1", checked: rappelAvantActif(r), onchange: (e) => ((r.rappels = { ...(r.rappels || {}), h1: e.target.checked }), marque()) }),
          modeRappel(r) === "depart" ? tr("Notification sur téléphone la veille du départ de chaque voyage accepté, à {heure}", { heure: `${heureDepart(r.rappels)} h` }) : tr("Notification sur téléphone une heure avant chaque réservation qui a une heure")
        ),
        h("p", { class: "aide" }, modeRappel(r) === "depart" ? tr("Le nom du client et le voyage, un tap ouvre le dossier. Chacun peut le couper pour lui dans la fenêtre « Rappels » (la cloche).") : tr("Le nom du client, le service, les personnes et le pickup, un tap ouvre la réservation et son rappel. Chacun peut le couper pour lui dans la fenêtre « Rappels » (la cloche)."))
      ),
      // Assistant IA : éteint par défaut, allumé par entreprise. Il ne fonctionne qu'une fois les fonctions « agent » et « assistant » déployées
      // avec leur clé. L'onglet Assistant est la seule entrée des demandes et des confirmations collées (20.11.2026).
      // Sans l'option « assistant » (lot L8) : la section n'est pas montrée, ses réglages restent enregistrés tels quels.
      !moduleActif("assistant") ? null : h(
        "fieldset",
        null,
        h("legend", null, tr("Assistant IA")),
        // Onglet « Assistant » (agent, 19.11.2026) : dans les trois entreprises, ZTP compris.
        h("label", { class: "case", for: "agent-ia" }, h("input", { id: "agent-ia", type: "checkbox", checked: r.agent_ia === true, onchange: (e) => ((r.agent_ia = e.target.checked), marque()) }), tr("Onglet « Assistant » : discuter avec l'assistant, qui planifie et propose dossiers, services et réponses à valider")),
        h("p", { class: "aide" }, tr("L'assistant lit le catalogue, les horaires, les clients, les dossiers et, sur demande, la comptabilité. Chacun n'obtient que ce que ses droits lui montrent : les nets, les marges, les commissions, la banque et les noms de partenaires seulement avec le droit correspondant. Ces chiffres ne vont jamais dans une réponse au client. Chaque proposition attend votre clic.")),
        // Boîte WhatsApp (20.11.2026) : réponses sur demande par défaut, pour économiser les crédits.
        ztp ? null : h("label", { class: "case", for: "whatsapp-auto" }, h("input", { id: "whatsapp-auto", type: "checkbox", checked: r.whatsapp_reponses_auto === true, onchange: (e) => ((r.whatsapp_reponses_auto = e.target.checked), marque()) }), tr("Préparer les réponses WhatsApp automatiquement")),
        ztp ? null : h("p", { class: "aide" }, tr("Décoché : l'assistant lit et trie les messages, mais ne rédige une réponse que quand vous touchez « Préparer une réponse ». Coché : il en prépare une dès qu'un client écrit, environ 0,06 $ chacune. « Jamais pour ce contact » reste prioritaire.")),
        ztp ? null : h("label", { class: "case", for: "assistant-ia" }, h("input", { id: "assistant-ia", type: "checkbox", checked: r.assistant_ia === true, onchange: (e) => ((r.assistant_ia = e.target.checked), marque()) }), tr("Importer une brochure de partenaire avec l'assistant")),
        ztp ? null : h("p", { class: "aide" }, tr("L'assistant lit la brochure et propose les tarifs à ajouter au catalogue. Rien n'est enregistré sans vous.")),
        texte(N_("Lieu de l'entreprise"), "assistant_voix.lieu", { aide: exemple("lieu_entreprise") }),
        // Règles de réponse au client (20.11.2026) : vides par défaut (lot L5 ; celles de Zwald écrites par la migration 158). Vider le
        // champ et enregistrer retire toutes les règles.
        reglesReponseChamp(),
        consignesAgenceChamps(),
        // Mémoire de l'assistant (migration 186) : ce qu'il a retenu de l'entreprise et des clients, pour l'administratrice.
        h("p", null, h("a", { class: "bouton secondaire petit", href: "#/memoire" }, tr("Mémoire de l'assistant : habitudes et clients"))),
        // Procédures métier (migration 310) : comment l'équipe traite un cas, que l'assistant lit avant d'agir.
        h("p", null, h("a", { class: "bouton secondaire petit", href: "#/procedures" }, tr("Procédures de l'assistant : comment traiter un cas"))),
        peut("journal.voir") ? h("p", null, h("a", { class: "bouton secondaire petit", href: "#/assistant" }, tr("Suivi de l'assistant : coût, usage et qualité"))) : null
      ),
      // Boîte WhatsApp (migration 58) : réception, état du compte, dernier message. Administrateurs de Secret et de Taxi seulement.
      blocReglagesWhatsApp(),
      // Espace unifié (migration 63) : les fiches en double entre Secret et Taxi, pour qui lit les clients des deux.
      sectionDoublons(),
      // Fiduciaire éteinte (Taxi, décision 5 ; agence cliente du logiciel, 19.11.2026) : pas au menu, elle se rouvre d'ici pour être allumée (D10).
      moduleActif("fiduciaire") && peut("fiduciaire.gerer") && peut("reglages.ecrire") && !reglagesFid(etat.db.reglages).actif
        ? h("fieldset", null, h("legend", null, tr("Factures pour la fiduciaire")), h("p", { class: "aide" }, taxi ? tr("{entreprise} n'émet pas de factures pour la fiduciaire : l'écran n'est plus dans le menu. Il reste ouvert ici, pour revoir ce qui a déjà été facturé ou réactiver ces factures un jour.", { entreprise: entiteActive().nom }) : (thaiPresent() ? tr("Factures de commission adressées à un partenaire, pour une fiduciaire en Thaïlande. Éteintes au départ et absentes du menu : ouvrez l'écran pour les allumer si vous en avez besoin.") : tr("Factures de commission adressées à un partenaire, pour votre comptable. Éteintes au départ et absentes du menu : ouvrez l'écran pour les allumer si vous en avez besoin."))), h("a", { class: "bouton secondaire petit", href: "#/fiduciaire" }, tr("Ouvrir l'écran Fiduciaire")))
        : null,
      // État des rappels sur téléphone (avant dans l'onglet Compte, devenu « Mon compte » pour chacun).
      sectionRappels
    ),
    // Vouchers (Secret) ou Booking confirmation (Taxi) : un onglet à part, géré dans reglages-vouchers.mjs (lot B du 17.11.2026).
    ...(ztp ? {} : { vouchers: sectionVouchers({ r, taxi, texte, image, marque, choixApercuVoucher }) }),
    // Textes thaïs de l'écran de Mook, le français en regard (section 2 de l'audit). Secret : factures pour la fiduciaire ; Taxi : voucher et factures.
    ...(ecransThai.length ? { thai: h("div", null, h("p", { class: "aide" }, tr("Les textes de l'écran de saisie des vouchers. À gauche, ce qu'ils disent en français ; à droite, le texte thaï affiché. Vide : le texte de départ, en gris. Les mots entre accolades, comme {n} ou {nom}, se remplissent seuls : gardez-les tels quels.")), ...ecransThai.map(blocTextesThai)) } : {}),
    // Historique des réglages (migration 38) : chaque enregistrement garde la version remplacée, on peut y revenir (audit n° 39).
    historique: h("div", null, h("section", null, h("h2", null, tr("Historique des réglages")), h("p", { class: "aide" }, tr("Chaque enregistrement garde la version d'avant (les 60 dernières, les 20 plus récentes affichées ici). Revenir à une version la réenregistre telle quelle : la version actuelle entre à son tour dans l'historique, rien n'est perdu.")), blocHistorique)),
    donnees: h(
      "div",
      null,
      h(
        "section",
        null,
        h("h2", null, tr("Sauvegarde et exports")),
        h("p", { class: "aide" }, tr("Ces fichiers concernent seulement l'entreprise « {nom} ». Une sauvegarde contient les données clients : gardez-la en lieu sûr.", { nom: entiteActive().nom })),
        h("div", { class: "actions gauche" }, h("button", { class: "secondaire", type: "button", onclick: exporterTout }, tr("Télécharger une sauvegarde complète")), h("button", { class: "secondaire", type: "button", onclick: exporterDossiers }, tr("Exporter les dossiers (Excel)")), taxi ? null : h("button", { class: "secondaire", type: "button", onclick: exporterPaiements }, tr("Exporter les paiements (Excel)"))),
        // Remplacer la base partenaires efface en cascade les nets et les commissions : seulement pour qui les voit.
        peut("partenaires.ecrire") && peut("partenaires.nets") ? h("label", { class: "case", for: "import-remplacer" }, h("input", { id: "import-remplacer", type: "checkbox" }), tr("Si le fichier contient des partenaires, remplacer la base partenaires (après l'import, supprime les partenaires, tarifs et trajets que le fichier ne contient plus)")) : null,
        peut("reglages.ecrire") ? h("label", { class: "case", for: "import-reglages" }, h("input", { id: "import-reglages", type: "checkbox" }), tr("Si le fichier contient les réglages, les restaurer aussi (remplace les textes des documents, les coordonnées de paiement et la numérotation actuels)")) : null,
        champ(tr("Restaurer ou importer une sauvegarde"), h("input", { id: "import-fichier", type: "file", accept: "application/json,.json", onchange: (e) => e.target.files[0] && importer(e.target.files[0]) }), tr("Elle sera importée dans « {nom} ». Les éléments déjà présents avec le même identifiant sont remplacés.", { nom: entiteActive().nom }))
      ),
      !peut("dossiers.supprimer") ? null : sectionCorbeille(),
      !peut("documents.supprimer") || taxi ? null : sectionCorbeilleDocuments()
    ),
  };

  if (taxi) delete sections.textes;
  const ONGLETS = [
    ["entreprise", tr("Entreprise")],
    ["paiement", taxi ? tr("Devise") : tr("Paiement")],
    ["fonctionnement", tr("Dossiers et listes")],
    ...(taxi ? [] : [["textes", tr("Textes des documents")]]),
    ["apparence", tr("Apparence")],
    ["ecrans", tr("Écrans")],
    ...(ztp ? [] : [["vouchers", taxi ? tr("Confirmation de réservation") : tr("Vouchers")]]),
    ...(ecransThai.length ? [["thai", tr("Textes en thaï")]] : []),
    ...(peut("exports.faire") ? [["donnees", tr("Sauvegarde")]] : []),
    ["historique", tr("Historique")],
  ];
  // Maquette D : une navigation groupée (colonne de gauche au bureau, liste au téléphone), la rubrique choisie à droite avec son titre.
  const barre = h("div", { class: "reg-groupe", role: "group", "aria-label": tr("L'entreprise") });
  // Groupes repliables sur téléphone, et recherche d'un réglage dans tous les onglets.
  const groupes = plierGroupes(h("div", null, ...Object.values(sections)));
  const aucun = h("p", { class: "vide-court", hidden: true, role: "status" }, tr("Aucun réglage ne correspond."));
  const recherche = h("input", { type: "search", class: "recherche-reglages", placeholder: tr("Rechercher un réglage"), "aria-label": tr("Rechercher un réglage"), autocomplete: "off", enterkeyhint: "search" });
  recherche.addEventListener("input", () => {
    const q = recherche.value.trim();
    // Au téléphone, la recherche montre ses résultats sous la liste repliée (maquette D : « Chercher un réglage » en tête de la liste).
    racine.classList.toggle("reg-cherche", !!q);
    if (!q) return montrer(ongletCourant, { ouvrir: racine.classList.contains("reg-ouvert") });
    titreRubrique.textContent = tr("Recherche");
    const n = groupes.filtrer(q);
    for (const el of Object.values(sections)) el.hidden = !el.querySelector("fieldset:not([hidden])");
    zoneApercu.hidden = true;
    zoneVoucher.hidden = true;
    aucun.hidden = n > 0;
  });
  let ongletCourant = "entreprise";
  const titreRubrique = h("h2", { class: "reg-rubrique" }, tr("Entreprise"));
  const montrer = (cle, { ouvrir = true } = {}) => {
    ongletCourant = cle;
    titreRubrique.textContent = (ONGLETS.find(([k]) => k === cle) || [, tr("Réglages")])[1];
    // Au téléphone, la liste laisse la place à la rubrique ; le choix est gardé pour le retour.
    if (ouvrir) racine.classList.add("reg-ouvert");
    garderRubrique(cle, racine.classList.contains("reg-ouvert"));
    recherche.value = "";
    groupes.filtrer("");
    aucun.hidden = true;
    for (const [k, el] of Object.entries(sections)) el.hidden = k !== cle;
    // Sauvegarde et Historique sont rangées sous « Données » : toutes les rubriques du formulaire, où qu'elles soient.
    for (const b of racine.querySelectorAll(".reg-lien[data-rubrique]")) b.setAttribute("aria-current", b.dataset.rubrique === cle ? "true" : "false");
    // Taxi n'a aucun document A4 ; ZTP n'a pas de voucher.
    const sansApercu = ["donnees", "ecrans", "vouchers", "thai", "historique"].includes(cle);
    zoneApercu.hidden = taxi || sansApercu;
    zoneVoucher.hidden = ztp || cle !== "vouchers";
    if (cle === "vouchers") redessinerVoucher();
    boutonEnregistrer.hidden = cle === "donnees" || cle === "historique";
    if (cle === "historique") dessinerHistorique();
    if (!sansApercu) redessiner();
  };
  ONGLETS.forEach(([cle, libelle]) => barre.append(h("button", { type: "button", class: "reg-lien", "data-rubrique": cle, "aria-current": "false", onclick: () => (montrer(cle), window.scrollTo(0, 0)) }, h("span", null, libelle), icone("chevron-droite", 18))));

  const boutonEnregistrer = h("button", { class: "principal", type: "submit" }, tr("Enregistrer les réglages"));
  const enregistrer = async (e) => {
    e.preventDefault();
    if (!taxi && !r.textes.variantes.length) return toast(tr("Gardez au moins une variante de conditions de paiement."), true);
    if (r.listes.moyens.some((m) => !String(m.label || "").trim())) return toast(tr("Donnez un nom à chaque moyen de paiement (ou archivez celui qui ne sert plus)."), true);
    r.listes.moyens = r.listes.moyens.map((m) => ({ ...m, label: m.label.trim() }));
    r.devise = (r.devise || "").trim().toUpperCase();
    // Changer la devise de l'entreprise ne convertit rien : les documents gardent la leur (écrite dans chaque document), les nouveaux prennent la nouvelle.
    const deviseAvant = (reglages() || {}).devise;
    if (deviseAvant && r.devise && r.devise !== deviseAvant && !(await confirmer(tr("Passer la devise de l'entreprise de {avant} à {apres} ? Les devis et factures déjà créés gardent {avant}. Les nouveaux documents, les prix du catalogue et des partenaires s'afficheront en {apres}, sans conversion des montants.", { avant: deviseAvant, apres: r.devise }), tr("Changer la devise"), true))) return;
    boutonEnregistrer.disabled = true;
    try {
      await enregistrerReglages(r, versionLue);
      modifie = false;
      indicateur.textContent = tr("Enregistré");
      toast(tr("Réglages enregistrés."));
      // La version enregistrée devient la nouvelle référence : on peut continuer à modifier sans conflit avec soi-même.
      versionLue = (etat.brut.reglages_maj || {})[etat.entiteId];
    } catch (err) {
      if (err.conflit) toast(tr("Quelqu'un d'autre a enregistré les réglages pendant que vous les modifiiez. Rechargez la page pour voir sa version, puis refaites vos changements."), true);
      else toast(tr("Enregistrement impossible : {message}", { message: err.message }), true);
    } finally {
      boutonEnregistrer.disabled = false;
    }
  };

  // Les autres écrans de réglage, rangés comme dans la maquette : chacun garde son adresse et ses droits.
  const lien = (href, libelle, titre = null) => h("a", { class: "reg-lien", href, title: titre }, h("span", null, libelle), icone("chevron-droite", 18));
  const groupe = (titre, liens) => (liens.filter(Boolean).length ? h("div", { class: "reg-groupe", role: "group", "aria-label": titre }, h("p", { class: "reg-groupe-titre" }, titre), liens.filter(Boolean)) : null);
  const donnees = (cle) => {
    const b = [...barre.children].find((x) => x.dataset.rubrique === cle);
    return b || null;
  };
  // Sauvegarde et Historique sont des rubriques de ce formulaire : elles passent dans « Données », comme dans la maquette.
  const sauvegarde = donnees("donnees");
  const historique = donnees("historique");
  // Menu, Aujourd'hui, listes, formulaires et noms des statuts : leur écran à part (views/personnaliser.mjs).
  barre.append(lien("#/personnaliser", tr("Personnaliser les écrans")));
  const navigation = h(
    "nav",
    { class: "reg-nav", "aria-label": tr("Réglages") },
    h("div", { class: "reg-nav-tete" }, h("h1", null, tr("Réglages")), h("span", { class: "pil-sous" }, entiteActive().nom)),
    recherche,
    h("p", { class: "reg-groupe-titre" }, tr("L'entreprise")),
    barre,
    groupe(tr("Messages et site"), [ztp ? null : lien("#/atelier", taxi ? tr("Composer la confirmation") : tr("Composer les vouchers")), moduleActif("messages") ? lien("#/messages", tr("Messages types")) : null, peut("reglages.ecrire") ? lien("#/automatismes", tr("Mes automatismes")) : null, moduleActif("bandeau_site") && peut("dossiers.ecrire") ? lien("#/bandeau", tr("Bandeau du site")) : null]),
    groupe(tr("Données"), [peut("clients.ecrire") || (peut("partenaires.ecrire") && moduleActif("partenaires")) ? lien("#/import", tr("Importer")) : null, estSuperAdmin() ? lien("#/champs", tr("Champs de l'agence")) : null, sauvegarde, historique]),
    groupe(tr("Contrôle"), [peut("journal.voir") ? lien("#/journal", tr("Journal")) : null, estSuperAdmin() ? lien("#/admin", tr("Administration"), tr("Administration : entreprises et accès")) : null, peut("journal.voir") && moduleActif("assistant") ? lien("#/assistant", tr("Suivi de l'Assistant")) : null])
  );
  const retourListe = h("button", { type: "button", class: "lien reg-retour", onclick: () => (racine.classList.remove("reg-ouvert"), garderRubrique(ongletCourant, false), window.scrollTo(0, 0)) }, icone("chevron-gauche", 18), tr("Réglages"));
  const racine = h(
    "div",
    { "data-titre": tr("Réglages"), "data-large": "1", "data-plein": "1", class: "reglages-fidele" },
    navigation,
    h(
      "div",
      { class: "reg-contenu" },
      h("div", { class: "pil-tete reg-tete" }, h("div", { class: "pil-titre" }, retourListe, titreRubrique, h("span", { class: "pil-sous" }, entiteActive().nom))),
      h("form", { class: "reglages-grille", onsubmit: enregistrer }, h("div", { class: "reglages-colonne" }, aucun, ...Object.values(sections), h("div", { class: "actions barre-fixe" }, indicateur, boutonEnregistrer)), zoneApercu, zoneVoucher)
    )
  );
  // Retour à l'écran : la dernière rubrique, ouverte comme on l'a laissée.
  const gardee = lireRubrique();
  // Une rubrique visée par la palette « / » (#/reglages?r=paiement&c=Devise) : elle s'ouvre, le bloc nommé sous les yeux.
  let aMontrer = null;
  const viser = (hash) => {
    const p = /^#\/reglages\?/.test(hash) ? new URLSearchParams(hash.split("?")[1]) : null;
    const r = p && p.get("r");
    if (!r || !ONGLETS.some(([k]) => k === r)) return false;
    history.replaceState(history.state, "", "#/reglages");
    montrer(r);
    // Par le haut, même sans bloc à montrer (Vouchers) : l'écran était peut-être lu plus bas.
    window.scrollTo(0, 0);
    const cible = p.get("c");
    aMontrer = cible ? { r, cible } : null;
    return true;
  };
  // Le bloc visé se montre une fois l'écran en place (apresInsertion, appelé par le routeur).
  const montrerCible = () => {
    const v = aMontrer;
    aMontrer = null;
    if (!v) return;
    setTimeout(() => {
      const titre = [...sections[v.r].querySelectorAll("legend, h2")].find((x) => x.textContent.trim() === tr(v.cible));
      if (!titre || !titre.isConnected) return;
      const replie = titre.querySelector('button[aria-expanded="false"]');
      if (replie) replie.click();
      titre.style.scrollMarginTop = "72px";
      titre.scrollIntoView({ block: "start" });
    }, 30);
  };
  if (!viser(location.hash)) montrer(gardee && ONGLETS.some(([k]) => k === gardee.cle) ? gardee.cle : "entreprise", { ouvrir: !!(gardee && gardee.ouvert) });
  racine.naviguer = (hash) => (viser(hash) ? (poserGarde(garde), true) : false);
  racine.apresInsertion = montrerCible;
  chargerFeuillePilotage();
  return racine;
}

const CLE_RUBRIQUE = "gestion-reglages-rubrique";
function garderRubrique(cle, ouvert) {
  try {
    sessionStorage.setItem(CLE_RUBRIQUE, JSON.stringify({ cle, ouvert }));
  } catch {
    // sans stockage : la liste s'ouvre
  }
}
function lireRubrique() {
  try {
    return JSON.parse(sessionStorage.getItem(CLE_RUBRIQUE) || "null");
  } catch {
    return null;
  }
}
