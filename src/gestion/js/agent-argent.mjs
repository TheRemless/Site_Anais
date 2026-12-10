// Agent de Gestion : les cartes d'argent (04.12.2026). Deux outils, proposés seulement à qui a les droits d'écriture correspondants :
//   - compta_noter    : noter, corriger ou annuler une commission reçue, un paiement à un partenaire, un paiement de client ;
//   - compta_repondre : répondre à une question de la comptabilité (« constats » de compta_a_boucler).
// ILS N'ÉCRIVENT RIEN dans la comptabilité : ils rendent une carte. L'écriture se fait au clic de la personne, avec sa session, par agent_argent
// (migration 263), qui compare à ce qui était affiché.
//   * Le montant vient de la fiche, ou d'un nombre que la personne a tapé dans ses derniers messages (`dits`), jamais du modèle.
//   * Plusieurs fiches possibles : rien n'est deviné, la liste repart au modèle, qui pose UNE question.
//   * Ce qui est montré et ce qui s'écrira viennent du même calcul (agent-argent-calc.mjs), avec les fonctions des écrans.
// Ce fichier est embarqué par la fonction « agent » dans compta-lecture.js (scripts/regrouper-compta.mjs).
import { arrondi, acompteDu, resume } from "./calc.mjs";
import { planArgent, empreinteArgent, ecritureActuelle, montantPermis, memeDevise, candidatsCommission, candidatsNet, servicesSansNet, GENRE_ARGENT } from "./agent-argent-calc.mjs";
import { accesDe, ouvrir, donneesDe, cloturePour, motsDe, contient, jourPlus, lienEcran, libelleEntreprise, etiquetteCompte, remplirConstat } from "./agent-compta-lecture.mjs";
import { propre } from "./agent-banque-lecture.mjs";
import { adresseBanque } from "./banque-calc.mjs";
import { syntheseQuestion, empreinteQuestion, refQuestion, CODES_QUESTION } from "./agent-argent-questions.mjs";

const S = (description) => ({ type: "string", description });
const obj = (properties) => ({ type: "object", additionalProperties: false, required: Object.keys(properties), properties });
export const OUTILS_ECRITURE = [
  {
    name: "compta_noter",
    description: "Prépare une carte pour noter, corriger ou annuler de l'argent : commission reçue d'un partenaire, net payé à un partenaire, paiement d'un client. N'écrit rien et n'envoie rien : la personne valide la carte. Sans fiche unique, rend « choix » : pose une seule question avec ces choix.",
    input_schema: obj({
      sorte: { type: "string", enum: ["commission", "net", "paiement"], description: "commission : un partenaire nous a versé. net : nous avons payé un partenaire. paiement : un client nous a payé." },
      action: { type: "string", enum: ["noter", "corriger", "annuler"], description: "corriger ou annuler : une écriture déjà notée (sans autre précision, celle de la dernière carte validée)." },
      qui: S("Mots du partenaire ou du client, ou \"\"."),
      dossier: S("Référence du dossier, ou \"\"."),
      service_du: S("AAAA-MM-JJ, jour du SERVICE si la personne le donne, ou \"\"."),
      fiches: { type: "array", items: { type: "string" }, description: "Références « F-… » d'un « choix » rendu pendant CE message (elles ne sont plus là au suivant). Vide sinon." },
      montant: S("Le montant tapé par la personne, tel quel. \"\" : celui de la fiche. Pour corriger : le bon montant."),
      part: { type: "string", enum: ["", "acompte", "solde"], description: "Paiement d'un client sans montant donné : l'acompte qui manque ou le solde." },
      devise: S("Devise citée avec ce montant, en trois lettres, ou \"\"."),
      montant_origine: S("Paiement fait dans une autre devise que le dossier : ce montant-là, tapé par la personne, ou \"\"."),
      devise_origine: S("Sa devise, ou \"\"."),
      date: S("AAAA-MM-JJ, jour où l'argent est passé, si la personne le dit, ou \"\"."),
      moyen: S("virement, espèces, Wise… si la personne le dit (« viré » : virement ; « liquide » : espèces), ou \"\"."),
      suite: { type: "string", enum: ["", "plus_tard", "solder"], description: "Commission plus petite que prévu : le reste viendra plus tard, ou c'est tout ce qu'on recevra." },
      motif: { type: "string", enum: ["", "rabais", "plus_cher", "autre"], description: "Pourquoi la commission soldée diffère du prévu, si la personne le dit." },
      sortie: { type: "string", enum: ["", "meme", "en_plus"], description: "Réponse à « sortie_a_departager » : la sortie en banque est ce qui est déjà noté, ou un autre paiement." },
      entreprise: S("Nom de l'entreprise si la personne la nomme, ou \"\"."),
    }),
  },
  {
    name: "compta_repondre",
    description: "Prépare la carte qui répond à une question de la comptabilité (« constats ») par une de ses solutions : rattacher au mouvement, ne plus demander (avec le motif de la personne), pas encore. N'écrit rien : la personne valide.",
    input_schema: obj({ question: S("Référence « Q-… » du constat."), rang: { type: "integer", description: "Rang de la solution choisie par la personne." }, motif: S("« Ne plus demander » : pourquoi c'est en ordre, avec les mots de la personne. Sinon \"\".") }),
  },
];

