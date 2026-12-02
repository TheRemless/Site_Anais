// Abonnement d'une agence (lot V6, migrations 250 à 253) : statuts, dates, bandeau, gestes de l'éditeur et liste des agences. Logique pure,
// partagée par l'écran et la démonstration, testée par tests/gestion-abonnement.test.js. Les règles sont tenues par la base ; ce fichier les
// recopie pour l'affichage et pour la démonstration. Aucun prix et aucun moyen de paiement n'est écrit ici.
import { N_ } from "./i18n.mjs";

// Dans l'ordre où l'éditeur s'en occupe (même ordre que editeur_agences, migration 253).
export const STATUTS = [
  { id: "impaye", nom: N_("Impayé"), ton: "alerte" },
  { id: "essai", nom: N_("Essai"), ton: "neutre" },
  { id: "actif", nom: N_("Actif"), ton: "bon" },
  { id: "lecture_seule", nom: N_("Lecture seule"), ton: "ferme" },
  { id: "suspendu", nom: N_("Suspendu"), ton: "ferme" },
];
export const statutDe = (id) => STATUTS.find((s) => s.id === id) || { id, nom: String(id || ""), ton: "neutre" };
export const peutEcrire = (statut) => ["essai", "actif", "impaye"].includes(statut);
export const estOuverte = (statut) => statut !== "suspendu";
// Le compte a-t-il droit à l'écran « accès suspendu » ? Seulement si la base le dit en toutes lettres : pas de réponse, une erreur, l'organisation
// éditrice, un compte en attente ou une agence ouverte gardent leur écran d'avant.
export const accesSuspendu = (A) => !!A && A.hors_cycle === false && A.statut === "suspendu" && A.ouverte === false;

export const ALERTES = {
  essai_fin: N_("L'essai se termine dans la semaine"),
  impaye: N_("Abonnement à régler"),
  echeance: N_("Échéance dans la semaine"),
  en_retard: N_("Date passée, statut pas encore changé"),
  sans_echeance: N_("Active sans échéance"),
  fermeture: N_("Fermeture demandée"),
  quota: N_("Quota d'IA presque utilisé"),
  quota_non_regle: N_("Quota d'IA à régler"),
  whatsapp: N_("Numéro WhatsApp à connecter"),
  jamais_connectee: N_("Jamais connectée"),
  inactive: N_("Aucune activité depuis deux semaines"),
};

// ---- Dates (« AAAA-MM-JJ », jour du calendrier de l'agence) ---------------------------------------------------------------------------------
const lue = (d) => (/^\d{4}-\d{2}-\d{2}/.test(String(d || "")) ? String(d).slice(0, 10) : null);
const ms = (d) => Date.parse(`${d}T00:00:00Z`);
export const joursEntre = (de, a) => (lue(de) && lue(a) ? Math.round((ms(lue(a)) - ms(lue(de))) / 86400000) : null);
export const ajouterJours = (d, n) => new Date(ms(lue(d)) + n * 86400000).toISOString().slice(0, 10);
// L'échéance d'une période plus tard, proposée à l'éditeur. Le 31 janvier donne le 28 ou le 29 février.
export function echeanceSuivante(date, periode = "mois") {
  if (!lue(date)) return null;
  const [a, m, j] = lue(date).split("-").map(Number);
  const mois = m - 1 + (periode === "an" ? 12 : 1);
  const dernier = new Date(Date.UTC(a, mois + 1, 0)).getUTCDate();
  return new Date(Date.UTC(a, mois, Math.min(j, dernier))).toISOString().slice(0, 10);
}

// ---- Ce que voit l'agence ----------------------------------------------------------------------------------------------------------------
// La réponse de mon_abonnement(). null : rien à montrer (organisation éditrice, base sans la migration).
export function lireAbonnement(r) {
  if (!r || typeof r !== "object" || r.hors_cycle !== false || !r.statut) return null;
  return { ...r, jour: lue(r.jour), essai_fin: lue(r.essai_fin), grace_fin: lue(r.grace_fin), prochaine_echeance: lue(r.prochaine_echeance), administre: r.administre === true, encaissements: r.encaissements || [], historique: r.historique || [] };
}
const dansNJours = (n) => (n <= 0 ? N_("aujourd'hui") : n === 1 ? N_("demain") : null);

