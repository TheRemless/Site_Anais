// Agences clientes (lot V6) : l'écran de l'éditeur du logiciel, lui seul. La liste (statut, échéance, dernier usage, quota d'IA, numéro
// WhatsApp, à surveiller) et la fiche d'une agence (gestes, formule, encaissements, historique). Filtre, tri et page se font en base
// (editeur_agences, migration 253) : l'écran ne dessine que 50 lignes. La base refuse tout autre compte ; l'écran le dit aussi.
// Les réglages existants de l'éditeur (options, quotas d'IA) sont montés ici tels quels, dans leur onglet.
import { etat, entiteActive } from "../etat.mjs";
import { h, vider, champ, confirmer, modal, toast, icone, squelette, saisie } from "../ui.mjs";
import { tr, N_, pluriel } from "../i18n.mjs";
import { formatDate } from "../calc.mjs";
import { uid } from "../defauts.mjs";
import { MODULES } from "../modules.mjs";
import { STATUTS, ALERTES, TRIS, PAR_PAGE, gestesDe, dateProposee, echeanceSuivante, encaissementDepuisFormulaire, ecartEncaissement, echeanceInchangee, joursEntre, depuis, statutDe } from "../abonnement-calc.mjs";
import { feuilleAbonnement } from "./bandeau-abonnement.mjs";
import { etiquetteStatut, montantPeriode, argent } from "./abonnement.mjs";

// Gardés d'une visite à l'autre : revenir d'une fiche retrouve la même liste, à la même page.
const E = { onglet: "agences", recherche: "", statut: "", alerte: "", tri: "nom", sens: "asc", page: 0 };
const ONGLETS = [["agences", N_("Agences")], ["options", N_("Options et quotas d'IA")], ["durees", N_("Durées par défaut")]];
const MOTS_JOURS = (n) => (n === 0 ? tr("aujourd'hui") : n === 1 ? tr("demain") : n < 0 ? pluriel(-n, N_("dépassée de {n} jour"), N_("dépassée de {n} jours")) : tr("dans {n} jours", { n }));
const usage = (iso) => ((d) => tr(d.cle, { n: d.n }))(depuis(iso));
// Le jour et l'heure de qui regarde, tous les deux : la date d'un instant lue en UTC serait parfois celle de la veille.
const jourDe = (d) => `${[d.getDate(), d.getMonth() + 1].map((n) => String(n).padStart(2, "0")).join("/")}/${d.getFullYear()}`;
const dateHeure = (iso) => ((d) => `${jourDe(d)} ${d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`)(new Date(iso));
// La fermeture demandée par l'agence (migration 249) vit à côté du statut : elle ne ferme rien avant l'effacement.
const depart = (l) => tr("Fermeture demandée, effaçable le {date}", { date: jourDe(new Date(l.effacable_le)) });

export async function vueEditeurAgences(id) {
  feuilleAbonnement();
  if (!(etat.moi && etat.moi.plateforme)) return h("div", { "data-titre": tr("Agences clientes") }, h("div", { class: "entete" }, h("h1", null, tr("Agences clientes"))), h("p", null, tr("Cet écran est réservé à l'éditeur du logiciel.")));
  const page = h("div", { class: "agences" });
  // Cet écran relit lui-même ses données : la relecture de chaque minute ne le redessine pas.
  page.actualiser = () => true;
  await (id ? dessinerFiche(page, id) : dessinerListe(page));
  return page;
}

// ---- La liste --------------------------------------------------------------------------------------------------------------------------------
async function dessinerListe(page) {
  page.dataset.titre = tr("Agences clientes");
  const corps = h("div", { class: "agences-corps" });
  const barre = h("div", { class: "onglets", role: "group", "aria-label": tr("Agences clientes") });
  const ouvrir = async (onglet) => {
    E.onglet = onglet;
    for (const b of barre.children) b.setAttribute("aria-pressed", String(b.dataset.onglet === onglet));
    vider(corps);
    if (onglet === "options") corps.append((await import("./options-organisation.mjs")).sectionOptionsEditeur() || "");
    else if (onglet === "durees") await durees(corps);
    else await agences(corps);
  };
  barre.append(...ONGLETS.map(([cle, nom]) => h("button", { type: "button", "data-onglet": cle, "aria-pressed": "false", onclick: () => ouvrir(cle) }, tr(nom))));
  // Sans coque (éditeur sans entreprise à lui), le menu n'est pas là pour revenir.
  if (!entiteActive()) page.append(h("a", { class: "agences-retour", href: "#/" }, icone("retour", 18), tr("Accueil de l'éditeur")));
  page.append(
    h(
      "div",
      { class: "entete" },
      h("h1", null, tr("Agences clientes")),
      h("div", { class: "entete-actions" }, h("a", { class: "bouton secondaire", href: "#/demandes-essai" }, tr("Demandes d'essai")), h("button", { class: "principal", type: "button", onclick: async () => (await import("./admin.mjs")).nouveauClientModal(() => ouvrir("agences")) }, tr("Nouvelle agence")))
    ),
    barre,
    corps
  );
  await ouvrir(E.onglet);
}

