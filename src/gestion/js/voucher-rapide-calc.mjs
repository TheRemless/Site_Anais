// Écran « Nouveau voucher » de VIP Taxi Lanta (12.11.2026) : la logique pure, sans DOM, testée dans tests/gestion-voucher-rapide.test.js.
// L'assistante d'Anaïs (Mook) parle thaï : l'écran est en thaï, le voucher reste en anglais. Elle saisit la course telle qu'elle l'a
// convenue (prise en charge et dépose presque toujours à l'hôtel, donc hors catalogue) et envoie l'image à Anaïs, qui la transmet au client.

import { RETOUR_DEPART, lireDuree, dureeInvalide, libelleRetourDepart } from "./trajet-calc.mjs";
import { estTaxi } from "./taxi-calc.mjs";
import { prestataires } from "./apporteurs-calc.mjs";
import { siegesLus, siegesChoisis } from "./sieges-calc.mjs";
import { nettoyerTelephone } from "./partenaires-calc.mjs";
import { verifierTelephoneClient } from "./client-calc.mjs";
import { lireMontant } from "./montant-calc.mjs";

// Droit d'interface : la personne qui l'a ne voit, dans une entreprise en mode taxi, que cet écran. Il n'est jamais dans « tous les droits ».
export const DROIT_VOUCHER_SEUL = "vouchers.seul";

// Logo du voucher (Jérémy, 18.11.2026) : Mook fait aussi des vouchers de transfert sous le logo de Secret Travel & Tour, pour des taxis
// indépendants. Le dossier, la course et le voucher vont dans l'entreprise du logo choisi, avec ses réglages, sa numérotation et les droits
// qu'elle y a. Proposées : l'entreprise Taxi de l'écran (`origine`, toujours la première, choisie par défaut), puis chaque entreprise en mode
// excursions où la personne crée clients, dossiers et documents. Ni une autre entreprise Taxi, ni une agence de voyages sur mesure (Zwald).
// `permissions(id)` : les droits de la personne dans l'entreprise ; `reglages(id)` : ses réglages.
export const DROITS_CREATION_VOUCHER = ["clients.ecrire", "dossiers.ecrire", "documents.ecrire"];
export function entreprisesVoucher({ entites = [], origine, permissions = () => [], reglages = () => null }) {
  const o = entites.find((e) => e.id === origine);
  if (!o) return [];
  const autres = entites.filter((e) => {
    if (e.id === origine || e.actif === false) return false;
    const r = reglages(e.id) || {};
    const droits = permissions(e.id) || [];
    return r.fonctionnement === "excursions" && !estTaxi(r) && DROITS_CREATION_VOUCHER.every((d) => droits.includes(d));
  });
  return [o, ...autres].map((e) => ({ id: e.id, nom: e.nom }));
}

