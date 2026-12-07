// Point du soir (22.11.2026), refait en V12 (02.12.2026) : une soirée se règle en un contrôle et un envoi.
// Section de l'accueil de 17h à 6h et écran #/soir. Logique pure dans point-soir-calc.mjs.
// Une ligne par client du lendemain avec ses envois (rappel, voucher) et leur état. Ce qui est sûr est coché, ce qui a un doute ne l'est pas.
// Un écran de relecture montre ensemble destinataires, numéros et textes ; un seul bouton envoie ce qui est coché :
//   - avec l'option WhatsApp (fenêtre de 24 h ouverte) : envoi groupé, progression, reprise sur échec, clé d'envoi unique par envoi ;
//   - sans l'option (ou fenêtre fermée) : file guidée, un client à la fois, WhatsApp s'ouvre avec le message prêt (image à joindre par le partage).
// Rien ne part sans la relecture. Aucun message vers le prestataire. Chaque entreprise garde ses éléments (etat.db est celle de l'entreprise ouverte).
// Un client ne reçoit jamais deux rappels : la trace details.pickup_annonce est partagée avec le bouton WhatsApp de « Demain » (dashboard).
import { etat, chargerDossier, recharger, modifier, nomClient, peut, reglages, dossiersAnnules, moduleActif, modeTaxi, modeExcursions, entiteActive, partenaireDe, resumeDossier, zoneDeHotel } from "../etat.mjs";
import { h, icone, toast, confirmer, modal } from "../ui.mjs";
import { tr, N_, langueActive, pluriel, dateLongue } from "../i18n.mjs";
// La date dans une phrase : « Préparer demain, jeudi 3 décembre » (le jour ne prend la majuscule qu'en anglais).
const dateEnPhrase = (iso) => { const t = dateLongue(iso); return langueActive() === "fr" ? t.charAt(0).toLowerCase() + t.slice(1) : t; };
import { formatDate, formatMontant, formatSommes } from "../calc.mjs";
import { ajouterJours, personnesTexte, langueClient, variablesMessage, notePasseport, nomFichierVoucher, numeroVoucher, paiementDuService, controlesVoucher, lienWhatsApp } from "../operations-calc.mjs";
import { messagesDefautPour } from "../defauts.mjs";
import { jourLocal, heureLocale, heureMinuteLocale, formatHeure } from "../contexte-org.mjs";
import { ERREURS_ENVOI, envoiIncertain, nomConversation, motifRefusEnvoi, codeEnvoi, aConfirmerEnvoi } from "../whatsapp-calc.mjs";
import { numeroMasque, voucherIncertain, erreurVoucher } from "../whatsapp-voucher-calc.mjs";
import { lienWhatsApp as lienConversation } from "../agent-whatsapp-lecture.mjs";
import { aTraiter } from "../demandes-site-calc.mjs";
import { poserOrigine } from "../fiche-origine.mjs";
import { joursDuPoint, pickupsDuPoint, messagePickup, modeleDuPickup, fenetreDepuis, detailsAvecAnnonce, annonceDe, sansReponse, lieuPickup, pointSoirVisible, nomsInterdits, heureNormalisee, lignesClients, envoisCoches, resumeRelecture, fileGuidee, aEcarter, servicesSansHeure, heureProposee, finDeJournee, divergenceAdultes, numeroClient } from "../point-soir-calc.mjs";
import { resteBloque } from "../agent-calc.mjs";
import { CSS_POINT_SOIR } from "../point-soir-style.mjs";
import { lienDossier } from "./commun.mjs";
import { messagesTypes } from "./messages.mjs";
import { vouchersDuDossier } from "./voucher.mjs";
import { conversationPourVoucher, adminsWhatsApp, noterEnvoiClient } from "./voucher-whatsapp.mjs";
import { estBookingConfirmation } from "../taxi-calc.mjs";
import { imageVoucher, messageClientVoucher, AVERTISSEMENTS } from "./voucher-envoi.mjs";
import { partager, copierImage, copierTexte, enregistrer, moyen } from "./partage.mjs";

// La feuille de style du Point du soir est à part (point-soir-style.mjs) : posée une seule fois avec l'écran.
if (typeof document !== "undefined" && !document.getElementById("css-point-soir")) {
  const style = document.createElement("style");
  style.id = "css-point-soir";
  style.textContent = CSS_POINT_SOIR;
  document.head.append(style);
}

const RAISONS = {
  heure: N_("Heure de pickup à saisir ou illisible : aucun message préparé."),
  lieu: N_("Lieu de pickup à saisir : aucun message préparé."),
  nom_partenaire: N_("Le message contiendrait le nom d'un partenaire : écrivez-le vous-même."),
  modele: N_("Aucun modèle « rappel » pour cette langue dans Messages : aucun message préparé."),
  variables: N_("À compléter sur la réservation avant le message : {liste}."),
  numero: N_("Numéro du client à corriger : il manque l'indicatif du pays (+…)."),
};
const NOMS_VARIABLES = { prestation: N_("le service"), dropoff: N_("la dépose"), date: N_("la date"), prenom: N_("le prénom"), personnes: N_("les personnes"), entreprise: N_("le nom de l'entreprise") };

// La section est-elle à l'accueil maintenant ? De 17h à 6h, à l'heure de l'organisation.
export const pointSoirMaintenant = () => moduleActif("reservations") && pointSoirVisible(heureLocale());

const noms = () => nomsInterdits({ partenaires: etat.brut.partenaires, conversations: etat.brut.whatsapp_conversations });
const whatsappEcrit = () => !!etat.brut && etat.brut.whatsapp_disponible === true && adminsWhatsApp().includes(etat.entiteId);
const heureCourte = (iso) => formatHeure(iso);
const entreprise = () => ({ nom: reglages().emetteur.nom || entiteActive().nom, telephone: reglages().emetteur.telephone || "", lien_avis: (reglages().emetteur.lien_avis || "").trim(), devise: reglages().devise || "" });
const courante = (r) => etat.db.reservations.find((x) => x.id === r.id) || r;

// ---- Trace d'un rappel (partagée avec « Demain ») ---------------------------------------------------------------------------------------
// Une trace qui n'a pas pu être écrite reste connue de cet appareil jusqu'au rechargement : le bouton ne se rallume pas pour autant.
const tracesLocales = new Map();
export const annonceCourante = (r) => annonceDe(courante(r)) || tracesLocales.get(r.id) || null;

// Écrit la trace ; si l'écriture échoue, la garde en « incertain » sur cet appareil. Rend true si elle est en base.
export async function noterAnnonce(r, par) {
  const le = new Date().toISOString();
  if (peut("dossiers.ecrire")) {
    try {
      await modifier("reservations", r.id, { details: detailsAvecAnnonce(courante(r).details, { le, par }) });
      tracesLocales.delete(r.id);
      return true;
    } catch (err) {
      toast(tr("Trace de l'envoi non enregistrée : {message}", { message: err.message }), true);
    }
  }
  tracesLocales.set(r.id, { le, par: par === "lien" ? "lien" : "incertain" });
  return false;
}

// Voucher au résultat inconnu : la trace reste sur la réservation (comme pickup_annonce), jamais seulement en mémoire (R449-29).
async function noterVoucherIncertain(r) {
  S.incertains.add(r.id);
  if (!peut("dossiers.ecrire")) return;
  try {
    await modifier("reservations", r.id, { details: { ...(courante(r).details || {}), voucher_incertain: { le: new Date().toISOString() } } });
  } catch {
    // la trace locale (S.incertains) tient jusqu'au rechargement
  }
}
async function effacerVoucherIncertain(r) {
  S.incertains.delete(r.id);
  const d = courante(r).details || {};
  if (!d.voucher_incertain || !peut("dossiers.ecrire")) return;
  const details = { ...d };
  delete details.voucher_incertain;
  try {
    await modifier("reservations", r.id, { details });
  } catch {
    // sans conséquence : l'envoi noté fait passer le voucher à « envoyé »
  }
}

// Remet la trace d'avant (ou l'efface) quand la personne dit « Non, pas envoyé » après avoir ouvert WhatsApp.
async function retablirAnnonce(r, avant) {
  tracesLocales.delete(r.id);
  if (!peut("dossiers.ecrire")) return;
  const details = { ...(courante(r).details || {}) };
  if (avant) details.pickup_annonce = avant;
  else delete details.pickup_annonce;
  try {
    await modifier("reservations", r.id, { details });
  } catch (err) {
    toast(tr("Trace de l'envoi non enregistrée : {message}", { message: err.message }), true);
  }
}

const MOTS_ANNONCE = {
  direct: N_("Message envoyé à {heure}"),
  lien: N_("WhatsApp ouvert à {heure}"),
  incertain: N_("Peut-être parti à {heure} : vérifiez dans WhatsApp"),
};
// Avant un nouvel envoi quand une trace existe (bouton WhatsApp de « Demain ») : jamais deux rappels sans le vouloir.
export async function confirmerNouvelEnvoi(r) {
  const a = annonceCourante(r);
  if (!a) return true;
  const texte = a.par === "incertain" ? tr("Le rappel est peut-être déjà parti à {heure}. Vérifiez dans WhatsApp : l'envoyer quand même ?", { heure: heureCourte(a.le) }) : a.par === "direct" ? tr("Le rappel est déjà parti à {heure}. L'envoyer de nouveau ?", { heure: heureCourte(a.le) }) : tr("WhatsApp a déjà été ouvert pour ce rappel à {heure}. L'envoyer quand même ?", { heure: heureCourte(a.le) });
  return confirmer(texte, tr("Envoyer quand même"));
}

