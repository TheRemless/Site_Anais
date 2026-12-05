// La carte d'argent de l'Assistant (04.12.2026) : ce qu'elle montre, ce qu'elle écrit au clic et comment elle s'annule. Chargée seulement quand une
// discussion en contient une.
// Au clic, l'ordre ne change jamais : relire les fiches en base, les comparer à ce que la carte a montré, refaire le plan avec les fonctions des écrans
// (agent-argent-calc.mjs), puis UN appel à la base (agent_argent, migration 263) qui compare encore, écrit l'argent et note la carte, ou rien.
import { etat, appliquerLignes, chargerDossier, relireNets, entitesAccessibles } from "../etat.mjs";
import { contexteEntreprise } from "../contexte-entreprise.mjs";
import { h, icone, champ, confirmer, toast } from "../ui.mjs";
import { formatDate, resume } from "../calc.mjs";
import { paiementEnDouble } from "../dossier-gestes-calc.mjs";
import { jourLocal } from "../contexte-org.mjs";
import { tr, N_ } from "../i18n.mjs";
import { uid } from "../defauts.mjs";
import { adresseEcran, lireLienEcran } from "../agent-liens.mjs";
import { MOTIFS_ECART } from "../encaisser-calc.mjs";
import { refusPerime, reponsePerdue, conflitPassager } from "../paiements-partenaire-calc.mjs";
import { messageRefus } from "../refus-paiement.mjs";
import { refusLisible } from "../banque-fiches.mjs";
import { planArgent, empreinteArgent, poserIdentifiants } from "../agent-argent-calc.mjs";
import { empreinteQuestion } from "../agent-argent-questions.mjs";
import { netAvecSortie, chargerSortisBanque } from "./paiement-partenaire.mjs";
import { nomMoyenDe } from "./comptabilite-noms.mjs";

// Ce que la personne change sur la carte avant de valider : date, moyen, reste, motif. Gardé hors de l'écran, comme les autres saisies de cartes.
const saisies = new Map();
// Les cartes dont la fiche a bougé depuis : elles ne s'écriront plus, la personne en demande une autre.
const perimees = new Set();
const CHANGE = () => tr("La fiche a changé depuis cette carte : rien n'a été enregistré. Demandez-la de nouveau à l'Assistant.");
// Le second appui d'un double appui tombe là où « Annuler l'écriture » vient d'apparaître : il ne compte pas.
const DOUBLE_APPUI = 1000;
const faites = new Map();
// La phrase d'« À encaisser » quand une réception s'annule.
const FIDUCIAIRE = () => tr("Si une facture pour la fiduciaire a déjà été créée pour ce service, elle ne s'annule pas d'ici : vérifiez l'écran Fiduciaire.");
const QUESTION_CHANGEE = () => tr("Cette question a changé ou a déjà sa réponse : rien n'a été enregistré.");
const ERREURS = {
  date: N_("Indiquez la date."),
  date_future: N_("La date du paiement ne peut pas être dans le futur."),
  motif: N_("Choisissez le motif de l'écart."),
  trop: N_("Le montant dépasse ce qui reste à payer. Corrigez d'abord le net prévu du service."),
  max: N_("50 versements au plus pour un service"),
};

const choixDe = (c) => {
  const s = saisies.get(c.id) || {};
  const choix = { ...c.donnees.choix, ...s };
  if (s.detacher) delete choix.banque;
  delete choix.detacher;
  return choix;
};
// Les fiches telles que l'écran les a en mémoire. `frais` : ce qui vient d'être relu pour un paiement de client.
function lire(c) {
  const cx = contexteEntreprise(c.donnees.entite_id);
  const choix = c.donnees.choix;
  const base = { reservations: cx.db.reservations, netDe: choix.sorte === "net" ? netAvecSortie : cx.netDe, ecartees: cx.dossiersAnnules(), ajd: jourLocal() };
  if (choix.sorte !== "paiement") return base;
  const dossier = cx.dossierDe(choix.dossier_id);
  return { ...base, dossier, resume: dossier ? resume(dossier, cx.db, cx.reglages()) : null, paiements: cx.db.paiements.filter((p) => p.dossier_id === choix.dossier_id) };
}
async function relire(c) {
  const choix = c.donnees.choix;
  if (choix.sorte === "paiement") return void (await chargerDossier(choix.dossier_id));
  const rate = () => Object.assign(new Error(tr("Impossible de vérifier si ce service est déjà payé. Attendez le retour du réseau avant de payer.")), { lisible: true });
  // Un service sans ligne de nets (une course) n'en rend aucune : il se relit à part, pour ne pas prendre son silence pour une panne.
  const cx = contexteEntreprise(c.donnees.entite_id);
  const avec = choix.reservations.filter((id) => cx.netReservation({ id }));
  const sans = choix.reservations.filter((id) => !avec.includes(id));
  if (avec.length && !(await relireNets(avec))) throw rate();
  if (sans.length) {
    const neuves = await etat.store.netsReservations(sans).catch(() => null);
    if (!neuves || (neuves.length && !(await relireNets(neuves.map((n) => n.reservation_id))))) throw rate();
  }
  if (choix.sorte === "net") {
    const r = await chargerSortisBanque(() => {}, contexteEntreprise(c.donnees.entite_id));
    if (r && !r.lu) throw rate();
  }
}