// Textes de l'écran, en thaï simple. Le français en commentaire sert à la relecture par Anaïs et Mook.
export const TH = {
  titre: "วอยเชอร์ใหม่", // Nouveau voucher
  titre_modif: "แก้ไขวอยเชอร์", // Modifier le voucher
  // Logo du voucher (18.11.2026) : VIP Taxi Lanta pour Mr. Brown, Secret Travel & Tour pour un taxi indépendant. Les noms de marque restent en anglais.
  marque: "โลโก้บนวอยเชอร์", // Logo sur le voucher
  marque_aide: "เลือกบริษัทที่จะอยู่บนวอยเชอร์ ลูกค้าจ่ายเงินให้คนขับเหมือนกัน", // Choisir l'entreprise qui figure sur le voucher. Dans les deux cas, le client paie le chauffeur
  nom: "ชื่อลูกค้า", // Nom du client
  telephone: "เบอร์ WhatsApp ลูกค้า", // WhatsApp du client
  telephone_aide: "ไม่บังคับ ใส่รหัสประเทศ เช่น +44 7700 900123", // Facultatif, avec l'indicatif du pays, par exemple +44 7700 900123
  client_connu: "ลูกค้าเดิม", // Client déjà connu
  utiliser_client: "ใช้ลูกค้านี้", // Utiliser ce client
  date: "วันที่", // Date
  pickup: "จุดรับ", // Lieu de prise en charge
  heure: "เวลารับ", // Heure de prise en charge
  dropoff: "จุดส่ง", // Lieu de dépose
  // Retour au point de départ (16.11.2026), textes à faire relire par Mook comme les autres.
  trajet: "แบบการเดินทาง", // Type de trajet
  trajet_simple: "เที่ยวเดียว ไปส่งที่อื่น", // Aller simple, dépose ailleurs
  trajet_retour: "ไปแล้วกลับมาจุดรับเดิม", // Aller puis retour au lieu de prise en charge
  trajet_aide: "ลูกค้าไปเที่ยวหรือไปทำธุระ แล้วคนขับพากลับมาที่เดิม", // Le client fait un tour ou une course, puis le chauffeur le ramène au même endroit
  programme: "แผนการเดินทาง", // Programme
  programme_aide: "ลูกค้าจะไปที่ไหน ทำอะไร พิมพ์เป็นภาษาอังกฤษ เช่น Old Town and viewpoint tour", // Où va le client, ce qu'il fait, en anglais, par exemple…
  duree: "ใช้เวลาประมาณกี่ชั่วโมง", // Environ combien d'heures
  duree_aide: "ไม่บังคับ ตัวเลข เช่น 3 ถ้าไม่ทราบ เว้นว่าง", // Facultatif, un nombre, par exemple 3. Si on ne sait pas, laisser vide
  vol: "เลขเที่ยวบินหรือเรือ", // Numéro de vol ou de bateau
  vol_aide: "ถ้ารับหรือส่งที่สนามบินหรือท่าเรือ เช่น FD3217 ถ้าไม่มี เว้นว่าง", // Si prise en charge ou dépose à l'aéroport ou au port, par exemple FD3217. Sinon, laisser vide
  adultes: "ผู้ใหญ่", // Adultes
  enfants: "เด็ก", // Enfants
  bagages: "กระเป๋า", // Bagages
  bagages_aide: "ตัวเลข เช่น 3", // Un nombre, par exemple 3
  sieges: "คาร์ซีทเด็ก", // Sièges enfant (child seats)
  sieges_aide: "จำนวนคาร์ซีทเด็ก", // Nombre de sièges enfant
  sieges_bebe: "คาร์ซีทเด็กเล็ก", // Sièges bébé (baby seats)
  sieges_bebe_aide: "จำนวนคาร์ซีทสำหรับเด็กเล็ก", // Nombre de sièges bébé
  sans_siege: "ไม่ต้องใช้คาร์ซีท", // Aucun siège enfant ni bébé enfant ou bébé. Laisser vide si aucun
  prix: "ราคารวม (บาท)", // Prix total (bahts)
  prix_aide: "ลูกค้าจ่ายเงินสดให้คนขับ", // Le client paie en espèces au chauffeur
  anglais_aide: "พิมพ์เป็นภาษาอังกฤษ", // Écrire en anglais
  apercu: "ดูตัวอย่าง", // Voir l'aperçu
  modifier: "แก้ไข", // Modifier
  creer: "สร้างและส่งให้ {responsable}", // Créer et envoyer à {responsable}
  enregistrer: "บันทึกและส่งให้ {responsable}", // Enregistrer et envoyer à {responsable}
  envoyer: "ส่งรูปให้ {responsable}", // Envoyer l'image à {responsable}
  enregistrer_image: "บันทึกรูป", // Enregistrer l'image
  ouvrir_chat: "เปิดแชท {responsable}", // Ouvrir la conversation {de_responsable}
  nouveau: "สร้างใบใหม่", // Faire un nouveau voucher
  annuler: "ยกเลิก", // Annuler
  retour: "กลับ", // Retour
  derniers: "วอยเชอร์ล่าสุด", // Derniers vouchers
  aucun: "ยังไม่มีวอยเชอร์", // Pas encore de voucher
  renvoyer: "ส่งอีกครั้ง", // Renvoyer
  annule: "ยกเลิกแล้ว", // Annulé
  creation: "กำลังสร้าง…", // Création…
  preparation: "กำลังทำรูป…", // Préparation de l'image…
  cree: "สร้างวอยเชอร์แล้ว", // Voucher créé
  modifie: "บันทึกแล้ว", // Enregistré
  choisir_anais: "ใน WhatsApp เลือก {responsable} แล้วกดส่ง", // Dans WhatsApp, choisir {responsable} puis envoyer
  partage_impossible: "โทรศัพท์นี้ส่งรูปตรงๆ ไม่ได้ กดบันทึกรูป แล้วส่งใน WhatsApp", // Ce téléphone ne peut pas envoyer l'image directement : enregistrer l'image puis l'envoyer dans WhatsApp
  partage_echec: "ส่งรูปไม่สำเร็จ กดบันทึกรูป แล้วส่งใน WhatsApp", // L'envoi de l'image a échoué : enregistrer l'image puis l'envoyer dans WhatsApp
  image_copiee: "คัดลอกรูปแล้ว วางในแชท {responsable}", // Image copiée, la coller dans la conversation {de_responsable}
  echec: "ไม่สำเร็จ ลองอีกครั้ง", // Échec, réessayer
  image_echec: "ทำรูปไม่สำเร็จ", // L'image n'a pas pu être faite
  reessayer: "ลองทำรูปอีกครั้ง", // Refaire l'image
  deconnexion: "ออกจากระบบ", // Se déconnecter
  // Erreurs, sous le champ concerné
  e_vide: "กรุณากรอกช่องนี้", // Remplir ce champ
  e_thai: "กรุณาพิมพ์เป็นภาษาอังกฤษ ลูกค้าอ่านภาษาไทยไม่ได้", // Écrire en anglais : le client ne lit pas le thaï
  e_date: "กรุณาเลือกวันที่", // Choisir la date
  e_heure: "กรุณาเลือกเวลา", // Choisir l'heure
  e_adultes: "อย่างน้อย 1 คน", // Au moins 1 personne
  e_nombre: "กรุณากรอกเป็นตัวเลข", // Écrire un nombre
  e_prix: "กรุณากรอกราคาเป็นตัวเลข", // Écrire le prix en chiffres
  e_sieges: "คาร์ซีทมากกว่าจำนวนเด็ก", // Plus de sièges que d'enfants
  e_sieges_choix: "มีเด็ก: ใส่จำนวนคาร์ซีทเด็กหรือคาร์ซีทเด็กเล็ก หรือเลือก ไม่ต้องใช้คาร์ซีท", // Un enfant : nombre de sièges enfant ou bébé, ou « aucun siège »
  e_tel: "เบอร์ไม่ถูกต้อง", // Numéro incorrect
  e_duree: "กรุณากรอกจำนวนชั่วโมงเป็นตัวเลข เช่น 3", // Écrire le nombre d'heures en chiffres, par exemple 3
  // Remarque et note interne (19.11.2026), à relire par Mook comme les autres textes thaïs.
  remarques: "หมายเหตุบนใบยืนยัน", // Remarque sur la Booking confirmation
  remarques_aide: "ไม่บังคับ ลูกค้าจะเห็น พิมพ์เป็นภาษาอังกฤษ เช่น 50th birthday", // Facultatif. Le client la voit. Écrire en anglais, par exemple 50th birthday
  notes: "บันทึกภายใน", // Note interne
  notes_aide: "ไม่บังคับ ไม่พิมพ์บนวอยเชอร์ ลูกค้าไม่เห็น เขียนภาษาไทยได้", // Facultatif. Jamais imprimée, le client ne la voit pas. Le thaï est accepté
};