// ---- Données de l'écran -------------------------------------------------------------------------------------------------------------------
// L'état de l'écran vit tant que la page reste ouverte : les cases décochées à la main, les renvois demandés, les fenêtres de 24 h lues.
// `retouches` : les rappels corrigés avant l'envoi, par clé d'envoi (elle dépend du texte préparé : s'il change, la retouche ne revient pas).
const S = { plusOuvert: new Map(), focus: null, choix: new Map(), renvois: new Map(), fenetres: new Map(), vides: new Set(), incertains: new Set(), retouches: new Map(), occupe: false };
const dossierDe = (r) => etat.db.dossiers.find((x) => x.id === r.dossier_id) || null;
const clientDe = (d) => (d && etat.db.clients.find((x) => x.id === d.client_id)) || null;
// Les lignes du seul document de référence du dossier (la facture la plus récente ; ni devis ni facture locale), et seulement quand aucune autre
// réservation du dossier ne se sert de la même ligne : sinon pas de comparaison, donc pas de fausse alerte.
const lignesDoc = (r) => {
  if (!r.dossier_id) return [];
  const docs = (etat.db.documents || []).filter((x) => x.dossier_id === r.dossier_id && x.type === "facture").sort((a, b) => String(b.date_emission || b.created_at || "").localeCompare(String(a.date_emission || a.created_at || "")));
  const lignes = (docs[0] && docs[0].contenu && docs[0].contenu.lignes) || [];
  const mes = new Set([r.ligne_id, ...(((r.details || {}).lignes_ids) || [])].filter(Boolean));
  const partagee = etat.db.reservations.some((y) => y.id !== r.id && y.dossier_id === r.dossier_id && y.statut !== "annule" && [y.ligne_id, ...(((y.details || {}).lignes_ids) || [])].some((id) => id && mes.has(id)));
  return partagee ? [] : lignes;
};
const modeEntreprise = () => reglages().fonctionnement || "";

// Le message d'un pickup (texte, ou raison pour laquelle il n'y en a pas), comme avant la V12.
function messageDe(r, { langue, mode, demain }) {
  const d = dossierDe(r);
  const c = clientDe(d);
  const partenaire = partenaireDe(r.partenaire_id) || {};
  const vars = variablesMessage({ reservation: r, client: c || {}, dossier: d || {}, partenaire, entreprise: entreprise(), langue });
  const modele = modeleDuPickup({ stockes: messagesTypes(), defauts: messagesDefautPour(reglages()).filter((m) => langue !== "en" || m.langue !== "fr"), langue, mode, jour: r.date_service, demain });
  const m = messagePickup({ reservation: r, client: c || {}, mode, langue, modele, vars, noms: noms() });
  const trajet = r.trajet_id ? (etat.db.trajets || []).find((t) => t.id === r.trajet_id) : null;
  const suite = m.texte && langue === "en" ? notePasseport({ de: trajet && trajet.de, vers: trajet && trajet.vers, libelle: r.libelle, partenaire, destinations: reglages().destinations_passeport }) : "";
  const texte = m.texte ? `${m.texte}${suite ? `\n\n${suite}` : ""}` : null;
  const raison = m.raison === "variables" ? tr(RAISONS.variables, { liste: (m.manque || []).map((k) => (NOMS_VARIABLES[k] ? tr(NOMS_VARIABLES[k]) : k)).join(", ") }) : tr(RAISONS[m.raison] || RAISONS.heure);
  return { texte, raison, code: m.raison || null, manque: m.manque || [], lieu: lieuPickup(r, c || {}, mode) };
}

// Les fenêtres de 24 h des conversations de la soirée : une seule ligne lue par conversation (le dernier message du client).
async function lireFenetres(conversations) {
  await Promise.all(
    [...new Set(conversations.map((c) => c.id))].filter((id) => !S.fenetres.has(id)).map((id) =>
      etat.store.whatsappDernierEntrant(id).then(
        (dernier) => S.fenetres.set(id, fenetreDepuis(dernier).ouverte),
        () => S.fenetres.set(id, false)
      )
    )
  );
}

// Les documents et les paiements d'un dossier ne se chargent qu'à son ouverture (etat.chargerDossier) : le point du soir en a besoin pour
// comparer les adultes (lignes du dossier) et pour la fin de journée (versé sur chaque service). Une seule fois par dossier et par ouverture.
async function chargerLesDossiers(ids) {
  // Un dossier est chargé quand on retrouve ses documents ou ses paiements : recharger() et la synchronisation ordinaire les vident (R449-21),
  // une liste tenue en mémoire mentirait. `S.vides` : les dossiers chargés qui n'ont vraiment ni document ni paiement, oubliés à chaque rechargement.
  const charge = (id) => (etat.db.documents || []).some((d) => d.dossier_id === id) || (etat.db.paiements || []).some((p) => p.dossier_id === id) || S.vides.has(id);
  const aCharger = [...new Set(ids)].filter((id) => id && !charge(id));
  // En parallèle : trente clients ne font pas trente allers-retours l'un après l'autre.
  await Promise.all(
    aCharger.map(async (id) => {
      try {
        await chargerDossier(id);
        if (!charge(id)) S.vides.add(id);
      } catch {
        // le dossier reste non chargé : l'alerte d'adultes et la fin de journée ne se calculent pas pour lui, sans fausse alerte
      }
    })
  );
}

// Les entrées de lignesClients : les services du lendemain (rappels) et ceux du lendemain et du surlendemain (vouchers), hors annulés.
function collecter(jours, demain) {
  const ajd = jourLocal();
  const maintenant = heureMinuteLocale();
  const ecartes = dossiersAnnules();
  const prestationDe = (id) => etat.db.prestations.find((p) => p.id === id) || null;
  const picks = pickupsDuPoint(etat.db.reservations, jours, { ecartes, prestationDe, ajd, minuteMaintenant: Number(maintenant.slice(0, 2)) * 60 + Number(maintenant.slice(3, 5)) });
  const apres = ajouterJours(demain, 1);
  const voulus = [...jours, apres];
  const dossiers = [...new Set(etat.db.reservations.filter((r) => voulus.includes(r.date_service)).map((r) => r.dossier_id))];
  // Sans le droit de lire les dossiers, pas de voucher (comme le bouton d'avant la V12).
  const vouchers = new Map((peut("dossiers.lire") ? dossiers : []).flatMap((id) => vouchersDuDossier(id)).filter((x) => x.reservation.statut !== "annule" && voulus.includes(x.reservation.date_service) && !ecartes.has(x.reservation.dossier_id)).map((x) => [x.reservation.id, x]));
  const ids = new Set([...picks.map((r) => r.id), ...vouchers.keys()]);
  const options = { langue: langueClient(reglages()), mode: modeEntreprise(), demain };
  const ecrit = whatsappEcrit();
  const rappels = new Set(picks.map((r) => r.id));
  const reservations = [...picks, ...[...vouchers.values()].map((x) => x.reservation).filter((r) => !rappels.has(r.id))].filter((r) => ids.has(r.id));
  return reservations.map((r) => {
    const d = dossierDe(r);
    const c = clientDe(d);
    const x = vouchers.get(r.id) || null;
    const conversation = ecrit ? conversationPourVoucher({ reservation: r }) : null;
    const msg = rappels.has(r.id) ? messageDe(r, options) : null;
    const div = x ? divergenceAdultes(r, lignesDoc(r)) : null;
    return {
      reservation: r,
      dossier_id: r.dossier_id,
      client_id: d && d.client_id,
      nom: c ? nomClient(c) : r.libelle,
      telephone: (c && c.telephone) || "",
      rappel: msg ? { texte: msg.texte, raison: msg.raison, manque: msg.manque } : null,
      annonce: msg ? annonceCourante(r) : null,
      voucher: x,
      booking: x ? estBookingConfirmation(r, x.type, reglages()) : false,
      conversation,
      fenetreOuverte: !!conversation && S.fenetres.get(conversation.id) === true,
      ecrit,
      controles: x ? controlesDe(r, c, x) : [],
      adultes: div,
      voucherIncertain: !!x && (S.incertains.has(r.id) || !!(r.details && r.details.voucher_incertain)),
      renvois: S.renvois.get(r.id) || {},
      lieu: msg && msg.lieu,
    };
  });
}
const controlesDe = (r, c, x) => controlesVoucher(r, c || {}, x.type || "");

const effacerRenvoi = (x) => {
  const id = x.service.reservation.id;
  const cur = { ...(S.renvois.get(id) || {}) };
  delete cur[x.envoi.genre];
  S.renvois.set(id, cur);
};
const coche = (env) => (S.choix.has(env.cle) ? S.choix.get(env.cle) : env.coche);

// ---- Envoi -----------------------------------------------------------------------------------------------------------------------------
const legendeVoucher = (x) => messageClientVoucher(x.envoi.x);
const imagesPretes = new Map();
const fichierDe = (x) => {
  const cle = `${x.envoi.cle}:${x.service.reservation.updated_at || ""}`;
  if (!imagesPretes.has(cle)) imagesPretes.set(cle, fabriquerFichier(x).catch((err) => (imagesPretes.delete(cle), Promise.reject(err))));
  return imagesPretes.get(cle);
};
const fabriquerFichier = async (x) => {
  const v = x.envoi.x;
  const blob = await imageVoucher(v);
  const dossier = dossierDe(v.reservation);
  const client = clientDe(dossier) || {};
  return new File([blob], nomFichierVoucher(v.numero || numeroVoucher((dossier && dossier.ref) || "", v.index), nomClient(client), { taxi: estBookingConfirmation(v.reservation, v.type, reglages()) }), { type: "image/png" });
};

// Ce qui a changé depuis la relecture, rejoué à chaque envoi et à chaque pas de la file : annulé, ou déjà parti sur un autre téléphone.
const verifierEnvoi = (x) =>
  aEcarter(x, {
    courant: (id) => etat.db.reservations.find((y) => y.id === id) || null,
    annules: dossiersAnnules(),
    traceDe: (id) => annonceCourante({ id }),
    envoiDe: (id) => {
      const r = etat.db.reservations.find((y) => y.id === id);
      const v = r && vouchersDuDossier(r.dossier_id).find((y) => y.reservation.id === id);
      return (v && v.envoi) || null;
    },
  });
