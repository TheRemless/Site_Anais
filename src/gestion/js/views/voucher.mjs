// Vouchers de Secret Travel & Tour : une page A4 par réservation, remise au client et au prestataire une fois payé.
// Cinq modèles d'après les documents d'Anaïs : Boat Ticket, Boat Tour, Transfer, Activity & Tour, Rental. Toujours en anglais.
// Les intitulés se règlent dans Réglages > Vouchers (textes-voucher.mjs). Ce qui a été envoyé se fige (operations-calc.mjs, voucherFige) :
// le numéro, le modèle et ce que le voucher lisait dans la prestation, le trajet et la fiche du partenaire ne changent plus avec le catalogue.
import { etat, reglages, entiteActive, imprimer, nomPartenaire, partenaireDe, resumeDossier, organisationActiveId } from "../etat.mjs";
import { voucherExempleDonnees } from "../exemples.mjs";
import { h, toast } from "../ui.mjs";
import { formatDate, montantEnDevise, aujourdhui } from "../calc.mjs";
import { rolesDuService, optionsVoucher as optionsVoucherEn, typeVoucherDeduit, modeleChoisi, numeroVoucher, numerosVouchers, paiementDuService, montantParc, aPayerLeJour, statutReservation, statutEmpreinte, remarquePaiementImprimee, prixParPersonneVoucher, hebergementVoucher, empreinteVoucher, voucherFige, valeursFigees, SANS_VOUCHER, estPrive, ramassagePartage, fraisDeParc, typeTransfert, remplirGabarit, embarcadereFiche, estTarifZone, estPickupHotel, bateauEtQuai, horairesTexte, dureeTexte, nbJoursLocation, categorieVehicule, moteurTexte, pickupDepuisLibelle, dropOffDepuisLibelle, tarifParc, destinationPasseport, consigneCheckin, consigneCheckinFiche, estLieuDEmbarquement, lieuRenseigne } from "../operations-calc.mjs";
import { lignesChampsVoucher } from "../genres-service-calc.mjs";
import { libelleClient, modeEn, estLigneOption } from "../partenaires-calc.mjs";
import { estTaxi, estBookingSecret, estBookingConfirmation, volDejaDans } from "../taxi-calc.mjs";
import { estRetourDepart, lireDuree } from "../trajet-calc.mjs";
import { textesVoucher, textesFiges, TABLES, LANGUES_VOUCHER } from "../textes-voucher.mjs";
import * as L from "../voucher-langue-calc.mjs";
import { motsDe } from "../voucher-mots.mjs";
import { sansAccents } from "../partenaires-calc.mjs";
import { heureAutour } from "../message-voucher-calc.mjs";
import { prestationEnfant } from "../demande-base.mjs";
import { tarifAu } from "../prix-calc.mjs";
import { renderBookingConfirmation, ajusterHorsEcran } from "./voucher-taxi.mjs";
import { renderBookingSecret } from "./voucher-secret.mjs";
import { pickupEnviron, deviseDe } from "../documents-reglages-calc.mjs";
import { disposition as dispositionReglee, estMasque, libelleChoisi, coucheVide, memeDisposition, variablesDeDisposition } from "../atelier-calc.mjs";
import { variablesChamps, RE_VARIABLE_CHAMP } from "../variables-agence-calc.mjs";
import { genresService, genreDeService } from "../genres-service-calc.mjs";
import { composerSection } from "./voucher-atelier.mjs";
import { contexteOrg } from "../contexte-org.mjs";

// Le séparateur d'un libellé (« Guest Name: », « Nom du client : ») dépend de la langue du voucher en cours de rendu (voucher-mots.mjs). Posé au
// début de renderVoucher, qui est synchrone : aucun autre rendu ne passe entre les deux.
let SEP = ": ";
const case_ = (coche, libelle) => h("span", { class: `v-case${coche ? " cochee" : ""}` }, h("span", { class: "v-carre", "aria-hidden": "true" }, coche ? "☒" : "☐"), ` ${libelle}`);
const ligne = (libelle, valeur, ...suite) => h("p", { class: "v-ligne" }, h("span", { class: "v-cle" }, `${libelle}${SEP}`), valeur === null || valeur === undefined ? "" : String(valeur), ...suite);
// Une ligne facultative ne s'imprime que remplie (Jérémy, 14.11.2026 : « si des champs sont vides, ils ne doivent pas apparaître, sauf les
// champs obligatoires pour la prestation »). Les obligatoires gardent `ligne` et restent à compléter à la main s'ils sont vides.
const rempli = (v) => v !== null && v !== undefined && String(v).trim() !== "";
const ligneSi = (libelle, valeur, ...suite) => (rempli(valeur) ? ligne(libelle, valeur, ...suite) : null);
const cleEnLigne = (libelle, valeur) => (rempli(valeur) ? [h("span", { class: "v-espace" }), h("span", { class: "v-cle" }, `${libelle}${SEP}`), String(valeur)] : []);
const prix = (n, devise) => (n === null || n === undefined || n === "" ? "" : montantEnDevise(n, devise));

// ---- Ce que le voucher lit hors de la réservation ---------------------------------------------------------------------------------
// La prestation, le trajet et la fiche du partenaire, réduits à ce qui s'imprime (jamais de net) : ce qui se fige à l'envoi.
const sansNets = (o) => Object.fromEntries(Object.entries(o || {}).filter(([k]) => !/net|commission/i.test(k)));
const extraitPrestation = (p) => (p ? { libelle: p.libelle || "", libelle_en: p.libelle_en || "", famille: p.famille || "", groupe: p.groupe || "", unite: p.unite || "", prix_vente: p.prix_vente ?? null, details: sansNets(p.details) } : null);
const extraitTrajet = (t) => (t ? { de: t.de || "", vers: t.vers || "", depart: t.depart || "", arrivee: t.arrivee || "", mode: t.mode || "" } : null);
// Règles de la fiche (migration 43) : la consigne « passeport » et les tarifs par zone se figent avec le reste.
// Consignes de check-in écrites sur la fiche en français (`regles.checkin_voucher_fr`, `checkin_passeport_fr`) : figées avec le reste seulement quand
// elles existent, la trace d'un voucher anglais ne change pas.
const consignesParLangue = (source, cle) => Object.fromEntries(LANGUES_VOUCHER.filter((l) => l.code !== "en" && source && source[`${cle}_${l.code}`]).map((l) => [`${cle}_${l.code}`, source[`${cle}_${l.code}`]]));
const extraitPartenaire = (p) => (p ? { nom: p.nom || "", contact: { embarcadere: (p.contact && p.contact.embarcadere) || "" }, regles: { points_embarquement: (p.regles && p.regles.points_embarquement) || [], checkin_voucher: (p.regles && p.regles.checkin_voucher) || "", ...consignesParLangue(p.regles, "checkin_voucher"), ...consignesParLangue(p.regles, "checkin_passeport") }, checkin_passeport: p.checkin_passeport || "", tarif_zone: !!p.tarif_zone } : null);
// Fiche figée avant la migration 43 : ses consignes venaient alors du nom de la compagnie. Elle prend celles que la migration a écrites sur
// la fiche actuelle (consigne de check-in quand la figée était vide, consigne « passeport », tarifs par zone) : le voucher renvoyé reste le même.
export const completerFigee = (fige, live) => {
  if (!fige || "checkin_passeport" in fige || !live) return fige;
  const l = extraitPartenaire(live);
  return { ...fige, regles: { ...(fige.regles || {}), checkin_voucher: (fige.regles && fige.regles.checkin_voucher) || l.regles.checkin_voucher }, checkin_passeport: l.checkin_passeport, tarif_zone: l.tarif_zone };
};

// Les sources d'un voucher : celles figées au premier envoi quand la réservation porte encore le même service, sinon celles de la base.
export function sourcesVoucher(r, prestationLive) {
  const live = { prestation: prestationLive || null, trajet: r.trajet_id ? etat.db.trajets.find((t) => t.id === r.trajet_id) || null : null, partenaire: partenaireDe(r.partenaire_id) || null, modele: null, langue: null, textes: null };
  const f = valeursFigees(r);
  if (!f) return live;
  return { prestation: "prestation" in f ? f.prestation : live.prestation, trajet: "trajet" in f ? f.trajet : live.trajet, partenaire: "partenaire" in f ? completerFigee(f.partenaire, live.partenaire) : live.partenaire, modele: f.modele || null, langue: f.langue || null, textes: f.textes || null };
}

