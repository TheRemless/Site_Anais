// Relevé bancaire : lecture de la grille d'un export et contrôles faits par le code, jamais par l'IA (module Banque, 01.12.2026).
// Ce fichier existe en deux exemplaires identiques : supabase/functions/banque/releve.js (la fonction « banque » importe et contrôle) et
// src/gestion/js/banque-releve.mjs (l'écran rejoue les contrôles en démonstration et nomme les contreparties). Un test vérifie qu'ils
// sont identiques : on modifie l'un, on recopie l'autre.
// Les montants se comptent en centièmes entiers (satangs, centimes) : aucune somme ne passe par un nombre à virgule.
// Format connu : l'export « Account Statement » de Krungthai Business (Excel et PDF ont les mêmes lignes). Une autre banque s'ajoute dans
// FORMATS sans toucher aux contrôles.

export class ErreurReleve extends Error {
  constructor(code, detail = "") {
    super(code);
    this.code = code;
    this.detail = detail;
  }
}

// ---- Petites lectures -----------------------------------------------------------------------------------------------------------
const net = (x) => String(x ?? "").replace(/\s+/g, " ").trim();

// « -3,300.00 », « 3,300.00 », « 200 », « (1,000.00) » → centièmes signés. Vide → null. Illisible → NaN.
export function centiemes(texte) {
  // Tout ce qui n'est ni chiffre, ni séparateur, ni signe (symbole ou code de devise, espaces) est retiré.
  let t = net(texte).replace(/[^\d.,()+-]/g, "");
  if (!t || t === "-") return null;
  let signe = 1;
  if (/^\(.*\)$/.test(t)) {
    signe = -1;
    t = t.slice(1, -1);
  }
  if (t.startsWith("-")) {
    signe = -signe;
    t = t.slice(1);
  } else if (t.startsWith("+")) t = t.slice(1);
  if (!/^\d{1,3}(,\d{3})*(\.\d{1,2})?$|^\d+(\.\d{1,2})?$/.test(t)) return NaN;
  const [ent, dec = ""] = t.replace(/,/g, "").split(".");
  return signe * (Number(ent) * 100 + Number((dec + "00").slice(0, 2)));
}
export const versMontant = (c) => (c === null || c === undefined ? null : c / 100);
export const formatCentiemes = (c) => {
  const s = c < 0 ? "-" : "";
  const a = Math.abs(c);
  return `${s}${Math.floor(a / 100).toLocaleString("en-US")}.${String(a % 100).padStart(2, "0")}`;
};

// « 08/11/2026  21:28 » → { date: "2026-11-08", heure: "21:28" }. Sans heure : heure vide. Illisible : null.
export function lireDateHeure(texte) {
  const m = net(texte).match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::\d{2})?)?$/);
  if (!m) return null;
  const [, j, mo, a, h, mi] = m;
  const jour = Number(j);
  const mois = Number(mo);
  if (mois < 1 || mois > 12 || jour < 1 || jour > new Date(Date.UTC(Number(a), mois, 0)).getUTCDate()) return null;
  return { date: `${a}-${String(mois).padStart(2, "0")}-${String(jour).padStart(2, "0")}`, heure: h ? `${h.padStart(2, "0")}:${mi}` : "" };
}

// « 11/2026 » → « 2026-11 ».
export function lirePeriode(texte) {
  const m = net(texte).match(/^(\d{1,2})\/(\d{4})$/);
  if (!m || Number(m[1]) < 1 || Number(m[1]) > 12) return null;
  return `${m[2]}-${m[1].padStart(2, "0")}`;
}
export const finDuMois = (periode) => {
  const [a, m] = periode.split("-").map(Number);
  return `${periode}-${String(new Date(Date.UTC(a, m, 0)).getUTCDate()).padStart(2, "0")}`;
};
export const moisPrecedent = (periode) => {
  const [a, m] = periode.split("-").map(Number);
  return m === 1 ? `${a - 1}-12` : `${a}-${String(m - 1).padStart(2, "0")}`;
};