// Le voucher est en anglais : un mot en écriture thaïe y serait illisible pour le client.
export const contientThai = (s) => /[฀-๿]/.test(String(s || ""));

// « 2,700 », « 2'700 », « 2 700 » ou « 2700.50 » : le prix tapé, ou null s'il ne se lit pas comme un nombre positif.
export function prixSaisi(texte) {
  // Le baht écrit à côté du nombre est retiré, puis le montant se lit comme partout (montant-calc.mjs).
  const { valeur } = lireMontant(String(texte ?? "").replace(/บาท|thb|฿/gi, ""));
  return valeur > 0 ? valeur : null;
}

const entier = (v) => {
  const t = String(v ?? "").trim();
  if (t === "") return 0;
  return /^\d+$/.test(t) ? Number(t) : NaN;
};

// Valeurs vides d'un nouveau voucher. Deux adultes par défaut : la plupart des courses (prix pour 1 à 2 personnes dans le catalogue).
// Le numéro de vol ou de bateau et les sièges enfant ou bébé (13.11.2026) : ce que le formulaire taxi du site demande au client.
// Le WhatsApp du client et le client déjà connu choisi d'un tap (13.11.2026) : plus de nouveau client à chaque course.
// `trajet` : vide pour un aller simple, « retour_depart » pour un retour au point de départ (programme et durée à la place du drop-off).
// `remarques` : imprimée sur la Booking confirmation (« REMARKS »), en anglais ; `notes` : la note interne du dossier, jamais imprimée (19.11.2026).
export const valeursVides = () => ({ nom: "", telephone: "", client_id: "", date: "", pickup: "", heure: "", trajet: "", dropoff: "", programme: "", duree: "", vol: "", adultes: "2", enfants: "", bagages: "", sieges: "", sieges_bebe: "", sans_siege: "", prix: "", remarques: "", notes: "" });
export const estRetour = (v) => (v && v.trajet) === RETOUR_DEPART;

