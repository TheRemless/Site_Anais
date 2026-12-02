// Notifications du partenaire chauffeur (Mr. Brown, VIP Taxi Lanta, migration 123), en thaï. Logique pure : la fonction « rappels » et les tests.
// La langue du compte décide (profils.langue, lot L16, migration 237) : thaï, anglais ou français, avec la règle de tous les rappels
// (langueDesTextes de calc.js) ; un compte sans langue les reçoit en thaï, comme avant.
// Trois notifications, sur les seules courses de partenaire_notif_courses() (la règle de son écran, partenaire_courses_de en base) :
//   1. une course nouvelle, modifiée, annulée ou qui ne lui est plus confiée (rendue par partenaire_notifs_changements(), qui regroupe une
//      rafale de changements) ;
//   2. le soir, à l'heure de la veille de l'entreprise Taxi, ses courses de demain : heure et trajet, sans nom de client ;
//   3. une heure avant chaque prise en charge, au passage « h1 » (même fenêtre que les rappels des membres).
// Aucun net, prix, commission, note ni référence n'arrive ici : la base ne les rend pas. Le nom du client n'est écrit que dans « nouvelle course »
// (il est sur son écran). Aucun mot français ou anglais dans les textes thaïs : seuls les lieux restent tels qu'ils sont saisis.
// Les dates et les personnes s'écrivent comme sur son écran (src/gestion/js/courses-partenaire-calc.mjs, que la fonction ne peut pas importer) :
// un test vérifie que les deux écritures sont identiques.
import { FENETRE_H1, debutService, servicesH1, rappelAvantActif, modeRappel, langueDesTextes } from "./calc.js";

// Textes des notifications. Le français en commentaire sert à la relecture par Nani ou Mook.
export const TH_NOTIF = {
  nouvelle: "งานใหม่", // Nouvelle course
  modifiee: "งานมีการเปลี่ยนแปลง", // Course modifiée
  annulee: "ยกเลิกงานแล้ว", // Course annulée
  retiree: "งานนี้ไม่ใช่ของคุณแล้ว", // Cette course ne vous est plus confiée
  sans_date: "งานนี้ยังไม่กำหนดวันใหม่", // La nouvelle date de cette course n'est pas encore fixée (elle sort de l'écran en attendant)
  sans_date_avant: "เดิม", // Avant : (suivi de la date et de l'heure d'origine)
  change: "เปลี่ยน:", // Changé : (suivi de ce qui a changé, séparé par des virgules)
  c_date: "วันที่", // la date
  c_heure: "เวลารับ", // l'heure de prise en charge
  c_pickup: "จุดรับ", // le lieu de prise en charge
  c_dropoff: "จุดส่ง", // la destination
  c_personnes: "จำนวนคน", // le nombre de personnes
  sans_heure: "ยังไม่มีเวลารับ", // Pas encore d'heure de prise en charge
  sans_lieu: "ยังไม่มีจุดรับ", // Pas encore de lieu de prise en charge
  retour: "ไปแล้วกลับมาจุดรับเดิม", // Aller puis retour au lieu de prise en charge (comme sur l'écran)
  client: "ลูกค้า", // Client
  adultes: "ผู้ใหญ่", // Adultes
  enfants: "เด็ก", // Enfants
  bebes: "ทารก", // Bébés
  veille_titre: "พรุ่งนี้มี {n} งาน", // Demain : {n} courses
  veille_plus: "และอีก {n} งาน", // et {n} autres courses
  h1_heure: "อีก 1 ชั่วโมง รับลูกค้า", // Dans 1 h : prise en charge du client
  h1_minutes: "อีก {m} นาที รับลูกค้า", // Dans {m} min : prise en charge du client
};

