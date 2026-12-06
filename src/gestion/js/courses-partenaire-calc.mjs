// Écran du partenaire chauffeur (22.11.2026, migration 115) : le chauffeur voit en thaï ses courses d'aujourd'hui, de demain et des jours
// suivants, et saisit sur chacune la commission qu'il doit à l'entreprise. L'outil fait le total.
// Logique pure, sans DOM, testée dans tests/gestion-courses-partenaire.test.js. La base fait foi (partenaire_courses,
// partenaire_saisir_commission) : la démonstration rejoue ici les mêmes règles (coursesLocales, saisieLocale).

import { lireMontant as lireNombre } from "./montant-calc.mjs";
import { RETOUR_DEPART } from "./trajet-calc.mjs";
import { separerChambreLigne, imputationDossier } from "./operations-calc.mjs";
import { siegesLus } from "./sieges-calc.mjs";
import { tr, N_, enThai, localeActive } from "./i18n.mjs";
import { commissionDuPartenaire } from "./demarrage-calc.mjs";

// La personne ou l'équipe à qui la commission est due, telle que le partenaire la lit : réglage de l'entreprise (migration 166,
// reglages.valeur.responsable.nom_partenaire), rendu par partenaire_mon_acces(). Vide : « l'équipe ».
export const DESTINATAIRE_NEUTRE = "ทีมงาน"; // l'équipe
let destinataire = DESTINATAIRE_NEUTRE;
let nomDestinataire = "";
export const reglerDestinataire = (nom) => void ((nomDestinataire = String(nom || "").trim()), (destinataire = nomDestinataire || DESTINATAIRE_NEUTRE));
// Le thaï ne met pas d'espace entre deux mots : un nom écrit en thaï se colle à la phrase, un nom en lettres latines en est séparé.
const espace = () => (/^[\u0e00-\u0e7f]/.test(destinataire) ? "" : " ");
const avant = (debut) => `${debut}${espace()}${destinataire}`;

