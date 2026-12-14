// Les questions de la comptabilité (demande de Jérémy du 03.12.2026) : « si aucun mouvement n'est détecté dans la banque pour une certaine prestation notée
// comme reçue par banque », l'outil le dit, propose une réponse ou demande. La Banque part du mouvement et cherche la fiche ; ici on part de la fiche
// (commission, paiement d'un client, net d'un partenaire) et on cherche le mouvement.
// Calcul pur : ni écran, ni requête, ni traduction. L'écran Comptabilité et l'Assistant appellent les mêmes fonctions, une seule règle pour les deux.
// Testé par tests/gestion-controles-compta.test.js (cas) et tests/gestion-controles-mois.test.js (mois tirés au hasard).
//
// Une fausse alerte tue l'écran, une fausse proposition coûte plus cher encore :
//   * rien n'est dit d'une date que les relevés importés ne couvrent pas. La question vient dans le mois où elle peut être vérifiée, pas dans un mois fermé ;
//   * un mouvement au nom d'un autre partenaire connu n'est jamais proposé ;
//   * `principal` (le seul bouton mis en avant) demande trois preuves : le montant exact, le partenaire ou le client reconnu, et une seule façon d'arriver à ce
//     montant. Sans cela les réponses sont à égalité. Une réponse qui efface, annule ou réclame n'est jamais la principale ;
//   * une question par partenaire, pas par service.
// L'entreprise d'une question est celle de la FICHE. Le compte bancaire peut être rangé sous une autre : ses droits à lui se lisent à part.
import { versementsDe } from "./paiements-partenaire-calc.mjs";
import { MEMES_COLONNES } from "./controles-compta-colonnes.mjs";
import { comptesDuMoyen, classeMoyen, PAR_VIREMENT } from "./moyens-banque.mjs";

// Marque un texte à traduire sans le traduire (même convention que i18n.mjs, sans en dépendre : l'Assistant lit ce fichier côté serveur).
const N_ = (x) => x;
const c2 = (x) => Math.round((Number(x) || 0) * 100);
const rond = (c) => c / 100;
const JOUR = 86400000;
const jours = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * JOUR).toISOString().slice(0, 10);
const ecartJours = (a, b) => Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / JOUR;
const moisDe = (iso) => String(iso || "").slice(0, 7);
const finDuMois = (mois) => {
  const [a, m] = mois.split("-").map(Number);
  return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10);
};
const plat = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const grouper = (liste, cle) => {
  const m = new Map();
  for (const x of liste) m.set(cle(x), [...(m.get(cle(x)) || []), x]);
  return m;
};

export const DELAI_BANQUE = 4; // jours laissés à un virement pour arriver, avant et après la date notée
export const DELAI_COMMISSION = 7; // jours après le service avant de demander, réglable par entreprise (reglages.comptabilite.delai_commission)
export const HORIZON = 45; // jours après le service où l'argent d'un partenaire reconnu se cherche encore
export const ATTENTE = 7; // « pas encore » : la question revient après tant de jours
export const delaiCommission = (reglages) => {
  const v = Number(((reglages || {}).comptabilite || {}).delai_commission);
  return Number.isInteger(v) && v >= 1 && v <= 90 ? v : DELAI_COMMISSION;
};
// Ce qu'une banque ou un arrondi peut retenir sur un virement : 2 %, 50 au plus. Toujours montré, jamais retiré en silence.
const petitEcart = (centimes) => Math.min(Math.round(centimes * 0.02), 5000);

// ---- Où chercher l'argent ------------------------------------------------------------------------------------------------------------------
// Jusqu'où un relevé gardé couvre son mois : un fichier demandé avant la fin du mois s'arrête la veille de sa demande.
const finCouverte = (imp) => (imp.demande_le && imp.demande_le <= finDuMois(imp.periode) ? jours(imp.demande_le, -1) : finDuMois(imp.periode));
export function couvre(compte, du, au) {
  const imports = new Map((compte.imports || []).filter((i) => !i.statut || i.statut === "garde").map((i) => [i.periode, i]));
  for (let m = moisDe(du); m <= moisDe(au); m = moisDe(jours(finDuMois(m), 1))) {
    const i = imports.get(m);
    if (!i || finCouverte(i) < (m === moisDe(au) ? au : finDuMois(m))) return false;
  }
  return true;
}
const tousCouvrent = (comptes, du, au) => comptes.length > 0 && comptes.every((c) => couvre(c, du, au));

// ---- Les fiches -------------------------------------------------------------------------------------------------------------------------------
// Une fiche : un montant noté (ou attendu) d'une entreprise, et la cible que la Banque lui rattache. `centimes` : ce qui est noté ; `attendu` : le prévu.
// `sens` : 1 pour une entrée, -1 pour une sortie. `versements` : ce qui est noté, date par date.
// La date d'une commission : la plus tardive du solde et du dernier versement partiel, comme la facture (fiduciaire-calc.mjs, dateCommission).
export const recueLe = (n) => [n && n.commission_recue_le, n && n.commission_partielle_le].filter(Boolean).sort().pop() || null;
function fiches({ entreprises, paiements }) {
  const liste = [];
  for (const e of entreprises || []) {
    const base = { entite_id: e.id, devise: e.devise };
    for (const r of e.reservations || []) {
      const n = e.netDe(r);
      const annule = r.statut === "annule" || !!(e.ecartees && e.ecartees.has(r.dossier_id));
      const commun = { ...base, reservation: r, net: n, annule, dossier_id: r.dossier_id, partenaire_id: r.partenaire_id || null, libelle: r.libelle || "", date_service: r.date_service || null };
      if (r.paye_sur_place) {
        const recu = c2(n && n.commission_recue);
        const le = recueLe(n);
        if (recu > 0) liste.push({ ...commun, cible: "commission", id: n.id, sens: 1, centimes: recu, attendu: c2(n.commission_prevue), date: le, moyen: n.commission_recue_moyen || "", solde: !!n.commission_recue_le, versements: [{ date: le, centimes: recu }] });
        else if (!annule && !(n && n.commission_recue_le) && c2(n && n.commission_prevue) > 0) liste.push({ ...commun, cible: "commission", id: n.id, sens: 1, centimes: 0, attendu: c2(n.commission_prevue), date: null, moyen: "", versements: [] });
      } else if (c2(n && n.net_paye) > 0) {
        const vs = versementsDe(n);
        const v = (vs.length ? vs : [{ date: n.paye_le, montant: n.net_paye, moyen: n.paye_moyen, lot: n.paye_lot }]).map((x) => ({ date: x.date || null, centimes: c2(x.montant), moyen: x.moyen || "", lot: x.lot || null }));
        const moyens = [...new Set(v.map((x) => x.moyen))];
        // Des versements de moyens différents : la part en espèces ne se cherche pas, le total ne se compare à rien.
        liste.push({ ...commun, cible: "net", id: n.id, sens: -1, centimes: c2(n.net_paye), attendu: c2(n.net_prevu), date: v[v.length - 1].date, moyen: moyens.length === 1 ? moyens[0] : "@mixte", lot: v.length === 1 ? v[0].lot : null, versements: v });
      }
    }
  }
  const parId = new Map((entreprises || []).map((e) => [e.id, e]));
  for (const p of paiements || []) {
    const e = parId.get(p.entite_id);
    if (!e || !(c2(p.montant) > 0)) continue;
    // Payé dans une autre devise que celle du dossier : c'est ce montant-là qui arrive en banque, et la Banque ne sait pas le rattacher.
    const origine = p.origine_montant && p.origine_devise;
    liste.push({ entite_id: e.id, devise: (origine ? p.origine_devise : p.devise) || e.devise, cible: "paiement", id: p.id, paiement: p, client: p.client || "", client_id: p.client_id || null, dossier_id: p.dossier_id, partenaire_id: null, libelle: "", date_service: null, annule: false, sens: 1, centimes: c2(origine ? p.origine_montant : p.montant), attendu: 0, date: p.date || null, moyen: p.moyen || "", converti: !!origine || (!!p.devise && plat(p.devise) !== plat((origine && p.origine_devise) || p.devise)), versements: [{ date: p.date || null, centimes: c2(p.montant) }] });
  }
  for (const f of liste) {
    f.cle = cleFiche(f);
    // Ce qu'il faut avoir couvert pour en parler : quatre jours autour d'une date notée, le délai après un service que personne n'a noté.
    const jour = f.centimes ? f.date : f.date_service;
    if (!jour) continue;
    f.jour = jour;
    f.du = f.centimes ? jours(jour, -DELAI_BANQUE) : jour;
    f.au = jours(jour, f.centimes ? DELAI_BANQUE : Math.max(delaiCommission((parId.get(f.entite_id) || {}).reglages), DELAI_BANQUE));
  }
  return liste;
}
// La clé d'une fiche, et l'empreinte de ce qu'elle disait quand la personne a répondu : une réponse tombe dès que la fiche change.
export const cleFiche = (f) => `${f.cible}:${f.id}`;
export const empreinte = (f, rattache = 0) => [f.centimes, f.attendu, f.date || "", f.moyen || "", f.solde ? 1 : 0, f.annule ? 1 : 0, f.versements.length, rattache].join("|");
// Ce que la fiche disait, colonne par colonne : la base compare avant d'écrire (compta_repondre, migration 261).
const vuDe = (f) => {
  const x = f.cible === "paiement" ? f.paiement : f.net;
  return Object.fromEntries(MEMES_COLONNES[f.cible].map((k) => [k, x[k] ?? null]));
};