async function agences(corps) {
  const resultat = h("div", { class: "agences-resultat", "aria-live": "polite" });
  const recherche = saisie(h("input", { id: "agences-recherche", type: "search", autocomplete: "off", placeholder: tr("Nom, adresse ou numéro"), value: E.recherche }), "recherche");
  const alerte = h("select", { id: "agences-alerte" }, h("option", { value: "" }, tr("Toutes")), h("option", { value: "toutes" }, tr("À surveiller")), Object.entries(ALERTES).map(([k, v]) => h("option", { value: k }, tr(v))));
  alerte.value = E.alerte;
  const tri = h("select", { id: "agences-tri" }, TRIS.flatMap((t) => [h("option", { value: `${t.id}:${t.sens}` }, tr(t.nom)), h("option", { value: `${t.id}:${t.sens === "asc" ? "desc" : "asc"}` }, tr("{tri}, ordre inverse", { tri: tr(t.nom) }))]));
  const puces = h("div", { class: "puces", role: "group", "aria-label": tr("Statut") });
  corps.append(h("div", { class: "agences-filtres" }, champ(tr("Chercher une agence"), recherche), champ(tr("Situation"), alerte), champ(tr("Trier par"), tri)), puces, resultat);

  let demande = 0;
  async function charger({ revenir = false } = {}) {
    const moi = ++demande;
    tri.value = `${E.tri}:${E.sens}`;
    if (!resultat.childElementCount) resultat.append(squelette(6, { cartes: false }));
    resultat.setAttribute("aria-busy", "true");
    let r;
    try {
      r = await etat.store.editeurAgences({ recherche: E.recherche, statuts: E.statut ? [E.statut] : null, alerte: E.alerte || null, tri: E.tri, sens: E.sens, limite: PAR_PAGE, decalage: E.page * PAR_PAGE });
    } catch (err) {
      if (moi !== demande) return;
      resultat.removeAttribute("aria-busy");
      return void vider(resultat).append(h("p", { class: "erreur-form", role: "alert" }, tr("Liste illisible : {message}", { message: err.message })), h("button", { class: "secondaire", type: "button", onclick: () => charger() }, tr("Réessayer")));
    }
    // Une réponse plus lente que la frappe suivante est abandonnée.
    if (moi !== demande) return;
    resultat.removeAttribute("aria-busy");
    if (r === null) return void vider(resultat).append(h("p", { class: "aide" }, tr("La liste des agences s'installe avec les mises à jour 250 à 253 de la base.")));
    // Une page qui n'existe plus (filtre, agence partie) : la dernière.
    if (!r.lignes.length && r.total && E.page) return (E.page = Math.ceil(r.total / PAR_PAGE) - 1), charger();
    puces.replaceChildren(...[["", tr("Toutes"), r.agences], ...STATUTS.filter((s) => r.comptes[s.id]).map((s) => [s.id, tr(s.nom), r.comptes[s.id]])].map(([v, nom, n]) => h("button", { type: "button", class: "puce", "aria-pressed": String(v === E.statut), onclick: () => ((E.statut = v), (E.page = 0), charger()) }, nom, h("span", { class: "puce-nombre" }, n))));
    vider(resultat).append(...(r.lignes.length ? [tableau(r.lignes, (cle) => trier(cle)), pages(r.total, (p) => ((E.page = p), charger({ revenir: true })))] : [vide(r.agences)]));
    if (revenir) resultat.scrollIntoView({ block: "start" });
  }
  const trier = (cle) => {
    if (E.tri === cle) E.sens = E.sens === "asc" ? "desc" : "asc";
    else (E.tri = cle), (E.sens = TRIS.find((t) => t.id === cle).sens);
    E.page = 0;
    charger().then(() => { const b = resultat.querySelector(`[data-tri="${cle}"]`); if (b) b.focus(); });
  };
  let minuterie = null;
  recherche.addEventListener("input", () => (clearTimeout(minuterie), (minuterie = setTimeout(() => ((E.recherche = recherche.value.trim()), (E.page = 0), charger()), 200))));
  alerte.addEventListener("change", () => ((E.alerte = alerte.value), (E.page = 0), charger()));
  tri.addEventListener("change", () => (([E.tri, E.sens] = tri.value.split(":")), (E.page = 0), charger()));
  const vide = (n) => h("p", { class: "agences-vide" }, n ? tr("Aucune agence ne correspond. Élargissez la recherche ou choisissez « Toutes ».") : tr("Aucune agence cliente pour l'instant. « Nouvelle agence » ouvre son essai et prépare l'invitation de son administration."));
  await charger();
}