// Textes de l'écran, en thaï simple et court. Le français en commentaire sert à la relecture par un Thaï.
export const TH = {
  titre: "งานรับส่งลูกค้า", // Les courses (prises en charge de clients)
  get total() { return avant("ค่าคอมที่ต้องจ่ายให้"); }, // Commission à payer à {destinataire}
  total_aide: "รวมทุกงานที่ยังไม่ได้จ่าย", // Total de toutes les courses pas encore payées
  aujourdhui: "วันนี้", // Aujourd'hui
  demain: "พรุ่งนี้", // Demain
  passees: "งานที่ผ่านมา ยังไม่ได้จ่ายค่าคอม", // Courses passées, commission pas encore payée
  aucune: "ยังไม่มีงาน", // Pas encore de course
  aucune_jour: "ไม่มีงาน", // Pas de course
  heure: "เวลารับ", // Heure de prise en charge
  pickup: "จุดรับ", // Lieu de prise en charge
  dropoff: "จุดส่ง", // Destination
  retour: "ไปแล้วกลับมาจุดรับเดิม", // Aller puis retour au lieu de prise en charge
  personnes: "จำนวนคน", // Nombre de personnes
  adultes: "ผู้ใหญ่", // Adultes
  enfants: "เด็ก", // Enfants
  bebes: "ทารก", // Bébés
  client: "ลูกค้า", // Client
  telephone: "โทร", // Téléphone
  vol: "เที่ยวบิน", // Vol
  prix: "ลูกค้าจ่าย", // Le client paie
  get commission() { return avant("ค่าคอมให้"); }, // Commission pour {destinataire}
  enregistrer: "บันทึก", // Enregistrer
  enregistre: "บันทึกแล้ว", // Enregistré
  en_cours: "กำลังบันทึก…", // Enregistrement…
  payee: "จ่ายแล้ว", // Payée
  payee_partie: "จ่ายแล้วบางส่วน", // Payée en partie
  reste: "เหลือ", // Reste
  erreur_montant: "ใส่ตัวเลขเท่านั้น เช่น 300", // Seulement un nombre, par exemple 300
  erreur_ambigu: "ใส่ให้ชัดเจน เช่น 1800 หรือ 1800.50", // Écrire clairement, par exemple 1800 ou 1800.50 (à faire relire par un lecteur thaï)
  erreur_trop: "ค่าคอมมากกว่าราคาที่ลูกค้าจ่าย", // La commission est plus élevée que le prix payé par le client
  erreur_payee: "จ่ายแล้ว แก้ไม่ได้", // Déjà payée, ne se modifie plus
  erreur_zero: "ใส่ตัวเลขมากกว่า 0", // Mettre un nombre plus grand que 0
  get posee_equipe() { return `${destinataire}${espace()}ใส่ค่าคอมนี้แล้ว แก้ไม่ได้`; }, // {destinataire} a déjà mis cette commission, elle ne se modifie pas
  erreur_reseau: "บันทึกไม่ได้ ลองใหม่อีกครั้ง", // Pas enregistré, réessayer
  chargement: "กำลังโหลด…", // Chargement…
  erreur_chargement: "โหลดไม่ได้", // Chargement impossible
  reessayer: "ลองใหม่", // Réessayer
  deconnexion: "ออกจากระบบ", // Se déconnecter
  // Détail de la course (migration 116, 22.11.2026) : tout ce qu'imprime la Booking confirmation, pour le chauffeur.
  vehicule: "รถ", // Véhicule
  cnt_vehicules: "คัน", // (unité : véhicules)
  v_taxi: "แท็กซี่", // Taxi (voiture)
  v_minivan: "รถตู้", // Minivan
  v_partage: "รถตู้รวม", // Minivan partagé
  paiement: "เงินค่ารถ", // Paiement de la course
  p_sur_place: "คนขับเก็บเงินสด {montant}", // Le chauffeur encaisse {montant} en espèces
  p_paye: "ลูกค้าจ่ายแล้ว ไม่ต้องเก็บเงิน", // Le client a déjà payé, rien à encaisser
  p_acompte: "ลูกค้าจ่ายแล้วบางส่วน คนขับเก็บ {montant}", // Le client a payé une partie, le chauffeur encaisse {montant}
  get p_acompte_partage() { return avant("ลูกค้าจ่ายมัดจำแล้ว ถามยอดที่ต้องเก็บกับ"); }, // Acompte versé, demander à {destinataire} le montant à encaisser
  get p_en_attente() { return `${avant("ยังไม่ได้จ่าย ถาม")}${espace()}ก่อน`; }, // Pas encore payé, demander à {destinataire}
  hotel: "โรงแรม", // Hôtel
  chambre: "ห้อง", // Chambre
  bagages: "กระเป๋า", // Bagages
  cnt_bagages: "ใบ", // (unité : bagages)
  oui: "มี", // Oui (il y en a)
  sieges: "คาร์ซีทเด็ก", // Sièges enfant
  sieges_bebe: "คาร์ซีทเด็กเล็ก", // Sièges bébé (22.11.2026)
  sans_siege: "ไม่ต้องใช้คาร์ซีท", // Aucun siège enfant ou bébé (22.11.2026)
  rendez_vous: "จุดนัดพบ", // Point de rendez-vous
  zone: "โซนรับ", // Zone de prise en charge
  duree: "ใช้เวลา", // Durée
  heures: "ชั่วโมง", // heures
  retour_date: "วันกลับ", // Date du retour
  retour_heure: "เวลากลับ", // Heure du retour
  retour_lieu: "จุดรับขากลับ", // Lieu de prise en charge du retour
  remarques: "หมายเหตุ", // Remarques (celles de la Booking confirmation)
  service: "บริการ", // Service (libellé de la course)
  ref: "เลขที่จอง", // Référence de la réservation
  ref_partenaire: "เลขอ้างอิงของคุณ", // Votre référence
  // Notifications sur ce téléphone (migration 123, 24.11.2026).
  reglages: "ตั้งค่า", // Réglages (mini menu de la barre : notifications, déconnexion)
  notif_activer: "เปิดการแจ้งเตือน", // Activer les notifications
  notif_aide: "แจ้งเตือนเมื่อมีงานใหม่หรืองานเปลี่ยน สรุปงานพรุ่งนี้ตอนเย็น และก่อนรับลูกค้า 1 ชั่วโมง", // Prévenir d'une course nouvelle ou modifiée, résumé des courses de demain le soir, et 1 h avant la prise en charge
  notif_actives: "เปิดการแจ้งเตือนแล้ว", // Notifications activées
  notif_couper: "ปิดการแจ้งเตือน", // Couper les notifications
  notif_confirmer: "ปิดการแจ้งเตือนบนโทรศัพท์เครื่องนี้ใช่ไหม จะไม่รู้เมื่อมีงานใหม่หรืองานเปลี่ยน", // Couper les notifications sur ce téléphone ? Vous ne saurez plus quand une course arrive ou change
  notif_oui_couper: "ปิด", // Couper
  notif_garder: "ไม่ปิด", // Ne pas couper
  notif_en_cours: "กำลังเปิด…", // Activation…
  notif_erreur: "เปิดไม่ได้ ลองใหม่อีกครั้ง", // Activation impossible, réessayer
  notif_iphone: "บนไอโฟน ต้องเพิ่มแอปนี้ไปที่หน้าจอโฮมก่อน กดปุ่มแชร์ แล้วเลือก “เพิ่มไปยังหน้าจอโฮม” จากนั้นเปิดแอปจากหน้าจอโฮม", // Sur iPhone, ajouter d'abord l'app à l'écran d'accueil : bouton Partager, « Sur l'écran d'accueil », puis ouvrir l'app depuis l'écran d'accueil
  notif_refusees: "โทรศัพท์ปิดการแจ้งเตือนของแอปนี้ไว้ เปิดได้ที่การตั้งค่าของโทรศัพท์", // Le téléphone a bloqué les notifications de cette app : les rouvrir dans les réglages du téléphone
  notif_indisponible: "โทรศัพท์เครื่องนี้รับการแจ้งเตือนไม่ได้", // Ce téléphone ne peut pas recevoir de notifications
  notif_demo: "ทดลองใช้ ไม่มีการแจ้งเตือนจริง", // Démonstration : aucune vraie notification
  notif_essai: "จะแจ้งเตือนงานของคุณที่นี่", // (notification d'essai) Vos courses seront annoncées ici
};