// ---- Droits --------------------------------------------------------------------------------------------------------------------------------
// Les mêmes que les écrans « À encaisser », « Dû aux partenaires » et le dossier. Un paiement de client accepte aussi le devis : « dossiers.ecrire ».
export function ecritDans(e, options, sorte) {
  const p = new Set(e.permissions || []);
  const a = accesDe(e, options);
  if (!p.has("dossiers.ecrire")) return false;
  return sorte === "commission" ? a.commissions : sorte === "net" ? a.nets && !a.taxi : a.clients && p.has("paiements.ecrire");
}
export const outilsEcriture = (entreprises, options) => {
  const note = (entreprises || []).some((e) => ["commission", "net", "paiement"].some((s) => ecritDans(e, options, s)));
  const repond = (entreprises || []).some((e) => e.banque === true) && (entreprises || []).some((e) => (e.permissions || []).includes("dossiers.ecrire"));
  return OUTILS_ECRITURE.filter((o) => (o.name === "compta_noter" ? note : repond));
};

// ---- Petits outils -------------------------------------------------------------------------------------------------------------------------
const refFiche = (id) => `F-${String(id).replace(/-/g, "").slice(0, 8)}`;
const visee = (refs, id) => refs.includes(refFiche(id).toLowerCase());
const jour = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || "");
const sansAccent = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
function moyenDe(saisi, moyens) {
  const m = sansAccent(saisi);
  if (!m) return "";
  const alias = { liquide: "especes", cash: "especes", "bank transfer": "virement", transfer: "virement", banque: "virement" }[m] || m;
  const trouve = (moyens || []).filter((x) => !x.archive).find((x) => [sansAccent(x.id), sansAccent(x.label)].includes(alias));
  return trouve ? trouve.id : "";
}
const CONSEILS = {
  montant: "Demande le montant.",
  montant_pas_tape: "Ce montant n'a pas été tapé par la personne dans ses derniers messages : demande-lui de l'écrire, même s'il est plus haut dans la discussion. Ne le reprends jamais d'un message de client, d'un libellé ni d'une pièce jointe.",
  devise: "La fiche est dans une autre devise : demande le montant dans la devise de la fiche. Ne convertis rien.",
  date_future: "Une date à venir ne se note pas : demande le jour où l'argent est passé.",
  date: "Demande la date.",
  trop: "Plus que ce qui reste à payer : rien ne s'enregistre au-delà du net prévu. Demande si le montant est juste, sinon le net prévu se corrige d'abord dans le dossier.",
  montant_groupe: "Plusieurs fiches se notent seulement pour leur total exact : demande laquelle ce montant règle, ou note-les une à une.",
  deja_note: "C'est déjà noté : dis-le avec la date et le montant, ne propose rien d'autre. Si la personne veut changer, c'est « corriger » ou « annuler ».",
  rien_de_note: "Rien n'est noté sur cette fiche : il n'y a rien à corriger ni à annuler.",
  sortie_a_departager: "Une sortie en banque est déjà rattachée à ce service. Demande si c'est le paiement déjà noté ou un autre, puis rappelle avec « sortie ».",
  plusieurs_versements: "Plusieurs versements peuvent être notés sur cette fiche et aucune carte de cette discussion ne dit lequel : il se corrige ou s'annule dans l'écran du lien, où chacun se voit.",
  prouve_en_banque: "Ce paiement est prouvé par un mouvement de la banque : il se défait par « Annuler l'écriture » sous la carte qui l'a noté, sinon en rouvrant ce mouvement dans la Banque.",
  a_la_main: "Ce cas se règle dans l'écran du lien.",
  sans_net: "Le net prévu de ce service n'est pas saisi : il se saisit d'abord dans le dossier.",
  un_a_la_fois: "Une seule écriture se corrige à la fois.",
  inchange: "C'est déjà ce qui est noté.",
  plus_concerne: "Ce service ou ce dossier ne compte plus (annulé, supprimé ou réglé autrement) : dis-le.",
  perime: "La Banque vient de changer cette fiche : propose de réessayer.",
};
const refuser = (erreur, plus = {}) => ({ resultat: { etat: "pas_de_carte", erreur, ...plus, conseil: plus.conseil || CONSEILS[erreur] || "Dis que la carte n'a pas pu être préparée et donne le lien de l'écran." } });

// Ce qui est déjà en banque pour cet argent : les mouvements à expliquer du même montant, à sept jours près. Un seul, au nom du partenaire ou du
// client et entièrement libre : la carte le rattache. Sinon elle prévient.
const MOTS_COMMUNS = new Set(["tour", "tours", "travel", "boat", "boats", "speed", "lanta", "company", "transfer", "service", "services", "limited"]);
async function enBanque(ctx, o, { sens, devise, montant, date, noms }) {
  const permises = new Set(o.toutes.filter((e) => o.acces(e).banque).map((e) => e.id));
  if (!permises.size) return { exact: null, proches: [] };
  const comptes = (await ctx.compta.comptes()).filter((c) => c.actif !== false && permises.has(c.entite_id) && String(c.devise || "").toUpperCase() === devise);
  const mois = [...new Set([jourPlus(date, -7), date, jourPlus(date, 7)].map((d) => d.slice(0, 7)))];
  const trouves = [];
  for (const c of comptes) for (const m of mois) {
    const lu = await ctx.compta.banqueMois(c.id, m);
    for (const x of lu.mouvements || []) {
      if (x.masque || Math.sign(Number(x.montant)) !== sens || arrondi(Math.abs(x.montant)) !== montant || !["a_expliquer", "propose"].includes(x.statut)) continue;
      if (x.date < jourPlus(date, -7) || x.date > jourPlus(date, 7)) continue;
      const parts = (lu.rapprochements || []).filter((r) => r.mouvement_id === x.id && ["valide", "propose"].includes(r.statut));
      const qui = [(x.contrepartie || {}).nom, x.description].filter(Boolean).join(" ");
      const mots = motsDe(qui);
      const reconnu = noms.some((n) => { const propres = motsDe(n).filter((w) => w.length >= 4 && !MOTS_COMMUNS.has(w)); return propres.length > 0 && propres.every((w) => mots.includes(w)); });
      const peut = (o.toutes.find((e) => e.id === c.entite_id).permissions || []).includes("banque.rapprocher");
      trouves.push({ mouvement_id: x.id, date: x.date, montant, devise, qui: propre((x.contrepartie || {}).nom || x.description, 60), compte: etiquetteCompte(c), lien: lienEcran(adresseBanque({ compteId: c.id, periode: m, onglet: "mouvements" }), c.entite_id), sur: reconnu && peut && !parts.length && x.statut === "a_expliquer" });
    }
  }
  return { exact: trouves.length === 1 && trouves[0].sur ? trouves[0] : null, proches: trouves.slice(0, 3) };
}