const MOTIF_ECART = () => ({ annule: tr("Ce service a été annulé depuis la relecture : rien n'est parti."), deja_parti: tr("Cet envoi est déjà parti : rien n'est reparti."), incertain: tr("Le résultat de cet envoi est inconnu : vérifiez dans WhatsApp, rien n'est reparti.") });

// Les seuls codes qui disent « le fournisseur ou la configuration est en panne, rien n'est parti » : seuls eux ouvrent la sortie « WhatsApp sur cet appareil »
// et arrêtent la tournée. Un refus propre à un client (déjà traité, texte refusé, fenêtre, numéro) n'est jamais pris pour une panne générale.
const PANNES_SURES = new Set(["non_configure", "numero_inconnu", "telnyx_refuse", "non_connecte", "coexistence_inactive"]);
// Une image que le serveur refuse (trop grosse ou trop grande) : la sortie par le téléphone est offerte pour ce voucher, sans arrêter la tournée.
const SORTIES_SANS_ARRET = new Set(["image_trop_grande", "image_trop_grosse"]);

// Un envoi depuis Gestion (WhatsApp intégré). Rend { ok: true } | { ok: false, code, motif?, incertain?, fenetre? }.
// La clé d'envoi (x.envoi.cle) est la même à chaque reprise : un second essai ne range jamais deux messages.
async function envoyerDirect(x, { texte = null, confirmes = null } = {}) {
  const { ligne, service, envoi } = x;
  const r = service.reservation;
  const conversation = ligne.conversation;
  if (envoi.genre === "rappel") {
    const envoye = texte ?? envoi.texte;
    const res = await etat.store.whatsappEnvoyer({ conversation_id: conversation.id, texte: envoye, envoi_id: envoi.cle, ...(confirmes ? { montants_confirmes: confirmes } : {}) });
    if (res && (res.ok || res.demo || res.erreur === "deja_recu")) {
      await noterAnnonce(r, "direct");
      return { ok: true };
    }
    const code = (res && res.erreur) || "inconnu";
    if (code === "fenetre_fermee") return { ok: false, code, fenetre: true };
    if (envoiIncertain(code)) {
      await noterAnnonce(r, "incertain");
      return { ok: false, code, incertain: true, motif: tr(ERREURS_ENVOI.verifier_whatsapp) };
    }
    const motif = motifRefusEnvoi(res, { texte: envoye, nombre: (n) => n.toLocaleString(langueActive() === "en" ? "en-GB" : "fr-FR") });
    return { ok: false, code, motif: motif ? tr(motif.texte, motif.vars) : tr(ERREURS_ENVOI[codeEnvoi(code, res && res.a_retirer)] || ERREURS_ENVOI.base), confirmer: motif && motif.confirmer, editable: code === "contenu_interne" || code === "montant_a_confirmer" };
  }
  const fichier = await fichierDe(x);
  const res = await etat.store.whatsappEnvoyerVoucher({ conversation_id: conversation.id, reservation_id: r.id, essai_id: envoi.cle, legende: legendeVoucher(x), numero_confirme: "", montants_confirmes: confirmes || [], fichier });
  if (res && (res.ok || res.demo)) {
    await noterEnvoiClient(r);
    await effacerVoucherIncertain(r);
    return { ok: true };
  }
  const code = (res && res.erreur) || "inconnu";
  if (code === "fenetre_fermee") return { ok: false, code, fenetre: true };
  if (voucherIncertain(code)) {
    // Résultat inconnu : le voucher est peut-être parti. Il reste « incertain » dans la liste (jamais « Prêt ») jusqu'à « Renvoyer quand même ».
    await noterVoucherIncertain(r);
    return { ok: false, code, incertain: true, motif: tr(erreurVoucher(code)) };
  }
  // Un prix de vente qui est aussi le net d'un autre service : « Envoyer quand même » pour cette légende telle quelle (le serveur la revérifie).
  const question = aConfirmerEnvoi(res, legendeVoucher(x));
  if (question) return { ok: false, code, motif: tr(question.texte, question.vars), confirmer: question.renvoi };
  return { ok: false, code, motif: tr(erreurVoucher(code, { aVerifier: !!(res && res.a_verifier) })) };
}

// ---- Écran de relecture et d'envoi -------------------------------------------------------------------------------------------------------
const nbClients = (c) => pluriel(c, N_("{n} client"), N_("{n} clients"));
// Chez Taxi (et pour un transfert payé au chauffeur chez Secret), le document s'appelle « Booking confirmation », pas « voucher ».
const nomGenre = (env) => (env.genre === "rappel" ? tr("Rappel") : env.booking ? tr("Confirmation de réservation") : tr("Voucher"));
const CANAL = () => ({ direct: tr("Depuis Gestion (WhatsApp)"), lien: tr("WhatsApp ouvert sur cet appareil"), partage: tr("Image partagée depuis cet appareil") });

