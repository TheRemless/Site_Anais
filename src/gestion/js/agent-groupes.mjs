// Agent de Gestion : trois cartes « de groupe » (migration 270, 06.12.2026) : annuler plusieurs services d'un dossier d'un coup, prévenir de
// la météo les clients qui partent en bateau un jour donné, envoyer les rappels de veille. LOGIQUE PURE : aucune dépendance, aucune lecture,
// aucune écriture. outils.js lit les données (avec la session de la personne, donc sous les règles RLS) et appelle ces fonctions ; l'écran
// valide les cartes et fait le reste (facture, messages, envoi). Rien ne part sans le clic de la personne.
// Sans dépendance : copie identique dans src/gestion/js/agent-groupes.mjs (cp supabase/functions/agent/groupes.js src/gestion/js/agent-groupes.mjs),
// un test vérifie l'égalité (tests/gestion-agent-groupes.test.js).
//
// Règles tenues ici :
//   - aucun montant, aucun net, aucune commission, aucun nom de partenaire, aucun téléphone dans une carte ni dans ce qui repart chez le modèle ;
//   - « en bateau » vient du CATALOGUE (modèle de voucher du service, trajet, famille et groupe de la prestation), jamais du libellé de la
//     réservation ni de celui de la prestation ; sans réponse du catalogue, le service est « inconnu » (compté à part, jamais pris) ;
//   - une demande qu'on ne peut pas tenir en entier est refusée avec son motif, jamais réduite en silence (service déjà annulé, référence
//     d'un autre dossier).

export const DROIT_ECRIRE = "dossiers.ecrire";
export const NOMS_OUTILS_GROUPES = ["proposer_annulation", "proposer_avis_meteo", "proposer_rappels"];
export const GENRES_GROUPES = ["annulation", "meteo", "rappels"];
// Services d'une carte météo : au plus 40 (l'écran lit la liste dans la carte).
export const SERVICES_METEO_MAX = 40;

// ---- Petits outils de texte et de date ------------------------------------------------------------------------------------------------