// Les mêmes textes en anglais.
export const EN_NOTIF = {
  nouvelle: "New job",
  modifiee: "Job changed",
  annulee: "Job cancelled",
  retiree: "This job is no longer yours",
  sans_date: "New date not set yet",
  sans_date_avant: "was",
  change: "Changed:",
  c_date: "date",
  c_heure: "pickup time",
  c_pickup: "pickup place",
  c_dropoff: "destination",
  c_personnes: "number of people",
  sans_heure: "No pickup time yet",
  sans_lieu: "No pickup place yet",
  retour: "There and back to the pickup place",
  client: "Client",
  adultes: "Adults",
  enfants: "Children",
  bebes: "Babies",
  veille_titre: "Jobs tomorrow: {n}",
  veille_plus: "and {n} more",
  h1_heure: "Pickup in 1 h",
  h1_minutes: "Pickup in {m} min",
};

// Les mêmes textes en français (le français des commentaires ci-dessus).
export const FR_NOTIF = {
  nouvelle: "Nouvelle course",
  modifiee: "Course modifiée",
  annulee: "Course annulée",
  retiree: "Cette course ne vous est plus confiée",
  sans_date: "Nouvelle date pas encore fixée",
  sans_date_avant: "avant :",
  change: "Changé :",
  c_date: "la date",
  c_heure: "l'heure de prise en charge",
  c_pickup: "le lieu de prise en charge",
  c_dropoff: "la destination",
  c_personnes: "le nombre de personnes",
  sans_heure: "Pas encore d'heure de prise en charge",
  sans_lieu: "Pas encore de lieu de prise en charge",
  retour: "Aller puis retour au lieu de prise en charge",
  client: "Client",
  adultes: "Adultes",
  enfants: "Enfants",
  bebes: "Bébés",
  veille_titre: "Courses de demain : {n}",
  veille_plus: "et {n} autres courses",
  h1_heure: "Dans 1 h : prise en charge",
  h1_minutes: "Dans {m} min : prise en charge",
};
const TEXTES_PARTENAIRE = { th: TH_NOTIF, en: EN_NOTIF, fr: FR_NOTIF };
// La langue d'un compte partenaire : la règle de tous les comptes (langueDesTextes), avec les textes du partenaire, le thaï en premier.
// Depuis la migration 237, les comptes de Zwald qui lisaient le thaï sont en « th » ; « en » reste l'anglais.
export const languePartenaire = (profil) => langueDesTextes(profil && profil.langue, Object.keys(TEXTES_PARTENAIRE));
const textes = (langue) => TEXTES_PARTENAIRE[langue] || TH_NOTIF;

const JOURS_TH = ["อาทิตย์", "จันทร์", "อังคาร", "พุธ", "พฤหัส", "ศุกร์", "เสาร์"];
const MOIS_TH = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
const JOURS_EN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MOIS_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const JOURS_FR = ["dim.", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam."];
const MOIS_FR = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
// « พุธ 25 พ.ย. » (identique à dateTh de l'écran).
export function dateTh(iso, langue = "th") {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || "");
  if (!m) return "";
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  const [jours, mois] = langue === "en" ? [JOURS_EN, MOIS_EN] : langue === "fr" ? [JOURS_FR, MOIS_FR] : [JOURS_TH, MOIS_TH];
  return `${jours[d.getUTCDay()]} ${d.getUTCDate()} ${mois[d.getUTCMonth()]}`;
}
// « ผู้ใหญ่ 2 · เด็ก 1 » (identique à personnesTh de l'écran).
export function personnesTh(c = {}, t = TH_NOTIF) {
  return [[c.adultes, t.adultes], [c.enfants, t.enfants], [c.bebes, t.bebes]]
    .filter(([n]) => Number(n) > 0)
    .map(([n, l]) => `${l} ${Number(n)}`)
    .join(" · ");
}
// La destination (identique à destinationTh de l'écran) : la dépose, ou « aller-retour » avec le programme.
export function destinationTh(c = {}, t = TH_NOTIF) {
  if (c.retour) return [t.retour, String(c.programme || "").trim()].filter(Boolean).join(" · ");
  return String(c.dropoff || "").trim();
}