// Les chiffres d'un numéro de compte, X compris (export masqué : « XXX-X-XX553-6 »).
export const chiffresCompte = (texte) => net(texte).toUpperCase().replace(/[^0-9X]/g, "");
// Deux numéros désignent-ils le même compte ? Les X d'un numéro masqué valent n'importe quel chiffre ; il faut au moins 4 chiffres visibles
// en commun. Les longueurs doivent être égales.
export function memeCompte(a, b) {
  const x = chiffresCompte(a);
  const y = chiffresCompte(b);
  if (!x || !y || x.length !== y.length) return false;
  let communs = 0;
  for (let i = 0; i < x.length; i++) {
    if (x[i] === "X" || y[i] === "X") continue;
    if (x[i] !== y[i]) return false;
    communs++;
  }
  return communs >= 4;
}
// Pour l'écran et les journaux : seuls les 4 derniers chiffres.
export const masquerCompte = (texte) => {
  const c = chiffresCompte(texte).replace(/X/g, "");
  return c.length >= 4 ? `…${c.slice(-4)}` : "…";
};

// ---- Formats de banque ----------------------------------------------------------------------------------------------------------
// Chaque format dit comment reconnaître son en-tête, ses colonnes et ses codes d'opération.
// sens : « entree » ou « sortie » attendu pour le code ; type : ce que dit la description (compte seul, compte et nom, nom seul, frais).
export const FORMATS = {
  krungthai: {
    nom: "Krungthai Business",
    entete: { nom: /^account\s*name/i, numero: /^account\s*(number|no\b)/i, type: /^account\s*type/i, devise: /^currency/i, periode: /^(statement\s*)?period/i, demande: /^request\s*date/i },
    colonnes: { date: /^date/i, code: /^transaction\s*code/i, description: /^description/i, cheque: /^cheque/i, montant: /^withdrawal/i, taxe: /^tax/i, solde: /^balance/i, canal: /^channel/i },
    codes: {
      IORSDT: { sens: "entree", lecture: "compte" },
      NBSDT: { sens: "entree", lecture: "tr_fr" },
      XBSDT: { sens: "entree", lecture: "transfer_from" },
      IORSWT: { sens: "sortie", lecture: "tr_to", virement: true },
      PBSWT: { sens: "sortie", lecture: "tr_to", virement: true },
      IORSFE: { sens: "sortie", lecture: "frais", frais: true },
    },
  },
};

// Ce que la description dit de l'autre partie : banque, compte, nom, référence. Rien n'est deviné : un champ absent reste vide.
export function lireContrepartie(code, description, format = FORMATS.krungthai) {
  const d = net(description);
  const regle = format.codes[code] || {};
  const vide = { banque: "", compte: "", nom: "", reference: "", frais: !!regle.frais };
  let m;
  switch (regle.lecture) {
    case "compte":
      if ((m = d.match(/^(\d{3})-(\d{6,14})$/))) return { ...vide, banque: m[1], compte: m[2] };
      if ((m = d.match(/^(\d{6,14})$/))) return { ...vide, compte: m[1] };
      return vide;
    case "tr_fr":
      if ((m = d.match(/^TR\s+fr\s+(\d{6,14})\s*(.*)$/i))) return { ...vide, compte: m[1], nom: net(m[2]) };
      return vide;
    case "transfer_from":
      if ((m = d.match(/^Transfer\s+From\s+(.+)$/i))) return { ...vide, nom: net(m[1]) };
      return vide;
    case "tr_to":
      if ((m = d.match(/^TR\s+to\s+(\d{6,14})\s*(.*)$/i))) {
        let reste = net(m[2]);
        let reference = "";
        const r = reste.match(/\s*(\d{12,})$/);
        if (r) {
          reference = r[1];
          reste = net(reste.slice(0, r.index));
        }
        return { ...vide, compte: m[1], nom: reste, reference };
      }
      return vide;
    default:
      return vide;
  }
}

