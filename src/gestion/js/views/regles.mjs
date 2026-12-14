// Règles : tout ce qu'il faut savoir avant de vendre, rassemblé depuis les fiches des partenaires. Chaque carte se corrige sur place et,
// pour ce qui s'adresse au client, se copie (sans nom de partenaire ni net).
import { etat, nomPartenaire, privePartenaire, peut, modeExcursions, modeTaxi, naviguer, reglages } from "../etat.mjs";
import { commissionsPartenaire, paiementPartenaire } from "../partenaires-calc.mjs";
import { h, modal, champ } from "../ui.mjs";
import { vide } from "./commun.mjs";
import { prix } from "./prix.mjs";
import { tr, N_ } from "../i18n.mjs";
import { teteSection, ongletsPartenaires } from "./listes-commun.mjs";
import { formulairePartenaire, formulaireEmbarquementPickup, formulairePrive, ouvrirPrestation } from "./partenaires.mjs";
import { chargerListesCss } from "./listes-css.mjs";
import { copier } from "./copier.mjs";
import { aRetirer, fraisPourClient, nomFrais, texteRegle } from "../regles-calc.mjs";
import { langueMessageEntreprise } from "../operations-calc.mjs";
import { jourLocal } from "../contexte-org.mjs";
import { tarifAu } from "../prix-calc.mjs";
import { mentionDuJour, resumeVariantes } from "../tarif-infos-calc.mjs";

const rafraichir = () => naviguer(location.hash);

// Les lieux des trajets : un mot de lieu dans le nom d'un prestataire ne désigne pas ce prestataire.
const lieux = () => (etat.db.trajets || []).flatMap((t) => [t.de, t.vers]);

// Copier pour le client. Un texte qui cite un partenaire ou le prix d'achat s'ouvre d'abord, à corriger ; tant qu'il en reste, le bouton
// le dit (« Copier quand même ») : un mot signalé à tort reste copiable, jamais sans l'avoir vu.
function copierPourClient(texte) {
  const aCorriger = (t) => aRetirer(t, etat.db.partenaires, lieux());
  if (!aCorriger(texte).length) return void copier(texte);
  const zone = h("textarea", { id: "rg-copie", rows: 6 });
  zone.value = texte;
  const alerte = h("p", { class: "bandeau-info", role: "alert" });
  const bouton = h("button", { class: "principal", type: "button", onclick: async () => (await copier(zone.value.trim())) && fermer(true) });
  const relire = () => {
    const reste = aCorriger(zone.value);
    const message = reste.length ? tr("Ce texte cite {mots}. Retirez-le avant de l'envoyer à un client.", { mots: reste.map((m) => `« ${m} »`).join(", ") }) : tr("Le texte peut partir.");
    if (alerte.textContent !== message) alerte.textContent = message;
    bouton.textContent = reste.length ? tr("Copier quand même") : tr("Copier");
    bouton.className = reste.length ? "secondaire" : "principal";
  };
  zone.addEventListener("input", relire);
  relire();
  const fermer = modal(tr("À relire avant d'envoyer"), h("div", { class: "modal-corps" }, alerte, champ(tr("Texte à copier"), zone, tr("La fiche du partenaire ne change pas.")), h("div", { class: "actions" }, bouton)));
}

// La fiche s'ouvre dans sa fenêtre, le curseur sur la règle qu'on voulait corriger.
function ouvrirSurChamp(titre, formulaire, id, options) {
  const fermer = modal(titre, formulaire(() => (fermer(), rafraichir())), options);
  setTimeout(() => {
    const el = id ? document.getElementById(id) : null;
    if (el) (el.scrollIntoView({ block: "center" }), el.focus({ preventScroll: true }));
  }, 80);
}

