// Module « Salaires » (01.12.2026, migrations 211 et 212) : les fiches par mois, les salariés, la création d'une fiche avec son aperçu,
// la fiche émise (PDF, partage, annulation) et les textes imprimés. Droits : « salaires.voir » pour lire, « salaires.gerer » pour écrire,
// « reglages.ecrire » pour les textes. Les données de paie ne se chargent qu'ici, à l'ouverture : elles ne sont pas dans etat.db.
// Routes : #/salaires, #/salaires/salaries, #/salaires/salarie/<id|nouveau>, #/salaires/nouveau?…, #/salaires/fiche/<id>,
// #/salaires/reglages.
import { etat, entiteActive, peut, enregistrerReglages, naviguer } from "../etat.mjs";
import { h, vider, toast, modal, confirmer, champ, saisie, erreurChamp, focusPremiereErreur, barreAction, squelette, icone } from "../ui.mjs";
import { formatDate, formatMontant } from "../calc.mjs";
import { jourLocal } from "../contexte-org.mjs";
import { tr, N_, pluriel, localeActive } from "../i18n.mjs";
import { vide, apercuA4, introuvable } from "./commun.mjs";
import { partageFichiers, partager, enregistrer } from "./partage.mjs";
import { feuilleSalaire } from "../salaires-document.mjs";
import { fabriquerPdfSalaire } from "./salaires-pdf.mjs";
import {
  AFFICHAGES_COMPTE, BORNES_EMPLOYE, BORNES_FICHE, BORNES_MODELE, MESSAGES_REFUS, MODELE_DEFAUT, MOYENS, PREFIXE_DEFAUT,
  controlerFiche, employeurDe, fichePrevue, fichesDuMois, grouperParMois, lireParametres, mentionsManquantes, moisSuivant, montantSaisi,
  moyenDe, premierDuMois, prefixeValide, refusDe, reglagesSalaires,
} from "../salaires-calc.mjs";