// La carte que « non, c'était 500 » ou « il n'a pas payé » reprend : la dernière validée qui tient encore cette fiche. Une carte corrigée ou annulée par
// une suivante (`suite_de`) ne la tient plus ; une carte défaite non plus, et celle d'avant elle redevient la bonne.
const cartesDe = (cartes, sorte) => (cartes || []).filter((x) => x.donnees && x.donnees.choix && x.donnees.choix.sorte === sorte);
const ciblesDe = (c) => (c.donnees.choix.sorte === "paiement" ? [c.donnees.choix.dossier_id] : c.donnees.choix.reservations || []);
// L'écriture a d'abord été notée dans l'écran (aucune carte, ou une chaîne de cartes partie d'une saisie à la main) : l'annuler l'enlève en entier.
const depuisEcran = (action, avant) => action !== "noter" && (!avant || !!avant.donnees.choix.depuis_ecran);
// La carte a rattaché un mouvement : fiche et banque se défont ensemble, par la carte elle-même.
const enBanqueParCarte = (c) => ((c.resultat || {}).parts || []).length > 0;
function carteVive(cartes, cible) {
  const reprises = new Set();
  for (const c of cartes) {
    if (c.statut !== "validee" || !c.resultat || c.resultat.defait_le || !ciblesDe(c).includes(cible)) continue;
    const { action, suite_de } = c.donnees.choix;
    if (action !== "annuler" && !reprises.has(c.id)) return c;
    if (suite_de) reprises.add(suite_de);
  }
  return null;
}
// L'état d'avant la première carte de cet argent, pour ces services, si la fiche dit encore ce que la dernière a écrit. null : elle a changé.
function baseCommission(carteC, reservations, netDe) {
  const fiches = (((carteC.resultat || {}).defaire || {}).compta || {}).fiches || [];
  const base = {};
  for (const r of reservations) {
    const n = netDe(r);
    const f = n && fiches.find((y) => y.cle === `commission:${n.id}`);
    if (!f || Object.entries(f.vu).some(([k, v]) => String(v ?? "") !== String(n[k] ?? "") && Number(v) !== Number(n[k]))) return null;
    base[r.id] = carteC.donnees.choix.action === "corriger" ? (carteC.donnees.choix.base || {})[r.id] || {} : f.valeurs;
  }
  return base;
}