// ---- À qui est un mouvement -------------------------------------------------------------------------------------------------------------------------
// Ce qui peut se redécouper sans défaire une vraie explication : une part « autre », un remboursement ou un virement par erreur, sans fiche derrière.
const VAGUES = ["autre", "rembourse_recu", "erreur"];
const mots = (s) => plat(s).split(/[^a-z0-9]+/).filter((m) => m.length >= 2 && !/^\d+$/.test(m));
// Des mots qui ne désignent personne ici : métiers, lieux, formes de société, politesses.
const COURANTS = new Set("transfer transfers transfert transferts travel tour tours trip trips company co ltd limited part partnership from to the and by of koh ko lanta krabi phuket phi railay nang ao andaman thailand thai bank demo partner promptpay boat boats speedboat speedboats longtail long tail ferry diving dive divers center centre resort hotel bungalow bungalows house island islands beach bay sea snorkeling snorkelling kayak kayaking taxi taxis van minivan car rental rent service services group shop restaurant bar spa massage cave caves mr mrs ms miss khun nai nang nangsao".split(" "));
const compteDe = (m) => String((m.contrepartie || {}).compte || "").replace(/\D/g, "");

// Les mots propres de chaque partenaire : ni courants, ni portés par un autre partenaire. Le même partenaire peut exister dans deux entreprises.
function reconnaissance({ entreprises, contreparties, parts, mouvements, partenaireDeFiche }) {
  const parNom = new Map();
  for (const e of entreprises || []) for (const p of e.partenaires || []) parNom.set(mots(p.nom).join(" "), [...(parNom.get(mots(p.nom).join(" ")) || []), p.id]);
  parNom.delete("");
  const porteurs = new Map();
  for (const nom of parNom.keys()) for (const m of new Set(nom.split(" "))) porteurs.set(m, (porteurs.get(m) || 0) + 1);
  const noms = [...parNom].map(([nom, ids]) => ({ ids, nom, propres: [...new Set(nom.split(" "))].filter((m) => !COURANTS.has(m) && porteurs.get(m) === 1) }));
  const memes = new Map(noms.flatMap((x) => x.ids.map((id) => [id, x.ids])));
  // Les comptes : ceux des fiches déjà rapprochées, puis ce que la Banque a appris (banque_contreparties).
  const parMouvement = new Map(mouvements.map((m) => [m.id, m]));
  const comptes = new Map();
  for (const p of parts || []) {
    const qui = partenaireDeFiche.get(p.cible_id);
    const c = parMouvement.has(p.mouvement_id) && compteDe(parMouvement.get(p.mouvement_id));
    if (qui && c) comptes.set(c, (comptes.get(c) || new Set()).add((memes.get(qui) || [qui])[0]));
  }
  const appris = (m) => {
    const cp = m.contrepartie || {};
    const c = compteDe(m);
    return (contreparties || []).find((k) => (c ? k.compte === c && (!k.banque || !cp.banque || k.banque === cp.banque) : !k.compte && k.nom_cle && k.nom_cle === String(cp.nom || "").trim().toUpperCase().slice(0, 120)));
  };
  // Un mot coupé en bout de ligne par la banque (« LANTA DIVING CT ») compte s'il en reste trois lettres.
  const contient = (texte, mot) => texte.includes(mot) || (mot.length > 3 && texte.length > 1 && texte.at(-1).length >= 3 && mot.startsWith(texte.at(-1)));
  // Rend { partenaires: [id…] }, { client_id }, { autre: true } (quelqu'un de connu, ou deux partenaires possibles), ou null : personne de reconnu.
  return (m) => {
    const k = appris(m);
    if (k && k.genre === "partenaire" && k.partenaire_id) return { partenaires: memes.get(k.partenaire_id) || [k.partenaire_id] };
    if (k && k.genre === "client") return { client_id: k.client_id || "?" };
    if (k && k.genre !== "autre" && k.genre !== "partenaire") return { autre: true };
    const connus = comptes.get(compteDe(m));
    if (connus) return connus.size === 1 ? { partenaires: memes.get([...connus][0]) || [...connus] } : { autre: true };
    const texte = mots([(m.contrepartie || {}).nom, m.description].join(" "));
    const trouves = noms.filter((x) => (x.propres.length ? x.propres.every((mot) => contient(texte, mot)) : mots((m.contrepartie || {}).nom).filter((y) => !["co", "ltd", "limited"].includes(y)).join(" ") === x.nom));
    return trouves.length === 1 ? { partenaires: trouves[0].ids } : trouves.length ? { autre: true } : null;
  };
}
const nomDuClient = (f, m) => {
  const siens = mots(f.client).filter((x) => !COURANTS.has(x));
  const texte = mots([(m.contrepartie || {}).nom, m.description].join(" "));
  return siens.length > 0 && (siens.length > 1 || siens[0].length >= 4) && siens.every((x) => texte.includes(x));
};
// « sien » : reconnu. « inconnu » : personne de reconnu. « non » : quelqu'un d'autre, jamais proposé.
function lien(f, m) {
  const a = m.a;
  if (f.cible === "paiement") {
    if (a && a.client_id) return a.client_id === f.client_id ? "sien" : "non";
    return a ? "non" : nomDuClient(f, m) ? "sien" : "inconnu";
  }
  if (!a) return "inconnu";
  return f.partenaire_id && a.partenaires && a.partenaires.includes(f.partenaire_id) ? "sien" : "non";
}

// ---- Les mouvements -----------------------------------------------------------------------------------------------------------------------------
function preparerMouvements(x, partenaireDeFiche) {
  const bruts = (x.comptes || []).flatMap((compte) => (compte.mouvements || []).filter((m) => !m.masque && m.statut !== "ignore" && !m.frais_de).map((m) => ({ ...m, compte })));
  const valides = (x.parts || []).filter((p) => p.statut === "valide");
  const parMvt = grouper(valides, (p) => p.mouvement_id);
  const proposees = grouper((x.parts || []).filter((p) => p.statut === "propose"), (p) => p.mouvement_id);
  const disparues = new Set(x.disparues || []);
  const aQui = reconnaissance({ ...x, parts: valides, mouvements: bruts, partenaireDeFiche });
  return bruts.map((m) => {
    // Triées aussi : ce qu'on prend sur une explication vague suit cet ordre.
    const siennes = [...(parMvt.get(m.id) || [])].sort((a, b) => String(a.id).localeCompare(String(b.id)));
    const explique = siennes.reduce((s, p) => s + c2(p.montant), 0);
    // Une part dont la fiche n'existe plus n'explique plus rien : elle se redécoupe comme une part « autre ».
    const vagues = siennes.filter((p) => disparues.has(p.id) || (VAGUES.includes(p.cible) && !p.cible_id));
    return { ...m, a: aQui(m), valides: siennes, vagues, propose: proposees.has(m.id), centimes: Math.abs(c2(m.montant)), sens: c2(m.montant) < 0 ? -1 : 1, libre: Math.abs(c2(m.montant)) - explique, vague: vagues.reduce((s, p) => s + c2(p.montant), 0) };
  });
}
const peutContenir = (f, m, comptes) => m.sens === f.sens && comptes.includes(m.compte) && !m.propose && !m.valides.some((p) => p.cible === f.cible && p.cible_id === f.id);