// Modèle du voucher : celui choisi sur la réservation, sinon celui figé à l'envoi, sinon celui du catalogue (tarif, genre), sinon la
// déduction. Taxi : toujours la Booking confirmation.
function modeleDe(r, sources, taxi) {
  const choisi = modeleChoisi(r);
  if (choisi) return choisi === SANS_VOUCHER ? null : choisi;
  return sources.modele || typeVoucherDeduit(r, sources.prestation, sources.partenaire, sources.trajet, genresService(reglages())) || (taxi ? "transfert" : null);
}

// ---- Les réglages de l'atelier (14.12.2026) ----------------------------------------------------------------------------------------------
// Le modèle de l'atelier (la confirmation de réservation selon le règlement) et le genre : ce qui choisit la disposition d'un voucher.
function choixDisposition(r, type, prestation, regl) {
  const genre = genreDeService(genresService(regl), r, prestation);
  return { modele: estBookingConfirmation(r, type, regl) ? "confirmation" : type, genre: genre ? genre.cle : "" };
}
// La disposition d'aujourd'hui pour ce service : celle de l'entreprise, puis de son genre, puis de son partenaire.
export function dispositionDuVoucher(r, type, prestation, regl = reglages()) {
  const { modele, genre } = choixDisposition(r, type, prestation, regl);
  return dispositionReglee(regl, modele, { genre, partenaire: r.partenaire_id || "" });
}
// Un voucher parti garde la disposition de son envoi (vide : celle du départ), tant que son service, sa langue, son modèle et son genre ne
// changent pas. null : rien n'est gardé, la disposition d'aujourd'hui s'applique.
export function dispositionGelee(r, langue, type, prestation, regl = reglages()) {
  const fige = r.details && r.details.voucher_fige;
  if (!fige) return r.details && r.details.envois && r.details.envois.client ? {} : null;
  if (!valeursFigees(r) || (fige.valeurs.langue || "en") !== langue) return null;
  // Une trace d'avant l'atelier n'a pas `mise_en_page_de` : elle n'a aucune disposition à elle, celle du départ.
  const { mise_en_page_de: de, mise_en_page: mep } = fige.valeurs;
  if (de) {
    const c = choixDisposition(r, type, prestation, regl);
    if (de !== `${c.modele}|${c.genre}`) return null;
  }
  return mep || {};
}
// La disposition que l'image de ce voucher aura : celle gardée à l'envoi, sinon celle d'aujourd'hui. `x` vient de vouchersDuDossier.
export function dispositionAffichee(x, { textesAJour = false, regl = reglages() } = {}) {
  const r = x.reservation;
  const prestation = sourcesVoucher(r, x.prestation || null).prestation;
  return (textesAJour ? null : dispositionGelee(r, langueDeLaReservation(r, regl), x.type, prestation, regl)) || dispositionDuVoucher(r, x.type, prestation, regl);
}
// Les champs de l'agence écrits sur un voucher par un texte ajouté : leur changement le fait repasser « à renvoyer ».
function champsImprimes(mep, langue, r, dossier, client) {
  const cles = variablesDeDisposition(mep, langue).filter((k) => RE_VARIABLE_CHAMP.test(k)).sort();
  if (!cles.length) return "";
  const vars = variablesChamps({ reservation: r, dossier, client });
  return `champs:${cles.map((k) => `${k}=${vars[k] || ""}`).join("|")}`;
}

// Les réservations qui ont un voucher, dans l'ordre de création. Le numéro (1, 2, 3 après la référence du dossier) se calcule avant d'écarter
// les annulées, et un numéro déjà envoyé ne change plus (audit n° 25). Un dossier annulé n'a plus de voucher à proposer (audit n° 28).
// Chaque voucher porte `envoi` : { le, modifie, empreinte } (modifié : ce qu'il imprime a changé depuis l'envoi, audit n° 24).
export function vouchersDuDossier(dossierId) {
  const d = etat.db.dossiers.find((x) => x.id === dossierId) || null;
  if (d && d.annule) return [];
  const taxi = estTaxi(reglages());
  const base = etat.db.reservations
    .filter((r) => r.dossier_id === dossierId)
    .sort((a, b) => (a.created_at || "").localeCompare(b.created_at || "") || a.libelle.localeCompare(b.libelle))
    .map((r) => {
      const prestation = r.prestation_id ? etat.db.prestations.find((p) => p.id === r.prestation_id) || null : null;
      return { reservation: r, prestation, type: modeleDe(r, sourcesVoucher(r, prestation), taxi) };
    })
    .filter((x) => x.type);
  const indexFige = (r) => (r.details && r.details.voucher_fige && r.details.voucher_fige.index) || null;
  // Un numéro envoyé reste pris même si son service n'a plus de voucher (« Pas de voucher » choisi après l'envoi) : il n'est jamais redonné.
  const horsListe = etat.db.reservations.filter((r) => r.dossier_id === dossierId && indexFige(r) && !base.some((x) => x.reservation.id === r.id)).map((r) => ({ fige: indexFige(r) }));
  const index = numerosVouchers([...base.map((x) => ({ fige: indexFige(x.reservation) })), ...horsListe]);
  // L'empreinte ne se calcule que pour les vouchers déjà envoyés : la liste des réservations appelle cette fonction pour chaque carte.
  const empreinteDe = empreinteDuDossier(d);
  return base
    .map((x, i) => {
      const r = x.reservation;
      const fige = (r.details && r.details.voucher_fige) || null;
      const le = (r.details && r.details.envois && r.details.envois.client) || null;
      const empreinte = le && fige ? empreinteDe(r) : null;
      return { ...x, index: index[i], numero: (fige && fige.numero) || numeroVoucher((d && d.ref) || "", index[i]), envoi: { le, empreinte, modifie: !!(empreinte && fige.empreinte && fige.empreinte !== empreinte) } };
    })
    .filter((x) => x.reservation.statut !== "annule");
}