// Dans l'ordre de l'écran : la première erreur reçoit le focus.
export const CHAMPS = ["nom", "telephone", "date", "pickup", "heure", "trajet", "dropoff", "programme", "duree", "vol", "adultes", "enfants", "bagages", "sieges", "sieges_bebe", "sans_siege", "prix", "remarques", "notes"];

// WhatsApp facultatif : vide, ou un numéro d'au moins 8 chiffres, sans lettres (« +66 81 234 5678 », « 0812345678 »).
// Un numéro collé depuis un iPhone (trait d'union insécable, marques de sens) est d'abord remis en caractères ordinaires (nettoyerTelephone).
// Un numéro international (« + » ou « 00 ») suit la règle de la fiche client et de la base (verifierTelephoneClient, migration 129) : un
// numéro coupé ou trop long est refusé ici, jamais par la base après coup (relecture de la PR 356, point 5).
export const telephoneValide = (t) => {
  const s = nettoyerTelephone(t).trim();
  if (!s) return true;
  if (/[^\d\s+().-]/.test(s) || s.replace(/\D/g, "").length < 8) return false;
  return /^(\+|00)/.test(s) ? verifierTelephoneClient(s).ok : true;
};

export const RE_LIEU = /[\p{L}\p{N}]/u;
// Contrôle avant l'aperçu : { champ: code d'erreur } (codes de TH, « e_… »). Vide = tout est bon.
// `avant` : la réservation d'une course déjà créée que l'on corrige (null pour une nouvelle course). Le choix des sièges n'y est exigé que si
// les enfants changent ou si un choix déjà posé est effacé, comme siegesExiges de la fiche de réservation (relecture de la PR 327).
export function erreursVoucher(v, { avant = null } = {}) {
  const e = {};
  // Retour au point de départ : pas de drop-off, mais un programme obligatoire (en anglais, il s'imprime) et une durée lisible si elle est donnée.
  for (const c of ["nom", "pickup", estRetour(v) ? "programme" : "dropoff"]) {
    const t = String(v[c] || "").trim();
    // Un lieu de prise en charge fait d'espaces insécables, de caractères invisibles, d'un tiret ou de points n'est rien (D20 : la même lecture que lieuRenseigne,
    // operations-calc.mjs, dont ce module ne dépend pas ; un essai compare les deux expressions).
    if (!t || (c === "pickup" && !RE_LIEU.test(t))) e[c] = "e_vide";
    else if (contientThai(t)) e[c] = "e_thai";
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v.date || ""))) e.date = "e_date";
  if (!/^\d{1,2}:\d{2}$/.test(String(v.heure || ""))) e.heure = "e_heure";
  const a = entier(v.adultes);
  if (Number.isNaN(a)) e.adultes = "e_nombre";
  else if (a < 1) e.adultes = "e_adultes";
  const enf = entier(v.enfants);
  if (Number.isNaN(enf)) e.enfants = "e_nombre";
  if (contientThai(v.bagages)) e.bagages = "e_thai";
  if (contientThai(v.vol)) e.vol = "e_thai";
  if (contientThai(v.remarques)) e.remarques = "e_thai";
  // Sièges par type (22.11.2026) : child seats et baby seats ensemble ; avec un enfant, un siège ou « ไม่ต้องใช้คาร์ซีท » (aucun siège).
  const s = entier(v.sieges);
  const sb = entier(v.sieges_bebe);
  if (Number.isNaN(s)) e.sieges = "e_nombre";
  else if (Number.isNaN(sb)) e.sieges_bebe = "e_nombre";
  else if (s + sb > 0 && !Number.isNaN(enf) && s + sb > enf) e.sieges = "e_sieges";
  else if (!Number.isNaN(enf) && enf > 0 && s + sb === 0 && v.sans_siege !== "oui" && siegesExigesCourse(avant, enf)) e.sieges = "e_sieges_choix";
  if (prixSaisi(v.prix) === null) e.prix = "e_prix";
  if (!telephoneValide(v.telephone)) e.telephone = "e_tel";
  if (estRetour(v) && dureeInvalide(v.duree)) e.duree = "e_duree";
  return e;
}

