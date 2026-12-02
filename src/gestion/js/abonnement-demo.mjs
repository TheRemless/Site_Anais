// Abonnements en démonstration (lot V6) : mêmes réponses et mêmes refus que les fonctions des migrations 250 à 253, sur des agences inventées
// rangées à part (data.abonnements_demo). L'organisation de la démonstration tient la place de l'organisation éditrice : hors cycle, jamais
// dans la liste. Chargé à la demande, par l'écran de l'éditeur et par les pages de l'agence.
// Pour montrer un état à l'agence des prospects : ?demo=agence&abonnement=essai (ou impaye, lecture_seule, suspendu).
// Pour mesurer une longue liste : ?demo&agences=500.
import { PASSAGES, peutEcrire, estOuverte, listerAgences, ajouterJours, joursEntre } from "./abonnement-calc.mjs";
import { tr } from "./i18n.mjs";

const NOMS = ["Alizé Voyages", "Bora Trips", "Cabo Azul Tours", "Dunes et Sentiers", "Elba Boat Days", "Fjord Escapes", "Green Delta Travel", "Horizon Sud", "Isla Verde Excursions", "Jade Coast Tours", "Kestrel Walks", "Lagune Bleue", "Monte Rosa Guides", "Nordlys Reiser"];
const FUSEAUX = ["Europe/Lisbon", "Asia/Singapore", "Europe/Athens", "Atlantic/Canary"];
const MODELES = [
  { statut: "essai", fin: 6, usage: 0, pct: 12 },
  { statut: "actif", fin: 19, usage: 0, pct: 46, wa: "actif" },
  { statut: "actif", fin: 4, usage: 1, pct: 83, wa: "actif" },
  { statut: "impaye", fin: 11, usage: 2, pct: 30, wa: "actif" },
  { statut: "essai", fin: 22, usage: null, pct: 0 },
  { statut: "actif", fin: 27, usage: 17, pct: 5 },
  { statut: "lecture_seule", fin: null, usage: 9, pct: 0 },
  { statut: "actif", fin: 12, usage: 0, pct: 61, wa: "erreur" },
  { statut: "suspendu", fin: null, usage: 40, pct: 0 },
  { statut: "actif", fin: null, usage: 3, pct: 22 },
  { statut: "actif", fin: 16, usage: 5, pct: 0, depart: 25 },
];
const heure = (jour, h = 9) => `${jour}T${String(h).padStart(2, "0")}:12:00.000Z`;