const messageErreur = (err) => {
  const r = refusDe(err);
  return r ? tr(MESSAGES_REFUS[r.code], { numero: r.detail }) : tr("Impossible d'enregistrer : {message}", { message: err.message });
};
const nomMois = (iso) => {
  const t = new Intl.DateTimeFormat(localeActive(), { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
  return t.charAt(0).toUpperCase() + t.slice(1);
};
const apparence = () => (etat.db.reglages && etat.db.reglages.apparence) || {};
// La feuille d'une fiche, avec le numéro de celle qu'elle remplace.
const avecRemplacee = (f, fiches) => ({ ...f, remplace_numero: (f.remplace_id && fiches.find((x) => x.id === f.remplace_id)?.numero) || "" });

export function vueSalaires(partie, id) {
  const ent = entiteActive();
  if (!ent || !peut("salaires.voir")) return vide(tr("Accès réservé"), tr("Les salaires sont réservés aux personnes qui en ont le droit dans cette entreprise."), h("a", { class: "bouton secondaire", href: "#/" }, tr("Retour au tableau de bord")));
  const racine = h("div", { class: "paie-ecran", "data-large": true });
  const hash = location.hash;
  const corps = h("div", null, squelette(3));
  racine.append(corps);

  async function charger() {
    try {
      const [employes, fiches] = await Promise.all([etat.store.paieEmployes(ent.id), etat.store.paieFiches(ent.id)]);
      if (!employes || !fiches) return void vider(corps).append(vide(tr("Salaires"), tr(MESSAGES_REFUS.absente)));
      const donnees = { employes, fiches, ent };
      let ecran;
      if (partie === "salaries") ecran = ecranSalaries(donnees);
      else if (partie === "salarie") ecran = ecranSalarie(donnees, id);
      else if (partie === "nouveau") ecran = ecranNouvelle(donnees, lireParametres(hash));
      else if (partie === "fiche") ecran = ecranFiche(donnees, id);
      else if (partie === "reglages") ecran = ecranReglages();
      else ecran = ecranFiches(donnees);
      vider(corps).append(...[ecran].flat().filter(Boolean));
    } catch (err) {
      vider(corps).append(h("h1", null, tr("Salaires")), h("p", { class: "erreur-form", role: "alert" }, tr("Impossible de lire les salaires : {message}", { message: err.message })), h("button", { class: "secondaire", type: "button", onclick: charger }, tr("Réessayer")));
    }
  }
  charger();
  racine.dataset.titre = tr("Salaires");
  return racine;
}

// ---- En-têtes -----------------------------------------------------------------------------------------------------
function entete(actif, ...actions) {
  const onglet = (cle, href, libelle) => h("a", { href, class: "paie-onglet", "aria-current": actif === cle ? "page" : null }, libelle);
  return [
    h("div", { class: "entete" }, h("h1", null, tr("Salaires")), h("div", { class: "entete-actions" }, actions)),
    h("nav", { class: "paie-onglets", "aria-label": tr("Salaires") },
      onglet("fiches", "#/salaires", tr("Fiches")),
      onglet("salaries", "#/salaires/salaries", tr("Salariés")),
      peut("reglages.ecrire") ? onglet("reglages", "#/salaires/reglages", tr("Textes et société")) : null),
  ];
}
const retour = (href, libelle) => h("p", { class: "paie-retour" }, h("a", { href }, "‹ ", libelle));

// ---- Les fiches, par mois -------------------------------------------------------------------------------------------
function ecranFiches({ employes, fiches }) {
  const filtre = { employeId: "", annee: "", annulees: false };
  const liste = h("div", { class: "paie-mois" });
  const annees = [...new Set(fiches.map((f) => f.periode.slice(0, 4)))].sort().reverse();
  const nbAnnulees = fiches.filter((f) => f.statut === "annulee").length;

  const ligne = (f) =>
    h("li", null,
      h("a", { href: `#/salaires/fiche/${f.id}`, class: `paie-ligne-fiche${f.statut === "annulee" ? " annulee" : ""}` },
        h("span", { class: "paie-nom" }, f.salarie.nom, f.statut === "annulee" ? h("span", { class: "tag alerte" }, tr("Annulée")) : null),
        h("span", { class: "paie-meta" }, tr("{numero}, payée le {date}", { numero: f.numero, date: formatDate(f.date_paiement) })),
        h("span", { class: "paie-net" }, formatMontant(f.net, f.devise))));

  function dessiner() {
    const groupes = grouperParMois(fiches, filtre);
    vider(liste);
    if (!groupes.length) return void liste.append(h("p", { class: "vide-court" }, tr("Aucune fiche pour ce choix.")));
    for (const g of groupes) {
      const totaux = Object.entries(g.totaux).map(([devise, total]) => formatMontant(total, devise)).join(" + ");
      liste.append(h("section", null,
        h("div", { class: "paie-mois-tete" }, h("h2", null, nomMois(g.periode)), totaux ? h("p", null, tr("Net versé : {total}", { total: totaux })) : null),
        h("ul", { class: "paie-registre" }, g.fiches.map(ligne))));
    }
  }

  const nouvelle = peut("salaires.gerer") ? h("a", { class: "bouton principal", href: "#/salaires/nouveau" }, icone("ajouter", 18), h("span", null, tr("Nouvelle fiche"))) : null;
  if (!fiches.length) {
    const sansSalarie = !employes.length;
    return [
      ...entete("fiches", sansSalarie ? null : nouvelle),
      vide(tr("Aucune fiche de salaire"),
        sansSalarie ? tr("Ajoutez d'abord la personne salariée : son nom et son adresse s'impriment sur la fiche.") : tr("La première fiche garde la trace d'un salaire versé et se télécharge en PDF."),
        !peut("salaires.gerer") ? null : sansSalarie ? h("a", { class: "bouton principal", href: "#/salaires/salarie/nouveau" }, tr("Ajouter un salarié")) : h("a", { class: "bouton principal", href: "#/salaires/nouveau" }, tr("Nouvelle fiche"))),
    ];
  }
  const choisir = (idc, libelle, options, cle) => h("div", { class: "champ" }, h("label", { for: idc }, libelle), h("select", { id: idc, onchange: (e) => ((filtre[cle] = e.target.value), dessiner()) }, options));
  dessiner();
  return [
    ...entete("fiches", nouvelle),
    h("div", { class: "paie-filtres" },
      employes.length > 1 ? choisir("filtre-paie-salarie", tr("Salarié"), [h("option", { value: "" }, tr("Tous")), employes.map((e) => h("option", { value: e.id }, e.nom))], "employeId") : null,
      annees.length > 1 ? choisir("filtre-paie-annee", tr("Année"), [h("option", { value: "" }, tr("Toutes")), annees.map((a) => h("option", { value: a }, a))], "annee") : null,
      nbAnnulees ? h("label", { class: "paie-case" }, h("input", { id: "filtre-paie-annulees", type: "checkbox", onchange: (e) => ((filtre.annulees = e.target.checked), dessiner()) }), h("span", null, tr("Montrer les annulées ({n})", { n: nbAnnulees }))) : null),
    liste,
  ];
}

// ---- Les salariés -------------------------------------------------------------------------------------------------
function ecranSalaries({ employes, fiches }) {
  const ajouter = peut("salaires.gerer") ? h("a", { class: "bouton principal", href: "#/salaires/salarie/nouveau" }, icone("ajouter", 18), h("span", null, tr("Ajouter un salarié"))) : null;
  if (!employes.length) return [...entete("salaries"), vide(tr("Aucun salarié"), tr("Chaque fiche de salaire se rattache à une personne de cette liste."), ajouter)];
  const dernier = (e) => fiches.filter((f) => f.employe_id === e.id && f.statut === "emise").sort((a, b) => b.periode.localeCompare(a.periode))[0];
  return [
    ...entete("salaries", ajouter),
    h("ul", { class: "paie-registre" }, [...employes].sort((a, b) => Number(b.actif) - Number(a.actif) || a.nom.localeCompare(b.nom)).map((e) => {
      const d = dernier(e);
      return h("li", null, h("a", { href: `#/salaires/salarie/${e.id}`, class: "paie-ligne-fiche" },
        h("span", { class: "paie-nom" }, e.nom, e.actif ? null : h("span", { class: "tag" }, tr("Sorti"))),
        h("span", { class: "paie-meta" }, [e.poste, d ? tr("dernière fiche : {mois}", { mois: nomMois(d.periode) }) : tr("aucune fiche")].filter(Boolean).join(", ")),
        h("span", { class: "paie-chevron", "aria-hidden": "true" }, "›")));
    })),
  ];
}

function ecranSalarie({ employes, fiches, ent }, id) {
  const nouveau = id === "nouveau";
  const e = nouveau ? { nom: "", actif: true, date_entree: null } : employes.find((x) => x.id === id);
  if (!e) return introuvable(tr("Salarié introuvable"), tr("Cette fiche n'existe pas dans cette entreprise."), h("a", { class: "bouton secondaire", href: "#/salaires/salaries" }, tr("Retour aux salariés")));
  const gere = peut("salaires.gerer");
  const c = {};
  const texte = (cle, libelle, { multi = false, aide, sens = "texte", type = "text" } = {}) => {
    const attrs = { id: `paie-s-${cle}`, maxlength: BORNES_EMPLOYE[cle], disabled: !gere, autocomplete: "off" };
    c[cle] = multi ? h("textarea", { ...attrs, rows: 3 }) : saisie(h("input", { ...attrs, type }), sens);
    c[cle].value = e[cle] || "";
    return champ(libelle, c[cle], aide);
  };
  const entree = h("input", { id: "paie-s-date_entree", type: "date", disabled: !gere, value: e.date_entree || "" });
  const actif = h("input", { id: "paie-s-actif", type: "checkbox", checked: e.actif !== false, disabled: !gere });
  const erreur = h("p", { class: "erreur-form", role: "alert", hidden: true });
  const sesFiches = fiches.filter((f) => f.employe_id === e.id).sort((a, b) => b.periode.localeCompare(a.periode) || b.numero.localeCompare(a.numero));
  const valider = h("button", { class: "principal", type: "submit", form: "paie-salarie" }, tr("Enregistrer"));

  async function envoyer(ev) {
    ev.preventDefault();
    erreur.hidden = true;
    erreurChamp(c.nom, c.nom.value.trim() ? null : tr("Le nom est nécessaire : il s'imprime sur les fiches."));
    if (focusPremiereErreur(ev.target)) return;
    valider.disabled = true;
    try {
      const valeurs = Object.fromEntries(Object.entries(c).map(([k, v]) => [k, v.value.trim()]));
      const l = await etat.store.paieEnregistrerEmploye({ ...(nouveau ? { entite_id: ent.id } : { id: e.id }), ...valeurs, date_entree: entree.value || null, actif: actif.checked });
      toast(tr("Salarié enregistré."));
      // L'écran se redessine : titre à jour, plus rien de « non enregistré ».
      naviguer(`#/salaires/salarie/${l.id}`);
    } catch (err) {
      erreur.textContent = messageErreur(err);
      erreur.hidden = false;
    }
    valider.disabled = false;
  }
  async function supprimer() {
    if (!(await confirmer(tr("Supprimer {nom} de la liste des salariés ?", { nom: e.nom }), tr("Supprimer"), true))) return;
    try {
      await etat.store.paieSupprimerEmploye(e.id);
      toast(tr("Salarié supprimé."));
      naviguer("#/salaires/salaries");
    } catch (err) {
      toast(messageErreur(err), true);
    }
  }

  return [
    retour("#/salaires/salaries", tr("Salariés")),
    h("div", { class: "entete" }, h("h1", null, nouveau ? tr("Nouveau salarié") : e.nom),
      h("div", { class: "entete-actions" }, !nouveau && gere ? h("a", { class: "bouton secondaire", href: `#/salaires/nouveau?salarie=${e.id}` }, tr("Nouvelle fiche")) : null)),
    h("form", { id: "paie-salarie", class: "paie-formulaire", onsubmit: envoyer, novalidate: true },
      h("fieldset", null, h("legend", null, tr("Identité")),
        texte("nom", tr("Nom complet"), { sens: "nom", aide: tr("Tel qu'il doit s'imprimer, de préférence en lettres latines.") }),
        texte("adresse", tr("Adresse"), { multi: true }),
        h("div", { class: "grille-form" }, texte("numero_fiscal", tr("Numéro fiscal")), texte("numero_securite_sociale", tr("Numéro de sécurité sociale (facultatif)")))),
      h("fieldset", null, h("legend", null, tr("Emploi")),
        h("div", { class: "grille-form" }, texte("poste", tr("Poste")), champ(tr("Date d'entrée"), entree), texte("matricule", tr("Matricule (facultatif)"))),
        h("label", { class: "paie-case" }, actif, h("span", null, tr("En activité (proposé à la création d'une fiche)")))),
      h("fieldset", null, h("legend", null, tr("Coordonnées bancaires")),
        h("div", { class: "grille-form" }, texte("banque", tr("Banque")), texte("compte", tr("Numéro de compte")), texte("titulaire", tr("Titulaire du compte"))),
        h("p", { class: "aide" }, tr("Ces informations ne sont visibles qu'avec le droit sur les salaires."))),
      erreur),
    sesFiches.length ? h("section", null, h("h2", null, tr("Ses fiches")), h("ul", { class: "paie-registre" }, sesFiches.map((f) =>
      h("li", null, h("a", { href: `#/salaires/fiche/${f.id}`, class: `paie-ligne-fiche${f.statut === "annulee" ? " annulee" : ""}` },
        h("span", { class: "paie-nom" }, nomMois(f.periode), f.statut === "annulee" ? h("span", { class: "tag alerte" }, tr("Annulée")) : null),
        h("span", { class: "paie-meta" }, f.numero),
        h("span", { class: "paie-net" }, formatMontant(f.net, f.devise))))))) : null,
    !nouveau && gere && !sesFiches.length ? h("p", null, h("button", { type: "button", class: "lien danger", onclick: supprimer }, tr("Supprimer ce salarié"))) : null,
    gere ? barreAction(h("a", { class: "bouton secondaire", href: "#/salaires/salaries" }, tr("Annuler")), valider) : null,
  ];
}

// ---- Nouvelle fiche -----------------------------------------------------------------------------------------------
function ecranNouvelle({ employes, fiches, ent }, params) {
  if (!peut("salaires.gerer")) return vide(tr("Accès réservé"), tr("Votre rôle ne permet pas de gérer les salaires de cette entreprise."), h("a", { class: "bouton secondaire", href: "#/salaires" }, tr("Retour aux fiches")));
  const demande = new URLSearchParams(location.hash.split("?")[1] || "").get("salarie");
  const remplacee = params.remplace ? fiches.find((f) => f.id === params.remplace && f.statut === "annulee") : null;
  const mouvement = params.mouvement || remplacee?.mouvement_bancaire_id || null;
  // La ligne du relevé a déjà sa fiche : on y mène, aucun second formulaire.
  const prise = mouvement && fiches.find((f) => f.statut === "emise" && f.mouvement_bancaire_id === mouvement);
  if (prise) return [retour("#/salaires", tr("Fiches")), vide(tr("Cette ligne du relevé a déjà sa fiche"), tr("La fiche {numero} la couvre. Pour la refaire, annulez-la d'abord.", { numero: prise.numero }), h("a", { class: "bouton principal", href: `#/salaires/fiche/${prise.id}` }, tr("Ouvrir la fiche {numero}", { numero: prise.numero })))];
  const proposes = employes.filter((e) => e.actif || e.id === demande || e.id === remplacee?.employe_id);
  if (!proposes.length) return [retour("#/salaires", tr("Fiches")), vide(tr("Aucun salarié en activité"), tr("Ajoutez la personne salariée, puis revenez créer sa fiche."), h("a", { class: "bouton principal", href: "#/salaires/salarie/nouveau" }, tr("Ajouter un salarié")))];

  const regl = reglagesSalaires(etat.db.reglages);
  // Le jour de l'organisation, celui que la base contrôle (jour_organisation), pas celui de l'appareil (relecture R406-02).
  const jour = jourLocal();
  const recente = (idEmploye) => fiches.filter((f) => f.statut === "emise" && (!idEmploye || f.employe_id === idEmploye)).sort((a, b) => b.date_paiement.localeCompare(a.date_paiement))[0];
  const depart = remplacee?.employe_id || demande || (proposes.length === 1 ? proposes[0].id : "");
  const modele = remplacee || recente(depart);
  const date = params.date || remplacee?.date_paiement || jour;
  const initial = {
    employe_id: depart,
    periode: remplacee?.periode || premierDuMois(date),
    date_paiement: date,
    net: params.montant ?? remplacee?.net ?? "",
    devise: params.devise || modele?.devise || regl.devise,
    moyen: mouvement ? "virement" : modele?.moyen || "virement",
    reference: remplacee?.reference || "",
    frais: params.frais ?? remplacee?.frais ?? "",
    note: remplacee?.note || "",
  };
  // Le même identifiant pour tous les envois de ce formulaire : un double clic ou une reprise après coupure ne crée qu'une fiche.
  const identifiant = crypto.randomUUID();

  const c = {};
  const entrer = (cle, el) => ((c[cle] = el), (el.value = initial[cle] === 0 ? "" : String(initial[cle] ?? "")), el);
  const options = [];
  // Du mois prochain à trois ans en arrière, plus celui d'une fiche remplacée ou d'une date du relevé plus ancienne.
  for (let m = moisSuivant(premierDuMois(jour)), i = 0; i < 38; i++) {
    options.push(m);
    const [a, mm] = m.split("-").map(Number);
    m = mm === 1 ? `${a - 1}-12-01` : `${a}-${String(mm - 1).padStart(2, "0")}-01`;
  }
  if (!options.includes(initial.periode)) options.push(initial.periode);
  const sel = (cle, liste) => entrer(cle, h("select", { id: `paie-${cle}` }, liste));
  const input = (cle, attrs = {}, sens = "texte") => entrer(cle, saisie(h("input", { id: `paie-${cle}`, type: "text", autocomplete: "off", ...attrs }), sens));

  const salarie = sel("employe_id", [h("option", { value: "" }, tr("Choisir…")), proposes.map((e) => h("option", { value: e.id }, e.nom))]);
  const form = h("form", { class: "paie-formulaire", id: "paie-fiche", novalidate: true });
  const avertissements = h("div", { class: "paie-avertissements", role: "status" });
  const erreur = h("p", { class: "erreur-form", role: "alert", hidden: true });
  const valider = h("button", { class: "principal", type: "submit", form: "paie-fiche" }, tr("Émettre la fiche"));
  const lire = () => Object.fromEntries(Object.entries(c).map(([k, v]) => [k, v.value.trim()]));
  // Le net revient souvent d'un mois à l'autre : proposé en un appui, jamais rempli d'office. Rien quand le montant vient déjà d'ailleurs
  // (ligne du relevé, fiche remplacée).
  const reprendre = h("button", { type: "button", class: "lien paie-reprendre", hidden: true });
  let derniere = null;
  const majReprendre = () => {
    derniere = !remplacee && !mouvement && params.montant == null && c.employe_id.value ? recente(c.employe_id.value) : null;
    reprendre.hidden = !derniere || !!c.net.value.trim();
    if (derniere) reprendre.textContent = tr("Reprendre {montant}, comme en {mois}", { montant: formatMontant(derniere.net, derniere.devise), mois: nomMois(derniere.periode) });
  };
  reprendre.addEventListener("click", () => {
    c.net.value = String(derniere.net);
    c.devise.value = derniere.devise;
    c.net.dispatchEvent(new Event("input", { bubbles: true }));
    c.net.focus();
  });
  const choisi = () => employes.find((e) => e.id === c.employe_id.value);

  form.append(
    h("fieldset", null, h("legend", null, tr("Qui et quand")),
      champ(tr("Salarié"), salarie),
      h("div", { class: "grille-form" },
        champ(tr("Mois de salaire"), sel("periode", options.map((m) => h("option", { value: m }, nomMois(m))))),
        champ(tr("Date de paiement"), input("date_paiement", { type: "date", max: jour }, "date")))),
    h("fieldset", null, h("legend", null, tr("Versement")),
      h("div", { class: "grille-form paie-montants" },
        champ(tr("Net versé"), input("net", { class: "paie-gros", inputmode: "decimal" }, "montant")),
        champ(tr("Devise"), input("devise", { maxlength: 3, autocapitalize: "characters" }))),
      reprendre,
      h("div", { class: "grille-form" },
        champ(tr("Moyen de paiement"), sel("moyen", MOYENS.map((m) => h("option", { value: m.code }, tr(m.libelle))))),
        champ(tr("Référence du paiement"), input("reference", { maxlength: BORNES_FICHE.reference }), tr("Le numéro du virement ou du chèque."))),
      champ(tr("Frais de virement (facultatif)"), input("frais", { inputmode: "decimal" }, "montant"), tr("Imprimés à part : ils ne font pas partie du salaire.")),
      champ(tr("Remarque imprimée (facultatif, en anglais)"), entrer("note", h("textarea", { id: "paie-note", rows: 2, maxlength: BORNES_FICHE.note })))),
    erreur);

  const apercu = apercuA4(() => feuilleSalaire({ ...fichePrevue({ saisie: lire(), salarie: choisi(), reglages: etat.db.reglages, aujourdhui: jour }), remplace_numero: remplacee?.numero || "" }, { apparence: apparence() }));

  function avertir() {
    const s = choisi();
    const manque = mentionsManquantes(employeurDe(etat.db.reglages), s);
    const dire = (qui) => manque.filter((m) => m.qui === qui).map((m) => tr(m.libelle)).join(", ");
    const doubles = s ? fichesDuMois(fiches, s.id, c.periode.value) : [];
    vider(avertissements).append(
      ...[
        doubles.length ? h("p", { class: "paie-alerte" }, tr("{nom} a déjà une fiche pour ce mois : {numeros}.", { nom: s.nom, numeros: doubles.map((f) => f.numero).join(", ") }), " ", h("a", { href: `#/salaires/fiche/${doubles[0].id}` }, tr("La voir"))) : null,
        dire("employeur") ? h("p", { class: "paie-alerte" }, tr("Ne sera pas imprimé, car vide : {liste}.", { liste: dire("employeur") }), " ", peut("reglages.ecrire") ? h("a", { href: "#/salaires/reglages" }, tr("Compléter la société")) : null) : null,
        dire("salarie") ? h("p", { class: "paie-alerte" }, tr("Ne sera pas imprimé, car vide : {liste}.", { liste: dire("salarie") }), " ", h("a", { href: `#/salaires/salarie/${s.id}` }, tr("Compléter le salarié"))) : null,
      ].filter(Boolean));
  }
  let attente = 0;
  form.addEventListener("input", (ev) => {
    if (ev.target.hasAttribute("aria-invalid")) erreurChamp(ev.target, null);
    // Le mois suit la date de paiement tant que personne ne l'a choisi soi-même.
    if (ev.target === c.periode) c.periode.dataset.choisi = "1";
    if (ev.target === c.date_paiement && !c.periode.dataset.choisi && !remplacee && options.includes(premierDuMois(c.date_paiement.value))) c.periode.value = premierDuMois(c.date_paiement.value);
    if (ev.target === c.employe_id) {
      const d = recente(c.employe_id.value);
      if (d) (params.devise || (c.devise.value = d.devise), mouvement || (c.moyen.value = d.moyen));
    }
    majReprendre();
    cancelAnimationFrame(attente);
    attente = requestAnimationFrame(() => (apercu.redessiner(), avertir()));
  });
  majReprendre();
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    erreur.hidden = true;
    const v = lire();
    const refus = controlerFiche(v, { aujourdhui: jour });
    for (const [cle, el] of Object.entries(c)) erreurChamp(el, refus[cle] ? tr(refus[cle]) : null);
    if (focusPremiereErreur(form)) return;
    const s = choisi();
    const montant = formatMontant(montantSaisi(v.net), v.devise.toUpperCase());
    if (!(await confirmer(tr("Émettre la fiche de {nom} pour {mois}, net {montant} ? Une fiche émise ne se modifie plus : elle s'annule et se réémet.", { nom: s.nom, mois: nomMois(v.periode), montant }), tr("Émettre la fiche")))) return;
    valider.disabled = true;
    try {
      const idFiche = await etat.store.paieEmettre({
        id: identifiant, entite_id: ent.id, employe_id: v.employe_id, periode: v.periode, date_paiement: v.date_paiement,
        net: String(montantSaisi(v.net)), devise: v.devise.toUpperCase(), moyen: v.moyen, reference: v.reference, frais: String(montantSaisi(v.frais) || 0), note: v.note,
        modele: reglagesSalaires(etat.db.reglages).modele, mouvement_bancaire_id: mouvement, remplace_id: remplacee?.id || null,
      });
      toast(tr("Fiche émise."));
      naviguer(`#/salaires/fiche/${idFiche}`);
    } catch (err) {
      erreur.textContent = messageErreur(err);
      erreur.hidden = false;
      valider.disabled = false;
    }
  });
  avertir();

  const origine = [
    mouvement ? tr("Depuis une ligne du relevé bancaire : la fiche restera liée à elle. Vérifiez le montant, hors frais.") : null,
    remplacee ? tr("Remplace la fiche annulée {numero}.", { numero: remplacee.numero }) : null,
    params.ignores.length ? tr("Certaines valeurs de l'adresse sont illisibles et ont été ignorées : vérifiez le formulaire.") : null,
    params.remplace && !remplacee ? tr(MESSAGES_REFUS.remplace) : null,
  ].filter(Boolean);

  return [
    retour("#/salaires", tr("Fiches")),
    h("div", { class: "entete" }, h("h1", null, tr("Nouvelle fiche"))),
    ...origine.map((t) => h("p", { class: "paie-origine" }, t)),
    h("div", { class: "paie-creation" },
      h("div", null, avertissements, form),
      h("section", { class: "paie-apercu", "aria-label": tr("Aperçu") }, h("h2", null, tr("Aperçu")), apercu.zone)),
    barreAction(h("a", { class: "bouton secondaire", href: "#/salaires" }, tr("Annuler")), valider),
  ];
}