// Une nouvelle course exige le choix des sièges ; une course corrigée, seulement si ses enfants changent ou si un choix posé est effacé.
export function siegesExigesCourse(avant, enfants) {
  if (!avant) return true;
  const p = avant.personnes || {};
  return (Number(enfants) || 0) !== (Number(p.enfants) || 0) + (Number(p.bebes) || 0) || siegesChoisis(siegesLus(avant.details || {}));
}

// Le libellé d'une course : son trajet, tel que le voucher, la facture et la fiche le disent.
export const libelleTrajet = (pickup, dropoff) => `${String(pickup || "").trim()} → ${String(dropoff || "").trim()}`;

// Ce que la course devient en base. Le nom va tout entier dans « nom » (le voucher affiche prénom et nom bout à bout).
export function donneesVoucher(v) {
  const pickup = String(v.pickup).trim();
  const retour = estRetour(v);
  const dropoff = retour ? "" : String(v.dropoff || "").trim();
  const programme = retour ? String(v.programme || "").trim().replace(/\s+/g, " ") : "";
  return {
    nom: String(v.nom).trim().replace(/\s+/g, " "),
    telephone: nettoyerTelephone(v.telephone).trim().replace(/\s+/g, " "),
    clientId: v.client_id || null,
    date: v.date,
    heure: v.heure,
    pickup,
    dropoff,
    libelle: retour ? libelleRetourDepart(pickup, programme) : libelleTrajet(pickup, dropoff),
    type_trajet: retour ? RETOUR_DEPART : "",
    programme_trajet: programme,
    duree_h: retour ? lireDuree(v.duree) || "" : "",
    personnes: { adultes: entier(v.adultes) || 0, enfants: entier(v.enfants) || 0, bebes: 0 },
    bagages: String(v.bagages || "").trim(),
    vol: String(v.vol || "").trim().replace(/\s+/g, " "),
    sieges: entier(v.sieges) || 0,
    sieges_bebe: entier(v.sieges_bebe) || 0,
    // « Aucun siège » : seulement sans siège (sieges-calc.mjs).
    sans_siege: v.sans_siege === "oui" && !(entier(v.sieges) > 0) && !(entier(v.sieges_bebe) > 0),
    prix: prixSaisi(v.prix),
    // Les espaces en trop se replient, les retours à la ligne restent : une remarque sur deux lignes écrite dans la réservation n'est pas
    // réécrite quand Mook corrige autre chose.
    remarques: String(v.remarques || "").split("\n").map((l) => l.trim().replace(/\s+/g, " ")).filter(Boolean).join("\n"),
    // La note interne garde ses retours à la ligne ; le thaï y est accepté (jamais imprimée).
    notes: String(v.notes || "").trim(),
  };
}