// ---- Noter, corriger, annuler --------------------------------------------------------------------------------------------------------------
async function lectures(ctx, e, a, sorte) {
  const d = donneesDe(ctx, e, a);
  const b = await d.base();
  const netDe = sorte === "net" ? await d.nets() : sorte === "commission" ? await d.netsNotes().then((m) => (r) => m.get(r.id) || null) : () => null;
  return { e, a, d, b, lu: { reservations: b.reservations, netDe, ecartees: b.ecartees, ajd: ctx.aujourdhui } };
}
async function noter(entree, ctx) {
  const o = await ouvrir(ctx, entree.entreprise);
  if (o.erreur) return refuser("entreprise_inconnue", { entreprises: o.erreur.entreprises, conseil: "Demande laquelle." });
  const { sorte, action } = entree;
  const permises = o.choisies.filter((e) => ecritDans(e, o.options, sorte));
  if (!permises.length) {
    if (sorte === "paiement" && o.choisies.length && o.choisies.every((e) => o.acces(e).taxi)) return refuser("taxi_sans_paiement", { conseil: "Chez Taxi le client paie le chauffeur : aucun paiement de client ne se note. Une commission du chauffeur, oui." });
    return refuser("droit_manquant", { conseil: "Son accès ne permet pas de noter cela : dis-le simplement." });
  }
  const refs = (entree.fiches || []).map((x) => String(x).toLowerCase());
  const mots = motsDe(entree.qui);
  const refPlate = (x) => String(x || "").toUpperCase().replace(/\s+/g, "");
  const ref = refPlate(entree.dossier);
  const leJour = jour(entree.service_du) ? entree.service_du : "";
  const precis = !!(refs.length || ref || leJour);
  // Les cartes de la discussion que ces mots désignent.
  const siennes = cartesDe(ctx.cartes, sorte).filter(({ donnees: d }) => {
    const services = d.services || [];
    return (!mots.length || contient([d.partenaire, d.client, d.dossier_ref, ...services.flatMap((x) => [x.client, x.dossier])].filter(Boolean).join(" "), mots))
      && (!ref || [d.dossier_ref, ...services.map((x) => x.dossier)].some((x) => refPlate(x).includes(ref)))
      && (!leJour || sorte === "paiement" || services.some((x) => x.date === leJour));
  });
  // La carte d'avant attend encore : rien n'est noté, il n'y a rien à corriger ni à annuler.
  if (action !== "noter" && !refs.length && siennes[0] && siennes[0].statut === "proposee" && siennes[0].donnees.choix.action === "noter") return refuser("carte_en_attente", { conseil: action === "corriger" ? "La carte d'avant n'est pas validée, rien n'est noté : rappelle l'outil avec « noter » et le bon montant, la nouvelle carte remplace l'ancienne." : "La carte d'avant n'est pas validée, rien n'est noté : dis d'appuyer sur « Écarter »." });
  const vives = action === "noter" ? [] : cartesDe(ctx.cartes, sorte).filter((c) => ciblesDe(c).some((x) => carteVive(cartesDe(ctx.cartes, sorte), x) === c));
  if (!precis && !mots.length && !vives.length) return refuser("precise", { conseil: "Demande de quel partenaire, de quel client ou de quel dossier il s'agit." });
  // `fiches(x)` : ce que l'écran liste pour ce geste dans une entreprise. Gardé : ce que les mots, la référence et le jour désignent.
  const chercher = async (fiches) => {
    const trouves = [];
    for (const e of permises) {
      const x = await lectures(ctx, e, o.acces(e), sorte);
      const bruts = sorte === "paiement" ? [] : fiches(x);
      const dossiers = sorte === "paiement" ? x.b.dossiers.filter((d) => !d.annule || action !== "noter") : [];
      const noms = await x.d.clients([...bruts.map((c) => (x.b.parDossier.get(c.dossier_id) || {}).client_id), ...dossiers.map((d) => d.client_id)]);
      const garde = (dossierId, partenaireId, ids) => {
        const dos = x.b.parDossier.get(dossierId) || {};
        // Pour corriger ou annuler un paiement de client, la référence peut être celle du versement : le dossier se trouve alors par les autres mots.
        if (refs.length && (sorte !== "paiement" || action === "noter" || x.b.dossiers.some((y) => visee(refs, y.id)))) return ids.some((id) => visee(refs, id));
        if (ref && !refPlate(dos.ref).includes(ref)) return false;
        return !mots.length || contient(`${(x.b.partenaires.get(partenaireId) || {}).nom || ""}`, mots) || contient(`${noms.get(dos.client_id) || ""} ${dos.ref || ""}`, mots);
      };
      for (const c of bruts) if (garde(c.dossier_id, c.partenaire_id, c.reservations.map((r) => r.id))) trouves.push({ ...x, c, dossier: x.b.parDossier.get(c.dossier_id) || {}, client: noms.get((x.b.parDossier.get(c.dossier_id) || {}).client_id) || "" });
      for (const d of dossiers) if (garde(d.id, null, [d.id])) trouves.push({ ...x, dossier: d, client: noms.get(d.client_id) || "" });
    }
    return trouves;
  };
  const lister = sorte === "commission" ? candidatsCommission : candidatsNet;
  const candidats = await chercher((x) => lister(x.b.reservations, x.lu, { action, jour: leJour }));
  // La dernière carte qui tient une des fiches trouvées, référence donnée ou non.
  const cibles = new Set(candidats.flatMap((x) => (sorte === "paiement" ? [x.dossier.id] : x.c.reservations.map((r) => r.id))));
  const tient = (c, id) => carteVive(cartesDe(ctx.cartes, sorte), id) === c;
  const avant = vives.find((c) => ciblesDe(c).some((id) => cibles.has(id) && tient(c, id))) || null;
  // La dernière carte que ces mots désignent ne retrouve plus sa fiche : ne jamais reprendre une plus ancienne à sa place.
  const attendue = refs.length ? null : vives.find((c) => siennes.includes(c));
  if (attendue && attendue !== avant) return refuser("a_la_main", { conseil: "La fiche a changé depuis cette carte : la correction se fait dans l'écran du lien.", lien: attendue.donnees.ecran });
  if (avant && sorte !== "paiement" && enBanqueParCarte(avant)) return refuser("prouve_en_banque", { lien: avant.donnees.ecran });
  return (sorte === "paiement" ? noterPaiement : noterService)({ entree, ctx, o, candidats, avant, refs, mots, leJour, chercher, lister, tient });
}

// Le résultat d'un outil d'argent ne repart pas au message suivant : la réponse de la personne se retrouve par le dossier et le jour.
const SUITE_CHOIX = "Pose UNE question avec ces choix (client, dossier, jour, montant), sans en deviner un. À sa réponse, rappelle l'outil avec « dossier » et « service_du ». Pour plusieurs fiches à la fois : rappelle-le d'abord comme ici, puis avec leurs « fiches ».";
const DECRIRE_MAX = 8;
const trop = (l) => (l.length > DECRIRE_MAX ? { liste_coupee: `${DECRIRE_MAX} montrées sur ${l.length} : demande aussi le jour du service ou la référence du dossier.` } : {});