// Le bandeau : null, ou { cle, valeurs, ton, niveau, masquable }. Les avis d'essai, d'échéance et de grâce ne vont qu'à l'administration. La
// lecture seule se dit à toute l'équipe, sinon un refus d'enregistrer reste incompris. `niveau` : un avis masqué revient au seuil suivant.
export function bandeauAbonnement(A) {
  if (!A) return null;
  const seuil = (n) => (n <= 1 ? 1 : n <= 3 ? 3 : 7);
  const avis = (n, fin, cles, ton = "avis") => ({ cle: dansNJours(n) ? cles.proche : cles.loin, valeurs: { n, date: fin, quand: dansNJours(n) }, ton, niveau: `${A.statut}:${fin}:${seuil(n)}`, masquable: true });
  if (A.statut === "lecture_seule")
    return { cle: A.administre ? N_("Outil en lecture seule : tout se lit et s'exporte, rien ne s'enregistre. Réglez l'abonnement pour tout rouvrir.") : N_("Outil en lecture seule : tout se lit, rien ne s'enregistre. L'administration de l'agence peut tout rouvrir."), valeurs: {}, ton: "ferme", niveau: "lecture_seule", masquable: false };
  if (!A.administre) return null;
  if (A.statut === "essai") {
    const n = joursEntre(A.jour, A.essai_fin);
    if (n === null || n > 7) return null;
    return avis(n, A.essai_fin, { loin: N_("Votre essai se termine dans {n} jours, le {date}. Ensuite, l'outil passe en lecture seule."), proche: N_("Votre essai se termine {quand}. Ensuite, l'outil passe en lecture seule.") }, n <= 1 ? "alerte" : "avis");
  }
  if (A.statut === "actif") {
    const n = joursEntre(A.jour, A.prochaine_echeance);
    if (n === null || n > 7) return null;
    return avis(n, A.prochaine_echeance, { loin: N_("Prochaine échéance de votre abonnement dans {n} jours, le {date}."), proche: N_("Votre abonnement est à régler {quand}.") });
  }
  if (A.statut === "impaye") {
    const n = joursEntre(A.jour, A.grace_fin);
    if (n === null) return null;
    return { ...avis(n, A.grace_fin, { loin: N_("Abonnement à régler. Sans règlement, l'outil passe en lecture seule après le {date}, dans {n} jours."), proche: N_("Abonnement à régler {quand} au plus tard. Ensuite, l'outil passe en lecture seule.") }, "alerte"), masquable: n > 7 };
  }
  return null;
}

// « Ce qui se passe ensuite », en une à trois phrases datées, pour la page Abonnement de l'agence.
export function suite(A) {
  if (A.statut === "essai") return [{ cle: N_("Tout fonctionne jusqu'au {date} compris."), valeurs: { date: A.essai_fin } }, { cle: N_("Le lendemain, sans abonnement, l'outil passe en lecture seule. Vos données restent là, rien n'est effacé."), valeurs: {} }];
  if (A.statut === "actif")
    return A.prochaine_echeance
      ? [{ cle: N_("À régler au plus tard le {date}."), valeurs: { date: A.prochaine_echeance } }, { cle: N_("Sans règlement, tout fonctionne encore {n} jours. Ensuite, l'outil passe en lecture seule. Rien n'est effacé."), valeurs: { n: A.grace_jours } }]
      : [{ cle: N_("Tout fonctionne. Aucune échéance n'est notée pour l'instant."), valeurs: {} }];
  if (A.statut === "impaye") return [{ cle: N_("L'échéance est passée. Tout fonctionne jusqu'au {date} compris."), valeurs: { date: A.grace_fin } }, { cle: N_("Le lendemain, sans règlement, l'outil passe en lecture seule. Dès que le règlement est noté, tout se rouvre."), valeurs: {} }];
  if (A.statut === "lecture_seule")
    return [{ cle: N_("Vous lisez, exportez et imprimez tout. Rien ne s'ajoute et rien ne se modifie."), valeurs: {} }, { cle: N_("Les messages WhatsApp et les demandes de votre site continuent d'arriver."), valeurs: {} }, { cle: N_("Dès que le règlement est noté, tout se rouvre, sans perte."), valeurs: {} }];
  return [];
}