// Le partenaire d'une course (le chauffeur, qui reçoit la commission) : celui choisi dans Réglages > Booking confirmation
// (`reglages.taxi.chauffeur_id`, audit du 16.11.2026, n° 43), s'il est encore actif. Sans choix, la déduction d'avant sert de défaut : le seul
// partenaire actif, sinon celui dont la fiche porte la case « Partenaire taxi par défaut » (migration 43), sinon le premier actif.
// Une fiche apporteur (migration 68) n'est jamais le chauffeur.
export function partenaireDeTaxi(partenaires = [], choisiId = null) {
  const actifs = prestataires(partenaires).filter((p) => p.actif !== false);
  const choisi = choisiId ? actifs.find((p) => p.id === choisiId) : null;
  return choisi || actifs.find((p) => p.taxi_defaut) || actifs[0] || null;
}
// Le chauffeur réglé, lu dans les réglages de l'entreprise.
export const chauffeurRegle = (reglages) => (reglages && reglages.taxi && reglages.taxi.chauffeur_id) || null;
// Le choix est à faire quand plusieurs partenaires actifs pourraient recevoir les courses et qu'aucun n'est réglé (ou que le réglé est inactif).
export function chauffeurAChoisir(partenaires = [], choisiId = null) {
  const actifs = prestataires(partenaires).filter((p) => p.actif !== false);
  return actifs.length > 1 && !(choisiId && actifs.some((p) => p.id === choisiId));
}

// La ligne du prix interne de la course (jamais montré) : prix pour le véhicule, payé au chauffeur, sans prestation du catalogue.
export const ligneVoucher = (x, { id, partenaireId = null }) => ({ id, kind: "ligne", libre: true, par: "veh", libelle: x.libelle, titre: x.libelle, intro: "", puces: [], unite: x.prix, qte: 1, montant: null, pct: null, date_service: x.date, partenaire_id: partenaireId, paye_sur_place: true });

// Ce qui se pose sur la réservation créée (mêmes champs que « Coller une demande » : heure, lieu, dépose, vol, bagages, sièges, personnes).
// La course est confirmée dès sa création : Mook (ou Anaïs, pour une course hors catalogue) l'a déjà convenue avec Mr. Brown
// (décision de Jérémy, 13.11.2026). Elle n'entre pas dans « À confirmer auprès des partenaires » et ne propose ni « Demander » ni relance.
export const STATUT_COURSE = "confirme";
// `independant` : course d'un taxi indépendant vendue sous le logo de Secret (18.11.2026), sans partenaire. Le voucher n'imprime pas de ligne
// « Operator » vide (views/voucher.mjs) et coche « Private Taxi » (sans cela, le voucher de Secret coche « Minivan » faute de prestation).
// Le modèle est fixé à « transfert » : Secret déduit sinon un billet de bateau d'un trajet vers un embarcadère (« … → Speedboat pier »).
// La fiche garde la trace de ce choix dans `details.taxi_independant`.
const INDEPENDANT = { taxi_independant: true, type_transfert: "taxi", modele_voucher: "transfert" };
// `x.remarques` (confirmation collée, 18.11.2026 ; écran de Mook, 19.11.2026) : la remarque imprimée sur la Booking confirmation (« REMARKS »),
// dans `details.remarques`, la même clé que « Remarques sur le voucher » de la réservation. Posée seulement si elle est donnée ; une correction
// la change ou l'efface comme les autres champs facultatifs (detailsFacultatifs).
const avecRemarques = (x) => (x.remarques ? { remarques: x.remarques } : {});
export const reservationVoucher = (x, { independant = false } = {}) => {
  const details = { ...(x.type_trajet ? detailsFacultatifs({}, { type_trajet: x.type_trajet, programme_trajet: x.programme_trajet, duree_h: x.duree_h }) : {}), ...(independant ? INDEPENDANT : {}), ...avecRemarques(x) };
  // Les sièges bébé et « aucun siège » (22.11.2026) vont dans `details`, les sièges enfant restent passés à part comme avant.
  const sieges = { ...(x.sieges_bebe ? { sieges_bebe: x.sieges_bebe } : {}), ...(x.sans_siege ? { sans_siege: true } : {}) };
  const tout = { ...details, ...sieges };
  return { statut: STATUT_COURSE, heure: x.heure, lieu: x.pickup, dropoff: x.dropoff, vol: x.vol, bagages: x.bagages, sieges: x.sieges, personnes: { adultes: x.personnes.adultes, enfants: x.personnes.enfants }, ...(Object.keys(tout).length ? { details: tout } : {}) };
};

