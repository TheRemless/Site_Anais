// État partagé : le magasin de données, la copie en mémoire des tables et l'entreprise active.
// `brut` contient tout ce que la base laisse voir à la personne connectée, `db` seulement l'entreprise active.
import { reglerEcrans } from "./ecrans-calc.mjs";
import { moduleAllume, modulesReglables, optionPrise as optionDans } from "./modules.mjs";
import { reglerOptionAssistant } from "./agent-calc.mjs";
import { estTaxi } from "./taxi-calc.mjs";
import { creerStore } from "./store.mjs";
import { thaiUtile, lineUtile } from "./pays.mjs";
import { suivreIdentite } from "./identite.mjs";
import { resume, setDevise, setMasquerMontants, aujourdhui, finDuMois, reglerFormat } from "./calc.mjs";
import { contexteDe } from "./defauts-organisation.mjs";
import { reglerLieuBase } from "./demande-base.mjs";
import { construireCopie, CLE_HORS_LIGNE } from "./feuille-hors-ligne-calc.mjs";
import { completerReglages, ROLES_SYSTEME } from "./defauts.mjs";
import { codeCourt, departModele } from "./modeles-metier.mjs";
import { permissionsDans, roleDans, voitTout } from "./droits.mjs";
import { fusionner, appliquerChoix } from "./conflit-calc.mjs";
import { tr, definirLangue, langueSansChoix, enThai, langueStockee, estLangue, pretLangue, langueChoisie } from "./i18n.mjs";
import { exempleDe, noterExemples } from "./exemples.mjs";
import { resoudreImages, deresoudreImages, cheminsStockage, cheminsASigner, noterAdresses } from "./images-entreprise.mjs";
import { appliquerTextesThai } from "./textes-thai.mjs";
import { reglerCompagnies, peutPorterOptions } from "./partenaires-calc.mjs";
import { hotelConnu } from "./itineraire-calc.mjs";
import { responsableDe, libelleAdmin } from "./noms-calc.mjs";
import { entreprisesVoucher } from "./voucher-rapide-calc.mjs";
import { entreprisesConfirmation } from "./confirmation-calc.mjs";
import { clientsDeLEntreprise, clientsPartages as partagesCalc, clientsProposes as proposesCalc, clientEtranger as etrangerCalc, sigleEntreprise } from "./partage-clients-calc.mjs";
import { partageClientsPermisUnifie, partageReciproque, marqueUnifiee } from "./espace-unifie-calc.mjs";
import { brancherNumero } from "./whatsapp-calc.mjs";
import { entreprisesDuNumero } from "./whatsapp-comptes-calc.mjs";

const TABLES = ["clients", "dossiers", "documents", "paiements", "catalogue", "taches", "partenaires", "partenaires_prives", "prestations", "prestations_nets", "trajets", "trajets_nets", "reservations", "reservations_nets", "demandes_site", "bandeaux_site"];
const CLE_ENTITE = "gestion-zwald-entite";
export const CLE_RETOUR_COMPTA = "gestion-compta-entite";

// `documentsOuverts` : documents en cours d'édition. La synchronisation ne leur retire pas leur copie en mémoire, l'éditeur en a besoin.
// `retour` : ce qu'a demandé le lien qui a ouvert l'outil (invitation, mot de passe oublié) ou son erreur (lien expiré), voir compte-calc.mjs.
// `garde` : posée par un écran qui a des modifications non enregistrées (Réglages) ; elle rend vrai tant qu'il faut demander avant de le quitter.
// `voucherDepuis` : l'entreprise Taxi de l'écran « Nouveau voucher » quand ce voucher se fait sous le logo d'une autre entreprise (Secret,
// 18.11.2026) ; l'entreprise active est alors celle du logo. Null partout ailleurs. Jamais gardé dans ce navigateur : un rechargement revient à Taxi.
export const etat = { store: null, brut: null, db: null, session: null, moi: null, entiteId: null, voucherDepuis: null, documentsOuverts: new Set(), retour: { type: null, erreur: null }, garde: null };

// Un écran qui a quelque chose à perdre pose sa garde : quitter par le menu demande d'abord (app.mjs), fermer l'onglet aussi. Une seule écoute pour
// tout l'outil : une par visite gardait en mémoire chaque écran quitté (4 000 éléments par visite de Réglages, 550 de Banque).
let ecouteFermeture = false;
export function poserGarde(garde) {
  etat.garde = garde;
  if (ecouteFermeture) return;
  ecouteFermeture = true;
  window.addEventListener("beforeunload", (e) => etat.garde && etat.garde() && e.preventDefault());
}

export async function init() {
  // La langue de ce navigateur sert dès l'écran de connexion ; celle du compte la remplace après la connexion.
  const stockee = langueStockee();
  if (stockee) definirLangue(stockee);
  etat.store = await creerStore();
  if (etat.store.retourLien) etat.retour = etat.store.retourLien();
  etat.session = await etat.store.session();
  if (!etat.session) return void (await pretLangue());
  avancerPaiements();
  try {
    await recharger();
  } catch (err) {
    // Jeton expiré ou refusé : on repart de la page de connexion.
    if (!/jwt|token|auth|permission|401/i.test(err.message)) throw err;
    // Jeton refusé : la déconnexion ne doit pas empêcher d'afficher la page de connexion si le réseau échoue aussi.
    await etat.store.deconnecter().catch(() => {});
    etat.session = null;
  }
}

// Copie de la feuille d'aujourd'hui et de demain (sans montant, net ni commission) gardée sur ce téléphone pour être lue sans réseau (hors-ligne.html). Remplacée à chaque
// chargement et à chaque synchronisation, effacée à la déconnexion (store-supabase.mjs) et jamais lue après 48 h. Le stockage refusé ou plein n'empêche rien.
function copierPourHorsLigne({ siPerimee = false } = {}) {
  if (etat.store.mode !== "supabase" || !etat.session || !etat.brut || (etat.store.enDeconnexion && etat.store.enDeconnexion())) return;
  try {
    // Synchronisation sans changement : la copie n'est réécrite que si elle a changé de jour ou a plus d'une demi-heure (sinon « demain » manquerait après minuit).
    if (siPerimee) {
      const actuelle = JSON.parse(localStorage.getItem(CLE_HORS_LIGNE) || "null");
      if (actuelle && actuelle.enregistre_le && Date.now() - Date.parse(actuelle.enregistre_le) < 30 * 60000 && String(actuelle.enregistre_le).slice(0, 10) === new Date().toISOString().slice(0, 10)) return;
    }
    const entites = entitesAccessibles().filter((e) => permissionsDans(contexte(), e.id).includes("dossiers.lire"));
    localStorage.setItem(CLE_HORS_LIGNE, JSON.stringify(construireCopie({ brut: etat.brut, entites, utilisateur: etat.session.id, aujourdhui: aujourdhui() })));
  } catch {
    // Stockage refusé ou plein : l'ancienne copie ne doit pas survivre (ses droits ont pu changer), l'outil fonctionne comme avant.
    try {
      localStorage.removeItem(CLE_HORS_LIGNE);
    } catch {}
  }
}

// Images des entreprises dans le Storage (lot L3) : les adresses signées des réglages lus, en tâche de fond (le premier affichage
// n'attend pas le réseau). En attendant, sans fichier (pas encore téléversé) ou sans Storage (démo), l'écran garde le repli :
// jamais un document sans son logo.
async function signerImages() {
  const chemins = cheminsASigner(cheminsStockage(...Object.values((etat.brut && etat.brut.reglages) || {})));
  if (!chemins.length || typeof etat.store.adressesImages !== "function") return false;
  try {
    const adresses = await etat.store.adressesImages(chemins);
    noterAdresses(adresses);
    return Object.keys(adresses || {}).length > 0;
  } catch {
    // hors ligne ou bucket absent : le repli reste affiché
    return false;
  }
}

// Des adresses signées sont arrivées : etat.db est refait, et la coque (gardée d'un écran à l'autre) remet ses logos à jour (app.mjs).
// Sans ce signal, le logo restait sur le repli jusqu'au changement d'entreprise (défaut du 02.12.2026).
const apresSignature = (signees) => signees && etat.entiteId && (rebatir(), typeof window !== "undefined" && window.dispatchEvent(new Event("gestion:images")));