function relecture(lignes, maj) {
  const choisis = envoisCoches(lignes, new Set(lignes.flatMap((l) => l.services.flatMap((s) => [s.rappel, s.voucher])).filter((e) => e && coche(e)).map((e) => e.cle)));
  if (!choisis.length) return;
  const r = resumeRelecture(choisis);
  const etatDe = new Map(choisis.map((x) => [x.envoi.cle, { etat: "attente" }]));
  const corps = h("div", { class: "modal-corps soir-relecture" });
  const lignesDom = new Map();
  let ferme = null;
  let enCours = false;
  let reprise = null;
  const tete = h("p", { class: "soir-relecture-resume" }, r.direct && !r.guides ? pluriel(r.envois, N_("{n} message part depuis Gestion, pour {c}."), N_("{n} messages partent depuis Gestion, pour {c}."), { c: nbClients(r.clients) }) : r.direct ? tr("{n} messages pour {c} : {d} partent depuis Gestion, {g} s'ouvrent dans WhatsApp sur cet appareil.", { n: r.envois, c: nbClients(r.clients), d: r.direct, g: r.guides }) : tr("{n} messages pour {c} : WhatsApp s'ouvre avec chaque message prêt, un client à la fois.", { n: r.envois, c: nbClients(r.clients) }));
  const liste = h("ul", { class: "soir-relecture-liste" });
  const progression = h("p", { class: "aide", role: "status", "aria-live": "polite", hidden: true });
  const aide = h("p", { class: "aide" }, tr("Rien ne part avant ce bouton. Le bouton s'allume quand toutes les images sont prêtes. Pour retirer un envoi, revenez à la liste et décochez-le."));

  const afficherEtat = (x) => {
    const li = lignesDom.get(x.envoi.cle);
    const e = etatDe.get(x.envoi.cle);
    li.dataset.etat = e.etat;
    const zone = li.querySelector(".soir-etat");
    zone.replaceChildren(
      ...[
      e.etat === "ok" ? h("span", { class: "tag tag-ok" }, icone("coche", 14), tr("Parti")) : null,
      e.etat === "attente" ? h("span", { class: "tag" }, tr("À envoyer")) : null,
      e.etat === "cours" ? h("span", { class: "tag" }, tr("Envoi en cours…")) : null,
      e.etat === "guide" ? h("span", { class: "tag" }, tr("Dans la file WhatsApp")) : null,
      e.etat === "echec" || e.etat === "ecarte" || e.etat === "incertain" ? h("span", { class: "tag tag-alerte" }, e.etat === "incertain" ? tr("Peut-être parti") : tr("Pas parti")) : null,
      e.motif ? h("p", { class: "aide soir-motif", role: "alert" }, e.motif) : null,
      e.etat === "echec" && e.editable ? h("p", { class: "aide" }, tr("Le message refusé ne part pas par WhatsApp : modifiez-le d'abord.")) : null
      ].filter(Boolean)
    );
    // Texte refusé par le serveur : modifiable ici, le serveur le revérifie au nouvel essai (même clé d'envoi). « Envoyer quand même » seulement
    // pour le texte refusé tel quel (un prix de vente qui est aussi le net d'un autre service) : dès qu'il change, le bouton disparaît.
    const edition = li.querySelector(".soir-edition");
    if (edition) edition.hidden = !(e.etat === "echec" && e.editable);
    li.querySelector(".soir-confirmer")?.remove();
    if (e.etat === "echec" && e.confirmer && (edition || x.envoi.genre === "voucher")) {
      const encore = h("button", { class: "secondaire petit soir-confirmer", type: "button" }, tr("Envoyer quand même"));
      if (edition) edition.addEventListener("input", () => (encore.hidden = edition.value.trim() !== e.refuse));
      encore.addEventListener("click", async () => {
        if (edition && edition.value.trim() !== e.refuse) return;
        encore.disabled = true;
        const res = await envoyerDirect(x, { texte: e.refuse, confirmes: e.confirmer }).catch((err) => ({ ok: false, motif: err.message }));
        etatDe.set(x.envoi.cle, res.ok ? { etat: "ok" } : { etat: "echec", motif: res.motif, editable: res.editable, confirmer: res.confirmer, refuse: e.refuse });
        afficherEtat(x);
        maj();
      });
      (edition || li.querySelector(".soir-etat")).after(encore);
    }
  };

  // Les images des vouchers se fabriquent l'une après l'autre (pas six rendus en même temps sur un téléphone).
  let chaine = Promise.resolve();
  const vides = new Set(); // rappels vidés pendant la retouche : rien ne part tant qu'il en reste
  let imagesPretes = false;
  let nbImages = 0;
  let faitesImages = 0;
  const progressionImages = h("p", { class: "aide", role: "status" });
  for (const x of choisis) {
    const { ligne, service, envoi } = x;
    const autre = ligne.autreNumero;
    const numero = ligne.numero ? (autre ? ligne.numero : numeroMasque(ligne.numero)) : "";
    if (envoi.genre === "rappel") {
      envoi.prepare ??= envoi.texte;
      envoi.texte = S.retouches.get(envoi.cle) ?? envoi.prepare;
    }
    const texte = envoi.genre === "rappel" ? envoi.texte : legendeVoucher(x);
    const edition = envoi.genre === "rappel" ? h("textarea", { class: "soir-edition", rows: 5, hidden: true, "aria-label": tr("Message à modifier avant l'envoi") }) : null;
    if (edition) edition.value = texte;
    // « Modifier » avant l'envoi (audit du 07.12.2026) : le texte corrigé est celui qui part, par tous les chemins (ils lisent envoi.texte).
    const paragraphe = h("p", { class: "soir-texte-corps", lang: langueClient(reglages()) }, texte);
    const retoucher = edition ? h("button", { class: "lien soir-modifier", type: "button", "aria-expanded": "false", onclick: () => {
      const ouvrir = edition.hidden;
      if (!ouvrir && !videMot.hidden) return void edition.focus();
      edition.hidden = !ouvrir;
      retoucher.setAttribute("aria-expanded", String(ouvrir));
      retoucher.textContent = ouvrir ? tr("Terminer") : tr("Modifier le message");
      paragraphe.parentElement.hidden = ouvrir;
      if (ouvrir) edition.focus();
    } }, tr("Modifier le message")) : null;
    const videMot = edition ? h("p", { class: "erreur-form", role: "alert", hidden: true }) : null;
    if (edition) edition.addEventListener("input", () => {
      const ecrit = edition.value.trim();
      // Le même contrôle que le message préparé : un nom de partenaire ne part pas, même écrit à la main (le lien WhatsApp n'en a aucun autre).
      const motif = !ecrit ? tr("Le message est vide : écrivez-le avant d'envoyer.") : resteBloque(ecrit, { noms: noms() }).length ? tr("Le message cite un partenaire : retirez son nom avant d'envoyer.") : "";
      videMot.hidden = !motif;
      videMot.textContent = motif;
      if (motif) vides.add(envoi.cle);
      else {
        envoi.texte = ecrit;
        paragraphe.textContent = ecrit;
        vides.delete(envoi.cle);
        if (ecrit === envoi.prepare.trim()) S.retouches.delete(envoi.cle);
        else S.retouches.set(envoi.cle, ecrit);
      }
      envoyer.disabled = !!vides.size || !imagesPretes;
    });
    const vignette = envoi.genre === "voucher" ? h("div", { class: "soir-vignette" }, h("p", { class: "aide" }, tr("Préparation de l'image…"))) : null;
    const li = h(
      "li",
      { class: "soir-relecture-ligne" },
      h("div", { class: "soir-relecture-tete" }, h("strong", null, ligne.nom), h("span", { class: "soir-etat" })),
      h("p", { class: "soir-relecture-sous" }, `${nomGenre(envoi)} · ${service.reservation.libelle}`),
      h("p", { class: "soir-relecture-sous" }, `${numero || tr("Sans numéro")} · ${CANAL()[envoi.moyen]}`),
      vignette,
      h("details", { class: "soir-texte", open: true }, h("summary", null, envoi.genre === "rappel" ? tr("Le message") : tr("Le message sous l'image")), paragraphe),
      edition,
      videMot,
      retoucher
    );
    if (vignette) {
      nbImages++;
      chaine = chaine.then(() => (progressionImages.textContent = tr("Préparation des images : {i} sur {n}…", { i: Math.min(++faitesImages, nbImages), n: nbImages }), fichierDe(x))).then(
        (f) => {
          const adresse = URL.createObjectURL(f);
          // Un tap ouvre l'image en grand : heure, lieu et personnes se lisent avant d'envoyer.
          vignette.replaceChildren(h("button", { class: "soir-vignette-bouton", type: "button", "aria-label": tr("Agrandir l'image"), onclick: () => modal(tr("Image du voucher"), h("div", { class: "modal-corps" }, h("img", { class: "soir-image-grande", src: adresse, alt: tr("Image du voucher") })), { large: true, protege: false }) }, h("img", { class: "soir-vignette-img", src: adresse, alt: tr("Image du voucher") })));
        },
        () => vignette.replaceChildren(h("p", { class: "aide" }, tr("L'image n'a pas pu être fabriquée.")))
      );
    }
    lignesDom.set(envoi.cle, li);
    liste.append(li);
  }

  const envoyer = h("button", { class: "principal soir-envoyer", type: "button", disabled: true }, icone("whatsapp", 18), r.direct ? tr("Envoyer {n} messages", { n: r.envois }) : tr("Commencer l'envoi ({n})", { n: r.envois }));
  chaine.then(() => ((imagesPretes = true), (envoyer.disabled = !!vides.size), (progressionImages.textContent = "")));
  const annuler = h("button", { class: "secondaire", type: "button", onclick: () => ferme && ferme() }, tr("Annuler"));
  const barre = h("div", { class: "barre-modal" }, annuler, envoyer);
  corps.append(tete, liste, progressionImages, progression, aide, barre);

  // La file guidée : un client à la fois.
  const lancerFile = async (restants) => {
    const pas = fileGuidee(restants);
    if (!pas.length) return fin();
    corps.replaceChildren();
    await fileClients(corps, pas, { etatDe, fin, maj, fermer: () => ferme && ferme() });
  };
  const fin = () => {
    maj();
    const ok = [...etatDe.values()].filter((e) => e.etat === "ok").length;
    const reste = [...etatDe.values()].filter((e) => e.etat !== "ok").length;
    const partis = [...etatDe.values()].filter((e) => e.etat === "ok" && e.via === "direct").length;
    const ecartes = [...etatDe.values()].filter((e) => e.etat === "ecarte").length;
    corps.replaceChildren(
      h("p", { class: "soir-fin", role: "status" }, !ok && ecartes === etatDe.size ? tr("Rien n'est reparti : ces {n} envois étaient déjà partis ou annulés.", { n: ecartes }) : reste ? tr("{ok} sur {n} envois sont faits. Les {r} autres attendent encore dans la liste.", { ok, n: etatDe.size, r: reste }) : partis === ok ? tr("Tout est parti : {n} messages.", { n: ok }) : tr("{n} messages ouverts ou partagés ({p} partis depuis Gestion). Dans WhatsApp, vérifiez que chacun est bien envoyé.", { n: ok, p: partis })),
      h("div", { class: "barre-modal" }, h("button", { class: "principal", type: "button", onclick: () => ferme && ferme() }, tr("Fermer")))
    );
  };

  async function lancer({ seulementEchecs = false } = {}) {
    if (enCours) return;
    enCours = true;
    S.occupe = true;
    envoyer.disabled = annuler.disabled = true;
    // L'envoi parti, les messages ne se retouchent plus (un texte refusé garde son champ à lui).
    for (const b of liste.querySelectorAll(".soir-modifier")) b.hidden = true;
    for (const p of liste.querySelectorAll(".soir-texte")) p.hidden = false;
    for (const c of liste.querySelectorAll(".soir-edition")) c.hidden = true;
    progression.hidden = false;
    aide.hidden = true;
    // « Renvoyer » vaut pour UNE fois : désarmé dès que l'envoi est lancé (sa clé d'envoi reste celle de cet essai).
    for (const x of choisis) effacerRenvoi(x);
    // L'état vient de la base au moment d'envoyer, pas de l'écran chargé : un service annulé ou un rappel parti ailleurs est vu ici.
    await recharger().catch(() => {});
    S.vides.clear();
    await chargerLesDossiers(choisis.map((x) => x.service.reservation.dossier_id));
    const aFaire = choisis.filter((x) => !seulementEchecs || ["echec", "attente", "cours"].includes(etatDe.get(x.envoi.cle).etat));
    // Ce qui a changé depuis la relecture : un service annulé ou un rappel déjà parti (sur un autre téléphone) est retiré, jamais envoyé.
    const verifies = [];
    for (const x of aFaire) {
      const v = verifierEnvoi(x);
      if (!v.ok) {
        etatDe.set(x.envoi.cle, { etat: "ecarte", motif: MOTIF_ECART()[v.raison] });
        afficherEtat(x);
      } else verifies.push(x);
    }
    const directs = verifies.filter((x) => x.envoi.moyen === "direct");
    let fait = 0;
    let panne = false;
    for (const x of directs) {
      if (panne) {
        etatDe.set(x.envoi.cle, { etat: "echec", pasEssaye: true, motif: tr("Pas essayé : l'envoi depuis Gestion ne fonctionne pas pour le moment.") });
        afficherEtat(x);
        continue;
      }
      progression.textContent = tr("Envoi {i} sur {n}…", { i: fait + 1, n: directs.length });
      etatDe.set(x.envoi.cle, { etat: "cours" });
      afficherEtat(x);
      const edition = lignesDom.get(x.envoi.cle).querySelector(".soir-edition");
      const res = await envoyerDirect(x, { texte: edition && !edition.hidden ? edition.value.trim() : null }).catch((err) => ({ ok: false, code: "inconnu", motif: err.message }));
      if (res.ok) (etatDe.set(x.envoi.cle, { etat: "ok", via: "direct" }));
      else if (res.fenetre) etatDe.set(x.envoi.cle, { etat: "guide" });
      else etatDe.set(x.envoi.cle, { etat: res.incertain ? "incertain" : "echec", motif: res.motif, editable: res.editable, confirmer: res.confirmer, refuse: res.editable ? (edition && !edition.hidden ? edition.value.trim() : x.envoi.texte) : null, code: res.code });
      // Le fournisseur refuse ou ne répond pas : inutile d'insister sur les autres, la sortie « WhatsApp sur cet appareil » est offerte aussitôt.
      if (!res.ok && PANNES_SURES.has(res.code)) panne = true;
      afficherEtat(x);
      fait++;
    }
    progression.hidden = true;
    enCours = false;
    S.occupe = false;
    maj();
    const guides = verifies.filter((x) => (x.envoi.moyen !== "direct" || etatDe.get(x.envoi.cle).etat === "guide") && !['ok'].includes(etatDe.get(x.envoi.cle).etat));
    const echecs = choisis.filter((x) => etatDe.get(x.envoi.cle).etat === "echec");
    // Des échecs d'abord : ils s'affichent avec leur sortie avant que la file guidée prenne la place de l'écran.
    if (echecs.length) {
      // Reprise : seuls les envois en échec repartent, avec leur clé d'envoi (jamais de double).
      annuler.disabled = false;
      annuler.textContent = tr("Fermer");
      envoyer.disabled = false;
      envoyer.replaceChildren(icone("whatsapp", 18), tr("Reprendre les {n} qui n'ont pas pu partir", { n: echecs.length }));
      reprise = () => lancer({ seulementEchecs: true });
      // Une panne de l'envoi intégré (fournisseur, configuration) : la file guidée sur demande. Jamais pour un envoi dont le résultat est
      // incertain (vérifier dans WhatsApp d'abord) ni pour un texte refusé (le lien ne passe par aucun contrôle).
      const guidables = echecs.filter((x) => {
        const e = etatDe.get(x.envoi.cle);
        return !e.editable && (PANNES_SURES.has(e.code) || SORTIES_SANS_ARRET.has(e.code) || e.pasEssaye);
      });
      if (guidables.length && !barre.querySelector(".soir-guider")) {
        barre.append(h("button", { class: "secondaire soir-guider", type: "button", onclick: () => {
          for (const x of guidables) x.envoi.moyen = x.envoi.genre === "rappel" ? "lien" : "partage";
          lancerFile([...guidables, ...guides]);
        } }, tr("Passer par WhatsApp sur cet appareil")));
      }
      if (guides.length && !barre.querySelector(".soir-continuer")) barre.append(h("button", { class: "secondaire soir-continuer", type: "button", onclick: () => lancerFile(guides) }, tr("Continuer avec les autres clients")));
      return;
    }
    if (guides.length) return lancerFile(guides);
    fin();
  }
  envoyer.addEventListener("click", () => (reprise ? reprise() : lancer()));
  // Pendant l'envoi groupé, Échap et la croix ne ferment pas la fenêtre : l'envoi continue sous les yeux de la personne (R449-17).
  const garde = (e) => {
    if (!enCours) return;
    if (e.type === "keydown" && e.key !== "Escape") return;
    if (e.type !== "keydown" && !(e.target.closest && (e.target.closest(".modal-tete .bouton-icone") || (e.target.classList && e.target.classList.contains("modal-fond"))))) return;
    e.stopPropagation();
    e.preventDefault();
  };
  const gestes = ["keydown", "click", "mousedown", "mouseup", "pointerdown", "pointerup", "touchstart", "touchend"];
  for (const g of gestes) document.addEventListener(g, garde, true);
  ferme = modal(tr("Relire avant d'envoyer"), corps, { large: true, protege: false, ferme: () => (gestes.forEach((g) => document.removeEventListener(g, garde, true)), maj()) });
}