// Les champs facultatifs de la course dans `details` : posés s'ils sont remplis, retirés s'ils sont vidés.
// Un retour au point de départ garde son type, son programme et sa durée, et n'a pas de drop-off.
function detailsFacultatifs(details, x) {
  for (const [cle, val] of [["bagages", x.bagages], ["vol", x.vol], ["sieges", x.sieges], ["sieges_bebe", x.sieges_bebe], ["sans_siege", x.sans_siege], ["type_trajet", x.type_trajet], ["programme_trajet", x.programme_trajet], ["duree_h", x.duree_h], ["remarques", x.remarques]]) {
    if (val) details[cle] = val;
    else delete details[cle];
  }
  if (!details.drop_off) delete details.drop_off;
  return details;
}

// Réservation telle que le voucher la lit, pour l'aperçu avant création (rien n'est encore en base).
export const reservationApercu = (x, { independant = false } = {}) => ({ id: "apercu", libelle: x.libelle, date_service: x.date, heure_pickup: x.heure, lieu_pickup: x.pickup, personnes: x.personnes, montant_vente: x.prix, paye_sur_place: true, statut: STATUT_COURSE, details: { ...detailsFacultatifs({ drop_off: x.dropoff }, x), ...(independant ? INDEPENDANT : {}), ...avecRemarques(x) } });

// Correction d'un voucher déjà créé : les champs de la réservation qui changent (null si rien ne change).
export function correctionReservation(r, x) {
  const details = detailsFacultatifs({ ...(r.details || {}), drop_off: x.dropoff }, x);
  const suite = { libelle: x.libelle, date_service: x.date, heure_pickup: x.heure, lieu_pickup: x.pickup, montant_vente: x.prix, personnes: { ...(r.personnes || {}), adultes: x.personnes.adultes, enfants: x.personnes.enfants }, details };
  const pareil = Object.keys(suite).every((k) => JSON.stringify(r[k] ?? null) === JSON.stringify(suite[k] ?? null));
  return pareil ? null : suite;
}

// Valeurs du formulaire d'après un voucher déjà créé, pour le corriger. `dossier` : pour sa note interne.
export function valeursDepuis(r, client = {}, dossier = {}) {
  const p = r.personnes || {};
  return {
    nom: [client.prenom, client.nom].filter(Boolean).join(" "),
    telephone: client.telephone || "",
    client_id: client.id || "",
    date: r.date_service || "",
    pickup: r.lieu_pickup || "",
    heure: /^\d{1,2}:\d{2}$/.test(r.heure_pickup || "") ? r.heure_pickup.padStart(5, "0") : "",
    trajet: (r.details && r.details.type_trajet) || "",
    dropoff: (r.details && r.details.drop_off) || "",
    programme: (r.details && r.details.programme_trajet) || "",
    duree: r.details && r.details.duree_h ? String(r.details.duree_h) : "",
    vol: (r.details && r.details.vol) || "",
    adultes: String(p.adultes || 0),
    enfants: p.enfants ? String(p.enfants) : "",
    bagages: (r.details && r.details.bagages) || "",
    sieges: r.details && Number(r.details.sieges) > 0 ? String(r.details.sieges) : "",
    sieges_bebe: r.details && Number(r.details.sieges_bebe) > 0 ? String(r.details.sieges_bebe) : "",
    sans_siege: siegesLus(r.details || {}).aucun ? "oui" : "",
    prix: r.montant_vente === null || r.montant_vente === undefined ? "" : String(r.montant_vente),
    remarques: (r.details && r.details.remarques) || "",
    notes: (dossier && dossier.notes) || "",
  };
}