// L'empreinte d'un voucher du dossier `d` : le client et le résumé (statut de paiement, devise) ne se lisent qu'une fois, au premier besoin.
// Les lignes de facture d'un service (ses options comprises), et le texte « Options » que son voucher imprime. Le même texte entre dans
// l'empreinte : une option ajoutée, retirée, offerte ou échangée fait repasser le voucher « à renvoyer » (relecture de la PR 359).
function lignesDuVoucher(r) {
  const ids = new Set([r.ligne_id, ...(((r.details || {}).lignes_ids) || [])].filter(Boolean));
  return r.dossier_id && etat.db ? (etat.db.documents || []).filter((x) => x.dossier_id === r.dossier_id && x.type !== "devis").flatMap((x) => (x.contenu && x.contenu.lignes) || []).filter((l) => ids.has(l.id)) : [];
}
// `langue` : celle du voucher. En anglais, le nom anglais de la prestation (sinon le libellé traduit) ; dans une autre langue, le libellé du catalogue
// (sa langue principale, ou `libelle_<langue>` quand la prestation en a un), sinon celui de la ligne, tel qu'il est écrit.
const libelleDe = (p, langue, secours = "") => (langue === "en" ? (p && p.libelle_en) || libelleClient(secours) : (p && ((p.details && p.details[`libelle_${langue}`]) || p.libelle)) || secours);
function optionsVoucher(lignes, prestationDe, langue) {
  if (langue === "en") return optionsVoucherEn(lignes, prestationDe);
  return (lignes || [])
    .filter((l) => estLigneOption(l) && l.kind !== "texte" && l.kind !== "remise")
    .map((l) => {
      const nom = libelleDe(l.prestation_id ? prestationDe(l.prestation_id) : null, langue, l.titre || l.libelle || "");
      const q = l.qte !== null && l.qte !== undefined && l.qte !== "" ? Number(l.qte) : 1;
      return q > 1 ? `${nom} (×${q})` : nom;
    })
    .filter(Boolean);
}
function extrasDuVoucher(r, lignes = lignesDuVoucher(r), langue = "en") {
  const prestationDe = (id) => (etat.db ? etat.db.prestations.find((x) => x.id === id) : null) || null;
  const deLignes = optionsVoucher(lignes, prestationDe, langue);
  // Un service ajouté par une carte « reservation » n'a pas de ligne de facture : ses options sont sur la réservation (details.options).
  return (deLignes.length ? deLignes : (Array.isArray((r.details || {}).options) ? r.details.options : []).map((o) => libelleDe(prestationDe(o.prestation_id), langue, o.libelle || ""))).filter(Boolean).join(", ");
}
// Ce qui, des options, change le voucher : leur nom (imprimé) et leur prix (une option offerte ou échangée au même total).
function empreinteOptions(r) {
  const lignes = lignesDuVoucher(r).filter((l) => l.option_de && l.kind !== "texte");
  const deDetails = Array.isArray((r.details || {}).options) ? r.details.options : [];
  if (!lignes.length && !deDetails.length) return "";
  return `${extrasDuVoucher(r, undefined, "en")}|${[...lignes.map((l) => `${l.prestation_id}:${l.unite ?? ""}:${l.qte ?? ""}:${l.montant ?? ""}`), ...deDetails.map((o) => `${o.prestation_id}:${o.prix ?? ""}`)].join(",")}`;
}
function empreinteDuDossier(d) {
  let ctx = null;
  const voisines = d && etat.db ? etat.db.reservations.filter((x) => x.dossier_id === d.id) : [];
  // `mep` : la disposition qu'on est en train de figer ; sans elle, celle gardée à l'envoi.
  return (r, mep = null) => {
    if (!ctx) {
      const res = d ? resumeDossier(d.id) : null;
      ctx = { client: (d && etat.db.clients.find((c) => c.id === d.client_id)) || {}, res, devise: deviseDe(res && res.devise, reglages().devise, contexteOrg().devise) };
    }
    // La langue entre dans l'empreinte quand elle n'est pas l'anglais : passer un voucher en français le fait repasser « à renvoyer » ; en anglais,
    // l'empreinte d'avant le lot ne change pas.
    const langue = langueDeLaReservation(r, reglages(), voisines.filter((x) => x.id !== r.id));
    const gardee = mep || (r.details && r.details.voucher_fige && r.details.voucher_fige.valeurs && r.details.voucher_fige.valeurs.mise_en_page);
    return empreinteVoucher({ reservation: r, client: ctx.client, statut: statutEmpreinte(paiementDuService(r, { resume: ctx.res })), devise: ctx.devise, options: [empreinteOptions(r), langue === "en" ? "" : `langue:${langue}`, champsImprimes(gardee, langue, r, d, ctx.client)].filter(Boolean).join("|") });
  };
}

// Les textes de ce voucher (déjà parti, dans la même langue) qui ont changé dans les réglages depuis son envoi : un voucher envoyé garde ses textes, le bouton
// « Renvoyer avec les textes à jour » (voucher-envoi.mjs) les remplace par ceux d'aujourd'hui. Vide : rien à proposer.
export function textesPerimes(x, regl = reglages()) {
  const r = x.reservation;
  const src = sourcesVoucher(r, x.prestation || null);
  const langue = langueDeLaReservation(r, regl);
  // La mise en page de l'atelier : « mise_en_page » dans la liste quand elle a changé depuis l'envoi.
  const gelee = dispositionGelee(r, langue, x.type, src.prestation, regl);
  const mep = gelee && !memeDisposition(gelee, dispositionDuVoucher(r, x.type, src.prestation, regl)) ? ["mise_en_page"] : [];
  if (!src.textes || src.langue !== langue) return mep;
  const booking = estBookingConfirmation(r, x.type, regl);
  const actuels = { ...textesFiges(textesVoucher(regl, langue), booking), ...(booking ? {} : textesDeFin(regl, langue)) };
  return [...L.clesDifferentes(src.textes, actuels), ...mep];
}

// La trace à poser sur la réservation quand son voucher part (premier envoi ou renvoi) : `x` vient de vouchersDuDossier.
export function figerVoucher(x, date = aujourdhui(), { textesAJour = false } = {}) {
  const r = etat.db.reservations.find((y) => y.id === x.reservation.id) || x.reservation;
  const taxi = estTaxi(reglages());
  const src = sourcesVoucher(r, x.prestation);
  const modele = src.modele || typeVoucherDeduit(r, src.prestation, src.partenaire, src.trajet, genresService(reglages())) || (taxi ? "transfert" : null);
  // La langue et les textes du voucher se figent avec le reste : ce qui est parti ne change plus quand l'entreprise règle ses textes ou son anglais par
  // défaut. Un renvoi dans la même langue garde les textes du premier envoi ; une autre langue prend ceux d'aujourd'hui.
  const regl = reglages();
  const langue = langueDeLaReservation(r, regl);
  const avantFige = (r.details && r.details.voucher_fige) || null;
  // Les textes du premier envoi ne se gardent que si la trace figée vaut encore pour ce service (valeursFigees : même prestation, trajet et partenaire) et si la personne
  // n'a pas choisi les textes d'aujourd'hui (R447-25, R447-27) : sinon l'image partirait avec les textes d'aujourd'hui et la trace garderait ceux d'alors.
  const gardes = !textesAJour && valeursFigees(r) && avantFige && avantFige.valeurs && avantFige.valeurs.langue === langue && avantFige.valeurs.textes ? avantFige.valeurs.textes : null;
  const textes = gardes || { ...textesFiges(textesVoucher(regl, langue), estBookingConfirmation(r, modele, regl)), ...(estBookingConfirmation(r, modele, regl) ? {} : textesDeFin(regl, langue)) };
  // La mise en page part avec le voucher : un réglage changé ensuite dans l'atelier ne le touche pas. Rien à garder sans réglage.
  // La même règle que l'image (dispositionGelee) : la trace dit toujours ce qui est réellement parti.
  const type = x.type || modele;
  const mep = (textesAJour ? null : dispositionGelee(r, langue, type, src.prestation, regl)) || dispositionDuVoucher(r, type, src.prestation, regl);
  const choix = choixDisposition(r, type, src.prestation, regl);
  const valeurs = { modele, prestation: extraitPrestation(src.prestation), trajet: extraitTrajet(src.trajet), partenaire: extraitPartenaire(src.partenaire), langue, textes, mise_en_page_de: `${choix.modele}|${choix.genre}`, ...(coucheVide(mep) ? {} : { mise_en_page: mep }) };
  const d = etat.db.dossiers.find((y) => y.id === r.dossier_id) || null;
  return voucherFige({ reservation: r, index: x.index, numero: x.numero, empreinte: empreinteDuDossier(d)(r, mep), valeurs, date, avant: (r.details && r.details.voucher_fige) || null });
}

// ---- Ce que le catalogue n'a que dans une langue (V3) ------------------------------------------------------------------------------------
// Point d'embarquement de la fiche tel qu'il est écrit (celui du lieu de départ, sinon l'embarcadère général), sans traduction : comme embarcadereFiche.
const minuscules = (t) => sansAccents(String(t || "")).trim();
function embarcadereBrut(partenaire, lieu) {
  const points = (partenaire && partenaire.regles && partenaire.regles.points_embarquement) || [];
  if (!points.length) return String((partenaire && partenaire.contact && partenaire.contact.embarcadere) || "").trim();
  const cible = minuscules(lieu);
  const p = points.find((x) => minuscules(x.lieu) === cible) || points.find((x) => cible && (minuscules(x.lieu).includes(cible) || cible.includes(minuscules(x.lieu))));
  return p ? String(p.ou || "").trim() : "";
}
// Consigne de check-in du voucher : en anglais celle de la fiche (ou la générale, comme avant le lot) ; dans une autre langue celle que la fiche a dans cette
// langue, sinon celle de la compagnie telle qu'elle est écrite (une consigne juste dans l'autre langue vaut mieux qu'une consigne fausse : 45 minutes ne
// deviennent pas 30), sinon rien. La fiche qui n'a que de l'anglais, ou aucune consigne, est signalée avant l'envoi.
function consigneDuVoucher(partenaire, trajet, destinations, langue, t) {
  if (langue === "en") return consigneCheckinFiche(partenaire, trajet, destinations);
  const p = partenaire || {};
  const passeport = !!destinationPasseport(destinations, [trajet.de, trajet.vers]);
  const regles = p.regles || {};
  const propre = (passeport ? regles[`checkin_passeport_${langue}`] : regles[`checkin_voucher_${langue}`]) || (passeport ? p.checkin_passeport : regles.checkin_voucher);
  // Sans consigne sur la fiche, aucune consigne de la table : un délai est un fait de la compagnie, jamais une valeur par défaut. La ligne ne s'imprime
  // pas et l'écran d'envoi prévient l'agence (replisLangue).
  return String(propre || "").trim();
}
// Frais de parc dans une autre langue : le même « inclus ou non » (fraisDeParc), le texte du catalogue remis en forme sans le traduire.
function fraisDeParcLangue(prestation, langue) {
  const base = fraisDeParc(prestation);
  const texte = (prestation && prestation.details && prestation.details.parc) || "";
  return base.inclus === false ? { inclus: false, texte: L.texteParc(texte, langue) } : base;
}
// Le détail des frais de parc chiffrés (« 2 adults × THB 400 + 1 child × THB 200 »), avec les mots de la langue du voucher.
function detailParcLangue(chiffre, texte, personnes, devise, langue) {
  if (!chiffre || langue === "en") return chiffre;
  const tarif = tarifParc(texte);
  const p = motsDe(langue).personnes;
  const a = Number((personnes || {}).adultes) || 0;
  const e = Number((personnes || {}).enfants) || 0;
  const part = (n, formes, prix) => (n > 0 ? `${n} ${n > 1 ? formes[1] : formes[0]} × ${`${devise} ${prix}`.trim()}` : "");
  return { ...chiffre, detail: [part(a, p.adulte, tarif.adulte), part(e, p.enfant, tarif.enfant)].filter(Boolean).join(" + ") };
}