function tableau(lignes, trier) {
  const entete = (cle, nom, classe = "") => (cle ? h("th", { scope: "col", class: classe, "aria-sort": E.tri === cle ? (E.sens === "asc" ? "ascending" : "descending") : "none" }, h("button", { type: "button", class: "agences-tri", "data-tri": cle, onclick: () => trier(cle) }, nom, h("span", { class: "agences-fleche", "aria-hidden": "true" }, E.tri === cle ? (E.sens === "asc" ? "↑" : "↓") : ""))) : h("th", { scope: "col", class: classe }, nom));
  const cellule = (nom, classe, ...contenu) => h("td", { "data-label": nom, class: classe }, h("span", { class: "agences-valeur" }, ...contenu));
  return h(
    "div",
    { class: "tableau-defile", tabindex: "0", role: "region", "aria-label": tr("Agences clientes") },
    h(
      "table",
      { class: "tableau agences-table" },
      h("thead", null, h("tr", null, entete("nom", tr("Agence")), entete("statut", tr("Statut")), entete("echeance", tr("Échéance")), entete(null, tr("Formule")), entete("usage", tr("Dernier usage")), entete("quota", tr("Quota d'IA"), "num"), entete(null, tr("WhatsApp")), entete(null, tr("À surveiller")))),
      h(
        "tbody",
        null,
        lignes.map((l) =>
          h(
            "tr",
            null,
            h("td", { class: "agences-nom" }, h("a", { href: `#/agences/${l.id}` }, l.nom), h("span", { class: "sous-ligne" }, l.admin_email || tr("sans administration active"))),
            cellule(tr("Statut"), "", etiquetteStatut(l.statut), l.effacable_le ? h("span", { class: "sous-ligne" }, depart(l)) : null),
            cellule(tr("Échéance"), l.date_utile ? "" : "sans", l.date_utile ? [formatDate(l.date_utile), h("span", { class: "sous-ligne" }, MOTS_JOURS(joursEntre(l.jour, l.date_utile)))] : "—"),
            cellule(tr("Formule"), l.formule ? "" : "sans", l.formule || "—", l.montant !== null && l.montant !== undefined ? h("span", { class: "sous-ligne" }, montantPeriode(l)) : null),
            cellule(tr("Dernier usage"), "", usage(l.usage_le)),
            cellule(tr("Quota d'IA"), "num", l.ia_pct === null || l.ia_pct === undefined ? "—" : `${l.ia_pct} %`),
            cellule(tr("WhatsApp"), l.whatsapp ? "agences-numero" : "sans", l.whatsapp || "—"),
            h("td", { "data-label": tr("À surveiller"), class: l.alertes.length ? "agences-alertes" : "sans" }, l.alertes.length ? h("ul", null, l.alertes.map((a) => h("li", null, tr(ALERTES[a] || a)))) : "—")
          )
        )
      )
    )
  );
}

function pages(total, aller) {
  const debut = E.page * PAR_PAGE + 1, fin = Math.min(total, debut + PAR_PAGE - 1);
  const texte = h("span", null, total <= PAR_PAGE ? pluriel(total, N_("{n} agence"), N_("{n} agences")) : tr("{debut} à {fin} sur {total}", { debut, fin, total }));
  if (total <= PAR_PAGE) return h("p", { class: "agences-pages" }, texte);
  return h("nav", { class: "agences-pages", "aria-label": tr("Pages") }, h("button", { class: "secondaire", type: "button", disabled: E.page === 0, onclick: () => aller(E.page - 1) }, tr("Précédentes")), texte, h("button", { class: "secondaire", type: "button", disabled: fin >= total, onclick: () => aller(E.page + 1) }, tr("Suivantes")));
}