// L'accueil attend les paiements du mois de l'entreprise ouverte : à l'ouverture de l'outil, ils partent avec le reste, pour l'entreprise gardée
// dans ce navigateur, au lieu d'attendre la fin de la lecture (un aller-retour de moins avant l'accueil). Servis une fois, dans la minute,
// à la même demande exactement ; une erreur ou une autre entreprise, et la lecture se refait comme avant.
let avance = null;
// La clé porte la personne : une déconnexion ou un autre compte n'hérite de rien.
const cleAvance = (entiteId, du, au) => `${(etat.session || {}).id}|${entiteId}|${du}|${au}`;
function avancerPaiements() {
  avance = null;
  if (etat.store.mode !== "supabase" || !/^#?\/?$/.test(location.hash)) return;
  let entiteId = null;
  try {
    entiteId = localStorage.getItem(CLE_ENTITE);
  } catch {
    // stockage refusé : pas d'avance
  }
  if (!entiteId) return;
  const ajd = aujourdhui();
  const [du, au] = [`${ajd.slice(0, 7)}-01`, finDuMois(ajd)];
  avance = { cle: cleAvance(entiteId, du, au), le: Date.now(), lecture: etat.store.paiementsPeriode({ entiteId, du, au }).catch(() => null) };
}

export async function recharger() {
  etat.brut = await etat.store.charger();
  signerImages().then(apresSignature);
  etat.moi = etat.brut.profils.find((p) => p.user_id === etat.session.id) || { user_id: etat.session.id, email: etat.session.email, super_admin: false, actif: true };
  let choisi = null;
  try {
    choisi = localStorage.getItem(CLE_ENTITE);
  } catch {
    // stockage refusé : on prend la première entreprise
  }
  const ids = entitesAccessibles().map((e) => e.id);
  etat.entiteId = ids.includes(choisi) ? choisi : ids[0] || null;
  etat.voucherDepuis = null;
  // Compte d'un partenaire chauffeur (migration 115) : aucune entreprise, seulement ses courses. Demandé seulement à un compte sans entreprise.
  etat.partenaire = null;
  if (!ids.length && etat.store.partenaireAcces) {
    try {
      etat.partenaire = await etat.store.partenaireAcces();
    } catch {
      etat.partenaire = null;
    }
  }
  // Après la lecture de l'accès partenaire : un compte de chauffeur sans langue lit le thaï, comme ses notifications (lot L16, R421-02).
  adopterLangue({ partenaire: !!etat.partenaire });
  await pretLangue();
  rebatir();
  copierPourHorsLigne();
  signature = signer(etat.brut);
  modificationsVues = modifications;
}

// ---- Synchronisation avec les autres personnes qui travaillent dans l'outil ------------------------------------
// Les données se lisent une fois à la connexion. `synchroniser` les relit en silence et dit si quelqu'un d'autre a changé
// quelque chose, pour que l'écran se mette à jour sans rechargement complet.
let modifications = 0; // nos propres écritures, pour ne pas annoncer comme venant d'ailleurs ce que nous venons de faire
let modificationsVues = 0;
let ecritures = 0;
// Toute écriture passe par là : tant qu'une est en cours, ou si une s'est terminée pendant une lecture, la lecture est écartée.
// La base (et la démo) refusent de changer la devise d'un dossier encaissé avec le code « devise_paiements:CHF » : dit ici en clair. Le code
// est lu sur place, sans importer devise-paiements-calc.mjs : ce module ne se charge qu'avec les écrans qui s'en servent (budget de vitesse).
export function erreurLisible(err) {
  const devise = (/devise_paiements:([A-Z]{3})/.exec(String((err && err.message) || "")) || [])[1];
  if (!devise) return err;
  return Object.assign(new Error(tr("Paiements notés en {devise} : leur devise changerait. Retirez-les d'abord (onglet Paiements).", { devise })), { refusDevise: true });
}
async function ecrire(fn) {
  modifications++;
  ecritures++;
  try {
    return await fn();
  } catch (err) {
    throw erreurLisible(err);
  } finally {
    ecritures--;
    modifications++;
  }
}
let signature = "";
let enCours = false;
// Documents et paiements se chargent à l'ouverture d'un dossier et ne font pas partie de la comparaison. L'ordre des lignes
// ne compte pas (deux lignes à égalité de tri peuvent permuter d'une lecture à l'autre).
const signer = (brut) =>
  JSON.stringify(
    Object.keys(brut)
      .filter((k) => k !== "documents" && k !== "paiements")
      .sort()
      .map((k) => [k, Array.isArray(brut[k]) ? brut[k].map((r) => JSON.stringify(r)).sort() : JSON.stringify(brut[k])])
  );

// Renvoie « inchange », « propre » (seules nos écritures ont changé la base), « modifie » (quelqu'un d'autre a écrit)
// ou « ignore » (démo, lecture déjà en cours, ou écriture de notre part pendant la lecture : on réessaiera).
export async function synchroniser() {
  // La démo se relit aussi quand son magasin le permet (`synchronisable`) : une demande simulée dans un autre onglet arrive comme en vrai.
  if (!etat.session || !etat.brut || (etat.store.mode !== "supabase" && !etat.store.synchronisable) || enCours || ecritures) return "ignore";
  enCours = true;
  try {
    const avant = modifications;
    const neuf = await etat.store.charger({ ancien: etat.brut });
    if (avant !== modifications || ecritures) {
      // Le catalogue lu n'est pas installé : le store doit le relire à la prochaine synchronisation.
      if (etat.store.annulerDerniereLecture) etat.store.annulerDerniereLecture();
      return "ignore";
    }
    const nouvelle = signer(neuf);
    if (nouvelle === signature) {
      copierPourHorsLigne({ siPerimee: true });
      return "inchange";
    }
    const miennes = modificationsVues !== modifications;
    signature = nouvelle;
    modificationsVues = modifications;
    // Les dossiers déjà ouverts gardent leurs documents et paiements. Ceux dont le résumé a changé ailleurs les perdent :
    // les calculs préfèrent les copies locales au résumé de la base, elles donneraient des totaux périmés. L'écran qui
    // montre le dossier les relit à son ouverture.
    const anciens = new Map(etat.brut.dossiers.map((d) => [d.id, JSON.stringify(d)]));
    const changes = new Set(neuf.dossiers.filter((d) => anciens.get(d.id) !== JSON.stringify(d)).map((d) => d.id));
    neuf.documents = etat.brut.documents.filter((d) => !changes.has(d.dossier_id) || etat.documentsOuverts.has(d.id));
    neuf.paiements = etat.brut.paiements.filter((p) => !changes.has(p.dossier_id));
    etat.brut = neuf;
    // Images (lot L3) : une référence nouvelle ou une adresse proche de l'expiration est signée à nouveau ; l'écran suivant la prend.
    signerImages().then(apresSignature);
    etat.moi = neuf.profils.find((p) => p.user_id === etat.session.id) || etat.moi;
    const ids = entitesAccessibles().map((e) => e.id);
    if (!ids.includes(etat.entiteId)) etat.entiteId = ids[0] || null;
    // Voucher sous un autre logo : si l'une des deux entreprises n'est plus permise (accès retiré entre-temps), retour à l'entreprise Taxi.
    if (etat.voucherDepuis && !entitesVoucher().some((e) => e.id === etat.entiteId)) {
      etat.entiteId = ids.includes(etat.voucherDepuis) ? etat.voucherDepuis : ids[0] || null;
      etat.voucherDepuis = null;
    }
    rebatir();
    copierPourHorsLigne();
    return miennes ? "propre" : "modifie";
  } finally {
    enCours = false;
  }
}

// Relecture ciblée de la boîte WhatsApp (temps réel, 20.11.2026) : les lignes WhatsApp relues remplacent les anciennes sans toucher au reste.
// La signature suit, sinon la synchronisation suivante prendrait ce changement pour celui d'une autre personne (« Données mises à jour »).
// Rien n'est appliqué pendant une écriture ou une relecture complète : elle apportera les mêmes lignes.
export function appliquerWhatsApp(neuf) {
  if (!etat.brut || !neuf || enCours || ecritures) return false;
  for (const [k, v] of Object.entries(neuf)) if (k.startsWith("whatsapp_")) etat.brut[k] = v;
  signature = signer(etat.brut);
  return true;
}

// Langue de l'interface : celle du compte (elle suit la personne d'un appareil à l'autre). Un compte qui n'en a pas encore
// reprend celle de ce navigateur, y compris un choix fait sur l'écran de connexion, et l'enregistre.
// Sauf le thaï : il se choisit pour un compte et ne s'hérite pas de la personne d'avant sur le même appareil.
export const connexion = { langueChoisie: false };
// Un compte de partenaire chauffeur sans langue lit le thaï (règle de languePartenaire, rappels/partenaire.js), sans rien enregistrer.
export function adopterLangue({ partenaire = false } = {}) {
  const compte = etat.moi.langue;
  const stockee = langueStockee();
  const locale = stockee === "th" ? null : stockee;
  if (estLangue(compte) && !connexion.langueChoisie) return void definirLangue(compte);
  // Un choix fait sur l'écran de connexion reste prioritaire (il s'enregistre plus bas, comme pour tout compte).
  if (partenaire && !estLangue(compte) && !connexion.langueChoisie) return void definirLangue("th", { garder: false });
  connexion.langueChoisie = false;
  if (locale) {
    definirLangue(locale);
    if (locale !== compte) enregistrerLangue(locale);
  } else if (enThai()) definirLangue(langueSansChoix(), { garder: false });
}
async function enregistrerLangue(code) {
  etat.moi.langue = code;
  try {
    await etat.store.definirMaLangue(code);
  } catch (err) {
    // Langue refusée par la base (R421-07 : thaï sans la migration 237, valeur hors liste) : remontée, l'écran revient en arrière.
    if (err && err.code === "langue_indisponible") throw err;
    // migration 13 pas encore appliquée ou hors ligne : la langue reste mémorisée dans ce navigateur
  }
}
export async function choisirLangue(code) {
  const avant = langueChoisie();
  const enregistree = etat.moi ? etat.moi.langue : null;
  if (!definirLangue(code)) return;
  await pretLangue();
  if (etat.session && etat.moi) {
    try {
      await enregistrerLangue(code);
    } catch (err) {
      definirLangue(avant);
      etat.moi.langue = enregistree;
      await pretLangue();
      throw err;
    }
  } else connexion.langueChoisie = true;
}

export const entitesAccessibles = () => [...etat.brut.entites].filter((e) => e.actif).sort((a, b) => a.ordre - b.ordre || a.nom.localeCompare(b.nom));
export const entiteActive = () => etat.brut.entites.find((e) => e.id === etat.entiteId) || null;

// Une copie de travail limitée à l'entreprise active : les écrans lisent etat.db sans se soucier des autres.
// `donneesDe` : la même copie pour une autre entreprise accessible (écran Comptabilité, contexte-entreprise.mjs).
export function donneesDe(e) {
  const db = {};
  // Les tables du site (migration 30) peuvent manquer dans une copie ancienne : liste vide.
  for (const t of TABLES) db[t] = (etat.brut[t] || []).filter((r) => r.entite_id === e);
  // Fiches partagées (migration 46) : une fiche d'une autre entreprise utilisée par un dossier d'ici se lit comme les autres (son nom sur
  // le dossier, le voucher, la feuille du jour). Elle reste la fiche de son entreprise : voir clientEtranger.
  db.clients = clientsDeLEntreprise({ clients: etat.brut.clients || [], dossiers: db.dossiers, entiteId: e });
  db.reglages = reglagesDe(e);
  db.roles = etat.brut.roles.filter((r) => r.entite_id === e);
  return db;
}
function rebatir() {
  const db = donneesDe(etat.entiteId);
  // Exemples en gris de l'organisation (lot L3) : ceux de l'île si ses réglages le disent (exemples.mjs).
  noterExemples(organisationActiveId(), db.reglages.exemples);
  etat.db = db;
  // « par X » se traduit « by X » pour les partenaires de l'entreprise et les compagnies de ses réglages (migration 43).
  reglerCompagnies([...(db.partenaires || []).map((p) => p.nom), ...(db.reglages.compagnies || [])]);
  // Textes thaïs de l'écran de Mook : ceux de cette entreprise s'ils ont été modifiés dans Réglages, sinon ceux de départ.
  // Voucher sous le logo de Secret : l'écran reste celui de Taxi, avec ses textes.
  const idThai = etat.voucherDepuis || etat.entiteId;
  appliquerTextesThai(etat.voucherDepuis ? reglagesDe(etat.voucherDepuis).textes_thai : db.reglages.textes_thai, responsableEntite(idThai));
  setDevise(db.reglages.devise);
  reglerEcrans(db.reglages.ecrans, etat.session && etat.session.id, etat.entiteId);
  // Lot L7 : les montants dans la locale de l'organisation (un seul format, calc.mjs formatNombre).
  reglerFormat(contexteDe(organisation()));
  suivreIdentite(etat.store, (organisation() || {}).id);
  // Lot L7 (GE-1) : le lieu de base de l'entreprise, point de départ sous-entendu d'un transfert dans la lecture des demandes.
  reglerLieuBase((db.reglages.assistant_voix || {}).lieu);
  setMasquerMontants(!peut("finances.voir"));
}

// `naviguer: false` : l'adresse demandée est gardée (une notification qui ouvre un dossier d'une autre entreprise, « ?entite=… »).
// `vers` : l'écran à ouvrir dans la nouvelle entreprise (le sélecteur reste sur la liste ouverte, adresseApresEntreprise).
// Depuis un écran qui montre plusieurs entreprises : passer dans celle de la ligne, sans rien rebâtir quand on y est déjà.
export function passerDans(id) {
  if (id !== etat.entiteId) changerEntite(id, { naviguer: false });
}

export function changerEntite(id, { naviguer = true, vers = "#/" } = {}) {
  etat.entiteId = id;
  // Un changement d'entreprise choisi dans le bandeau quitte le voucher fait sous un autre logo.
  etat.voucherDepuis = null;
  // L'aller-retour depuis la Comptabilité (app.mjs) ne survit pas à un changement d'entreprise choisi.
  try {
    sessionStorage.removeItem(CLE_RETOUR_COMPTA);
    localStorage.setItem(CLE_ENTITE, id);
  } catch {
    // sans importance
  }
  rebatir();
  if (!naviguer) return;
  // Un dossier ouvert appartient à l'ancienne entreprise : on ouvre `vers`, le tableau de bord par défaut.
  if ((location.hash || "#/") !== vers) location.hash = vers;
  else window.dispatchEvent(new HashChangeEvent("hashchange"));
}

// Droits : l'administratrice générale a tous les droits partout, les autres ceux du rôle qu'elles ont dans l'entreprise active.
// L'interface s'en sert pour n'afficher que ce qui est permis, la base refuse de toute façon le reste.
export const estSuperAdmin = () => !!(etat.moi && etat.moi.super_admin && etat.moi.actif);
const contexte = () => ({ profil: etat.moi, membres: etat.brut.membres, roles: etat.brut.roles });
export const permissionsActives = () => permissionsDans(contexte(), etat.entiteId);
// Course créée depuis une confirmation collée (18.11.2026, dans l'onglet Assistant depuis le 20.11.2026) : l'administratrice générale et les
// administratrices, quand une entreprise Taxi ou Secret leur permet de créer.
export const confirmationPermise = () => !!etat.brut && (estSuperAdmin() || estAdmin()) && entreprisesConfirmation({ entites: entitesAccessibles(), reglages: reglagesDe, permissions: permissionsDe }).liste.length > 0;
// Les droits de la personne dans une autre entreprise accessible (une confirmation de course se crée dans Taxi ou Secret).
export const permissionsDe = (id) => (etat.brut ? permissionsDans(contexte(), id) : []);
export const peut = (code) => !!etat.brut && permissionsActives().includes(code);
// Le rôle de la personne voit-il toute une autre entreprise accessible (portée « toute ») ? La boîte WhatsApp se lit à ce prix (migration 58).
export const voitToutDans = (id) => !!etat.brut && voitTout(contexte(), id);
// R371-01 : la base connaît-elle les droits WhatsApp (migration 146) ? Vrai, faux, ou nul si le catalogue n'a pas pu être lu.
export const droitsWhatsAppEnBase = () => (etat.brut && etat.brut.whatsapp_droits_en_base !== undefined ? etat.brut.whatsapp_droits_en_base : true);
// Entreprises dont la personne peut voir les analyses et les montants : c'est le périmètre de la vue d'ensemble.
export const entitesAnalysables = () =>
  entitesAccessibles().filter((e) => {
    const p = permissionsDans(contexte(), e.id);
    return p.includes("analytics.voir") && p.includes("finances.voir");
  });
export function roleActif() {
  if (estSuperAdmin()) return tr(libelleAdmin(organisation()));
  const r = roleDans(contexte(), etat.entiteId);
  return r ? nomRole(r) : null;
}
// Compatibilité : « administrateur » veut dire pouvoir modifier les réglages.
export const estAdmin = () => peut("reglages.ecrire");

// Les trois rôles créés avec chaque entreprise ont un nom français en base : on les traduit, les rôles de l'utilisatrice restent tels quels.
export const nomRole = (r) => (r.systeme ? tr(r.nom) : r.nom);
export const descriptionRole = (r) => (r.systeme ? tr(r.description) : r.description);

export const reglages = () => etat.db.reglages;
// Les réglages d'une autre entreprise accessible (le WhatsApp de la personne responsable, réglé dans Taxi, pendant un voucher sous le logo de Secret).
export const reglagesDe = (id) => resoudreImages(completerReglages(etat.brut.reglages[id], { langue: langueOrganisation() }));
// La personne responsable d'une entreprise (migration 44) : { user_id, prenom, prenom_th }, voir noms-calc.mjs.
export const responsableEntite = (id = etat.entiteId) =>
  responsableDe(etat.brut && etat.brut.reglages ? etat.brut.reglages[id] : null, { profils: (etat.brut && etat.brut.profils) || [], membres: (etat.brut && etat.brut.membres) || [], roles: (etat.brut && etat.brut.roles) || [], entiteId: id });

// Chaque entreprise choisit ses écrans (Réglages, Écrans) parmi les modules de sa façon de travailler : voir modules.mjs.
// Un module n'existe que là où il a un sens (Jérémy, 12.11.2026) ; Masquer n'éteint que lui et ce qui en dépend (audit n° 72).
// Options payantes (lot L8, migration 162) : celles de l'organisation de la personne, lues avec le reste à chaque synchronisation (une
// minute au plus, ou au retour sur l'onglet). Organisation pas encore lue : aucune.
export const optionsOrganisation = () => {
  const o = organisation();
  return o && Array.isArray(o.options) ? o.options : [];
};

// Entreprises du numéro WhatsApp (lot L10) : calculées une fois par état chargé, lues par l'écran WhatsApp et le menu.
let numeroCalcule = { entites: null, liens: null, liste: [] };
brancherNumero(() => {
  const b = etat.brut;
  if (!b) return [];
  // R400-10 : liste illisible (null) : la liste précédente reste, la boîte ne disparaît pas sur une panne passagère.
  if (b.whatsapp_compte_entites === null) return numeroCalcule.liste;
  if (numeroCalcule.entites !== b.entites || numeroCalcule.liens !== b.whatsapp_compte_entites) {
    numeroCalcule = { entites: b.entites, liens: b.whatsapp_compte_entites, liste: entreprisesDuNumero(b.entites || [], b.whatsapp_compte_entites || []) };
  }
  return numeroCalcule.liste;
});
export const optionPrise = (cle) => optionDans(cle, optionsOrganisation());
reglerOptionAssistant(() => optionPrise("assistant"));
const contexteModules = () => ({ reglages: etat.db && etat.db.reglages, publieSite: (entiteActive() || {}).publie_site, options: optionsOrganisation() });
export const moduleActif = (nom) => !!etat.db && moduleAllume(nom, contexteModules());
export const modulesProposes = () => (etat.db ? modulesReglables(contexteModules()) : []);
// Mode excursions (Secret) : pas de devis, facture directe, vouchers. Sinon voyages sur mesure (Zwald).
// Le mode taxi (VIP Taxi Lanta) suit le même chemin que les excursions, sans facture : voir taxi-calc.mjs.
export const modeTaxi = () => !!etat.db && estTaxi(etat.db.reglages);
export const modeExcursions = () => !!etat.db && (etat.db.reglages.fonctionnement === "excursions" || modeTaxi());
// L'assistante de Taxi (droit « vouchers.seul ») n'a que l'écran « Nouveau voucher » dans une entreprise en mode taxi. Ailleurs, rien ne change.
// Un voucher fait sous le logo de Secret (etat.voucherDepuis) reste sur cet écran : Secret n'y est que l'entreprise du dossier.
const voucherSeulDans = (id) => {
  const r = etat.brut && etat.brut.reglages[id] ? resoudreImages(completerReglages(etat.brut.reglages[id], { langue: langueOrganisation() })) : null;
  return estTaxi(r) && permissionsDans(contexte(), id).includes("vouchers.seul");
};
export const ecranVoucherSeul = () => !!etat.db && !estSuperAdmin() && (etat.voucherDepuis ? voucherSeulDans(etat.voucherDepuis) : modeTaxi() && peut("vouchers.seul"));
// L'entreprise Taxi de l'écran « Nouveau voucher », quelle que soit l'entreprise du voucher en cours.
export const entiteVoucherOrigine = () => etat.voucherDepuis || etat.entiteId;
// Les entreprises sous le logo desquelles la personne fait un voucher : l'entreprise Taxi d'abord, puis celles en mode excursions où elle crée des dossiers.
export const entitesVoucher = () => {
  const origine = entiteVoucherOrigine();
  if (!origine || !voucherSeulDans(origine)) return [];
  return entreprisesVoucher({ entites: entitesAccessibles(), origine, permissions: (id) => permissionsDans(contexte(), id), reglages: (id) => reglagesDe(id) });
};
// Fait le voucher en cours dans cette entreprise (l'une de entitesVoucher) sans quitter l'écran ni changer l'entreprise gardée dans ce navigateur.
export function travaillerPourVoucher(id) {
  const origine = entiteVoucherOrigine();
  if (!id || id === etat.entiteId || !entitesVoucher().some((e) => e.id === id)) return;
  etat.voucherDepuis = id === origine ? null : origine;
  etat.entiteId = id;
  rebatir();
}

// ---- Chargement à la demande ---------------------------------------------------------------------------------
// Documents et paiements ne sont pas chargés avec les listes : on les charge à l'ouverture d'un dossier.
// Les paiements retirés (gardés barrés, migration 265) et la trace des annulations (migration 267), par dossier : lus avec le dossier, jamais avec la liste.
const annexesDe = { retires: new Map(), annulations: new Map(), garde: new Map() };
export const paiementsRetiresDe = (dossierId) => annexesDe.retires.get(dossierId) || [];
export const annulationsDe = (dossierId) => annexesDe.annulations.get(dossierId) || [];
// La décision « Garder le reste » du dossier ({ montant, motif, garde_le }), lue avec le droit « finances » ; null sans décision.
export const gardeDe = (dossierId) => annexesDe.garde.get(dossierId) || null;
function fusionnerDossier({ dossier, documents, paiements, retires = [], annulations = [], garde = null }) {
  if (!dossier) return null;
  annexesDe.retires.set(dossier.id, retires);
  annexesDe.annulations.set(dossier.id, annulations);
  annexesDe.garde.set(dossier.id, garde);
  const i = etat.brut.dossiers.findIndex((x) => x.id === dossier.id);
  if (i >= 0) etat.brut.dossiers[i] = dossier;
  else etat.brut.dossiers.push(dossier);
  etat.brut.documents = etat.brut.documents.filter((d) => d.dossier_id !== dossier.id).concat(documents);
  lusPourListes.delete(dossier.id);
  etat.brut.paiements = etat.brut.paiements.filter((p) => p.dossier_id !== dossier.id).concat(paiements);
  rebatir();
  return dossier;
}

export async function chargerDossier(id) {
  return fusionnerDossier(await etat.store.dossierComplet(id));
}

// Charge le document et tout son dossier (le devis et la facture se complètent, les paiements comptent dans la facture).
export async function chargerDocument(docId) {
  const r = await etat.store.documentComplet(docId);
  return r ? fusionnerDossier(r) : null;
}

// Les options d'un service et ce qu'imprime son voucher sont sur sa facture : une liste qui les montre la lit d'abord, en une fois pour tous les
// dossiers concernés (peutPorterOptions), jamais tous les documents. `sansDocument` : demandés sans rien en retour (rôle sans les finances).
const enLecture = new Map(); // dossier → lecture en cours
const sansDocument = new WeakMap(); // copie de la base → dossiers
const lusPourListes = new Set(); // documents lus pour une liste seulement : pas un dossier ouvert
// Les documents en mémoire viennent d'une ouverture du dossier : un formulaire peut partir d'eux sans les relire.
export const dossierCharge = (id) => etat.brut.documents.some((x) => x.dossier_id === id) && !lusPourListes.has(id);
const principal = (x) => x.type === "facture" || x.type === "devis";
export function dossiersSansDocuments(reservations) {
  const lus = new Set(etat.brut.documents.filter(principal).map((x) => x.dossier_id));
  const vides = sansDocument.get(etat.brut);
  return [...new Set(reservations.filter((r) => r && r.dossier_id && !lus.has(r.dossier_id) && !(vides && vides.has(r.dossier_id)) && peutPorterOptions(r, etat.brut.prestations || [])).map((r) => r.dossier_id))];
}
async function lireDocuments(ids) {
  let brut, avant, lu;
  // Base relue ou écriture pendant la lecture : on relit, sinon une copie plus ancienne ramènerait par exemple un paiement supprimé.
  do (brut = etat.brut), (avant = modifications), (lu = await etat.store.documentsDesDossiers(ids));
  while (brut !== etat.brut || avant !== modifications);
  for (const id of ids) if (!brut.documents.some((x) => x.dossier_id === id)) lusPourListes.add(id);
  const la = new Set([...brut.documents, ...brut.paiements].map((x) => x.id));
  // Documents et paiements ensemble : les totaux préfèrent les copies locales au résumé de la base.
  brut.documents = brut.documents.concat(lu.documents.filter((x) => !la.has(x.id)));
  brut.paiements = brut.paiements.concat(lu.paiements.filter((x) => !la.has(x.id)));
  const rendus = new Set(lu.documents.filter(principal).map((x) => x.dossier_id));
  sansDocument.set(brut, new Set([...(sansDocument.get(brut) || []), ...ids.filter((id) => !rendus.has(id))]));
  rebatir();
}
// Rend les dossiers qu'il a fallu attendre (vide : tout était déjà là).
export async function chargerDocumentsDe(reservations) {
  const ids = dossiersSansDocuments(reservations);
  const neufs = ids.filter((id) => !enLecture.has(id));
  if (neufs.length) {
    const lecture = lireDocuments(neufs).finally(() => neufs.forEach((id) => enLecture.delete(id)));
    neufs.forEach((id) => enLecture.set(id, lecture));
  }
  await Promise.all(ids.map((id) => enLecture.get(id)));
  return new Set(ids);
}
// `fn` une fois la facture des services lue, dans l'entreprise de l'appel : on a pu en changer pendant la lecture (voucher sous l'autre logo, fenêtre
// fermée). Rien à lire : tout de suite.
export function apresDocumentsDe(reservations, fn) {
  if (!dossiersSansDocuments(reservations).length) return fn();
  const appel = { entiteId: etat.entiteId, voucherDepuis: etat.voucherDepuis };
  return chargerDocumentsDe(reservations).then(() => {
    const ici = { entiteId: etat.entiteId, voucherDepuis: etat.voucherDepuis };
    const poser = (x) => (Object.assign(etat, x), rebatir());
    poser(appel);
    try {
      return fn();
    } finally {
      poser(ici);
    }
  });
}

// Après une modification de documents ou de paiements, la base a recalculé le résumé du dossier : on le relit.
async function actualiserResume(dossierId) {
  const d = await etat.store.resumeDossier(dossierId);
  const i = etat.brut.dossiers.findIndex((x) => x.id === dossierId);
  if (d && i >= 0) {
    etat.brut.dossiers[i] = d;
    rebatir();
  }
}

// Après l'écriture d'une réservation, la base a pu recalculer son net et sa commission prévus (migration 32) : on relit sa ligne de nets,
// sinon la fiche garde l'ancien net jusqu'à la prochaine synchronisation (contrôle du 17.11.2026, D2). Seulement pour qui voit les nets.
// Pendant avecNetsGroupes (création de plusieurs services d'un coup), la relecture attend la fin : une seule requête et un seul rebatir.
let netsDifferes = null;
export async function actualiserNets(ids) {
  const liste = [].concat(ids).filter(Boolean);
  if (!liste.length || !peut("partenaires.nets") || typeof etat.store.netsReservations !== "function") return;
  if (netsDifferes) return void liste.forEach((id) => netsDifferes.add(id));
  try {
    const lus = await etat.store.netsReservations(liste);
    const set = new Set(liste);
    etat.brut.reservations_nets = [...etat.brut.reservations_nets.filter((x) => !set.has(x.reservation_id)), ...lus];
    rebatir();
  } catch {
    // Relecture impossible (réseau) : la synchronisation suivante l'apportera.
  }
}
export async function avecNetsGroupes(fn) {
  if (netsDifferes) return fn();
  netsDifferes = new Set();
  try {
    return await fn();
  } finally {
    const ids = [...netsDifferes];
    netsDifferes = null;
    await actualiserNets(ids);
  }
}

// Prochain numéro de la séquence annuelle des références, attribué par la base (migration 14) : il ne redescend jamais, donc un dossier
// supprimé ne rend pas son numéro, et il tient compte des dossiers que cette personne ne voit pas. `minimum` est le plus grand numéro que
// cette personne voit. Sans la migration, ou hors ligne, on retombe sur le calcul local (minimum + 1).
export async function numeroSuivant(annee, minimum) {
  try {
    const n = await etat.store.prochainNumeroRef(etat.entiteId, annee, minimum);
    return Number.isInteger(n) && n > minimum ? n : minimum + 1;
  } catch {
    return minimum + 1;
  }
}

// Versions précédentes d'un devis ou d'une facture, corbeille des dossiers supprimés (migration 15).
export const versionsDocument = (docId) => etat.store.versionsDocument(docId);
export const corbeilleDossiers = () => etat.store.corbeille(etat.entiteId);
export async function restaurerDossier(id) {
  const dossierId = await etat.store.restaurerDossier(id);
  await recharger();
  return dossierId;
}

export async function paiementsPeriode(du, au) {
  const prise = avance;
  avance = null;
  if (!peut("finances.voir")) return [];
  const lus = prise && prise.cle === cleAvance(etat.entiteId, du, au) && Date.now() - prise.le < 60_000 ? await prise.lecture : null;
  return lus || etat.store.paiementsPeriode({ entiteId: etat.entiteId, du, au });
}
export const piecesDossier = (id) => etat.store.piecesDossier(id);
export const lienPiece = (p) => etat.store.lienPiece(p);
export async function ajouterPiece(dossierId, fichier) {
  return etat.store.ajouterPiece({ entiteId: etat.entiteId, dossierId, fichier });
}
export const supprimerPiece = (p) => etat.store.supprimerPiece(p);

export const tousPaiements = () => etat.store.tousPaiements(etat.entiteId);
export const tousDocuments = () => etat.store.tousDocuments(etat.entiteId);
export const toutesTaches = () => etat.store.toutesTaches(etat.entiteId);

async function insererBrut(table, row) {
  const ligne = TABLES.includes(table) ? { entite_id: etat.entiteId, ...row } : row;
  const r = await etat.store.inserer(table, ligne);
  // Une ligne de nets complétée par la base (fusionner_nets) garde son identifiant : elle remplace celle de la réservation au lieu d'un doublon.
  const deja = table === "reservations_nets" ? etat.brut[table].findIndex((x) => x.id === r.id || x.reservation_id === r.reservation_id) : -1;
  if (deja >= 0) etat.brut[table][deja] = r;
  else etat.brut[table].push(r);
  rebatir();
  // Une réservation aussi : la base répartit le reçu entre les services payés sur place (dossiers_resume.parts, migration 131).
  if ((table === "documents" || table === "paiements" || table === "reservations") && r.dossier_id) await actualiserResume(r.dossier_id);
  if (table === "reservations") await actualiserNets(r.id);
  return r;
}
export const inserer = (...a) => ecrire(() => insererBrut(...a));

// `verrou` : refuse d'écraser ce qu'une autre personne a enregistré depuis la lecture de la ligne (erreur avec `conflit`). À réserver aux
// enregistrements qui réécrivent une fiche entière (devis, fiche client) ; sans la migration 15, `updated_at` manque et rien n'est vérifié.
// `version` : la version que la personne a vue en ouvrant la fiche (la synchronisation a pu en apporter une plus récente dans l'état).
async function modifierBrut(table, id, patch, { verrou = false, version = undefined } = {}) {
  const avant = verrou ? (version ?? (etat.brut[table].find((x) => x.id === id) || {}).updated_at) : undefined;
  const r = await etat.store.modifier(table, id, patch, avant);
  // La liste a pu être relue pendant l'attente : on retrouve la ligne après coup.
  const i = etat.brut[table].findIndex((x) => x.id === id);
  // Le résumé d'un dossier (total, encaissé) ne fait pas partie de la ligne renvoyée par la modification : on le garde.
  if (i >= 0) etat.brut[table][i] = table === "dossiers" ? { ...etat.brut[table][i], ...r } : r;
  else etat.brut[table].push(r);
  rebatir();
  // Une réservation aussi : la base répartit le reçu entre les services payés sur place (dossiers_resume.parts, migration 131).
  if ((table === "documents" || table === "paiements" || table === "reservations") && r.dossier_id) await actualiserResume(r.dossier_id);
  // Un dossier annulé ou rétabli : rien n'est plus imputé à ses services (migration 131), le résumé est relu.
  if (table === "dossiers" && patch && "annule" in patch) await actualiserResume(id);
  if (table === "reservations") await actualiserNets(r.id);
  return r;
}
export const modifier = (...a) => ecrire(() => modifierBrut(...a));

// Une écriture faite par une fonction de la base (migration 72 : demande_site_relier, whatsapp_relier_apres_demande). `fn` rend
// { resultat, lignes: { table: [lignes] } } : les lignes rendues (complètes ou en partie) remplacent les anciennes, comme modifier.
export const appliquerLignes = (fn) =>
  ecrire(async () => {
    const r = await fn();
    for (const [table, lignes] of Object.entries((r && r.lignes) || {})) {
      if (!Array.isArray(etat.brut[table])) continue;
      for (const l of lignes) {
        const i = etat.brut[table].findIndex((x) => x.id === l.id);
        if (i >= 0) etat.brut[table][i] = { ...etat.brut[table][i], ...l };
        else etat.brut[table].push(l);
      }
    }
    rebatir();
    return r;
  });

// Nom de la personne qui a modifié une ligne en dernier (colonne `modifie_par`), vide si inconnue.
export function nomModificateur(ligne) {
  const p = ligne && ligne.modifie_par ? etat.brut.profils.find((x) => x.user_id === ligne.modifie_par) : null;
  return p ? p.nom || p.email || "" : "";
}

// Enregistre une fiche sans écraser le travail d'une autre personne. `base` : la ligne telle que la personne l'a ouverte ; `valeurs` : ce que son
// formulaire écrit. Si la ligne a changé entre-temps, les deux saisies sont comparées champ par champ (conflit-calc.mjs) : ce que l'autre seul a changé
// reste, ce que la personne seule a changé s'écrit, et seul un champ changé des deux côtés est soumis à `arbitrer({ conflits, courante, par })`, qui
// renvoie « sien », « miens » ou null (renoncer : l'erreur porte `annule`). Sans colonne de version (avant la migration 24), rien n'est vérifié.
export async function modifierProtege(table, id, valeurs, { base, arbitrer }) {
  let patch = valeurs;
  let version = base && base.updated_at;
  let reference = base || {};
  for (let essai = 0; ; essai++) {
    try {
      return await modifier(table, id, patch, { verrou: true, version });
    } catch (err) {
      if (!err.conflit || essai >= 3) throw err;
      const neuf = await etat.store.charger();
      const courante = (neuf[table] || []).find((x) => x.id === id);
      if (!courante) throw err;
      const i = etat.brut[table].findIndex((x) => x.id === id);
      if (i >= 0) etat.brut[table][i] = table === "dossiers" ? { ...etat.brut[table][i], ...courante } : courante;
      rebatir();
      const f = fusionner(reference, patch, courante);
      let ecrire = f.patch;
      if (f.conflits.length) {
        const choix = await arbitrer({ conflits: f.conflits, courante, par: nomModificateur(courante) });
        if (!choix) throw Object.assign(new Error(tr("Enregistrement annulé : la fiche a été modifiée par quelqu'un d'autre.")), { annule: true });
        ecrire = appliquerChoix(f, choix, courante);
      }
      if (!Object.keys(ecrire).length) return courante;
      patch = ecrire;
      version = courante.updated_at;
      reference = courante;
    }
  }
}

async function supprimerBrut(table, id) {
  const avant = etat.brut[table].find((x) => x.id === id);
  await etat.store.supprimer(table, id);
  etat.brut[table] = etat.brut[table].filter((x) => x.id !== id);
  // Comme la base (on delete cascade) : le net d'une réservation part avec elle.
  if (table === "reservations") etat.brut.reservations_nets = (etat.brut.reservations_nets || []).filter((x) => x.reservation_id !== id);
  if ((table === "documents" || table === "paiements" || table === "reservations") && avant && avant.dossier_id) await actualiserResume(avant.dossier_id);
  if (table === "dossiers") {
    etat.brut.documents = etat.brut.documents.filter((d) => d.dossier_id !== id);
    etat.brut.paiements = etat.brut.paiements.filter((p) => p.dossier_id !== id);
  }
  rebatir();
}
export const supprimer = (...a) => ecrire(() => supprimerBrut(...a));

// `versionLue` : la version des réglages au moment où l'écran s'est ouvert. La synchronisation a pu apporter une version plus récente
// entre-temps : c'est bien celle que la personne a vue qui sert de référence, sinon son enregistrement écraserait l'autre sans le dire.
async function enregistrerReglagesBrut(valeur, versionLue, id = etat.entiteId) {
  const avant = versionLue ?? (etat.brut.reglages_maj || {})[id];
  // Images (lot L3) : aucune adresse signée ni de repli n'entre en base, une image inchangée garde sa valeur et sa référence Storage.
  valeur = deresoudreImages(valeur, etat.brut.reglages[id]);
  const maj = await etat.store.enregistrerReglages(id, valeur, avant);
  etat.brut.reglages[id] = valeur;
  if (maj) (etat.brut.reglages_maj ||= {})[id] = maj;
  rebatir();
}
export const enregistrerReglages = (...a) => ecrire(() => enregistrerReglagesBrut(...a));

// Administration (administrateur général seulement, la base le refuse aux autres)
// `modele` : un modèle métier (modeles-metier.mjs) qui donne la façon de travailler et des textes neutres. Sans modèle : réglages vides, comme avant.
export async function creerEntite(nom, slug, { modele = null, devise = "", cle = null } = {}) {
  // Lot L7 : les textes de départ dans la langue de l'organisation (français ou anglais).
  const depart = modele ? departModele(modele, { nom, devise, langue: (organisation() || {}).langue }) : null;
  // Réglages vides : la devise choisie à la création est gardée (sans elle, l'entreprise affichait tous ses montants dans une autre devise).
  const base = depart ? depart.reglages : completerReglages({ emetteur: { nom }, documents: { langue: langueOrganisation() === "en" ? "en" : "fr", civilite: true, numero_fiscal: true }, ...(devise ? { devise, listes: { devises: [...new Set([devise, "EUR", "USD"])] } } : {}) }, { langue: langueOrganisation() });
  // Migration 230 : un seul geste en base, dans une transaction, idempotent par sa clé (double clic, renvoi après coupure). Sans la
  // fonction (migration pas encore appliquée), l'ancien chemin ligne par ligne ci-dessous.
  if (etat.store.creerEntreprise) {
    const roles = ROLES_SYSTEME.map((r) => ({ nom: r.nom, description: r.description, portee: r.portee, permissions: [...r.permissions], tous_droits: !!r.tous_droits }));
    const id = await etat.store.creerEntreprise({ nom, slug, reglages: base, roles, catalogue: (depart && depart.catalogue) || [], cle });
    if (id) {
      await recharger();
      return etat.brut.entites.find((x) => x.id === id) || { id, nom, slug };
    }
  }
  const ordre = Math.max(0, ...etat.brut.entites.map((e) => e.ordre || 0)) + 1;
  const e = await etat.store.inserer("entites", { nom, slug, actif: true, ordre });
  await etat.store.enregistrerReglages(e.id, base);
  // `tous_droits` (migration 38) n'est écrit que si la base a déjà la colonne : avant la migration, l'insertion échouerait.
  // Sans aucun rôle chargé (première entreprise d'un nouveau client), la base a forcément la colonne : les organisations (migration 42) viennent après.
  const avecTousDroits = etat.brut.roles.some((r) => "tous_droits" in r) || (!etat.brut.roles.length && organisation() !== null);
  for (const r of ROLES_SYSTEME) etat.brut.roles.push(await etat.store.inserer("roles", { entite_id: e.id, nom: r.nom, description: r.description, portee: r.portee, permissions: r.permissions, systeme: true, ...(avecTousDroits ? { tous_droits: !!r.tous_droits } : {}) }));
  // Catalogue d'exemple du modèle (formules sans prix), comme installer_entreprise (migration 45).
  for (const [i, c] of ((depart && depart.catalogue) || []).entries()) etat.brut.catalogue.push(await etat.store.inserer("catalogue", { entite_id: e.id, ...c, ordre: i + 1, actif: true }));
  etat.brut.entites.push(e);
  etat.brut.reglages[e.id] = base;
  rebatir();
  return e;
}

// Mise en route d'un client (éditeur du logiciel, migration 45) : sa première entreprise, prête, depuis un modèle métier.
// L'éditeur n'y a ensuite aucun accès : rien n'est ajouté à son état.
export async function installerClient(organisationId, { nom, modele, devise }) {
  if (!etat.store.installerEntreprise) throw new Error(tr("Indisponible"));
  const depart = departModele(modele, { nom, devise, langue: ((etat.brut.organisations || []).find((o) => o.id === organisationId) || {}).langue });
  return etat.store.installerEntreprise({ organisation: organisationId, nom, slug: codeCourt(nom), ...depart });
}

// Le pays choisi pour un client neuf, avec l'indicatif, le format et la devise qu'il propose (migration 243). false : la base ne peut pas encore.
export const reglerContexteClient = (organisationId, champs) => (etat.store.reglerContexteClient ? etat.store.reglerContexteClient(organisationId, champs) : Promise.resolve(false));

async function modifierEntiteBrut(id, patch) {
  const r = await etat.store.modifier("entites", id, patch);
  const i = etat.brut.entites.findIndex((x) => x.id === id);
  etat.brut.entites[i] = r;
  rebatir();
}
export const modifierEntite = (...a) => ecrire(() => modifierEntiteBrut(...a));

// L'organisation de la personne connectée (migration 42) : null tant que la base n'a pas la migration.
// L'éditeur du logiciel lit toutes les organisations : on prend celle de son propre compte, jamais la première venue.
// Langue de l'organisation (organisations.langue) : celle des textes de départ d'une entreprise (lot L3, defauts.mjs).
const langueOrganisation = () => (organisation() || {}).langue || "fr";
export const organisation = () => {
  const liste = (etat.brut && etat.brut.organisations) || [];
  const mienne = etat.moi && etat.moi.organisation_id;
  return (mienne ? liste.find((o) => o.id === mienne) : liste.length === 1 ? liste[0] : null) || null;
};
// Nom, fuseau, langue et libellé du rôle d'administration (migration 44) : l'administrateur de l'organisation seul (la base refuse le statut
// et les options payantes). Un libellé vide redevient null (libellé neutre) ; il n'est envoyé que si la base a la colonne.
async function modifierOrganisationBrut(patch) {
  const o = organisation();
  if (!o) throw new Error(tr("Réglages de l'organisation indisponibles : la base n'a pas encore la migration 42."));
  const champs = Object.fromEntries(Object.entries(patch).filter(([k]) => ["nom", "fuseau", "langue"].includes(k) || (k === "libelle_admin" && "libelle_admin" in o)));
  if ("libelle_admin" in champs) champs.libelle_admin = String(champs.libelle_admin || "").trim().slice(0, 60) || null;
  const r = await etat.store.modifier("organisations", o.id, champs);
  etat.brut.organisations = [{ ...o, ...r }];
  rebatir();
}
export const modifierOrganisation = (...a) => ecrire(() => modifierOrganisationBrut(...a));

// Cette organisation a-t-elle l'usage du thaï (V-11, pays.mjs) ? Sinon aucun texte, champ ni réglage thaï ne s'affiche.
const usages = () => ({ pays: contexteDe(organisation()).pays, profils: [etat.moi, ...((etat.brut && etat.brut.profils) || [])] });
export const thaiPresent = () => thaiUtile(usages());
export const linePresent = () => lineUtile(usages());

// Organisation de l'entreprise ouverte (celle de la personne connectée à défaut) : choisit les exemples de Lanta ou neutres (exemples.mjs).
export const organisationActiveId = () => (etat.brut && (entiteActive() || {}).organisation_id) || (organisation() || {}).id || null;
export const exemple = (cle, vars) => tr(exempleDe(cle, organisationActiveId()), vars);

// « Partage ses clients avec » (migration 46), réglé dans Administration par l'administration générale.
export async function partagerClients(sourceId, cibleId, actif) {
  await etat.store.partagerClients(sourceId, cibleId, actif);
  const autres = (etat.brut.partages_clients || []).filter((p) => !(p.source_id === sourceId && p.cible_id === cibleId));
  etat.brut.partages_clients = actif ? [...autres, { source_id: sourceId, cible_id: cibleId }] : autres;
  rebatir();
}

export async function definirAcces(userId, entiteId, roleId) {
  if (roleId) {
    await etat.store.donnerAcces(userId, entiteId, roleId);
    const m = etat.brut.membres.find((x) => x.user_id === userId && x.entite_id === entiteId);
    if (m) m.role_id = roleId;
    else etat.brut.membres.push({ user_id: userId, entite_id: entiteId, role_id: roleId });
  } else {
    await etat.store.retirerAcces(userId, entiteId);
    etat.brut.membres = etat.brut.membres.filter((x) => !(x.user_id === userId && x.entite_id === entiteId));
  }
}

async function modifierProfilBrut(userId, patch) {
  await etat.store.modifierProfil(userId, patch);
  Object.assign(etat.brut.profils.find((p) => p.user_id === userId), patch);
  if (etat.moi && etat.moi.user_id === userId) Object.assign(etat.moi, patch);
}
export const modifierProfil = (...a) => ecrire(() => modifierProfilBrut(...a));

export const equipe = () => etat.store.equipe(etat.entiteId);

// Comptes de l'équipe (administratrice générale) : fonction « invitation » côté serveur. Renvoie sa réponse ou { erreur }.
export async function invitation(corps) {
  if (!etat.store.invitation) return { erreur: "indisponible" };
  const r = await etat.store.invitation(corps);
  // Compte créé, même si son profil ou ses accès ont échoué (r.user_id) : la liste le montre pour qu'on règle le reste à la main.
  if (r && (!r.erreur || r.user_id) && corps.action !== "lien_mot_de_passe") await recharger();
  return r || { erreur: "indisponible" };
}
export const historiqueReglages = () => (etat.store.historiqueReglages ? etat.store.historiqueReglages(etat.entiteId) : Promise.resolve(null));

export const resumes = () => etat.db.dossiers.map((d) => resume(d, etat.db, etat.db.reglages));
export const resumeDossier = (id) => {
  const d = etat.db.dossiers.find((x) => x.id === id);
  return d ? resume(d, etat.db, etat.db.reglages) : null;
};
// Le résumé d'un dossier de n'importe quelle entreprise lue (écran WhatsApp, 29.11.2026 : répondre de n'importe où), calculé sur une copie de
// travail de son entreprise, comme rebatir. Sans le droit de voir les montants dans cette entreprise : null (rien n'est montré).
export const resumeDossierDans = (id) => {
  const d = (etat.brut.dossiers || []).find((x) => x.id === id);
  if (!d) return null;
  if (d.entite_id === etat.entiteId) return resumeDossier(id);
  if (!permissionsDans(contexte(), d.entite_id).includes("finances.voir")) return null;
  const e = d.entite_id;
  const db = {};
  for (const t of TABLES) db[t] = (etat.brut[t] || []).filter((r) => r.entite_id === e);
  db.clients = clientsDeLEntreprise({ clients: etat.brut.clients || [], dossiers: db.dossiers, entiteId: e });
  db.reglages = resoudreImages(completerReglages(etat.brut.reglages[e], { langue: langueOrganisation() }));
  db.roles = etat.brut.roles.filter((r) => r.entite_id === e);
  // Exemples en gris de l'organisation (lot L3) : ceux de l'île si ses réglages le disent (exemples.mjs).
  noterExemples(organisationActiveId(), db.reglages.exemples);
  return resume(d, db, db.reglages);
};

const sansAccents = (s) => (s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

// Recherche de clients de l'entreprise active : tous les mots saisis doivent apparaître dans le nom, le téléphone,
// l'e-mail ou l'adresse. Sans saisie, les clients ayant eu un dossier récemment. Asynchrone pour pouvoir passer
// à une recherche côté serveur quand les clients seront trop nombreux pour tenir dans le navigateur.
export async function chercherClients(q, limite = 8) {
  const mots = sansAccents(q).split(/\s+/).filter(Boolean);
  if (!mots.length) {
    const dernier = new Map();
    for (const d of etat.db.dossiers) if (!dernier.has(d.client_id) || d.created_at > dernier.get(d.client_id)) dernier.set(d.client_id, d.created_at);
    // Sans saisie : les clients récents d'ici seulement. Les fiches partagées viennent quand on tape un nom.
    return etat.db.clients.filter((c) => !c.nom_seul).sort((a, b) => (dernier.get(b.id) || "").localeCompare(dernier.get(a.id) || "") || nomClient(a).localeCompare(nomClient(b))).slice(0, limite);
  }
  // Chargé à la première lettre : rien de plus au premier écran. Sans lui (coupure), la recherche mot à mot d'avant.
  const regle = await import("./dossiers-recherche-calc.mjs").then((m) => m.clientCorrespond, () => null);
  return clientsProposes()
    .map((c) => {
      const nom = sansAccents(nomClient(c));
      const trouve = regle ? regle({ nom: nomClient(c), telephone: c.telephone, autres: [c.email, c.adresse] }, q) : mots.every((m) => `${nom} ${sansAccents(`${c.telephone} ${c.email} ${c.adresse}`)}`.includes(m));
      if (!trouve) return null;
      return { c, rang: mots.every((m) => nom.startsWith(m) || nom.includes(` ${m}`)) ? 0 : 1 };
    })
    .filter(Boolean)
    // À rang égal, les fiches d'ici avant les fiches partagées.
    .sort((a, b) => a.rang - b.rang || Number(clientEtranger(a.c)) - Number(clientEtranger(b.c)) || nomClient(a.c).localeCompare(nomClient(b.c)))
    .slice(0, limite)
    .map((x) => x.c);
}

// ---- Fiches clients partagées (migration 46) -------------------------------------------------------------------------------
// Une entreprise « partage ses clients avec » d'autres de l'organisation (ZTP vers Secret et Taxi chez Zwald). Dans la cible,
// l'administration trouve et choisit ces fiches (recherche, choix du client, collages) ; l'assistante jamais. La base garantit la même règle.
// Migration 63 : entre Secret et Taxi, le partage réciproque ouvre aussi la fiche à qui lit tous les clients de la source et écrit des dossiers
// dans la cible (Mook comprise, dans ses droits). ZTP reste réservé à l'administration.
const reciproqueUnifie = (a, b) => {
  const ea = etat.brut.entites.find((e) => e.id === a);
  const eb = etat.brut.entites.find((e) => e.id === b);
  return !!marqueUnifiee(ea) && !!marqueUnifiee(eb) && marqueUnifiee(ea) !== marqueUnifiee(eb) && partageReciproque(etat.brut.partages_clients || [], a, b);
};
export const partageClientsPermis = (sourceId, cibleId = etat.entiteId) =>
  !!etat.brut && partageClientsPermisUnifie({ superAdmin: estSuperAdmin(), permissionsSource: permissionsDe(sourceId), permissionsCible: permissionsDe(cibleId), voitToutSource: voitTout(contexte(), sourceId), reciproque: reciproqueUnifie(sourceId, cibleId) });
// Les fiches des entreprises qui partagent avec `entiteId`, quand la personne peut s'en servir.
export const clientsPartages = (entiteId = etat.entiteId) =>
  etat.brut ? partagesCalc({ clients: etat.brut.clients || [], partages: etat.brut.partages_clients || [], entiteId, permis: (s) => partageClientsPermis(s, entiteId) }) : [];
// Les fiches que l'on choisit dans `entiteId` : les siennes, puis les fiches partagées.
export const clientsProposes = (entiteId = etat.entiteId) => {
  const propres = entiteId === etat.entiteId && etat.db ? etat.db.clients : clientsDeLEntreprise({ clients: (etat.brut && etat.brut.clients) || [], dossiers: (etat.brut && etat.brut.dossiers) || [], entiteId });
  return proposesCalc(propres, clientsPartages(entiteId));
};
// Une fiche par son identifiant : celles de l'entreprise, puis les fiches partagées (un client ZTP choisi pour un nouveau dossier Secret).
export const clientParId = (id) => (id && ((etat.db && etat.db.clients.find((c) => c.id === id)) || clientsPartages().find((c) => c.id === id))) || null;
export const clientEtranger = (c) => etrangerCalc(c, etat.entiteId);
// L'étiquette d'une fiche partagée : le sigle de son entreprise (« ZTP »). Vide pour une fiche d'ici.
export const nomEntreprise = (id) => ((etat.brut && etat.brut.entites.find((e) => e.id === id)) || {}).nom || "";
export const sigleDe = (entiteId) => sigleEntreprise(nomEntreprise(entiteId));
export const etiquetteClient = (c) => (clientEtranger(c) ? sigleDe(c.entite_id) : "");

export const nomClient = (c) => (c ? [c.prenom, c.nom].filter(Boolean).join(" ") : tr("Client inconnu"));

export function naviguer(hash) {
  if (location.hash === hash) window.dispatchEvent(new HashChangeEvent("hashchange"));
  else location.hash = hash;
}

export function imprimer(feuille, nomFichier) {
  const zone = document.createElement("div");
  zone.id = "zone-impression";
  zone.append(feuille.cloneNode(true));
  document.body.append(zone);
  const titre = document.title;
  document.title = nomFichier;
  const fin = () => {
    zone.remove();
    document.title = titre;
    window.removeEventListener("afterprint", fin);
  };
  window.addEventListener("afterprint", fin);
  window.print();
}

// ---- Partenaires ----------------------------------------------------------------------------------------------
// Les nets et les coordonnées bancaires sont dans des tables à part : la base ne les envoie qu'avec le droit
// « partenaires.nets », donc ces listes sont simplement vides pour les autres.
// Identifiants des dossiers annulés : leurs réservations ne comptent plus dans l'agenda, le dû aux partenaires et la feuille du jour.
export const dossiersAnnules = () => new Set(etat.db.dossiers.filter((d) => d.annule).map((d) => d.id));
// Les tâches d'un dossier annulé n'ont plus à être faites : masquées des listes de travail (Mes tâches, Toute l'équipe, tableau de bord, pastille du menu),
// elles restent sur la fiche du dossier et reviennent si le dossier est rétabli (audit n° 77).
export const tacheActive = (t, annules) => !t.fait && !(t.dossier_id && annules.has(t.dossier_id));
// Les suppressions de tâches demandées et pas encore écrites (views/taches.mjs), gardées dans ce navigateur, personne par personne. Ici pour que la
// pastille du menu les connaisse sans charger l'écran Tâches au démarrage.
export const cleTachesASupprimer = () => `gestion-taches-a-supprimer:${etat.session ? etat.session.id : ""}`;
export function tachesASupprimer() {
  try {
    return JSON.parse(localStorage.getItem(cleTachesASupprimer()) || "[]");
  } catch {
    return [];
  }
}
// Ce qui attendait au premier affichage du menu : seul cela est repris. Lu plus tard, la liste contiendrait la suppression en cours d'un autre onglet,
// que son « Annuler » ne pourrait plus empêcher.
let laissees = null;
export const tachesLaisseesAuLancement = () => (laissees ||= tachesASupprimer());
export const partenaireDe = (id) => (id && etat.db.partenaires.find((p) => p.id === id)) || null;
export const nomPartenaire = (id) => (partenaireDe(id) || {}).nom || "";
export const netPrestation = (p) => etat.db.prestations_nets.find((n) => n.prestation_id === p.id) || null;
export const netTrajet = (t) => etat.db.trajets_nets.find((n) => n.trajet_id === t.id) || null;
export const privePartenaire = (p) => etat.db.partenaires_prives.find((n) => n.partenaire_id === p.id) || null;
export const netReservation = (r) => etat.db.reservations_nets.find((n) => n.reservation_id === r.id) || null;

// ---- Hôtels situés (migration 48) ------------------------------------------------------------------------------------------------
// Lus à la demande (écran « Prix et horaires », « Coller une demande ») et gardés pour l'entreprise active. `disponible` faux : la table
// manque (migration pas encore appliquée), l'outil marche sans mémoire des hôtels.
const hotels = { entiteId: null, lignes: [], disponible: true, enCours: null };
export async function chargerHotelsLieux({ force = false } = {}) {
  const e = etat.entiteId;
  if (!e || !etat.store || typeof etat.store.hotelsLieux !== "function") return [];
  if (!force && hotels.entiteId === e) return hotels.lignes;
  if (hotels.enCours && hotels.enCours.e === e) return hotels.enCours.p;
  const p = etat.store
    .hotelsLieux(e)
    .then((lignes) => {
      Object.assign(hotels, { entiteId: e, lignes: lignes || [], disponible: lignes !== null, enCours: null });
      return hotels.lignes;
    })
    .catch(() => {
      Object.assign(hotels, { entiteId: e, lignes: [], disponible: false, enCours: null });
      return [];
    });
  hotels.enCours = { e, p };
  return p;
}
export const hotelsLieux = () => (hotels.entiteId === etat.entiteId ? hotels.lignes : []);
export const tableHotelsDisponible = () => hotels.disponible;
// La plage ou le quartier noté pour un hôtel, pour proposer la zone de pickup (« Relax Bay »).
export const zoneDeHotel = (nom) => {
  const l = hotelConnu(nom, hotelsLieux());
  return l ? l.zone || "" : "";
};
// Enregistre un hôtel situé (par la recherche ou par la personne) et garde la ligne rendue par la base.
export async function enregistrerHotelLieu(ligne) {
  const e = etat.entiteId;
  const l = await etat.store.enregistrerHotelLieu(e, ligne);
  if (hotels.entiteId === e) hotels.lignes = [...hotels.lignes.filter((x) => x.cle !== l.cle), l];
  return l;
}

// Enregistre ou crée la ligne liée d'un élément (net d'une prestation, net d'un trajet, données privées d'un partenaire).
// Une ligne d'import de brochure en une transaction (migration 124) : la base écrit le tarif ou le trajet, sa ligne enfant et ses nets, ou rien.
// Les lignes rendues prennent leur place dans l'état. `op` : { table, action, id?, valeurs, enfant?, nets? } (planBrochure).
export async function ecrireLigneBrochure(op) {
  return ecrire(async () => {
    const r = await etat.store.brochureEcrire({ entite_id: etat.entiteId, table: op.table, action: op.action, id: op.id || null, valeurs: op.valeurs || {}, enfant: op.enfant ? { id: op.enfant.id, valeurs: op.enfant.valeurs } : null, nets: op.nets ? { valeurs: op.nets.valeurs } : null });
    const placer = (table, ligne) => {
      if (!ligne || !etat.brut[table]) return;
      const i = etat.brut[table].findIndex((x) => x.id === ligne.id);
      if (i >= 0) etat.brut[table][i] = ligne;
      else etat.brut[table].push(ligne);
    };
    placer(op.table, r && r.ligne);
    placer("prestations", r && r.enfant);
    placer(op.table === "prestations" ? "prestations_nets" : "trajets_nets", r && r.nets);
    rebatir();
    return r;
  });
}

// Payer un partenaire et annuler un paiement (migration 236) : la base fait tout d'un bloc et rend les lignes de nets écrites, posées ici.
const poserNets = (lus) => {
  const set = new Set((lus || []).map((x) => x.reservation_id));
  if (!set.size) return;
  etat.brut.reservations_nets = [...etat.brut.reservations_nets.filter((x) => !set.has(x.reservation_id)), ...lus];
  rebatir();
};
export async function payerNets(paiement) {
  poserNets(await etat.store.netsPayer(paiement));
}
// La réponse à une sortie en banque en attente sur un service : { reservation_id, vu, meme } (nets_trancher_sorties, migration 255).
// Rend les lignes de nets après l'appel : l'écran les compare à ce qu'il affichait pour dire si la réponse a écrit quelque chose.
export async function trancherSortiesNets(reponse) {
  const lus = await etat.store.netsTrancherSorties(reponse);
  poserNets(lus);
  return lus || [];
}
// Rend les lignes de nets après l'appel : l'écran compare au montant vu pour dire si quelque chose a vraiment été annulé (R404-20).
export async function annulerPaiementNets(vus) {
  const lus = await etat.store.netsAnnulerPaiement(vus);
  poserNets(lus);
  return lus || [];
}
// Relit les nets de ces services en base : après un refus « ce service a changé », ou une réponse perdue, l'écran montre ce qui est vrai.
// Rend faux quand la lecture a échoué, ou quand une ligne demandée n'est pas revenue : avant un paiement, l'écran ne s'appuie pas sur ce qu'il
// avait (R465-C07, E01).
export async function relireNets(reservationIds) {
  if (typeof etat.store.netsReservations !== "function") return true;
  try {
    const ids = [].concat(reservationIds).filter(Boolean);
    const lus = (await etat.store.netsReservations(ids)) || [];
    poserNets(lus);
    return ids.every((id) => lus.some((n) => n.reservation_id === id));
  } catch {
    // Hors ligne : la prochaine synchronisation relira.
    return false;
  }
}

// Pour les modules d'écran chargés à la demande qui corrigent une copie en mémoire (views/etat-reservations.mjs) : refait `etat.db`.
export const rebatirDonnees = () => rebatir();

// Dans l'entreprise de la fiche, pas dans celle du menu : revenir à la Comptabilité pendant l'enregistrement change le menu entre deux écritures.
export async function enregistrerLie(table, cle, parentId, valeurs) {
  const existante = etat.brut[table].find((r) => r[cle] === parentId);
  if (existante) return modifier(table, existante.id, valeurs);
  const parent = (etat.brut[{ reservation_id: "reservations", partenaire_id: "partenaires", prestation_id: "prestations", trajet_id: "trajets" }[cle]] || []).find((r) => r.id === parentId);
  return inserer(table, { [cle]: parentId, ...valeurs, ...(parent && parent.entite_id ? { entite_id: parent.entite_id } : {}) });
}