// ---- Lecture de la grille -------------------------------------------------------------------------------------------------------
// lignes : tableau de lignes de textes (lireXls, ou les lignes rendues par la lecture d'un PDF). Rend le relevé ou lève ErreurReleve.
export function lireReleve(lignes, { format = "krungthai" } = {}) {
  const f = FORMATS[format];
  if (!f) throw new ErreurReleve("format_inconnu");
  if (!Array.isArray(lignes) || !lignes.length) throw new ErreurReleve("vide");
  const grille = lignes.map((l) => (Array.isArray(l) ? l.map(net) : []));
  // Ligne de titres : celle qui porte au moins la date, la description et le solde.
  const iTitres = grille.findIndex((l) => l.some((c) => f.colonnes.date.test(c)) && l.some((c) => f.colonnes.description.test(c)) && l.some((c) => f.colonnes.solde.test(c)));
  if (iTitres < 0) throw new ErreurReleve("titres_absents");
  const col = {};
  for (const [cle, motif] of Object.entries(f.colonnes)) col[cle] = grille[iTitres].findIndex((c) => motif.test(c));
  for (const cle of ["date", "code", "description", "montant", "solde"]) if (col[cle] < 0) throw new ErreurReleve("colonne_absente", cle);

  // En-tête : « Libellé | valeur » (ou « Libellé : valeur » dans une même cellule), plusieurs paires par ligne possibles.
  const compte = { nom: "", numero: "", type: "", devise: "", periode: "", demande_le: "" };
  for (const l of grille.slice(0, iTitres)) {
    for (let i = 0; i < l.length; i++) {
      const cellule = l[i];
      if (!cellule) continue;
      for (const [cle, motif] of Object.entries(f.entete)) {
        if (!motif.test(cellule)) continue;
        let valeur = cellule.includes(":") ? net(cellule.split(":").slice(1).join(":")) : "";
        if (!valeur) valeur = l.slice(i + 1).find((x) => x && x !== ":") || "";
        valeur = valeur.replace(/^:\s*/, "");
        if (!compte[cle === "demande" ? "demande_le" : cle]) compte[cle === "demande" ? "demande_le" : cle] = valeur;
      }
    }
  }
  const periode = lirePeriode(compte.periode);
  if (!periode) throw new ErreurReleve("periode_absente");
  const demande = lireDateHeure(compte.demande_le);

  let soldeDebut = null;
  let soldeFin = null;
  const totaux = { retraits: null, depots: null };
  const mouvements = [];
  const illisibles = [];
  const montantDe = (l) => {
    for (const c of [col.solde, col.montant, ...l.keys()]) {
      if (c < 0 || c === undefined) continue;
      const v = centiemes(l[c]);
      if (Number.isFinite(v)) return v;
    }
    return null;
  };
  for (let i = iTitres + 1; i < grille.length; i++) {
    const l = grille[i];
    const tout = l.filter(Boolean).join(" ");
    if (!tout) continue;
    if (/BEGINNING\s+BALANCE/i.test(tout)) {
      soldeDebut = Number.isFinite(centiemes(l[col.solde])) && centiemes(l[col.solde]) !== null ? centiemes(l[col.solde]) : montantDe(l);
      continue;
    }
    if (/ENDING\s+BALANCE/i.test(tout)) {
      soldeFin = Number.isFinite(centiemes(l[col.solde])) && centiemes(l[col.solde]) !== null ? centiemes(l[col.solde]) : montantDe(l);
      continue;
    }
    const tot = tout.match(/Total\s+(Withdrawal|Deposit)s?\s+(\d+)\s+items?/i);
    if (tot) {
      // Le montant total : la colonne des montants d'abord ; sinon la dernière cellule chiffrée de la ligne (un nombre d'éléments écrit
      // seul dans sa cellule vient avant le montant et n'est jamais pris).
      const enColonne = centiemes(l[col.montant]);
      const autres = l.map((c) => (/items?/i.test(c) ? NaN : centiemes(c))).filter((v) => Number.isFinite(v) && v !== null);
      const montants = Number.isFinite(enColonne) && enColonne !== null ? [enColonne] : autres.slice(-1);
      totaux[/withdrawal/i.test(tot[1]) ? "retraits" : "depots"] = { nombre: Number(tot[2]), montant: montants.length ? Math.abs(montants[0]) : null };
      continue;
    }
    const dh = lireDateHeure(l[col.date]);
    if (!dh) {
      // Une suite de description (PDF : la référence passe à la ligne) se recolle au mouvement d'avant.
      if (mouvements.length && !l[col.code] && l[col.description] && l.filter(Boolean).length === 1) {
        const m = mouvements[mouvements.length - 1];
        m.description = net(`${m.description} ${l[col.description]}`);
        m.contrepartie = lireContrepartie(m.code, m.description, f);
      } else illisibles.push({ ligne: i + 1, raison: "date" });
      continue;
    }
    const montant = centiemes(l[col.montant]);
    const solde = centiemes(l[col.solde]);
    const taxe = col.taxe >= 0 ? centiemes(l[col.taxe]) : null;
    if (!Number.isFinite(montant) || montant === null || montant === 0 || !Number.isFinite(solde) || solde === null) {
      illisibles.push({ ligne: i + 1, raison: "montant" });
      continue;
    }
    const code = net(l[col.code]).toUpperCase();
    const description = net(l[col.description]);
    mouvements.push({
      rang: mouvements.length + 1,
      ligne: i + 1,
      date: dh.date,
      heure: dh.heure,
      code,
      description,
      cheque: col.cheque >= 0 ? net(l[col.cheque]) : "",
      montant,
      taxe: Number.isFinite(taxe) ? taxe || 0 : 0,
      solde,
      canal: col.canal >= 0 ? net(l[col.canal]).replace(/^-$/, "") : "",
      contrepartie: lireContrepartie(code, description, f),
    });
  }
  lierFrais(mouvements, f);
  return {
    format,
    compte: { nom: compte.nom, numero: compte.numero, type: compte.type, devise: compte.devise.toUpperCase() },
    periode,
    demande_le: demande ? demande.date : null,
    solde_debut: soldeDebut,
    solde_fin: soldeFin,
    totaux,
    mouvements,
    illisibles,
  };
}