async function durees(corps) {
  const d = await etat.store.editeurAbonnementDefauts().catch((err) => ({ erreur: err.message }));
  if (d.erreur) return void corps.append(h("p", { class: "erreur-form", role: "alert" }, d.erreur));
  const essai = saisie(h("input", { id: "defaut-essai", type: "number", min: 1, max: 365, value: d.essai_jours }), "entier");
  const grace = saisie(h("input", { id: "defaut-grace", type: "number", min: 0, max: 120, value: d.grace_jours }), "entier");
  const bouton = h("button", { class: "principal", type: "submit" }, tr("Enregistrer"));
  corps.append(
    h(
      "form",
      { class: "agences-durees", onsubmit: (e) => (e.preventDefault(), agir(bouton, () => etat.store.editeurAbonnementDefauts({ essai_jours: Number(essai.value), grace_jours: Number(grace.value) }), tr("Durées enregistrées."))) },
      champ(tr("Durée d'un essai, en jours"), essai, tr("Pour les agences créées ensuite. Un essai en cours ne change pas : prolongez-le depuis la fiche de l'agence.")),
      champ(tr("Délai de grâce après une échéance, en jours"), grace, tr("Pendant ce délai, l'agence travaille normalement et voit un rappel daté. Ensuite, son outil passe en lecture seule.")),
      h("div", { class: "actions gauche" }, bouton)
    )
  );
}

// Un geste vers la base : bouton bloqué, message, puis la suite. Rend vrai si le geste a réussi. Une erreur s'écrit près du bouton quand le
// formulaire a sa ligne d'erreur, sinon en message.
async function agir(bouton, geste, fait, apres = null, erreur = null) {
  bouton.disabled = true;
  if (erreur) erreur.textContent = "";
  try {
    const r = await geste();
    toast(typeof fait === "function" ? fait(r) : fait);
    if (apres) await apres(r);
    return true;
  } catch (err) {
    const texte = tr("Rien n'a été enregistré : {message}", { message: tr(err.message) });
    if (erreur) erreur.textContent = texte;
    else toast(texte, true);
    return false;
  } finally {
    bouton.disabled = false;
  }
}

// ---- La fiche d'une agence ------------------------------------------------------------------------------------------------------------------------
async function dessinerFiche(page, id) {
  const retour = h("a", { class: "lien-retour agences-retour", href: "#/agences" }, icone("retour", 18), tr("Agences clientes"));
  let f;
  try {
    f = await etat.store.editeurAgence(id);
  } catch (err) {
    page.dataset.titre = tr("Agence introuvable");
    return void vider(page).append(retour, h("div", { class: "entete" }, h("h1", null, tr("Agence introuvable"))), h("p", null, err.message));
  }
  const b = f.abonnement || { periode: "mois" };
  const relire = () => dessinerFiche(page, id);
  page.dataset.titre = f.nom;
  const libelleDate = { essai: tr("Fin de l'essai"), actif: tr("Prochaine échéance"), impaye: tr("Lecture seule après le") }[f.statut];
  // Le statut et sa date sont juste à côté : les alertes qui les répètent ne servent que dans la liste.
  const alertes = f.alertes.filter((a) => !["impaye", "fermeture", "essai_fin", "echeance"].includes(a));
  const faits = (paires) => h("dl", { class: "abo-faits" }, paires.filter((x) => x && x[1] !== null && x[1] !== undefined && x[1] !== "").flatMap(([k, v]) => [h("dt", null, k), h("dd", null, v)]));
  vider(page).append(
    retour,
    h("div", { class: "entete" }, h("div", null, h("h1", null, f.nom), h("p", { class: "sous" }, f.admin_email ? h("a", { href: `mailto:${f.admin_email}` }, f.admin_email) : tr("sans administration active")))),
    h(
      "section",
      { class: "abo-etat" },
      h("p", { class: "abo-etat-titre" }, etiquetteStatut(f.statut), f.date_utile ? h("span", { class: "abo-etat-date" }, `${libelleDate} ${formatDate(f.date_utile)}, ${MOTS_JOURS(joursEntre(f.jour, f.date_utile))}`) : null),
      alertes.length ? h("ul", { class: "abo-alertes" }, alertes.map((a) => h("li", null, tr(ALERTES[a] || a)))) : null,
      h("div", { class: "actions gauche" }, ["essai", "actif", "impaye", "lecture_seule"].includes(f.statut) ? h("button", { type: "button", class: "principal", onclick: () => noterEncaissement(f, b, relire) }, tr("Noter un encaissement")) : null, gestesDe(f.statut).map((g) => h("button", { type: "button", class: g.danger ? "secondaire danger-texte" : "secondaire", onclick: () => ouvrirGeste(f, b, g, relire) }, tr(g.nom)))),
      f.effacable_le ? h("p", { class: "agences-depart" }, depart(f)) : null
    ),
    h(
      "div",
      { class: "agences-fiche" },
      h(
        "div",
        null,
        formulaireFormule(f, b, relire),
        encaissements(f, b, relire)
      ),
      h(
        "section",
        { class: "agences-usage" },
        h("h2", null, tr("Utilisation")),
        faits([
          [tr("Dernier usage"), f.usage_le ? `${usage(f.usage_le)}, ${dateHeure(f.usage_le)}` : tr("Jamais")],
          [tr("Cliente depuis"), formatDate(String(f.cree_le).slice(0, 10))],
          [tr("Comptes actifs"), String(f.comptes)],
          [tr("Entreprises"), String(f.entreprises)],
          [tr("Quota d'IA du mois"), f.ia_plafond === null || f.ia_plafond === undefined ? tr("À régler dans l'onglet Options et quotas d'IA") : tr("{pct} % de {plafond} $", { pct: f.ia_pct, plafond: Number(f.ia_plafond) })],
          [tr("Numéro WhatsApp"), f.whatsapp || (f.options.includes("whatsapp") ? tr("Pas encore connecté") : null)],
        ]),
        h("h3", null, tr("Options")),
        h("ul", { class: "agences-options" }, MODULES.filter((m) => m.option && m.option !== "ameliorations").map((m) => option(f, m, relire)))
      )
    ),
    historique(f)
  );
}