// ---- Ce que la carte montre ----------------------------------------------------------------------------------------------------------------
const LIBELLES = {
  commission: { noter: N_("Commission reçue"), corriger: N_("Commission à corriger"), annuler: N_("Commission à annuler") },
  net: { noter: N_("Paiement au partenaire"), corriger: N_("Paiement à corriger"), annuler: N_("Paiement à annuler") },
  paiement: { noter: N_("Paiement du client"), corriger: N_("Paiement du client à corriger"), annuler: N_("Paiement du client à annuler") },
};
const GESTES = { noter: N_("Noter {montant}"), corriger: N_("Corriger"), annuler: N_("Annuler cette écriture") };
export const genreArgent = (c) => (c.donnees.question ? N_("Question de la comptabilité") : LIBELLES[c.donnees.choix.sorte][c.donnees.choix.action]);

const permise = (id) => entitesAccessibles().some((e) => e.id === id);
const lienEcran = (adresse) => {
  const lu = lireLienEcran(adresse || "");
  return lu && permise(lu.entite) ? adresseEcran(adresse) : "";
};
const texte = (t, devise, cx) => (t ? tr(t.texte, Object.fromEntries(Object.entries(t.vars || {}).map(([k, v]) => [k, v && typeof v === "object" ? cx.formatMontant(v.montant, v.devise || devise) : /^\d{4}-\d{2}-\d{2}$/.test(v) ? formatDate(v) : v]))) : "");
const ligne = (mot, ...valeur) => h("div", null, h("dt", null, mot), h("dd", null, ...valeur));

// `changer()` : la carte se redessine (un choix a changé). Rend { corps, action } pour views/agent.mjs.
export function carteArgent(c, { valider, changer }) {
  const d = c.donnees;
  const cx = contexteEntreprise(d.entite_id);
  if (!permise(d.entite_id)) return { corps: [h("p", { class: "aide" }, tr("Cette carte concerne une entreprise que vous ne voyez pas."))], action: null };
  return d.question ? carteQuestion(c, { cx, valider }) : carteEcriture(c, { cx, valider, changer });
}

function tete(d) {
  // Le titre de la carte est le partenaire, sinon le client : il ne se redit pas ici.
  return h("p", { class: "agent-carte-client" }, [d.entreprise, d.partenaire ? d.client : "", d.dossier_ref].filter(Boolean).join(", "));
}
function servicesDe(d, montant = null) {
  const l = d.services || [];
  return l.length ? h("ul", { class: "agent-services" }, l.map((s) => h("li", null, h("span", null, h("strong", null, s.libelle || s.client || s.dossier), h("small", null, [s.date ? formatDate(s.date) : "", l.length > 1 || d.question ? [s.client === (s.libelle || s.client) ? "" : s.client, s.dossier].filter(Boolean).join(" ") : ""].filter(Boolean).join(", "))), montant ? h("span", { class: "agent-prix" }, montant(s)) : null))) : null;
}