// La file guidée sans l'option WhatsApp (ou fenêtre fermée) : un pas par client. Un tap ouvre WhatsApp avec le message prêt ; au retour dans
// l'application (la page redevient visible), le pas est noté et le client suivant s'affiche.
async function fileClients(corps, pas, { etatDe, fin, maj, fermer }) {
  let i = 0;
  const afficher = () => {
    if (i >= pas.length) return fin();
    const p = pas[i];
    const { ligne } = p;
    // Rejoué à chaque pas : un service annulé ou déjà parti depuis la relecture n'entre pas dans la file.
    for (const k of ["rappels", "vouchers"]) {
      p[k] = p[k].filter((x) => {
        const v = verifierEnvoi(x);
        if (!v.ok) etatDe.set(x.envoi.cle, { etat: "ecarte", motif: MOTIF_ECART()[v.raison] });
        return v.ok;
      });
    }
    if (!p.rappels.length && !p.vouchers.length) {
      i++;
      return afficher();
    }
    const suivant = () => {
      i++;
      afficher();
    };
    const fiche = h("div", { class: "soir-pas" });
    function nettoyer() {
      document.removeEventListener("visibilitychange", surRetour);
    }
    const faits = new Set();
    // Ce qui a été ouvert dans WhatsApp et attend la réponse « envoyé ? » au retour dans l'application : { items, question, rearmer }.
    const attendRetour = [];
    const verifierPas = () => {
      if ([...p.rappels, ...p.vouchers].every((x) => faits.has(x.envoi.cle))) {
        nettoyer();
        suivant();
      }
    };
    const marquer = (x, ok) => {
      if (ok) {
        faits.add(x.envoi.cle);
        effacerRenvoi(x);
        if (x.envoi.genre === "voucher") effacerVoucherIncertain(x.service.reservation);
        etatDe.set(x.envoi.cle, { etat: "ok", via: "guide" });
      }
    };
    const boutons = [];
    // Un envoi ouvert change d'état tout de suite, demande « envoyé ? » au retour dans l'application et ne se rouvre que par un geste distinct (R449-01).
    const questionRetour = (libelle, oui, non) => {
      const q = h("div", { class: "soir-question", role: "group", "aria-label": libelle, hidden: true }, h("p", null, h("strong", null, libelle)), h("div", { class: "soir-alerte-gestes" }, h("button", { class: "principal petit", type: "button", onclick: oui }, tr("Oui, envoyé")), h("button", { class: "secondaire petit", type: "button", onclick: non }, tr("Non, pas envoyé"))));
      return q;
    };
    for (const x of p.rappels) {
      const lien = lienWhatsApp(ligne.numero || numeroClient(ligne.telephone), x.envoi.texte);
      let ouvert = false;
      const libelle = h("span", null, tr("Ouvrir WhatsApp avec le rappel"));
      const a = h("a", { class: "bouton principal soir-gros", href: lien || null, target: "_blank", rel: "noopener", "aria-disabled": lien ? "false" : "true" }, icone("whatsapp", 18), libelle);
      const q = questionRetour(tr("Le rappel est-il bien parti ?"), () => (q.hidden = true, marquer(x, true), verifierPas()), () => rearmer());
      let avantTrace = null;
      const rearmer = async () => {
        // La trace « WhatsApp ouvert » n'était pas vraie : on remet celle d'avant (ou aucune), sinon la vérification dirait « déjà parti ».
        await retablirAnnonce(x.service.reservation, avantTrace);
        ouvert = false;
        q.hidden = true;
        a.classList.replace("secondaire", "principal");
        libelle.textContent = tr("Ouvrir WhatsApp avec le rappel");
      };
      a.addEventListener("click", async (e) => {
        if (!lien) return e.preventDefault();
        if (ouvert) {
          // Déjà ouvert : rouvrir est un geste distinct, confirmé.
          e.preventDefault();
          if (await confirmerNouvelEnvoi(x.service.reservation)) window.open(lien, "_blank", "noopener");
          return;
        }
        const v = verifierEnvoi(x);
        if (!v.ok) {
          e.preventDefault();
          libelle.textContent = MOTIF_ECART()[v.raison];
          return;
        }
        ouvert = true;
        avantTrace = annonceCourante(x.service.reservation);
        a.classList.replace("principal", "secondaire");
        libelle.textContent = tr("Ouvert à {heure} : toucher pour rouvrir", { heure: formatHeure(new Date().toISOString()) });
        attendRetour.push({ items: [x], question: q, rearmer });
        await noterAnnonce(x.service.reservation, "lien");
      });
      boutons.push(h("div", { class: "soir-pas-envoi" }, h("p", { class: "aide" }, `${tr("Rappel")} · ${x.service.reservation.libelle}`), h("details", { class: "soir-texte" }, h("summary", null, tr("Lire le message")), h("p", { class: "soir-texte-corps", lang: langueClient(reglages()) }, x.envoi.texte)), a, q));
    }
    // Les vouchers d'un client partent ensemble : une seule image par service, un seul partage (un tap).
    if (p.vouchers.length) {
      const etatImage = h("p", { class: "aide", role: "status" }, tr("Préparation de l'image…"));
      const b = h("button", { class: "principal soir-gros", type: "button", disabled: true }, icone("whatsapp", 18), p.vouchers.length > 1 ? tr("Envoyer les {n} documents en images", { n: p.vouchers.length }) : tr("Envoyer {nom} en image", { nom: nomGenre(p.vouchers[0].envoi) }));
      let fichiers = null;
      Promise.all(p.vouchers.map((x) => fichierDe(x))).then(
        (fs) => {
          fichiers = fs;
          b.disabled = false;
          etatImage.textContent = tr("Image prête : {nom}", { nom: fs.map((f) => f.name).join(", ") });
        },
        (err) => (etatImage.textContent = tr("L'image n'a pas pu être fabriquée : {message}", { message: err.message }))
      );
      const noterTous = async () => {
        for (const x of p.vouchers) {
          await noterEnvoiClient(x.service.reservation);
          marquer(x, true);
        }
      };
      const q = questionRetour(tr("L'image est-elle bien collée et envoyée ?"), async () => (q.hidden = true, await noterTous(), verifierPas()), () => rearmerV());
      const rearmerV = () => {
        q.hidden = true;
        b.disabled = false;
      };
      b.addEventListener("click", async () => {
        if (!fichiers) return;
        const ecartes = p.vouchers.filter((x) => !verifierEnvoi(x).ok);
        if (ecartes.length) return void (etatImage.textContent = MOTIF_ECART()[verifierEnvoi(ecartes[0]).raison]);
        if (moyen(fichiers) === "natif") {
          const res = await partager(fichiers);
          if (res === "ok") {
            await noterTous();
            return verifierPas();
          }
          if (res !== "annule") etatImage.textContent = tr("Le partage a échoué : enregistrez l'image puis joignez-la dans WhatsApp.");
          return;
        }
        // Ordinateur : une image se copie et se colle ; plusieurs s'enregistrent. Rien n'est noté avant la réponse « envoyé ? » (R449-16).
        const copie = fichiers.length === 1 ? await copierImage(fichiers[0]) : { ok: false };
        if (!copie.ok) {
          enregistrer(fichiers);
          etatImage.textContent = tr("L'image a été enregistrée : joignez-la dans WhatsApp.");
        } else etatImage.textContent = tr("Image copiée : collez-la dans la conversation WhatsApp.");
        window.open(lienWhatsApp(ligne.numero || numeroClient(ligne.telephone), legendeVoucher(p.vouchers[0])), "_blank", "noopener");
        b.disabled = true;
        attendRetour.push({ items: p.vouchers, question: q, rearmer: rearmerV });
        q.hidden = false;
      });
      // Le message sous l'image ne part pas avec le partage : il se copie, à coller sous l'image.
      const copier = h("button", { class: "secondaire", type: "button", onclick: () => copierTexte(p.vouchers.map((x) => legendeVoucher(x)).join("\n\n")) }, tr("Copier le message"));
      boutons.push(h("div", { class: "soir-pas-envoi" }, h("p", { class: "aide" }, `${nomGenre(p.vouchers[0].envoi)} · ${p.vouchers.map((x) => x.service.reservation.libelle).join(", ")}`), etatImage, b, copier, q));
    }
    const surRetour = () => {
      if (document.visibilityState !== "visible" || !attendRetour.length) return;
      // Au retour : la question « envoyé ? » s'affiche, rien n'est noté parti avant la réponse.
      for (const t of attendRetour.splice(0)) t.question.hidden = false;
    };
    document.addEventListener("visibilitychange", surRetour);
    fiche.append(
      h("p", { class: "soir-pas-compteur" }, tr("Client {i} sur {n}", { i: i + 1, n: pas.length })),
      h("h3", null, ligne.nom),
      h("p", { class: "aide" }, ligne.numero || tr("Sans numéro")),
      ...boutons,
      h("div", { class: "barre-modal" }, h("button", { class: "secondaire", type: "button", onclick: () => (nettoyer(), suivant()) }, tr("Passer ce client")), h("button", { class: "secondaire", type: "button", onclick: () => (nettoyer(), maj(), fermer()) }, tr("Arrêter ici")))
    );
    corps.replaceChildren(fiche);
  };
  afficher();
}