function option(f, m, relire) {
  const active = f.options.includes(m.option);
  const bouton = h("button", { type: "button", class: "secondaire", "aria-label": `${active ? tr("Retirer") : tr("Activer")} ${tr(m.nom)}` }, active ? tr("Retirer") : tr("Activer"));
  bouton.addEventListener("click", async () => {
    const question = active ? tr("Retirer « {option} » à {nom} ? L'écran disparaît chez elle en une minute. Ses données restent et reviennent si vous la réactivez.", { option: tr(m.nom), nom: f.nom }) : tr("Activer « {option} » pour {nom} ? L'équipe le voit en une minute.", { option: tr(m.nom), nom: f.nom });
    if (await confirmer(question, active ? tr("Retirer") : tr("Activer"), active)) agir(bouton, () => etat.store.reglerOptionOrganisation(f.id, m.option, !active), active ? tr("Option retirée.") : tr("Option activée."), relire);
  });
  return h("li", null, h("span", null, tr(m.nom), h("span", { class: active ? "tag cie agences-active" : "tag" }, active ? tr("Active") : tr("Inactive"))), bouton);
}

// Chaque geste dit son effet chez l'agence, demande sa date s'il en a une, et garde une note pour l'éditeur.
function ouvrirGeste(f, b, g, relire) {
  const date = g.date ? h("input", { id: "geste-date", type: "date", min: f.jour, required: true, value: dateProposee(g.id, { jour: f.jour, ...b }) || "" }) : null;
  const note = h("textarea", { id: "geste-note", rows: 2, maxlength: 500 });
  const erreur = h("p", { class: "erreur-form", role: "alert" });
  const bouton = h("button", { type: "submit", class: g.danger ? "danger" : "principal" }, tr(g.nom));
  const fermer = modal(
    tr("{geste} : {nom}", { geste: tr(g.nom), nom: f.nom }),
    h(
      "form",
      {
        class: "modal-corps",
        onsubmit: async (e) => {
          e.preventDefault();
          const ok = await agir(bouton, () => (g.vers ? etat.store.editeurChangerStatut(f.id, g.vers, note.value.trim(), date ? date.value : null) : etat.store.editeurRetablir(f.id, note.value.trim())), (r) => tr("{nom} : {statut}.", { nom: f.nom, statut: tr(statutDe(r).nom) }), relire, erreur);
          if (ok) fermer();
        },
      },
      h("p", null, tr(g.effet)),
      date ? champ(tr(g.date), date) : null,
      champ(tr("Note pour vous"), note, tr("Gardée dans l'historique. L'agence ne la voit jamais.")),
      erreur,
      h("div", { class: "actions" }, h("button", { type: "button", class: "secondaire", onclick: () => fermer() }, tr("Annuler")), bouton)
    )
  );
}

