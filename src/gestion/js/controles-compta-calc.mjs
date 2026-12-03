// Les questions de la comptabilité (demande de Jérémy du 03.12.2026) : « si aucun mouvement n'est détecté dans la banque pour une certaine prestation notée
// comme reçue par banque », l'outil le dit, propose une réponse ou demande. La Banque part du mouvement et cherche la fiche ; ici on part de la fiche
// (commission, paiement d'un client, net d'un partenaire) et on cherche le mouvement.
// Calcul pur : ni écran, ni requête, ni traduction. L'écran Comptabilité et l'Assistant appellent les mêmes fonctions, une seule règle pour les deux.
// Testé par tests/gestion-controles-compta.test.js.
//
// Une fausse alerte tue l'écran :
//   * rien n'est dit d'une date que les relevés importés ne couvrent pas, délai compris, avant ET après ;
//   * tous les comptes suivis de la devise doivent couvrir : l'argent a pu arriver sur l'autre ;
//   * une fiche pose une question au plus, dans le mois de sa date (réception, paiement, ou service quand rien n'est noté) ;
//   * l'outil propose, il n'affirme jamais : un mouvement « du même partenaire » reste une possibilité.
// L'entreprise d'une question est celle de la FICHE. Le compte bancaire peut être rangé sous une autre : ses droits à lui se lisent à part.
import { versementsDe } from "./paiements-partenaire-calc.mjs";

// Marque un texte à traduire sans le traduire (même convention que i18n.mjs, sans en dépendre : l'Assistant lit ce fichier côté serveur).
const N_ = (x) => x;
const c2 = (x) => Math.round((Number(x) || 0) * 100);
const rond = (c) => c / 100;
const nombre = (x) => (x === null || x === undefined || x === "" ? null : Number(x));
const JOUR = 86400000;
const jours = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * JOUR).toISOString().slice(0, 10);
const ecartJours = (a, b) => Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / JOUR;
const moisDe = (iso) => String(iso || "").slice(0, 7);
const finDuMois = (mois) => new Date(Date.UTC(+mois.slice(0, 4), +mois.slice(5, 7), 0)).toISOString().slice(0, 10);
const plat = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export const DELAI_BANQUE = 4; // jours laissés à un virement pour arriver, avant et après la date notée
export const DELAI_COMMISSION = 7; // jours après le service, réglable par entreprise (reglages.comptabilite.delai_commission)
export const ATTENTE = 7; // « pas encore » : la question revient après tant de jours
export const delaiCommission = (reglages) => {
  const v = Number(((reglages || {}).comptabilite || {}).delai_commission);
  return Number.isInteger(v) && v >= 1 && v <= 90 ? v : DELAI_COMMISSION;
};