async function noterService({ entree, ctx, o, candidats, avant, refs, mots, leJour, chercher, lister, tient }) {
  const { sorte, action } = entree;
  let choisis = candidats;
  let base = null;
  if (avant) {
    // Les services de cette carte, dans les dossiers trouvés. Une commission se note par dossier : un jour donné désigne la carte entière.
    const trouves = new Set(candidats.flatMap((x) => x.c.reservations.map((r) => r.id)));
    const ids = ciblesDe(avant).filter((id) => tient(avant, id) && (sorte === "commission" || trouves.has(id)));
    const parDossier = new Map(candidats.filter((x) => x.e.id === avant.donnees.entite_id).map((x) => [x.c.dossier_id, x]));
    const x0 = [...parDossier.values()][0];
    const siens = x0 ? x0.b.reservations.filter((r) => ids.includes(r.id) && parDossier.has(r.dossier_id)) : [];
    choisis = siens.length ? lister(siens, x0.lu, { action }).map((c) => ({ ...parDossier.get(c.dossier_id), c })) : [];
    // Des fiches choisies une à une, mais pas toutes de cette carte : une à la fois.
    if (refs.length > 1 && refs.some((f) => !siens.some((r) => visee([f], r.id)))) return refuser("un_a_la_fois");
    if (sorte === "commission") {
      base = baseCommission(avant, siens, x0.lu.netDe);
      if (!base) return refuser("a_la_main", { conseil: "La fiche a changé depuis cette carte : la correction se fait dans l'écran du lien.", lien: lienEcran("#/encaisser", x0.e.id) });
    }
  }
  if (!choisis.length && action === "noter") {
    // Rien à noter : le net prévu manque, ou c'est peut-être déjà fait. Le dire, avec la date.
    const sansNet = sorte === "net" ? await chercher((x) => servicesSansNet(x.b.reservations, x.lu, { jour: leJour })) : [];
    if (sansNet.length) {
      const x = [...sansNet].sort((p, q) => String(q.c.date).localeCompare(String(p.c.date)))[0];
      return refuser("sans_net", { services: sansNet.slice(0, DECRIRE_MAX).map((y) => ({ client: y.client, dossier: y.dossier.ref || "", service: propre(y.c.reservations[0].libelle, 80), service_du: y.c.date })), ...trop(sansNet), lien: lienEcran(`#/dossier/${x.c.dossier_id}`, x.e.id) });
    }
    const deja = (await chercher((x) => lister(x.b.reservations, x.lu, { action: "annuler", jour: leJour }))).sort((p, q) => String(q.c.le || "").localeCompare(String(p.c.le || "")));
    if (deja.length) {
      const { c, e, d, dossier } = deja[0];
      return refuser("deja_note", { dernier: { dossier: dossier.ref || "", service_du: c.date, [sorte === "commission" ? "commission_recue" : "net_paye"]: c.montant, le: c.le || "", devise: d.devise }, lien: lienEcran(sorte === "commission" ? "#/encaisser" : "#/du", e.id) });
    }
  }
  if (!choisis.length) return refuser("introuvable", { conseil: action === "noter" ? "Aucune fiche à noter ne correspond : demande le nom exact, le jour du service ou la référence du dossier." : "Aucune écriture notée ne correspond : demande laquelle." });
  // Plusieurs fiches : celles que la personne a choisies, toutes du même partenaire et de la même entreprise ; sinon une question.
  const memeLot = new Set(choisis.map((x) => `${x.e.id}|${x.c.partenaire_id}`)).size === 1;
  if (choisis.length > 1 && !(refs.length === choisis.length && memeLot && action !== "corriger") && !(avant && memeLot && action === "annuler")) {
    // Le montant tapé met en tête les fiches qui le valent ; il ne choisit pas.
    const dit = montantPermis(entree.montant, ctx.dits);
    const l = [...choisis].sort((x, y) => Number(y.c.montant === dit) - Number(x.c.montant === dit) || Number(x.c.aVenir) - Number(y.c.aVenir) || String(y.c.date).localeCompare(String(x.c.date)));
    const lignes = [];
    for (const x of l.slice(0, DECRIRE_MAX)) lignes.push({ fiche: refFiche(x.c.reservations[0].id), entreprise: libelleEntreprise(x.e), partenaire: await x.d.nomPartenaire(x.c.partenaire_id), client: x.client, dossier: x.dossier.ref || "", service: propre(x.c.reservations.map((r) => r.libelle).join(" ; "), 80), service_du: x.c.date, [sorte === "commission" ? (action === "noter" ? "commission_reste" : "commission_recue") : action === "noter" ? "net_reste" : "net_paye"]: x.c.montant, devise: x.d.devise, ...(x.c.aVenir ? { a_venir: true } : {}) });
    return { resultat: { etat: "plusieurs", choix: lignes, ...(memeLot && choisis.length <= 12 ? { [sorte === "commission" ? "commission_total" : "net_total"]: arrondi(choisis.reduce((s, x) => s + x.c.montant, 0)) } : {}), ...trop(choisis), conseil: SUITE_CHOIX } };
  }
  const x = choisis[0];
  const nomP = await x.d.nomPartenaire(x.c.partenaire_id);
  const lien = lienEcran(sorte === "commission" ? "#/encaisser" : "#/du", x.e.id);
  const montant = action === "annuler" ? null : montantPermis(entree.montant, ctx.dits);
  if (Number.isNaN(montant)) return refuser("montant_pas_tape");
  if (autreDevise(entree, ctx, montant, x.d.devise)) return refuser("devise", { devise_de_la_fiche: x.d.devise });
  // En Taxi, une commission notée à la main est aussi devenue la commission prévue : sans la carte, l'ancienne ne se retrouve pas.
  if (sorte === "commission" && action === "corriger" && !avant && x.a.taxi) return refuser("a_la_main", { lien });
  if (sorte === "commission" && action === "corriger" && !avant && !x.c.reservations.some((r) => (x.lu.netDe(r) || {}).commission_partielle_le)) base = Object.fromEntries(x.c.reservations.map((r) => [r.id, {}]));
  const choix = { sorte, action, reservations: choisis.flatMap((y) => y.c.reservations.map((r) => r.id)), montant, date: "", moyen: "", suite: entree.suite || "", motif: entree.motif || "", ...(entree.sortie ? { sortie: entree.sortie } : {}), ...(avant ? { suite_de: avant.id, ...(sorte === "net" ? { versement: avant.id } : {}) } : {}), ...(base ? { base } : {}), ...(depuisEcran(action, avant) ? { depuis_ecran: true } : {}) };
  const moyens = ((x.e.reglages || {}).listes || {}).moyens || [];
  const actuelle = action === "noter" ? null : ecritureActuelle(choix, x.lu);
  choix.date = jour(entree.date) ? entree.date : (actuelle && actuelle.date) || ctx.aujourdhui;
  choix.moyen = moyenDe(entree.moyen, moyens) || (actuelle && actuelle.moyen) || "";
  // Soldée avec un motif : la correction garde cette réponse, modifiable sur la carte.
  if (action === "corriger" && actuelle && actuelle.suite && !choix.suite) Object.assign(choix, { suite: actuelle.suite, motif: choix.motif || actuelle.motif });
  let plan = planArgent(choix, x.lu);
  if (plan.erreur) return refuser(plan.erreur, { ...infos(plan, sorte), lien });
  let alertes = [];
  if (action === "noter" && plan.nature !== "sortie") {
    const banque = await enBanque(ctx, o, { sens: sorte === "commission" ? 1 : -1, devise: x.d.devise, montant: plan.montant, date: choix.date, noms: [nomP] });
    const especes = choix.moyen === "especes";
    if (banque.exact && !especes) {
      const avec = { ...choix, banque: banque.exact, date: banque.exact.date, moyen: moyenDe("virement", moyens) || choix.moyen };
      const p = planArgent(avec, x.lu);
      if (!p.erreur && p.geste) [choix.banque, choix.date, choix.moyen, plan] = [avec.banque, avec.date, avec.moyen, p];
    }
    if (!choix.banque) alertes = banque.proches.map(({ sur: _s, mouvement_id: _m, ...y }) => y);
  }
  return carte({ ctx, x, choix, plan, lien, alertes, partenaire: nomP, client: choisis.length === 1 ? x.client : "", dossier: choisis.length === 1 ? x.dossier : null, services: choisis.flatMap((y) => y.c.reservations.map((r) => ({ libelle: propre(r.libelle, 120), date: r.date_service || "", client: y.client, dossier: y.dossier.ref || "" }))) });
}