function formulaireFormule(f, b, relire) {
  const formule = h("input", { id: "abo-formule", type: "text", maxlength: 80, autocomplete: "off", value: b.formule || "" });
  const montant = saisie(h("input", { id: "abo-montant", type: "text", autocomplete: "off", value: b.montant ?? "" }), "montant");
  const devise = h("input", { id: "abo-devise", type: "text", maxlength: 3, autocomplete: "off", class: "agences-devise", value: b.devise || "" });
  const periode = h("select", { id: "abo-periode" }, h("option", { value: "mois" }, tr("Chaque mois")), h("option", { value: "an" }, tr("Chaque année")));
  periode.value = b.periode || "mois";
  const echeance = h("input", { id: "abo-echeance", type: "date", value: b.prochaine_echeance ? String(b.prochaine_echeance).slice(0, 10) : "" });
  const grace = saisie(h("input", { id: "abo-grace", type: "number", min: 0, max: 120, placeholder: String(f.defauts.grace_jours), value: b.grace_jours ?? "" }), "entier");
  const bouton = h("button", { class: "secondaire", type: "submit" }, tr("Enregistrer la formule"));
  const erreur = h("p", { class: "erreur-form", role: "alert" });
  return h(
    "form",
    {
      class: "agences-formule",
      onsubmit: (e) => {
        e.preventDefault();
        const n = montant.value.trim() ? Number(montant.value.replace(/[\s'’]/g, "").replace(",", ".")) : null;
        if (n !== null && !(n >= 0)) return void ((erreur.textContent = tr("Ce montant n'est pas un nombre.")), montant.focus());
        agir(bouton, () => etat.store.editeurReglerAbonnement(f.id, { formule: formule.value.trim() || null, montant: n, devise: devise.value.trim().toUpperCase() || null, periode: periode.value, prochaine_echeance: echeance.value || null, grace_jours: grace.value === "" ? null : Number(grace.value) }), tr("Formule enregistrée."), relire, erreur);
      },
    },
    h("h2", null, tr("Formule")),
    h("p", { class: "aide" }, tr("Rien n'est prérempli : l'agence ne voit que ce que vous écrivez ici.")),
    h(
      "div",
      { class: "agences-grille" },
      champ(tr("Nom de la formule"), formule),
      champ(tr("Facturée"), periode),
      champ(tr("Montant"), montant),
      champ(tr("Devise"), devise),
      champ(tr("Prochaine échéance"), echeance, tr("Vide : aucune échéance, l'agence ne passe jamais en impayé.")),
      champ(tr("Délai de grâce, en jours"), grace, tr("Vide : {n} jours, la durée par défaut.", { n: f.defauts.grace_jours }))
    ),
    erreur,
    h("div", { class: "actions gauche" }, bouton)
  );
}

function encaissements(f, b, relire) {
  const liste = f.encaissements || [];
  return h(
    "section",
    null,
    h("h2", null, tr("Encaissements")),
    liste.length
      ? h(
          "table",
          { class: "tableau simple abo-reglements" },
          h("thead", null, h("tr", null, h("th", { scope: "col" }, tr("Reçu le")), h("th", { scope: "col", class: "num" }, tr("Montant")), h("th", { scope: "col" }, tr("Moyen")), h("th", { scope: "col" }, tr("Échéance suivante")), h("th", { scope: "col" }, h("span", { class: "visuellement-cache" }, tr("Geste"))))),
          h(
            "tbody",
            null,
            liste.map((e) =>
              h(
                "tr",
                { class: e.annule_le ? "abo-annule" : null },
                h("td", { "data-label": tr("Reçu le") }, formatDate(String(e.recu_le).slice(0, 10))),
                h("td", { class: "num", "data-label": tr("Montant") }, argent(e.montant, e.devise)),
                h("td", { "data-label": tr("Moyen") }, [e.moyen, e.reference].filter(Boolean).join(", ")),
                h("td", { "data-label": tr("Échéance suivante") }, e.annule_le ? tr("Annulé : {motif}", { motif: e.annule_motif }) : e.echeance ? formatDate(String(e.echeance).slice(0, 10)) : tr("Inchangée")),
                h("td", { class: "action-cellule" }, e.annule_le ? "" : h("button", { type: "button", class: "lien", onclick: () => annulerEncaissement(f, e, relire) }, tr("Annuler")))
              )
            )
          )
        )
      : h("p", { class: "aide" }, tr("Aucun encaissement noté."))
  );
}

function noterEncaissement(f, b, relire) {
  // L'identifiant naît avec la fenêtre : un double clic ou un renvoi après une coupure ne note jamais deux fois.
  const id = uid();
  const base = b.prochaine_echeance && joursEntre(f.jour, b.prochaine_echeance) > -32 ? String(b.prochaine_echeance).slice(0, 10) : f.jour;
  const champs = {
    recu_le: h("input", { id: "enc-date", type: "date", max: f.jour, value: f.jour }),
    montant: saisie(h("input", { id: "enc-montant", type: "text", autocomplete: "off", value: b.montant ?? "" }), "montant"),
    devise: h("input", { id: "enc-devise", type: "text", maxlength: 3, autocomplete: "off", class: "agences-devise", value: b.devise || "" }),
    moyen: h("input", { id: "enc-moyen", type: "text", maxlength: 60, autocomplete: "off", list: "enc-moyens" }),
    reference: h("input", { id: "enc-reference", type: "text", maxlength: 120, autocomplete: "off" }),
    echeance: h("input", { id: "enc-echeance", type: "date", min: f.jour, value: echeanceSuivante(base, b.periode) || "" }),
  };
  // Un montant négatif est un remboursement : l'échéance se vide, et revient si le montant redevient positif.
  let gardee = "";
  champs.montant.addEventListener("input", () => {
    const rembourse = /^\s*[-−]/.test(champs.montant.value);
    if (rembourse && !champs.echeance.disabled) (gardee = champs.echeance.value), (champs.echeance.value = "");
    if (!rembourse && champs.echeance.disabled) champs.echeance.value = gardee;
    champs.echeance.disabled = rembourse;
  });
  const erreur = h("p", { class: "erreur-form", role: "alert" });
  const bouton = h("button", { type: "submit", class: "principal" }, tr("Noter l'encaissement"));
  // Un règlement qui contredit la formule se note quand même, après un second appui qui porte sur les mêmes valeurs.
  let confirme = null;
  const rouvre = ["essai", "impaye", "lecture_seule"].includes(f.statut);
  const fermer = modal(
    tr("Encaissement de {nom}", { nom: f.nom }),
    h(
      "form",
      {
        class: "modal-corps",
        novalidate: true,
        onsubmit: async (e) => {
          e.preventDefault();
          const r = encaissementDepuisFormulaire(Object.fromEntries(Object.entries(champs).map(([k, v]) => [k, v.value])), f.jour);
          erreur.textContent = r.erreur ? tr(r.erreur) : "";
          bouton.textContent = tr("Noter l'encaissement");
          if (r.erreur) return void champs[r.champ].focus();
          const ecart = ecartEncaissement(r.valeurs, b, base), cle = JSON.stringify(r.valeurs);
          if (ecart && confirme !== cle) {
            confirme = cle;
            const v = ecart.valeurs;
            erreur.textContent = tr(ecart.cle, v.du ? { du: argent(v.du, r.valeurs.devise), montant: argent(v.montant, r.valeurs.devise) } : v);
            bouton.textContent = tr("Noter quand même");
            return;
          }
          if (await agir(bouton, () => etat.store.editeurNoterEncaissement(f.id, id, r.valeurs), (s) => (s !== f.statut ? tr("Encaissement noté. {nom} est maintenant en abonnement actif.", { nom: f.nom }) : echeanceInchangee(r.valeurs, b) ? tr("Encaissement noté, échéance inchangée : {date}.", { date: formatDate(String(b.prochaine_echeance).slice(0, 10)) }) : tr("Encaissement noté.")), relire, erreur)) fermer();
        },
      },
      h("div", { class: "agences-grille" }, champ(tr("Reçu le"), champs.recu_le), champ(tr("Moyen"), champs.moyen), champ(tr("Montant reçu"), champs.montant), champ(tr("Devise"), champs.devise), champ(tr("Référence"), champs.reference), champ(tr("Échéance suivante"), champs.echeance)),
      h("datalist", { id: "enc-moyens" }, [tr("Virement"), tr("Carte"), tr("Espèces")].map((v) => h("option", { value: v }))),
      Number(b.montant) > 0 ? h("p", { class: "aide" }, tr("Formule de l'agence : {montant}.", { montant: `${argent(b.montant, b.devise)} ${b.periode === "an" ? tr("par an") : tr("par mois")}` })) : null,
      h("p", { class: "aide" }, rouvre ? tr("Avec une échéance à venir, l'agence passe en abonnement actif et tout se rouvre chez elle.") : f.statut === "suspendu" ? tr("L'agence reste suspendue : « Rétablir l'accès » la rouvre.") : tr("L'échéance la plus tardive compte. Pour l'avancer, changez la date dans la formule.")),
      h("p", { class: "aide" }, tr("Règlement partiel : videz l'échéance suivante, elle ne bougera pas. Un remboursement ne la change jamais.")),
      erreur,
      h("div", { class: "actions" }, h("button", { type: "button", class: "secondaire", onclick: () => fermer() }, tr("Annuler")), bouton)
    )
  );
}

function annulerEncaissement(f, e, relire) {
  const motif = h("input", { id: "enc-motif", type: "text", maxlength: 300, required: true, autocomplete: "off" });
  const erreur = h("p", { class: "erreur-form", role: "alert" });
  const bouton = h("button", { type: "submit", class: "danger" }, tr("Annuler l'encaissement"));
  const fermer = modal(
    tr("Annuler cet encaissement"),
    h(
      "form",
      { class: "modal-corps", onsubmit: async (ev) => (ev.preventDefault(), (await agir(bouton, () => etat.store.editeurAnnulerEncaissement(e.id, motif.value), tr("Encaissement annulé."), relire, erreur)) && fermer()) },
      h("p", null, tr("{montant} reçus le {date}. La ligne reste visible chez vous, barrée, et disparaît chez l'agence.", { montant: argent(e.montant, e.devise), date: formatDate(String(e.recu_le).slice(0, 10)) })),
      e.echeance ? h("p", null, tr("L'échéance se recalcule sans ce règlement. Si elle est passée, l'agence repasse en impayé dans l'heure, avec un délai de grâce.")) : null,
      champ(tr("Raison"), motif),
      erreur,
      h("div", { class: "actions" }, h("button", { type: "button", class: "secondaire", onclick: () => fermer() }, tr("Garder")), bouton)
    )
  );
}

const NOMS_REGLAGES = { formule: N_("formule"), montant: N_("montant"), devise: N_("devise"), periode: N_("période"), prochaine_echeance: N_("échéance"), grace_jours: N_("délai de grâce") };
function texteHistorique(x) {
  const d = x.details || {};
  const valeur = (v) => (v === null || v === undefined || v === "" ? "—" : /^\d{4}-\d{2}-\d{2}/.test(String(v)) ? formatDate(String(v)) : v === "mois" ? tr("Chaque mois") : v === "an" ? tr("Chaque année") : String(v));
  if (x.genre === "statut") return `${tr(statutDe(x.avant).nom)} → ${tr(statutDe(x.apres).nom)}`;
  if (x.genre === "essai") return tr("Essai prolongé jusqu'au {date}", { date: valeur(d.apres) });
  if (x.genre === "grace") return tr("Délai donné jusqu'au {date}", { date: valeur(d.apres) });
  if (x.genre === "encaissement") return tr("Encaissement noté : {montant}", { montant: argent(d.montant, d.devise) });
  if (x.genre === "encaissement_annule") return tr("Encaissement annulé : {montant}", { montant: argent(d.montant, d.devise) });
  return tr("Réglage : {changements}", { changements: Object.entries(d).map(([k, v]) => `${tr(NOMS_REGLAGES[k] || k)} ${valeur(v.avant)} → ${valeur(v.apres)}`).join(", ") });
}
function historique(f) {
  const liste = f.historique || [];
  return h(
    "section",
    null,
    h("h2", null, tr("Historique")),
    liste.length
      ? h("ul", { class: "abo-changements" }, liste.map((x) => h("li", null, h("span", { class: "abo-quand" }, dateHeure(x.le)), h("span", null, texteHistorique(x), h("span", { class: "sous-ligne" }, [x.auto ? tr("passage automatique") : x.par_nom, x.motif].filter(Boolean).join(" : "))))))
      : h("p", { class: "aide" }, tr("Aucun changement depuis la création de l'agence."))
  );
}
