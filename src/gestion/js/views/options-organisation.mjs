// Options payantes (lot L8, migration 162) : ce que l'éditeur règle dans Administration et ce que l'agence voit dans ses Réglages.
// L'éditeur seul active ou retire une option (regler_option_organisation : confirmation, journal, effet chez l'agence à sa synchronisation
// suivante, une minute au plus, sans reconnexion). Retirer une option ne supprime rien : les données restent, masquées, et reviennent.
// L'agence voit ses options actives et, pour les autres, « Disponible sur demande » avec le moyen de contact posé par l'éditeur
// (plateforme_reglages.contact_options), jamais un prix ni une adresse écrite dans le code.
import { etat, optionPrise, organisation } from "../etat.mjs";
import { MODULES, moduleDe, moduleDeLOption } from "../modules.mjs";
import { h, champ, confirmer, toast } from "../ui.mjs";
import { tr } from "../i18n.mjs";
import { formatDate, formatHeure } from "../contexte-org.mjs";
import { blocQuotaEditeur } from "./quota-ia-editeur.mjs";
import { blocDroitsSensibles } from "./droits-sensibles-editeur.mjs";
import { blocSecondFacteurEditeur } from "./second-facteur.mjs";

const OPTIONS_VENDUES = MODULES.filter((m) => m.option);
const nomOption = (option) => tr((moduleDeLOption(option) || { nom: option }).nom);
const lienSur = (lien) => /^(https:\/\/|mailto:|tel:)/i.test(String(lien || "")) ? lien : null;

// Le contact posé par l'éditeur, relu à chaque affichage (petite table, une ligne).
async function contactOptions() {
  try {
    const r = etat.store.plateformeReglages ? await etat.store.plateformeReglages() : {};
    const c = r && r.contact_options;
    return c && lienSur(c.lien) ? { libelle: String(c.libelle || "").trim(), lien: c.lien } : null;
  } catch {
    return null;
  }
}

// ---- Agence : Réglages, onglet Écrans ----------------------------------------------------------------------------------------------------
export function sectionOptionsAgence() {
  const liste = h("div", { class: "options-liste" });
  const dessiner = (contact) => {
    liste.replaceChildren(
      ...OPTIONS_VENDUES.map((m) => {
        const active = optionPrise(m.option);
        // Une option qui dépend d'une autre (améliorations sans Assistant) : prise, mais sans effet tant que l'autre manque.
        const requis = m.requiert ? moduleDe(m.requiert) : null;
        const enAttente = active && requis && requis.option && !optionPrise(requis.option);
        // Une ligne par option, séparée de la suivante (R390-05) : nom et aide à gauche, état à droite dès que la largeur le permet
        // (environ 600 px), en dessous sur téléphone. Pas de CSS commun touché : style en ligne, couleur du jeton --bord.
        return h(
          "div",
          { class: "option-ligne", "data-option": m.option, style: "display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:.5rem 1rem;padding:.75rem 0;border-top:1px solid var(--bord)" },
          h("p", { style: "flex:1 1 16rem;margin:0" }, h("strong", null, tr(m.nom)), h("br"), h("span", { class: "aide" }, tr(m.aide))),
          enAttente
            ? h("p", { class: "aide" }, tr("Active, utilisable avec « {option} »", { option: tr(requis.nom) }))
            : active
            ? h("span", { class: "tag" }, tr("Active"))
            : h(
                "div",
                { style: "flex:0 0 auto" },
                h("p", { class: "aide", style: "margin:0 0 .25rem" }, tr("Disponible sur demande")),
                // Bouton de 44 px (classe commune « bouton secondaire ») : une cible tactile pleine, pas un lien de 16 px.
                contact ? h("a", { class: "bouton secondaire", href: contact.lien, rel: "noopener", target: contact.lien.startsWith("https://") ? "_blank" : null }, contact.libelle || tr("Nous contacter")) : null
              )
        );
      })
    );
  };
  dessiner(null);
  if (OPTIONS_VENDUES.some((m) => !optionPrise(m.option))) contactOptions().then(dessiner);
  return h(
    "fieldset",
    { class: "options-organisation" },
    h("legend", null, tr("Options de votre organisation")),
    h("p", { class: "aide" }, tr("Les options s'ajoutent à l'outil de base. Une option retirée garde vos données : elles reviennent quand elle est réactivée.")),
    liste
  );
}