// De combien de façons ces montants font-ils la somme : 0, 1 ou 2 (« plusieurs »), avec la seule trouvée.
export function facons(montants, somme) {
  let sommes = new Map([[0, { n: 1, dernier: -1, avant: null }]]);
  for (let i = 0; i < montants.length; i++) {
    const suite = new Map(sommes);
    for (const [s, v] of sommes) {
      const t = s + montants[i];
      if (t > somme) continue;
      const deja = suite.get(t);
      suite.set(t, deja ? { ...deja, n: 2 } : { n: v.n, dernier: i, avant: v });
    }
    if (suite.size > 20000) return { n: 2, choisis: [] };
    sommes = suite;
  }
  const v = somme > 0 && sommes.get(somme);
  const choisis = [];
  if (v && v.n === 1) for (let y = v; y && y.dernier >= 0; y = y.avant) choisis.push(y.dernier);
  return { n: v ? v.n : 0, choisis };
}

// Les preuves fortes : pour chaque mouvement d'une personne reconnue, l'unique ensemble de fiches à elle qui fait exactement le montant libre. On regarde
// d'abord ce qui est noté à quatre jours près et ce qui est attendu sans être noté, puis ce qui est noté à une autre date. Deux façons, deux mouvements pareils ou
// une fiche prise deux fois : plus de preuve. (Se contenter du jour même trompait une fois sur cent quand la date notée s'écarte de celle du virement.)
function preuves(ouvertes, mouvements) {
  const trouvees = [];
  for (const m of mouvements) {
    if (!m.a && !ouvertes.some((f) => f.cible === "paiement")) continue;
    if (m.libre <= 0 || m.propose) continue;
    for (const cible of m.sens > 0 ? ["commission", "paiement"] : ["net"]) {
      const siennes = ouvertes.filter((f) => f.cible === cible && peutContenir(f, m, f.comptes) && lien(f, m) === "sien");
      const rangs = [
        (f, d) => (f.centimes ? ecartJours(f.date, d) <= DELAI_BANQUE : f.date_service <= d && d <= jours(f.date_service, HORIZON)),
        (f, d) => f.centimes && f.date_service && f.date_service <= d && d <= jours(f.date_service, HORIZON),
      ];
      for (const rang of rangs) {
        const possibles = siennes.filter((f) => rang(f, m.date));
        const { n, choisis } = facons(possibles.map((f) => f.manque), m.libre);
        if (!n) continue;
        const lot = choisis.map((i) => possibles[i]);
        const pareil = mouvements.some((y) => y !== m && y.sens === m.sens && y.libre === m.libre && lot.some((f) => peutContenir(f, y, f.comptes) && lien(f, y) !== "non" && rang(f, y.date)));
        if (n === 1 && !pareil && new Set(lot.map((f) => f.entite_id)).size === 1) trouvees.push({ m, lot });
        break;
      }
    }
  }
  const prises = new Map();
  for (const t of trouvees) for (const f of t.lot) prises.set(f.cle, (prises.get(f.cle) || 0) + 1);
  const mvts = grouper(trouvees, (t) => t.m.id);
  return trouvees.filter((t) => mvts.get(t.m.id).length === 1 && t.lot.every((f) => prises.get(f.cle) === 1));
}

// Les parts à écrire pour mettre ces fiches dans le mouvement. Ce qui est libre sert d'abord ; sinon une explication vague garde son texte, diminuée d'autant.
// Les vraies parts ne bougent pas. `vu` : les parts que la personne avait sous les yeux, et ce qu'on prend sur chacune.
function rattachement(m, parts) {
  let aPrendre = Math.max(0, parts.reduce((s, p) => s + c2(p.montant), 0) - m.libre);
  const vu = m.valides.map((p) => {
    const pris = m.vagues.includes(p) ? Math.min(aPrendre, c2(p.montant)) : 0;
    aPrendre -= pris;
    return { id: p.id, montant: Number(p.montant), prendre: rond(pris) };
  });
  const montre = (p, montant) => ({ cible: p.cible, cible_id: p.cible_id || null, libelle: p.libelle || "", montant });
  const apres = [...parts.map((p) => montre(p, p.montant)), ...m.valides.map((p, i) => montre(p, rond(c2(p.montant) - c2(vu[i].prendre)))).filter((p) => p.montant > 0)];
  return { mouvement_id: m.id, compte_id: m.compte.id, compte_entite_id: m.compte.entite_id, periode: moisDe(m.date), date: m.date, montant: rond(m.centimes), nom: (m.contrepartie || {}).nom || "", vu, parts, avant: m.valides.map((p) => montre(p, Number(p.montant))), apres, rouvrir: vu.some((v) => v.prendre > 0) };
}
const partDe = (f, centimes = f.manque) => ({ cible: f.cible, cible_id: f.id, montant: rond(centimes) });

// ---- Les constats ---------------------------------------------------------------------------------------------------------------------------------
export const TYPES = ["doublon", "facture_introuvable", "introuvable", "montant", "mouvement", "pas_note", "attendue", "moyen", "disparue", "facture_orpheline"];
const argent = (centimes, devise) => ({ montant: rond(centimes), devise });

// `x` : {
//   mois : le mois regardé ; ajd ;
//   entreprises : [{ id, devise, reglages, reservations, netDe(r), ecartees, partenaires, peut(code) }] ;
//   paiements : [{ id, entite_id, dossier_id, montant, date, moyen, devise?, origine_montant?, origine_devise?, client?, client_id? }] ;
//   comptes : [{ id, entite_id, devise, banque, libelle, imports: [{ periode, demande_le, statut }], mouvements, rapproche: la personne peut-elle y rapprocher }] ;
//   parts : toutes les parts validées connues, et les proposées des mois lus ; disparues : les identifiants des parts validées dont la fiche n'existe plus ;
//   contreparties : ce que la Banque a appris (banque_contreparties) ; factures : [{ id, entite_id, reservation_id, numero, montant, date_facture, devise }] ;
//   orphelines : [{ entite_id, reservation_id, libelle, deja_facture, devise }], les lignes de la fiduciaire dont le service n'existe plus ;
//   reponses : [{ entite_id, cle, empreinte, reponse: "normal" | "attendre", jusqua, motif }], null tant que la base ne les garde pas ;
//   cachees : les devises où un compte de l'organisation échappe à la personne (banque_devises_cachees). Absent ou null : on ne sait pas, donc rien n'est
//     vérifiable. [] : la personne lit tous les comptes.
// }
// Rend [{ id, type, entite_id, cible, fiches, fiche_id, reservation_id, dossier_id, partenaire_id, montant, devise, pourquoi: { texte, vars }, solutions }], la
// plus utile d'abord. `fiches` : une par service concerné ; les champs au singulier sont ceux de la première.
// Une solution : { code, titre, raison, principal?, ...ce qu'il faut pour l'exécuter }. Les montants des `vars` sont { montant, devise }.
export const constats = (x) => controler(x).constats;