// ---- L'éditeur : gestes proposés selon le statut -----------------------------------------------------------------------------------------------
// date : le geste demande une date (fin d'essai, échéance ou fin de grâce) ; danger : il ferme quelque chose chez l'agence.
const GESTES = {
  prolonger: { vers: "essai", nom: N_("Prolonger l'essai"), date: N_("Dernier jour de l'essai"), effet: N_("L'agence garde tous ses écrans jusqu'à ce jour compris. Son administration est prévenue.") },
  rouvrir_essai: { vers: "essai", nom: N_("Rouvrir l'essai"), date: N_("Dernier jour de l'essai"), effet: N_("Tout se rouvre chez l'agence jusqu'à ce jour compris. Son administration est prévenue.") },
  activer: { vers: "actif", nom: N_("Activer l'abonnement"), date: N_("Prochaine échéance"), effet: N_("L'agence passe en abonnement actif. Pour un règlement reçu, notez plutôt l'encaissement : il active aussi.") },
  grace: { vers: "impaye", nom: N_("Donner un délai"), date: N_("Dernier jour avant la lecture seule"), effet: N_("L'agence continue d'écrire jusqu'à ce jour compris. Son administration est prévenue.") },
  lecture: { vers: "lecture_seule", nom: N_("Passer en lecture seule"), danger: true, effet: N_("L'agence lit et exporte tout, mais n'enregistre plus rien. Les messages WhatsApp reçus sont gardés.") },
  suspendre: { vers: "suspendu", nom: N_("Suspendre"), danger: true, effet: N_("Toute l'équipe de l'agence perd l'accès à ses écrans et ne voit plus qu'une page d'explication. Ses messages WhatsApp et les demandes de son site continuent d'arriver. Rien n'est effacé.") },
  retablir: { vers: null, nom: N_("Rétablir l'accès"), effet: N_("L'agence revient à son état d'avant. Si une date est passée entre-temps, elle revient en impayé ou en lecture seule.") },
};
const GESTES_PAR_STATUT = {
  essai: ["prolonger", "activer", "lecture", "suspendre"],
  actif: ["lecture", "suspendre"],
  impaye: ["grace", "activer", "lecture", "suspendre"],
  lecture_seule: ["activer", "grace", "rouvrir_essai", "suspendre"],
  suspendu: ["retablir"],
};
export const gestesDe = (statut) => (GESTES_PAR_STATUT[statut] || []).map((id) => ({ id, ...GESTES[id] }));
// La date proposée pour un geste, à partir du jour de l'agence.
export function dateProposee(geste, { jour, essai_fin, periode = "mois", prochaine_echeance }) {
  if (geste === "prolonger" || geste === "rouvrir_essai") return ajouterJours(lue(essai_fin) && joursEntre(jour, essai_fin) > 0 ? essai_fin : jour, 14);
  if (geste === "grace") return ajouterJours(jour, 14);
  if (geste === "activer") return lue(prochaine_echeance) && joursEntre(jour, prochaine_echeance) >= 0 ? lue(prochaine_echeance) : echeanceSuivante(jour, periode);
  return null;
}

// Même matrice que statut_passage_permis (migration 250), comparée par le test.
export const PASSAGES = {
  essai: ["actif", "lecture_seule", "suspendu"],
  actif: ["impaye", "lecture_seule", "suspendu"],
  impaye: ["actif", "lecture_seule", "suspendu"],
  lecture_seule: ["essai", "actif", "impaye", "suspendu"],
  suspendu: ["essai", "actif", "impaye", "lecture_seule"],
};