function carteEcriture(c, { cx, valider, changer }) {
  const d = c.donnees;
  const { sorte, action } = d.choix;
  const attend = c.statut === "proposee";
  const choix = choixDe(c);
  const argent = (n) => cx.formatMontant(n, d.devise);
  // Un choix fait sur la carte change ce qui sera écrit : refait sur les fiches en mémoire, quand elles disent encore ce que la carte a montré.
  let plan = d.plan;
  if (attend && saisies.has(c.id) && sorte !== "paiement") {
    const l = lire(c);
    if (empreinteArgent(d.choix, l) === d.empreinte) {
      const p = planArgent(choix, l);
      if (!p.erreur) plan = p;
    }
  }
  if (attend && d.deja) plan = { ...plan, double: paiementEnDouble(d.deja, { date: choix.date, montant: plan.montant }) };
  const mots = { commission: [tr("Reçu"), plan.avant.recu, plan.apres.recu, plan.apres.prevu ?? plan.avant.prevu, N_("sur {montant} prévus")], net: [tr("Payé"), plan.avant.paye, plan.apres.paye, plan.avant.prevu, N_("sur {montant} de net prévu")], paiement: [tr("Reçu"), plan.avant.recu, plan.apres.recu, plan.avant.total, N_("sur {montant} au total")] }[sorte];
  const date = plan.date || choix.date;
  const moyen = plan.moyen ?? choix.moyen;
  const fige = !attend || action === "annuler" || plan.nature === "sortie" || !!choix.banque;
  const poser = (k) => (e) => {
    saisies.set(c.id, { ...(saisies.get(c.id) || {}), [k]: e.target.type === "checkbox" ? !e.target.checked : e.target.value });
    changer(e.target.id);
  };
  const moyens = ((cx.reglages().listes || {}).moyens || []).filter((m) => !m.archive || m.id === moyen);
  const id = (k) => `argent-${k}-${c.id}`;
  const liste = (k, valeur, options) => h("select", { id: id(k), onchange: poser(k) }, options.map(([v, l]) => h("option", { value: v, selected: v === valeur }, l)));
  const corps = [
    tete(d),
    servicesDe(d),
    h("p", { class: "argent-montant" }, argent(plan.montant)),
    h("dl", { class: "argent-etat" },
      ligne(mots[0], h("del", null, argent(mots[1] || 0)), " ", icone("fleche", 16), " ", h("ins", null, argent(mots[2])), mots[3] ? h("small", null, tr(mots[4], { montant: argent(mots[3]) })) : null),
      plan.apres.reste > 0 || (mots[3] && action !== "annuler") ? ligne(tr("Reste"), argent(plan.apres.reste || 0)) : null,
      plan.apres.ecart ? ligne(tr("Écart"), argent(plan.apres.ecart)) : null,
      choix.origine ? ligne(tr("Payé en devise"), cx.formatMontant(choix.origine.montant, choix.origine.devise)) : null,
      fige ? ligne(tr("Date"), formatDate(date)) : null,
      fige && moyen ? ligne(tr("Moyen"), nomMoyenDe(cx, moyen)) : null),
    !fige ? h("div", { class: "argent-champs" },
      champ(sorte === "net" ? tr("Date du paiement") : tr("Date de réception"), h("input", { id: id("date"), type: "date", value: date, max: jourLocal(), required: true, onchange: poser("date") })),
      champ(tr("Moyen"), liste("moyen", moyen, [["", tr("Non précisé")], ...moyens.map((m) => [m.id, tr(m.label)])])),
      plan.demande && plan.demande.suite ? champ(tr("Moins que prévu"), liste("suite", plan.suite, [["plus_tard", tr("Le reste viendra plus tard")], ["solder", tr("C'est tout ce qu'on recevra")]])) : null,
      plan.demande && plan.demande.motif ? champ(tr("Pourquoi le montant est différent"), liste("motif", choix.motif || "", [["", tr("Choisir")], ...MOTIFS_ECART.map(([k, l]) => [k, tr(l)])])) : null) : null,
    d.choix.banque ? banque(c, { attend, choix, id: id("banque"), poser: poser("detacher"), argent }) : null,
    plan.double ? h("p", { class: "argent-alerte", role: "note" }, tr("Un paiement de {montant} du {date} est déjà noté sur ce dossier.", { montant: argent(plan.double.montant), date: formatDate(plan.double.date) })) : null,
    plan.apres.trop > 0 ? h("p", { class: "argent-alerte", role: "note" }, tr("{montant} de plus que le total du dossier.", { montant: argent(plan.apres.trop) })) : null,
    attend && action === "annuler" && d.choix.depuis_ecran ? h("p", { class: "argent-alerte", role: "note" }, d.choix.suite_de ? tr("Cette écriture a été notée dans l'écran puis corrigée ici : la carte l'annule en entier, pas seulement la correction.") : tr("Cette écriture a été notée dans l'écran : la carte l'annule en entier.")) : null,
    attend && sorte === "commission" && action === "annuler" && !cx.modeTaxi() ? h("p", { class: "argent-alerte", role: "note" }, FIDUCIAIRE()) : null,
    ...(attend ? d.alertes || [] : []).map((a) => h("p", { class: "argent-alerte", role: "note" }, tr("Un mouvement du même montant attend déjà en banque : {date}, {qui}.", { date: formatDate(a.date), qui: a.qui || a.compte }), " ", lienEcran(a.lien) ? h("a", { href: lienEcran(a.lien) }, tr("Voir le mouvement")) : null)),
  ].filter(Boolean);
  if (attend && (perimees.has(c.id) || (sorte === "commission" && empreinteArgent(d.choix, lire(c)) !== d.empreinte))) {
    return { corps: [...corps.filter((x) => !(x.classList && x.classList.contains("argent-champs"))), h("p", { class: "argent-alerte", role: "note" }, CHANGE(), " ", lienEcran(d.ecran) ? h("a", { href: lienEcran(d.ecran) }, tr("Ouvrir l'écran")) : null)], action: null };
  }
  const manque = !!plan.manque;
  return {
    corps,
    action: {
      libelle: plan.nature === "sortie" ? tr("Noter la sortie en banque") : plan.double && action === "noter" ? tr("Noter un second paiement") : tr(GESTES[action], { montant: argent(plan.montant) }),
      faire: valider, bloque: manque, ...(manque ? { motifBloque: tr("Choisissez pourquoi le montant est différent.") } : {}),
      ecran: lienEcran(d.ecran),
    },
  };
}
function banque(c, { attend, choix, id, poser, argent }) {
  const b = c.donnees.choix.banque;
  const texteB = tr("Rattaché au mouvement du {date} : {montant}, {qui}", { date: formatDate(b.date), montant: argent(b.montant), qui: b.qui || b.compte });
  return attend ? h("label", { class: "case argent-banque" }, h("input", { id, type: "checkbox", checked: !!choix.banque, onchange: poser }), h("span", null, texteB)) : choix.banque ? h("p", { class: "aide" }, texteB) : null;
}