// ---- Ligne d'un client ---------------------------------------------------------------------------------------------------------------------
const MOTS_ETAT = () => ({
  deja: (e) => (e.annonce ? tr(MOTS_ANNONCE[e.annonce.par] || MOTS_ANNONCE.lien, { heure: heureCourte(e.annonce.le) }) : ""),
  incertain: (e) => tr(MOTS_ANNONCE.incertain, { heure: heureCourte(e.annonce.le) }),
});

function puce(env, service, maj) {
  const nom = nomGenre(env);
  const parti = env.etat === "deja" || env.etat === "envoye";
  const impossible = env.etat === "impossible";
  const coch = !parti && !impossible && !env.bloque && coche(env);
  let sous = "";
  if (impossible) sous = tr("Pas de message");
  else if (env.genre === "rappel" && env.etat === "deja") sous = MOTS_ETAT().deja(env);
  else if (env.genre === "rappel" && env.etat === "incertain") sous = MOTS_ETAT().incertain(env);
  else if (env.genre === "voucher" && env.etat === "incertain") sous = tr("Peut-être parti : vérifiez dans WhatsApp");
  else if (env.genre === "voucher" && env.etat === "envoye") sous = tr("Envoyé le {date}", { date: formatDate(env.envoi.le) });
  else if (env.genre === "voucher" && env.etat === "modifie") sous = tr("Modifié depuis l'envoi");
  else if (env.bloque) sous = tr("À régler d'abord");
  else sous = tr("Prêt");
  const b = h(
    "button",
    { class: `soir-puce${coch ? " cochee" : ""}${parti ? " partie" : ""}`, type: "button", role: "checkbox", "aria-checked": String(coch), disabled: parti || impossible || env.bloque, "data-cle": env.cle, onclick: () => (S.choix.set(env.cle, !coche(env)), (S.focus = env.cle), maj()) },
    h("span", { class: "soir-case", "aria-hidden": "true" }, coch ? icone("coche", 16) : null),
    h("span", { class: "soir-puce-texte" }, h("strong", null, nom), h("span", null, sous))
  );
  const renvoi = parti || env.etat === "incertain"
    ? h("button", { class: "lien soir-renvoyer", type: "button", onclick: async () => {
        // Jamais deux messages sans le vouloir : la question se pose avant que l'envoi redevienne prêt.
        const ok = env.genre === "rappel" ? await confirmerNouvelEnvoi(service.reservation) : await confirmer(env.etat === "envoye" ? tr("Ce document est déjà parti. Le renvoyer ?") : tr("Ce document est peut-être déjà parti. Le renvoyer ?"), tr("Renvoyer"));
        if (!ok) return;
        const cur = S.renvois.get(service.reservation.id) || {};
        S.renvois.set(service.reservation.id, { ...cur, [env.genre]: String(Date.now()) });
        maj();
      } }, env.etat === "incertain" ? tr("Renvoyer quand même") : tr("Renvoyer"))
    : null;
  return h("div", { class: "soir-envoi" }, b, renvoi);
}

function alerteHeure(r, maj) {
  const trajet = r.trajet_id ? (etat.db.trajets || []).find((t) => t.id === r.trajet_id) : null;
  const d = dossierDe(r);
  const c = clientDe(d);
  const hotel = r.lieu_pickup || "";
  const prop = heureProposee({ partenaire: partenaireDe(r.partenaire_id), trajet, hotel, reservations: etat.db.reservations, zoneConnue: zoneDeHotel ? zoneDeHotel(hotel) : "" });
  const poser = async (heure) => {
    await modifier("reservations", r.id, { heure_pickup: heure });
    toast(tr("Heure de pickup enregistrée."));
    maj();
  };
  const champ = h("input", { type: "time", class: "soir-heure", "aria-label": tr("Heure de pickup") });
  const ecrit = peut("dossiers.ecrire");
  return h(
    "div",
    { class: "soir-alerte" },
    h("p", null, h("strong", null, tr("Sans heure de pickup.")), " ", prop ? tr("Proposition d'après la grille du partenaire : {heure} ({zone}, {depart}).", { heure: prop.heure, zone: prop.zone, depart: prop.depart }) : tr("Aucune heure à proposer : la grille du partenaire ne la donne pas.")),
    ecrit
      ? h(
          "div",
          { class: "soir-alerte-gestes" },
          prop ? h("button", { class: "principal petit", type: "button", onclick: () => poser(prop.heure) }, tr("Mettre {heure}", { heure: prop.heure })) : null,
          h("span", { class: "soir-saisie" }, champ, h("button", { class: "secondaire petit", type: "button", onclick: () => (champ.value ? poser(champ.value) : champ.focus()) }, tr("Enregistrer l'heure")))
        )
      : null
  );
}

// D20 : la phrase du blocage, et D19 : la pastille « Prévenu par l'hôtel », chargées à la demande (voucher-envoi-blocage.mjs).
const apres = (f) => {
  const zone = h("span", null);
  import("./voucher-envoi-blocage.mjs").then((m) => zone.append(f(m)));
  return zone;
};