const texte = (v) => String(v ?? "").trim();
// « Hotel A → Krabi Airport », avec « ยังไม่มีจุดรับ » quand le lieu manque.
export function trajetTh(c = {}, t = TH_NOTIF) {
  return [texte(c.pickup) || t.sans_lieu, destinationTh(c, t)].filter(Boolean).join(" → ");
}
const heureCourse = (c, t) => texte(c.heure) || t.sans_heure;
const quand = (c, langue) => [dateTh(c.date_service, langue), heureCourse(c, textes(langue))].filter(Boolean).join(" ");
const URL_ECRAN = "/gestion/#/";
// L'icône de VIP Taxi Lanta (copie de celle du site /taxi/, images/taxi/apple-touch-icon.png, 180 px), servie avec l'outil : il reconnaît
// d'un coup d'œil d'où vient la notification.
export const ICONE = "/gestion/assets/vip-taxi-180.png";
const avecIcone = (m) => ({ ...m, icone: ICONE });

// Ce qui a changé entre la dernière notification et maintenant : les libellés, dans l'ordre de la course.
export function changements(avant = {}, apres = {}, t = TH_NOTIF) {
  if (!avant || typeof avant !== "object") return [];
  const diff = (k) => texte(avant[k]).toLowerCase() !== texte(apres[k]).toLowerCase();
  const out = [];
  if (diff("date_service")) out.push(t.c_date);
  if (diff("heure")) out.push(t.c_heure);
  if (diff("pickup")) out.push(t.c_pickup);
  if (diff("dropoff") || !!avant.retour !== !!apres.retour || diff("programme")) out.push(t.c_dropoff);
  if (["adultes", "enfants", "bebes"].some((k) => Number(avant[k] || 0) !== Number(apres[k] || 0))) out.push(t.c_personnes);
  return out;
}

// 1. Une course nouvelle, modifiée ou annulée. `n` : une ligne de partenaire_notifs_changements() { reservation_id, genre, apercu, apercu_avant }.
export function messageChangement(n, { langue = "th" } = {}) {
  const t = textes(langue);
  const c = (n && n.apercu) || {};
  const id = (n && n.reservation_id) || c.id || "";
  const base = [trajetTh(c, t), personnesTh(c, t)].filter(Boolean).join(" · ");
  const titre = (debut, ...suite) => [debut, [...suite, quand(c, langue)].join(" ")].join(" · ");
  // Même tag pour toute la vie de la course : la dernière notification remplace la précédente sur le téléphone. Le service worker la fait
  // sonner de nouveau (renotify, tags « p- ») : une annulation n'arrive jamais en silence.
  const tag = `p-course-${id}`;
  if (n.genre === "annulee") return avecIcone({ titre: titre(t.annulee), corps: base, tag, url: URL_ECRAN });
  // Sortie de sa liste sans annulation (autre fiche, autre entreprise, supprimée) : ce qu'il avait vu, rien sur le pourquoi.
  if (n.genre === "retiree") return avecIcone({ titre: titre(t.retiree), corps: base, tag, url: URL_ECRAN });
  // Date effacée : la course quitte son écran tant qu'elle n'a pas de nouvelle date. On rappelle celle qu'il avait vue.
  if (n.genre === "sans_date") return avecIcone({ titre: titre(t.sans_date, t.sans_date_avant), corps: base, tag, url: URL_ECRAN });
  if (n.genre === "modifiee") {
    const quoi = changements(n.apercu_avant, c, t);
    return avecIcone({ titre: titre(t.modifiee), corps: [quoi.length ? `${t.change} ${quoi.join(", ")}` : "", base].filter(Boolean).join("\n"), tag, url: URL_ECRAN });
  }
  // Nouvelle course : le nom du client y est, comme sur son écran.
  const client = texte(c.client) ? `${t.client} ${texte(c.client)}` : "";
  return avecIcone({ titre: titre(t.nouvelle), corps: [base, client].filter(Boolean).join(" · "), tag, url: URL_ECRAN });
}