// La langue d'un voucher (voucher-langue-calc.mjs) : celle de l'aperçu des réglages (`contexte.langue`), sinon celle de la réservation, de son envoi, de
// son dossier ou de l'entreprise. Les autres réservations du dossier se lisent dans la base ; l'aperçu n'en a pas.
export function langueDeLaReservation(r, regl = reglages(), voisines = null) {
  const autres = voisines || (r && r.dossier_id && etat.db ? etat.db.reservations.filter((x) => x.dossier_id === r.dossier_id && x.id !== r.id).sort((a, b) => (a.created_at || "").localeCompare(b.created_at || "")) : []);
  return L.langueDuVoucher({ reservation: r, voisines: autres, regl });
}

// La consigne de check-in qu'un voucher imprimerait dans cette langue, d'après la fiche de la compagnie : « propre » (écrite dans la langue), « autre » (seulement
// dans une autre langue : imprimée telle quelle) ou « absente » (rien ne s'imprime). Passeport ou ordinaire selon le trajet, comme consigneDuVoucher.
export function etatConsigne(x, langue, regl = reglages()) {
  const src = sourcesVoucher(x.reservation, x.prestation || null);
  const fiche = src.partenaire || partenaireDe(x.reservation.partenaire_id) || {};
  const trajet = src.trajet || {};
  // Le trajet que le voucher imprime : celui saisi à la main sur la réservation (details.de, details.vers) avant celui du catalogue, comme dBillet.
  const dt = x.reservation.details || {};
  const de = dt.de || trajet.de || pickupDepuisLibelle(x.reservation, src.prestation, src.trajet) || "";
  const vers = dt.vers || trajet.vers || dropOffDepuisLibelle(x.reservation, src.prestation) || "";
  const passeport = !!destinationPasseport(regl.destinations_passeport, [de, vers]);
  const regles = fiche.regles || {};
  if (passeport ? regles[`checkin_passeport_${langue}`] : regles[`checkin_voucher_${langue}`]) return "propre";
  return (passeport ? fiche.checkin_passeport : regles.checkin_voucher) ? "autre" : "absente";
}

// Les trois textes de fin d'un voucher de Secret, tels qu'il les imprime (V3) : en anglais ceux du bloc Vouchers (avec le texte d'avant le lot en
// défaut), dans une autre langue ceux de sa table. La note des transferts ne s'imprime qu'écrite (en anglais) : dans une autre langue, quand
// l'entreprise en a une en anglais ou une écrite dans cette langue.
export function textesDeFin(regl, langue) {
  const v = regl.voucher || {};
  if (langue === "en") {
    const merci = v.merci || TABLES.en.merci;
    return { merci, merci_transfert: v.merci_transfert || merci, note_transfert: v.note_transfert || "" };
  }
  const t = textesVoucher(regl, langue);
  const propre = (v[`textes_${langue}`] || {}).note_transfert;
  return { merci: t("merci"), merci_transfert: t("merci_transfert"), note_transfert: propre || v.note_transfert ? t("note_transfert") : "" };
}