function carteQuestion(c, { cx, valider }) {
  const d = c.donnees;
  const argent = (n) => cx.formatMontant(n, d.devise);
  const q = d.question;
  return {
    corps: [
      tete(d),
      h("p", null, texte(d.pourquoi, d.devise, cx)),
      servicesDe({ ...d, services: (d.services || []).map((s) => ({ ...s, libelle: s.libelle || s.client || s.dossier })) }, (s) => argent(s.montant)),
      h("dl", { class: "argent-etat" },
        ligne(tr("Réponse"), h("strong", null, texte(d.solution.titre, d.devise, cx))),
        ...(d.mouvements || []).map((m) => ligne(tr("Virement du {date}", { date: formatDate(m.date) }), [argent(m.montant), m.qui].filter(Boolean).join(", "), m.part !== m.montant ? h("small", null, tr("{part} pour cette fiche", { part: argent(m.part) })) : null)),
        q.motif ? ligne(tr("Motif"), q.motif) : null,
        q.code === "attendre" ? ligne(tr("Ensuite"), tr("La question revient dans {n} jours.", { n: d.jours || 7 })) : null),
      d.noter ? h("p", { class: "aide" }, tr("La commission se note aussi reçue, à la date du virement.")) : null,
    ].filter(Boolean),
    action: perimees.has(c.id) ? null : { libelle: { rattacher: tr("C'est bien lui"), normal: tr("Ne plus demander"), attendre: tr("Pas encore") }[q.code], faire: valider, ecran: lienEcran(d.ecran) },
  };
}