// `plusTard` : les fiches du mois que les relevés ne couvrent pas encore, chacune avec `releve`, le mois du relevé qui suffira pour elle ; `bloques` :
// [{ compte_id, periode, debut }], les relevés qui manquent pour vérifier ce mois-ci. `debut` : le compte n'a aucun relevé aussi ancien, ce n'est pas un oubli.
// `{ devise, droits: true }` : un compte de cette devise échappe à la personne, rien n'est demandé. `repondues` : les réponses gardées qui tiennent encore des
// questions de ce mois à l'écart, pour pouvoir revenir dessus.
export function controler(x) {
  const { mois, ajd, entreprises = [], comptes = [] } = x;
  // Le même ordre quel que soit celui de la lecture : l'Assistant et l'écran ne trient pas pareil, et l'empreinte d'une carte en dépend (14.12.2026).
  const toutes = fiches(x).sort(parService);
  const valides = (x.parts || []).filter((p) => p.statut === "valide");
  const rattaches = new Map();
  for (const p of valides) if (p.cible_id) rattaches.set(`${p.cible}:${p.cible_id}`, (rattaches.get(`${p.cible}:${p.cible_id}`) || 0) + c2(p.montant));
  // Une fiche que la Banque propose déjà ne se demande pas une seconde fois ici.
  const dejaProposees = new Set((x.parts || []).filter((p) => p.statut === "propose" && p.cible_id).map((p) => `${p.cible}:${p.cible_id}`));
  const partenaireDeFiche = new Map(toutes.filter((f) => f.partenaire_id).map((f) => [f.id, f.partenaire_id]));
  const mouvements = preparerMouvements(x, partenaireDeFiche);
  const facture = new Map();
  for (const f of x.factures || []) facture.set(f.reservation_id, { centimes: ((facture.get(f.reservation_id) || {}).centimes || 0) + c2(f.montant), numeros: [...((facture.get(f.reservation_id) || {}).numeros || []), f.numero] });
  const reponses = x.reponses && new Map(x.reponses.map((r) => [`${r.entite_id}|${r.cle}`, r]));
  const repondues = [];
  // `quoi` : la ligne à montrer parmi les réponses gardées, null quand elle n'est pas de ce mois.
  const repondu = (entite_id, cle, vue, quoi = null) => {
    const r = reponses && reponses.get(`${entite_id}|${cle}`);
    const tient = !!r && r.empreinte === vue && (r.reponse === "normal" || (!!r.jusqua && r.jusqua >= ajd));
    if (tient && quoi) repondues.push({ ...quoi, entite_id, cle, reponse: r.reponse, jusqua: r.jusqua || null, motif: r.motif || "", cree_le: r.cree_le || null });
    return tient;
  };
  const cachees = x.cachees && new Set([...x.cachees].map(plat));
  const cachee = (devise) => !cachees || cachees.has(plat(devise));
  const sansDroits = new Set();
  const parEntreprise = new Map(entreprises.map((e) => [e.id, e]));
  const ctx = { ajd, garde: !!reponses, mouvements, comptes, ouvertes: [], faites: new Set() };

  const ouvertes = ctx.ouvertes;
  const ici = (f) => moisDe(f.au) === mois;
  for (const f of toutes) {
    if (!f.jour) continue;
    f.e = parEntreprise.get(f.entite_id);
    f.rattache = rattaches.get(f.cle) || 0;
    f.empreinte = empreinte(f, f.rattache);
    f.comptes = comptesDuMoyen(f.moyen, f.devise, comptes);
    f.manque = (f.centimes || f.attendu) - f.rattache;
    f.facture = (f.reservation && facture.get(f.reservation.id)) || null;
    if (f.facture && f.facture.centimes <= 0) f.facture = null;
    f.ecrit = f.e.peut("dossiers.ecrire") && (f.cible === "paiement" ? f.e.peut("paiements.ecrire") : f.e.peut("partenaires.nets"));
    if (repondu(f.entite_id, f.cle, f.empreinte, ici(f) ? ligneDe(f) : null) || dejaProposees.has(f.cle)) continue;
    // Introuvable aux yeux de la personne ne veut pas dire introuvable : un compte qu'elle ne voit pas a pu le recevoir. Seul ce qui est déjà rattaché se dit.
    if (cachee(f.devise) && !(!f.centimes && f.rattache)) {
      if (ici(f) && f.manque > 0 && classeMoyen(f.moyen, f.devise, comptes) !== "hors") sansDroits.add(f.devise);
      continue;
    }
    if (!f.comptes.length) continue;
    // Un dossier dans une devise, un virement dans une autre : la Banque refuse de les rattacher, on ne le propose pas.
    f.cherchable = f.manque > 0 && !f.converti;
    ouvertes.push(f);
  }
  const couverte = (f) => tousCouvrent(f.comptes, f.du, f.au);

  const sortie = [];
  const faites = ctx.faites;
  const ajouter = (lot, c) => {
    for (const f of lot) faites.add(f.cle);
    if (c) sortie.push(assembler(lot, c));
  };

  // 1. Un versement noté deux fois : la banque n'en montre qu'un possible.
  for (const [enTrop, autre] of doublons(ouvertes.filter((f) => f.cible === "paiement"), toutes, mouvements)) {
    if (couverte(enTrop) && ici(enTrop)) ajouter([enTrop], doublon(enTrop, autre, ctx));
    else faites.add(enTrop.cle);
    faites.add(autre.cle);
  }
  // 2. Les preuves fortes, sur toutes les dates : un mouvement qui est à une fiche du mois d'avant ne se propose pas à une fiche de ce mois-ci.
  const libres = () => ouvertes.filter((f) => !faites.has(f.cle));
  for (const { m, lot } of preuves(libres().filter((f) => f.cherchable), mouvements)) {
    if (!m.compte.rapproche || lot.some((f) => !f.ecrit)) continue;
    const quand = lot.map((f) => moisDe(f.au)).sort().pop();
    if (quand === mois) ajouter(lot, prouve(lot, m, ctx));
    else for (const f of lot) faites.add(f.cle);
    m.pris = true;
  }
  // 3. Le reste, quand les relevés couvrent : une question par partenaire et par sorte.
  const restent = libres().filter((f) => ici(f) && couverte(f));
  const sorte = (f) => (!f.centimes ? (f.rattache ? "pas_note" : "attendue") : f.rattache ? "montant" : !f.moyen ? "moyen" : "introuvable");
  const prets = restent.filter((f) => {
    f.sorte = sorte(f);
    if (f.sorte === "attendue") return ajd > f.au;
    if (f.sorte === "pas_note") return true;
    if (f.sorte === "montant") return !f.converti && f.manque !== 0 && !(f.cible === "net" && f.manque < 0);
    return f.manque > 0 || f.converti;
  });
  for (const lot of grouper(prets, (f) => (["montant", "pas_note"].includes(f.sorte) || f.converti ? f.cle : f.cible === "paiement" ? [f.entite_id, f.dossier_id, f.sorte, f.moyen, f.centimes].join("|") : !f.partenaire_id ? f.cle : [f.entite_id, f.cible, f.sorte, f.partenaire_id, f.moyen, f.facture ? 1 : 0].join("|"))).values()) {
    // Un paiement groupé se reconnaît à son lot ou à sa date : s'il colle à un seul mouvement, il fait sa propre question.
    let reste = lot;
    if (lot.length > 1 && lot[0].cible !== "paiement")
      for (const groupe of [...grouper(lot.filter((f) => f.lot), (f) => f.lot).values(), ...grouper(lot.filter((f) => !f.lot && f.centimes), (f) => f.date).values()]) {
        if (groupe.length === reste.length || !groupe.every((f) => reste.includes(f))) continue;
        const p = piste(groupe, ctx);
        if (p) (ajouter(groupe, question(groupe, p, ctx)), (reste = reste.filter((f) => !groupe.includes(f))));
      }
    if (reste.length) ajouter(reste, question(reste, piste(reste, ctx), ctx));
  }
  sortie.push(...partsDisparues(x, { ...ctx, mouvements, mois, repondu, parEntreprise, reprises: new Set(sortie.flatMap((c) => c.solutions.flatMap((s) => (s.mouvements || []).flatMap((m) => m.vu.filter((v) => v.prendre > 0).map((v) => v.id))))) }), ...facturesOrphelines(x, { ...ctx, mois, repondu, parEntreprise }));

  // Ce qui ne peut pas encore se vérifier se dit, au lieu de passer pour fait.
  const attendent = ouvertes.filter((f) => !faites.has(f.cle) && f.manque > 0 && moisDe(f.jour) === mois && moisDe(f.au) > mois);
  const bloques = new Map();
  for (const f of ouvertes) if (ici(f) && f.manque > 0 && !couverte(f)) for (const c of f.comptes) if (!couvre(c, f.du, f.au)) for (const p of new Set([moisDe(f.du), mois])) if (!couvre(c, p === mois ? `${p}-01` : f.du, p === mois ? f.au : finDuMois(p))) bloques.set(`${c.id}|${p}`, { compte_id: c.id, periode: p, ...(p < mois && !(c.imports || []).some((i) => i.periode <= p) ? { debut: true } : {}) });
  const trouve = (c) => (c.solutions[0] && c.solutions[0].principal ? 0 : 1);
  return {
    constats: sortie.sort((a, b) => trouve(a) - trouve(b) || TYPES.indexOf(a.type) - TYPES.indexOf(b.type) || c2(b.montant) - c2(a.montant) || a.id.localeCompare(b.id)),
    plusTard: attendent.map((f) => ({ ...ligneDe(f), releve: moisDe(f.au) })).sort((a, b) => a.date.localeCompare(b.date) || a.cle.localeCompare(b.cle)),
    bloques: [...bloques.values(), ...[...sansDroits].map((devise) => ({ devise, droits: true }))],
    repondues: repondues.sort((a, b) => String(a.date).localeCompare(String(b.date)) || a.cle.localeCompare(b.cle)),
  };
}