// ---- Une fiche émise ----------------------------------------------------------------------------------------------
function ecranFiche({ fiches }, id) {
  const f = fiches.find((x) => x.id === id);
  if (!f) return introuvable(tr("Fiche introuvable"), tr("Cette fiche n'existe pas dans cette entreprise."), h("a", { class: "bouton secondaire", href: "#/salaires" }, tr("Retour aux fiches")));
  const complete = avecRemplacee(f, fiches);
  const annulee = f.statut === "annulee";
  const remplacante = fiches.find((x) => x.remplace_id === f.id && x.statut === "emise");
  const gere = peut("salaires.gerer");

  // Le PDF se prépare dès l'ouverture : le partage du téléphone n'accepte qu'un geste immédiat, pas un fichier fabriqué après coup.
  let fichier = null;
  const dire = h("p", { class: "aide", role: "status" }, tr("Préparation du PDF…"));
  const telecharger = h("button", { class: "principal", type: "button", disabled: true, onclick: () => enregistrer([fichier]) }, icone("telecharger", 18), h("span", null, tr("Télécharger le PDF")));
  const envoyer = h("button", { class: "secondaire", type: "button", disabled: true, hidden: true, onclick: async () => { const r = await partager([fichier]); if (r !== "ok" && r !== "annule") enregistrer([fichier]); } }, tr("Partager"));
  async function preparer() {
    try {
      fichier = await fabriquerPdfSalaire(complete, { apparence: apparence() });
      telecharger.disabled = false;
      envoyer.disabled = false;
      envoyer.hidden = !partageFichiers([fichier]);
      dire.textContent = "";
    } catch (err) {
      vider(dire).append(tr("Le PDF n'a pas pu être fabriqué."), " ", h("button", { type: "button", class: "lien", onclick: preparer }, tr("Réessayer")));
    }
  }
  setTimeout(preparer, 50);

  function annuler() {
    const motif = h("textarea", { id: "paie-motif", rows: 3, maxlength: BORNES_FICHE.motif });
    const bouton = h("button", { class: "danger", type: "submit" }, tr("Annuler la fiche"));
    const fermer = modal(tr("Annuler la fiche {numero}", { numero: f.numero }),
      h("form", { class: "modal-corps", novalidate: true, onsubmit: async (ev) => {
        ev.preventDefault();
        if (motif.value.trim().length < 3) return void (erreurChamp(motif, tr(MESSAGES_REFUS.motif)), motif.focus());
        bouton.disabled = true;
        try {
          await etat.store.paieAnnuler(f.id, motif.value.trim());
          fermer();
          toast(tr("Fiche annulée."));
          naviguer(`#/salaires/fiche/${f.id}`);
        } catch (err) {
          bouton.disabled = false;
          erreurChamp(motif, messageErreur(err));
        }
      } },
        h("p", null, tr("La fiche reste dans la liste, marquée annulée, avec la date et le motif. Vous pourrez en émettre une nouvelle.")),
        champ(tr("Motif de l'annulation"), motif),
        h("div", { class: "actions" }, h("button", { class: "secondaire", type: "button", onclick: () => fermer() }, tr("Garder la fiche")), bouton)));
  }

  return [
    retour("#/salaires", tr("Fiches")),
    h("div", { class: "entete" },
      h("div", null, h("h1", null, f.numero), h("p", { class: "paie-sous-titre" }, tr("{nom}, {mois}, net {montant}", { nom: f.salarie.nom, mois: nomMois(f.periode), montant: formatMontant(f.net, f.devise) }))),
      h("div", { class: "entete-actions" }, telecharger, envoyer)),
    dire,
    annulee ? h("div", { class: "paie-annulation" },
      h("p", null, h("strong", null, tr("Annulée le {date}.", { date: formatDate(f.annulee_jour) })), " ", f.motif_annulation),
      remplacante ? h("p", null, h("a", { href: `#/salaires/fiche/${remplacante.id}` }, tr("Remplacée par {numero}", { numero: remplacante.numero })))
        : gere ? h("p", null, h("a", { class: "bouton principal", href: `#/salaires/nouveau?remplace=${f.id}` }, tr("Émettre la fiche corrigée"))) : null) : null,
    f.remplace_id && complete.remplace_numero ? h("p", { class: "paie-origine" }, h("a", { href: `#/salaires/fiche/${f.remplace_id}` }, tr("Remplace la fiche annulée {numero}.", { numero: complete.remplace_numero }))) : null,
    f.mouvement_bancaire_id ? h("p", { class: "paie-origine" }, tr("Liée à une ligne du relevé bancaire.")) : null,
    !annulee && f.moyen === "virement" ? h("p", { class: "paie-origine" }, tr("Joignez le justificatif du virement quand vous transmettez cette fiche.")) : null,
    h("div", { class: "paie-feuille" }, apercuA4(() => feuilleSalaire(complete, { apparence: apparence() })).zone),
    !annulee && gere ? h("p", { class: "paie-danger" }, h("button", { type: "button", class: "lien danger", onclick: annuler }, tr("Annuler cette fiche"))) : null,
  ];
}