// `contexte` (facultatif) : réglages, dossier, client et résumé à utiliser à la place de la base, pour l'aperçu des réglages.
export function renderVoucher({ reservation: r, prestation: pLive, type, index, numero: numeroFige }, contexte = {}) {
  const regl = contexte.reglages || reglages();
  const apercu = !!contexte.reglages && (!r.id || !!contexte.exemple);
  const langue = contexte.langue || langueDeLaReservation(r, regl);
  const mots = motsDe(langue);
  SEP = mots.deuxPoints;
  // Un voucher déjà parti garde son texte tel qu'il est parti, tant que sa langue ne change pas (les textes figés à l'envoi, voir figerVoucher).
  const srcFigee = apercu ? null : sourcesVoucher(r, pLive);
  // `contexte.textesAJour` : la personne a choisi « Renvoyer avec les textes à jour » dans la fenêtre d'envoi : les textes d'aujourd'hui, rien n'est écrit avant l'envoi.
  const figes = !contexte.textesAJour && srcFigee && srcFigee.langue === langue && srcFigee.textes ? srcFigee.textes : null;
  const t = textesVoucher(regl, langue, figes);
  // La mise en page de l'atelier : celle imposée par l'aperçu, sinon celle gardée à l'envoi, sinon celle d'aujourd'hui.
  const imposee = contexte.disposition;
  const fin = figes && typeof figes.merci === "string" ? { merci: figes.merci, merci_transfert: figes.merci_transfert, note_transfert: figes.note_transfert } : textesDeFin(regl, langue);
  // Le catalogue n'est écrit que dans sa langue : seul l'anglais en traduit des morceaux (voucher-mots.mjs).
  const traduit = mots.traduitDuCatalogue;
  const lc = traduit ? libelleClient : (x) => String(x || "").trim();
  const d = contexte.dossier || etat.db.dossiers.find((x) => x.id === r.dossier_id) || {};
  const client = contexte.client || etat.db.clients.find((c) => c.id === d.client_id) || {};
  const res = contexte.resume !== undefined ? contexte.resume : d.id ? resumeDossier(d.id) : null;
  const e = regl.emetteur;
  const v = regl.voucher || {};
  // En-tête : les champs du bloc Vouchers des réglages, sinon ceux de l'entreprise.
  const nomSociete = v.nom || e.nom || entiteActive().nom;
  const sousTitre = v.sous_titre || e.sous_titre || "";
  const adresse = (v.adresse || e.adresse || "").split("\n").map((l) => l.trim()).filter(Boolean).join(", ");
  const whatsapp = v.whatsapp || e.telephone || "";
  const email = v.email || ((e.contact || "").match(/[\w.+-]+@[\w.-]+\.\w+/) || [""])[0];
  // Les détails saisis sur la réservation passent avant ce que l'on déduit de la prestation, du trajet et de la fiche du partenaire (figés à l'envoi).
  const dt = r.details || {};
  const src = apercu ? { prestation: pLive, trajet: null, partenaire: contexte.partenaire || null } : sourcesVoucher(r, pLive);
  const p = src.prestation;
  const trajet = contexte.trajet || src.trajet;
  const compagnie = src.partenaire;
  const dispo = imposee || (apercu || contexte.textesAJour ? null : dispositionGelee(r, langue, type, p, regl)) || dispositionDuVoucher(r, type, p, regl);
  // L'intitulé d'une ligne : celui écrit dans l'atelier pour ce modèle, sinon le texte commun.
  const lib = (id, cle = id) => libelleChoisi(dispo, id, langue) || t(cle);
  const montre = (id, noeud) => (estMasque(dispo, id) ? null : noeud);
  // Voucher en anglais : le libellé anglais de la prestation quand la réservation porte encore le nom d'origine de la base (français ou déjà traduit),
  // sinon le nom saisi sur la réservation, passé par la traduction.
  const brut = (x) => String(x || "").normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();
  // Un service à rôles (ATV) dit au partenaire combien de conducteurs et de passagers : « P3: ATV 1h + Kayak 1h, 1 driver + 1 passenger » (19.11.2026).
  // Dans une autre langue : le libellé du catalogue quand la réservation porte encore un nom d'origine du catalogue (ou sa traduction anglaise), sinon le nom saisi, tel quel.
  const nomService = traduit
    ? p && p.libelle_en && [p.libelle, p.libelle_en].some((x) => brut(x) === brut(r.libelle)) ? p.libelle_en : libelleClient(r.libelle)
    : p && [p.libelle, p.libelle_en].some((x) => x && brut(x) === brut(r.libelle)) ? libelleDe(p, langue, r.libelle) : r.libelle;
  // La composition se relit sur la facture (une ligne de passager retirée ou changée la suit), sinon celle gardée à la création.
  const lignesService = lignesDuVoucher(r);
  // Les rôles (conducteur, passager) se lisent sur les lignes du service, jamais sur ses options.
  const lignesRoles = lignesService.filter((l) => !l.option_de);
  // Les rôles se comptent en anglais puis s'écrivent avec les mots de la langue du voucher ; ceux saisis à la création (details.roles) de même.
  const roles = L.rolesTexte(lignesRoles.length ? rolesDuService(lignesRoles, "en") : dt.roles || "", langue);
  const titrePrestation = roles && !brut(nomService).includes(brut(roles)) ? `${nomService}, ${roles}` : nomService;
  // Les options du service (26.11.2026) : une ligne « Options » en anglais, sans prix ni partenaire (le prix total les comprend).
  // Un service ajouté par une carte « reservation » n'a pas de ligne de facture : ses options sont sur la réservation (details.options).
  const extras = extrasDuVoucher(r, lignesService, langue);
  // Billet : ce qui est saisi sur la réservation passe avant le trajet de la base ; sans trajet (partenaire ajouté à la main), seulement la saisie
  // et un libellé « A → B ». L'heure de pickup n'est jamais prise pour l'heure de départ du bateau quand le pickup s'imprime à part.
  const dBillet = { de: lc(dt.de || (trajet && trajet.de) || pickupDepuisLibelle(r, p, trajet)), vers: lc(dt.vers || (trajet && trajet.vers) || dropOffDepuisLibelle(r, p)), depart: dt.depart || (trajet && trajet.depart) || (trajet ? r.heure_pickup || "" : ""), arrivee: dt.arrivee || (trajet && trajet.arrivee) || "", mode: dt.bateau || (trajet && trajet.mode ? (traduit ? modeEn(trajet.mode) : trajet.mode) : "") };
  // Embarcadère et check-in : la saisie, puis la fiche de la compagnie (audit n° 48), puis les consignes écrites dans l'outil.
  const embarquement = dt.embarquement || (traduit ? embarcadereFiche(compagnie, dBillet.de) : embarcadereBrut(compagnie, dBillet.de)) || (trajet && estLieuDEmbarquement(r.lieu_pickup) ? r.lieu_pickup : "");
  // La ligne « Pickup » d'un billet ne s'imprime qu'avec un lieu : le pickup n'est pas forcément compris (Jérémy, 14.12.2026).
  const pickupInclus = lieuRenseigne(r.lieu_pickup);
  // Quand la compagnie vient chercher le client à l'hôtel, pas de comptoir : il doit être prêt dans le hall.
  const checkin = dt.checkin || (estPickupHotel(embarquement) || (!trajet && !embarquement && r.lieu_pickup) ? t("lobby") : consigneDuVoucher(compagnie || partenaireDe(r.partenaire_id), dBillet, regl.destinations_passeport, langue, t));
  const bq = traduit ? bateauEtQuai(p) : L.bateauBrut(p && p.details && p.details.bateau);
  const bateauTexte = dt.bateau || bq.bateau;
  // La capacité du bateau ne s'imprime plus sur le voucher (Jérémy, 13.11.2026) : elle reste dans la fiche de la prestation.
  const horaires = traduit ? horairesTexte(p && p.details && p.details.horaires) : L.heuresDansTexte(L.horairesBruts(p && p.details && p.details.horaires), langue);
  const duree = traduit ? dureeTexte(p && p.details && p.details.duree) : L.dureeBrute(p && p.details && p.details.duree);
  // Le programme ne s'imprime que s'il a été saisi : le groupe de la base (« Cours de cuisine ») n'apprend rien au client.
  const programme = dt.programme || "";
  const devise = deviseDe(res && res.devise, regl.devise, contexteOrg().devise);
  const nomClient = [client.prenom, client.nom].filter(Boolean).join(" ");
  // L'hébergement du client : saisi sur la réservation, sinon la fiche client ; jamais le lieu de pickup (hebergementVoucher).
  // Fiche partagée par une autre entreprise (ZTP sur un service de Secret ou de Taxi, PR 234) : son adresse est postale, jamais un hôtel.
  // L'entreprise du service : celle de la réservation, sinon du dossier, sinon l'entreprise ouverte.
  const { hotel, chambre } = hebergementVoucher(client, { ...r, entite_id: r.entite_id || d.entite_id || etat.entiteId });
  // Le paiement de CE service : un acompte versé pour un service payé sur place est imprimé avec le reste à payer (paiementDuService).
  // L'aperçu des réglages (contexte.reservations absent, réservation sans dossier) ne lit que le résumé donné.
  const pay = paiementDuService(r, { resume: res });
  const statut = pay.statut;
  const parcAuto = traduit ? fraisDeParc(p) : fraisDeParcLangue(p, langue);
  const parc = dt.parc === "aucun" ? { inclus: null, texte: "" } : dt.parc === "inclus" ? { inclus: true, texte: dt.parc_texte || "" } : dt.parc === "non" ? { inclus: false, texte: dt.parc_texte || parcAuto.texte } : { ...parcAuto, texte: dt.parc_texte || parcAuto.texte };
  // Frais de parc non inclus : leur montant pour ce groupe et le total à payer le jour même (01.12.2026). Le reste du service imprimé seul
  // laissait croire que c'était tout ce qu'il restait à payer. Tarif illisible : aucun montant, le total dit « + National Park Fee ».
  const parcChiffre = parc.inclus === false ? detailParcLangue(montantParc(dt.parc_texte || (p && p.details && p.details.parc) || "", r.personnes, devise), dt.parc_texte || (p && p.details && p.details.parc) || "", r.personnes, devise, langue) : null;
  const jour = parc.inclus === false && statutReservation(r.statut) !== "annule" ? aPayerLeJour({ pay, montant: r.montant_vente, parc: parcChiffre }) : null;
  const lignesJour = !jour ? [] : [
    jour.parc !== null ? ligne(t("parc_jour"), `${prix(jour.parc, devise)} (${parcChiffre.detail})`) : null,
    jour.service !== null ? h("p", { class: "v-ligne v-total-jour" }, h("span", { class: "v-cle" }, `${lib("total_jour")}${SEP}`), jour.total !== null ? prix(jour.total, devise) : `${prix(jour.service, devise)} + ${t("parc")}`) : null,
  ];
  const prive = dt.type_tour ? dt.type_tour === "prive" : estPrive(p, r);
  // Un trajet du catalogue vendu à la place : « Shared minivan » d'office (typeTransfert), sauf choix posé sur la réservation.
  const transfert = dt.type_transfert || typeTransfert(p, r, trajet);
  // Ramassage partagé (29.11.2026) : « Pickup Time: around 08:00 », le chauffeur prend d'autres clients en route, si l'entreprise l'a réglé
  // (`voucher.pickup_environ`, lot L7). Un tour privé, un taxi ou un minivan privé gardent l'heure ferme. Même règle que le message sous le
  // voucher (voucher-envoi.mjs).
  // Dans une autre langue que l'anglais, l'heure s'écrit comme sur la Booking confirmation (« 8 h », « 14 h 30 »), « vers » devant une heure approximative.
  const heureLangue = (h) => (langue === "en" || !L.heureEstNette(h) ? h : L.heureBooking(h, langue));
  const partage = dispo.environ ? dispo.environ === "toujours" : pickupEnviron(regl) && ramassagePartage({ type, prestation: p, reservation: r, trajet });
  const heurePickup = langue !== "en" && partage && L.heureEstNette(r.heure_pickup) ? `${t("environ")} ${heureLangue(r.heure_pickup)}` : heureLangue(heureAutour(r.heure_pickup, partage, t("environ")));
  // « Lieu de prise du véhicule » (location) : en anglais et dès que l'agence a personnalisé « lieu_pickup » dans la langue, l'intitulé de l'agence (comme master) ;
  // sinon la phrase de la langue.
  const cleLieuLocation = langue === "en" || t("lieu_pickup") !== TABLES[langue].lieu_pickup ? "lieu_pickup" : "lieu_pickup_location";
  // « Hôtel X, Kantiang, vers 7 h 15 » : en français l'heure approximative a sa virgule (« vers » n'a pas de « à » devant lui).
  const pickupHotelTexte = () => {
    if (!r.heure_pickup) return r.lieu_pickup || "";
    const approx = heurePickup !== heureLangue(r.heure_pickup);
    // En anglais « at around 07:15 » garde le « at » réglable de l'agence (a_heure) ; « a_heure_environ » ne sert qu'aux autres langues.
    const mot = approx && langue !== "en" ? t("a_heure_environ") : t("a_heure");
    return [r.lieu_pickup, [mot, heurePickup].filter(Boolean).join(" ")].filter(Boolean).join(approx && !mot ? ", " : " ");
  };
  const pers = r.personnes || {};
  const a = Number(pers.adultes) || 0;
  const en_ = Number(pers.enfants) || 0;
  const operateur = lc(compagnie ? compagnie.nom : nomPartenaire(r.partenaire_id));
  // Course d'un taxi indépendant vendue sous le logo de Secret (voucher rapide, 18.11.2026) : pas de partenaire, pas de ligne « Operator » vide.
  // Sans partenaire ni compagnie, pas de ligne « Company / Operator » vide (INV-2026-035, 18.11.2026), comme pour un taxi indépendant.
  // La référence du partenaire s'imprime dans Remarks : l'aide du champ le dit (audit n° 61).
  const remarques = [dt.remarques, r.reference_partenaire ? `${t("ref_operateur")} ${r.reference_partenaire}` : ""].filter(Boolean).join(" · ");
  const dropOff = lc(dt.drop_off || dropOffDepuisLibelle(r, p, trajet));
  // Un transfert « Pakbara Pier → Hat Yai Airport » part du quai, pas de l'hôtel du client.
  // Tarifs par zone (case de la fiche du partenaire) : pas de départ fixe, le pickup et le drop-off se remplissent à la main.
  const tarifZone = estTarifZone(p, (pLive && partenaireDe(pLive.partenaire_id)) || compagnie || partenaireDe(r.partenaire_id));
  // Retour au point de départ : jamais le premier bout d'un libellé « A → B » (un aéroport où le client ne sera pas), sinon l'hôtel du client.
  const pickupTransfert = r.lieu_pickup || (estRetourDepart(r) ? hotel : lc(pickupDepuisLibelle(r, p, trajet)) || (tarifZone ? "" : hotel));
  // Un trajet du catalogue : son heure de départ s'imprime sur une ligne à part (« Departure Time »), jamais à la place de l'heure de
  // pickup (contre-relecture de la PR 337 : INV-2026-047 partait à 08:00 avec un pickup à 07:15). Sans heure saisie, « Pickup Time » reste
  // vide et la fiche le signale. Minivan partagé : aucune ligne de départ, deux heures sur le voucher perdaient le client (13.12.2026).
  const departTrajet = r.trajet_id && trajet && trajet.depart && transfert !== "partage" ? trajet.depart : "";
  // Retour au point de départ (16.11.2026) : « Pickup and return », le programme et la durée à la place du drop-off, jamais « From X to X ».
  const retourDepart = estRetourDepart(r);
  const programmeTrajet = retourDepart ? String(dt.programme_trajet || "").trim() : "";
  const dureeTrajet = retourDepart ? L.dureeCourse(lireDuree(dt.duree_h), langue) : "";
  // Le numéro de vol (21.11.2026) : imprimé seulement s'il est rempli, et pas une seconde fois s'il est déjà écrit dans le pickup ou le
  // drop-off (« Krabi Airport, flight FD3217 »). Jamais déduit des notes internes, plus de ligne vide parce que le libellé parle d'aéroport.
  const volTexte = String(dt.vol || "").trim();
  const avecVol = !!volTexte && !volDejaDans(pickupTransfert, volTexte) && !volDejaDans(retourDepart ? "" : dropOff, volTexte);
  const bagages = dt.bagages || "";
  // Sur les vouchers de Secret, la même lecture que la ligne LUGGAGE de la Booking confirmation : « 3 pieces », « Yes », jamais « yes ».
  const bagagesTexte = L.bagagesLigne(bagages, langue);
  // Une remarque de paiement saisie à la main qui donne un autre montant que l'acompte enregistré ne s'imprime pas : le dossier le signale.
  const remarquesPaiement = remarquePaiementImprimee(dt.remarques_paiement || "", pay, r.montant_vente);
  // Prix par personne : seulement s'il n'y a qu'un tarif connu (audit n° 27), jamais une moyenne.
  // Tarif enfant : celui de la prestation (prix enfant) ou une ancienne prestation enfant séparée, cherchée sur la prestation de la base.
  // Les prix comparés sont ceux de la date du service et du groupe (périodes et paliers).
  const quandVoucher = { date: r.date_service || "", personnes: a + en_ || null };
  const tarifEnfant = en_ > 0 && p && ["pp", "ad"].includes(p.unite) ? prestationEnfant(pLive && pLive.unite === p.unite ? pLive : p, etat.db.prestations, quandVoucher) : null;
  const prixPersonne = prixParPersonneVoucher({ prestation: tarifAu(p, quandVoucher), montant: r.montant_vente, adultes: a, enfants: en_, tarifEnfant });
  const nb = (n) => String(Number(n) || 0);
  // Aucune personne connue (un bateau, un véhicule ou un groupe facturé à la pièce) : les cases restent à remplir, pas de « 0 » ni de nombre inventé.
  const sansPersonnes = a + en_ + (Number(pers.bebes) || 0) === 0;
  const nbp = (n) => (sansPersonnes ? "" : nb(n));
  // Location : jours (saisis par les dates de prise et de retour, sinon la quantité de la facture), catégorie et cylindrée de la prestation, tarif du jour.
  const jours = type === "location" ? nbJoursLocation(r.date_service, dt.retour_date) || Number(dt.jours) || null : null;
  const typeVehicule = type === "location" ? [categorieVehicule(p), moteurTexte(p)].filter(Boolean).join(", ") : "";
  const tarifJour = jours && Number(r.montant_vente) > 0 ? Math.round((Number(r.montant_vente) / jours) * 100) / 100 : null;

  // Les variables des lignes et textes ajoutés dans l'atelier : ce que le voucher dit déjà, et les champs de l'agence. Jamais un net.
  const numero = numeroFige || numeroVoucher(d.ref || "", index);
  const vars = {
    client: nomClient,
    prenom: client.prenom || nomClient,
    date: L.dateLongue(r.date_service, langue),
    heure: heureLangue(r.heure_pickup || ""),
    lieu: r.lieu_pickup || "",
    depose: dropOff,
    personnes: L.passagersTexte(pers, "", dt, langue),
    prestation: titrePrestation,
    partenaire: operateur,
    prix: prix(r.montant_vente, devise),
    reference: numero,
    entreprise: nomSociete,
    whatsapp,
    email,
    adresse,
    licence: v.licence || e.licence || "",
    ...variablesChamps({ reservation: r, dossier: d, client, langue }),
  };

  // VIP Taxi Lanta : la « Booking confirmation » de son modèle, pas les vouchers de Secret.
  // Secret : un transfert payé au chauffeur sans partenaire (taxi indépendant) a sa propre Booking confirmation (18.11.2026).
  if (estBookingSecret(r, type, regl)) return renderBookingSecret({ regl, client, r, paiement: pay, options: extras, pickup: pickupTransfert, dropoff: dropOff, bagages, devise, whatsapp, nomSociete, retour: retourDepart ? { programme: programmeTrajet, duree: dureeTrajet } : null, langue, figes, disposition: dispo, vars });
  if (estTaxi(regl)) return renderBookingConfirmation({ regl, client, r, paiement: pay, options: extras, pickup: pickupTransfert, dropoff: dropOff, bagages, devise, whatsapp, email, adresse, nomSociete, retour: retourDepart ? { programme: programmeTrajet, duree: dureeTrajet } : null, langue, figes, disposition: dispo, vars });

  const cle = (texte) => h("span", { class: "v-cle" }, `${texte}${SEP}`);
  const espace = () => h("span", { class: "v-espace" });
  const passagers = (libelle, avecBebes = false) => ligne(libelle, "", cle(t("adultes")), nbp(a), espace(), cle(t("enfants")), nbp(en_), ...(avecBebes ? [espace(), cle(t("bebes")), nbp(pers.bebes)] : []));
  // Statut du paiement : les trois cases du modèle d'Anaïs ; « Payment Pending » s'ajoute seulement quand c'est le cas (rien reçu, pas payé sur place).
  // Acompte sur un service payé sur place : « Deposit Paid » ET le mode sur place sont cochés (le reste se paie sur place), puis
  // le montant déjà versé et le reste à payer (0 quand tout est payé). Sans acompte imputé à ce service, aucun montant (paiementDuService).
  const statutPaiement = (paye, surPlace) => [
    h("p", { class: "v-ligne" }, cle(lib("statut_paiement")), case_(statut === "paye", paye), " ", case_(statut === "acompte", t("acompte")), " ", case_(statut === "sur_place" || (statut === "acompte" && pay.surPlace), surPlace), ...(statut === "en_attente" ? [" ", case_(true, t("en_attente"))] : [])),
    pay.verse !== null && pay.verse !== undefined ? ligne(t("montant_verse"), prix(pay.verse, devise)) : null,
    pay.reste !== null && pay.reste !== undefined ? ligne(t("reste_sur_place"), prix(pay.reste, devise)) : null,
  ];

  // Chaque ligne a son identifiant (atelier-calc.mjs) : l'atelier la masque, la déplace ou la renomme.
  const champsAgence = ["champs", lignesChampsVoucher(dt.champs_voucher).map(([l, x]) => ligne(l, x))];
  const options = ["options", estMasque(dispo, "options") ? null : ligneSi(lib("options"), extras)];
  const operateurL = ["operateur", ligneSi(lib("operateur"), operateur)];
  const remarquesL = ["remarques", ligneSi(lib("remarques"), remarques)];
  const reservation =
    type === "billet"
      ? [["route", ligne(lib("route"), [dBillet.de, dBillet.vers].some(Boolean) ? `${dBillet.de} → ${dBillet.vers}` : "")], options, ["date_trajet", ligne(lib("date_trajet"), L.dateLongue(r.date_service, langue))], ["heure_depart", ligne(lib("heure_depart"), heureLangue(dBillet.depart), ...(estMasque(dispo, "heure_arrivee") ? [] : cleEnLigne(lib("heure_arrivee"), heureLangue(dBillet.arrivee))))], ["bateau", ligneSi(lib("bateau"), dBillet.mode)], ["compagnie", ligneSi(lib("compagnie"), operateur)], ["embarcadere", ligneSi(lib("embarcadere"), embarquement)], ["pickup_hotel", pickupInclus ? ligne(lib("pickup_hotel"), pickupHotelTexte()) : null], ["passagers", passagers(lib("passagers"), Number(pers.bebes) > 0 || sansPersonnes)], ["bagages", ligneSi(lib("bagages"), bagagesTexte)], remarquesL, champsAgence]
      : type === "bateau"
      ? [["nom_tour", ligne(lib("nom_tour"), titrePrestation)], options, ["date", ligne(lib("date"), L.dateLongue(r.date_service, langue))], ["horaires", horaires ? ligne(lib("horaires"), horaires) : null], ["bateau", bateauTexte ? ligne(lib("bateau"), bateauTexte) : null], ["quai", bq.quai ? ligne(lib("quai"), bq.quai) : null], ["heure_pickup", ligne(lib("heure_pickup"), heurePickup)], ["lieu_pickup", ligne(lib("lieu_pickup"), r.lieu_pickup || hotel)], ["passagers", passagers(lib("passagers"))], ["type_tour", h("p", { class: "v-ligne" }, cle(lib("type_tour")), case_(!prive, t("join")), " ", case_(prive, t("prive")))], operateurL, remarquesL, champsAgence]
      : type === "transfert"
        ? [["date", ligne(lib("date"), L.dateLongue(r.date_service, langue))], options, ["heure_pickup", ligne(lib("heure_pickup"), heurePickup)], ["heure_depart", ligneSi(lib("heure_depart"), heureLangue(departTrajet))], ["lieu_pickup", retourDepart ? ligne(t("pickup_retour"), pickupTransfert) : ligne(lib("lieu_pickup"), pickupTransfert)], ["drop_off", retourDepart ? ligne(t("programme_trajet"), programmeTrajet) : ligne(lib("drop_off"), dropOff)], ["duree", retourDepart ? ligneSi(lib("duree"), dureeTrajet) : null], ["vol", avecVol ? ligne(lib("vol"), volTexte) : null], ["passagers", ligne(lib("passagers"), "", cle(t("adultes")), nbp(a), espace(), cle(t("enfants")), nbp(en_), L.siegesVoucher(dt, langue), ...(estMasque(dispo, "bagages") ? [] : cleEnLigne(lib("bagages"), bagagesTexte)))], ["type_transfert", h("p", { class: "v-ligne" }, cle(lib("type_transfert")), ...[["taxi", t("taxi_prive")], ["minivan", t("minivan_prive")], ["partage", t("minivan_partage")]].flatMap(([k, l]) => [case_(transfert === k, l), " "]))], operateurL, remarquesL, champsAgence]
        : type === "location"
          ? [["vehicule", ligne(lib("vehicule"), titrePrestation)], options, ["type_moteur", typeVehicule ? ligne(lib("type_moteur"), typeVehicule) : null], ["prise", ligne(lib("prise"), [L.dateLongue(r.date_service, langue), heureLangue(r.heure_pickup)].filter(Boolean).join(", "))], ["lieu_pickup", ligne(lib("lieu_pickup", cleLieuLocation), r.lieu_pickup || hotel)], ["retour", ligne(lib("retour"), [L.dateLongue(dt.retour_date, langue), heureLangue(dt.retour_heure)].filter(Boolean).join(", "))], ["lieu_retour", ligne(lib("lieu_retour"), dt.retour_lieu || r.lieu_pickup || hotel)], ["duree_location", jours ? ligne(lib("duree_location"), `${jours} ${jours > 1 ? t("jours") : t("jour")}`) : null], ["conducteur", ligne(lib("conducteur"), nomClient)], ["permis", ligneSi(lib("permis"), dt.permis)], ["equipement", ligneSi(lib("equipement"), dt.equipement)], operateurL, remarquesL, champsAgence]
          : [["activite", ligne(lib("activite"), titrePrestation)], options, ["programme", programme ? ligne(lib("programme"), programme) : null], ["date_heure", ligne(lib("date_heure"), [L.dateLongue(r.date_service, langue), heureLangue(dt.heure_service) || horaires].filter(Boolean).join(", "))], ["duree", duree ? ligne(lib("duree"), duree) : null], ["heure_pickup", ligneSi(lib("heure_pickup"), heurePickup)], ["lieu_pickup", ligneSi(lib("lieu_pickup"), r.lieu_pickup || hotel)], ["passagers", passagers(lib("passagers", "invites"))], operateurL, remarquesL, champsAgence];

  const total = (cleTexte = "prix_total") => ["prix_total", ligne(lib("prix_total", cleTexte), prix(r.montant_vente, devise))];
  const statutL = (paye, surPlace) => ["statut_paiement", statutPaiement(paye, surPlace)];
  const remarquesP = ["remarques_paiement", ligneSi(t("remarques"), remarquesPaiement)];
  const jourL = ["total_jour", lignesJour.filter(Boolean)];
  const paiement =
    type === "billet"
      ? [total(), statutL(t("paye"), t("sur_place_billet")), remarquesP]
      : type === "bateau"
      ? [total(), ["parc", parc.inclus === null || parc.inclus === undefined ? null : h("p", { class: "v-ligne" }, cle(lib("parc")), case_(parc.inclus === true, t("parc_inclus")), " ", case_(parc.inclus === false, t("parc_non_inclus")), parc.inclus === false && parc.texte ? `${SEP}${parc.texte}` : "")], statutL(t("paye"), t("sur_place_bateau")), jourL, remarquesP]
      : type === "transfert"
        ? [total(), statutL(t("paye"), t("sur_place_transfert")), remarquesP]
        : type === "location"
          ? [["tarif_jour", tarifJour ? ligne(lib("tarif_jour"), prix(tarifJour, devise)) : null], total(), ["caution", ligneSi(lib("caution"), dt.caution)], statutL(t("paye"), t("sur_place_activite")), remarquesP]
          : [["prix_personne", prixPersonne !== null ? ligne(lib("prix_personne"), prix(prixPersonne, devise)) : null], total("montant_total"), statutL(t("paye_tout"), t("sur_place_activite")), remarquesP];

  const merci = remplirGabarit((type === "transfert" || type === "billet" ? fin.merci_transfert : fin.merci) || TABLES.en.merci, { entreprise: nomSociete });
  const enLignes = (texte) => texte.split("\n").flatMap((l, i) => (i ? [h("br"), l] : [l]));
  const composer = (section, paires, classe = "v-ligne") => composerSection(dispo, section, paires, { vars, langue, ligne, classe });
  const corpsClient = composer("client", [["nom_client", ligne(lib("nom_client"), nomClient)], ["telephone", ligneSi(lib("telephone"), client.telephone)], ["hotel", type === "transfert" || type === "billet" ? null : (rempli(hotel) || rempli(chambre)) ? ligne(lib("hotel"), hotel, ...(estMasque(dispo, "chambre") ? [] : cleEnLigne(lib("chambre"), chambre))) : null]]);
  const corpsReservation = composer("reservation", reservation);
  const corpsPaiement = composer("paiement", paiement);
  const corpsFin = composer("fin", [
    ["note", type === "transfert" && fin.note_transfert ? h("p", { class: "v-note" }, ...enLignes(fin.note_transfert)) : null],
    ["checkin", type === "billet" && checkin ? h("p", { class: "v-note" }, h("strong", null, `${lib("checkin")}${SEP}`), checkin) : null],
    ["conditions", type === "location" && dt.conditions ? h("p", { class: "v-note" }, h("strong", null, `${lib("conditions", "conditions_location")}${SEP}`), dt.conditions) : null],
    ["merci", h("p", { class: "v-merci" }, ...enLignes(merci))],
  ], "v-note");
  const section = (titre, corps) => (corps.length ? h("section", null, h("h2", null, t(titre)), ...corps) : null);
  return h(
    "div",
    { class: "voucher" },
    h("div", { class: "v-tete" }, h("span", null, `${t("numero")}${SEP}${numero}`), montre("date_emission", h("span", null, `${lib("date_emission")}${SEP}${langue === "en" ? formatDate(aujourdhui()) : L.dateLongue(aujourdhui(), langue)}`))),
    h(
      "div",
      { class: "v-entete" },
      regl.apparence.logo ? h("img", { class: "v-logo", src: regl.apparence.logo, alt: "" }) : null,
      h("div", { class: "v-societe" }, h("p", { class: "v-nom" }, nomSociete), sousTitre ? h("p", { class: "v-par" }, sousTitre) : null, adresse ? montre("adresse", h("p", null, adresse)) : null, v.licence || e.licence ? montre("licence", h("p", null, `${lib("licence")}${SEP}${v.licence || e.licence}`)) : null, whatsapp ? montre("whatsapp", h("p", null, `${lib("whatsapp")}${SEP}${whatsapp}`)) : null, email ? montre("email", h("p", null, `${lib("email")}${SEP}${email}`)) : null)
    ),
    h("h1", { class: "v-titre" }, t(`titre_${type}`)),
    section("rubrique_client", corpsClient),
    section("rubrique_reservation", corpsReservation),
    section("rubrique_paiement", corpsPaiement),
    ...corpsFin
  );
}

