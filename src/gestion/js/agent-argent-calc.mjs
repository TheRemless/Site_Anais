// Les cartes d'argent de l'Assistant (04.12.2026) : ce qu'une carte montre et ce qu'elle écrit, calculés par UNE fonction, `planArgent`.
// La fonction « agent » s'en sert pour préparer la carte, l'écran la refait au clic sur les fiches qu'il vient de relire, et la base
// compare encore (agent_argent, migration 263). Aucune règle d'argent n'est écrite ici : chaque valeur vient des fonctions des écrans
// (ecrituresEncaissement, ligneAPayer, erreurPaiement, vuPourAnnuler, typePaiement, VALEURS_ANNULATION).
// Calcul pur : ni écran, ni requête, ni traduction.
//
// `choix` : ce que la personne a demandé, tel que la carte le garde :
//   { sorte: "commission" | "net" | "paiement", action: "noter" | "corriger" | "annuler", reservations: [ids] (commission, net),
//     dossier_id et paiement_id (paiement), montant (null : celui de la fiche), date, moyen, suite, motif, origine: { montant, devise } | null,
//     versement (net : le lot visé), base (commission : les colonnes d'avant la première carte de cet argent, par service ; {} : une saisie à la main),
//     accepte (paiement : l'acceptation du devis que la première carte a posée), suite_de (la carte reprise), banque (le mouvement à rattacher) }
// `lu` : les lignes du moment : { reservations, netDe(r), ecartees, ajd, dossier, resume, paiements }. `netDe` est complété de la banque
//   (netAvecBanque) pour un net.
import { arrondi, acceptationAuPaiement } from "./calc.mjs";
import { aRecevoirParPartenaire, recuesParPartenaire, ecrituresEncaissement, natureMontant, VALEURS_ANNULATION } from "./encaisser-calc.mjs";
import { ligneAPayer, erreurPaiement, vuPourAnnuler, payable, compteDansDu } from "./paiements-partenaire-calc.mjs";
import { typePaiement, paiementEnDouble } from "./dossier-gestes-calc.mjs";
import { MEMES_COLONNES } from "./controles-compta-colonnes.mjs";

export const GENRE_ARGENT = "argent";
export const SORTES = ["commission", "net", "paiement"];
const nombre = (v) => (v === null || v === undefined || v === "" ? null : Number(v));
const somme = (l, f) => arrondi(l.reduce((s, x) => s + (Number(f(x)) || 0), 0));
const choisir = (x, cles) => Object.fromEntries(cles.map((k) => [k, (x || {})[k] ?? null]));
const COLONNES = MEMES_COLONNES.commission;
const ECRITES = [...COLONNES, "commission_ecart_motif"];
// Ce qu'une annulation de réception écrit par la base (compta_repondre) : VALEURS_ANNULATION, sans la marque d'une commission soldée par une
// correction, que la base n'ouvre pas ici et qui est déjà fausse (sinon la carte renvoie à l'écran).
const { commission_soldee_par_correction: _marque, ...ANNULER } = VALEURS_ANNULATION;
const refus = (erreur, plus = {}) => ({ erreur, ...plus });
const dateValide = (d, ajd) => (!/^\d{4}-\d{2}-\d{2}$/.test(d || "") ? "date" : d > ajd ? "date_future" : null);