function ligneClient(l, maj) {
  const fiche = h("a", { class: "soir-nom", href: `#/dossier/${l.dossier_id}` }, l.nom);
  const droit = peut("clients.ecrire");
  const alertes = [];
  if (l.doutes.includes("sans_numero")) alertes.push(h("div", { class: "soir-alerte" }, h("p", null, h("strong", null, tr("Pas de numéro WhatsApp.")), " ", tr("Ajoutez-le sur la fiche du client, avec l'indicatif du pays (+…)."))));
  if (l.autreNumero) {
    alertes.push(
      h(
        "div",
        { class: "soir-alerte" },
        h("p", null, h("strong", null, tr("Numéro différent de la fiche.")), " ", tr("La conversation WhatsApp est sur {numero}, la fiche indique {fiche}.", { numero: l.numero, fiche: l.telephone || "—" })),
        droit && l.client_id && l.conversation.telephone
          ? h("button", { class: "principal petit", type: "button", onclick: async () => {
              await modifier("clients", l.client_id, { telephone: l.conversation.telephone });
              toast(tr("Fiche du client mise à jour."));
              maj();
            } }, tr("Oui, et mettre la fiche à jour"))
          : h("p", { class: "aide" }, tr("Seule une personne qui peut modifier les fiches clients peut confirmer ce numéro."))
      )
    );
  }
  if (l.numeroPartage) alertes.push(h("div", { class: "soir-alerte" }, h("p", null, h("strong", null, tr("Même numéro que d'un autre client de la soirée.")), " ", tr("Vérifiez avant de cocher."))));
  const services = l.services.map((s) => {
    const r = s.reservation;
    const sansHeure = !heureNormalisee(r.heure_pickup);
    const al = [];
    if (sansHeure && s.rappel) al.push(alerteHeure(r, maj));
    if (s.divergence && s.voucher) {
      al.push(
        h(
          "div",
          { class: "soir-alerte" },
          h("p", null, h("strong", null, tr("Adultes différents.")), " ", tr("Adultes sur le dossier : {dossier}. Adultes sur le service : {service}. Le voucher ne part pas avant.", { dossier: s.divergence.dossier, service: s.divergence.service })),
          peut("dossiers.ecrire") ? h("button", { class: "principal petit", type: "button", onclick: async () => { await modifier("reservations", r.id, { personnes: { ...(r.personnes || {}), adultes: s.divergence.dossier } }); toast(tr("Adultes du service corrigés.")); maj(); } }, pluriel(s.divergence.dossier, N_("Mettre {n} adulte sur le service"), N_("Mettre {n} adultes sur le service"))) : null
        )
      );
    }
    if (s.voucher) {
      for (const c of s.voucher.controles.filter((c) => c !== "lieu_adresse_client" && c !== "sans_heure")) al.push(h("div", { class: "soir-alerte" }, h("p", null, h("strong", null, tr("Voucher incomplet.")), " ", tr(AVERTISSEMENTS[c] || c))));
    }
    return h(
      "li",
      { class: "soir-service" },
      h("div", { class: "soir-service-titre" }, h("strong", { class: "soir-heure-texte" }, r.heure_pickup || "—"), h("span", null, r.libelle), r.date_service === jourLocal() ? h("span", { class: "tag tag-alerte" }, tr("Ce matin")) : r.date_service !== ajouterJours(jourLocal(), 1) ? h("span", { class: "tag" }, formatDate(r.date_service)) : null),
      h("p", { class: "soir-service-sous" }, [personnesTexte(r.personnes, langueActive()), r.lieu_pickup && separerLieu(r.lieu_pickup), r.paye_sur_place ? tr("Payé sur place") : ""].filter(Boolean).join(" · ")),
      h("div", { class: "soir-envois" }, s.rappel ? puce(s.rappel, s, maj) : null, s.voucher ? puce(s.voucher, s, maj) : null, s.voucher && r.details && r.details.prevenu_hotel ? apres((m) => m.pastilleDeListe(courante(r), s.voucher.etat === "modifie")) : null),
      ...al
    );
  });
  // Dessin de la maquette D (07.12.2026) : une ligne par client sur l'axe des heures, l'heure du premier service à gauche ; à droite (au téléphone
  // dessous) l'argent du dossier et les gestes Appeler et WhatsApp vers sa conversation (le rappel, lui, part par la relecture).
  const premier = l.services[0] && l.services[0].reservation;
  const tel = l.numero ? String(l.numero).replace(/[^\d+]/g, "") : "";
  const pied = h("div", { class: "soir-pied" }, argentDuClient(l, joursDuPoint(jourLocal(), ajouterJours(jourLocal(), 1), heureLocale())), tel ? h("span", { class: "soir-contact" }, h("a", { class: "soir-ico", href: `tel:${tel}`, "aria-label": tr("Appeler {nom}", { nom: l.nom }), title: tr("Appeler") }, icone("telephone", 18)), h("a", { class: "soir-ico", href: `https://wa.me/${tel.replace(/\D/g, "")}`, target: "_blank", rel: "noopener", "aria-label": tr("WhatsApp à {nom}", { nom: l.nom }), title: tr("WhatsApp") }, icone("whatsapp", 18))) : null);
  return h("li", { class: "soir-client" }, h("div", { class: "soir-h" }, h("time", null, (premier && premier.heure_pickup) || "—")), h("div", { class: "soir-corps" }, h("div", { class: "soir-client-tete" }, fiche, l.numero ? null : h("span", { class: "soir-numero" }, tr("Sans numéro"))), pied, ...alertes, h("ul", { class: "soir-services" }, ...services)));
}
const separerLieu = (t) => String(t).split("\n")[0];
// « Reste THB 900 » ou « Soldé » : l'argent du dossier, seulement pour qui voit les finances (Taxi : le prix de la course, payé au chauffeur).
function argentDuClient(l, jours) {
  if (!peut("finances.voir") || !l.dossier_id) return null;
  const devise = (id) => (resumeDossier(id) || {}).devise || reglages().devise;
  // Taxi : le prix des courses du point (demain, et cette nuit avant 6 h), payé au chauffeur.
  if (modeTaxi()) {
    const services = l.services.filter((sv) => jours.includes(sv.reservation.date_service));
    const prix = services.reduce((n, sv) => n + (Number(sv.reservation.montant_vente) || 0), 0);
    return prix > 0 ? h("span", { class: "soir-argent" }, h("b", null, formatMontant(prix, devise(services[0].reservation.dossier_id))), " ", tr("au chauffeur")) : null;
  }
  // Un client, plusieurs dossiers : chaque reste compte (par devise) ; « Soldé » seulement si tous le sont.
  const rs = [...new Set(l.services.map((sv) => sv.reservation.dossier_id))].map((id) => resumeDossier(id)).filter(Boolean);
  if (!rs.length) return null;
  const dus = rs.filter((r) => r.reste > 0 && ["accepte", "acompte"].includes(r.statut));
  if (dus.length) return h("span", { class: "soir-argent du" }, tr("Reste"), " ", h("b", null, formatSommes(dus.map((r) => ({ montant: r.reste, devise: r.devise })), reglages().devise)));
  return rs.every((r) => r.statut === "solde") ? h("span", { class: "soir-argent ok" }, tr("Soldé")) : null;
}

// ---- À compléter, fin de journée, WhatsApp sans réponse ------------------------------------------------------------------------------------
function blocACompleter(demain, maj) {
  const jours = [demain, ajouterJours(demain, 1), ajouterJours(demain, 2)];
  const liste = servicesSansHeure(etat.db.reservations, jours, { ecartes: dossiersAnnules(), prestationDe: (id) => etat.db.prestations.find((p) => p.id === id) || null });
  if (!liste.length) return null;
  return h(
    "div",
    { class: "point-soir-bloc soir-acompleter" },
    h("h3", null, tr("À compléter : services sans heure de pickup"), h("span", { class: "tag tag-alerte" }, liste.length)),
    h("p", { class: "aide" }, tr("Les trois prochains jours. Rien n'est deviné : la proposition vient de la grille du partenaire quand elle existe.")),
    h("ul", { class: "soir-liste-simple" }, liste.map((r) => {
      const d = dossierDe(r);
      const c = clientDe(d);
      // Les services de demain se règlent dans la ligne du client, plus haut : pas de second champ pour la même heure.
      return h("li", { class: "soir-service" }, h("div", { class: "soir-service-titre" }, h("strong", null, formatDate(r.date_service)), h("span", null, `${c ? nomClient(c) : ""} · ${r.libelle}`)), r.date_service === demain ? h("p", { class: "aide" }, tr("À régler dans la ligne du client, plus haut.")) : alerteHeure(r, maj));
    }))
  );
}

function blocFinDeJournee() {
  const ajd = jourLocal();
  const montre = peut("finances.voir");
  const prestationDe = (id) => etat.db.prestations.find((p) => p.id === id) || null;
  const nombre = (n) => n.toLocaleString(langueActive() === "en" ? "en-GB" : "fr-FR");
  const f = finDeJournee({
    reservations: etat.db.reservations,
    ajd,
    ecartes: dossiersAnnules(),
    prestationDe,
    resumeDe: (id) => {
      const r = resumeDossier(id);
      return r ? { reste: r.reste, devise: r.devise || reglages().devise || "" } : null;
    },
    paiementsDe: (id) => etat.db.paiements.filter((p) => p.dossier_id === id),
    commissionDe: (r) => {
      const n = (etat.db.reservations_nets || []).find((x) => x.reservation_id === r.id);
      return n && n.commission_prevue !== null && n.commission_prevue !== undefined ? n.commission_prevue : null;
    },
    deviseDe: (r) => (resumeDossier(r.dossier_id) || {}).devise || reglages().devise || "",
  });
  const argent = (liste) => (liste.length ? liste.map((t) => `${t.devise} ${nombre(t.montant)}`.trim()).join(" + ") : "0");
  const ouvert = h("div", { class: "soir-detail", hidden: true });
  const nomDe = (r) => {
    const c = clientDe(dossierDe(r));
    return c ? nomClient(c) : "";
  };
  const liste = (titre, rangees) => {
    ouvert.hidden = false;
    ouvert.replaceChildren(h("h4", null, titre), rangees.length ? h("ul", { class: "soir-liste-simple" }, rangees.map(([gauche, droite]) => h("li", null, h("span", null, gauche), droite ? h("strong", null, droite) : null))) : h("p", { class: "vide-court" }, tr("Rien dans cette liste.")));
  };
  const dossierNom = (l) => {
    const d = etat.db.dossiers.find((x) => x.id === l.dossier_id);
    const c = clientDe(d);
    return `${c ? nomClient(c) : ""} · ${(d && d.ref) || ""}`;
  };
  const montantLigne = (l, cle) => `${l.devise} ${nombre(l[cle] / 100)}`.trim();
  const chiffre = (libelle, valeur, action) => h("button", { class: "soir-chiffre", type: "button", onclick: action }, h("strong", null, valeur), h("span", null, libelle));
  const cases = [
    chiffre(tr("Services faits aujourd'hui"), String(f.faits.length), () => liste(tr("Services faits aujourd'hui"), f.faits.map((r) => [`${r.heure_pickup || "—"} · ${nomDe(r)} · ${r.libelle}`, ""]))),
  ];
  if (montre) {
    cases.push(
      chiffre(tr("Argent attendu"), argent(f.attendu), () => liste(tr("Argent attendu"), f.lignes.map((l) => [dossierNom(l), montantLigne(l, "attendu")]))),
      chiffre(tr("Argent noté"), argent(f.note), () => liste(tr("Argent noté"), f.lignes.filter((l) => l.note).map((l) => [dossierNom(l), montantLigne(l, "note")]))),
      chiffre(tr("Écarts"), argent(f.ecarts), () => liste(tr("Écarts"), f.avecEcart.map((l) => [dossierNom(l), montantLigne(l, "ecart")]))),
    );
  }
  // Une commission sur un service payé sur place, c'est la vente moins le net : une marge. Seulement avec le droit de voir les nets (constat du 06.12.2026,
  // le défaut existait sur master : finances.voir seul la montrait aux comptes de saisie).
  if (montre && peut("partenaires.nets"))
    cases.push(
      chiffre(tr("Commissions à recevoir"), argent(f.commissionsTotal), () => liste(tr("Commissions à recevoir"), f.commissions.map((c) => [`${nomDe(c.reservation)} · ${c.reservation.libelle}`, c.montant === null ? tr("net inconnu") : montantLigne(c, "montant")])))
    );
  return h("div", { class: "point-soir-bloc soir-fin-journee" }, h("h3", null, tr("Fin de journée")), h("div", { class: "soir-chiffres" }, ...cases), ouvert, montre ? h("p", { class: "aide" }, tr("Argent attendu : ce que l'agence doit encaisser elle-même pour les services du jour. Le payé sur place va au prestataire : il n'y entre pas.")) : h("p", { class: "aide" }, tr("Les montants ne s'affichent que pour les comptes qui voient les finances.")));
}