export function imprimerVoucher(x, { textesAJour = false } = {}) {
  const d = etat.db.dossiers.find((y) => y.id === x.reservation.dossier_id) || {};
  const client = etat.db.clients.find((c) => c.id === d.client_id) || {};
  const t = textesVoucher(reglages(), langueDeLaReservation(x.reservation));
  imprimer(ajusterHorsEcran(renderVoucher(x, textesAJour ? { textesAJour: true } : {})), `${estBookingConfirmation(x.reservation, x.type, reglages()) ? t("fichier_booking") : t("fichier_voucher")} ${x.numero || numeroVoucher(d.ref || "", x.index)} - ${(client.nom || "client").split(/\s+/)[0]}`);
}

export function imprimerTousLesVouchers(dossierId) {
  const liste = vouchersDuDossier(dossierId);
  const d = etat.db.dossiers.find((y) => y.id === dossierId) || {};
  if (!liste.length) return;
  const t = textesVoucher(reglages(), langueDeLaReservation(liste[0].reservation));
  // D20 : le PDF du dossier ne part pas si l'un des vouchers n'a pas de lieu de pickup : la phrase dit lesquels (voucher-envoi-blocage.mjs, chargé à la demande).
  import("./voucher-envoi-blocage.mjs").then((m) => {
    const dit = m.freresBloques(liste, etat.db.clients.find((c) => c.id === d.client_id) || {});
    if (dit) return toast(dit, true);
    imprimer(ajusterHorsEcran(h("div", { class: "vouchers" }, liste.map((x) => renderVoucher(x)))), `${estTaxi(reglages()) ? t("fichier_bookings") : t("fichier_vouchers")} ${d.ref || ""}`);
  }, (err) => toast(err.message, true));
}

