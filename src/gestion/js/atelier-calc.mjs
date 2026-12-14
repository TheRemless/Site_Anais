// L'atelier des vouchers (14.12.2026) : ce que l'agence règle elle-même sur ses vouchers et ses confirmations de réservation. Pour chaque
// modèle : les lignes affichées ou masquées, leur ordre, leur intitulé, ses propres lignes et textes avec des variables, l'heure « around ».
// Trois couches, de la plus générale à la plus précise : toute l'entreprise, un genre de service, un partenaire. Chaque couche ne garde que ses
// différences : ce qui change pour toute l'entreprise suit partout. Sans aucun réglage, le voucher sort exactement comme avant.
// Rangé dans `reglages.voucher.atelier` : { entreprise: { bateau: couche, … }, genres: { g_x: { … } }, partenaires: { id: { … } } }.
// Logique pure, sans DOM, testée dans tests/gestion-atelier.test.js.
import { N_ } from "./i18n.mjs";

export const MODELES_ATELIER = ["billet", "bateau", "transfert", "activite", "location", "confirmation"];
export const MAX_AJOUTS = 30;
export const LONGUEUR_LIBELLE = 80;
export const LONGUEUR_TEXTE = 600;
export const LANGUES_ATELIER = ["en", "fr"];
export const ENVIRON = ["", "toujours", "jamais"];
const RE_AJOUT = /^x_[a-z0-9]{4,12}$/;
const RE_ID = /^[a-z_0-9]{2,40}$/;

// ---- Le catalogue des lignes de chaque modèle -----------------------------------------------------------------------------------------
// `cle` : le texte imprimé (textes-voucher.mjs) qui sert d'intitulé ; `nom` : le nom à l'écran d'une ligne sans intitulé ; `avec` : ligne
// écrite à la suite d'une autre (elle se masque, elle ne se déplace pas) ; `fixe` : sans place à choisir ; `rempli` : ne s'imprime que remplie.
const L = (id, cle, plus = {}) => ({ id, cle, ...plus });
const ENTETE = [L("adresse", null, { nom: N_("Adresse de l'entreprise"), fixe: true, rempli: true }), L("licence", "licence", { fixe: true, rempli: true }), L("whatsapp", "whatsapp", { fixe: true, rempli: true }), L("email", "email", { fixe: true, rempli: true }), L("date_emission", "date_emission", { fixe: true })];
const CHAMPS = L("champs", null, { nom: N_("Champs de l'agence cochés « imprimé sur le voucher »"), rempli: true });
const OPTIONS = L("options", "options", { rempli: true });
const OPERATEUR = L("operateur", "operateur", { rempli: true });
const NOTE_SERVICE = L("remarques", "remarques", { rempli: true });
const CLIENT = [L("nom_client", "nom_client"), L("telephone", "telephone", { rempli: true })];
const HOTEL = [L("hotel", "hotel", { rempli: true }), L("chambre", "chambre", { avec: "hotel", rempli: true })];
const PAIEMENT = (...avant) => [...avant, L("statut_paiement", "statut_paiement", { note: N_("avec l'acompte et le reste à payer") }), L("remarques_paiement", null, { nom: N_("Remarques de paiement saisies sur la réservation"), rempli: true })];
const MERCI = L("merci", null, { nom: N_("Message de fin (Réglages > Vouchers)") });