// Une fiche en une ligne, pour la nommer sans en faire une question.
const ligneDe = (f) => ({ entite_id: f.entite_id, cle: f.cle, cible: f.cible, fiche_id: f.id, reservation_id: f.reservation ? f.reservation.id : null, dossier_id: f.dossier_id || null, partenaire_id: f.partenaire_id, libelle: f.libelle, date: f.jour, montant: rond(f.centimes || f.attendu), devise: f.devise, moyen: f.moyen, attendu: !f.centimes });

const parService = (a, b) => String(a.date_service || a.date).localeCompare(String(b.date_service || b.date)) || a.id.localeCompare(b.id);

function assembler(lot, c) {
  const tri = [...lot].sort(parService);
  const f = tri[0];
  return {
    id: tri.length === 1 ? `${f.entite_id}:${f.cle}` : `${f.entite_id}:${c.type}:${f.cle}+${tri.length}`,
    entite_id: f.entite_id, cible: f.cible, fiche_id: f.id, reservation_id: f.reservation ? f.reservation.id : null, dossier_id: f.dossier_id || null, partenaire_id: f.partenaire_id, date: f.jour, empreinte: f.empreinte, devise: f.devise,
    fiches: tri.map((y) => ({ cle: y.cle, cible: y.cible, fiche_id: y.id, reservation_id: y.reservation ? y.reservation.id : null, dossier_id: y.dossier_id || null, libelle: y.libelle, date: y.jour, montant: rond(y.centimes || y.attendu), attendu: rond(y.attendu), empreinte: y.empreinte, rattache: rond(y.rattache), moyen: y.moyen, lots: y.versements.map((v) => v.lot ?? null), vu: vuDe(y) })),
    ...c,
  };
}

// Même dossier, même montant, même moyen, à deux jours près, et la banque ne montre qu'UN versement possible. Deux virements du même montant sont deux
// paiements (un couple qui paie chacun sa part) ; des espèces ne se vérifient pas, donc ne s'accusent pas.
function doublons(paiements, toutes, mouvements) {
  const sortie = [];
  const tri = [...toutes.filter((f) => f.cible === "paiement" && f.jour && !f.converti)].sort((a, b) => a.date.localeCompare(b.date) || String(a.paiement.created_at || "").localeCompare(String(b.paiement.created_at || "")) || a.id.localeCompare(b.id));
  const pris = new Set();
  tri.forEach((a, i) => {
    if (pris.has(a.id)) return;
    for (const b of tri.slice(i + 1)) {
      if (pris.has(b.id) || b.dossier_id !== a.dossier_id || b.centimes !== a.centimes || b.devise !== a.devise || b.moyen !== a.moyen || ecartJours(a.date, b.date) > 2) continue;
      const prouves = [a, b].filter((f) => f.rattache > 0);
      const comptes = a.comptes || [];
      const possibles = mouvements.filter((m) => m.sens > 0 && comptes.includes(m.compte) && m.libre >= a.centimes && (m.libre === a.centimes || lien(a, m) === "sien") && m.date >= jours(a.date, -DELAI_BANQUE) && m.date <= jours(b.date, DELAI_BANQUE));
      if (prouves.length + possibles.length !== 1) continue;
      const enTrop = prouves[0] === b ? a : b;
      const autre = enTrop === b ? a : b;
      if (!paiements.includes(enTrop)) continue;
      sortie.push([enTrop, autre]);
      pris.add(a.id).add(b.id);
      return;
    }
  });
  return sortie;
}

// ---- Les réponses possibles -------------------------------------------------------------------------------------------------------------------------
const gardees = (f, ctx) => ctx.garde && f.e.peut("dossiers.ecrire");
const normal = (f, ctx) => (gardees(f, ctx) ? [{ code: "normal", titre: { texte: N_("Ne plus demander") }, raison: { texte: N_("C'est en ordre. Le motif se garde et la question ne revient que si la fiche change, ou si vous la redemandez.") } }] : []);
const attendre = (f, ctx) => (gardees(f, ctx) ? [{ code: "attendre", titre: { texte: N_("Pas encore") }, raison: { texte: N_("La question revient dans {n} jours."), vars: { n: ATTENTE } }, jours: ATTENTE }] : []);
const voirBanque = (f, m) => ({ code: "banque", titre: { texte: N_("Chercher dans la Banque") }, raison: { texte: N_("Ouvre les mouvements, pour choisir vous-même.") }, compte_id: (m ? m.compte : f.comptes[0] || {}).id || null });

function doublon(f, autre, ctx) {
  return {
    type: "doublon", montant: rond(f.centimes), autre: { fiche_id: autre.id, date: autre.date, montant: rond(autre.centimes), vu: vuDe(autre), rattache: rond(autre.rattache) },
    pourquoi: { texte: N_("{montant} notés deux fois dans ce dossier, le {date} et le {autre}. La banque ne montre qu'un seul versement de ce montant."), vars: { montant: argent(f.centimes, f.devise), date: autre.date, autre: f.date } },
    solutions: [
      ...(gardees(f, ctx) ? [{ code: "normal", titre: { texte: N_("Ce sont deux paiements") }, raison: { texte: N_("Les deux restent. La question ne revient que si la fiche change.") }, motif: N_("Deux paiements distincts") }] : []),
      ...(f.e.peut("paiements.ecrire") && !f.rattache ? [{ code: "supprimer_paiement", titre: { texte: N_("Retirer le second") }, raison: { texte: N_("Le paiement du {date} sort du dossier. L'autre reste."), vars: { date: f.date } } }] : []),
      voirBanque(f),
    ],
  };
}

// Ce qui se note sur une commission que le mouvement prouve. Le reçu n'atteint pas le prévu : versement partiel, le reste est encore attendu.
const recevoir = (f, centimes, date) => {
  const total = f.centimes + centimes;
  return total < f.attendu ? { commission_recue: rond(total), commission_partielle_le: date, commission_recue_moyen: "virement" } : { commission_recue: rond(total), commission_recue_le: date, commission_recue_moyen: "virement", commission_partielle_le: null };
};
const valeursRattachement = (lot, m) =>
  lot.flatMap((f) => {
    // Rien de noté mais une part déjà rattachée : la banque prouve les deux, on note les deux (RC-A21).
    if (!f.centimes) return [{ cle: f.cle, valeurs: recevoir(f, (f.rattache || 0) + f.manque, m.date) }];
    if (f.moyen || f.cible === "net") return [];
    return [{ cle: f.cle, valeurs: f.cible === "paiement" ? { moyen: "virement" } : { commission_recue_moyen: "virement" } }];
  });

