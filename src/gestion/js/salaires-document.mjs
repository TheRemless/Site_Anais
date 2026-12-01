// La fiche de salaire au format A4 : le même rendu sert à l'aperçu et au PDF. En anglais (décision de Jérémy du 01.12.2026).
// Même mise en page que les devis et factures (document.mjs, classes .sheet de document.css) : référence, logo, titre de la marque, type de
// document en capitales espacées, société à gauche, destinataire à droite, bandeau, lignes, barres de total et pied de page.
// Les données et les textes viennent de la fiche, copiés le jour de l'émission ; l'apparence (logo, titre, couleurs, en-tête) est celle
// d'aujourd'hui, comme sur les factures.
import { h } from "./ui.mjs";
import { compteImprime, dateImprimee, moisImprime, montantImprime, moyenDe, IMPRIME as L, MODELE_DEFAUT } from "./salaires-calc.mjs";

const lignes = (t) => String(t || "").split("\n").map((l) => l.trim()).filter(Boolean);
// « Libellé: valeur » : absent quand la valeur est vide, jamais un champ vide imprimé.
const mention = (libelle, valeur) => (valeur ? h("p", null, `${libelle}: ${valeur}`) : null);

export function feuilleSalaire(fiche, { apparence: ap = {} } = {}) {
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
  const centre = ap.entete === "centre";
  const reference = `${L.numero} ${fiche.numero || L.brouillon}`;
  const dates = [
    mention(L.emission, dateImprimee(fiche.emise_le)),
    annulee ? mention(L.annulee_le, dateImprimee(fiche.annulee_jour)) : null,
    mention(L.remplace, fiche.remplace_numero),
  ];
  const ligne = (libelle, montant, genre = "") =>
    h("div", { class: `ligne ${genre}`.trim() }, h("div", { class: genre ? `desc ${genre}` : "desc" }, h("strong", null, libelle)), h("div", { class: "montant" }, montantImprime(montant, fiche.devise)));
  const barre = (libelle, montant, classe) =>
    h("div", { class: `barre ${classe}` }, h("span", { class: "barre-libelle" }, libelle), h("span", { class: "barre-valeur" }, montantImprime(montant, fiche.devise)));
  const signature = (role, nom, detail) =>
    h("div", { class: "paie-signature" }, h("span", { class: "paie-trait" }), h("p", { class: "paie-role" }, role), nom ? h("p", null, nom) : null, detail ? h("p", null, detail) : null, h("p", { class: "paie-date" }, L.date));
  const versement = [mention(L.moyen, moyenDe(fiche.moyen).imprime), mention(L.date_paiement, dateImprimee(fiche.date_paiement)), mention(L.reference, fiche.reference)];
  const banque = virement ? [mention(L.banque, s.banque), mention(L.compte, compte), mention(L.titulaire, s.titulaire)].filter(Boolean) : [];

  return h(
    "div",
    { class: `sheet total paie${centre ? " entete-centre" : ""}${annulee ? " annulee" : ""}`, style: [ap.couleur && `--teal: ${ap.couleur}`, ap.couleur_clair && `--teal-clair: ${ap.couleur_clair}`].filter(Boolean).join("; ") || null, lang: "en" },
    annulee ? h("p", { class: "paie-filigrane" }, L.annulee) : null,
    h(
      "header",
      { class: `sheet-tete${centre ? " centre" : ""}` },
      centre ? null : h("p", { class: "sheet-ref" }, reference),
      ap.logo ? h("img", { class: "sheet-logo", src: ap.logo, alt: "" }) : null,
      centre ? null : ap.titre_image ? h("img", { class: "sheet-titre", src: ap.titre_image, alt: e.nom }) : h("p", { class: "sheet-titre-texte" }, ap.titre_texte || e.nom),
      h("h1", { class: "sheet-type-texte" }, m.titre),
      // Les deux blocs suivent le flux (et non une hauteur fixe) : une adresse et deux numéros ne chevauchent jamais la date.
      h(
        "div",
        { class: "paie-parties" },
        h(
          "div",
          { class: "sheet-emetteur" },
          h("strong", null, e.nom.toUpperCase()),
          lignes(e.adresse).map((l) => h("p", null, l)),
          e.telephone ? h("p", null, e.telephone) : null,
          mention(numeroFiscal, e.numero_fiscal),
          mention(libelleLicence, e.licence),
          h("div", { class: "sheet-refdate" }, centre ? h("p", null, reference) : null, dates)
        ),
        h(
          "div",
          { class: "sheet-client" },
          h("p", { class: "etiquette" }, L.salarie),
          h("p", { class: "gras" }, s.nom),
          lignes(s.adresse).map((l) => h("p", { class: "gras" }, l)),
          mention(numeroFiscal, s.numero_fiscal),
          mention(m.libelle_securite_sociale || L.securite_sociale, s.numero_securite_sociale),
          mention(L.matricule, s.matricule),
          mention(L.poste, s.poste),
          mention(L.entree, dateImprimee(s.date_entree))
        )
      )
    ),
    h(
      "main",
      { class: "sheet-corps" },
      h("div", { class: "bandeau" }, h("div", { class: "bandeau-titre" }, L.bandeau.replace("{mois}", mois)), h("div", { class: "montant" }, L.montant)),
      h("div", { class: "lignes" }, ligne(L.ligne_net.replace("{mois}", mois), fiche.net)),
      barre(L.barre_net, fiche.net, "fonce"),
      // Les frais de virement ne sont pas du salaire : sous le net, avec le total sorti du compte, pour rapprocher le relevé bancaire.
      frais > 0
        ? [h("div", { class: "lignes sous" }, ligne(L.ligne_frais, frais, "remise")), barre(L.total, Math.round((Number(fiche.net) + frais) * 100) / 100, "clair")]
        : null,
      h(
        "section",
        { class: "conditions" },
        m.attestation || fiche.note ? h("h3", null, L.confirmation) : null,
        m.attestation ? h("div", { class: "texte" }, h("p", null, m.attestation)) : null,
        fiche.note ? h("div", { class: "texte cloture" }, lignes(fiche.note).map((l) => h("p", null, l))) : null
      ),
      h("div", { class: "paie-signatures" },
        signature(L.prepare, m.prepare_par),
        signature(L.approuve, m.signataire, m.fonction_signataire),
        m.signature_salarie ? signature(L.recu, s.nom) : null)
    ),
    h(
      "footer",
      { class: `sheet-pied email${banque.length ? "" : " seul"}` },
      h("div", { class: "pied-col" }, h("h4", null, L.paiement), versement),
      banque.length ? h("div", { class: "pied-col" }, h("h4", null, L.banque_titre), banque) : null,
      m.mention ? h("div", { class: "pied-note" }, h("p", null, m.mention)) : null
    )
  );
}