const RESERVATION = {
  billet: [L("route", "route"), OPTIONS, L("date_trajet", "date_trajet"), L("heure_depart", "heure_depart"), L("heure_arrivee", "heure_arrivee", { avec: "heure_depart", rempli: true }), L("bateau", "bateau", { rempli: true }), L("compagnie", "compagnie", { rempli: true }), L("embarcadere", "embarcadere", { rempli: true }), L("pickup_hotel", "pickup_hotel", { rempli: true, heure: true }), L("passagers", "passagers"), L("bagages", "bagages", { rempli: true }), NOTE_SERVICE, CHAMPS],
  bateau: [L("nom_tour", "nom_tour"), OPTIONS, L("date", "date"), L("horaires", "horaires", { rempli: true }), L("bateau", "bateau", { rempli: true }), L("quai", "quai", { rempli: true }), L("heure_pickup", "heure_pickup", { heure: true }), L("lieu_pickup", "lieu_pickup"), L("passagers", "passagers"), L("type_tour", "type_tour"), OPERATEUR, NOTE_SERVICE, CHAMPS],
  transfert: [L("date", "date"), OPTIONS, L("heure_pickup", "heure_pickup", { heure: true }), L("heure_depart", "heure_depart", { rempli: true }), L("lieu_pickup", "lieu_pickup", { retour: "pickup_retour" }), L("drop_off", "drop_off", { retour: "programme_trajet" }), L("duree", "duree", { rempli: true }), L("vol", "vol", { rempli: true }), L("passagers", "passagers"), L("bagages", "bagages", { avec: "passagers", rempli: true }), L("type_transfert", "type_transfert"), OPERATEUR, NOTE_SERVICE, CHAMPS],
  location: [L("vehicule", "vehicule"), OPTIONS, L("type_moteur", "type_moteur", { rempli: true }), L("prise", "prise", { heure: false }), L("lieu_pickup", "lieu_pickup"), L("retour", "retour"), L("lieu_retour", "lieu_retour"), L("duree_location", "duree_location", { rempli: true }), L("conducteur", "conducteur"), L("permis", "permis", { rempli: true }), L("equipement", "equipement", { rempli: true }), OPERATEUR, NOTE_SERVICE, CHAMPS],
  activite: [L("activite", "activite"), OPTIONS, L("programme", "programme", { rempli: true }), L("date_heure", "date_heure"), L("duree", "duree", { rempli: true }), L("heure_pickup", "heure_pickup", { rempli: true, heure: true }), L("lieu_pickup", "lieu_pickup", { rempli: true }), L("passagers", "invites"), OPERATEUR, NOTE_SERVICE, CHAMPS],
};
const PAIEMENTS = {
  billet: PAIEMENT(L("prix_total", "prix_total")),
  bateau: PAIEMENT(L("prix_total", "prix_total"), L("parc", "parc", { rempli: true })).flatMap((l) => (l.id === "statut_paiement" ? [l, L("total_jour", "total_jour", { rempli: true, note: N_("avec les frais de parc du jour") })] : [l])),
  transfert: PAIEMENT(L("prix_total", "prix_total")),
  location: PAIEMENT(L("tarif_jour", "tarif_jour", { rempli: true }), L("prix_total", "prix_total"), L("caution", "caution", { rempli: true })),
  activite: PAIEMENT(L("prix_personne", "prix_personne", { rempli: true }), L("prix_total", "montant_total")),
};
const FIN = {
  billet: [L("checkin", "checkin", { rempli: true }), MERCI],
  bateau: [MERCI],
  transfert: [L("note", null, { nom: N_("Note des vouchers de transfert"), rempli: true }), MERCI],
  location: [L("conditions", "conditions_location", { rempli: true }), MERCI],
  activite: [MERCI],
};

// La confirmation de réservation : un cadre de rubriques (clés « b_… »), puis le texte du bas, qui n'est pas le même pour une entreprise de
// transferts (`direct` faux) et pour les transferts payés au chauffeur d'une agence (`direct` vrai).
const CADRE = [L("nom", "b_nom"), L("date", "b_date"), L("pickup", "b_pickup", { retour: "b_pickup_retour" }), L("heure", "b_heure", { heure: true }), L("programme", "b_programme", { nom: N_("Programme (retour au point de départ)"), rempli: true }), L("duree", "b_duree", { rempli: true }), L("dropoff", "b_dropoff"), L("passagers", "b_passagers"), L("bagages", "b_bagages", { rempli: true }), L("options", "b_options", { rempli: true }), CHAMPS, L("prix", "b_prix"), L("verse", "b_verse", { rempli: true }), L("reste", "b_reste", { rempli: true }), L("remarques", "b_remarques", { rempli: true })];
const INTRO = L("intro", null, { nom: N_("Phrase d'introduction"), fixe: true });
const CONTACT = L("contact", "b_contact", { fixe: true });
const CONSIGNES = L("consignes", null, { nom: N_("Paiement et consignes au client") });
const DANS = (id, nom) => L(id, null, { nom, avec: "consignes" });
const PIED = {
  transferts: [CONSIGNES, DANS("paiement", N_("Paiement au chauffeur")), DANS("attente", N_("Le chauffeur vous attend")), DANS("changement", N_("Prévenir en cas de changement")), L("merci", null, { nom: N_("Remerciement") }), L("salutation", null, { nom: N_("Salutation") }), L("signature", null, { nom: N_("Signature et lieu") })],
  direct: [L("info", null, { nom: N_("Titre « Informations et paiement »") }), CONSIGNES, DANS("paiement", N_("Paiement au chauffeur")), DANS("rencontre", N_("Point de rencontre")), DANS("assistance", N_("Assistance")), L("merci", null, { nom: N_("Remerciement") }), L("signature", null, { nom: N_("Signature") })],
};