// ---- Où chercher l'argent ------------------------------------------------------------------------------------------------------------------
const PAR_VIREMENT = ["virement", "@banque"];
const compteWise = (c) => /\bwise\b/i.test(`${c.banque || ""} ${c.libelle || ""}`);
// Les comptes où un paiement de ce moyen se verrait. Un virement : les comptes bancaires. Un autre moyen (Wise, une banque nommée) : seulement un compte suivi
// qui porte ce nom. Espèces, carte, « autre » : aucun, on ne cherche pas. Sans moyen noté : les comptes bancaires, pour proposer, jamais pour accuser.
export function comptesDuMoyen(moyen, devise, comptes) {
  const memes = (comptes || []).filter((c) => c.actif !== false && plat(c.devise) === plat(devise));
  if (!moyen || PAR_VIREMENT.includes(moyen)) return memes.filter((c) => !compteWise(c));
  return ["especes", "autre"].includes(moyen) ? [] : memes.filter((c) => plat(`${c.banque || ""} ${c.libelle || ""}`).split(/[^a-z0-9]+/).includes(plat(moyen)));
}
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
        const le = (n && (n.commission_recue_le || n.commission_partielle_le)) || null;
        if (recu > 0) liste.push({ ...commun, cible: "commission", id: n.id, sens: 1, centimes: recu, attendu: c2(n.commission_prevue), date: le, moyen: n.commission_recue_moyen || "", solde: !!n.commission_recue_le, versements: [{ date: le, centimes: recu }] });
        else if (!annule && !(n && n.commission_recue_le) && c2(n && n.commission_prevue) > 0) liste.push({ ...commun, cible: "commission", id: n.id, sens: 1, centimes: 0, attendu: c2(n.commission_prevue), date: null, moyen: "", versements: [] });
      } else if (c2(n && n.net_paye) > 0) {
        const vs = versementsDe(n);
        const v = (vs.length ? vs : [{ date: n.paye_le, montant: n.net_paye, moyen: n.paye_moyen, lot: n.paye_lot }]).map((x) => ({ date: x.date || null, centimes: c2(x.montant), moyen: x.moyen || "", lot: x.lot || null }));
        const moyens = [...new Set(v.map((x) => x.moyen))];
        // Des versements de moyens différents : la part en espèces ne se cherche pas, le total ne se compare à rien.
        liste.push({ ...commun, cible: "net", id: n.id, sens: -1, centimes: c2(n.net_paye), attendu: c2(n.net_prevu), date: v[v.length - 1].date, moyen: moyens.length === 1 ? moyens[0] : "@mixte", versements: v });
      }
    }
  }
  const parId = new Map((entreprises || []).map((e) => [e.id, e]));
  for (const p of paiements || []) {
    const e = parId.get(p.entite_id);
    if (!e || !(c2(p.montant) > 0)) continue;
    // Payé dans une autre devise que celle du dossier : c'est ce montant-là qui arrive en banque.
    const origine = p.origine_montant && p.origine_devise;
    liste.push({ entite_id: e.id, devise: (origine ? p.origine_devise : p.devise) || e.devise, cible: "paiement", id: p.id, paiement: p, dossier_id: p.dossier_id, partenaire_id: null, libelle: "", date_service: null, annule: false, sens: 1, centimes: c2(origine ? p.origine_montant : p.montant), attendu: 0, date: p.date || null, moyen: p.moyen || "", converti: !!origine, versements: [{ date: p.date || null, centimes: c2(p.montant) }] });
  }
  return liste;
}
// La clé d'une fiche, et l'empreinte de ce qu'elle disait quand la personne a répondu : une réponse tombe dès que la fiche change.
export const cleFiche = (f) => `${f.cible}:${f.id}`;
export const empreinte = (f, rattache = 0) => [f.centimes, f.attendu, f.date || "", f.moyen || "", f.solde ? 1 : 0, f.annule ? 1 : 0, f.versements.length, rattache].join("|");

// ---- Les mouvements -----------------------------------------------------------------------------------------------------------------------------
// Ce qui peut se redécouper sans défaire une vraie explication : une part « autre », un remboursement ou un virement par erreur, sans fiche derrière.
const VAGUES = ["autre", "rembourse_recu", "erreur"];
const mots = (s) => plat(s).split(/[^a-z0-9]+/).filter((m) => m.length >= 4 && !/^\d+$/.test(m));
const MOTS_VIDES = new Set(["transfer", "transferts", "travel", "tour", "tours", "company", "from", "koh", "lanta", "thailand", "bank", "demo", "partner", "promptpay"]);
const compteDe = (m) => String((m.contrepartie || {}).compte || "").replace(/\D/g, "");