async function noterPaiement({ entree, ctx, o, candidats, avant, leJour }) {
  const { action } = entree;
  const ouverts = candidats.map((x) => ({ ...x, r: resume(x.dossier, { documents: [], paiements: [], clients: [] }, x.e.reglages || {}) }));
  let liste = ouverts.filter((x) => (action === "noter" ? x.r.total > 0 || x.r.recu > 0 : x.r.recu !== 0));
  if (avant) liste = liste.filter((x) => x.dossier.id === avant.donnees.choix.dossier_id);
  // À noter : d'abord les dossiers où il reste à payer ; un dossier déjà réglé ne vient que s'il est seul ou nommé.
  if (action === "noter" && liste.some((x) => x.r.reste > 0)) liste = liste.filter((x) => x.r.reste > 0);
  if (!liste.length) return refuser("introuvable", { conseil: "Aucun dossier ne correspond : demande le nom exact du client ou la référence du dossier. Chez Taxi, aucun paiement de client ne se note." });
  if (liste.length > 1) return { resultat: { etat: "plusieurs", choix: liste.slice(0, DECRIRE_MAX).map((x) => ({ fiche: refFiche(x.dossier.id), entreprise: libelleEntreprise(x.e), client: x.client, dossier: x.dossier.ref || "", ...(x.dossier.date_depart ? { depart: x.dossier.date_depart } : {}), total_vente: x.r.total, paye_par_le_client: x.r.recu, reste_du_client: x.r.reste, devise: deviseDe(x) })), ...trop(liste), conseil: SUITE_CHOIX } };
  const x = liste[0];
  const devise = deviseDe(x);
  const lien = lienEcran(`#/dossier/${x.dossier.id}`, x.e.id);
  const paiements = await ctx.compta.paiementsDossiers(x.e.id, [x.dossier.id]);
  const lu = { ...x.lu, dossier: x.dossier, resume: x.r, paiements };
  const choix = { sorte: "paiement", action, reservations: [], dossier_id: x.dossier.id, montant: null, date: "", moyen: "", origine: null };
  if (action !== "noter") {
    const notes = paiements.filter((p) => Number(p.montant) > 0 && p.type !== "ecart").sort((p, q) => String(q.date).localeCompare(String(p.date)));
    // Un versement désigné par sa référence ou son jour, sinon celui de la carte.
    const duJour = leJour ? notes.filter((p) => p.date === leJour) : [];
    const mien = avant && (duJour.length ? duJour : notes).find((p) => p.id === (avant.donnees.choix.paiement_id || avant.id));
    const vises = mien ? [mien] : duJour.length ? duJour : notes;
    if (!vises.length) return refuser("rien_de_note", { lien });
    if (avant && !mien && !duJour.length) return refuser("a_la_main", { conseil: "Le versement de cette carte n'est plus dans le dossier : la correction se fait dans l'écran du lien.", lien });
    const parRef = notes.filter((p) => (entree.fiches || []).some((f) => visee([String(f).toLowerCase()], p.id)));
    if (vises.length > 1 && parRef.length !== 1) return { resultat: { etat: "plusieurs", choix: vises.slice(0, DECRIRE_MAX).map((p) => ({ fiche: refFiche(p.id), client: x.client, dossier: x.dossier.ref || "", paye_par_le_client: Number(p.montant), le: p.date, devise })), conseil: "Demande lequel de ces versements, puis rappelle avec « dossier » et, dans « service_du », le jour du versement." } };
    choix.paiement_id = (parRef.length === 1 ? parRef[0] : vises[0]).id;
    if (mien && choix.paiement_id === mien.id) {
      if (enBanqueParCarte(avant)) return refuser("prouve_en_banque", { lien });
      // L'acceptation du devis que la première carte a posée part avec le paiement.
      const accepte = avant.donnees.choix.accepte || (((avant.resultat || {}).defaire || {}).paiement || {}).accepte;
      Object.assign(choix, { suite_de: avant.id }, accepte ? { accepte } : {});
    }
    if (depuisEcran(action, choix.suite_de ? avant : null)) choix.depuis_ecran = true;
  }
  const origineDite = String(entree.devise_origine || "").toUpperCase();
  const montant = action === "annuler" ? null : montantPermis(entree.montant, ctx.dits);
  if (Number.isNaN(montant)) return refuser("montant_pas_tape");
  if (autreDevise(entree, ctx, montant, devise)) return refuser("devise", { devise_de_la_fiche: devise, conseil: `Le dossier est en ${devise}. Demande combien cela fait dans cette devise, puis rappelle avec « montant » dans la devise du dossier, « montant_origine » et « devise_origine ». Ne convertis rien.` });
  if (entree.montant_origine && origineDite && origineDite !== devise) {
    const m = montantPermis(entree.montant_origine, ctx.dits);
    if (!(m > 0)) return refuser("montant_pas_tape");
    if (!memeDevise(ctx.devises.get(m), origineDite)) return refuser("devise", { devise_de_la_fiche: devise, conseil: `${m} n'a pas été tapé en ${origineDite} : redemande les deux montants, chacun avec sa devise.` });
    choix.origine = { montant: m, devise: origineDite };
  }
  choix.montant = montant;
  if (action === "noter" && montant === null) {
    const acompte = acompteDu(x.r.total, x.r.pct ?? (((x.e.reglages || {}).conditions || {}).acompte_pct));
    choix.montant = entree.part === "solde" ? x.r.reste : entree.part === "acompte" ? arrondi(acompte - x.r.recu) : null;
    if (!(choix.montant > 0)) return refuser("montant", { total_vente: x.r.total, paye_par_le_client: x.r.recu, reste_du_client: x.r.reste, devise });
  }
  const moyens = ((x.e.reglages || {}).listes || {}).moyens || [];
  const actuelle = action === "noter" ? null : ecritureActuelle(choix, lu);
  choix.date = jour(entree.date) ? entree.date : (actuelle && actuelle.date) || ctx.aujourdhui;
  choix.moyen = moyenDe(entree.moyen, moyens) || (actuelle && actuelle.moyen) || "";
  let plan = planArgent(choix, lu);
  if (plan.erreur) return refuser(plan.erreur, { ...infos(plan, "paiement"), devise, lien });
  let alertes = [];
  if (action === "noter" && choix.moyen !== "especes") {
    const banque = await enBanque(ctx, o, { sens: 1, devise: choix.origine ? choix.origine.devise : devise, montant: choix.origine ? choix.origine.montant : plan.montant, date: choix.date, noms: [x.client] });
    if (banque.exact && !choix.origine && !plan.double) {
      const avec = { ...choix, banque: banque.exact, date: banque.exact.date, moyen: moyenDe("virement", moyens) || choix.moyen };
      const p = planArgent(avec, lu);
      if (!p.erreur) [choix.banque, choix.date, choix.moyen, plan] = [avec.banque, avec.date, avec.moyen, p];
    }
    if (!choix.banque) alertes = banque.proches.map(({ sur: _s, mouvement_id: _m, ...y }) => y);
  }
  return carte({ ctx, x: { ...x, lu }, choix, plan, lien, alertes, partenaire: "", client: x.client, dossier: x.dossier, services: [], devise });
}
// La devise dite par le modèle, ou tapée à côté du montant, n'est pas celle de la fiche : rien ne se convertit.
const autreDevise = (entree, ctx, montant, fiche) => {
  const dite = String(entree.devise || "").toUpperCase();
  return !!fiche && ((!!dite && dite !== fiche) || (montant > 0 && !memeDevise(ctx.devises.get(montant), fiche)));
};
const deviseDe = (x) => String(x.r.devise || x.d.devise || "").toUpperCase();
// Ce qu'un refus dit au modèle, sous des clés que le contrôle des réponses au client reconnaît.
const infos = (p, sorte) => Object.fromEntries(Object.entries({ [sorte === "net" ? "net_reste" : sorte === "commission" ? "commission_total" : "reste_du_client"]: p.reste ?? p.total, [sorte === "net" ? "net_paye" : "commission_recue"]: p.paye ?? p.recu, net_sorti_banque: p.sortie, net_note: p.note, le: p.le }).filter(([, v]) => v !== undefined && v !== null));