export const SECTIONS = [
  ["entete", N_("En-tête")],
  ["client", N_("Client")],
  ["reservation", N_("Réservation")],
  ["paiement", N_("Paiement")],
  ["fin", N_("Bas du voucher")],
  ["haut", N_("Haut de la page")],
  ["pied", N_("Bas de la page")],
];
// Les sections d'un modèle : [{ id, nom, lignes, ajouts: les genres d'ajout permis }]. `taxi` : entreprise de transferts.
export function sectionsDe(modele, { taxi = false } = {}) {
  const nom = (id) => SECTIONS.find(([s]) => s === id)[1];
  const s = (id, lignes, ajouts = []) => ({ id, nom: nom(id), lignes, ajouts });
  if (modele === "confirmation") {
    return [s("haut", [INTRO]), s("reservation", CADRE, ["ligne"]), s("pied", [...PIED[taxi ? "transferts" : "direct"], CONTACT], ["texte"])];
  }
  const client = modele === "billet" || modele === "transfert" ? CLIENT : [...CLIENT, ...HOTEL];
  return [s("entete", ENTETE), s("client", client, ["ligne", "texte"]), s("reservation", RESERVATION[modele] || [], ["ligne", "texte"]), s("paiement", PAIEMENTS[modele] || [], ["ligne", "texte"]), s("fin", FIN[modele] || [MERCI], ["texte"])];
}
const sectionsAjout = (modele) => (modele === "confirmation" ? ["reservation", "pied"] : ["client", "reservation", "paiement", "fin"]);

// ---- Une couche, nettoyée --------------------------------------------------------------------------------------------------------------
const texte = (v, max) => (typeof v === "string" ? v.slice(0, max) : "");
const parLangue = (v, max) => Object.fromEntries(LANGUES_ATELIER.map((l) => [l, texte((v || {})[l], max)]).filter(([, t]) => t.trim()));
export function coucheNette(c, modele = null) {
  const x = c && typeof c === "object" ? c : {};
  const out = {};
  const masques = Object.fromEntries(Object.entries(x.masques || {}).filter(([k, v]) => RE_ID.test(k) && typeof v === "boolean"));
  if (Object.keys(masques).length) out.masques = masques;
  const ordre = Object.fromEntries(Object.entries(x.ordre || {}).map(([k, v]) => [k, Array.isArray(v) ? [...new Set(v.filter((i) => RE_ID.test(String(i))))] : []]).filter(([, v]) => v.length));
  if (Object.keys(ordre).length) out.ordre = ordre;
  const libelles = Object.fromEntries(Object.entries(x.libelles || {}).filter(([k]) => RE_ID.test(k)).map(([k, v]) => [k, parLangue(v, LONGUEUR_LIBELLE)]).filter(([, v]) => Object.keys(v).length));
  if (Object.keys(libelles).length) out.libelles = libelles;
  const vus = new Set();
  const sections = modele ? sectionsAjout(modele) : [...new Set(MODELES_ATELIER.flatMap(sectionsAjout))];
  const ajouts = (Array.isArray(x.ajouts) ? x.ajouts : [])
    .filter((a) => a && RE_AJOUT.test(a.id) && sections.includes(a.section) && !vus.has(a.id) && vus.add(a.id))
    .slice(0, MAX_AJOUTS)
    .map((a) => ({ id: a.id, section: a.section, type: a.type === "texte" ? "texte" : "ligne", libelle: parLangue(a.libelle, LONGUEUR_LIBELLE), texte: parLangue(a.texte, LONGUEUR_TEXTE) }));
  if (ajouts.length) out.ajouts = ajouts;
  if (x.environ === "toujours" || x.environ === "jamais") out.environ = x.environ;
  return out;
}
export const coucheVide = (c) => !c || !Object.keys(c).length;

// Deux couches l'une sur l'autre : la seconde l'emporte, ses ajouts viennent après.
export function fusionner(base, dessus) {
  const a = base || {};
  const b = dessus || {};
  const libelles = { ...(a.libelles || {}) };
  for (const [k, v] of Object.entries(b.libelles || {})) libelles[k] = { ...(libelles[k] || {}), ...v };
  const ajouts = new Map([...(a.ajouts || []), ...(b.ajouts || [])].map((x) => [x.id, x]));
  return coucheNette({ masques: { ...(a.masques || {}), ...(b.masques || {}) }, ordre: { ...(a.ordre || {}), ...(b.ordre || {}) }, libelles, ajouts: [...ajouts.values()], environ: b.environ || a.environ });
}