// Clients du même nom vus dans les `jours` derniers jours (un dossier créé, ou une course à cette date) : proposés à Mook
// pour ne pas créer un second client à chaque course (un aller et son retour). Les plus récents d'abord.
const nomCle = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
export function clientsRecents({ nom, clients = [], dossiers = [], reservations = [], aujourdhui, jours = 30, limite = 3 }) {
  const cle = nomCle(nom);
  if (cle.length < 2 || !aujourdhui) return [];
  const t = new Date(`${aujourdhui}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() - jours);
  const depuis = t.toISOString().slice(0, 10);
  const vu = new Map();
  const noter = (clientId, date) => {
    const d = String(date || "").slice(0, 10);
    if (clientId && d >= depuis && d > (vu.get(clientId) || "")) vu.set(clientId, d);
  };
  const dossierClient = new Map(dossiers.map((d) => [d.id, d.client_id]));
  for (const d of dossiers) if (!d.annule) noter(d.client_id, d.created_at);
  for (const r of reservations) noter(dossierClient.get(r.dossier_id), r.date_service);
  return clients
    .filter((c) => vu.has(c.id) && nomCle([c.prenom, c.nom].filter(Boolean).join(" ")) === cle)
    .sort((a, b) => vu.get(b.id).localeCompare(vu.get(a.id)))
    .slice(0, limite);
}

// Lieux proposés en suggestion (jamais imposés) : ceux déjà saisis sur les courses, puis les destinations du catalogue de Taxi
// (« Krabi Airport », « Koh Lanta to Khao Lak » donne « Koh Lanta » et « Khao Lak »). Les excursions à la journée n'en sont pas.
export function suggestionsLieux(prestations = [], reservations = []) {
  const vus = new Map();
  const ajoute = (s) => {
    const t = String(s || "").trim();
    if (!t || contientThai(t) || t.length > 60) return;
    const cle = t.toLowerCase();
    if (!vus.has(cle)) vus.set(cle, t);
  };
  const recentes = [...reservations].sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")));
  for (const r of recentes) {
    ajoute(r.lieu_pickup);
    ajoute(r.details && r.details.drop_off);
  }
  for (const p of prestations) {
    if (p.actif === false) continue;
    const l = String(p.libelle_en || p.libelle || "");
    if (/full-day|day trip|visa run|journée/i.test(l)) continue;
    for (const morceau of l.split(/\s+to\s+|\s*→\s*/i)) ajoute(morceau);
  }
  return [...vus.values()];
}

// Derniers vouchers de la personne : les courses des dossiers qu'elle a créés, les plus récentes d'abord.
// `entites` : les entreprises de l'écran (entreprisesVoucher), pour lister ensemble ceux de Taxi et de Secret. Chaque voucher dit la sienne
// (`entite_id`) : une correction ou un renvoi se fait dans cette entreprise.
export function mesVouchers({ reservations = [], dossiers = [], clients = [], moi, limite = 15, entites = null }) {
  const permises = entites ? new Set(entites) : null;
  const siens = new Map(dossiers.filter((d) => d.cree_par === moi && (!permises || permises.has(d.entite_id))).map((d) => [d.id, d]));
  return reservations
    .filter((r) => siens.has(r.dossier_id))
    .sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")))
    .slice(0, limite)
    .map((r) => {
      const d = siens.get(r.dossier_id);
      return { reservation: r, dossier: d, client: clients.find((c) => c.id === d.client_id) || {}, annule: r.statut === "annule" || !!d.annule, entite_id: d.entite_id || null };
    });
}

const MOIS_TH = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
// « 14 พ.ย. » : le jour et le mois abrégé en thaï, sans année (la liste ne montre que des courses proches).
export function dateCourteTh(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || "");
  return m ? `${Number(m[3])} ${MOIS_TH[Number(m[2]) - 1]}` : "";
}
