// Rendu du devis ou de la facture au format A4. Le même rendu sert à l'aperçu et au PDF.
// Tout ce qui est propre à une entreprise (textes, logo, couleurs, coordonnées) vient de ses réglages.
import { libelleLicence } from "./noms-calc.mjs";
import { totaux, afficherSousTotal, montantDeDocument as formatMontant, formatSuisse, formatDate, equivalents, lignesEquivalents, formatNombre, montantEnDevise, acompteDu, montantLigne, montantSurPlace } from "./calc.mjs";
import { h, markup, inline } from "./ui.mjs";
import { LIBELLES_EN, LIBELLES_FR, phraseCgv, conditionsDocument, mentionTva } from "./defauts.mjs";
import { reglagesDuDocument, paiementDuDocument, infoDevise, texteOffert } from "./documents-calc.mjs";
import { langueDuDocument, civiliteImprimee, numeroFiscalImprime } from "./documents-reglages-calc.mjs";

const CIVILITES_EN = { Madame: "Mrs", Monsieur: "Mr", Mademoiselle: "Ms" };
const lignes = (texte) => (texte || "").split("\n").filter((l) => l.trim() !== "");

// Une ligne d'un document envoyé peut citer une fiche fusionnée depuis (migration 342) : le partenaire est alors celui du service réservé
// sur elle, pour que le nom imprimé ne disparaisse pas.
export function partenaireDeLigne(l, dossierId, reservations, existe) {
  if (existe(l.partenaire_id)) return l.partenaire_id;
  const r = (reservations || []).find((x) => x.dossier_id === dossierId && (x.ligne_id === l.id || ((x.details && x.details.lignes_ids) || []).includes(l.id)));
  return (r && r.partenaire_id) || l.partenaire_id;
}