export function agencesInventees(n, jour) {
  return Array.from({ length: n }, (_, i) => {
    const m = MODELES[i % MODELES.length];
    const nom = i < NOMS.length ? NOMS[i] : `${NOMS[i % NOMS.length]} ${Math.floor(i / NOMS.length) + 1}`;
    const domaine = nom.toLowerCase().normalize("NFD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    const cree = ajouterJours(jour, -(20 + ((i * 37) % 400)));
    const usage = m.usage === null ? null : heure(ajouterJours(jour, -m.usage), 8 + (i % 9));
    const a = {
      id: `demo-cliente-${i + 1}`, nom, statut: m.statut, cree_le: heure(cree), fuseau: FUSEAUX[i % FUSEAUX.length], usage_le: usage, connexion_le: usage, comptes: 1 + (i % 6), entreprises: 1 + (i % 3 === 0 ? 1 : 0),
      ia_plafond: 20, ia_cout: (20 * m.pct) / 100, whatsapp: m.wa ? `+35190${String(1000000 + i * 7)}` : null, whatsapp_statut: m.wa || null, options: m.wa ? ["assistant", "whatsapp"] : ["assistant"], admin_email: `direction@${domaine}.example`,
      abonnement: { essai_debut: cree, essai_fin: m.statut === "essai" ? ajouterJours(jour, m.fin) : ajouterJours(cree, 30), formule: null, montant: null, devise: null, periode: "mois", prochaine_echeance: m.statut === "actif" && m.fin !== null ? ajouterJours(jour, m.fin) : m.statut === "impaye" ? ajouterJours(jour, m.fin - 28) : null, grace_jours: null, grace_fin: m.statut === "impaye" ? ajouterJours(jour, m.fin) : null, statut_avant: m.statut === "suspendu" ? "actif" : null },
      historique: [], encaissements: [], effacable_le: m.depart ? heure(ajouterJours(jour, m.depart)) : null,
    };
    const note = (le, avant, apres, auto, motif = null) => a.historique.unshift({ id: a.historique.length + 1, le: heure(le, 7), genre: "statut", avant, apres, auto, par_nom: auto ? null : "Éditeur du logiciel", motif, details: {} });
    if (m.statut !== "essai") note(ajouterJours(cree, 12), "essai", "actif", false);
    if (m.statut === "impaye") note(ajouterJours(jour, m.fin - 27), "actif", "impaye", true);
    if (m.statut === "lecture_seule") (note(ajouterJours(jour, -38), "actif", "impaye", true), note(ajouterJours(jour, -9), "impaye", "lecture_seule", true));
    if (m.statut === "suspendu") note(ajouterJours(jour, -30), "actif", "suspendu", false, "Sans réponse depuis deux mois");
    return a;
  });
}

// donnees() et utilisateur() : relus à chaque appel (la démonstration se remet à zéro et change de compte). orgEditrice : l'organisation de la
// démonstration. agence : la démo des prospects. parametres : ceux de l'adresse.
export function abonnementDemo({ donnees, utilisateur, orgEditrice, jour, sauve, agence, parametres }) {
  const lu = () => {
    const data = donnees();
    data.abonnements_demo = data.abonnements_demo || { defauts: { essai_jours: 30, grace_jours: 28 }, agences: null };
    return { data, D: data.abonnements_demo };
  };
  const voulu = Math.min(Math.max(Number(parametres.get("agences")) || 14, 1), 1000);
  const editeur = () => {
    if (!utilisateur().plateforme) throw new Error(tr("Réservé à l'éditeur du logiciel"));
  };
  // Les agences : celles inventées, plus les organisations créées dans cette démonstration par « Nouveau client ».
  function agences() {
    const { data, D } = lu();
    if (!D.agences || (parametres.has("agences") && D.agences.length !== voulu)) D.agences = agencesInventees(voulu, jour());
    const neuves = data.organisations.filter((o) => o.id !== orgEditrice && !D.agences.some((a) => a.id === o.id));
    for (const o of neuves) {
      const profils = data.profils.filter((p) => p.organisation_id === o.id);
      const cree = String(o.created_at || jour()).slice(0, 10);
      D.agences.push({ id: o.id, nom: o.nom, statut: o.statut || "essai", cree_le: heure(cree), fuseau: o.fuseau, usage_le: null, connexion_le: null, comptes: profils.length, entreprises: 0, ia_plafond: null, ia_cout: 0, whatsapp: null, whatsapp_statut: null, options: o.options || [], admin_email: (profils.find((p) => p.super_admin) || {}).email || null, abonnement: { essai_debut: cree, essai_fin: ajouterJours(cree, D.defauts.essai_jours), formule: null, montant: null, devise: null, periode: "mois", prochaine_echeance: null, grace_jours: null, grace_fin: null, statut_avant: null }, historique: [], encaissements: [] });
    }
    return D.agences;
  }
  function ligne(a) {
    const b = a.abonnement;
    const utile = { essai: b.essai_fin, actif: b.prochaine_echeance, impaye: b.grace_fin }[a.statut] || null;
    const pct = a.ia_plafond > 0 ? Math.floor((a.ia_cout / a.ia_plafond) * 100) : null;
    const reste = joursEntre(jour(), utile);
    const vivante = peutEcrire(a.statut);
    const alertes = [
      a.statut === "essai" && reste !== null && reste >= 0 && reste <= 7 && "essai_fin", a.statut === "impaye" && "impaye", a.statut === "actif" && reste !== null && reste >= 0 && reste <= 7 && "echeance", reste !== null && reste < 0 && "en_retard", a.statut === "actif" && !utile && "sans_echeance", a.effacable_le && "fermeture",
      pct !== null && pct >= 80 && "quota", a.options.includes("assistant") && a.ia_plafond === null && "quota_non_regle", a.options.includes("whatsapp") && !["actif", "en_synchro"].includes(a.whatsapp_statut) && "whatsapp",
      vivante && !a.connexion_le && joursEntre(a.cree_le, jour()) > 2 && "jamais_connectee", vivante && a.usage_le && joursEntre(a.usage_le, jour()) > 14 && "inactive",
    ].filter(Boolean);
    const { abonnement, historique, encaissements, fuseau, ...reste_ } = a;
    return { ...reste_, jour: jour(), formule: b.formule, montant: b.montant, devise: b.devise, periode: b.periode, date_utile: utile, ia_pct: pct, alertes };
  }
  const trouver = (id) => {
    if (id === orgEditrice) throw new Error(tr("L'organisation éditrice est hors du cycle d'abonnement."));
    const a = agences().find((x) => x.id === id);
    if (!a) throw new Error(tr("Agence introuvable"));
    return a;
  };
  const noter = (a, genre, champs) => a.historique.unshift({ id: a.historique.length + 1, le: new Date().toISOString(), genre, avant: null, apres: null, auto: false, par_nom: utilisateur().nom || utilisateur().email, motif: null, details: {}, ...champs });
  const garder = (a) => {
    const o = donnees().organisations.find((x) => x.id === a.id);
    if (o) o.statut = a.statut;
    sauve();
    return a.statut;
  };
  // Comme abonnement_echeance() (migration 252) : le dernier encaissement valable noté après la dernière date posée à la main, sinon cette date.
  const depart = (b) => void ("echeance_reglee" in b || Object.assign(b, { echeance_reglee: b.prochaine_echeance ?? null, regle_rang: 0 }));
  const regler = (b) => void Object.assign(b, { echeance_reglee: b.prochaine_echeance ?? null, regle_rang: b.rang || 0 });
  const recalculer = ({ abonnement: b, encaissements }) => {
    const dernier = encaissements.filter((e) => !e.annule_le && e.echeance && e.rang > b.regle_rang).sort((x, y) => y.rang - x.rang)[0];
    b.prochaine_echeance = dernier ? dernier.echeance : b.echeance_reglee;
  };
  function passer(a, vers, motif = null) {
    if (a.statut === vers) return a.statut;
    if (!PASSAGES[a.statut].includes(vers)) throw new Error(tr("Passage de statut refusé"));
    const b = a.abonnement, j = jour(), { D } = lu(), grace = b.grace_jours ?? D.defauts.grace_jours;
    if (vers === "actif" && b.prochaine_echeance && b.prochaine_echeance < j) throw new Error(tr("La prochaine échéance est passée : notez l'encaissement ou choisissez une nouvelle échéance."));
    if (vers === "essai" && !(b.essai_fin >= j)) b.essai_fin = ajouterJours(j, D.defauts.essai_jours);
    if (vers === "impaye" && !(b.grace_fin >= j)) b.grace_fin = [ajouterJours(b.prochaine_echeance || j, grace), ajouterJours(j, Math.min(grace, 7))].sort().pop();
    if (["essai", "actif"].includes(vers)) b.grace_fin = null;
    if (["essai", "actif", "impaye", "lecture_seule"].includes(a.statut)) b.statut_avant = a.statut;
    noter(a, "statut", { avant: a.statut, apres: vers, motif: String(motif || "").trim() || null });
    a.statut = vers;
    return vers;
  }
  // L'état montré à l'agence des prospects, posé par l'adresse ; sans paramètre, un abonnement actif sans échéance proche.
  const forme = agence ? parametres.get("abonnement") : null;
  const etatMontre = { essai: { essai_fin: 3 }, impaye: { grace_fin: 12 }, lecture_seule: {}, suspendu: {} }[forme] ? forme : null;
  function monAbonnement() {
    const { data, D } = lu();
    const u = utilisateur();
    const j = jour();
    if (u.organisation_id === orgEditrice && !agence) return { hors_cycle: true };
    const a = agence ? null : agences().find((x) => x.id === u.organisation_id);
    if (!a && !agence) return null;
    const statut = agence ? etatMontre || "actif" : a.statut;
    const b = agence ? { essai_fin: statut === "essai" ? ajouterJours(j, 3) : null, grace_fin: statut === "impaye" ? ajouterJours(j, 12) : null, prochaine_echeance: statut === "actif" ? ajouterJours(j, 21) : statut === "essai" ? null : ajouterJours(j, -16), formule: null, montant: null, devise: null, periode: "mois" } : a.abonnement;
    const base = { hors_cycle: false, organisation: (data.organisations.find((o) => o.id === u.organisation_id) || {}).nom || "", statut, ecrit: peutEcrire(statut), ouverte: estOuverte(statut), jour: j, essai_fin: b.essai_fin, grace_fin: b.grace_fin, contact: data.plateforme_reglages.contact_options || (agence ? { libelle: "", lien: "mailto:support@example.com" } : null), administre: !!u.super_admin };
    if (!u.super_admin || !base.ouverte) return base;
    return { ...base, formule: b.formule, montant: b.montant, devise: b.devise, periode: b.periode, prochaine_echeance: b.prochaine_echeance, grace_jours: b.grace_jours ?? D.defauts.grace_jours, options: (data.organisations.find((o) => o.id === u.organisation_id) || {}).options || [], encaissements: a ? a.encaissements.filter((e) => !e.annule_le) : [], historique: a ? a.historique.filter((h) => ["statut", "essai", "grace"].includes(h.genre)).map((h) => ({ le: h.le, genre: h.genre, avant: h.avant, apres: h.apres || (h.details || {}).apres })) : [] };
  }
  const copie = (x) => structuredClone(x);
  return {
    monAbonnement: async () => copie(monAbonnement()),
    editeurAgences: async (p) => (editeur(), copie(listerAgences(agences().map(ligne), p))),
    editeurAgence: async (id) => {
      editeur();
      const a = trouver(id);
      return copie({ ...ligne(a), abonnement: a.abonnement, defauts: lu().D.defauts, encaissements: a.encaissements, historique: a.historique });
    },
    editeurChangerStatut: async (id, vers, motif, date) => {
      editeur();
      const a = trouver(id), b = a.abonnement;
      if (date && date < jour()) throw new Error(tr("Choisissez une date à partir d'aujourd'hui, dans les trois ans."));
      const cle = { essai: "essai_fin", actif: "prochaine_echeance", impaye: "grace_fin" }[vers];
      if (a.statut === vers) {
        if (!date || vers === "actif" || b[cle] === date) return a.statut;
        noter(a, vers === "essai" ? "essai" : "grace", { motif: motif || null, details: { avant: b[cle], apres: date } });
        b[cle] = date;
      } else {
        if (date && cle) b[cle] = date;
        if (date && vers === "actif") regler(b);
        passer(a, vers, motif);
      }
      return garder(a);
    },
    editeurRetablir: async (id, motif) => {
      editeur();
      const a = trouver(id), b = a.abonnement, j = jour();
      if (a.statut !== "suspendu") throw new Error(tr("Passage de statut refusé"));
      passer(a, b.statut_avant === "essai" && b.essai_fin >= j ? "essai" : b.statut_avant === "actif" && (!b.prochaine_echeance || b.prochaine_echeance >= j) ? "actif" : b.statut_avant === "actif" || (b.statut_avant === "impaye" && b.grace_fin >= j) ? "impaye" : "lecture_seule", motif);
      return garder(a);
    },
    editeurReglerAbonnement: async (id, reglage) => {
      editeur();
      const a = trouver(id), b = a.abonnement;
      const propre = Object.fromEntries(Object.entries(reglage).map(([k, v]) => [k, v === "" || v === undefined ? null : v]));
      if ((propre.montant ?? b.montant) !== null && !("devise" in propre ? propre.devise : b.devise)) throw new Error(tr("Choisissez la devise du montant."));
      const ecart = Object.fromEntries(Object.entries(propre).filter(([k, v]) => (b[k] ?? null) !== v).map(([k, v]) => [k, { avant: b[k] ?? null, apres: v }]));
      if (Object.keys(ecart).length) (Object.assign(b, propre), ecart.prochaine_echeance && regler(b), noter(a, "reglage", { details: ecart }), sauve());
      return copie(b);
    },
    editeurAbonnementDefauts: async (p = null) => {
      editeur();
      const { D } = lu();
      if (p) {
        if (!(p.essai_jours >= 1 && p.essai_jours <= 365 && p.grace_jours >= 0 && p.grace_jours <= 120)) throw new Error(tr("Essai : de 1 à 365 jours. Délai de grâce : de 0 à 120 jours."));
        D.defauts = { essai_jours: p.essai_jours, grace_jours: p.grace_jours };
        sauve();
      }
      return copie(D.defauts);
    },
    editeurNoterEncaissement: async (orgId, id, e) => {
      editeur();
      const a = trouver(orgId), b = a.abonnement;
      if (a.encaissements.some((x) => x.id === id)) return a.statut;
      if (e.montant < 0 && e.echeance) throw new Error(tr("Un remboursement ne change pas l'échéance : videz-la."));
      depart(b);
      a.encaissements.unshift({ id, ...e, rang: (b.rang = (b.rang || 0) + 1), cree_le: new Date().toISOString(), cree_par_nom: utilisateur().nom, annule_le: null, annule_motif: null });
      noter(a, "encaissement", { details: { id, montant: e.montant, devise: e.devise, echeance: e.echeance } });
      if (e.echeance) {
        recalculer(a);
        if (e.echeance >= jour() && ["essai", "impaye", "lecture_seule"].includes(a.statut)) passer(a, "actif");
      }
      return garder(a);
    },
    editeurAnnulerEncaissement: async (id, motif) => {
      editeur();
      const a = agences().find((x) => x.encaissements.some((e) => e.id === id));
      if (!a) throw new Error(tr("Encaissement introuvable"));
      const e = a.encaissements.find((x) => x.id === id);
      if (e.annule_le) return a.abonnement.prochaine_echeance;
      if (!String(motif || "").trim()) throw new Error(tr("Dites pourquoi cet encaissement est annulé."));
      Object.assign(e, { annule_le: new Date().toISOString(), annule_motif: motif.trim(), annule_par_nom: utilisateur().nom });
      recalculer(a);
      noter(a, "encaissement_annule", { motif: motif.trim(), details: { id, montant: e.montant, devise: e.devise, echeance: a.abonnement.prochaine_echeance } });
      sauve();
      return a.abonnement.prochaine_echeance;
    },
    // Comme les déclencheurs de la migration 251. La démonstration l'appelle dans ses quatre écritures génériques ; la base ferme chaque table.
    verrouAbonnement() {
      const A = monAbonnement();
      if (A && A.hors_cycle === false && !A.ecrit) throw new Error(tr("Outil en lecture seule : rien n'a été enregistré. L'abonnement de l'agence est à régler."));
    },
    abonnementFerme: () => ((A) => !!A && A.hors_cycle === false && !A.ouverte)(monAbonnement()),
    // Les options d'une agence inventée : le reste de la démonstration ne la connaît pas.
    optionInventee(id, option, active) {
      editeur();
      const a = agences().find((x) => x.id === id);
      if (!a || donnees().organisations.some((o) => o.id === id)) return null;
      a.options = active ? [...new Set([...a.options, option])].sort() : a.options.filter((x) => x !== option);
      sauve();
      return [...a.options];
    },
  };
}