function prouve(lot, m, ctx) {
  const f = lot[0];
  const somme = lot.reduce((s, y) => s + y.manque, 0);
  const vars = { montant: argent(somme, f.devise), n: lot.length, date: m.date, nom: (m.contrepartie || {}).nom || "" };
  const rien = !f.centimes;
  const pourquoi = lot.length > 1
    ? rien ? { texte: N_("{montant} de commission attendus pour {n} services, rien n'est noté. Un virement du {date} fait exactement cette somme."), vars } : { texte: N_("{montant} notés pour {n} services. Un virement du {date} fait exactement cette somme."), vars }
    : rien ? { texte: N_("{montant} de commission attendus, rien n'est noté. Un virement du {date} a exactement ce montant."), vars } : { texte: N_("{montant} notés. Un virement du {date} a exactement ce montant et attend une explication."), vars };
  return {
    type: "mouvement", montant: rond(somme), pourquoi,
    solutions: [
      { code: "rattacher", principal: true, titre: { texte: N_("C'est ce virement") }, raison: vars.nom ? { texte: N_("Même montant, au nom de {nom}."), vars } : { texte: N_("Même montant, depuis un compte déjà reconnu."), vars }, mouvements: [rattachement(m, lot.map((y) => partDe(y)))], valeurs: valeursRattachement(lot, m) },
      voirBanque(f, m), ...normal(f, ctx),
    ],
  };
}

// Une piste sans preuve complète : la première des réponses, jamais mise en avant avec les autres réponses, avec le nom lu sur le relevé. null quand rien n'est assez sûr pour être dit.
// Un mouvement ne se propose qu'à une question à la fois.
function piste(lot, ctx) {
  const p = chercherPiste(lot, ctx);
  if (p) for (const x of p.mouvements) ctx.mouvements.find((m) => m.id === x.mouvement_id).pris = true;
  return p;
}
function chercherPiste(lot, ctx) {
  const f = lot[0];
  if (lot.some((y) => !y.cherchable || !y.ecrit)) return null;
  const somme = lot.reduce((s, y) => s + y.manque, 0);
  const proche = (m) => lot.every((y) => m.date >= y.du && m.date <= y.au);
  // Au-delà de quelques jours, seulement quelqu'un de reconnu.
  const large = (m) => lot.every((y) => (y.date_service ? m.date >= (y.date_service < y.du ? y.date_service : y.du) && m.date <= jours(y.date_service > y.jour ? y.date_service : y.jour, HORIZON) : proche(m)));
  const possibles = ctx.mouvements.filter((m) => !m.pris && m.compte.rapproche && lot.every((y) => peutContenir(y, m, y.comptes)));
  const siens = possibles.filter((m) => lien(f, m) === "sien" && large(m));
  const unique = (liste) => (liste.length === 1 ? liste[0] : null);
  const plusProche = (liste) => [...liste].sort((a, b) => ecartJours(a.date, f.jour) - ecartJours(b.date, f.jour) || a.id.localeCompare(b.id))[0];
  const simple = (m, genre) => m && { genre, m, mouvements: [rattachement(m, lot.map((y) => partDe(y)))], valeurs: valeursRattachement(lot, m) };
  // Autant de virements du même montant que de fiches pareilles : un chacun, dans l'ordre des dates.
  const concurrente = (c) => ctx.ouvertes.some((y) => !lot.includes(y) && !ctx.faites.has(y.cle) && y.sens === f.sens && y.manque === c && y.cherchable && y.du <= lot.at(-1).au && y.au >= f.du);
  if (lot.length > 1 && lot.every((y) => y.manque === f.manque && y.centimes)) {
    const pareils = possibles.filter((m) => lien(f, m) !== "non" && m.libre === f.manque && proche(m)).sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
    if (pareils.length === lot.length && !concurrente(f.manque)) return { genre: "pareils", m: pareils[0], mouvements: pareils.map((m, i) => rattachement(m, [partDe(lot[i])])), valeurs: pareils.flatMap((m, i) => valeursRattachement([lot[i]], m)) };
  }
  const exact = siens.filter((m) => m.libre === somme);
  if (exact.length) return simple(plusProche(exact), "exact");
  // Deux versements pour une commission : la fiche ne garde que la date du dernier.
  if (lot.length === 1 && f.centimes) {
    const paires = siens.flatMap((a, i) => siens.slice(i + 1).filter((b) => a.libre > 0 && b.libre > 0 && a.libre + b.libre === somme).map((b) => [a, b]));
    if (paires.length === 1) return { genre: "deux", m: paires[0][0], mouvements: paires[0].map((m) => rattachement(m, [partDe(f, m.libre)])), valeurs: [] };
  }
  const court = lot.length === 1 && f.sens > 0 ? unique(siens.filter((m) => m.libre > 0 && m.libre < somme && somme - m.libre <= petitEcart(somme))) : null;
  if (court) return { genre: "frais", m: court, ecart: somme - court.libre, mouvements: [rattachement(court, [partDe(f, court.libre)])], valeurs: f.centimes ? valeursRattachement(lot, court) : [{ cle: f.cle, valeurs: { commission_recue: rond(f.attendu), commission_recue_le: court.date, commission_recue_moyen: "virement", commission_partielle_le: null } }] };
  const dedans = siens.filter((m) => m.libre > somme && proche(m));
  if (dedans.length) return simple(plusProche(dedans), "dedans");
  // Expliqué « autre » à la main. Un mouvement qui explique déjà un net ne se redécoupe pas depuis ici.
  const vague = siens.filter((m) => m.libre < somme && m.libre + m.vague >= somme && proche(m));
  if (vague.length) return simple(plusProche(vague), "vague");
  // Personne de reconnu sur le relevé : le seul mouvement de ce montant, et aucune autre fiche de ce montant à ces dates.
  const anonymes = possibles.filter((m) => proche(m) && lien(f, m) === "inconnu" && m.libre === somme);
  return anonymes.length === 1 && !siens.length && !concurrente(somme) ? simple(anonymes[0], "anonyme") : null;
}
function solutionPiste(p, f) {
  const m = p.m;
  const r = p.mouvements[0];
  const vague = m.vagues[0];
  const somme = p.mouvements.reduce((s, y) => s + y.parts.reduce((t, z) => t + c2(z.montant), 0), 0);
  const vars = { n: p.mouvements.length, montant: argent(somme, f.devise), mouvement: argent(m.centimes, f.devise), date: m.date, nom: r.nom || "", reste: argent(Math.max(0, p.genre === "vague" ? m.libre + m.vague - somme : m.libre - somme), f.devise), explication: (vague && vague.libelle) || "", ecart: argent(p.ecart || 0, f.devise), autre: p.mouvements[1] ? p.mouvements[1].date : "" };
  const raison = {
    exact: N_("Même montant le {date}, au nom de {nom}. D'autres virements ou services ont aussi ce montant : vérifiez."),
    pareils: N_("{n} virements de ce montant à ces dates, un pour chacun."),
    deux: N_("Deux virements du même partenaire, le {date} et le {autre}, font ensemble ce montant."),
    frais: N_("Un virement de {mouvement} du même partenaire le {date} : il manque {ecart}, des frais ou un arrondi. L'écart se garde avec ce motif."),
    dedans: N_("Ce virement du {date} vient du même partenaire. {reste} resteraient à expliquer."),
    vague: N_("Ce virement du {date} vient du même partenaire. Il est expliqué « {explication} » : {montant} en font peut-être partie, {reste} garderaient cette explication."),
    anonyme: r.nom ? N_("Le seul virement de ce montant à ces dates, au nom de {nom}. Ce nom n'est pas celui du partenaire.") : N_("Le seul virement de ce montant à ces dates. Le relevé ne dit pas de qui il vient."),
  }[p.genre];
  const titre = p.genre === "pareils" ? N_("Ce sont ces {n} virements") : p.genre === "deux" ? N_("Ce sont ces deux virements") : ["dedans", "vague"].includes(p.genre) ? N_("Une partie du virement de {mouvement}") : N_("Peut-être le virement du {date}");
  return { code: "rattacher", genre: p.genre, titre: { texte: titre, vars }, raison: { texte: raison, vars }, mouvements: p.mouvements, valeurs: p.valeurs, ecart: p.ecart ? rond(p.ecart) : null };
}