export function renderDocument({ type, doc, dossier, client: clientDuJour, reglages: reglagesDuJour, recu, nomPartenaire = () => "" }) {
  // Personne effacée (migration 248) : la facture émise garde le nom et l'adresse qui y étaient imprimés, la fiche ne les a plus.
  const client = (doc && doc.contenu && doc.contenu.client_fige) || clientDuJour;
  const c = doc.contenu;
  // Un document envoyé garde l'émetteur, la banque, la devise et l'acompte du jour de son envoi (contenu.fige) : changer les réglages ne le redessine pas.
  const reglages = reglagesDuDocument(reglagesDuJour, c);
  const t = totaux(c, recu);
  const e = reglages.emetteur;
  const en = c.langue === "en";
  // Les mentions écrites ici (« pay on arrival », « Complimentary », licence) suivent la langue du document, sinon la langue des documents
  // de l'entreprise (réglage `documents.langue`, lot L7) : une entreprise qui écrit en anglais n'imprime pas de français sur sa facture.
  const enClient = en || langueDuDocument(c, reglagesDuJour) === "en";
  // Document en anglais : textes fixes anglais des réglages (ceux de la langue principale ne sont pas touchés).
  const lb = en ? { ...LIBELLES_EN, ...(reglages.libelles_en || {}) } : reglages.libelles;
  const ap = reglages.apparence;
  const detail = c.colonnes === "detail";
  const locale = type === "facture_locale";
  const estFacture = type === "facture" || locale;
  const mode = paiementDuDocument(reglagesDuJour, c);
  const numero = (c.numero || "").trim() || dossier.ref;
  const titreType = locale ? lb.facture_locale || lb.facture : estFacture ? lb.facture : lb.devis;
  const variante = conditionsDocument(reglages, c, en);

  const pct = Number(reglages.conditions.acompte_pct) || 0;
  // Devise propre au document, sinon celle de l'entreprise.
  const dev = c.devise || reglages.devise;
  // Deux équivalents : celui des conditions (« Le montant total s'élève à… ») sur le total, celui sous la barre finale sur le montant de cette barre, le reste à payer.
  const lignesEq = c.equivalents && c.equivalents.actif ? lignesEquivalents(c.equivalents, reglages.taux) : null;
  const eq = lignesEq ? equivalents(t.net, lignesEq) : [];
  // Tout est payé sur place : la barre finale annonce ce montant à la place d'un total à zéro.
  const surPlaceTotal = montantSurPlace(c);
  const toutSurPlace = surPlaceTotal > 0 && t.sousTotal === 0;
  const eqBarre = lignesEq ? equivalents(toutSurPlace ? surPlaceTotal : t.reste, lignesEq) : [];
  // Noms et symboles des devises : réglables (Réglages, Dossiers et listes), valeurs par défaut dans documents-calc.mjs.
  const texteEq = (x) => `${formatNombre(x.montant)} ${infoDevise(reglagesDuJour, x.code).symbole}`;
  const vars = {
    devise: dev,
    devise_nom: infoDevise(reglagesDuJour, dev).nom,
    acompte: pct,
    solde: 100 - pct,
    delai: reglages.conditions.delai_jours,
    total: montantEnDevise(t.net, dev, { apres: true }),
    indicatif: eq.length ? (en ? ` (approx. ${eq.map(texteEq).join(", approx. ")}, for reference only)` : ` (soit ${eq.map(texteEq).join(", soit ")}, à titre indicatif)`) : "",
    acompte_chf: formatMontant(acompteDu(t.net, pct), dev),
    entreprise: e.nom,
    cgv_url: reglages.conditions.cgv_url || "",
  };

  // Textes propres aux lignes payées directement au prestataire (pas dans les réglages : ils s'appliquent aux documents déjà enregistrés).
  // Mêmes mots que le voucher (« Pay on arrival ») : la facture et le voucher d'un service disent la même chose.
  const TXT_PLACE = enClient
    ? { court: "pay on arrival", barre: "DUE ON SITE", note_mixte: "The amount due on site is paid directly to the providers and is not included in the total above.", note_tout: "Paid directly to the providers on site.", autres: "Other services" }
    : { court: "à payer sur place", barre: "À PAYER SUR PLACE", note_mixte: "Le montant à payer sur place est réglé directement aux prestataires et n'est pas compris dans le total ci-dessus.", note_tout: "Réglé directement aux prestataires sur place.", autres: "Autres services" };
  // Le détail par prestataire : à qui le client paie quoi, une fois sur place.
  const parPrestataire = (() => {
    const m = new Map();
    for (const l of c.lignes) {
      if (!l.paye_sur_place || l.kind === "remise" || l.kind === "texte") continue;
      const nom = (l.partenaire_id && nomPartenaire(l.partenaire_id, l)) || "";
      m.set(nom, (m.get(nom) || 0) + montantLigne(l));
    }
    const nommes = [...m.entries()].filter(([nom]) => nom);
    if (!nommes.length) return [];
    return [...nommes, ...(m.has("") ? [[TXT_PLACE.autres, m.get("")]] : [])];
  })();
  const ligneDoc = (l, i) => {
    const surPlace = !!l.paye_sur_place && l.kind !== "remise" && l.kind !== "texte";
    const montant = surPlace ? montantLigne(l) : t.montants[i];
    const aMontant = l.kind === "remise" || montant !== 0 || l.unite != null || l.montant != null || !!l.texte_montant;
    const aDetail = detail && l.unite != null && l.qte != null;
    const description =
      l.kind === "remise"
        ? h("div", { class: "desc remise" }, h("strong", null, lb.remise), l.libelle ? ": " : "", l.libelle ? h("em", null, l.libelle) : null)
        : h(
            "div",
            { class: l.kind === "bloc" ? "desc bloc" : l.option_de ? "desc option" : "desc" },
            // Une option du service (26.11.2026) : sous lui, précédée de « + ».
            h("strong", null, l.option_de ? `+ ${l.libelle}` : l.libelle),
            l.intro ? ` ${l.intro}` : null,
            surPlace ? h("em", { class: "sur-place" }, ` (${TXT_PLACE.court})`) : null,
            l.puces && l.puces.length ? h("ul", null, l.puces.map((x) => h("li", null, x))) : null
          );
    const unite = aDetail ? (l.kind === "remise" && l.pct != null ? `-${l.pct}%` : formatMontant(l.unite, dev)) : l.kind === "remise" && l.pct != null ? `-${l.pct}%` : "";
    const qte = aDetail ? String(l.qte) : l.kind === "remise" && l.pct != null && detail ? "1" : "";
    return h(
      "div",
      { class: `ligne ${l.kind}${surPlace ? " place" : ""}` },
      description,
      detail ? h("div", { class: "unite" }, unite) : null,
      detail ? h("div", { class: "qte" }, qte) : null,
      // Ligne offerte : « Offert » (« Complimentary » en anglais) à la place du montant, sauf texte choisi pour cette ligne.
      h("div", { class: l.texte_montant || l.offert ? "montant txt" : "montant" }, l.texte_montant || (l.offert ? texteOffert(enClient) : aMontant ? formatMontant(montant, dev) : ""))
    );
  };

  // Les remises passent après le sous-total, les notes à la fin.
  const normales = [];
  const remises = [];
  const notes = [];
  c.lignes.forEach((l, i) => {
    if (l.kind === "texte") notes.push(h("p", { class: "note" }, l.libelle));
    else (l.kind === "remise" ? remises : normales).push(ligneDoc(l, i));
  });
  if (surPlaceTotal > 0) notes.unshift(h("p", { class: "note" }, toutSurPlace ? TXT_PLACE.note_tout : TXT_PLACE.note_mixte));
  const sousTotal = afficherSousTotal(c, recu);

  const barre = (libelle, valeur, classe) => h("div", { class: `barre ${classe}` }, h("span", { class: "barre-libelle" }, libelle), h("span", { class: "barre-valeur" }, valeur));
  const tvaTexte = c.tva ? mentionTva(reglages.conditions, en) : "";

  // Pied de page : coordonnées, informations de paiement et QR code, selon ce qui est renseigné.
  const paiementLignes = lignes(mode.texte);
  const complet = c.pied === "qr";
  const avecQr = complet && !!mode.qr_image && !toutSurPlace;
  const colonnes = [];
  if (lignes(e.contact).length) colonnes.push(h("div", { class: "pied-col" }, h("h4", null, lb.coordonnees), lignes(e.contact).map((l) => h("p", null, l))));
  if (!toutSurPlace && (complet ? paiementLignes.length : lb.pied_court)) colonnes.push(h("div", { class: "pied-col" }, h("h4", null, lb.infos_paiement), complet ? paiementLignes.map((l) => h("p", null, inline(l))) : h("p", { class: "italique" }, lb.pied_court)));
  if (avecQr) colonnes.push(h("div", { class: "pied-col wise" }, lb.qr_titre ? h("h4", null, lb.qr_titre) : null, h("div", { class: "qr-ligne" }, h("img", { src: mode.qr_image, alt: "QR code" }), mode.qr_pseudo ? h("span", { class: "pseudo" }, mode.qr_pseudo) : null)));

  // Une facture sans lien vers des CGV (Secret, Taxi) n'imprime pas de phrase qui renvoie à des conditions absentes. ZTP a son lien : rien ne change.
  const cgvUrl = (reglages.conditions.cgv_url || "").trim();
  // Une phrase de facture écrite par l'entreprise (par exemple sa politique d'annulation) reste imprimée, sans lien.
  // Lot L7 : un devis non plus n'imprime pas la phrase d'acceptation des CGV livrée par défaut quand l'entreprise n'a pas de lien vers ses
  // CGV (une agence neuve signait sinon des conditions qui n'existent pas). Une phrase écrite par l'entreprise reste imprimée.
  const phraseLivree = [LIBELLES_FR.cgv, LIBELLES_EN.cgv].includes(lb.cgv);
  const phraseDesCgv = !cgvUrl && (estFacture ? !(lb.cgv_facture || "").trim() : phraseLivree) ? "" : phraseCgv(lb, { estFacture, en, cgvUrl });
  const cgvTexte = c.cgv === false || !phraseDesCgv ? null : h("div", { class: "cgv" }, markup(phraseDesCgv, vars));

  const centre = ap.entete === "centre";
  const fiscal = numeroFiscalImprime(reglages, c, enClient);
  // Au-delà de ce que l'en-tête tient à sa hauteur d'origine, la référence et la date suivent l'adresse avec un blanc (document.css).
  const lignesEmetteur = lignes(e.adresse).length + [e.telephone, e.licence, fiscal, e.sous_titre].filter(Boolean).length;
  const refTexte = `${estFacture ? lb.ref_facture : lb.ref_devis} ${numero}`;
  const dateTexte = `${lb.date_emission} ${formatDate(doc.date_emission)}`;
  // Civilité imprimée ou non : réglage `documents.civilite` de l'entreprise (lot L7). Sans civilité, une valeur laissée par l'ancien
  // formulaire (« Madame » par défaut) ne s'imprime pas.
  const sansCivilite = !civiliteImprimee(reglages);
  // R394-13 : sur un document en anglais, une civilité française de la liste s'écrit en anglais (« Madame » ne s'imprime plus devant le
  // nom d'un client sur une facture anglaise) ; une autre civilité reste telle qu'écrite.
  const civilite = client && enClient ? CIVILITES_EN[client.civilite] || client.civilite : client && client.civilite;
  const nomClient = client ? [sansCivilite ? "" : civilite, [client.prenom, client.nom].filter(Boolean).join(" "), ...lignes(client.adresse)].filter(Boolean) : [];

  return h(
    "div",
    { class: `sheet ${detail ? "detail" : "total"}${centre ? " entete-centre" : ""}${formatSuisse() ? "" : " centimes"}`, style: `--teal: ${ap.couleur}; --teal-clair: ${ap.couleur_clair}` },
    h(
      "header",
      { class: `sheet-tete${centre ? " centre" : ""}${lignesEmetteur > 4 ? " long" : ""}` },
      centre ? null : h("p", { class: "sheet-ref" }, refTexte),
      ap.logo ? h("img", { class: "sheet-logo", src: ap.logo, alt: e.nom }) : null,
      centre ? null : ap.titre_image ? h("img", { class: "sheet-titre", src: ap.titre_image, alt: e.nom }) : h("p", { class: "sheet-titre-texte" }, ap.titre_texte || e.nom),
      ap.type_images && ap.type_images[estFacture ? "facture" : "devis"] && !(locale && lb.facture_locale) ? h("img", { class: "sheet-type", src: ap.type_images[estFacture ? "facture" : "devis"], alt: titreType }) : h("p", { class: "sheet-type-texte" }, titreType),
      h(
        "div",
        { class: "sheet-emetteur" },
        h("strong", null, e.nom.toUpperCase()),
        e.sous_titre ? h("span", { class: "sous-titre" }, e.sous_titre.toUpperCase()) : null,
        lignes(e.adresse).map((l) => h("p", null, l)),
        e.telephone ? h("p", null, e.telephone) : null,
        e.licence ? h("p", { class: "sheet-licence" }, `${libelleLicence(e, enClient)}: ${e.licence}`) : null,
        fiscal ? h("p", { class: "sheet-fiscal" }, fiscal) : null
      ),
      h(
        "div",
        { class: "sheet-client" },
        lb.facture_a && client ? h("p", { class: "etiquette" }, lb.facture_a) : null,
        nomClient.map((l) => h("p", { class: "gras" }, l)),
        client && client.telephone ? h("p", null, client.telephone) : null,
        c.prestataire && c.prestataire.trim() ? [lb.prestataire ? h("p", { class: "etiquette separe" }, lb.prestataire) : null, h("p", { class: lb.prestataire ? "gras" : "gras separe" }, c.prestataire.trim())] : null
      ),
      centre ? h("div", { class: "sheet-refdate" }, h("p", null, refTexte), h("p", null, dateTexte)) : h("p", { class: "sheet-date" }, dateTexte)
    ),
    h(
      "main",
      { class: "sheet-corps" },
      h("div", { class: "bandeau" }, h("div", { class: "bandeau-titre" }, c.bandeau), detail ? h("div", { class: "unite" }, lb.unite) : null, detail ? h("div", { class: "qte" }, lb.qte) : null, h("div", { class: "montant" }, lb.colonne_montant || lb.total)),
      h("div", { class: "lignes" }, normales),
      sousTotal ? barre(lb.sous_total, formatMontant(t.sousTotal, dev), "clair") : null,
      sousTotal && (remises.length || t.recu > 0)
        ? h(
            "div",
            { class: "lignes sous" },
            remises,
            t.recu > 0
              ? h("div", { class: "ligne recu" }, h("div", { class: "desc" }, h("strong", null, c.libelle_recu || lb.montant_recu)), detail ? h("div", { class: "unite" }) : null, detail ? h("div", { class: "qte" }) : null, h("div", { class: "montant" }, formatMontant(-t.recu, dev)))
              : null
          )
        : null,
      toutSurPlace ? barre(TXT_PLACE.barre, formatMontant(surPlaceTotal, dev), "fonce") : barre(lb.total_final || lb.total, formatMontant(t.reste, dev), "fonce"),
      surPlaceTotal > 0 && !toutSurPlace ? barre(TXT_PLACE.barre, formatMontant(surPlaceTotal, dev), "clair") : null,
      parPrestataire.length ? h("ul", { class: "place-detail" }, parPrestataire.map(([nom, montant]) => h("li", null, h("span", null, nom), h("span", null, formatMontant(montant, dev))))) : null,
      eqBarre.length ? h("p", { class: "equivalent" }, `${lb.equivalent} ${eqBarre.map(texteEq).join(" · ")}`) : null,
      tvaTexte ? h("p", { class: "tva" }, tvaTexte) : null,
      lb.note_devise ? h("div", { class: "tva devise" }, markup(lb.note_devise, vars)) : null,
      notes,
      h(
        "section",
        { class: "conditions" },
        // Tout est payé sur place : ni jour de règlement ni coordonnées de virement à annoncer.
        !toutSurPlace && (variante.corps || variante.cloture) ? h("h3", null, lb.conditions) : null,
        !toutSurPlace && variante.corps ? h("div", { class: "texte" }, markup(variante.corps, vars)) : null,
        !toutSurPlace && variante.cloture ? h("div", { class: "texte cloture" }, markup(variante.cloture, vars)) : null,
        cgvTexte,
        estFacture || !lb.signature_1 ? null : h("p", { class: "signature" }, h("strong", null, lb.signature_1), h("br"), h("strong", null, h("em", null, lb.signature_2)))
      )
    ),
    h("footer", { class: `sheet-pied ${avecQr ? "qr" : "email"}${colonnes.length === 1 ? " seul" : ""}` }, colonnes, lb.pied_note ? h("div", { class: "pied-note" }, markup(lb.pied_note, vars)) : null)
  );
}