const atelierDe = (reglages) => ((reglages || {}).voucher || {}).atelier || {};
// La couche rangée pour une portée : { type: "entreprise" | "genre" | "partenaire", id }.
export function coucheDe(reglages, modele, portee = { type: "entreprise" }) {
  const a = atelierDe(reglages);
  const rangee = portee.type === "genre" ? ((a.genres || {})[portee.id] || {}) : portee.type === "partenaire" ? ((a.partenaires || {})[portee.id] || {}) : a.entreprise || {};
  return coucheNette(rangee[modele], modele);
}
// La disposition d'un voucher : entreprise, puis le genre du service, puis son partenaire.
export function disposition(reglages, modele, { genre = "", partenaire = "" } = {}) {
  let d = coucheDe(reglages, modele);
  if (genre) d = fusionner(d, coucheDe(reglages, modele, { type: "genre", id: genre }));
  if (partenaire) d = fusionner(d, coucheDe(reglages, modele, { type: "partenaire", id: partenaire }));
  return d;
}
// Les réglages avec la couche d'une portée remplacée (vide : retirée, « comme au départ »). Rend un nouvel objet.
export function avecCouche(reglages, modele, portee, couche) {
  const a = structuredClone(atelierDe(reglages));
  const nette = coucheNette(couche, modele);
  const cle = portee.type === "genre" ? "genres" : portee.type === "partenaire" ? "partenaires" : null;
  const porteur = cle ? ((a[cle] = a[cle] || {}), (a[cle][portee.id] = a[cle][portee.id] || {})) : (a.entreprise = a.entreprise || {});
  if (coucheVide(nette)) delete porteur[modele];
  else porteur[modele] = nette;
  if (cle && !Object.keys(a[cle][portee.id]).length) delete a[cle][portee.id];
  for (const k of ["entreprise", "genres", "partenaires"]) if (a[k] && !Object.keys(a[k]).length) delete a[k];
  const voucher = { ...((reglages || {}).voucher || {}) };
  if (Object.keys(a).length) voucher.atelier = a;
  else delete voucher.atelier;
  return { ...reglages, voucher };
}
// Les réglages particuliers d'un modèle : [{ type, id }].
export function porteesReglees(reglages, modele) {
  const a = atelierDe(reglages);
  return ["genres", "partenaires"].flatMap((k) => Object.entries(a[k] || {}).filter(([, m]) => !coucheVide(coucheNette(m[modele], modele))).map(([id]) => ({ type: k === "genres" ? "genre" : "partenaire", id })));
}

// ---- Ordre et masquage -----------------------------------------------------------------------------------------------------------------
export const estMasque = (d, id) => !!((d && d.masques) || {})[id];
// Les identifiants présents (dans l'ordre de départ) mis dans l'ordre choisi. Une ligne absente de la liste choisie (nouvelle ligne du
// logiciel, ligne ajoutée après) reste après celle qui la précède au départ ; en tête si elle était la première.
export function ordonner(ids, choisi) {
  if (!choisi || !choisi.length) return [...ids];
  const sortie = choisi.filter((i) => ids.includes(i));
  ids.forEach((id, k) => {
    if (sortie.includes(id)) return;
    const avant = ids.slice(0, k).reverse().find((i) => sortie.includes(i));
    sortie.splice(avant === undefined ? 0 : sortie.indexOf(avant) + 1, 0, id);
  });
  return sortie;
}
// Les unités d'une section à l'écran et sur le voucher : ses lignes déplaçables puis les ajouts, dans l'ordre choisi.
export function ordreSection(section, d) {
  const lignes = section.lignes.filter((l) => !l.avec && !l.fixe).map((l) => l.id);
  const ajouts = ((d && d.ajouts) || []).filter((a) => a.section === section.id).map((a) => a.id);
  return ordonner([...lignes, ...ajouts], ((d && d.ordre) || {})[section.id]);
}
export const libelleChoisi = (d, id, langue) => {
  const v = (((d && d.libelles) || {})[id] || {})[langue];
  return typeof v === "string" && v.trim() ? v.trim() : "";
};
// Le texte d'un ajout dans la langue du voucher ; sans français, l'anglais (jamais une ligne qui disparaît sans le dire).
export const texteAjout = (v, langue) => String((v || {})[langue] || (v || {}).en || (v || {}).fr || "").trim();