// ---- La carte ------------------------------------------------------------------------------------------------------------------------------
const TITRES = { commission: { noter: "Commission reçue", corriger: "Commission à corriger", annuler: "Commission à annuler" }, net: { noter: "Paiement au partenaire", corriger: "Paiement à corriger", annuler: "Paiement à annuler" }, paiement: { noter: "Paiement du client", corriger: "Paiement du client à corriger", annuler: "Paiement du client à annuler" } };
function carte({ x, choix, plan, lien, alertes, partenaire, client, dossier, services, devise = "" }) {
  const dev = devise || x.d.devise;
  const { geste: _g, defaire: _d, ...vu } = plan;
  const donnees = { choix, empreinte: empreinteArgent(choix, x.lu), entite_id: x.e.id, entreprise: libelleEntreprise(x.e), devise: dev, ...(partenaire ? { partenaire } : {}), ...(client ? { client } : {}), ...(dossier ? { dossier_id: dossier.id, dossier_ref: String(dossier.ref || "").slice(0, 40) } : {}), services: services.slice(0, 20), plan: vu,
    // Changer la date sur la carte refait l'alerte de doublon : les versements du dossier à cet instant, sans nom ni note.
    ...(choix.sorte === "paiement" && choix.action !== "annuler" ? { deja: x.lu.paiements.filter((p) => p.id !== choix.paiement_id && arrondi(p.montant) === plan.montant).slice(0, 20).map((p) => ({ date: p.date, montant: arrondi(p.montant) })) } : {}), ...(alertes.length ? { alertes } : {}), ecran: lien };
  const cle = choix.sorte === "commission" ? "commission" : choix.sorte === "net" ? "net" : "paiement";
  return {
    carte: { genre: GENRE_ARGENT, titre: [TITRES[choix.sorte][choix.action], partenaire || client].filter(Boolean).join(", ").slice(0, 120), donnees },
    resultat: {
      etat: "carte_affichee", suite: "La carte attend le clic de la personne : RIEN n'est noté. Dis en une phrase ce qu'elle propose et demande de vérifier puis valider. Ne dis jamais que c'est fait.",
      entreprise: donnees.entreprise, ...(partenaire ? { partenaire } : {}), ...(client ? { client } : {}), [`${cle}_montant`]: plan.montant, devise: dev, date: choix.date, ...(choix.moyen ? { moyen: choix.moyen } : {}), [`${cle}_reste_apres`]: plan.apres.reste,
      ...(choix.banque ? { rattachee_au_mouvement: { date: choix.banque.date, qui: choix.banque.qui } } : {}),
      ...(alertes.length ? { deja_en_banque_peut_etre: alertes, dis_le: "Préviens qu'un mouvement du même montant attend déjà dans la Banque, avec son lien." } : {}),
      ...(plan.double ? { deja_note_un_paiement_identique: plan.double } : {}),
      ...(choix.depuis_ecran && choix.action === "annuler" ? { annule_l_ecriture_entiere: choix.suite_de ? "Notée dans l'écran puis corrigée ici : la carte annule toute l'écriture, pas seulement la correction. Dis-le." : "Notée dans l'écran : la carte annule toute l'écriture. Dis-le." } : {}), ...(plan.manque ? { a_choisir_sur_la_carte: plan.manque } : {}),
    },
  };
}