// Les mêmes textes en français (lot L16) : l'écran suit la langue du compte (profils.langue). En « th » les textes thaïs ci-dessus, sinon
// ce français passé par tr (anglais dans i18n-en-thai.mjs). {destinataire} : le nom réglé, sinon « l'équipe ».
export const FR = {
  titre: N_("Courses"), total: N_("Commission à payer à {destinataire}"), total_aide: N_("Total de toutes les courses pas encore payées"),
  aujourdhui: N_("Aujourd'hui"), demain: N_("Demain"), passees: N_("Courses passées, commission pas encore payée"), aucune: N_("Pas encore de course"),
  aucune_jour: N_("Pas de course"), heure: N_("Heure de prise en charge"), pickup: N_("Lieu de prise en charge"), dropoff: N_("Destination"),
  retour: N_("Aller puis retour au lieu de prise en charge"), personnes: N_("Personnes"), adultes: N_("Adultes"), enfants: N_("Enfants"), bebes: N_("Bébés"),
  client: N_("Client"), telephone: N_("Téléphone"), vol: N_("Vol"), prix: N_("Le client paie"), commission: N_("Commission pour {destinataire}"),
  enregistrer: N_("Enregistrer"), enregistre: N_("Enregistré"), en_cours: N_("Enregistrement…"), payee: N_("Payée"), payee_partie: N_("Payée en partie"), reste: N_("Reste"),
  erreur_montant: N_("Seulement un nombre, par exemple 300"), erreur_ambigu: N_("Écrire clairement, par exemple 1800 ou 1800.50"), erreur_trop: N_("La commission est plus élevée que le prix payé par le client"),
  erreur_payee: N_("Déjà payée, ne se modifie plus"), erreur_zero: N_("Mettre un nombre plus grand que 0"),
  posee_equipe: N_("{destinataire} a déjà mis cette commission, elle ne se modifie pas"), erreur_reseau: N_("Pas enregistré, réessayer"),
  chargement: N_("Chargement…"), erreur_chargement: N_("Chargement impossible"), reessayer: N_("Réessayer"), deconnexion: N_("Se déconnecter"),
  vehicule: N_("Véhicule"), cnt_vehicules: N_("véhicule(s)"), v_taxi: N_("Taxi"), v_minivan: N_("Minivan"), v_partage: N_("Minivan partagé"), paiement: N_("Paiement de la course"),
  p_sur_place: N_("Le chauffeur encaisse {montant} en espèces"), p_paye: N_("Le client a déjà payé, rien à encaisser"),
  p_acompte: N_("Le client a payé une partie, le chauffeur encaisse {montant}"), p_acompte_partage: N_("Acompte versé, demander à {destinataire} le montant à encaisser"),
  p_en_attente: N_("Pas encore payé, demander à {destinataire} avant"), hotel: N_("Hôtel"), chambre: N_("Chambre"), bagages: N_("Bagages"), cnt_bagages: N_("bagage(s)"),
  oui: N_("Oui"), sieges: N_("Sièges enfant"), sieges_bebe: N_("Sièges bébé"), sans_siege: N_("Aucun siège enfant ni bébé"), rendez_vous: N_("Point de rendez-vous"),
  zone: N_("Zone de prise en charge"), duree: N_("Durée"), heures: N_("h"), retour_date: N_("Date du retour"), retour_heure: N_("Heure du retour"),
  retour_lieu: N_("Lieu de prise en charge du retour"), remarques: N_("Remarques"), service: N_("Service"), ref: N_("Référence de la réservation"),
  ref_partenaire: N_("Votre référence"), reglages: N_("Réglages"), notif_activer: N_("Activer les notifications"),
  notif_aide: N_("Prévenir d'une course nouvelle ou modifiée, résumé des courses de demain le soir, et 1 h avant la prise en charge"),
  notif_actives: N_("Notifications activées"), notif_couper: N_("Couper les notifications"),
  notif_confirmer: N_("Couper les notifications sur ce téléphone ? Vous ne saurez plus quand une course arrive ou change"),
  notif_oui_couper: N_("Couper"), notif_garder: N_("Ne pas couper"), notif_en_cours: N_("Activation…"), notif_erreur: N_("Activation impossible, réessayer"),
  notif_iphone: N_("Sur iPhone, ajouter d'abord l'app à l'écran d'accueil : bouton Partager, « Sur l'écran d'accueil », puis ouvrir l'app depuis l'écran d'accueil"),
  notif_refusees: N_("Le téléphone a bloqué les notifications de cette app : les rouvrir dans les réglages du téléphone"),
  notif_indisponible: N_("Ce téléphone ne peut pas recevoir de notifications"), notif_demo: N_("Démonstration : aucune vraie notification"),
  notif_essai: N_("Vos courses seront annoncées ici"),
};
// Le texte d'une clé dans la langue du compte. Une clé inconnue rend undefined (aucun texte thaï ne s'échappe vers un autre écran).
export const T = new Proxy(
  {},
  {
    get: (_, cle) => {
      if (typeof cle !== "string" || !(cle in FR)) return undefined;
      if (enThai()) return TH[cle];
      return tr(FR[cle]).replace("{destinataire}", nomDestinataire || tr("l'équipe"));
    },
  }
);