function question(lot, p, ctx) {
  const f = lot[0];
  const seule = lot.length === 1;
  const somme = lot.reduce((s, y) => s + (y.centimes || y.attendu), 0);
  const numeros = [...new Set(lot.flatMap((y) => (y.facture ? y.facture.numeros : [])))].join(", ");
  const dates = lot.map((y) => y.jour).sort();
  const vars = { montant: argent(somme, f.devise), n: lot.length, date: dates[0], au: dates.at(-1), banque: argent(f.rattache, f.devise), manque: argent(Math.abs(f.manque), f.devise), numeros, compte: [(f.comptes[0] || {}).banque, (f.comptes[0] || {}).libelle].filter(Boolean)[0] || "" };
  const ecrit = lot.every((y) => y.ecrit);
  const trouve = p ? [solutionPiste(p, f)] : [];
  const banque = voirBanque(f, p && p.m);
  const virement = PAR_VIREMENT.includes(f.moyen);

  if (f.sorte === "attendue") {
    const relancer = { code: "relancer", titre: { texte: N_("Écrire au partenaire") }, raison: { texte: N_("Un message prêt à copier, avec les services et les montants.") }, copie: !gardees(f, ctx) };
    return {
      type: "attendue", montant: rond(somme),
      pourquoi: seule ? { texte: N_("{montant} de commission attendus pour le service du {date}. Rien n'est noté."), vars } : { texte: N_("{montant} de commission attendus pour {n} services, du {date} au {au}. Rien n'est noté."), vars },
      solutions: [...trouve, banque, ...(ecrit && seule ? [{ code: "recu_especes", titre: { texte: N_("Reçu en espèces") }, raison: { texte: N_("La commission se note reçue, sans passer par la banque.") } }] : []), ...attendre(f, ctx), relancer, ...normal(f, ctx)],
    };
  }
  if (f.sorte === "pas_note") {
    const part = ctx.mouvements.filter((m) => m.valides.some((y) => y.cible === f.cible && y.cible_id === f.id)).sort((a, b) => b.date.localeCompare(a.date))[0];
    if (!part || !ecrit) return null;
    return { type: "pas_note", montant: rond(f.rattache), pourquoi: { texte: N_("{banque} de commission sont en banque, rattachés à ce service, mais rien n'est noté comme reçu."), vars }, solutions: [{ code: "noter", titre: { texte: N_("Noter la réception") }, raison: { texte: N_("{banque}, par virement, le {jour}."), vars: { ...vars, jour: part.date } }, valeurs: [{ cle: f.cle, valeurs: recevoir(f, f.rattache, part.date) }] }, ...normal(f, ctx)] };
  }
  if (f.sorte === "montant") {
    const corriger = f.cible === "commission" && ecrit && !f.facture && Math.abs(f.manque) <= petitEcart(f.centimes) ? [{ code: "corriger_montant", titre: { texte: N_("Noter {banque}, le montant de la banque"), vars }, raison: { texte: N_("Le reçu noté passe de {montant} à {banque}. L'écart se garde comme des frais."), vars }, valeurs: [{ cle: f.cle, valeurs: { commission_recue: rond(f.rattache), commission_ecart_motif: "autre", commission_ecart_note: "Frais ou arrondi de la banque" } }] }] : [];
    return { type: "montant", montant: rond(Math.abs(f.manque)), pourquoi: { texte: N_("{montant} notés, {banque} en banque : {manque} d'écart."), vars }, solutions: [...trouve, banque, ...corriger, ...normal(f, ctx)] };
  }
  // Le moyen manque : on ne sait pas où chercher.
  if (f.sorte === "moyen") {
    const poser = ecrit && f.cible !== "net" ? [{ code: "moyen_especes", titre: { texte: N_("C'était en espèces") }, raison: { texte: N_("Le moyen de paiement se note, rien d'autre ne change.") } }] : [];
    // Rien à proposer que « ne plus demander » : ce ne serait pas une question, seulement du bruit.
    if (!trouve.length && !poser.length) return null;
    return { type: "moyen", montant: rond(somme), pourquoi: seule ? { texte: N_("{montant} notés le {date} sans moyen de paiement : impossible de savoir s'il faut les chercher en banque."), vars } : { texte: N_("{montant} notés en {n} fois sans moyen de paiement : impossible de savoir s'il faut les chercher en banque."), vars }, solutions: [...trouve, ...poser, banque, ...normal(f, ctx)] };
  }
  // Noté par virement (ou Wise quand un compte Wise est suivi), rattaché à aucun mouvement, alors que les relevés couvrent la date.
  const autrement = ecrit ? [f.cible === "net" ? { code: "paye_especes", titre: { texte: N_("Payé en espèces") }, raison: { texte: N_("Le moyen de paiement se corrige, le montant payé ne change pas.") } } : { code: "autrement", titre: { texte: N_("Reçu autrement") }, raison: { texte: N_("En espèces ou sur un autre compte : le moyen se corrige, rien d'autre ne change.") } }].filter((s) => s.code !== "paye_especes" || lot.every((y) => y.versements.length === 1)) : [];
  const annuler = !ecrit || f.cible === "paiement" || !seule ? [] : [
    f.cible === "commission"
      ? { code: "pas_recu", titre: { texte: N_("Pas encore reçu") }, raison: f.facture ? { texte: N_("La réception s'annule et la commission redevient attendue. La facture {numeros} est déjà créée : elle se corrige par un avoir dans Fiduciaire."), vars } : { texte: N_("La réception s'annule et la commission redevient attendue.") }, jours: ATTENTE, prevue: rond(f.attendu || f.centimes) }
      : { code: "pas_paye", titre: { texte: N_("Pas encore payé") }, raison: { texte: N_("Le paiement s'annule et le service repasse « à payer ».") } },
  ];
  const pourquoi = f.cible === "paiement" && !seule
    ? { texte: N_("{montant} notés reçus par virement en {n} paiements, mais aucun mouvement de la banque n'y est rattaché."), vars }
    : f.converti
    ? { texte: N_("{montant} notés reçus le {date} pour un dossier dans une autre devise. Gestion ne sait pas rattacher un virement à un dossier d'une autre devise : vérifiez-le dans la Banque."), vars }
    : f.sens < 0
      ? seule ? { texte: N_("{montant} notés payés par virement le {date}, mais aucune sortie de la banque n'y est rattachée."), vars } : { texte: N_("{montant} notés payés par virement pour {n} services, mais aucune sortie de la banque n'y est rattachée."), vars }
      : !virement
        ? { texte: N_("{montant} notés reçus sur {compte} le {date}, mais aucun mouvement de ce compte n'y est rattaché."), vars }
        : numeros
          ? seule ? { texte: N_("{montant} notés reçus par virement le {date} et déjà facturés ({numeros}), mais aucun mouvement de la banque n'y est rattaché."), vars } : { texte: N_("{montant} notés reçus par virement pour {n} services et déjà facturés, mais aucun mouvement de la banque n'y est rattaché."), vars }
          : seule ? { texte: N_("{montant} notés reçus par virement le {date}, mais aucun mouvement de la banque n'y est rattaché."), vars } : { texte: N_("{montant} notés reçus par virement pour {n} services, mais aucun mouvement de la banque n'y est rattaché."), vars };
  return { type: f.facture && f.cible === "commission" ? "facture_introuvable" : "introuvable", montant: rond(somme), pourquoi, solutions: [...trouve, banque, ...autrement, ...annuler, ...normal(f, ctx)] };
}