// 2. Le soir : ses courses de demain, heure et trajet, sans nom de client. null s'il n'en a aucune (rien n'est envoyé).
export const VEILLE_MAX = 8;
export function messageVeillePartenaire(courses = [], demain, { langue = "th" } = {}) {
  const t = textes(langue);
  const liste = courses.filter((c) => c.date_service === demain).sort((a, b) => texte(a.heure).localeCompare(texte(b.heure)));
  if (!liste.length) return null;
  const lignes = liste.slice(0, VEILLE_MAX).map((c) => `${heureCourse(c, t)} ${trajetTh(c, t)}`);
  if (liste.length > VEILLE_MAX) lignes.push(t.veille_plus.replace("{n}", String(liste.length - VEILLE_MAX)));
  return avecIcone({ titre: t.veille_titre.replace("{n}", String(liste.length)), corps: lignes.join("\n"), tag: "p-veille", url: URL_ECRAN });
}

// 3. Une heure avant : ses courses dont la prise en charge tombe dans la fenêtre du passage « h1 » (40 à 60 minutes), dans le fuseau de
// l'organisation. Même lecture de l'heure que les rappels des membres (heureService) ; les frais de parc sont écartés de la même façon.
export function coursesH1(courses = [], maintenant, { fuseau, fenetre = FENETRE_H1 } = {}) {
  // Les frais de parc sont déjà écartés par la base (partenaire_notif_courses : famille « frais » et frais_de_parc_libelle, migration 128) : la liste n'est pas refiltrée
  // ici (un partenaire fictif neutralise estFraisDeParc), la base reste la seule à décider.
  const resas = courses.map((c) => ({ id: c.id, entite_id: c.entite_id, dossier_id: null, statut: "confirme", heure_pickup: c.heure, date_service: c.date_service, libelle: c.libelle, partenaire_id: "partenaire", details: {}, course: c }));
  return servicesH1(resas, maintenant, { fenetre, fuseauDe: () => fuseau }).map((x) => ({ ...x, course: x.reservation.course }));
}
// Le rappel n'existe que si l'entreprise l'a (Réglages, « Rappel 1 h avant ») et si le compte ne l'a pas coupé (profils.rappel_h1).
export const h1Actif = (reglagesEntreprise, profil) => rappelAvantActif(reglagesEntreprise) && modeRappel(reglagesEntreprise) === "service" && !(profil && profil.rappel_h1 === false);

export function messageH1Partenaire({ course: c, minutes }, { langue = "th" } = {}) {
  const t = textes(langue);
  const debut = minutes >= 55 && minutes <= 60 ? t.h1_heure : t.h1_minutes.replace("{m}", String(Math.max(0, minutes)));
  return avecIcone({ titre: `${debut} · ${heureCourse(c, t)}`, corps: [trajetTh(c, t), personnesTh(c, t)].filter(Boolean).join(" · "), tag: `p-h1-${c.id}`, url: URL_ECRAN });
}

// Clés des envois déjà faits (partenaires_notifs_envois) : un résumé par soir, un rappel par course et par heure de début.
export const cleVeille = (demain) => `veille:${demain}`;
export const cleH1 = (c, fuseau) => {
  const d = debutService({ heure_pickup: c.heure, date_service: c.date_service }, fuseau);
  return d === null ? null : `h1:${c.id}:${new Date(d).toISOString()}`;
};

// Avant la migration 123, la fonction ne fait rien sans erreur. Seule l'absence d'un objet de la 123 (ou de partenaires_acces) compte comme
// « migration absente » : toute autre erreur, même « column … does not exist » à l'intérieur d'une fonction présente (un retour 119 rejoué),
// remonte et se voit (statut 500).
const OBJETS_123 = /partenaire_notif_courses|partenaire_notifs_changements|partenaires_notifs_envois|partenaires_acces/;
export const fonctionAbsente = (e) => !!e && ["PGRST202", "PGRST205", "42883", "42P01"].includes(e.code || "") && OBJETS_123.test(e.message || "");