// Ce que montre le bloc des notifications pour une situation du téléphone (rappels.mjs, situation()) : le texte, et s'il y a un bouton
// pour activer (« inactif »), pour couper (« actif ») ou aucun (iPhone sans l'app sur l'écran d'accueil, refus, téléphone sans notifications).
// Le bloc reste en haut de l'écran seulement tant qu'il y a quelque chose à faire : activer, ou ajouter l'app à l'écran d'accueil (iPhone).
// Activées, refusées par le téléphone ou impossibles : il n'est que dans le menu « ตั้งค่า » (24.11.2026, Jérémy).
export const blocNotifEnHaut = (situation) => situation === "inactif" || situation === "installer" || !situation;

export function blocNotifTh(situation) {
  if (situation === "actif") return { etat: "actif", texte: T.notif_actives, bouton: T.notif_couper };
  if (situation === "installer") return { etat: "installer", texte: T.notif_iphone, bouton: null };
  if (situation === "refuse") return { etat: "refuse", texte: T.notif_refusees, bouton: null };
  if (situation === "indisponible") return { etat: "indisponible", texte: T.notif_indisponible, bouton: null };
  return { etat: "inactif", texte: T.notif_aide, bouton: T.notif_activer };
}

// ---- Détail de la course (migration 116) ------------------------------------------------------------------------------------------------
// Les champs de `details` que le partenaire lit (revue de sécurité, 22.11.2026) : ceux qu'imprime la Booking confirmation de Taxi ou que saisit
// le voucher de Mook, plus la liste minimale de Jérémy pour le chauffeur (véhicule, hôtel et chambre, retour, point de rendez-vous, zone).
// Identique à partenaire_champs_details() de la migration 116 (verif-courses-partenaire-details.mjs compare les deux).
export const CHAMPS_COURSE = [
  "type_trajet", "drop_off", "programme_trajet", "duree_h", "vol", "bagages", "sieges", "sieges_bebe", "sans_siege", "type_transfert", "remarques",
  "hotel", "chambre", "retour_date", "retour_heure", "retour_lieu", "embarquement", "pickup_zone",
];
// Champs des autres vouchers (excursion, billet, location) ou à risque : aucun document de Taxi ne les imprime, ils ne sortent jamais.
export const CHAMPS_HORS_TAXI = ["remarques_paiement", "caution", "conditions", "type_tour", "bateau", "parc", "parc_texte", "programme", "heure_service", "permis", "equipement", "de", "vers", "depart", "arrivee", "checkin"];
// Ce qui reste interne et ne sort jamais (en plus des nets et des notes, qui ne sont pas dans `details`) : traces de l'outil.
export const CHAMPS_INTERNES = ["lignes_ids", "envois", "voucher_fige", "prix_origine", "commission_demandee_le", "copie_de", "note", "personnes_du_dossier", "avis_demande_le", "pickup_annonce", "modele_voucher", "taxi_independant", "annule_avec_dossier", "jours", "enfant"];
// La zone de prise en charge est gardée comme { zone, grille, depart } (pickup-calc.mjs) : seul le nom de la zone sort, jamais la grille.
export const nomZone = (v) => (v && typeof v === "object" ? (typeof v.zone === "string" ? v.zone : "") : typeof v === "string" ? v : "");
// Le formulaire de Mook (voucher-rapide-calc.mjs, CHAMPS) : la note interne ne sort pas.
export const CHAMPS_MOOK_INTERNES = ["notes"];

// Les clés des textes de chaque type, lues à l'affichage (la langue peut changer après le chargement du module).
const TYPES_VEHICULE = { taxi: "v_taxi", minivan: "v_minivan", partage: "v_partage" };
// Le type de véhicule : celui posé sur la course, sinon déduit du libellé de la course, puis du groupe du tarif (règle de typeTransfert,
// operations-calc.mjs, qui lit le libellé en premier pour un minivan).
export function typeVehicule(c = {}) {
  const pose = (c.details || {}).type_transfert;
  if (pose && TYPES_VEHICULE[pose]) return pose;
  const t = `${c.service || ""} ${c.libelle || ""}`;
  if (/partag|shared|navette|join/i.test(t)) return "partage";
  // Le libellé de la course dit le véhicule vendu (« Private minivan: … ») même dans un groupe de tarifs « Private Taxi ».
  if (/minivan|\bvan\b|รถตู้/i.test(c.libelle || "")) return "minivan";
  if (/taxi|berline|voiture|car\b/i.test(t)) return "taxi";
  return "minivan";
}
export const vehiculeTh = (c = {}) => `${T[TYPES_VEHICULE[typeVehicule(c)]]} ${Math.max(1, Number(c.vehicules) || 1)} ${T.cnt_vehicules}`;