// ---- Ce qui a perdu sa fiche --------------------------------------------------------------------------------------------------------------------------
// Une ligne de banque rapprochée d'un service ou d'un paiement supprimé depuis : on lui cherche une autre fiche, sinon on demande.
function partsDisparues(x, { mouvements, mois, garde, repondu, parEntreprise, reprises }) {
  const disparues = new Set(x.disparues || []);
  const sortie = [];
  for (const m of mouvements) for (const p of m.valides) {
    if (!disparues.has(p.id) || moisDe(m.date) !== mois) continue;
    const e = parEntreprise.get(p.cible_entite_id || m.compte.entite_id);
    const cle = `part:${p.id}`;
    const vue = `${c2(p.montant)}`;
    // La part est déjà proposée à une fiche dans une autre question : une seule suffit.
    if (!e || reprises.has(p.id) || repondu(e.id, cle, vue, { cible: "part", date: m.date, montant: Number(p.montant), devise: m.compte.devise, libelle: "" })) continue;
    const vars = { montant: argent(c2(p.montant), m.compte.devise), date: m.date, nom: (m.contrepartie || {}).nom || "" };
    sortie.push({
      id: `${e.id}:${cle}`, type: "disparue", entite_id: e.id, cible: p.cible, fiche_id: p.id, reservation_id: null, dossier_id: null, partenaire_id: null, date: m.date, empreinte: vue, devise: m.compte.devise, montant: Number(p.montant),
      fiches: [{ cle, cible: "part", fiche_id: p.id, reservation_id: null, dossier_id: null, libelle: "", date: m.date, montant: Number(p.montant), attendu: 0, empreinte: vue, rattache: 0, moyen: "", lots: [], vu: {} }],
      pourquoi: { texte: N_("{montant} en banque le {date} sont rattachés à un service ou un paiement supprimé depuis."), vars },
      solutions: [
        { code: "banque", titre: { texte: N_("Choisir une autre fiche") }, raison: { texte: N_("Ouvre ce mouvement dans la Banque : rouvrez-le, puis expliquez-le.") }, compte_id: m.compte.id, mouvement_id: m.id },
        ...(garde && e.peut("dossiers.ecrire") ? [{ code: "normal", titre: { texte: N_("Laisser ainsi") }, raison: { texte: N_("Le motif se garde et la question ne revient plus.") } }] : []),
      ],
    });
  }
  return sortie;
}
// Une facture de la fiduciaire dont le dossier a été supprimé : « rien à faire » est une réponse, elle se retient.
export const cleOrpheline = (l) => `facture:${l.reservation_id}`;
export const empreinteOrpheline = (l) => String(c2(l.deja_facture));
function facturesOrphelines(x, { mois, garde, repondu, parEntreprise }) {
  return (x.orphelines || []).flatMap((l) => {
    const e = parEntreprise.get(l.entite_id);
    const siennes = (x.factures || []).filter((f) => f.reservation_id === l.reservation_id);
    const vue = empreinteOrpheline(l);
    const quand = siennes.map((f) => String(f.date_facture || "")).sort().pop() || "";
    if (!e || !c2(l.deja_facture) || moisDe(quand) > mois || repondu(e.id, cleOrpheline(l), vue, { cible: "facture", date: quand.slice(0, 10), montant: Number(l.deja_facture), devise: l.devise || e.devise, libelle: siennes.map((f) => f.numero).join(", ") })) return [];
    const vars = { montant: argent(c2(l.deja_facture), l.devise || e.devise), numeros: siennes.map((f) => f.numero).join(", ") };
    return [{
      id: `${e.id}:${cleOrpheline(l)}`, type: "facture_orpheline", entite_id: e.id, cible: "facture", fiche_id: l.reservation_id, reservation_id: null, dossier_id: null, partenaire_id: null, date: quand.slice(0, 10), empreinte: vue, devise: l.devise || e.devise, montant: Number(l.deja_facture),
      fiches: [{ cle: cleOrpheline(l), cible: "facture", fiche_id: l.reservation_id, reservation_id: null, dossier_id: null, libelle: l.libelle || "", date: quand.slice(0, 10), montant: Number(l.deja_facture), attendu: 0, empreinte: vue, rattache: 0, moyen: "", lots: [], vu: {} }],
      pourquoi: { texte: N_("La facture {numeros} de {montant} a été créée pour un dossier supprimé depuis."), vars },
      solutions: [
        ...(garde && e.peut("dossiers.ecrire") ? [{ code: "normal", titre: { texte: N_("Rien à faire") }, raison: { texte: N_("La facture reste telle quelle et la question ne revient plus.") }, motif: N_("Rien à faire") }] : []),
        { code: "avoir", titre: { texte: N_("Voir dans Fiduciaire") }, raison: { texte: N_("Pour l'annuler par un avoir, si elle n'aurait pas dû exister.") } },
      ],
    }];
  });
}

// ---- Ce que chaque solution écrit sur les fiches ------------------------------------------------------------------------------------------------------
// [{ cle, valeurs }] : les colonnes de `reservations_nets` ou de `paiements`, sans rien écrire. L'écran et l'Assistant passent par la même fonction de la base.
// `saisie` : { date, moyen, montant, suite: "plus_tard" | "solder", motif_ecart } quand la personne complète.
export function valeursSolution(solution, constat, saisie = {}) {
  const pour = (valeurs) => constat.fiches.map((f) => ({ cle: f.cle, valeurs }));
  switch (solution.code) {
    case "rattacher":
    case "noter":
    case "corriger_montant":
      return solution.valeurs || [];
    case "autrement":
      return pour(constat.cible === "paiement" ? { moyen: saisie.moyen } : { commission_recue_moyen: saisie.moyen });
    case "moyen_especes":
      return pour(constat.cible === "paiement" ? { moyen: "especes" } : { commission_recue_moyen: "especes" });
    case "paye_especes":
      return pour({ paye_moyen: "especes" });
    case "recu_especes": {
      // Moins que prévu : le reste est encore attendu, sauf si la personne solde en disant pourquoi (même règle que « À encaisser »).
      const attendu = c2(constat.fiches[0].attendu);
      const partiel = c2(saisie.montant) < attendu && saisie.suite !== "solder";
      if (c2(saisie.montant) !== attendu && !partiel && !saisie.motif_ecart) return null;
      return pour(partiel ? { commission_recue: saisie.montant, commission_partielle_le: saisie.date, commission_recue_moyen: "especes" } : { commission_recue: saisie.montant, commission_recue_le: saisie.date, commission_recue_moyen: "especes", commission_partielle_le: null, ...(c2(saisie.montant) === attendu ? {} : { commission_ecart_motif: saisie.motif_ecart, commission_ecart_note: null }) });
    }
    case "pas_recu":
      // Sans montant prévu, le montant noté devient le prévu : il n'est pas perdu.
      return pour({ commission_prevue: solution.prevue, commission_recue: null, commission_recue_le: null, commission_partielle_le: null, commission_recue_moyen: null, commission_ecart_motif: null, commission_ecart_note: null });
    default:
      return [];
  }
}
// L'empreinte de la fiche une fois une solution passée : « pas encore reçu » garde sa réponse sur la commission redevenue attendue, des frais gardent la leur.
export const empreinteAttendue = (prevue) => empreinte({ centimes: 0, attendu: c2(prevue), date: null, moyen: "", solde: false, annule: false, versements: [] }, 0);
export function empreinteAvecEcart(constat, solution) {
  const f = constat.fiches[0];
  const [centimes, attendu, date, moyen, solde, annule] = f.empreinte.split("|");
  const ecrit = ((solution.valeurs || []).find((v) => v.cle === f.cle) || {}).valeurs || {};
  const rattache = c2(f.rattache) + solution.mouvements.reduce((s, m) => s + m.parts.reduce((t, p) => t + c2(p.montant), 0), 0);
  const note = "commission_recue" in ecrit;
  return [note ? c2(ecrit.commission_recue) : centimes, attendu, note ? ecrit.commission_recue_le : date, ecrit.commission_recue_moyen || ecrit.moyen || moyen, note ? 1 : solde, annule, 1, rattache].join("|");
}