// Un encaissement saisi : { valeurs } prêtes pour la base, ou { erreur, champ }. Le montant s'écrit avec une virgule ou un point.
export function encaissementDepuisFormulaire({ recu_le, montant, devise, moyen, reference, echeance }, jour) {
  const n = Number(String(montant || "").trim().replace(/[\s'’]/g, "").replace(",", "."));
  if (!lue(recu_le)) return { erreur: N_("Choisissez la date de réception."), champ: "recu_le" };
  if (joursEntre(jour, recu_le) > 1) return { erreur: N_("La date de réception ne peut pas être dans le futur."), champ: "recu_le" };
  if (!String(montant || "").trim() || !Number.isFinite(n) || n === 0) return { erreur: N_("Écrivez le montant reçu. Un remboursement s'écrit en négatif."), champ: "montant" };
  if (!/^[A-Za-z]{3}$/.test(String(devise || "").trim())) return { erreur: N_("Écrivez la devise en trois lettres, par exemple EUR."), champ: "devise" };
  if (!String(moyen || "").trim()) return { erreur: N_("Dites comment le règlement est arrivé."), champ: "moyen" };
  if (n < 0 && lue(echeance)) return { erreur: N_("Un remboursement ne change pas l'échéance : videz-la."), champ: "echeance" };
  if (lue(echeance) && joursEntre(jour, echeance) < 0) return { erreur: N_("Cette échéance est déjà passée : l'agence resterait en impayé."), champ: "echeance" };
  return { valeurs: { recu_le: lue(recu_le), montant: Math.round(n * 100) / 100, devise: String(devise).trim().toUpperCase(), moyen: String(moyen).trim().slice(0, 60), reference: String(reference || "").trim().slice(0, 120), echeance: lue(echeance) } };
}

// Ce que l'encaissement contredit dans la formule de l'agence : { cle, valeurs } à confirmer, ou null. Sans montant réglé, rien à comparer.
export function ecartEncaissement({ montant, devise, echeance }, { montant: prix, devise: attendue, periode = "mois" }, base) {
  if (montant < 0 || !(Number(prix) > 0)) return null;
  if (attendue && devise !== attendue) return { cle: N_("La formule est en {attendue}, ce règlement est en {devise}."), valeurs: { attendue, devise } };
  if (!lue(echeance)) return null;
  // Une semaine de plus est un geste commercial, pas une période.
  const fin = ajouterJours(echeance, -7);
  let n = 0;
  for (let d = lue(base); d < fin && n < 40; n++) d = echeanceSuivante(d, periode);
  const du = Math.round(Number(prix) * Math.max(n, 1) * 100) / 100;
  return montant >= du ? null : { cle: N_("Jusqu'à cette échéance, la formule demande {du}. Le règlement est de {montant}."), valeurs: { du, montant } };
}

// Ce règlement laisse-t-il l'échéance où elle est ? Partiel, remboursement, ou ancien règlement saisi après coup : la plus tardive compte.
export const echeanceInchangee = ({ echeance }, { prochaine_echeance }) => !!lue(prochaine_echeance) && (!lue(echeance) || lue(echeance) <= lue(prochaine_echeance));

// ---- L'éditeur : la liste ---------------------------------------------------------------------------------------------------------------------
export const PAR_PAGE = 50;
export const TRIS = [
  { id: "nom", nom: N_("Agence"), sens: "asc" },
  { id: "statut", nom: N_("Statut"), sens: "asc" },
  { id: "echeance", nom: N_("Échéance"), sens: "asc" },
  { id: "usage", nom: N_("Dernier usage"), sens: "desc" },
  { id: "quota", nom: N_("Quota d'IA"), sens: "desc" },
  { id: "cree", nom: N_("Date de création"), sens: "desc" },
];
// Même résultat que editeur_agences() (migration 253), pour la démonstration. `lignes` : la forme de editeur_agences_lignes().
export function listerAgences(lignes, { recherche = "", statuts = null, alerte = "", tri = "nom", sens = "asc", limite = PAR_PAGE, decalage = 0 } = {}) {
  const q = String(recherche || "").trim().toLowerCase();
  const chiffres = /\d{3}/.test(q) ? q.replace(/\D/g, "") : "";
  const garde = lignes.filter((l) => (!q || l.nom.toLowerCase().includes(q) || String(l.admin_email || "").toLowerCase().includes(q) || (chiffres && String(l.whatsapp || "").includes(chiffres))) && (!statuts || !statuts.length || statuts.includes(l.statut)) && (!alerte || (alerte === "toutes" ? l.alertes.length > 0 : l.alertes.includes(alerte))));
  const ordre = STATUTS.map((s) => s.id);
  const valeur = { nom: (l) => l.nom.toLowerCase(), statut: (l) => ordre.indexOf(l.statut), echeance: (l) => l.date_utile, usage: (l) => l.usage_le, quota: (l) => l.ia_pct, cree: (l) => l.cree_le }[tri] || ((l) => l.nom.toLowerCase());
  const s = sens === "desc" ? -1 : 1;
  const vide = (x) => x === null || x === undefined || x === "";
  const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  garde.sort((a, b) => {
    const x = valeur(a), y = valeur(b);
    if (vide(x) !== vide(y)) return vide(x) ? 1 : -1;
    return (vide(x) ? 0 : s * compare(x, y)) || compare(a.nom.toLowerCase(), b.nom.toLowerCase()) || compare(a.id, b.id);
  });
  const comptes = {};
  for (const l of lignes) comptes[l.statut] = (comptes[l.statut] || 0) + 1;
  return { total: garde.length, agences: lignes.length, alertes: lignes.filter((l) => l.alertes.length).length, comptes, lignes: garde.slice(decalage, decalage + limite) };
}

// Le temps écoulé depuis le dernier usage : { cle, n } pour l'écran.
export function depuis(iso, maintenant = Date.now()) {
  if (!iso) return { cle: N_("Jamais"), n: 0 };
  const j = Math.floor((maintenant - Date.parse(iso)) / 86400000);
  if (j <= 0) return { cle: N_("Aujourd'hui"), n: 0 };
  if (j === 1) return { cle: N_("Hier"), n: 1 };
  return { cle: N_("Il y a {n} jours"), n: j };
}