// « 3 ใบ », « มี » pour un oui sans nombre, le texte saisi sinon ; rien quand il n'y a pas de bagages (comme bagagesBooking).
export function bagagesTh(b) {
  const t = String(b ?? "").trim();
  if (!t || /^(0|no|non|none|aucun|-|—)$/i.test(t)) return "";
  if (/^\d+$/.test(t)) return `${Number(t)} ${T.cnt_bagages}`;
  return /^(oui|yes|y|x|true)$/i.test(t) ? T.oui : t;
}

// Les sièges par type (sieges-calc.mjs) : « คาร์ซีทเด็ก 1 · คาร์ซีทเด็กเล็ก 1 », ou « ไม่ต้องใช้คาร์ซีท » quand il n'en faut aucun.
export function siegesTh(dt = {}) {
  const s = siegesLus(dt);
  const liste = [s.enfant ? `${T.sieges} ${s.enfant}` : "", s.bebe ? `${T.sieges_bebe} ${s.bebe}` : ""].filter(Boolean).join(" · ");
  return liste || (s.aucun ? T.sans_siege : "");
}

// Le paiement, pour le chauffeur : ce qu'il encaisse en espèces, ou rien.
export function paiementTh(c = {}, devise = "THB") {
  const m = montantTh(c.a_encaisser ?? c.prix, devise);
  if (c.paiement === "paye") return T.p_paye;
  if (c.paiement === "acompte_partage" || (c.paiement === "acompte" && (c.a_encaisser === null || c.a_encaisser === undefined))) return T.p_acompte_partage;
  if (c.paiement === "acompte") return T.p_acompte.replace("{montant}", m);
  if (c.paiement === "en_attente") return T.p_en_attente;
  return T.p_sur_place.replace("{montant}", m);
}

// Hôtel et chambre : ceux de la course, sinon l'hôtel de la fiche du client (première ligne de son adresse, « Hotel X, Room 12 »).
export function hebergementTh(c = {}) {
  const dt = c.details || {};
  const source = "hotel" in dt ? String(dt.hotel || "") : String(c.adresse_client || "");
  const lu = separerChambreLigne(source);
  return { hotel: lu.hotel, chambre: String(dt.chambre || "").trim() || lu.chambre };
}

const heureOu = (t) => String(t ?? "").trim();

// Les lignes d'une course : l'essentiel (en gros) puis le reste, dans l'ordre de la Booking confirmation. Chaque ligne : { cle, libelle, valeur }.
// Une ligne vide ne s'affiche pas. `cle` sert aux tests (aucun champ de la Booking confirmation ne manque).
export function lignesCourse(c = {}, devise = "THB") {
  const dt = c.details || {};
  const l = (cle, libelle, valeur) => ({ cle, libelle, valeur: valeur === null || valeur === undefined ? "" : String(valeur).trim() });
  const { hotel, chambre } = hebergementTh(c);
  const pers = [personnesTh(c), siegesTh(dt)].filter(Boolean).join(" · ");
  const duree = Number(dt.duree_h) > 0 ? `${Number(dt.duree_h)} ${T.heures}` : String(dt.duree_h || "").trim();
  const essentiel = [
    l("pickup", T.pickup, [c.pickup, chambre && !hotel ? `${T.chambre} ${chambre}` : ""].filter(Boolean).join(" · ")),
    l("dropoff", T.dropoff, destinationTh(c)),
    c.retour ? l("duree", T.duree, duree) : null,
    l("vol", T.vol, c.vol),
    l("personnes", T.personnes, pers),
    l("bagages", T.bagages, bagagesTh(dt.bagages)),
    l("vehicule", T.vehicule, vehiculeTh(c)),
    l("paiement", T.paiement, paiementTh(c, devise)),
    l("prix", T.prix, montantTh(c.prix, devise)),
  ];
  const details = [
    l("hotel", T.hotel, [hotel, chambre ? `${T.chambre} ${chambre}` : ""].filter(Boolean).join(" · ")),
    l("rendez_vous", T.rendez_vous, dt.embarquement),
    l("zone", T.zone, nomZone(dt.pickup_zone)),
    l("retour_date", T.retour_date, dt.retour_date ? dateTh(dt.retour_date) : ""),
    l("retour_heure", T.retour_heure, heureOu(dt.retour_heure)),
    l("retour_lieu", T.retour_lieu, dt.retour_lieu),
    c.retour ? null : l("duree", T.duree, duree),
    l("remarques", T.remarques, dt.remarques),
    l("service", T.service, c.libelle),
    l("ref", T.ref, c.ref),
    l("ref_partenaire", T.ref_partenaire, c.reference_partenaire),
  ];
  const garder = (x) => x && x.valeur;
  return { essentiel: essentiel.filter(garder), details: details.filter(garder) };
}