// ---- Écrire ----------------------------------------------------------------------------------------------------------------------------------
// Rend { ok, carte } ou { ok: false, motif } ; `raison` quand la base dit qui tient la carte (views/agent.mjs le dit avec le prénom).
export async function ecrireArgent(c) {
  let plan;
  try {
    plan = c.donnees.question ? await planQuestion(c) : await planEcriture(c);
  } catch (err) {
    return { ok: false, motif: err.lisible || err.perime ? err.message : tr("La fiche n'a pas pu être relue : rien n'a été enregistré, réessayez.") };
  }
  if (plan.motif) return plan.perime ? perime(c) : { ok: false, motif: plan.motif };
  // Les identifiants se posent une fois : une réponse perdue se redemande à l'identique, la base répond « déjà fait ».
  const { geste, defaire } = poserIdentifiants(plan, c.id, uid);
  const r = await appeler(() => etat.store.agentArgent(c.id, geste, defaire));
  if (r.ok) (saisies.delete(c.id), await rafraichir(c, r), faites.set(c.id, performance.now()));
  return r.perime ? perime(c) : r;
}
const perime = (c) => (perimees.add(c.id), { ok: false, motif: c.donnees.question ? QUESTION_CHANGEE() : CHANGE() });
export async function defaireArgent(c) {
  if (performance.now() - (faites.get(c.id) ?? -DOUBLE_APPUI) < DOUBLE_APPUI) return null;
  const choix = c.donnees.choix;
  const facturee = choix && choix.sorte === "commission" && ["noter", "corriger"].includes(choix.action) && !contexteEntreprise(c.donnees.entite_id).modeTaxi();
  if (!(await confirmer([tr("Annuler ce que cette carte a enregistré ? La fiche redevient comme avant."), facturee ? FIDUCIAIRE() : ""].filter(Boolean).join(" "), tr("Annuler l'écriture"), true, tr("Garder")))) return null;
  const r = await appeler(() => etat.store.agentArgent(c.id));
  if (r.ok) await rafraichir(c, r);
  return r;
}

// Le bouton « Annuler l'écriture », une fois à la fois. `finir` redessine la carte avec ce que la base a rendu.
export async function defaireCarte(c, { enValidation, motifCarte, finir }) {
  if (enValidation.has(c.id)) return;
  enValidation.add(c.id);
  let r = null;
  try {
    r = await defaireArgent(c);
    if (r) toast(r.ok ? tr("Écriture annulée.") : r.motif || (r.raison === "ecran" ? tr("Pour revenir en arrière, passez par l'écran.") : motifCarte(r.refus)), !r.ok);
  } finally {
    enValidation.delete(c.id);
    finir({ ...c, resultat: r && r.ok ? r.resultat : c.resultat });
  }
}

// Une carte en attente que la suivante refait sur la même fiche (« non, c'était 500 ») : seule la dernière se valide. `toutes` : celles de la discussion.
const ciblesDe = ({ donnees: d }) => (d.question ? [`q:${d.question.id}`] : d.choix.sorte === "paiement" ? [`p:${d.choix.dossier_id}`] : (d.choix.reservations || []).map((x) => `r:${x}`));
export function remplacee(c, toutes) {
  if (c.genre !== "argent" || c.statut !== "proposee") return false;
  const siennes = ciblesDe(c);
  return toutes.slice(toutes.findIndex((x) => x.id === c.id) + 1).some((x) => x.genre === "argent" && x.statut !== "ecartee" && ciblesDe(x).some((k) => siennes.includes(k)));
}

async function appeler(envoi) {
  for (let essai = 0; ; essai++) {
    try {
      const r = await envoi();
      return r && r.ok ? r : { ok: false, raison: r && r.raison, refus: r || { raison: "introuvable" } };
    } catch (err) {
      const m = err.message || String(err);
      // Interbloquée avec un autre geste, ou réponse perdue : le même envoi repart une fois. La carte validée répond sans rien récrire.
      if (essai < 1 && (conflitPassager(err) || reponsePerdue(err))) continue;
      if (conflitPassager(err)) return { ok: false, motif: tr("Un autre enregistrement touchait cette fiche au même moment. Rien n'a été enregistré : recommencez.") };
      if (reponsePerdue(err)) return { ok: false, perdue: true, motif: tr("La connexion a coupé : c'est peut-être enregistré. Validez de nouveau quand le réseau revient, rien ne sera noté deux fois.") };
      if (m.includes("compta_change") || refusPerime(m)) return { ok: false, perime: true, motif: CHANGE() };
      return { ok: false, motif: tr("Rien n'a été enregistré : {raison}", { raison: tr(refusLisible(messageRefus(err))) }) };
    }
  }
}
// L'écran suit la base : les lignes écrites, puis ce que les déclencheurs ont pu changer.
async function rafraichir(c, r) {
  await appliquerLignes(async () => ({ lignes: { reservations_nets: r.nets || [] } })).catch(() => {});
  const choix = c.donnees.choix;
  const vises = choix ? choix.reservations || [] : [];
  if (vises.length) await relireNets(vises);
  for (const id of new Set([...(r.dossiers || []), ...(c.donnees.question && c.donnees.cible === "paiement" ? (r.vises || []) : [])])) await chargerDossier(id).catch(() => {});
}