// Chaque ligne de frais (IORSFE) suit le virement qu'elle accompagne, à la même minute : elle s'y rattache (rang du virement).
export function lierFrais(mouvements, f = FORMATS.krungthai) {
  for (let i = 0; i < mouvements.length; i++) {
    const m = mouvements[i];
    if (!(f.codes[m.code] || {}).frais) continue;
    for (let k = i - 1; k >= 0 && k >= i - 3; k--) {
      const v = mouvements[k];
      if (v.date === m.date && v.heure === m.heure && (f.codes[v.code] || {}).virement && v.montant < 0) {
        m.frais_de = v.rang;
        break;
      }
    }
  }
  return mouvements;
}

// Empreinte d'un mouvement pour les doublons : date, heure, code, montant, solde et description. Deux lignes réellement identiques (même
// solde après) sont un doublon ; deux versements du même montant à la même minute ont des soldes différents.
export const empreinteMouvement = (m) => [m.date, m.heure, m.code, m.montant, m.solde, net(m.description).toUpperCase()].join("|");

// ---- Contrôles ------------------------------------------------------------------------------------------------------------------
// Les lignes d'un relevé qui se retrouvent dans celui qui le remplace : la règle de banque_lignes_reprises (migration 360), à changer avec
// elle. anciennes : lignes en base { id, empreinte, date, heure, code, description, montant, solde } (montants en unités) ; nouvelles :
// mouvements lus du fichier (montants en centièmes). Rend Map identifiant ancien → rang dans le nouveau relevé.
export function lignesReprises(anciennes, nouvelles) {
  const unSeul = (liste, cle) => {
    const m = new Map();
    for (const x of liste) m.set(cle(x), m.has(cle(x)) ? null : x);
    return m;
  };
  const texte = (x) => String(x ?? "").slice(0, 300).toUpperCase();
  const compte = (m) => String((m.contrepartie || {}).compte ?? "").replace(/\D/g, "");
  const vieilles = anciennes.map((m) => ({ ...m, c: Math.round(Number(m.montant) * 100), s: Math.round(Number(m.solde) * 100), d: texte(m.description), cpt: compte(m) }));
  const neuves = nouvelles.map((m) => ({ ...m, c: m.montant, s: m.solde, d: texte(m.description), cpt: compte(m), empreinte: empreinteMouvement(m).slice(0, 600) }));
  const designe = (liste, x, sauf) => liste.some((y) => y !== sauf && y.date === x.date && y.code === x.code && y.c === x.c && y.d === x.d);
  const reprises = new Map();
  const prises = new Set();
  const passe = (cle, garder = () => true) => {
    const v = unSeul(vieilles.filter((x) => !reprises.has(x.id)), cle);
    const n = unSeul(neuves.filter((x) => !prises.has(x)), cle);
    for (const [k, a] of v) {
      const b = a && n.get(k);
      if (b && garder(a, b)) (reprises.set(a.id, b.rang), prises.add(b));
    }
  };
  // 1. La même ligne, à la lettre. 2. Sans le solde (une opération ajoutée plus haut décale tous les soldes). 3. Sans la description.
  passe((x) => x.empreinte);
  passe((x) => JSON.stringify([x.date, x.heure, x.code, x.c, x.d]), (a) => !!a.heure);
  // Ni deux comptes différents, ni une description qui désigne une autre ligne.
  passe((x) => `${x.date}|${x.c}|${x.s}`, (a, b) => (a.heure === b.heure || !a.heure || !b.heure) && (a.cpt === b.cpt || !a.cpt || !b.cpt) && !designe(neuves, a, b) && !designe(vieilles, b, a));
  return reprises;
}
// Avant de remplacer : combien de lignes traitées sont gardées, combien ne sont pas dans le fichier.
export function repriseAttendue(anciennes, faites, nouvelles) {
  const reprises = lignesReprises(anciennes, nouvelles);
  const traitees = [...faites];
  const gardes = traitees.filter((id) => reprises.has(id)).length;
  return { gardes, perdus: traitees.length - gardes };
}