function preparerMouvements({ comptes, parts, partenaireDeFiche, entreprises }) {
  const parMvt = new Map();
  for (const p of parts || []) if (p.statut === "valide") parMvt.set(p.mouvement_id, [...(parMvt.get(p.mouvement_id) || []), p]);
  const noms = new Map();
  for (const e of entreprises) for (const p of e.partenaires || []) noms.set(p.id, mots(p.nom));
  const liste = [];
  for (const compte of comptes || []) for (const m of compte.mouvements || []) {
    if (m.masque || m.statut === "ignore" || m.frais_de) continue;
    const valides = parMvt.get(m.id) || [];
    const explique = valides.reduce((s, p) => s + c2(p.montant), 0);
    const vagues = valides.filter((p) => VAGUES.includes(p.cible) && !p.cible_id);
    liste.push({ ...m, compte, valides, vagues, centimes: Math.abs(c2(m.montant)), sens: c2(m.montant) < 0 ? -1 : 1, libre: Math.abs(c2(m.montant)) - explique, vague: vagues.reduce((s, p) => s + c2(p.montant), 0) });
  }
  // Le compte d'une contrepartie appartient au partenaire des fiches déjà rapprochées avec lui.
  const comptesConnus = new Map();
  for (const m of liste) for (const p of m.valides) {
    const part = partenaireDeFiche.get(p.cible_id);
    if (part && compteDe(m)) comptesConnus.set(compteDe(m), (comptesConnus.get(compteDe(m)) || new Set()).add(part));
  }
  // Le mouvement vient-il de ce partenaire ? Un compte déjà reconnu comme celui d'un autre : non. Reconnu comme le sien : oui, sauf `parLeNom` (une question
  // qui n'existerait pas sans ce mouvement ne se pose que sur le nom). Sinon son nom dans le relevé ou dans l'explication écrite à la main : la moitié au
  // moins de ses mots propres, ou tous ses mots quand ils sont tous courants.
  const duPartenaire = (m, partenaireId, parLeNom = false) => {
    if (!partenaireId) return false;
    const connus = comptesConnus.get(compteDe(m));
    if (connus && !connus.has(partenaireId)) return false;
    if (connus && !parLeNom) return true;
    const texte = new Set(mots([(m.contrepartie || {}).nom, m.description, m.note, ...m.vagues.map((p) => p.libelle)].join(" ")));
    const tous = noms.get(partenaireId) || [];
    const siens = tous.filter((x) => !MOTS_VIDES.has(x));
    return siens.length ? siens.filter((x) => texte.has(x)).length >= Math.ceil(siens.length / 2) : tous.length > 0 && tous.every((x) => texte.has(x));
  };
  return { liste, duPartenaire };
}

// Le mouvement qui pourrait contenir `centimes` de cette fiche, le plus probable d'abord. Un mouvement libre du même montant, ou un mouvement du même
// partenaire, libre ou expliqué vaguement, qui peut le contenir. Jamais un mouvement expliqué par une vraie fiche.
function candidat(f, centimes, { mouvements, comptes, du, au, parLeNom = false }) {
  const possibles = [];
  for (const m of mouvements.liste) {
    if (m.sens !== f.sens || !comptes.includes(m.compte) || m.date < du || m.date > au) continue;
    const sien = mouvements.duPartenaire(m, f.partenaire_id, parLeNom);
    const exact = m.libre === centimes || (!m.libre && m.vague === centimes);
    const dansLibre = m.libre >= centimes;
    const dansVague = !dansLibre && m.vague >= centimes;
    if (!(dansLibre || dansVague) || !(sien || (exact && dansLibre && !parLeNom))) continue;
    // Déjà rattaché à cette fiche : la base n'accepte pas une seconde part sur le même mouvement.
    if (m.valides.some((p) => p.cible === f.cible && p.cible_id === f.id)) continue;
    possibles.push({ m, sien, exact, rouvrir: dansVague, rang: (sien ? 0 : 100) + (exact ? 0 : 50) + (dansVague ? 10 : 0) + ecartJours(m.date, f.date || f.date_service || m.date) });
  }
  possibles.sort((a, b) => a.rang - b.rang);
  // Deux mouvements aussi probables l'un que l'autre, sans le nom du partenaire : on ne choisit pas à la place de la personne.
  if (possibles.length > 1 && !possibles[0].sien && possibles[1].rang - possibles[0].rang < 1) return null;
  return possibles[0] || null;
}