// ---- Textes imprimés et société -------------------------------------------------------------------------------------
function ecranReglages() {
  if (!peut("reglages.ecrire")) return vide(tr("Accès réservé"), tr("Seule une personne qui modifie les réglages change ces textes."), h("a", { class: "bouton secondaire", href: "#/salaires" }, tr("Retour aux fiches")));
  const r = etat.db.reglages;
  const e = r.emetteur || {};
  const s = reglagesSalaires(r);
  const brut = r.salaires || {};
  const c = {};
  const texte = (cle, libelle, valeur, { multi = false, max = 120, placeholder, aide } = {}) => {
    const attrs = { id: `paie-r-${cle}`, maxlength: max, placeholder, autocomplete: "off" };
    c[cle] = multi ? h("textarea", { ...attrs, rows: 3 }) : h("input", { ...attrs, type: "text" });
    c[cle].value = valeur || "";
    return champ(libelle, c[cle], aide);
  };
  const modele = (cle, libelle, opts = {}) => texte(cle, libelle, s.modele[cle], { max: BORNES_MODELE[cle], ...opts });
  const signature = h("input", { id: "paie-r-signature", type: "checkbox", checked: s.modele.signature_salarie });
  const compte = h("select", { id: "paie-r-compte" }, AFFICHAGES_COMPTE.map((a) => h("option", { value: a.code }, tr(a.libelle))));
  compte.value = s.modele.afficher_compte;
  const valider = h("button", { class: "principal", type: "submit", form: "paie-reglages" }, tr("Enregistrer"));
  const version = (etat.brut.reglages_maj || {})[etat.entiteId];

  async function envoyer(ev) {
    ev.preventDefault();
    const v = Object.fromEntries(Object.entries(c).map(([k, el]) => [k, el.value.trim()]));
    erreurChamp(c.prefixe, !v.prefixe || prefixeValide(v.prefixe) ? null : tr(MESSAGES_REFUS.prefixe));
    erreurChamp(c.devise, !v.devise || /^[A-Za-z]{3}$/.test(v.devise) ? null : tr(MESSAGES_REFUS.devise));
    if (focusPremiereErreur(ev.target)) return;
    const { numero_fiscal, licence, ...paie } = v;
    paie.devise = paie.devise.toUpperCase();
    // Un texte resté égal au texte de départ n'est pas enregistré : il suivra une correction future du modèle.
    for (const [cle, defaut] of Object.entries(MODELE_DEFAUT)) if (cle in paie && paie[cle] === defaut) delete paie[cle];
    const valeur = structuredClone(etat.db.reglages);
    valeur.emetteur = { ...(valeur.emetteur || {}), numero_fiscal, licence };
    valeur.salaires = { ...paie, signature_salarie: signature.checked, afficher_compte: compte.value };
    valider.disabled = true;
    try {
      await enregistrerReglages(valeur, version);
      toast(tr("Réglages enregistrés. Les fiches déjà émises ne changent pas."));
      naviguer("#/salaires");
    } catch (err) {
      toast(messageErreur(err), true);
    }
    valider.disabled = false;
  }

  return [
    ...entete("reglages"),
    h("p", { class: "paie-origine" }, tr("Chaque fiche copie ces informations le jour de son émission. Les textes imprimés sont à écrire dans la langue de la fiche (anglais).")),
    h("form", { id: "paie-reglages", class: "paie-formulaire", onsubmit: envoyer, novalidate: true },
      h("fieldset", null, h("legend", null, tr("Société employeur")),
        texte("employeur_nom", tr("Raison sociale sur les fiches"), brut.employeur_nom, { placeholder: e.nom || "", aide: tr("Vide : le nom de l'entreprise des Réglages.") }),
        texte("employeur_adresse", tr("Adresse sur les fiches"), brut.employeur_adresse, { multi: true, max: 400, placeholder: e.adresse || "", aide: tr("Vide : l'adresse des Réglages.") }),
        h("div", { class: "grille-form" },
          texte("numero_fiscal", tr("Numéro fiscal de la société"), e.numero_fiscal, { max: 40 }),
          texte("licence", tr("Numéro de licence (facultatif)"), e.licence, { max: 60 }),
          modele("libelle_licence", tr("Intitulé de la licence en anglais"), { placeholder: e.licence_libelle_en || e.licence_libelle || tr("Licence") })),
        h("p", { class: "aide" }, tr("Le numéro fiscal et la licence sont ceux des Réglages de l'entreprise."))),
      h("fieldset", null, h("legend", null, tr("Textes de la fiche")),
        modele("titre", tr("Titre")),
        modele("attestation", tr("Phrase sous le montant"), { multi: true }),
        modele("mention", tr("Mention en bas de page"), { multi: true, aide: tr("Elle dit ce que le document n'est pas. À confirmer avec votre comptable avant de la changer.") }),
        h("div", { class: "grille-form" }, modele("libelle_numero_fiscal", tr("Libellé du numéro fiscal")), modele("libelle_securite_sociale", tr("Libellé de la sécurité sociale")))),
      h("fieldset", null, h("legend", null, tr("Signatures")),
        h("div", { class: "grille-form" }, modele("prepare_par", tr("Préparé par (nom)")), modele("signataire", tr("Approuvé par (nom)")), modele("fonction_signataire", tr("Fonction du signataire"))),
        h("label", { class: "paie-case" }, signature, h("span", null, tr("Prévoir la signature du salarié")))),
      h("fieldset", null, h("legend", null, tr("Numéros et paiement")),
        h("div", { class: "grille-form" },
          texte("prefixe", tr("Préfixe des numéros"), brut.prefixe, { max: 12, placeholder: PREFIXE_DEFAUT }),
          texte("devise", tr("Devise proposée"), brut.devise, { max: 3, placeholder: s.devise }),
          champ(tr("Numéro de compte du salarié"), compte)))),
    barreAction(h("a", { class: "bouton secondaire", href: "#/salaires" }, tr("Annuler")), valider),
  ];
}