// Voucher d'exemple pour l'aperçu des réglages : il suit les champs en cours de modification.
// La langue de l'aperçu : celle que l'onglet Vouchers des réglages est en train de modifier (reglages-vouchers.mjs).
let langueApercu = "en";
export const definirLangueApercu = (code) => (langueApercu = code);
// Les exemples d'une autre langue que l'anglais viennent de sa table de formats (voucher-mots.mjs) : des textes de l'aperçu seulement.
export function voucherExemple(reglagesEnCours, type = "bateau", langue = langueApercu) {
  const x = motsDe(langue).exemple || voucherExempleDonnees(organisationActiveId());
  const r = { libelle: type === "billet" ? x.billet : type === "transfert" ? x.transfert : type === "location" ? x.location : type === "activite" ? x.activite : x.bateau, date_service: "2026-12-10", heure_pickup: "08:00", lieu_pickup: x.hotel, personnes: { adultes: 2, enfants: 1, bebes: 0 }, statut: "confirme", reference_partenaire: "", montant_vente: 3600, notes: "", details: type === "transfert" ? { drop_off: x.hotel, vol: x.vol, bagages: x.bagages3 || "3 suitcases" } : type === "billet" ? { embarquement: x.embarquement, bagages: x.bagages2 || "2 suitcases" } : {} };
  if (type === "location") Object.assign(r, { montant_vente: 750, details: { retour_date: "2026-12-13", retour_heure: "10:00", retour_lieu: x.hotel } });
  if (type === "billet") Object.assign(r, { heure_pickup: "09:30", lieu_pickup: x.hotel, trajet_id: "exemple" });
  return renderVoucher({ reservation: r, prestation: type === "bateau" ? { famille: "excursion", groupe: "Join tour", details: { parc: x.parc, bateau: x.typeBateau } } : type === "location" ? { famille: "location", groupe: "Scooters", libelle: x.location, unite: "day", details: { moteur: "125 cc" } } : null, type, index: 1 }, { reglages: reglagesEnCours, langue, trajet: type === "billet" ? { de: x.de, vers: x.vers, depart: "10:30", arrivee: "13:30", mode: x.mode || "Speedboat" } : null, dossier: { ref: "INV-2026-001" }, client: { prenom: "Jane", nom: "Example", telephone: "+44 7000 000000", adresse: "Hotel Example, Room 12" }, resume: { total: 3600, recu: 3600 } });
}