// Remplace les variables d'un texte. Une variable vide disparaît ; une variable inconnue reste (l'atelier la signale). Rend null quand le
// texte contient des variables et qu'aucune n'est remplie : la ligne n'aurait rien à dire.
export function remplirAjout(modele, vars = {}) {
  let trouvees = 0;
  let remplies = 0;
  const sortie = String(modele || "").replace(/\{(\w+)\}/g, (m, k) => {
    const prefixe = /^(champ|dossier|fiche)_/.test(k);
    if (!(k in vars) && !prefixe) return m;
    trouvees++;
    const v = String(vars[k] ?? "").trim();
    if (v) remplies++;
    return v;
  });
  if (trouvees && !remplies) return null;
  return sortie.replace(/[ \t]{2,}/g, " ").replace(/[ \t]+([,.])/g, "$1").trim();
}
export const variablesDeTexte = (t) => [...new Set([...String(t || "").matchAll(/\{(\w+)\}/g)].map((m) => m[1]))];
// Les variables que le voucher imprime : celles des ajouts affichés, dans sa langue (sans langue : dans toutes).
export const variablesDeDisposition = (d, langue = "") => [...new Set(((d && d.ajouts) || []).filter((a) => !estMasque(d, a.id)).flatMap((a) => [a.libelle, a.texte].flatMap((v) => (langue ? [texteAjout(v, langue)] : Object.values(v || {}))).flatMap(variablesDeTexte)))];

// Les lignes dont l'absence change ce que le client doit payer, ou quand et où il doit être : les masquer se confirme, et la fenêtre d'envoi le redit.
const PICKUP_H = N_("l'heure de pickup");
const PICKUP_L = N_("le lieu de pickup");
const DEPOSE = N_("le lieu de dépose");
const EMBARQUEMENT = N_("le lieu d'embarquement");
export const LIGNES_ESSENTIELLES = {
  statut_paiement: N_("le statut du paiement, l'acompte versé et le reste à payer"),
  prix_total: N_("le prix total"), prix_personne: N_("le prix par personne"), tarif_jour: N_("le tarif par jour"), caution: N_("la caution"),
  total_jour: N_("le total à payer le jour même"), parc: N_("les frais de parc"),
  prix: N_("le prix"), verse: N_("le montant versé"), reste: N_("le reste à payer"), consignes: N_("les consignes de paiement et de rendez-vous"), paiement: N_("la consigne de paiement au chauffeur"),
  date: N_("la date"), date_trajet: N_("la date"), date_heure: N_("la date et l'heure"), prise: N_("la date et l'heure de prise du véhicule"), retour: N_("la date et l'heure de retour"),
  heure_pickup: PICKUP_H, heure: PICKUP_H, heure_depart: N_("l'heure de départ"),
  lieu_pickup: PICKUP_L, pickup: PICKUP_L, pickup_hotel: N_("le pickup à l'hôtel"), drop_off: DEPOSE, dropoff: DEPOSE, embarcadere: EMBARQUEMENT, quai: EMBARQUEMENT, lieu_retour: N_("le lieu de retour"),
};
// Ce qu'un voucher de ce modèle ne montre pas, en mots (texte français, traduit à l'affichage).
export const essentiellesMasquees = (d, modele, { taxi = false } = {}) => [...new Set(sectionsDe(modele, { taxi }).flatMap((s) => s.lignes).filter((l) => LIGNES_ESSENTIELLES[l.id] && estMasque(d, l.id)).map((l) => LIGNES_ESSENTIELLES[l.id]))];

// Deux dispositions impriment-elles la même chose ? (ordre des clés ignoré)
const stable = (v) => (Array.isArray(v) ? `[${v.map(stable).join(",")}]` : v && typeof v === "object" ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(",")}}` : JSON.stringify(v ?? null));
export const memeDisposition = (a, b) => stable(coucheNette(a)) === stable(coucheNette(b));

export function nouvelIdAjout(couche, hasard = Math.random) {
  const pris = new Set(((couche && couche.ajouts) || []).map((a) => a.id));
  for (;;) {
    const id = `x_${hasard().toString(36).slice(2, 8).padEnd(6, "0")}`;
    if (!pris.has(id)) return id;
  }
}