// ---- Les montants tapés --------------------------------------------------------------------------------------------------------------------
// Ce que la personne dit elle-même : ses quatre derniers messages, sans une citation (« > … », « … »), un échange WhatsApp copié ni un long texte
// collé. Un client qui écrit « j'ai payé 5 000 » ne fait noter aucun paiement.
export function parolesRecentes(textes = []) {
  return textes
    .filter((t) => String(t || "").trim())
    .slice(-4)
    .filter((t) => String(t).length <= 600 && !/^\s*\[?\d{1,2}[/.]\d{1,2}(?:[/.]\d{2,4})?,? +\d{1,2}[:.]\d{2}[^\n]{0,12}\]? ?(?:- )?[^:\n]{1,40}:/m.test(t))
    .map((t) => String(t).replace(/^\s*>.*$/gm, " ").replace(/«[^»]*»|“[^”]*”|"[^"]*"/g, " "));
}
// Les devises telles qu'on les tape, collées ou non au montant. « $ » : n'importe quel dollar.
const DEVISES = { THB: "thb|bahts?|baths?|bht|฿|บาท", CHF: "chf|sfr|frs?|francs?", EUR: "eur|euros?|€", USD: "usd", GBP: "gbp|livres?|pounds?|£", $: "dollars?|\\$", AUD: "aud", CAD: "cad", SGD: "sgd", MYR: "myr|ringgits?", JPY: "jpy|yens?|¥", CNY: "cny|yuans?", HKD: "hkd", NZD: "nzd", SEK: "sek", NOK: "nok", DKK: "dkk", IDR: "idr", VND: "vnd", INR: "inr" }; // code-en-dur[THB,CHF]: les mots d'une devise tels qu'on les tape, une donnée et non un défaut
const DEVISE = Object.values(DEVISES).join("|");
const codeDevise = (mot) => Object.keys(DEVISES).find((k) => new RegExp(`^(?:${DEVISES[k]})$`, "iu").test(mot)) || null;
export const memeDevise = (dite, fiche) => !dite || !fiche || dite === fiche || (dite === "$" && /^(USD|AUD|CAD|SGD|HKD|NZD)$/.test(fiche));
const COLLEE = [new RegExp(`(\\d)(${DEVISE})(?!\\p{L})`, "giu"), new RegExp(`(?<!\\p{L})(${DEVISE})(?=\\d)`, "giu")];
const APRES = new RegExp(`^(?:[.,]-)?\\s*(${DEVISE})(?!\\p{L})`, "iu");
const AVANT = new RegExp(`(?<!\\p{L})(${DEVISE})\\s*$`, "iu");
// « 2030 » est une année dans « novembre 2030 », un montant dans « 2030 baht », « j'ai payé 2030 », « non, c'était 2030 » ou tapé seul.
const ANNEE_AVANT = /(?:^|[^\p{L}])(?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre|january|february|march|april|may|june|july|august|september|october|november|december|janv|jan|fev|feb|avr|apr|juil|jul|aug|sept|sep|oct|nov|dec|en|in|of|pour|for|depuis|since|annee|year|ete|hiver|saison|season|fin|debut)\.?\s*$/iu;
const PARLE_D_ARGENT = /(?:^|[^\p{L}])(?:pay\p{L}*|paid|vers\p{L}*|vir\p{L}*|regl\p{L}*|sent|recu\p{L}*|received|encaiss\p{L}*|donn\p{L}*|gave|commissions?|montant|amount|acompte|deposit|solde|balance|c'etait|it was|corrig\p{L}*)(?!\p{L})/iu;
const sansAccents = (t) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[’‘]/g, "'");
// Les nombres d'un message de la personne qui peuvent être un montant : « 600 », « 3 000 », « 1'200 », « 258.50 », « 2100baht ». Jamais un jour
// (« du 21 », « 21.11 »), une heure, une année, une référence ni un numéro de téléphone. Rend [{ montant, devise }], la devise écrite à côté.
export function montantsLus(brut, { sur = false } = {}) {
  const t = COLLEE.reduce((x, r) => x.replace(r, (_, a, b) => (typeof b === "string" ? `${a} ${b}` : `${a} `)), String(brut || "").replace(/[  ]/g, " "))
    .replace(/(\d)\.(\d{3})(?![\d.])/g, "$1$2")
    .replace(/(?<![\p{L}\d])(\d+)(?:[.,](\d))? ?k\b/giu, (_, a, b) => String(Number(`${a}.${b || 0}`) * 1000))
    .replace(/\+?\d[\d ]{8,}\d/g, " ")
    .replace(/\b\d{4}-\d{2}(?:-\d{2})?\b/g, " ")
    .replace(/\b\d{1,2}[/.]\d{1,2}(?:[/.](?:\d{4}|\d{2}))\b/g, " ")
    .replace(/\b(le|du|au|the|of|on)\s+\d{1,2}(?:er|st|nd|rd|th)?(?:[/.]\d{1,2})?\b(?!['’ ]\d{3})/gi, " ")
    .replace(/\b\d{1,2}\s*[:h]\s*\d{2}\b/g, " ");
  const out = [];
  let lu = 0; // une devise déjà donnée au montant d'avant ne sert pas au suivant : « CHF 100 EUR 105 », « 100 CHF 105 EUR »
  for (const m of t.matchAll(/(?<![\p{L}\d\-./])(\d{1,3}(?:[ '’,]\d{3})+|\d+)(?:[.,](\d{1,2}))?(?![\d\-/]|[.,]\d)(?!\p{L}{4,})/gu)) {
    const n = Number(`${m[1].replace(/\D/g, "")}.${m[2] || 0}`);
    if (!(n > 0)) continue;
    const fin = m.index + m[0].length;
    const avant = t.slice(lu, m.index);
    const devant = AVANT.exec(avant);
    const suit = devant ? null : APRES.exec(t.slice(fin));
    lu = fin + (suit ? suit[0].length : 0);
    const devise = devant || suit ? codeDevise((devant || suit)[1]) : null;
    if (!sur && !devise && /^20[2-3]\d$/.test(m[1]) && !m[2]) {
      const plat = sansAccents(t);
      const seul = !/[\p{L}\d]/u.test(t.slice(0, m.index) + t.slice(fin));
      if (!seul && (ANNEE_AVANT.test(sansAccents(t.slice(0, m.index))) || !PARLE_D_ARGENT.test(plat))) continue;
    }
    out.push({ montant: arrondi(n), devise });
  }
  return out;
}
export const montantsDits = (textes = []) => new Set(textes.flatMap((t) => montantsLus(t)).map((x) => x.montant));
// La devise que la personne a écrite à côté de chaque montant, la dernière fois qu'elle en a écrit une.
export const devisesDites = (textes = []) => new Map(textes.flatMap((t) => montantsLus(t)).filter((x) => x.devise).map((x) => [x.montant, x.devise]));
// Le montant écrit par le modèle, seulement s'il est parmi ceux que la personne a tapés. null : aucun montant donné ; NaN : pas tapé.
export function montantPermis(saisi, dits) {
  const s = String(saisi ?? "").trim();
  if (!s) return null;
  const [n] = montantsLus(s, { sur: true });
  return n && dits.has(n.montant) ? n.montant : NaN;
}

// ---- Commission ----------------------------------------------------------------------------------------------------------------------------
const vuCommission = (n) => choisir(n, COLONNES);
const ficheCommission = (n, valeurs, vu = vuCommission(n)) => ({ cle: `commission:${n.id}`, vu, valeurs });
// Défaire : remettre les colonnes d'avant, si la fiche dit encore ce que la carte a écrit. Une note libre ne se garde pas dans une carte :
// quand il y en avait une, l'annulation passe par l'écran.
function defaireCommission(lignes, banque) {
  if (lignes.some(({ n }) => n.commission_ecart_note)) return null;
  return {
    ...(banque ? { rouvrir: [banque.mouvement_id] } : {}),
    compta: { mouvements: [], reponses: [], fiches: lignes.map(({ n, valeurs }) => ficheCommission(n, { ...choisir(n, ECRITES), commission_ecart_note: null }, { ...vuCommission(n), ...choisir({ ...n, ...valeurs }, COLONNES) })) },
  };
}
// Un service sans ligne de nets (une course de Taxi dont la commission ne se connaît qu'à la réception) : la base la crée avec l'écriture, vide, puis
// compare et écrit comme sur une ligne existante. « @net:… » : son identifiant, posé au clic.
const ligneVide = (r) => ({ id: `@net:${r.id}`, reservation_id: r.id, neuve: true });
function planCommission(c, brut) {
  const lu = c.action === "noter" ? { ...brut, netDe: (r) => brut.netDe(r) || ligneVide(r) } : brut;
  const siens = lu.reservations.filter((r) => c.reservations.includes(r.id));
  if (siens.length !== c.reservations.length || siens.some((r) => !r.paye_sur_place || r.statut === "annule" || lu.ecartees.has(r.dossier_id))) return refus("plus_concerne");
  if (siens.some((r) => !lu.netDe(r))) return refus("a_la_main");
  const avant = somme(siens, (r) => lu.netDe(r).commission_recue);
  const prevu = somme(siens, (r) => lu.netDe(r).commission_prevue);
  const sansPrevu = siens.every((r) => nombre(lu.netDe(r).commission_prevue) === null);
  if (c.action !== "noter") {
    const recues = recuesParPartenaire(siens, lu.netDe, { ecartees: lu.ecartees }).flatMap((p) => p.dossiers);
    if (recues.reduce((s, d) => s + d.reservations.length, 0) !== siens.length) return refus("rien_de_note");
    if (recues.some((d) => d.parCorrection)) return refus("a_la_main");
  }
  // Ce que la fiche disait avant la carte reprise (`base`). Sans carte, une seule réception peut se défaire : la base ne garde que leur somme.
  const base = (r) => ({ ...ANNULER, ...((c.base || {})[r.id] || {}) });
  if (c.action !== "noter" && siens.some((r) => !(c.base || {})[r.id] && lu.netDe(r).commission_partielle_le)) return refus("plusieurs_versements");
  if (c.action === "annuler") {
    const lignes = siens.map((r) => ({ r, n: lu.netDe(r), valeurs: base(r) }));
    const reste = { recu: somme(lignes, (l) => l.valeurs.commission_recue), prevu: somme(lignes, (l) => ({ ...l.n, ...l.valeurs }).commission_prevue) };
    return { montant: arrondi(avant - reste.recu), avant: { recu: avant, prevu }, apres: { ...reste, reste: Math.max(0, arrondi(reste.prevu - reste.recu)) }, geste: { compta: { mouvements: [], reponses: [], fiches: lignes.map((l) => ficheCommission(l.n, l.valeurs)) } }, defaire: defaireCommission(lignes, null) };
  }
  // Corriger : repartir de ce que la fiche disait avant la carte corrigée (`base`), sinon d'une fiche sans réception, puis noter le bon montant.
  const depart = (r) => (c.action === "corriger" ? { ...lu.netDe(r), ...base(r) } : lu.netDe(r));
  const recuDepart = somme(siens, (r) => depart(r).commission_recue);
  const dossiers = aRecevoirParPartenaire(siens, depart, { ecartees: lu.ecartees, ajd: lu.ajd, avecNulles: c.action === "corriger" }).flatMap((p) => p.dossiers);
  if (!dossiers.length || dossiers.reduce((s, d) => s + d.reservations.length, 0) !== siens.length) return refus("deja_note", { recu: avant, le: siens.map((r) => lu.netDe(r).commission_recue_le).filter(Boolean).sort().pop() || null });
  const reste = somme(dossiers, (d) => d.reste);
  if (dossiers.length > 1 && (dossiers.some((d) => d.sansCommission) || (c.montant !== null && arrondi(c.montant) !== reste) || c.action === "corriger")) return refus("montant_groupe", { total: reste });
  const errDate = dateValide(c.date, lu.ajd);
  if (errDate) return refus(errDate);
  // Corriger sans montant (la date, le moyen) : le montant de la carte reste.
  const montant = c.montant !== null ? arrondi(c.montant) : c.action === "corriger" ? arrondi(avant - recuDepart) : reste;
  if (!(montant > 0)) return refus("montant");
  const nature = dossiers.length === 1 ? natureMontant(dossiers[0], montant) : "egal";
  const suite = nature === "moins" ? c.suite || "plus_tard" : "solder";
  const ecart = nature === "moins" ? suite === "solder" : nature === "plus";
  const ecritures = [];
  for (const d of dossiers) {
    const e = ecrituresEncaissement(d, depart, { montant: dossiers.length === 1 ? montant : d.reste, date: c.date, moyen: c.moyen || null, suite, motif: c.motif, note: "" });
    // Le motif se choisit sur la carte : elle se montre sans lui et attend la réponse.
    if (e.erreur && e.erreur !== "motif") return refus(e.erreur);
    ecritures.push(...(e.erreur ? [] : e.ecritures));
  }
  const manque = ecart && !c.motif;
  const lignes = siens.map((r) => ({ r, n: lu.netDe(r), valeurs: { ...(c.action === "corriger" ? base(r) : {}), ...((ecritures.find((e) => e.reservation_id === r.id) || {}).valeurs || {}) } }));
  const pareil = (a, b) => String(a ?? "") === String(b ?? "") || (nombre(a) !== null && nombre(a) === nombre(b));
  if (c.action === "corriger" && !manque && lignes.every((l) => Object.entries(l.valeurs).every(([k, v]) => pareil(v, l.n[k])))) return refus("inchange");
  const recuApres = arrondi(recuDepart + montant);
  const libre = nature === "libre";
  const prevuApres = libre ? recuApres : prevu;
  const parts = c.banque ? lignes.map((l) => ({ cible: "commission", cible_id: l.n.id, montant: arrondi((Number(l.valeurs.commission_recue) || 0) - (Number(depart(l.r).commission_recue) || 0)) })).filter((p) => p.montant > 0) : [];
  return {
    montant, nature, suite, demande: { suite: nature === "moins", motif: ecart }, manque: manque ? "motif" : null,
    avant: { recu: avant, prevu: sansPrevu ? null : prevu }, apres: { recu: recuApres, prevu: prevuApres, reste: suite === "plus_tard" ? arrondi(prevuApres - recuApres) : 0, ecart: libre || suite === "plus_tard" ? 0 : arrondi(recuApres - prevu) },
    ...(manque ? {} : {
      geste: { actifs: c.reservations, ...(lignes.some((l) => l.n.neuve) ? { nets_creer: lignes.filter((l) => l.n.neuve).map((l) => ({ id: l.n.id, reservation_id: l.r.id })) } : {}), compta: { mouvements: c.banque ? [{ id: c.banque.mouvement_id, vu: [], parts }] : [], reponses: [], fiches: lignes.map((l) => ficheCommission(l.n, l.valeurs)) } },
      defaire: defaireCommission(lignes, c.banque),
    }),
  };
}

// ---- Net d'un partenaire -------------------------------------------------------------------------------------------------------------------
const vuNet = (l) => ({ prevu: l.prevu, paye: l.paye });
function planNet(c, lu) {
  const siens = lu.reservations.filter((r) => c.reservations.includes(r.id));
  if (siens.length !== c.reservations.length || siens.some((r) => !compteDansDu(r, lu.ecartees))) return refus("plus_concerne");
  const lignes = siens.map((r) => ligneAPayer(r, lu.netDe(r)));
  const avant = { paye: somme(lignes, (l) => l.paye), prevu: somme(lignes, (l) => l.prevu) };
  if (lignes.some((l) => l.perime)) return refus("perime");
  if (c.action === "noter") {
    if (lignes.some((l) => l.prevu === null)) return refus("sans_net");
    // Une sortie en banque déjà rattachée attend sa réponse : elle se note d'abord (nets_trancher_sorties), jamais un paiement à côté.
    if (lignes.some((l) => l.aNoter > 0 || l.question)) {
      if (lignes.length > 1) return refus("sortie_a_departager");
      const l = lignes[0];
      if (l.depasse) return refus("trop", { reste: l.reste });
      const sortie = l.question ? l.sortieQuestion : l.sortiBanque;
      const ajoute = !l.question ? l.aNoter : c.sortie === "meme" ? l.ouiNote : c.sortie === "en_plus" ? l.nonNote : null;
      if (ajoute === null || (c.sortie === "en_plus" && l.question && !l.nonNote)) return refus("sortie_a_departager", { sortie, le: l.question ? l.sortieQuestionLe : l.sortiLe, note: l.paye });
      const meme = l.question && c.sortie === "meme";
      return { montant: sortie, nature: "sortie", sortie: meme ? "meme" : "en_plus", date: (l.question ? l.sortieQuestionLe : l.sortiLe) || lu.ajd, avant, apres: { paye: arrondi(l.paye + ajoute), prevu: avant.prevu, reste: Math.max(0, arrondi(l.prevu - l.paye - ajoute)) }, geste: { trancher: { reservation_id: l.reservation.id, vu: l.paye, meme, rapprochement: l.question ? l.sortieRapprochement : null } }, defaire: null };
    }
    if (lignes.some((l) => !payable(l))) return refus("deja_note", { paye: avant.paye, le: lignes.map((l) => l.paye_le).filter(Boolean).sort().pop() || null });
    const reste = somme(lignes, (l) => l.reste);
    const montant = c.montant === null ? reste : arrondi(c.montant);
    if (lignes.length > 1 && montant !== reste) return refus("montant_groupe", { total: reste });
    const e = erreurPaiement(lignes, { montant, date: c.date, note: "" }, lu.ajd);
    if (e) return refus({ futur: "date_future", vide: "montant", nul: "montant" }[e.code] || e.code, { reste });
    const part = (l) => (lignes.length > 1 ? l.reste : montant);
    const apres = { paye: arrondi(avant.paye + montant), prevu: avant.prevu, reste: arrondi(reste - montant) };
    if (c.banque) {
      // La sortie est en banque, à expliquer : la rattacher note le paiement (migration 255), à la date du relevé. Jamais un second versement.
      if (lignes.some((l) => l.paye > 0)) return refus("a_la_main");
      return { montant, avant, apres, geste: { net_banque: { mouvement: { id: c.banque.mouvement_id, vu: [], parts: lignes.map((l) => ({ cible: "net", cible_id: lu.netDe(l.reservation).id, montant: part(l) })) }, nets: lignes.map((l) => ({ reservation_id: l.reservation.id, vu: l.paye, montant: part(l) })) } }, defaire: { rouvrir: [c.banque.mouvement_id] } };
    }
    return {
      montant, avant, apres,
      geste: { nets_payer: { lignes: lignes.map((l) => ({ reservation_id: l.reservation.id, vu: l.paye, montant: part(l) })), lot: "@carte", date: c.date, moyen: c.moyen || null } },
      defaire: { nets_annuler: lignes.map((l) => ({ reservation_id: l.reservation.id, vu: arrondi(l.paye + part(l)), lots: ["@carte"] })) },
    };
  }
  // Corriger ou annuler : UN versement, désigné par son lot, jamais « tout ce qui est payé ». Sans carte et avec plusieurs, l'écran les montre.
  if (lignes.some((l) => !(l.paye > 0))) return refus("rien_de_note");
  const cibles = lignes.map((l) => {
    const v = l.versements.length ? l.versements : [{ montant: l.paye, date: l.paye_le, moyen: l.moyen, note: l.note, lot: l.lot || null, rapprochement: l.rapproche > 0 }];
    return { l, plusieurs: !c.versement && v.length > 1, v: c.versement ? v.find((x) => x.lot === c.versement) : v[0] };
  });
  if (cibles.some((x) => x.plusieurs)) return refus("plusieurs_versements");
  if (cibles.some((x) => !x.v)) return refus("rien_de_note");
  if (cibles.some((x) => x.v.rapprochement)) return refus("prouve_en_banque");
  const verse = somme(cibles, (x) => x.v.montant);
  const annuler = cibles.map((x) => vuPourAnnuler(x.l, x.v.lot || null));
  const noteLibre = cibles.some((x) => x.v.note);
  // Remettre le versement retiré, avec son lot : la base refuse si un autre paiement est passé entre-temps.
  const remettre = (x, vu) => ({ lignes: [{ reservation_id: x.l.reservation.id, vu, montant: arrondi(x.v.montant) }], lot: x.v.lot || "@ancien", date: x.v.date, moyen: x.v.moyen || null });
  const remettable = cibles.length === 1 && !noteLibre && !!cibles[0].v.date;
  if (c.action === "annuler") {
    const paye = arrondi(avant.paye - verse);
    return { montant: verse, date: cibles[0].v.date, moyen: cibles[0].v.moyen || "", avant, apres: { paye, prevu: avant.prevu, reste: Math.max(0, arrondi(avant.prevu - paye)) }, geste: { nets_annuler: annuler }, defaire: remettable ? { nets_payer: remettre(cibles[0], paye) } : null };
  }
  if (cibles.length > 1) return refus("un_a_la_fois");
  const x = cibles[0];
  const montant = c.montant === null ? arrondi(x.v.montant) : arrondi(c.montant);
  const errDate = dateValide(c.date, lu.ajd);
  if (errDate) return refus(errDate);
  if (!(montant > 0)) return refus("montant");
  const sans = arrondi(x.l.paye - x.v.montant);
  if (x.l.prevu === null) return refus("sans_net");
  if (arrondi(sans + montant) > x.l.prevu) return refus("trop", { reste: arrondi(x.l.prevu - sans) });
  if (montant === arrondi(x.v.montant) && c.date === x.v.date && (c.moyen || "") === (x.v.moyen || "")) return refus("inchange");
  return {
    montant, avant, apres: { paye: arrondi(sans + montant), prevu: avant.prevu, reste: arrondi(x.l.prevu - sans - montant) },
    geste: { nets_annuler: annuler, nets_payer: { lignes: [{ reservation_id: x.l.reservation.id, vu: sans, montant }], lot: "@carte", date: c.date, moyen: c.moyen || null } },
    defaire: remettable ? { nets_annuler: [{ reservation_id: x.l.reservation.id, vu: arrondi(sans + montant), lots: ["@carte"] }], nets_payer: remettre(x, sans) } : null,
  };
}

// ---- Paiement d'un client ------------------------------------------------------------------------------------------------------------------
const COLONNES_PAIEMENT = ["date", "montant", "type", "moyen", "origine_montant", "origine_devise"];
const vuPaiement = (p) => choisir(p, MEMES_COLONNES.paiement);
function planPaiement(c, lu) {
  const { dossier: d, resume: r, paiements } = lu;
  if (!d || !r) return refus("plus_concerne");
  const vu = { recu: somme(paiements, (p) => p.montant), nombre: paiements.length, total: arrondi(r.total) };
  const avant = { recu: vu.recu, total: vu.total };
  const apresDe = (recu) => ({ recu, total: vu.total, reste: Math.max(0, arrondi(vu.total - recu)), trop: vu.total > 0 ? Math.max(0, arrondi(recu - vu.total)) : 0 });
  if (c.action === "noter") {
    if (d.annule) return refus("plus_concerne");
    const errDate = dateValide(c.date, lu.ajd);
    if (errDate) return refus(errDate);
    if (c.montant === null || !(arrondi(c.montant) > 0)) return refus("montant");
    const montant = arrondi(c.montant);
    const origine = c.origine && c.origine.montant ? c.origine : null;
    const valeurs = { date: c.date, montant, type: typePaiement({ montant, recu: vu.recu, total: vu.total }), moyen: c.moyen || "", origine_montant: origine ? origine.montant : null, origine_devise: origine ? origine.devise : "" };
    const accepte = acceptationAuPaiement(d, c.date, false);
    const double = paiementEnDouble(paiements, { date: c.date, montant });
    const cree = { montant, date: c.date, moyen: valeurs.moyen, dossier_id: d.id };
    return {
      montant, type: valeurs.type, double: double ? { montant: arrondi(double.montant), date: double.date } : null, avant, apres: apresDe(arrondi(vu.recu + montant)),
      geste: { paiement: { action: "noter", id: "@carte", dossier_id: d.id, vu, valeurs, accepte }, ...(c.banque ? { compta: { mouvements: [{ id: c.banque.mouvement_id, vu: [], parts: [{ cible: "paiement", cible_id: "@carte", montant }] }], reponses: [], fiches: [{ cle: "paiement:@carte", vu: cree, rattache: 0 }] } } : {}) },
      defaire: { ...(c.banque ? { rouvrir: [c.banque.mouvement_id] } : {}), paiement: { action: "retirer", id: "@carte", dossier_id: d.id, vu: cree, accepte } },
    };
  }
  const p = paiements.find((x) => x.id === c.paiement_id);
  if (!p) return refus("rien_de_note");
  // Un remboursement ou un écart soldé a ses propres règles d'écran.
  if (!(Number(p.montant) > 0) || p.type === "ecart") return refus("a_la_main");
  const sans = arrondi(vu.recu - Number(p.montant));
  if (c.action === "annuler") return { montant: arrondi(p.montant), date: p.date, moyen: p.moyen || "", avant, apres: apresDe(sans), geste: { paiement: { action: "retirer", id: p.id, dossier_id: d.id, vu: vuPaiement(p), ...(c.accepte ? { accepte: c.accepte } : {}) } }, defaire: p.note ? null : { paiement: { action: "noter", id: p.id, dossier_id: d.id, vu: { recu: sans, nombre: vu.nombre - 1, total: vu.total }, valeurs: choisir(p, COLONNES_PAIEMENT), accepte: c.accepte || null } } };
  const errDate = dateValide(c.date, lu.ajd);
  if (errDate) return refus(errDate);
  const montant = c.montant === null ? arrondi(p.montant) : arrondi(c.montant);
  if (!(montant > 0)) return refus("montant");
  // Payé dans une autre devise : les deux montants se corrigent ensemble, dans le dossier.
  if (p.origine_montant && montant !== arrondi(p.montant)) return refus("a_la_main");
  const valeurs = { date: c.date, montant, moyen: c.moyen || "" };
  if (montant === arrondi(p.montant) && c.date === p.date && valeurs.moyen === (p.moyen || "")) return refus("inchange");
  const double = paiementEnDouble(paiements, { date: c.date, montant }, { sauf: p.id });
  return { montant, type: p.type, double: double ? { montant: arrondi(double.montant), date: double.date } : null, avant, apres: apresDe(arrondi(sans + montant)), geste: { paiement: { action: "corriger", id: p.id, dossier_id: d.id, vu: vuPaiement(p), valeurs } }, defaire: { paiement: { action: "corriger", id: p.id, dossier_id: d.id, vu: { ...vuPaiement(p), ...valeurs }, valeurs: { date: p.date, montant: arrondi(p.montant), moyen: p.moyen || "" } } } };
}

// Rend { erreur } ou { montant, avant, apres, demande?, manque?, geste, defaire }. `manque` : la carte attend un choix avant de pouvoir s'écrire.
// `defaire` null : l'annulation se fait dans l'écran. « @carte », « @ancien » et « @net:… » : des identifiants posés au clic (poserIdentifiants).
export function planArgent(choix, lu) {
  const f = { commission: planCommission, net: planNet, paiement: planPaiement }[choix && choix.sorte];
  return f ? f(choix, lu) : refus("sorte");
}

// Ce qui est noté aujourd'hui sur l'écriture visée : la carte qui corrige garde la date et le moyen que la personne ne change pas.
export function ecritureActuelle(choix, lu) {
  if (choix.sorte === "paiement") {
    const p = (lu.paiements || []).find((x) => x.id === choix.paiement_id);
    return p ? { montant: arrondi(p.montant), date: p.date, moyen: p.moyen || "" } : null;
  }
  const r = lu.reservations.find((x) => choix.reservations.includes(x.id));
  const n = r && lu.netDe(r);
  if (!n) return null;
  if (choix.sorte === "commission") return { ...(n.commission_recue_le && n.commission_ecart_motif ? { suite: "solder", motif: n.commission_ecart_motif } : {}), montant: Number(n.commission_recue) || 0, date: n.commission_recue_le || n.commission_partielle_le || "", moyen: n.commission_recue_moyen || "" };
  const l = ligneAPayer(r, n);
  const v = l.versements.find((x) => choix.versement && x.lot === choix.versement) || l.versements[l.versements.length - 1];
  return v ? { montant: arrondi(v.montant), date: v.date || "", moyen: v.moyen || "" } : { montant: l.paye, date: l.paye_le || "", moyen: l.moyen || "" };
}

// Ce que la personne voyait quand la carte est arrivée : refait au clic, et comparé. Une fiche qui a bougé ne s'écrit pas.
export function empreinteArgent(choix, lu) {
  if (choix.sorte === "paiement") {
    const p = (lu.paiements || []).map((x) => [x.id, arrondi(x.montant), x.date, x.moyen || ""]).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    return JSON.stringify([lu.dossier ? [lu.dossier.id, !!lu.dossier.annule] : null, lu.resume ? [arrondi(lu.resume.total), String(lu.resume.devise || "")] : null, p]);
  }
  return JSON.stringify([...choix.reservations].sort().map((id) => {
    const r = lu.reservations.find((x) => x.id === id);
    const n = r && lu.netDe(r);
    if (!r) return [id, null];
    const fiche = !n ? null : choix.sorte === "commission" ? COLONNES.map((k) => (k.endsWith("prevue") || k.endsWith("recue") ? nombre(n[k]) : n[k] || null)) : [...Object.values(vuNet(ligneAPayer(r, n))), n.paye_le || null, n.paye_moyen || null, Number(n.sorti_banque) || 0];
    return [id, r.dossier_id, r.partenaire_id || null, r.statut === "annule", !!r.paye_sur_place, lu.ecartees.has(r.dossier_id), fiche];
  }));
}

// Les identifiants d'un geste, posés une fois au clic : la carte donne le sien au versement ou au paiement qu'elle crée. Rejoué après une
// réponse perdue, il retombe sur la même ligne.
export function poserIdentifiants({ geste, defaire = null }, carteId, neuf) {
  const poses = new Map();
  const texte = JSON.stringify({ geste, defaire }).replaceAll("@carte", carteId).replace(/@ancien|@net:[0-9a-f-]{36}/g, (x) => poses.get(x) || (poses.set(x, neuf()), poses.get(x)));
  return JSON.parse(texte);
}

// ---- Choisir la bonne fiche ----------------------------------------------------------------------------------------------------------------
// Les fiches qu'une phrase peut désigner, d'après ce que les écrans listent. Aucune n'est devinée : plusieurs, la personne choisit.
// Commission : une fiche par dossier chez un partenaire, ou par service quand un jour est donné.
export function candidatsCommission(reservations, lu, { action, jour = "" }) {
  const siens = jour ? reservations.filter((r) => r.date_service === jour) : reservations;
  const dossiers = (action === "noter" ? aRecevoirParPartenaire(siens, lu.netDe, { ecartees: lu.ecartees, ajd: lu.ajd }) : recuesParPartenaire(siens, lu.netDe, { ecartees: lu.ecartees })).flatMap((p) => p.dossiers);
  return dossiers.filter((d) => action !== "noter" || d.reste > 0 || d.sansCommission).map((d) => ({ reservations: d.reservations, dossier_id: d.dossier_id, partenaire_id: d.partenaire_id, montant: action === "noter" ? d.reste : d.recu, date: d.date || d.reservations[0].date_service || "", aVenir: !!d.aVenir, le: d.le || null }));
}
export function candidatsNet(reservations, lu, { action, jour = "" }) {
  return reservations
    .filter((r) => r.partenaire_id && compteDansDu(r, lu.ecartees) && (!jour || r.date_service === jour))
    .map((r) => ligneAPayer(r, lu.netDe(r)))
    .filter((l) => (action === "noter" ? l.reste > 0 || l.aNoter > 0 || l.question : l.paye > 0))
    .map((l) => ({ reservations: [l.reservation], dossier_id: l.reservation.dossier_id, partenaire_id: l.partenaire_id, montant: action === "noter" ? l.reste : l.paye, date: l.reservation.date_service || "", aVenir: !l.reservation.date_service || l.reservation.date_service > lu.ajd, le: l.paye_le }));
}
// Les services dont le net prévu n'est pas saisi : rien ne peut s'y noter, et le dire vaut mieux que « introuvable ».
export const servicesSansNet = (reservations, lu, { jour = "" }) =>
  reservations
    .filter((r) => r.partenaire_id && compteDansDu(r, lu.ecartees) && (!jour || r.date_service === jour))
    .map((r) => ligneAPayer(r, lu.netDe(r)))
    .filter((l) => l.prevu === null && !(l.paye > 0))
    .map((l) => ({ reservations: [l.reservation], dossier_id: l.reservation.dossier_id, partenaire_id: l.partenaire_id, montant: 0, date: l.reservation.date_service || "" }));