async function planEcriture(c) {
  await relire(c);
  const d = c.donnees;
  const l = lire(c);
  if (empreinteArgent(d.choix, l) !== d.empreinte) return { motif: CHANGE(), perime: true };
  const plan = planArgent(choixDe(c), l);
  if (plan.erreur) return { motif: ERREURS[plan.erreur] ? tr(ERREURS[plan.erreur]) : CHANGE() };
  if (plan.manque) return { motif: tr(ERREURS.motif) };
  return plan;
}

// Une question : les questions du mois se relisent comme dans la Comptabilité, et la réponse se prépare par le même code (preparer).
async function planQuestion(c) {
  const { mois, id, rang, motif } = c.donnees.question;
  const { questionsDuMois, preparer } = await import("../agent-argent-relire.mjs");
  const ajd = jourLocal();
  const questions = await questionsDuMois(mois, ajd);
  if (questions.erreur) throw new Error(questions.erreur);
  const constat = questions.constats.find((x) => x.id === id);
  const s = constat && constat.solutions[rang - 1];
  if (!s || empreinteQuestion(constat, s) !== c.donnees.empreinte) return { motif: QUESTION_CHANGEE(), perime: true };
  const compta = preparer(constat, s, { saisie: { motif }, ajd, garde: questions.garde });
  const entieres = compta.mouvements.every((m) => !m.vu.length);
  const ecrites = compta.fiches.filter((f) => f.valeurs && Object.keys(f.valeurs).length);
  const defaire = !entieres ? null : {
    ...(compta.mouvements.length ? { rouvrir: compta.mouvements.map((m) => m.id) } : {}),
    ...(ecrites.length ? { compta: { mouvements: [], reponses: [], fiches: ecrites.map((f) => ({ cle: f.cle, vu: { ...f.vu, ...Object.fromEntries(Object.entries(f.valeurs).filter(([k]) => k in f.vu)) }, valeurs: Object.fromEntries(Object.keys(f.valeurs).map((k) => [k, f.vu[k] ?? null])) })) } } : {}),
    ...(compta.reponses.length ? { redemander: compta.reponses.map(({ entite_id, cle, reponse, empreinte, jusqua }) => ({ entite_id, cle, reponse, empreinte, jusqua })) } : {}),
  };
  return { geste: { compta }, defaire };
}

// ---- Après -------------------------------------------------------------------------------------------------------------------------------------
// Sous une carte validée : Annuler, ou l'écran quand l'annulation se fait là-bas ; « Annulée » une fois défaite.
export function suiteArgent(c, { defaire }) {
  const r = c.resultat;
  const ecran = lienEcran(c.donnees.ecran);
  const lien = ecran ? h("a", { class: "bouton secondaire", href: ecran }, tr("Ouvrir l'écran")) : null;
  if (!r) return lien ? h("div", { class: "actions gauche agent-suite" }, lien) : null;
  if (r.defait_le) return h("div", { class: "actions gauche agent-suite" }, h("p", { class: "argent-defait" }, tr("Annulée le {date} : la fiche est revenue comme avant.", { date: formatDate(String(r.defait_le).slice(0, 10)) })), lien);
  return h("div", { class: "actions gauche agent-suite" }, r.defaire ? h("button", { class: "secondaire", type: "button", onclick: (e) => defaire(e.currentTarget) }, tr("Annuler l'écriture")) : null, lien, r.defaire ? null : h("p", { class: "aide" }, tr("Pour revenir en arrière, passez par l'écran.")));
}