function blocWhatsApp() {
  if (!whatsappEcrit()) return null;
  const liste = sansReponse({ conversations: etat.brut.whatsapp_conversations || [], propositions: etat.brut.whatsapp_propositions || [], entiteId: etat.entiteId });
  const client = (c) => (c.client_id ? (etat.brut.clients || []).find((x) => x.id === c.client_id) || null : null);
  return h(
    "div",
    { class: "point-soir-bloc" },
    h("h3", null, tr("WhatsApp sans réponse depuis plus de 12 h"), h("span", { class: "tag" }, liste.length)),
    liste.length
      ? h("ul", { class: "cartes" }, liste.map((x) => h("li", { class: "carte" }, h("a", { class: "carte-lien", href: lienConversation({ conversation: x.conversation.id, entite: x.conversation.entite_id }) }, h("span", { class: "carte-titre" }, nomConversation(x.conversation, client(x.conversation))), h("span", { class: "carte-droite" }, h("strong", null, tr("attend depuis {duree}", { duree: x.attente }))), x.aTrier ? h("span", { class: "carte-pied" }, h("span", { class: "tag" }, tr("à trier"))) : null))))
      : h("p", { class: "vide-court" }, tr("Aucun client n'attend depuis plus de 12 h."))
  );
}

// ---- La section ---------------------------------------------------------------------------------------------------------------------------
// À l'accueil comme sur l'écran #/soir (qui a déjà son titre : `titre: false`). Elle se redessine d'elle-même après chaque geste.
export function sectionPointSoir({ titre = true, accueil = false } = {}) {
  const racine = h("section", { class: "section-jour point-soir soir", id: "point-soir" });
  const dessiner = async () => {
    const ajd = jourLocal();
    const demain = ajouterJours(ajd, 1);
    const jours = joursDuPoint(ajd, demain, heureLocale());
    if (!moduleActif("reservations")) {
      const wa = blocWhatsApp();
      return racine.replaceChildren(...(titre ? [h("h2", null, icone("lune", 20), " ", tr("Point du soir"))] : []), ...(wa ? [wa] : [h("p", { class: "vide-court" }, tr("Rien à préparer ici : cette entreprise ne suit ni réservations ni WhatsApp."))]));
    }
    const convs = whatsappEcrit() ? [...jours, ajouterJours(demain, 1)].flatMap((j) => etat.db.reservations.filter((r) => r.date_service === j).map((r) => conversationPourVoucher({ reservation: r })).filter(Boolean)) : [];
    await lireFenetres(convs);
    const fenetreJours = [...jours, ajouterJours(demain, 1), ajd];
    await chargerLesDossiers(etat.db.reservations.filter((r) => fenetreJours.includes(r.date_service) && r.statut !== "annule").map((r) => r.dossier_id));
    const entrees = collecter(jours, demain);
    const lignes = lignesClients(entrees, { jours });
    const choisis = envoisCoches(lignes, new Set(lignes.flatMap((l) => l.services.flatMap((s) => [s.rappel, s.voucher])).filter((e) => e && coche(e)).map((e) => e.cle)));
    const rel = resumeRelecture(choisis);
    const sansNumero = lignes.filter((l) => l.demain && !l.numero).length;
    const nbClientsDemain = lignes.filter((l) => l.services.some((s) => jours.includes(s.reservation.date_service))).length;
    // Une demande du site pour demain, encore sans réponse : elle se dit en tête, elle mène aux demandes.
    const attente = accueil && moduleActif("demandes_site") && peut("dossiers.lire") ? aTraiter(etat.db.demandes_site || []).filter((x) => x.date_service === demain) : [];
    const nbPartis = lignes.flatMap((l) => l.services.flatMap((s) => [s.rappel, s.voucher])).filter((e) => e && (e.etat === "deja" || e.etat === "envoye")).length;
    const barre = h(
      "div",
      { class: "soir-barre" },
      h("p", { class: "soir-barre-texte", "aria-live": "polite" }, sansNumero ? h("span", { class: "soir-attention" }, pluriel(sansNumero, N_("{n} client sans numéro à prévenir par l'hôtel"), N_("{n} clients sans numéro à prévenir par l'hôtel"))) : null, sansNumero ? " " : null, choisis.length ? pluriel(choisis.length, N_("{n} envoi coché pour {c}"), N_("{n} envois cochés pour {c}"), { c: nbClients(rel.clients) }) : tr("Rien de coché")),
      h("button", { class: "principal soir-relire", type: "button", title: tr("Relire et envoyer"), disabled: !choisis.length || S.occupe, onclick: () => relecture(lignes, dessiner) }, choisis.length ? pluriel(choisis.length, N_("Vérifier et envoyer ({n} message)"), N_("Vérifier et envoyer ({n} messages)")) : tr("Vérifier et envoyer"))
    );
    racine.replaceChildren(
      ...[
      ...(titre ? [h("h2", null, icone("lune", 20), " ", tr("Point du soir"))] : []),
      ...attente.slice(0, 1).map((x) => h("a", { class: "soir-attente", href: "#/demandes" }, h("span", null, h("b", null, tr("Demande en attente pour demain")), " ", x.nom || x.ref || ""), icone("chevron-droite", 16))),
      // Dans Aujourd'hui, l'en-tête du jour préparé (le bandeau gris de la journée) ; seul (#/soir), la phrase d'avant.
      accueil
        ? h("div", { class: "aj-jt soir-jt" }, h("h2", null, modeTaxi() ? tr("Confirmations de demain, {date}", { date: dateEnPhrase(demain) }) : tr("Préparer demain, {date}", { date: dateEnPhrase(demain) })), h("p", null, nbClients(nbClientsDemain), nbPartis ? `, ${pluriel(nbPartis, N_("{n} envoi déjà parti"), N_("{n} envois déjà partis"))}` : ""))
        : h("p", { class: "soir-intro" }, tr("Demain, {date} : {c}.", { date: formatDate(demain), c: nbClients(nbClientsDemain) }), nbPartis ? ` ${pluriel(nbPartis, N_("{n} envoi déjà parti."), N_("{n} envois déjà partis."))}` : ""),
      lignes.some((l) => l.demain)
        ? h("ul", { class: "soir-clients" }, lignes.filter((l) => l.demain).map((l) => ligneClient(l, dessiner)))
        : h("p", { class: "vide-court" }, tr("Aucun service demain : rien à envoyer ce soir.")),
      // Les deux blocs nouveaux ne concernent que Secret (excursions) et Taxi : l'entreprise de voyages sur mesure (ZTP) n'en reçoit aucun.
      modeTaxi() || modeExcursions() ? blocACompleter(demain, dessiner) : null,
      // Après-demain, WhatsApp sans réponse et fin de journée : dans Aujourd'hui (maquette D), repliés sous un seul « Plus » ; seuls (#/soir), à plat.
      ...(() => {
        // Les vouchers d'après-demain se voient, repliés sous les clients de demain, et ne se cochent pas d'office.
        const blocs = [
          [lignes.some((l) => !l.demain) ? h("details", { class: "soir-plus-tard" }, h("summary", null, tr("Après-demain : vouchers à envoyer en avance")), h("ul", { class: "soir-clients" }, lignes.filter((l) => !l.demain).map((l) => ligneClient(l, dessiner)))) : null, N_("après-demain")],
          [blocWhatsApp(), N_("WhatsApp sans réponse")],
          [modeTaxi() || modeExcursions() ? blocFinDeJournee() : null, N_("fin de journée")],
        ].filter(([b]) => b);
        const suite = blocs.map(([b]) => b);
        if (!accueil || !suite.length) return suite;
        // Le sous-titre dit seulement ce qui est replié ; ouvert ou fermé, chaque entreprise garde son choix.
        const ent = etat.entiteId;
        return [h("details", { class: "soir-plus", open: !!S.plusOuvert.get(ent), ontoggle: (e) => S.plusOuvert.set(ent, e.target.open) }, h("summary", null, h("span", null, tr("Plus"), " ", h("small", null, blocs.map(([, nom]) => tr(nom)).join(", "))), icone("chevron", 18)), ...suite)];
      })(),
      lignes.length ? barre : null
      ].filter(Boolean)
    );
    // La fiche d'un client ouverte d'ici revient au Point du soir, avec ses voisins dans l'ordre de l'écran.
    poserOrigine({ libelle: N_("Point du soir"), href: accueil ? "#/" : "#/soir", ids: lignes.filter((l) => l.demain).map((l) => l.dossier_id) });
    // Après un tap sur une case, le focus reste sur elle (R449-19).
    if (S.focus) {
      const cible = [...racine.querySelectorAll("[data-cle]")].find((e) => e.dataset.cle === S.focus);
      S.focus = null;
      if (cible) cible.focus({ preventScroll: true });
    }
  };
  racine.append(h("p", { class: "aide" }, tr("Chargement…")));
  dessiner().catch((err) => racine.replaceChildren(h("p", { class: "erreur-form", role: "alert" }, tr("Le point du soir n'a pas pu se charger : {message}", { message: err.message }))));
  return racine;
}

export async function vuePointSoir() {
  return h(
    "div",
    { "data-titre": tr("Point du soir") },
    h("div", { class: "entete" }, h("div", null, h("h1", null, tr("Point du soir")), h("p", { class: "sous" }, tr("Ce qui part demain et ce qui attend encore. Rien ne part sans vous.")))),
    sectionPointSoir({ titre: false })
  );
}