const JOURS_TH = ["อาทิตย์", "จันทร์", "อังคาร", "พุธ", "พฤหัส", "ศุกร์", "เสาร์"];
const MOIS_TH = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
const lireDate = (iso) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || "");
  return m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) : null;
};
const isoDe = (d) => d.toISOString().slice(0, 10);
export const jourSuivant = (iso, n = 1) => {
  const d = lireDate(iso);
  if (!d) return "";
  d.setUTCDate(d.getUTCDate() + n);
  return isoDe(d);
};
// « พุธ 25 พ.ย. » : le jour de la semaine, le jour et le mois abrégé (sans année : la liste ne montre que des jours proches).
export function dateTh(iso) {
  const d = lireDate(iso);
  if (!d) return "";
  // Hors thaï : « mer. 25 nov. » ou « Wed 25 Nov », dans la langue de l'interface.
  if (!enThai()) return d.toLocaleDateString(localeActive(), { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  return `${JOURS_TH[d.getUTCDay()]} ${d.getUTCDate()} ${MOIS_TH[d.getUTCMonth()]}`;
}
// Titre d'un jour : « วันนี้ · พุธ 25 พ.ย. », « พรุ่งนี้ · … », sinon la date seule.
export function titreJour(iso, aujourdhui) {
  const date = dateTh(iso);
  if (iso === aujourdhui) return `${T.aujourdhui} · ${date}`;
  if (iso === jourSuivant(aujourdhui)) return `${T.demain} · ${date}`;
  return date;
}

// L'unité de la monnaie : « บาท » en thaï pour le baht, sinon le code de la devise (« THB », « EUR »).
export const uniteMonnaie = (devise) => {
  const baht = "THB";
  const d = devise || baht;
  return enThai() && d === baht ? "บาท" : d;
};
// « 1,800 บาท » en bahts, « 1,800 EUR » sinon. Entiers sans décimales.
export function montantTh(n, devise = "THB") {
  if (n === null || n === undefined || n === "" || !Number.isFinite(Number(n))) return "";
  const v = Math.round(Number(n) * 100) / 100;
  const texte = v.toLocaleString(enThai() ? "en-US" : localeActive(), { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 });
  return `${texte} ${uniteMonnaie(devise)}`;
}

// « ผู้ใหญ่ 2 · เด็ก 1 » : les personnes de la course, sans les zéros.
export function personnesTh(c = {}) {
  return [[c.adultes, T.adultes], [c.enfants, T.enfants], [c.bebes, T.bebes]]
    .filter(([n]) => Number(n) > 0)
    .map(([n, l]) => `${l} ${Number(n)}`)
    .join(" · ");
}

// La destination à afficher : la dépose, ou « aller-retour » avec le programme pour un retour au point de départ.
export function destinationTh(c = {}) {
  if (c.retour) return [T.retour, String(c.programme || "").trim()].filter(Boolean).join(" · ");
  return String(c.dropoff || "").trim();
}

// Le montant tapé, avec ou sans « ฿ » et « บาท », lu comme partout (montant-calc.mjs) : « 1,200 » et « 1.200 » valent mille deux cents,
// « 12,50 » douze et demi. Vide = null (effacer). Refusé = undefined.
export function lireMontant(texte) {
  const t = String(texte ?? "").replace(/฿|บาท/g, "").trim();
  return t ? lireNombre(t).valeur : null;
}
// La phrase du refus : un texte fait de chiffres et de séparateurs, à lire de deux façons (« 1.80.5 »), n'est pas « autre chose qu'un nombre ».
export const refusMontantTh = (texte) => (/^[\d\s.,']+$/.test(String(texte ?? "").replace(/฿|บาท/g, "").trim()) ? "erreur_ambigu" : "erreur_montant");

// Ce qui reste dû sur une course : la commission moins ce qui est déjà reçu, jamais négatif ; rien si elle est réglée ou pas saisie.
export const resteDu = (c) => (c.reglee || c.commission === null || c.commission === undefined ? 0 : Math.max(0, Number(c.commission) - Number(c.commission_payee || 0)));
// Le total que l'écran affiche en tête : la somme de ce qui reste dû sur toutes ses courses, passées et à venir.
export const totalDu = (courses = []) => Math.round(courses.reduce((s, c) => s + resteDu(c), 0) * 100) / 100;
// Plafond de la commission (relecture de sécurité, 22.11.2026) : le prix de vente de la course, 10 000 si le prix est vide.
export const PLAFOND_SANS_PRIX = 10000;
export const plafond = (c) => (c.prix === null || c.prix === undefined || c.prix === "" ? PLAFOND_SANS_PRIX : Number(c.prix));
// Une commission payée, même en partie, ne se modifie plus ; une commission posée par Nani ou l'équipe non plus (la base refuse aussi).
export const posee_par_equipe = (c) => c.commission !== null && c.commission !== undefined && !c.par_moi;
export const verrouillee = (c) => !!c.reglee || Number(c.commission_payee || 0) !== 0 || posee_par_equipe(c) || c.modifiable === false;

// Contrôle avant l'envoi, comme la base : un nombre, pas plus que le prix payé par le client. Rend le texte d'erreur ou null.
export function erreurMontant(c, montant) {
  if (!!c.reglee || Number(c.commission_payee || 0) !== 0) return T.erreur_payee;
  if (verrouillee(c)) return T.posee_equipe;
  if (montant === undefined || (montant !== null && !(montant >= 0))) return T.erreur_montant;
  if (montant === 0) return T.erreur_zero;
  if (montant !== null && montant > plafond(c)) return T.erreur_trop;
  return null;
}

// Les jours de la liste : d'abord aujourd'hui et la suite (aujourd'hui et demain toujours présents, même vides), puis les jours passés
// encore à payer, dans un bloc à part. Chaque course reste dans l'ordre de la base (date puis heure).
export function parJour(courses = [], aujourdhui) {
  const groupes = new Map();
  for (const c of courses) {
    if (!groupes.has(c.date_service)) groupes.set(c.date_service, []);
    groupes.get(c.date_service).push(c);
  }
  for (const d of [aujourdhui, jourSuivant(aujourdhui)]) if (!groupes.has(d)) groupes.set(d, []);
  const jours = [...groupes.keys()].sort();
  const bloc = (d) => ({ date: d, titre: titreJour(d, aujourdhui), courses: groupes.get(d) });
  return { aVenir: jours.filter((d) => d >= aujourdhui).map(bloc), passees: jours.filter((d) => d < aujourdhui).map(bloc) };
}

// ---- Démonstration : les mêmes règles que les fonctions de la base -------------------------------------------------------------------
// L'accès du compte, ou null (partenaire_acces_actuel) : compte actif, sans aucun autre accès, partenaire actif d'une entreprise en mode taxi.
export function accesLocal(data, userId) {
  const a = (data.partenaires_acces || []).find((x) => x.user_id === userId);
  if (!a) return null;
  const profil = (data.profils || []).find((p) => p.user_id === userId);
  const p = (data.partenaires || []).find((x) => x.id === a.partenaire_id);
  const e = p && (data.entites || []).find((x) => x.id === p.entite_id);
  const reglages = e && (data.reglages || {})[e.id];
  if (!profil || !profil.actif || profil.super_admin || profil.plateforme || !p || p.actif === false || !e || e.actif === false) return null;
  if (!reglages || reglages.fonctionnement !== "taxi" || (data.membres || []).some((m) => m.user_id === userId)) return null;
  return { partenaire: p, entite: e, devise: reglages.devise || "THB" };
}

// partenaire_courses : les courses de l'entreprise Taxi confiées à sa fiche ou sans partenaire (ni annulées, ni d'un dossier annulé),
// d'aujourd'hui à 60 jours, plus les courses passées tant que leur commission n'est pas payée.
export function coursesLocales(data, userId, aujourdhui) {
  const acces = accesLocal(data, userId);
  if (!acces) return [];
  const limite = jourSuivant(aujourdhui, 60);
  const nets = (id) => (data.reservations_nets || []).find((n) => n.reservation_id === id) || {};
  return (data.reservations || [])
    .filter((r) => r.entite_id === acces.entite.id && (!r.partenaire_id || r.partenaire_id === acces.partenaire.id) && r.statut !== "annule" && r.date_service)
    .map((r) => {
      const d = (data.dossiers || []).find((x) => x.id === r.dossier_id && x.entite_id === r.entite_id);
      const c = d && (data.clients || []).find((x) => x.id === d.client_id);
      if (!d || d.annule || !c) return null;
      const n = nets(r.id);
      const details = r.details || {};
      const p = r.personnes || {};
      const course = {
        id: r.id, date_service: r.date_service, heure: r.heure_pickup || "", pickup: r.lieu_pickup || "", dropoff: details.drop_off || "",
        retour: details.type_trajet === RETOUR_DEPART, programme: details.programme_trajet || "",
        adultes: Number(p.adultes) || 0, enfants: Number(p.enfants) || 0, bebes: Number(p.bebes) || 0,
        client: `${c.prenom || ""} ${c.nom || ""}`.trim(), telephone: c.telephone || "", vol: details.vol || "",
        prix: r.montant_vente ?? null, commission: n.commission_prevue ?? null, commission_payee: n.commission_recue ?? null, reglee: !!n.commission_recue_le,
        par_moi: commissionDuPartenaire(n),
        ...detailLocal(data, r, d, c, acces),
      };
      // Comme partenaire_courses (migration 119) : une commission corrigée par Nani n'est plus modifiable, même au montant qu'il avait saisi.
      course.modifiable = !course.reglee && !Number(course.commission_payee || 0) && !n.commission_corrigee_le && (course.commission === null || course.par_moi);
      const garde = (r.date_service >= aujourdhui && r.date_service <= limite) || (r.date_service < aujourdhui && !course.reglee && (course.commission === null || resteDu(course) > 0));
      return garde ? course : null;
    })
    .filter(Boolean)
    .sort((a, b) => a.date_service.localeCompare(b.date_service) || String(a.heure).localeCompare(String(b.heure)));
}

// Les colonnes de la migration 116, pour la démonstration : mêmes règles que partenaire_courses().
function detailLocal(data, r, d, c, acces) {
  const dt = r.details || {};
  const p = (data.prestations || []).find((x) => x.id === r.prestation_id) || null;
  const idsLignes = new Set([r.ligne_id, ...(dt.lignes_ids || [])].filter(Boolean));
  // Le document qui fait foi : la dernière facture, sinon le dernier devis (comme recalculer_dossier, migration 19).
  const docs = (data.documents || []).filter((x) => x.dossier_id === d.id && (x.type === "facture" || x.type === "devis"));
  const rang = (x) => `${x.type === "facture" ? 1 : 0}|${x.date_emission || ""}|${x.created_at || ""}`;
  const doc = docs.sort((a, b) => rang(b).localeCompare(rang(a)))[0] || null;
  const lignes = (((doc && doc.contenu) || {}).lignes || []).filter((l) => idsLignes.has(l.id) && (l.par || (p && p.unite) || "") === "veh");
  const vehicules = lignes.length ? lignes.reduce((s, l) => s + (l.qte === null || l.qte === undefined || l.qte === "" ? 1 : Number(l.qte)), 0) : 1;
  const prix = r.montant_vente ?? null;
  // Comme la base (migration 131) : le reçu du dossier couvre d'abord les courses réglées d'avance, le reste s'impute aux courses payées sur
  // place par date (imputationDossier) ; chaque course sur place ne retire que SA part.
  const recu = (data.paiements || []).filter((x) => x.dossier_id === d.id).reduce((s, x) => s + Number(x.montant || 0), 0);
  const duDossier = (data.reservations || []).filter((y) => y.dossier_id === d.id);
  const actives = duDossier.filter((y) => y.statut !== "annule");
  const total = actives.filter((y) => !y.paye_sur_place).reduce((s, y) => s + Number(y.montant_vente || 0), 0);
  const avance = actives.filter((y) => !y.paye_sur_place).length;
  const part = imputationDossier({ total, recu, reservations: duDossier }).parts[r.id] || null;
  const verse = r.paye_sur_place && part ? part.verse : 0;
  const paiement = r.paye_sur_place
    ? verse > 0 ? (part.reste > 0 ? "acompte" : "paye") : "sur_place"
    : total > 0 && recu >= total ? "paye" : recu > 0 && avance > 1 ? "acompte_partage" : recu > 0 ? "acompte" : "en_attente";
  return {
    ref: d.ref || "", reference_partenaire: r.partenaire_id === acces.partenaire.id ? r.reference_partenaire || "" : "",
    libelle: r.libelle || "", service: (p && p.groupe) || "", vehicules,
    adresse_client: c.entite_id === r.entite_id ? String(c.adresse || "").split("\n")[0] : "",
    details: Object.fromEntries(Object.entries(dt).filter(([k]) => CHAMPS_COURSE.includes(k)).map(([k, v]) => [k, k === "pickup_zone" ? nomZone(v) || null : v]).filter(([, v]) => v !== null && v !== undefined)),
    paiement, a_encaisser: paiement === "sur_place" ? prix : paiement === "paye" ? 0 : paiement === "acompte" ? Math.max(0, r.paye_sur_place ? part.reste : total - recu) : null,
  };
}

// partenaire_saisir_commission : refuse ce que la base refuse, sinon rend les valeurs à écrire dans reservations_nets.
export function saisieLocale(data, userId, aujourdhui, reservationId, montant) {
  const c = coursesLocales(data, userId, aujourdhui).find((x) => x.id === reservationId);
  if (!c) throw new Error("Course introuvable.");
  const erreur = erreurMontant(c, montant);
  if (erreur) throw new Error(erreur);
  return { commission_prevue: montant, commission_partenaire: montant, commission_partenaire_le: montant === null ? null : new Date().toISOString() };
}

export { commissionDuPartenaire };

// Relire les courses quand on revient sur l'application. Rend la fonction qui retire l'écouteur, appelée quand on quitte l'écran.
export function suivreRetour(doc, relire, { saisieEnCours = () => false } = {}) {
  const ecouteur = () => {
    if (doc.visibilityState === "visible" && !saisieEnCours()) relire();
  };
  doc.addEventListener("visibilitychange", ecouteur);
  return () => doc.removeEventListener("visibilitychange", ecouteur);
}
