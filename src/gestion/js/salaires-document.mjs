// La fiche de salaire au format A4 : le même rendu sert à l'aperçu et au PDF. En anglais (décision de Jérémy du 01.12.2026).
// Tout vient de la fiche, copiée le jour de l'émission (employeur, salarié, textes) ; seuls le logo et la couleur sont ceux d'aujourd'hui.
import { h } from "./ui.mjs";
import { compteImprime, dateImprimee, moisImprime, montantImprime, moyenDe, IMPRIME as L, MODELE_DEFAUT } from "./salaires-calc.mjs";

const lignes = (t) => String(t || "").split("\n").map((l) => l.trim()).filter(Boolean);
// Une paire « libellé : valeur » : absente quand la valeur est vide, jamais un champ vide imprimé.
const paire = (libelle, valeur) => (valeur ? [h("dt", null, libelle), h("dd", null, valeur)] : null);

export function feuilleSalaire(fiche, { apparence = {} } = {}) {
  const { employeur: e, salarie: s } = fiche;
  // Une fiche émise sans modèle (saisie directe en base) garde les textes de départ.
  const m = { ...MODELE_DEFAUT, ...(fiche.modele || {}) };
  const annulee = fiche.statut === "annulee";
  const virement = fiche.moyen === "virement";
  const frais = Number(fiche.frais) || 0;
  const compte = compteImprime(s.compte, m.afficher_compte);
  const libelleLicence = m.libelle_licence || e.licence_libelle || L.licence;
  const mois = moisImprime(fiche.periode);
  const numeroFiscal = m.libelle_numero_fiscal || L.numero_fiscal;
  const signature = (role, nom, detail) =>
    h("div", { class: "paie-signature" }, h("span", { class: "paie-trait" }), h("p", { class: "paie-role" }, role), nom ? h("p", null, nom) : null, detail ? h("p", { class: "paie-detail" }, detail) : null, h("p", { class: "paie-detail" }, L.date));

  return h(
    "div",
    { class: `sheet paie${annulee ? " annulee" : ""}`, style: apparence.couleur ? `--teal: ${apparence.couleur}` : null, lang: "en" },
    annulee ? h("p", { class: "paie-filigrane" }, L.annulee) : null,
    h(
      "header",
      { class: "paie-tete" },
      h(
        "div",
        { class: "paie-employeur" },
        apparence.logo ? h("img", { class: "paie-logo", src: apparence.logo, alt: "" }) : null,
        h("div", null,
          h("p", { class: "paie-societe" }, e.nom),
          lignes(e.adresse).map((l) => h("p", null, l)),
          e.telephone ? h("p", null, e.telephone) : null,
          e.numero_fiscal ? h("p", null, `${numeroFiscal}: ${e.numero_fiscal}`) : null,
          e.licence ? h("p", null, `${libelleLicence}: ${e.licence}`) : null)
      ),
      h(
        "div",
        { class: "paie-identite" },
        h("h1", null, m.titre),
        h("dl", null, paire(L.numero, fiche.numero || L.brouillon), paire(L.emission, dateImprimee(fiche.emise_le)), annulee ? paire(L.annulee_le, dateImprimee(fiche.annulee_jour)) : null, paire(L.remplace, fiche.remplace_numero))
      )
    ),
    h(
      "section",
      { class: "paie-montant" },
      h("div", null, h("p", { class: "paie-petit" }, L.net_mois.replace("{mois}", mois)), h("p", { class: "paie-chiffre" }, montantImprime(fiche.net, fiche.devise))),
      h("div", { class: "paie-date" }, h("p", { class: "paie-petit" }, L.paye_le), h("p", null, dateImprimee(fiche.date_paiement)))
    ),
    m.attestation ? h("p", { class: "paie-attestation" }, m.attestation) : null,
    h(
      "div",
      { class: "paie-colonnes" },
      h(
        "section",
        null,
        h("h2", null, L.salarie),
        h("dl", null,
          paire(L.nom, s.nom),
          paire(L.adresse, lignes(s.adresse).length ? lignes(s.adresse).map((l) => h("span", { class: "paie-ligne" }, l)) : ""),
          paire(numeroFiscal, s.numero_fiscal),
          paire(m.libelle_securite_sociale || L.securite_sociale, s.numero_securite_sociale),
          paire(L.matricule, s.matricule),
          paire(L.poste, s.poste),
          paire(L.entree, dateImprimee(s.date_entree)))
      ),
      h(
        "section",
        null,
        h("h2", null, L.paiement),
        h("dl", null,
          paire(L.periode, mois),
          paire(L.date_paiement, dateImprimee(fiche.date_paiement)),
          paire(L.moyen, moyenDe(fiche.moyen).imprime),
          paire(L.reference, fiche.reference),
          virement ? [paire(L.banque, s.banque), paire(L.compte, compte), paire(L.titulaire, s.titulaire)] : null)
      )
    ),
    h(
      "table",
      { class: "paie-sommes" },
      h("thead", null, h("tr", null, h("th", { scope: "col" }, L.description), h("th", { scope: "col" }, L.montant))),
      h("tbody", null,
        h("tr", null, h("td", null, L.ligne_net.replace("{mois}", mois)), h("td", null, montantImprime(fiche.net, fiche.devise))),
        // Les frais de virement ne sont pas du salaire : à part, avec le total sorti du compte, pour rapprocher le relevé bancaire.
        frais > 0 ? h("tr", { class: "paie-frais" }, h("td", null, L.ligne_frais), h("td", null, montantImprime(frais, fiche.devise))) : null),
      frais > 0 ? h("tfoot", null, h("tr", null, h("td", null, L.total), h("td", null, montantImprime(Math.round((Number(fiche.net) + frais) * 100) / 100, fiche.devise)))) : null
    ),
    fiche.note ? h("p", { class: "paie-note" }, fiche.note) : null,
    h(
      "div",
      { class: "paie-pied" },
      h("div", { class: "paie-signatures" },
        signature(L.prepare, m.prepare_par),
        signature(L.approuve, m.signataire, m.fonction_signataire),
        m.signature_salarie ? signature(L.recu, s.nom) : null),
      m.mention ? h("p", { class: "paie-mention" }, m.mention) : null
    )
  );
}