const sansAccents = (s) =>
  String(s || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
const texte = (x, max = 300) => (typeof x === "string" ? x.replace(/\s+/g, " ").trim().slice(0, max) : "");
// Une vraie date du calendrier : « 2026-13-01 » et « 2026-02-30 » sont refusées (pas de panne sur une date impossible).
export const dateValide = (s) => {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};
export const jourSuivant = (date) => new Date(new Date(`${date}T00:00:00Z`).getTime() + 86400000).toISOString().slice(0, 10);
export const nomClient = (c) => (c ? texte([c.prenom, c.nom].filter(Boolean).join(" "), 80) : "");
// Les 8 premiers caractères d'un identifiant, comme refDe d'outils.js (R-1a2b3c4d).
const courtDe = (id) => String(id || "").replace(/-/g, "").toLowerCase().slice(0, 8);
const prefixeReservation = (ref) => {
  const m = /^R-([0-9a-f]{8})$/i.exec(String(ref || "").trim());
  return m ? m[1].toLowerCase() : null;
};

// La date d'un avis météo ou de rappels : "" = demain (jour suivant `aujourdhui`), sinon une date réelle, jamais passée.
export function dateDuJour(saisie, aujourdhui) {
  if (!dateValide(aujourdhui)) return { erreur: "date_du_jour_inconnue", conseil: "La date du jour n'est pas connue : demande à la personne de donner la date en toutes lettres (AAAA-MM-JJ)." };
  const brut = String(saisie || "").trim();
  if (!brut) return { date: jourSuivant(aujourdhui), par_defaut: true };
  if (!dateValide(brut)) return { erreur: "date_invalide", conseil: "Donne la date au format AAAA-MM-JJ, ou laisse-la vide pour demain." };
  if (brut < aujourdhui) return { erreur: "date_passee", conseil: "Cette date est passée : on ne prévient pas pour un jour écoulé. Demande à la personne quel jour elle vise." };
  return { date: brut, par_defaut: false };
}

// ---- 1. Annulation de plusieurs services d'un dossier ---------------------------------------------------------------------------------

const parDateHeure = (a, b) => String(a.date_service || "").localeCompare(String(b.date_service || "")) || String(a.heure_pickup || "").localeCompare(String(b.heure_pickup || ""));
const annule = (r) => r.statut === "annule";
const libelleDe = (r) => texte(r.libelle, 160);

// Les services visés. `reservations` : celles du dossier (statut, libelle…) ; `refs` : les références R-… données ([] = tous les services
// encore actifs). Rend { visees (ordre date et heure), tous } ou { erreur, conseil, ... }.
export function choisirServices(reservations = [], refs = []) {
  const toutes = [...(reservations || [])].sort(parDateHeure);
  const actives = toutes.filter((r) => !annule(r));
  if (!actives.length) return { erreur: "aucun_service_actif", conseil: "Tous les services de ce dossier sont déjà annulés : il n'y a rien à annuler. Dis-le à la personne." };
  const demandees = [...new Set((refs || []).map((x) => String(x || "").trim()).filter(Boolean))];
  if (!demandees.length) return { visees: actives, tous: true };
  const trouvees = [];
  const inconnues = [];
  for (const ref of demandees) {
    const p = prefixeReservation(ref);
    const r = p ? toutes.find((x) => courtDe(x.id) === p) : null;
    if (r) trouvees.push(r);
    else inconnues.push(texte(ref, 20));
  }
  if (inconnues.length) return { erreur: "service_inconnu", references: inconnues, conseil: "Cette référence R-… n'est pas un service de ce dossier : relis le dossier (lire_dossier) et reprends les références qu'il rend. Rien n'a été proposé." };
  const deja = trouvees.filter(annule);
  if (deja.length) return { erreur: "deja_annule", services: deja.map(libelleDe), conseil: "Ces services sont déjà annulés : dis-le à la personne, et reprends la demande sans eux si elle veut annuler les autres. Rien n'a été proposé." };
  const uniques = [...new Map(trouvees.map((r) => [r.id, r])).values()].sort(parDateHeure);
  return { visees: uniques, tous: uniques.length === actives.length };
}

// La carte « annulation ». `dossier` : la ligne du dossier ; `client` : sa fiche (prénom, nom : le nom sert aussi à l'effacement d'une
// personne, jamais le téléphone) ; `visees` et `tous` : de choisirServices ; `entreprise` : le slug en mode unifié, sinon "".
export function carteAnnulation({ titre = "", raison = "", dossier, client = null, visees = [], tous = false, entreprise = "" } = {}) {
  const services = visees.map((r) => ({ id: r.id, libelle: libelleDe(r), date: r.date_service || "", heure: texte(r.heure_pickup, 10) }));
  return {
    genre: "annulation",
    titre: texte(titre, 120) || `Annulation, dossier ${texte(dossier.ref, 30)}`,
    donnees: {
      dossier_id: dossier.id,
      dossier_ref: texte(dossier.ref, 30),
      entite_id: dossier.entite_id || null,
      ...(entreprise ? { entreprise } : {}),
      client: nomClient(client),
      reservation_ids: visees.map((r) => r.id),
      services,
      tous: tous === true,
      raison: texte(raison, 240),
    },
  };
}
// Ce qui repart chez le modèle : le nombre et les libellés, jamais un montant, un net, un téléphone ni un partenaire.
export const retourAnnulation = (carte) => ({ services: carte.donnees.services.map((s) => s.libelle), nombre_services: carte.donnees.services.length, tous: carte.donnees.tous });

// ---- 2. Avis météo : qui part en bateau ce jour-là ------------------------------------------------------------------------------------

export const CRITERE_BATEAU = "d'après le catalogue : le modèle de voucher choisi sur le service, sinon le mode du trajet, sinon la famille et le groupe de la prestation ; jamais le libellé";

// Recopie à l'identique de modeTrajet (src/gestion/js/operations-calc.mjs) : « bateau » (que de l'eau), « route » (minivan, bus, taxi),
// « mixte » (les deux), "" (inconnu). Un test compare les deux.
const EAU = /speed ?boat|ferry|\bboat|catamaran|longtail|long-tail|bateau|express boat|ship/i;
const ROUTE = /mini ?van|\bvan\b|mini ?bus|\bbus\b|taxi|\bcar\b|pick-?up|voiture|songthaew|sawngthaew/i; // code-en-dur[slug écrit]: copie à l'identique de ROUTE (operations-calc.mjs), un mot de transport du champ « mode » du catalogue, pas une entreprise
export function modeTrajet(trajet) {
  const m = String((trajet && trajet.mode) || "");
  const eau = EAU.test(m);
  const route = ROUTE.test(m);
  return eau && route ? "mixte" : eau ? "bateau" : route ? "route" : "";
}

const MODELES_BATEAU = ["billet", "bateau"];
const MODELES_TERRE = ["transfert", "activite", "location", "aucun"];
// Le groupe d'une prestation (jamais son libellé). Mots entiers : « Vanilla » n'est pas un van.
const GROUPE_ROUTE = /(?<![a-z])(?:taxis?|(?:mini ?)?vans?|minibus)(?![a-z])/;
const GROUPE_EAU = /(?<![a-z])(?:speed ?boats?|ferry|ferries|bateaux?|boats?)(?![a-z])/;

// « oui » | « non » | « inconnu », dans cet ordre : (a) le modèle de voucher choisi sur le service ; (b) le mode du trajet du catalogue ; (c) la
// famille et le groupe de la prestation ; (d) hors catalogue : « inconnu ». Un partenaire ne tranche jamais seul (ses points d'embarquement
// ne disent pas que CE service part en bateau) : `partenaire` est accepté pour que l'appelant n'ait rien à trier, et ignoré.
export function serviceEnBateau(reservation = {}, { prestation = null, trajet = null, partenaire = null } = {}) {
  const modele = String(reservation.modele_voucher ?? (reservation.details && reservation.details.modele_voucher) ?? "").trim().toLowerCase();
  if (MODELES_BATEAU.includes(modele)) return "oui";
  if (MODELES_TERRE.includes(modele)) return "non";
  if (reservation.trajet_id) {
    const m = trajet ? modeTrajet(trajet) : "";
    return m === "bateau" || m === "mixte" ? "oui" : m === "route" ? "non" : "inconnu";
  }
  if (reservation.prestation_id) {
    if (!prestation) return "inconnu";
    const famille = sansAccents(prestation.famille).trim();
    const groupe = sansAccents(prestation.groupe);
    if (famille === "excursion") return GROUPE_ROUTE.test(groupe) ? "non" : "oui";
    // Un transfert dont le groupe ne dit ni bateau ni route (« Lanta - Phi Phi », « Donsak ») ne se devine pas : « inconnu », compté à part et jamais pris.
    if (famille === "transfert") return GROUPE_EAU.test(groupe) ? "oui" : GROUPE_ROUTE.test(groupe) ? "non" : "inconnu";
    if (["activite", "location", "frais"].includes(famille)) return "non";
    return "inconnu";
  }
  return "inconnu";
}

const aUnNumero = (c) => !!c && String(c.telephone || "").replace(/\D/g, "").length >= 6;
const parHeure = (a, b) => (a.heure ? (b.heure ? a.heure.localeCompare(b.heure) : -1) : b.heure ? 1 : 0) || a.libelle.localeCompare(b.libelle);

// Le tri d'un jour : les services (non annulés, de dossiers non annulés) en bateau, ceux qui ne le sont pas, ceux qu'on ne peut pas classer.
// `donnees` : { reservations, dossiers, clients, prestations, trajets, partenaires } du jour. Rend { total, non, inconnus, bateaux: [...] } ;
// chaque bateau porte le nécessaire à la carte (jamais un téléphone).
export function triDuJour({ reservations = [], dossiers = [], clients = [], prestations = [], trajets = [], partenaires = [] } = {}) {
  const dossierDe = new Map((dossiers || []).map((d) => [d.id, d]));
  const clientDe = new Map((clients || []).map((c) => [c.id, c]));
  const prestationDe = new Map((prestations || []).map((p) => [p.id, p]));
  const trajetDe = new Map((trajets || []).map((t) => [t.id, t]));
  const partenaireDe = new Map((partenaires || []).map((p) => [p.id, p]));
  const sortie = { total: 0, non: 0, inconnus: 0, bateaux: [] };
  for (const r of reservations || []) {
    if (annule(r)) continue;
    const d = dossierDe.get(r.dossier_id);
    if (d && d.annule) continue;
    sortie.total++;
    // Sans son dossier, on ne sait ni qui prévenir ni si le dossier est annulé : jamais pris.
    const rep = d ? serviceEnBateau(r, { prestation: prestationDe.get(r.prestation_id) || null, trajet: trajetDe.get(r.trajet_id) || null, partenaire: partenaireDe.get(r.partenaire_id) || null }) : "inconnu";
    if (rep === "non") sortie.non++;
    else if (rep === "inconnu") sortie.inconnus++;
    else {
      const c = clientDe.get(d.client_id) || null;
      sortie.bateaux.push({ reservation_id: r.id, dossier_id: r.dossier_id, client_cle: d.client_id || r.dossier_id, libelle: libelleDe(r), heure: texte(r.heure_pickup, 10), client: nomClient(c), a_numero: aUnNumero(c) });
    }
  }
  return sortie;
}

// La carte « meteo », ou { aucun_bateau } quand aucun service du jour n'est en bateau (pas de carte : le modèle le dit).
export function carteMeteo({ titre = "", raison = "", date, entiteId = null, entreprise = "", ...jour } = {}) {
  const tri = triDuJour(jour);
  if (!tri.bateaux.length) return { aucun_bateau: { aucun_bateau: true, date, services_ce_jour: tri.total, inconnus: tri.inconnus, critere: CRITERE_BATEAU, ...(tri.inconnus ? { conseil: "Dis-le tel quel : aucun service en bateau d'après le catalogue ce jour-là, et " + tri.inconnus + " service(s) hors catalogue que le catalogue ne permet pas de classer (à regarder à la main)." } : {}) } };
  const tries = [...tri.bateaux].sort(parHeure);
  const gardes = tries.slice(0, SERVICES_METEO_MAX);
  const exclus = { sans_numero: gardes.filter((s) => !s.a_numero).length, inconnus: tri.inconnus, ...(tries.length > gardes.length ? { au_dela: tries.length - gardes.length } : {}) };
  return {
    carte: {
      genre: "meteo",
      titre: texte(titre, 120) || `Avis météo du ${date}`,
      donnees: {
        date,
        entite_id: entiteId || null,
        ...(entreprise ? { entreprise } : {}),
        raison: texte(raison, 240),
        critere: CRITERE_BATEAU,
        services: gardes.map(({ reservation_id, dossier_id, libelle, heure, client, a_numero }) => ({ reservation_id, dossier_id, libelle, heure, client, a_numero })),
        exclus,
      },
    },
    clients: new Set(gardes.map((s) => s.client_cle)).size,
  };
}
// Ce qui repart chez le modèle : des nombres, le critère, jamais un téléphone, un nom de partenaire ni un montant.
export const retourMeteo = (carte, clients) => ({ date: carte.donnees.date, services: carte.donnees.services.length, clients, sans_numero: carte.donnees.exclus.sans_numero, inconnus: carte.donnees.exclus.inconnus, ...(carte.donnees.exclus.au_dela ? { au_dela: carte.donnees.exclus.au_dela } : {}), critere: carte.donnees.critere });

// ---- 3. Rappels de veille -------------------------------------------------------------------------------------------------------------

// La carte « rappels » : seulement la date. L'écran calcule tout (le Point du soir).
/** @param {{ titre?: string, date?: string }} [entree] */
export function carteRappels({ titre = "", date } = {}) {
  return { genre: "rappels", titre: texte(titre, 120) || `Rappels du ${date}`, donnees: { date } };
}