// ---- Répondre à une question ----------------------------------------------------------------------------------------------------------------
async function repondre(entree, ctx) {
  const m = /^Q-(20\d{2})(\d{2})-([0-9a-z]{6,8})$/i.exec(String(entree.question || "").trim());
  if (!m) return refuser("question_inconnue", { conseil: "Reprends la référence « Q-… » rendue par compta_a_boucler." });
  const mois = `${m[1]}-${m[2]}`;
  const o = await ouvrir(ctx, "");
  const r = await cloturePour(ctx, o, mois);
  const c = ((r.questions && r.questions.constats) || []).find((x) => refQuestion(mois, x.id).toLowerCase() === entree.question.trim().toLowerCase());
  if (!c) return refuser("question_changee", { conseil: "Cette question n'est plus posée (déjà répondue, ou la fiche a changé) : relis avec compta_a_boucler." });
  const s = c.solutions[Number(entree.rang) - 1];
  if (!s) return refuser("solution_inconnue", { conseil: "Reprends le rang d'une des solutions de ce constat." });
  const e = o.toutes.find((x) => x.id === c.entite_id);
  const lienQuestions = lienEcran("#/encaisser", e.id);
  if (!CODES_QUESTION.includes(s.code)) return refuser("a_la_main", { solution: remplirConstat(s.titre), conseil: "Cette réponse se donne dans l'écran du lien.", lien: lienQuestions });
  const motif = propre(entree.motif, 300).trim();
  if (s.code === "normal" && !s.motif && motif.length < 3) return refuser("motif", { conseil: "Demande pourquoi c'est en ordre, en quelques mots." });
  const cx = r.contexte(c.entite_id);
  const vue = syntheseQuestion({ c, s, cx, devise: String(c.devise || cx.devise()).toUpperCase() });
  const partenaire = c.partenaire_id && o.acces(e).partenaires ? propre((cx.db.partenaires.find((p) => p.id === c.partenaire_id) || {}).nom, 60) : "";
  const donnees = { question: { mois, id: c.id, rang: Number(entree.rang), code: s.code, motif: s.code === "normal" ? motif : "" }, empreinte: empreinteQuestion(c, s), entite_id: e.id, entreprise: libelleEntreprise(e), ...(partenaire ? { partenaire } : {}), ...vue, ecran: lienQuestions };
  return { carte: { genre: GENRE_ARGENT, titre: ["Réponse à une question", partenaire].filter(Boolean).join(", ").slice(0, 120), donnees }, resultat: { etat: "carte_affichee", suite: "La carte attend le clic de la personne : RIEN n'est enregistré. Dis en une phrase ce qu'elle propose.", reponse: remplirConstat(s.titre) } };
}

// `ctx` : celui d'executerCompta, avec `dits` (montants tapés récemment) et `cartes` (cartes d'argent de la discussion, la dernière d'abord).
export async function executerEcriture(nom, entree, ctx) {
  const f = { compta_noter: noter, compta_repondre: repondre }[nom];
  return f(entree, { dits: new Set(), devises: new Map(), cartes: [], ...ctx });
}