// Les parts à écrire pour mettre `centimes` de la fiche dans le mouvement. Découpage : ce qui était expliqué vaguement garde son explication, diminué
// d'autant ; les autres parts ne bougent pas. `avant` sert à vérifier que rien n'a changé, et à remettre en place si la base refuse.
export function partsDuRattachement(m, f, centimes, rouvrir) {
  const neuve = { cible: f.cible, cible_id: f.id, montant: rond(centimes), libelle: "" };
  if (!rouvrir) return { rouvrir: false, parts: [neuve], avant: partsVues(m.valides) };
  let aPrendre = centimes;
  const parts = [neuve];
  for (const p of m.valides) {
    const pris = VAGUES.includes(p.cible) && !p.cible_id ? Math.min(aPrendre, c2(p.montant)) : 0;
    aPrendre -= pris;
    const reste = c2(p.montant) - pris;
    if (reste > 0) parts.push({ cible: p.cible, cible_id: p.cible_id || null, montant: rond(reste), libelle: p.libelle || "", categorie: p.categorie || "" });
  }
  return { rouvrir: true, parts, avant: partsVues(m.valides) };
}
export const partsVues = (valides) => (valides || []).map((p) => ({ cible: p.cible, cible_id: p.cible_id || null, montant: Number(p.montant), libelle: p.libelle || "", categorie: p.categorie || "" }));
// Le même état, quel que soit l'ordre des parts.
export const memesParts = (a, b) => {
  const s = (l) => (l || []).map((p) => `${p.cible}|${p.cible_id || ""}|${c2(p.montant)}|${p.libelle || ""}`).sort().join("\n");
  return s(a) === s(b);
};

// ---- Les constats ---------------------------------------------------------------------------------------------------------------------------------
export const TYPES = ["doublon", "facture_introuvable", "introuvable", "montant", "attendue", "mouvement", "moyen"];
const argent = (centimes, devise) => ({ montant: rond(centimes), devise });

// `x` : {
//   mois : le mois regardé (les fiches datées de ce mois) ; ajd ;
//   entreprises : [{ id, devise, reglages, reservations, netDe(r), ecartees, partenaires, peut(code) }] ;
//   paiements : [{ id, entite_id, dossier_id, montant, date, moyen, devise?, origine_montant?, origine_devise? }] ;
//   comptes : [{ id, entite_id, devise, banque, libelle, imports: [{ periode, demande_le, statut }], mouvements, rapproche: la personne peut-elle y rapprocher }] ;
//   parts : toutes les parts validées connues ; factures : [{ reservation_id, numero, montant }] ;
//   reponses : [{ entite_id, cle, empreinte, reponse: "normal" | "attendre", jusqua }], null tant que la base ne les garde pas.
// }
// Rend [{ id, type, entite_id, cible, fiche_id, reservation_id, dossier_id, montant, devise, pourquoi: { texte, vars }, solutions, empreinte }], la plus utile d'abord.
// Une solution : { code, titre: { texte, vars }, raison: { texte, vars }, ...ce qu'il faut pour l'exécuter }. Les montants des `vars` sont { montant, devise }.
export function constats(x) {
  const { mois, ajd, entreprises = [], comptes = [] } = x;
  const toutes = fiches(x);
  const rattaches = new Map();
  for (const p of x.parts || []) if (p.statut === "valide" && p.cible_id) rattaches.set(`${p.cible}:${p.cible_id}`, (rattaches.get(`${p.cible}:${p.cible_id}`) || 0) + c2(p.montant));
  const partenaireDeFiche = new Map(toutes.filter((f) => f.partenaire_id).map((f) => [f.id, f.partenaire_id]));
  const mouvements = preparerMouvements({ comptes, parts: x.parts, partenaireDeFiche, entreprises });
  const facture = new Map();
  for (const f of x.factures || []) facture.set(f.reservation_id, { centimes: ((facture.get(f.reservation_id) || {}).centimes || 0) + c2(f.montant), numeros: [...((facture.get(f.reservation_id) || {}).numeros || []), f.numero] });
  const reponses = x.reponses && new Map(x.reponses.map((r) => [`${r.entite_id}|${r.cle}`, r]));
  const parEntreprise = new Map(entreprises.map((e) => [e.id, e]));
  const doubles = doublons(toutes.filter((f) => f.cible === "paiement"), rattaches);
  const sortie = [];
  for (const f of toutes) {
    const e = parEntreprise.get(f.entite_id);
    const jour = f.date || (f.centimes ? null : f.date_service);
    if (!jour || moisDe(jour) !== mois) continue;
    const rattache = rattaches.get(cleFiche(f)) || 0;
    const vue = empreinte(f, rattache);
    const r = reponses && reponses.get(`${f.entite_id}|${cleFiche(f)}`);
    if (r && r.empreinte === vue && (r.reponse === "normal" || (r.jusqua && r.jusqua >= ajd))) continue;
    const c = constatDe(f, { e, rattache, mouvements, comptes, ajd, facture: f.reservation && facture.get(f.reservation.id), double: doubles.get(f.id), garde: !!reponses });
    if (c) sortie.push({ id: `${f.entite_id}:${cleFiche(f)}`, entite_id: f.entite_id, cible: f.cible, fiche_id: f.id, reservation_id: f.reservation ? f.reservation.id : null, dossier_id: f.dossier_id || null, partenaire_id: f.partenaire_id, date: jour, empreinte: vue, devise: f.devise, ...c });
  }
  // Ce qui a une réponse trouvée d'abord, puis le plus d'argent.
  const trouve = (c) => (c.solutions[0] && c.solutions[0].code === "rattacher" ? 0 : 1);
  return sortie.sort((a, b) => trouve(a) - trouve(b) || TYPES.indexOf(a.type) - TYPES.indexOf(b.type) || c2(b.montant) - c2(a.montant) || a.id.localeCompare(b.id));
}