export function vueRegles() {
  chargerListesCss();
  const partenaires = etat.db.partenaires.filter((p) => p.actif !== false).sort((a, b) => a.nom.localeCompare(b.nom));
  const frais = etat.db.prestations.filter((x) => x.famille === "frais" && x.actif !== false);
  const ecrit = peut("partenaires.ecrire");
  const nets = peut("partenaires.nets");
  // Commissions et mode de paiement : données privées, vides pour qui n'a pas le droit « nets » (les sections disparaissent alors).
  const avecPrive = (cle) => (nets ? partenaires.filter((p) => (cle === "commissions" ? commissionsPartenaire(p, privePartenaire(p), true).length : !!paiementPartenaire(p, privePartenaire(p), true))) : []);
  const avec = (cle) => partenaires.filter((p) => p.regles && p.regles[cle] && (Array.isArray(p.regles[cle]) ? p.regles[cle].length : p.regles[cle]));
  const actions = (quoi, modifier, texte) =>
    modifier || texte
      ? h(
          "div",
          { class: "carte-regle-actions" },
          modifier ? h("button", { class: "secondaire petit", type: "button", "aria-label": tr("Modifier : {quoi}", { quoi }), onclick: modifier }, tr("Modifier")) : null,
          texte ? h("button", { class: "secondaire petit", type: "button", "aria-label": tr("Copier : {quoi}", { quoi }), onclick: () => copierPourClient(texte) }, tr("Copier")) : null
        )
      : null;
  const surFiche = (p, id) => () => ouvrirSurChamp(tr("Modifier le partenaire"), (apres) => formulairePartenaire(p, apres), id, { large: true });
  const surPrive = (p, id) => () => ouvrirSurChamp(tr("Paiement et banque"), (apres) => formulairePrive(p, privePartenaire(p), apres), id);
  const surEmbarquement = (p) => () => ouvrirSurChamp(tr("Embarquement et pickups"), (apres) => formulaireEmbarquementPickup(p, apres), "", { large: true });
  // `modifier(p)` : ce que fait « Modifier » ; `client(p)` : le texte à copier pour un client, absent des règles internes.
  const section = (titre, intro, items, rendu, { modifier, client = null }) =>
    items.length
      ? h("section", null, h("h2", null, tr(titre)), intro ? h("p", { class: "sous" }, tr(intro)) : null, h("div", { class: "grille-regles" }, items.map((p) => h("div", { class: "carte-regle" }, h("h3", null, h("a", { href: `#/partenaire/${p.id}` }, p.nom)), rendu(p), actions(`${tr(titre)}, ${p.nom}`, modifier && modifier(p), client ? client(p) : "")))))
      : null;
  const texte = (v) => (Array.isArray(v) ? v.map((x) => h("p", null, x)) : h("p", null, v));
  const carteFrais = (f) => {
    // Le prix d'aujourd'hui, quand le frais change avec la saison (prix-calc.mjs).
    const jour = tarifAu(f, { date: jourLocal() });
    const d = jour.details || {};
    const periode = mentionDuJour(f, { date: jourLocal() });
    const nom = nomFrais(f);
    const avecEnfant = d.enfant !== undefined && d.enfant !== null && d.enfant !== "";
    return h(
      "div",
      { class: "carte-regle" },
      h("h3", null, h("a", { href: `#/tarifs?famille=frais&q=${encodeURIComponent(f.libelle)}` }, nom)),
      h("p", null, h("strong", null, prix(jour.prix_vente)), tr(" par adulte"), avecEnfant ? [", ", h("strong", null, prix(d.enfant)), tr(" par enfant")] : null),
      resumeVariantes(f) ? h("p", { class: "aide" }, periode ? tr("Aujourd'hui : {mention}. {resume}.", { mention: periode, resume: resumeVariantes(f) }) : `${resumeVariantes(f)}.`) : null,
      d.thai_adulte ? h("p", { class: "aide" }, tr("Tarif thaï {prix} et {prix2}.", { prix: prix(d.thai_adulte), prix2: prix(d.thai_enfant) })) : null,
      d.partenaires ? h("p", { class: "aide" }, tr("Concerne : {partenaires}", { partenaires: d.partenaires })) : null,
      d.note ? h("p", { class: "aide" }, d.note) : null,
      // Sans le droit de voir l'argent, les montants sont masqués : rien à copier, le client recevrait « — ».
      actions(nom, ecrit ? () => ouvrirPrestation(f, rafraichir) : null, !peut("finances.voir") ? "" : fraisPourClient({ libelle: f.libelle, groupe: f.groupe, adulte: jour.prix_vente == null || jour.prix_vente === "" ? "" : prix(jour.prix_vente), enfant: avecEnfant ? prix(d.enfant) : "" }, langueMessageEntreprise(reglages())))
    );
  };
  if (!partenaires.length) return h("div", { class: "lst lst-sec", "data-titre": tr("Règles") }, teteSection({ titre: tr("Partenaires"), onglets: ongletsPartenaires("regles") }), vide(tr("Rien à afficher"), tr("Les règles se remplissent depuis la fiche de chaque partenaire.")));
  const peutEcrire = (f) => (ecrit ? f : null);
  // Check-in : la règle est une note interne ; ce qui s'envoie au client est la consigne imprimée sur son voucher, dans sa langue.
  const consigne = (p) => texteRegle(langueMessageEntreprise(reglages()) === "fr" ? p.regles.checkin_voucher_fr || p.regles.checkin_voucher : p.regles.checkin_voucher);
  const avecCheckin = partenaires.filter((p) => p.regles && ((p.regles.checkin && p.regles.checkin.length) || p.regles.checkin_voucher || p.regles.checkin_voucher_fr));
  const carteCheckin = (p) => [texte(p.regles.checkin || []), consigne(p) ? h("p", { class: "aide" }, tr("Sur le voucher du client : {texte}", { texte: consigne(p) })) : null];
  const ecritPrive = (f) => (ecrit && nets ? f : null);
  return h(
    "div",
    { class: "lst lst-sec", "data-titre": tr("Règles"), "data-large": "1" },
    teteSection({ titre: tr("Partenaires"), onglets: ongletsPartenaires("regles") }),
    h("div", { class: "entete" }, h("div", null, h("h1", null, tr("Règles des partenaires")), h("p", { class: "sous" }, modeExcursions() ? tr("Frais de parc, enfants, annulation, commissions et check-in, à relire avant de réserver.") : tr("Frais de parc, enfants, annulation, commissions et check-in, à relire avant d'envoyer un devis.")))),
    frais.length
      ? h(
          "section",
          null,
          h("h2", null, tr("Frais de parc national")),
          h("p", { class: "sous" }, modeTaxi() ? tr("Jamais inclus par les prestataires. À écrire sur chaque voucher : à payer en espèces sur place.") : modeExcursions() ? tr("Jamais inclus par les prestataires. À écrire sur chaque facture et voucher : à payer en espèces sur place.") : tr("Jamais inclus par les prestataires. À écrire sur chaque devis et voucher : à payer en espèces sur place.")),
          h("div", { class: "grille-regles" }, frais.map(carteFrais))
        )
      : null,
    section(N_("Enfants et bébés"), N_("Tranches d'âge et gratuités selon le partenaire."), avec("enfants"), (p) => texte(p.regles.enfants), { modifier: peutEcrire((p) => surFiche(p, "p-enfants")), client: (p) => texteRegle(p.regles.enfants) }),
    section(N_("Annulation"), null, avec("annulation"), (p) => texte(p.regles.annulation), { modifier: peutEcrire((p) => surFiche(p, "p-annul")), client: (p) => texteRegle(p.regles.annulation) }),
    section(N_("Commission et marge"), null, avecPrive("commissions"), (p) => texte(commissionsPartenaire(p, privePartenaire(p), true)), { modifier: ecritPrive((p) => surPrive(p, "b-commissions")) }),
    section(N_("Check-in"), null, avecCheckin, carteCheckin, { modifier: peutEcrire((p) => surFiche(p, "p-checkin")), client: consigne }),
    section(N_("Points d'embarquement"), null, avec("points_embarquement"), (p) => h("ul", { class: "liste-regles" }, p.regles.points_embarquement.map((x) => h("li", null, h("strong", null, x.lieu), ` ${x.ou}`))), { modifier: peutEcrire(surEmbarquement), client: (p) => texteRegle(p.regles.points_embarquement) }),
    section(N_("Paiement des partenaires"), N_("Comment chaque partenaire veut être payé."), avecPrive("paiement"), (p) => texte(paiementPartenaire(p, privePartenaire(p), true)), { modifier: ecritPrive((p) => surPrive(p, "b-paiement")) }),
    avec("pickups").length ? h("section", null, h("h2", null, tr("Prise en charge à l'hôtel")), h("p", { class: "sous" }, tr("Les heures de pickup sont sur la fiche de chaque compagnie : "), avec("pickups").map((p, i) => [i ? ", " : "", h("a", { href: `#/partenaire/${p.id}` }, nomPartenaire(p.id))]), ".")) : null
  );
}