// ---- Éditeur : Administration ---------------------------------------------------------------------------------------------------------
export function sectionOptionsEditeur(apres = () => {}) {
  if (!(etat.moi && etat.moi.plateforme)) return null;
  const corps = h("div");
  const journal = h("div");
  const organisations = () => [...((etat.brut && etat.brut.organisations) || [])].sort((a, b) => String(a.nom).localeCompare(String(b.nom)));
  const nomOrg = (id) => (organisations().find((o) => o.id === id) || { nom: "?" }).nom;
  const moi = (organisation() || {}).id;

  async function basculer(o, option, active) {
    const question = active
      ? tr("Activer « {option} » pour « {organisation} » ? Son équipe le verra à sa prochaine synchronisation, en une minute au plus.", { option: nomOption(option), organisation: o.nom })
      : tr("Retirer « {option} » à « {organisation} » ? L'écran disparaît chez elle en une minute au plus. Rien n'est supprimé : ses données reviennent si l'option est réactivée.", { option: nomOption(option), organisation: o.nom });
    if (!(await confirmer(question, active ? tr("Activer") : tr("Retirer"), !active))) return;
    try {
      const options = await etat.store.reglerOptionOrganisation(o.id, option, active);
      const ligne = (etat.brut.organisations || []).find((x) => x.id === o.id);
      if (ligne) ligne.options = options;
      toast(active ? tr("Option activée.") : tr("Option retirée."));
      dessiner();
      // Lot L9 (R399-05) : une option qui consomme l'IA vient d'être activée, la ligne de quota de l'agence se relit (« Quota à régler »).
      if (quotas && quotas.recharger) quotas.recharger();
      apres();
    } catch (err) {
      toast(tr("Changement impossible : {message}", { message: err.message }), true);
    }
  }

  function dessiner() {
    const orgs = organisations();
    corps.replaceChildren(
      h(
        "table",
        { class: "tableau simple options-table" },
        h("thead", null, h("tr", null, h("th", { scope: "col" }, tr("Organisation")), ...OPTIONS_VENDUES.map((m) => h("th", { scope: "col" }, tr(m.nom))))),
        h(
          "tbody",
          null,
          orgs.map((o) =>
            h(
              "tr",
              { "data-organisation": o.id },
              h("td", { "data-label": tr("Organisation") }, h("strong", null, o.nom), o.id === moi ? h("span", { class: "sous-ligne" }, tr("Votre organisation")) : null),
              ...OPTIONS_VENDUES.map((m) => {
                const active = Array.isArray(o.options) && o.options.includes(m.option);
                return h(
                  "td",
                  { "data-label": tr(m.nom) },
                  h("span", { class: active ? "tag" : "sous-ligne" }, active ? tr("Active") : tr("Inactive")),
                  " ",
                  h(
                    "button",
                    { type: "button", class: "secondaire", "aria-label": tr("{action} « {option} » pour « {organisation} »", { action: active ? tr("Retirer") : tr("Activer"), option: tr(m.nom), organisation: o.nom }), onclick: () => basculer(o, m.option, !active) },
                    active ? tr("Retirer") : tr("Activer")
                  )
                );
              })
            )
          )
        )
      ),
      h("p", { class: "aide" }, tr("Les demandes d'amélioration partent sur le dépôt de l'éditeur : elles restent réservées à l'organisation éditrice, même activées ailleurs."))
    );
    lireJournal();
  }

  async function lireJournal() {
    const lignes = etat.store.journalOptions ? await etat.store.journalOptions({ limite: 20 }).catch(() => []) : [];
    const nomPar = (id) => {
      const p = ((etat.brut && etat.brut.profils) || []).find((x) => x.user_id === id);
      return p ? p.nom || p.email : tr("l'éditeur");
    };
    journal.replaceChildren(
      h(
        "details",
        null,
        h("summary", null, tr("Journal des options ({n})", { n: lignes.length })),
        lignes.length
          ? h("ul", { class: "options-journal" }, lignes.map((l) => h("li", null, tr("{date} à {heure} · {organisation} · {option} : {avant} → {apres} · {par}", { date: formatDate(String(l.le).slice(0, 10)), heure: formatHeure(l.le), organisation: nomOrg(l.organisation_id), option: nomOption(l.option), avant: l.avant ? tr("active") : tr("inactive"), apres: l.apres ? tr("active") : tr("inactive"), par: l.par_nom || nomPar(l.par) }))))
          : h("p", { class: "aide" }, tr("Aucun changement noté."))
      )
    );
  }

  // Le moyen de contact montré aux agences pour une option inactive.
  const libelle = h("input", { id: "contact-options-libelle", type: "text", maxlength: 80, autocomplete: "off" });
  const lien = h("input", { id: "contact-options-lien", type: "text", inputmode: "url", maxlength: 300, autocomplete: "off", placeholder: tr("https://… · mailto:… · tel:…") });
  contactOptions().then((c) => {
    if (c) (libelle.value = c.libelle), (lien.value = c.lien);
  });
  const enregistrer = async () => {
    try {
      await etat.store.reglerPlateforme("contact_options", { libelle: libelle.value.trim(), lien: lien.value.trim() });
      toast(tr("Contact enregistré."));
    } catch (err) {
      toast(tr("Enregistrement impossible : {message}", { message: err.message }), true);
    }
  };
  const contact = h(
    "div",
    { class: "grille-form" },
    champ(tr("Texte du lien de contact"), libelle, tr("Par exemple « Écrire au support ». Vide : « Nous contacter ».")),
    champ(tr("Lien de contact"), lien, tr("https:, mailto: ou tel:. Montré aux agences à côté de « Disponible sur demande ». Tout vider retire le lien.")),
    h("div", { class: "actions gauche" }, h("button", { type: "button", class: "secondaire", onclick: enregistrer }, tr("Enregistrer le contact")))
  );

  dessiner();
  // Lot L9 (R399-05) : le réglage des quotas IA, ici aussi, pour un compte éditeur sans entreprise (sa seule page).
  const quotas = blocQuotaEditeur();
  return h(
    "section",
    { class: "options-editeur" },
    h("h2", null, tr("Options des organisations")),
    h("p", { class: "aide" }, tr("Vous activez les options de chaque agence après l'appel. Une option retirée masque l'écran sans rien supprimer.")),
    corps,
    journal,
    h("h3", null, tr("Contact pour une option")),
    contact,
    quotas || "",
    blocDroitsSensibles() || "",
    blocSecondFacteurEditeur()
  );
}