// Chaque contrôle : { code, etat: "ok" | "alerte" | "bloquant" | "sans_objet", valeurs }. Un « bloquant » empêche l'enregistrement ;
// une « alerte » se lit et se confirme. Le texte est écrit par l'écran (traduit), d'après le code et les valeurs.
// contexte :
//   compte      { numero, devise } du compte choisi dans l'outil ;
//   precedent   { periode, solde_fin } du dernier import gardé du mois d'avant (ou null) ;
//   dejaImporte { id, importe_le, reprise, gardes, perdus } : un import gardé du même compte et du même mois (ou null) ; reprise : la base
//               garde ce qui est fait au remplacement (migration 360), et le sort de ses lignes traitées ;
//   connues     Set des empreinteMouvement déjà en base pour ce compte (autres imports gardés) ;
//   aujourdhui  « AAAA-MM-JJ » dans le fuseau de l'organisation.
export function controlerReleve(r, contexte = {}) {
  const c = [];
  const ajouter = (code, etat, valeurs = {}) => c.push({ code, etat, valeurs });
  const mv = r.mouvements;
  const entrees = mv.filter((m) => m.montant > 0);
  const sorties = mv.filter((m) => m.montant < 0);
  const sEntrees = entrees.reduce((t, m) => t + m.montant, 0);
  const sSorties = -sorties.reduce((t, m) => t + m.montant, 0);

  // 1. Compte : même numéro et même devise que le compte choisi.
  if (contexte.compte) {
    const memeNumero = memeCompte(r.compte.numero, contexte.compte.numero);
    const memeDevise = !r.compte.devise || !contexte.compte.devise || r.compte.devise === contexte.compte.devise;
    ajouter("compte", memeNumero && memeDevise ? "ok" : "bloquant", { fichier: masquerCompte(r.compte.numero), attendu: masquerCompte(contexte.compte.numero), devise_fichier: r.compte.devise, devise_attendue: contexte.compte.devise || "" });
  }
  // 2. Lignes illisibles.
  ajouter("lignes_lues", r.illisibles.length ? "bloquant" : "ok", { lues: mv.length, illisibles: r.illisibles.map((x) => x.ligne) });
  // 3. Soldes de départ et de fin présents, et l'équation départ + entrées − sorties = fin.
  if (r.solde_debut === null || r.solde_fin === null) ajouter("equation", "bloquant", { manque: r.solde_debut === null ? "debut" : "fin" });
  else {
    const calcule = r.solde_debut + sEntrees - sSorties;
    ajouter("equation", calcule === r.solde_fin ? "ok" : "bloquant", { debut: r.solde_debut, entrees: sEntrees, sorties: sSorties, fin: r.solde_fin, calcule, ecart: r.solde_fin - calcule });
  }
  // 4. Solde courant ligne à ligne.
  const ecarts = [];
  let courant = r.solde_debut;
  for (const m of mv) {
    if (courant !== null && courant + m.montant !== m.solde) ecarts.push({ rang: m.rang, attendu: courant + m.montant, lu: m.solde });
    courant = m.solde;
  }
  if (r.solde_debut !== null && mv.length && r.solde_fin !== null && mv[mv.length - 1].solde !== r.solde_fin) ecarts.push({ rang: "fin", attendu: mv[mv.length - 1].solde, lu: r.solde_fin });
  ajouter("solde_courant", ecarts.length ? "bloquant" : "ok", { ecarts: ecarts.slice(0, 20), nombre: ecarts.length });
  // 5. Nombre de lignes et montants contre les totaux du fichier.
  const t = r.totaux;
  if (!t.retraits && !t.depots) ajouter("totaux", "alerte", { absents: true, entrees: entrees.length, sorties: sorties.length });
  else {
    const okR = !t.retraits || (t.retraits.nombre === sorties.length && (t.retraits.montant === null || t.retraits.montant === sSorties));
    const okD = !t.depots || (t.depots.nombre === entrees.length && (t.depots.montant === null || t.depots.montant === sEntrees));
    ajouter("totaux", okR && okD ? "ok" : "bloquant", { entrees: entrees.length, sorties: sorties.length, montant_entrees: sEntrees, montant_sorties: sSorties, fichier_entrees: t.depots, fichier_sorties: t.retraits });
  }
  // 6. Doublons dans le fichier (même empreinte deux fois) et lignes déjà en base par un autre import.
  const vus = new Map();
  const doubles = [];
  for (const m of mv) {
    const e = empreinteMouvement(m);
    if (vus.has(e)) doubles.push([vus.get(e), m.rang]);
    else vus.set(e, m.rang);
  }
  const connues = contexte.connues instanceof Set ? mv.filter((m) => contexte.connues.has(empreinteMouvement(m))).map((m) => m.rang) : [];
  ajouter("doublons", doubles.length ? "bloquant" : connues.length ? "alerte" : "ok", { dans_le_fichier: doubles, deja_en_base: connues });
  // 7. Le même mois déjà importé pour ce compte.
  ajouter("reimport", contexte.dejaImporte ? "bloquant" : "ok", contexte.dejaImporte ? { import_id: contexte.dejaImporte.id, importe_le: contexte.dejaImporte.importe_le, reprise: !!contexte.dejaImporte.reprise, gardes: contexte.dejaImporte.gardes || 0, perdus: contexte.dejaImporte.perdus || 0 } : {});
  // 8. Continuité avec le solde final du mois d'avant.
  if (!contexte.precedent) ajouter("continuite", "sans_objet", { mois: moisPrecedent(r.periode) });
  else ajouter("continuite", contexte.precedent.solde_fin === r.solde_debut ? "ok" : "alerte", { mois: contexte.precedent.periode, fin_precedent: contexte.precedent.solde_fin, debut: r.solde_debut });
  // 9. Mois complet : demandé après la fin du mois, et aucune ligne hors de la période.
  const fin = finDuMois(r.periode);
  const horsPeriode = mv.filter((m) => m.date.slice(0, 7) !== r.periode).map((m) => m.rang);
  const demandeTot = r.demande_le ? r.demande_le <= fin : contexte.aujourdhui ? contexte.aujourdhui <= fin : false;
  ajouter("mois_complet", horsPeriode.length ? "bloquant" : demandeTot ? "alerte" : "ok", { periode: r.periode, demande_le: r.demande_le, fin, hors_periode: horsPeriode });
  // 10. Codes d'opération inconnus, ou qui vont dans le mauvais sens.
  const f = FORMATS[r.format] || FORMATS.krungthai;
  const inconnus = mv.filter((m) => !f.codes[m.code]).map((m) => ({ rang: m.rang, code: m.code }));
  const sens = mv.filter((m) => f.codes[m.code] && (f.codes[m.code].sens === "entree") !== m.montant > 0).map((m) => m.rang);
  ajouter("codes", sens.length ? "alerte" : inconnus.length ? "alerte" : "ok", { inconnus, sens_inverse: sens });
  return c;
}

export const bloquants = (controles) => controles.filter((x) => x.etat === "bloquant");
export const resumeReleve = (r) => {
  const e = r.mouvements.filter((m) => m.montant > 0);
  const s = r.mouvements.filter((m) => m.montant < 0);
  return { entrees: e.length, montant_entrees: e.reduce((t, m) => t + m.montant, 0), sorties: s.length, montant_sorties: -s.reduce((t, m) => t + m.montant, 0), solde_debut: r.solde_debut, solde_fin: r.solde_fin };
};