// Un même versement noté deux fois : même dossier, même montant, même moyen, à deux jours près, et la banque n'en prouve pas deux. La question se pose sur
// le second noté, une fois.
function doublons(paiements, rattaches) {
  const sortie = new Map();
  const tri = [...paiements].sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.paiement.created_at || "").localeCompare(String(b.paiement.created_at || "")) || a.id.localeCompare(b.id));
  const pris = new Set();
  tri.forEach((a, i) => {
    if (pris.has(a.id) || !a.date) return;
    for (const b of tri.slice(i + 1)) {
      if (pris.has(b.id) || !b.date || b.dossier_id !== a.dossier_id || b.centimes !== a.centimes || b.devise !== a.devise || b.moyen !== a.moyen || ecartJours(a.date, b.date) > 2) continue;
      const prouves = [a, b].filter((f) => (rattaches.get(cleFiche(f)) || 0) > 0);
      if (prouves.length === 2) continue;
      const enTrop = prouves[0] === b ? a : b;
      sortie.set(enTrop.id, enTrop === b ? a : b);
      pris.add(a.id).add(b.id);
      return;
    }
  });
  return sortie;
}

function constatDe(f, { e, rattache, mouvements, comptes, facture, double, garde, ajd }) {
  const ecrit = e.peut("dossiers.ecrire") && (f.cible === "paiement" ? e.peut("paiements.ecrire") : e.peut("partenaires.nets"));
  const cherche = comptesDuMoyen(f.moyen, f.devise, comptes);
  const normal = garde && e.peut("dossiers.ecrire") ? [{ code: "normal", titre: { texte: N_("C'est normal") }, raison: { texte: N_("Avec un motif. La question revient seulement si la fiche change.") } }] : [];
  const attendre = (texte) => (garde && e.peut("dossiers.ecrire") ? [{ code: "attendre", titre: { texte: N_("Pas encore") }, raison: { texte, vars: { n: ATTENTE } }, jours: ATTENTE }] : []);
  const factures = facture && facture.centimes > 0 ? { numeros: facture.numeros.join(", "), montant: argent(facture.centimes, f.devise) } : null;
  const rattacher = (centimes, du, au, valeurs = null, parLeNom = false) => {
    if (!ecrit && valeurs) return null;
    const k = candidat(f, centimes, { mouvements, comptes: cherche, du, au, parLeNom });
    if (!k || !k.m.compte.rapproche) return null;
    const autres = k.rouvrir ? k.m.vague - centimes : k.m.libre - centimes;
    const vague = k.m.vagues[0];
    const vars = { montant: argent(centimes, f.devise), mouvement: argent(k.m.centimes, f.devise), date: k.m.date, reste: argent(autres, f.devise), explication: (vague && vague.libelle) || "" };
    const raison = k.rouvrir
      ? autres ? { texte: N_("Ce mouvement du {date} semble venir du même partenaire. Il est expliqué « {explication} » : {montant} en font peut-être partie, {reste} garderaient cette explication."), vars } : { texte: N_("Ce mouvement du {date} a ce montant et semble venir du même partenaire. Il est expliqué « {explication} »."), vars }
      : k.exact ? { texte: k.sien ? N_("Même montant le {date}, et il semble venir du même partenaire. Il attend une explication.") : N_("Même montant le {date}. Le mouvement attend une explication."), vars } : { texte: N_("Ce mouvement du {date} semble venir du même partenaire. {reste} resteraient à expliquer."), vars };
    return { code: "rattacher", titre: { texte: N_("Rattacher au mouvement de {mouvement}"), vars }, raison, mouvement_id: k.m.id, compte_id: k.m.compte.id, compte_entite_id: k.m.compte.entite_id, periode: moisDe(k.m.date), date: k.m.date, ...partsDuRattachement(k.m, f, centimes, k.rouvrir), valeurs: valeurs && valeurs(k.m) };
  };

  if (double) {
    if (f.versements[0].centimes <= 0) return null;
    return {
      type: "doublon", montant: rond(f.centimes),
      pourquoi: { texte: N_("{montant} notés deux fois dans ce dossier, à deux jours près au plus, avec le même moyen."), vars: { montant: argent(f.centimes, f.devise) } },
      solutions: [...(e.peut("paiements.ecrire") && !rattache ? [{ code: "supprimer_paiement", titre: { texte: N_("Retirer le second") }, raison: { texte: N_("Le paiement du {date} sort du dossier. L'autre reste."), vars: { date: f.date } } }] : []), ...normal],
    };
  }

  // Rien de noté : une commission attendue, le service est passé depuis le délai.
  if (!f.centimes) {
    const au = jours(f.date_service, Math.max(delaiCommission(e.reglages), DELAI_BANQUE));
    // Une commission n'arrive pas avant le service : on cherche à partir de sa date.
    const couvert = tousCouvrent(cherche, f.date_service, au);
    const noter = (m) => ({ commission_recue: rond(f.attendu), commission_recue_le: m.date, commission_recue_moyen: "virement", commission_partielle_le: null });
    if (!couvert || rattache) return null;
    const retard = ajd > au;
    const trouve = rattacher(f.attendu, f.date_service, au, noter, !retard);
    if (!trouve && !retard) return null;
    const vars = { montant: argent(f.attendu, f.devise), date: f.date_service };
    return {
      type: trouve ? "mouvement" : "attendue", montant: rond(f.attendu),
      pourquoi: trouve ? { texte: N_("{montant} de commission attendus pour le service du {date}, rien n'est noté. Un mouvement de la banque pourrait les contenir."), vars } : { texte: N_("{montant} de commission attendus pour le service du {date}. Rien n'est noté et aucun mouvement ne correspond."), vars },
      solutions: [trouve, retard ? { code: "relancer", titre: { texte: N_("Relancer le partenaire") }, raison: { texte: N_("Un message prêt à copier, avec le service et le montant.") } } : null, ecrit ? { code: "recu_especes", titre: { texte: N_("Reçu en espèces") }, raison: { texte: N_("La commission se note reçue, sans passer par la banque.") } } : null, ...attendre(N_("La question revient dans {n} jours."))].filter(Boolean).slice(0, 4),
    };
  }

  const du = jours(f.date, -DELAI_BANQUE);
  const au = jours(f.date, DELAI_BANQUE);
  if (!tousCouvrent(cherche, du, au)) return null;
  const manque = f.centimes - rattache;
  const vars = { montant: argent(f.centimes, f.devise), date: f.date, banque: argent(rattache, f.devise), manque: argent(Math.abs(manque), f.devise), ...(factures || {}) };

  // Rattaché, mais pas pour le montant noté.
  if (rattache) {
    if (!manque || f.converti) return null;
    const reste = manque > 0 ? rattacher(manque, du, au) : null;
    const corriger = f.cible === "commission" && ecrit && !facture ? [{ code: "corriger_montant", titre: { texte: N_("Noter {banque}, le montant de la banque"), vars }, raison: { texte: N_("Le reçu noté passe de {montant} à {banque}."), vars }, centimes: rattache }] : [];
    return {
      type: "montant", montant: rond(Math.abs(manque)),
      pourquoi: { texte: N_("{montant} notés, {banque} en banque : {manque} d'écart."), vars },
      solutions: [reste, ...corriger, ...normal].filter(Boolean).slice(0, 4),
    };
  }

  // Le moyen manque : on ne sait pas où chercher. Une proposition, ou deux réponses d'un geste.
  if (!f.moyen) {
    const moyen = f.cible === "commission" ? () => ({ commission_recue_moyen: "virement" }) : f.cible === "paiement" ? () => ({ moyen: "virement" }) : null;
    const trouve = rattacher(f.centimes, du, au, moyen);
    const poser = f.cible !== "net" && ecrit ? [{ code: "moyen_especes", titre: { texte: N_("C'était en espèces") }, raison: { texte: N_("Le moyen se note sur la fiche.") } }] : [];
    const solutions = [trouve, ...poser, ...normal].filter(Boolean);
    // Rien à proposer que « c'est normal » : ce ne serait pas une question, seulement du bruit.
    return trouve || poser.length ? { type: "moyen", montant: rond(f.centimes), pourquoi: { texte: N_("{montant} notés le {date} sans moyen de paiement : impossible de savoir s'il faut les chercher en banque."), vars }, solutions } : null;
  }

  // Noté par virement (ou Wise quand un compte Wise est suivi) et rattaché à aucun mouvement, alors que les relevés couvrent la date.
  const trouve = rattacher(f.centimes, du, au);
  const autrement = f.cible !== "net" && ecrit ? [{ code: "autrement", titre: { texte: N_("Reçu autrement") }, raison: { texte: N_("En espèces ou sur un autre compte : le moyen se corrige, rien d'autre ne change.") } }] : [];
  const annuler = !ecrit || f.cible === "paiement" ? [] : [
    f.cible === "commission"
      ? { code: "pas_recu", titre: { texte: N_("Pas encore reçu") }, raison: factures ? { texte: N_("La réception s'annule et la commission redevient attendue. La facture {numeros} est déjà créée : elle se corrige par un avoir dans Fiduciaire."), vars } : { texte: N_("La réception s'annule et la commission redevient attendue.") }, jours: ATTENTE }
      : { code: "pas_paye", titre: { texte: N_("Pas encore payé") }, raison: { texte: N_("Le paiement s'annule et le service repasse « à payer ».") } },
  ];
  return {
    type: factures && f.cible === "commission" ? "facture_introuvable" : "introuvable", montant: rond(f.centimes),
    pourquoi: f.sens < 0
      ? { texte: N_("{montant} notés payés par virement le {date}, mais aucune sortie de la banque n'y est rattachée."), vars }
      : factures && f.cible === "commission"
        ? { texte: N_("{montant} notés reçus par virement le {date} et déjà facturés ({numeros}), mais aucun mouvement de la banque n'y est rattaché."), vars }
        : { texte: N_("{montant} notés reçus par virement le {date}, mais aucun mouvement de la banque n'y est rattaché."), vars },
    solutions: [trouve, ...autrement, ...annuler, ...normal].filter(Boolean).slice(0, 4),
  };
}
// ---- Ce que chaque solution écrit sur la fiche ------------------------------------------------------------------------------------------------------
// Les valeurs de `reservations_nets` ou de `paiements`, sans rien écrire : l'écran et l'Assistant les exécutent avec l'entreprise de la FICHE.
// `saisie` : { date, moyen, montant } quand la personne complète.
export function valeursSolution(solution, constat, saisie = {}) {
  switch (solution.code) {
    case "rattacher":
      return solution.valeurs || null;
    case "autrement":
      return constat.cible === "paiement" ? { moyen: saisie.moyen } : { commission_recue_moyen: saisie.moyen };
    case "moyen_especes":
      return constat.cible === "paiement" ? { moyen: "especes" } : { commission_recue_moyen: "especes" };
    case "recu_especes":
      return { commission_recue: saisie.montant, commission_recue_le: saisie.date, commission_recue_moyen: "especes", commission_partielle_le: null };
    case "corriger_montant":
      return { commission_recue: rond(solution.centimes) };
    default:
      return null;
  }
}
// L'empreinte de la fiche une fois une solution passée : « pas encore reçu » garde sa réponse sur la commission redevenue attendue.
export const empreinteAttendue = (prevue) => empreinte({ centimes: 0, attendu: c2(prevue), date: null, moyen: "", solde: false, annule: false, versements: [] }, 0);
