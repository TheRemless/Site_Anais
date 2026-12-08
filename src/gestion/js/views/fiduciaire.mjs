// Factures pour la fiduciaire (migration 28) : une facture par service, adressée à l'entreprise prestataire, pour la seule part qui revient à l'agence.
// Deux présentations d'un même écran :
//   • complet (droit « fiduciaire.gerer » : Anaïs, Jérémy) : filtres, calcul, écarts, avoirs, services à revoir ;
//   • simple (« fiduciaire.preparer » seul : Mook) : en thaï, deux blocs, aucun net, aucune information qu'elle n'a pas à décider.
// Les montants viennent de la base (le navigateur ne choisit jamais un montant) ; l'écran n'affiche que ce qu'elle renvoie.
// Chaque entreprise ne montre que ses services et ses factures : Secret dans Secret, VIP Taxi Lanta dans Taxi (Jérémy, 12.11.2026).
// La base renvoie tout ce que la personne a le droit de voir, toutes entreprises confondues : le tri se fait ici, sur l'entreprise ouverte.
// Taxi n'émet pas de factures pour la fiduciaire (Jérémy, 17.11.2026) : chaque entreprise a un réglage « actif », réglable en bas de cet écran,
// avec la date de départ, les préfixes des numéros, les titres et les mots du libellé (bloc réservé à qui a « gérer » et « réglages »).
import { boutonsManque, noterPrixConverti } from "./fiduciaire-actions.mjs";
import { etat } from "../etat.mjs";
import { h, modal, toast, barreAction, confirmer, champ } from "../ui.mjs";
import { aujourdhui, formatDate } from "../calc.mjs";
import { contexteEntreprise } from "../contexte-entreprise.mjs";
import { facturesAPreparer } from "../comptabilite-calc.mjs";
import { normaliser } from "../mobile-calc.mjs";
import { rechercherFactures, trierFactures } from "../fiduciaire-liste-calc.mjs";
import { reglagesFid, formaterNumero, FID_DEFAUT } from "../fiduciaire-calc.mjs";
import { TH, texteManque, netAZero, remplir, MANQUE } from "../fiduciaire-textes.mjs";
import { resteNet } from "../paiements-partenaire-calc.mjs";
import { fabriquerPdfFactures, feuilleFacture } from "./fiduciaire-pdf.mjs";
import { ongletsFiduciaire, lienService } from "./fiduciaire-onglets.mjs";
import { relevesAllumes } from "../releves-calc.mjs";
import { apercuA4, vide } from "./commun.mjs";
import { serviceSupprime, carteServiceSupprime } from "./fiduciaire-supprime.mjs";
import { partageFichiers, partager, enregistrer } from "./partage.mjs";
import { tr, N_, pluriel, enThai, langueActive } from "../i18n.mjs";
import { chargerFeuille } from "./liste-filtrable.mjs";

// Libellés des champs du bloc de réglages (fonctions : la langue de l'interface peut changer après le chargement du module).
const LIBELLES_REGLAGES = {
  prefixe_facture: () => tr("Préfixe des factures"),
  prefixe_avoir: () => tr("Préfixe des avoirs"),
  titre_facture: () => tr("Titre d'une facture"),
  titre_avoir: () => tr("Titre d'un avoir"),
  ref_facture: () => tr("Devant le numéro d'une facture"),
  ref_avoir: () => tr("Devant le numéro d'un avoir"),
  mot_commission: () => tr("Début du libellé d'une commission"),
  mot_marge: () => tr("Début du libellé d'une marge"),
};

const jjmmaaaa = (iso) => (iso ? iso.slice(0, 10).split("-").reverse().join("/") : "");

// Une archive de factures en cours vaut pour toute l'application : revenir sur l'écran n'en lance pas une seconde (R468-11).
let archiveEnCours = null;
// Les refus du dernier « Tout créer », par entreprise : la liste se relit, même après être allé voir un service (R468-14).
const refusParEntite = new Map();
// Les tris des factures émises : [clé, colonne].
const TRIS_FACTURES = [["date", N_("Date")], ["numero", N_("Numéro")], ["destinataire", N_("Destinataire")], ["montant", N_("Montant")]];

// `cx` : l'entreprise montrée (l'active par défaut). `integre` : posé par l'écran Comptabilité, qui porte le titre, le mois et les onglets :
// { mois (null : tout), nomMois, voir, seul(noeud) }. Les identifiants des champs portent alors l'entreprise : deux blocs peuvent être à l'écran.
export async function vueFiduciaire({ cx = contexteEntreprise(), integre = null } = {}) {
  const { peut, reglages, enregistrerReglages, formatMontant, netReservation } = cx;
  const entiteActive = cx.entite;
  const id_ = (x) => (integre ? `${x}-${cx.id}` : x);
  // Depuis l'écran Comptabilité, un service s'ouvre dans son entreprise et le retour ramène ici.
  const sortie = (adresse) => (integre ? integre.lien(adresse) : adresse);
  // L'écran simple (sans le droit « gérer ») suit les droits ; sa langue suit le compte (lot L16) : thaï pour une personne en « th »,
  // texte de l'interface sinon (le texte français passe déjà par tr). L'écran complet n'a pas de textes thaïs : anglais en « th ».
  const simple = !peut("fiduciaire.gerer");
  const thai = simple && enThai();
  // Le choix par mois et par cases (« À préparer ») n'a pas de textes thaïs : l'écran de Mook reste tel quel.
  if (!thai) chargerFeuille("liste-filtrable", "css/liste-filtrable.css");
  const t = (cle, traduit, vars) => (thai ? remplir(TH[cle].th, vars) : traduit);
  const date = (iso) => (simple ? jjmmaaaa(iso) : formatDate(iso));
  const titre = t("titre", tr("Factures pour la fiduciaire"));
  const racine = h("div", { "data-titre": titre, "data-large": true, class: "fiduciaire", lang: thai ? "th" : undefined });
  const etatEcran = { recherchePrep: "", moisPrep: "", cochesPrep: new Set(), tri: { cle: "", sens: 1 }, filtres: { mois: "", recherche: "", envoyee: simple || (integre && integre.voir === "envoi") ? "non" : "" }, choisies: new Set(), liste: [], preparer: [], occupe: false, nbPrep: integre ? 6 : 12, nbEmises: integre ? 6 : 30, reglagesOuverts: false, m36: null, progres: "" };

  async function charger() {
    const liste = await etat.store.fiduciaireListe();
    if (liste === null) return false;
    const ici = (x) => x.entite_id === cx.id;
    etatEcran.liste = liste.filter(ici);
    etatEcran.preparer = (await etat.store.fiduciaireAPreparer()).filter(ici);
    // Les réglages de l'écran n'ont d'effet qu'avec la migration 36 (préfixes, titres, mots, émetteur, entreprise active).
    if (etatEcran.m36 === null) etatEcran.m36 = etat.store.fiduciaireMigration36 ? await etat.store.fiduciaireMigration36() : true;
    return true;
  }

  async function agir(travail, succes) {
    if (etatEcran.occupe) return;
    etatEcran.occupe = true;
    rendre();
    let retour;
    let erreur = null;
    try {
      retour = await travail();
    } catch (err) {
      erreur = err;
    }
    // Le rechargement est séparé de l'action : une action réussie n'est jamais annoncée comme un échec parce que la liste n'a pas pu se rafraîchir.
    let rechargement = null;
    try {
      await charger();
    } catch (err) {
      rechargement = err;
    }
    if (erreur) toast(thai ? remplir(TH.echec.th, { erreur: erreur.message }) : erreur.message, true);
    else if (succes) toast(succes(retour));
    if (rechargement) toast(thai ? remplir(TH.echec.th, { erreur: rechargement.message }) : tr("L'action est faite, mais la liste n'a pas pu être rechargée : {erreur}", { erreur: rechargement.message }), true);
    etatEcran.occupe = false;
    rendre();
  }

  // « Revoir le calcul » : le détail, nets compris, pour les responsables qui ont le droit « nets ».
  async function revoirCalcul(ligne) {
    let c;
    try {
      c = await etat.store.fiduciaireCalcul(ligne.reservation_id);
    } catch (err) {
      return toast(err.message, true);
    }
    const m = (v) => (v === null || v === undefined ? "–" : formatMontant(v, ligne.devise));
    const d = (v) => (v ? formatDate(v) : "–");
    const lignes = c.cas === "sur_place"
      ? [[tr("Service payé"), tr("sur place, chez le prestataire")], [tr("Commission prévue"), m(c.commission_prevue)], [tr("Commission reçue"), m(c.commission_recue)], [tr("Reçue le"), d(c.commission_recue_le)]]
      : [[tr("Service payé"), tr("chez nous")], [tr("Prix de vente (payé par le client)"), c.devise_vente ? formatMontant(c.montant_vente, c.devise_vente) : m(c.montant_vente)], [tr("Net prévu au prestataire"), m(c.net_prevu)], [tr("Net payé au prestataire"), m(c.net_paye)], [tr("Prestataire payé le"), d(c.paye_le)]];
    if (c.cas !== "sur_place" && c.devise_vente) lignes.splice(2, 0, [tr("Prix de vente en {devise}", { devise: ligne.devise }), m(c.vente_convertie)]);
    if (c.cas !== "sur_place" && Number(c.remise) > 0) lignes.splice(2, 0, [tr("Part de la remise de la facture du client"), `− ${m(c.remise)}`]);
    if (c.dossier_annule && c.cas !== "sur_place") lignes.push([tr("Dossier"), tr("annulé : aucune marge, le déjà facturé s'annule par un avoir")]);
    lignes.push([tr("Montant qui revient à l'agence"), m(c.cible)], [tr("Déjà facturé"), m(c.deja_facture)], [tr("Date de la facture"), d(c.date)]);
    if (c.manque && c.manque.length) lignes.push([tr("Ce qui manque"), c.manque.map((x) => texteManque(x, m(resteNet(c.net_prevu, c.net_paye)), netAZero(c))).join(" ; ")]);
    const fermer = modal(
      tr("Calcul de la facture"),
      h("div", { class: "modal-corps" }, h("p", { class: "aide" }, ligne.libelle), h("dl", { class: "calcul-fiduciaire" }, lignes.map(([a, b]) => [h("dt", null, a), h("dd", null, b)])),
        // Chaque manque a son action (retour du 02.12.2026) : la fenêtre se ferme, l'action s'ouvre, puis la liste se relit.
        c.manque && c.manque.length ? boutonsManque({ reservation_id: ligne.reservation_id, manque: c.manque, date_service: ligne.date_service }, { cx, vers: sortie, apres: () => { fermer(); charger().then(() => rendre()); } }) : null,
        h("div", { class: "actions" },
          c.devise_vente && c.vente_convertie !== null && c.vente_convertie !== undefined ? h("button", { class: "secondaire", type: "button", onclick: () => { fermer(); noterPrixConverti(ligne.reservation_id, { cx, apres: () => charger().then(() => rendre()) }); } }, tr("Corriger le prix converti")) : null,
          h("button", { class: "principal", type: "button", onclick: () => fermer() }, tr("Fermer"))))
    );
  }

  function ouvrirApercu(facture) {
    const fermer = modal(
      facture.numero,
      h("div", { class: "modal-corps" }, apercuA4(() => feuilleFacture(facture)).zone, h("div", { class: "actions" }, h("button", { class: "secondaire", type: "button", onclick: () => fermer() }, t("fermer", tr("Fermer"))))),
      { large: true }
    );
  }

  // Le libellé d'une facture est en anglais, pour la fiduciaire. À l'écran, la carte parle du service : son nom, le client, le dossier et la date.
  const titreCarte = (l) => {
    const r = !simple && cx.db.reservations.find((x) => x.id === l.reservation_id);
    const d = r && cx.dossierDe(r.dossier_id);
    const c = d && cx.clientDe(d.client_id);
    return r ? [h("h3", { title: l.libelle }, r.libelle), h("p", { class: "ligne-service" }, [c && [c.prenom, c.nom].filter(Boolean).join(" "), d && d.ref, r.date_service && formatDate(r.date_service)].filter(Boolean).join(", "))] : h("h3", null, l.libelle);
  };
  // Une facture que « Créer » peut émettre : complète, et à qui l'adresser.
  const creable = (l) => l.type === "facture" && !!l.destinataire_nom && !!l.destinataire_adresse;
  const cleDe = (l) => `${l.reservation_id}|${l.destinataire_cle || ""}`;
  const carteAPreparer = (l) => {
    if (serviceSupprime(l)) return carteServiceSupprime(l, { agir, occupe: etatEcran.occupe, numeroDe: (id) => (etatEcran.liste.find((x) => x.id === id) || {}).numero });
    const manqueDest = !l.destinataire_nom ? t("sans_prestataire", tr("Ce service n'a pas de prestataire : l'ajouter à la réservation.")) : !l.destinataire_adresse ? t("adresse_manque", tr("L'adresse de {nom} manque dans sa fiche partenaire.", { nom: l.destinataire_nom }), { nom: l.destinataire_nom }) : null;
    const est_avoir = l.type === "avoir";
    const revoir = l.a_revoir && !l.type;
    const ancien = (l.manque || []).includes("partenaire_change");
    // Dossier en devise étrangère sans prix converti : rien à créer tant qu'il n'est pas noté (migration 285).
    const aConvertir = !l.type && !revoir && (l.manque || []).includes("prix_vente_devise");
    // Le service d'une ligne « à revoir » : la correction se fait dans son dossier, l'avoir passe en second (relecture R446-03).
    const resa = revoir && !ancien ? cx.db.reservations.find((x) => x.id === l.reservation_id) || null : null;
    const detail = [];
    detail.push(h("p", { class: "ligne-a" }, h("span", { class: "etiquette" }, t("a", tr("À"))), " ", h("strong", null, l.destinataire_nom || "–")));
    if (l.date_cible) detail.push(h("p", { class: "ligne-date" }, h("span", { class: "etiquette" }, t("recu_le", tr("Reçu le"))), " ", date(l.date_cible)));
    if (!simple) {
      detail.push(h("p", { class: "ligne-cas" }, l.cas === "sur_place" ? tr("Commission reçue du prestataire") : tr("Marge : prix de vente moins net payé")));
      if (l.ecart !== null && l.ecart !== undefined && Number(l.ecart) !== 0) {
        // Reçue en partie et pas soldée : le reste est attendu, ce n'est pas un écart (relecture R446-B07).
        const service = cx.db.reservations.find((x) => x.id === l.reservation_id);
        const recu = service ? netReservation(service) : null;
        const enPartie = Number(l.ecart) < 0 && !!recu && !recu.commission_recue_le && !!recu.commission_partielle_le;
        detail.push(h("p", { class: "ligne-ecart" }, enPartie ? tr("Commission reçue en partie, il reste {montant} à recevoir", { montant: formatMontant(-l.ecart, l.devise) }) : tr("Écart avec la commission prévue : {ecart}", { ecart: formatMontant(l.ecart, l.devise) })));
      }
      if (ancien) detail.push(h("p", { class: "avertissement" }, tr("Le prestataire de ce service a changé. {nom} a déjà reçu une facture de {montant} pour ce service : annulez-la par un avoir. La facture au nouveau prestataire se prépare à part, pour le montant entier.", { nom: l.destinataire_nom || "–", montant: formatMontant(l.deja_facture, l.devise) })));
      else if (revoir) {
        // Un versement annulé ou un net remonté après la facture : elle redevient juste dès que le paiement est noté, pas besoin d'avoir.
        const impaye = (l.manque || []).some((x) => x === "prestataire_partiel" || x === "prestataire_non_paye");
        // Seul le client n'a pas tout payé (un service ajouté à un dossier déjà soldé et facturé) : il faut d'abord encaisser (relectures R446-07 et B13).
        const aEncaisser = (l.manque || []).length === 1 && l.manque[0] === "client_non_solde";
        // Seul le prix converti manque ou ne vaut plus : le dire tel quel, sans la liste des motifs.
        const aRedire = (l.manque || []).join() === "prix_vente_devise";
        const phrase = aRedire
          ? tr("Déjà facturé. Le prix converti manque ou le prix de vente a changé : notez-le, l'écran dira ensuite s'il faut un complément ou un avoir.")
          : aEncaisser
          ? tr("Déjà facturé. Le client n'a pas tout payé dans ce dossier, par exemple après l'ajout d'un service. Pas d'avoir à faire pour l'instant : encaissez le reste, l'écran dira ensuite s'il faut un complément ou un avoir.")
          : impaye
          ? tr("Déjà facturé, mais le prestataire n'est pas noté payé en entier. Deux causes possibles : un paiement reste à noter, ou le net prévu du service est à corriger. Corrigez le dossier, l'écran dira ensuite s'il faut un complément ou un avoir.")
          : tr("Déjà facturé, mais le calcul ne permet plus de dire ce qui revient à l'agence. Corrigez la réservation ou ses montants, puis un avoir se proposera.");
        const net = resa && peut("partenaires.nets") ? netReservation(resa) : null;
        const reste = net ? resteNet(net.net_prevu, net.net_paye) : 0;
        const motifs = (l.manque || []).map((x) => texteManque(x, reste > 0 ? formatMontant(reste, l.devise) : null, netAZero(net))).join(" ; ");
        detail.push(h("p", { class: "avertissement" }, phrase, motifs && !aEncaisser && !aRedire ? ` ${motifs}.` : null));
      }
      if (est_avoir) detail.push(h("p", { class: "avertissement" }, tr("Le montant facturé est supérieur à ce qui revient à l'agence : un avoir ramène le total au bon montant.")));
    }
    if (manqueDest && !revoir) detail.push(h("p", { class: "avertissement" }, manqueDest));
    const annulerTout = () => agir(async () => {
      const question = ancien
        ? tr("Annuler par un avoir à {nom} les {montant} déjà facturés pour ce service ? L'avoir est définitif.", { nom: l.destinataire_nom || "–", montant: formatMontant(l.deja_facture, l.devise) })
        : tr("Annuler par un avoir les {montant} déjà facturés pour ce service ? L'avoir est définitif.", { montant: formatMontant(l.deja_facture, l.devise) });
      if (!(await confirmer(question, tr("Émettre l'avoir"), true))) return null;
      return etat.store.fiduciaireAnnuler(l.reservation_id, null, l.destinataire_cle || null);
    }, (id) => { const f = id && etatEcran.liste.find((x) => x.id === id); return f ? tr("Avoir {numero} émis.", { numero: f.numero }) : ""; });
    // Une facture bloquée se débloque ici : l'adresse du partenaire, ou le prestataire du service (RC-C04). En thaï, pas encore de texte relu.
    const service = cx.db.reservations.find((x) => x.id === l.reservation_id);
    const idPartenaire = !l.destinataire_nom || String(l.destinataire_cle || "").startsWith("nom:") ? null : l.destinataire_cle || (service && service.partenaire_id);
    const reparer = !manqueDest || revoir || thai ? null
      : !l.destinataire_nom ? (service && peut("dossiers.ecrire") ? h("a", { class: "bouton principal", href: sortie(`${lienService(service)}&modifier=prestataire`) }, tr("Choisir le prestataire")) : null)
      : idPartenaire && cx.partenaireDe(idPartenaire) && peut("partenaires.ecrire") ? h("button", { class: "principal", type: "button", onclick: async () => (await import("./comptabilite-gestes.mjs")).completerAdresse(cx.id, idPartenaire, () => charger().then(() => rendre())) }, tr("Ajouter l'adresse")) : null;
    if (aConvertir) detail.push(h("p", { class: "avertissement" }, tr(MANQUE.prix_vente_devise)));
    const bouton = aConvertir
      ? (!simple && peut("partenaires.nets") && peut("fiduciaire.gerer") ? h("button", { class: "principal", type: "button", onclick: () => noterPrixConverti(l.reservation_id, { cx, apres: () => charger().then(() => rendre()) }) }, tr("Noter le prix converti")) : null)
      : revoir
      ? (!simple
          ? [
              // Il ne manque que le prix converti : le noter d'abord, l'avoir n'est pas le bon geste.
              (l.manque || []).includes("prix_vente_devise") && peut("partenaires.nets") && peut("fiduciaire.gerer") ? h("button", { class: "principal", type: "button", onclick: () => noterPrixConverti(l.reservation_id, { cx, apres: () => charger().then(() => rendre()) }) }, tr("Noter le prix converti")) : null,
              resa ? h("a", { class: (l.manque || []).includes("prix_vente_devise") ? "bouton secondaire" : "bouton principal", href: sortie(lienService(resa)) }, tr("Ouvrir le service")) : null,
              h("button", { class: "secondaire", type: "button", disabled: etatEcran.occupe, onclick: annulerTout }, ancien ? tr("Avoir à {nom} ({montant})", { nom: l.destinataire_nom || "–", montant: formatMontant(l.deja_facture, l.devise) }) : tr("Annuler par un avoir ({montant})", { montant: formatMontant(l.deja_facture, l.devise) })),
            ]
          : null)
      : reparer ? reparer
      : h("button", { class: est_avoir ? "secondaire" : "principal", type: "button", disabled: !!manqueDest || etatEcran.occupe, onclick: () => agir(() => etat.store.fiduciaireEmettre(l.reservation_id, null, l.type), (id) => { const f = etatEcran.liste.find((x) => x.id === id); return t("cree", tr("Facture {numero} créée.", { numero: f ? f.numero : "" }), { numero: f ? f.numero : "" }); }) }, est_avoir ? tr("Émettre l'avoir") : t("creer", tr("Créer la facture")));
    // Cocher quelques factures pour les créer d'un geste (audit argent, n° 10) : seulement celles que le bouton peut créer.
    const caseChoix = !thai && creable(l)
      ? h("label", { class: "fid-coche fid-coche-prep" }, h("input", { type: "checkbox", "data-prep": cleDe(l), checked: etatEcran.cochesPrep.has(cleDe(l)), disabled: etatEcran.occupe, onchange: (e) => { e.target.checked ? etatEcran.cochesPrep.add(cleDe(l)) : etatEcran.cochesPrep.delete(cleDe(l)); rendre(); [...racine.querySelectorAll("input[data-prep]")].find((x) => x.dataset.prep === cleDe(l))?.focus(); } }), h("span", { class: "sr-seulement" }, tr("Choisir {service}", { service: l.libelle })))
      : null;
    return h(
      "article",
      { class: `fid-carte${est_avoir ? " avoir" : ""}${revoir ? " a-revoir" : ""}` },
      h("div", { class: "fid-carte-haut" }, caseChoix, h("div", { class: "fid-carte-texte" }, titreCarte(l), detail), h("div", { class: "fid-montant" }, revoir || aConvertir ? null : h("strong", null, formatMontant(est_avoir ? -l.montant : l.montant, l.devise)), est_avoir ? h("span", { class: "tag" }, tr("Avoir")) : null)),
      revoir && !simple && !ancien ? h("p", { class: "aide" }, tr("L'avoir est définitif : il annule les {montant} facturés et ne se supprime pas.", { montant: formatMontant(l.deja_facture, l.devise) })) : null,
      h("div", { class: "actions" }, bouton, !simple && peut("partenaires.nets") && !ancien && !(l.manque || []).includes("service_supprime") ? h("button", { class: "lien", type: "button", onclick: () => revoirCalcul(l) }, tr("Revoir le calcul")) : null)
    );
  }

  // Une ligne que la base refuse (commission datée dans le futur…) n'arrête pas les autres : on garde ensuite la liste de celles passées de côté.
  const creerToutes = (factures) =>
    agir(
      async () => {
        refusParEntite.delete(cx.id);
        const { emettreToutes } = await import("../releves-lot.mjs");
        const r = await emettreToutes(factures, (l) => etat.store.fiduciaireEmettre(l.reservation_id, null, "facture"), { avant: etatEcran.liste.slice(), relire: () => etat.store.fiduciaireListe() });
        if (r.refusees.length) refusParEntite.set(cx.id, { refusees: r.refusees, verifie: r.verifie });
        return r;
      },
      (r) => {
        const fait = t("creees", pluriel(r.creees, "{n} facture créée.", "{n} factures créées."), { n: r.creees });
        return r.refusees.length ? `${fait} ${pluriel(r.refusees.length, "{n} service non facturé, voir la liste.", "{n} services non facturés, voir la liste.")}` : fait;
      }
    );

  // La liste des refus : tous, avec leur raison, chacun menant à son service. Un service facturé depuis en sort.
  const blocRefus = () => {
    const garde = refusParEntite.get(cx.id);
    if (!garde) return null;
    const restent = garde.refusees.filter((x) => etatEcran.preparer.some((p) => p.reservation_id === x.ligne.reservation_id && p.type === "facture"));
    if (!restent.length) return null;
    return h(
      "div",
      { class: "avertissement fid-refus" },
      h("p", null, h("strong", null, pluriel(restent.length, "{n} service non facturé", "{n} services non facturés"))),
      garde.verifie ? null : h("p", null, tr("La liste n'a pas pu être relue : vérifiez dans les factures émises avant de recommencer.")),
      h("ul", null, restent.map((x) => h("li", null, h("a", { href: sortie(`#/reservation/${x.ligne.reservation_id}`) }, x.ligne.libelle), h("span", null, x.erreur)))),
      h("button", { class: "lien", type: "button", onclick: () => { refusParEntite.delete(cx.id); rendre(); } }, tr("Fermer la liste"))
    );
  };

  // Une longue liste ne cache pas ce qui suit : on en montre une partie, le reste à la demande.
  const plus = (total, montre, suite) => (total > montre ? h("p", { class: "fid-plus" }, h("button", { class: "secondaire", type: "button", onclick: suite }, t("voir_plus", tr("Voir la suite ({n})", { n: total - montre }), { n: total - montre }))) : null);

  const carteFacture = (f) => {
    const coche = h("input", { type: "checkbox", id: `fid-${f.id}`, checked: etatEcran.choisies.has(f.id), onchange: (e) => { e.target.checked ? etatEcran.choisies.add(f.id) : etatEcran.choisies.delete(f.id); choisir(); } });
    return h(
      "article",
      { class: `fid-facture${f.type === "avoir" ? " avoir" : ""}` },
      h("label", { class: "fid-coche", for: `fid-${f.id}` }, coche, h("span", { class: "sr-seulement" }, f.numero)),
      h(
        "div",
        { class: "fid-corps" },
        h("div", { class: "fid-ligne" }, h("button", { class: "lien fid-numero", type: "button", onclick: () => ouvrirApercu(f) }, f.numero), f.type === "avoir" ? h("span", { class: "tag" }, t("avoir", tr("Avoir"))) : null, h("strong", { class: "fid-montant" }, formatMontant(f.montant, f.devise))),
        h("p", { class: "fid-a" }, h("span", { class: "etiquette" }, t("a", tr("À"))), " ", f.destinataire.nom),
        h("p", { class: "fid-meta" }, date(f.date_facture)),
        h("p", { class: `fid-envoi${f.envoyee_le ? " fait" : ""}` }, f.envoyee_le ? t("envoyee_le", tr("Envoyée le {date}", { date: formatDate(f.envoyee_le) }), { date: jjmmaaaa(f.envoyee_le) }) : t("non_envoyee", tr("Pas encore envoyée")))
      )
    );
  };

  // La barre d'action est unique en bas de l'écran : choisir ici décoche ce qui l'était dans le bloc d'une autre entreprise.
  const choisir = () => {
    if (integre && etatEcran.choisies.size) integre.seul(racine);
    rendre();
  };
  racine.decocher = () => {
    if (!etatEcran.choisies.size) return;
    etatEcran.choisies.clear();
    rendre();
  };
  const facturesChoisies = () => etatEcran.liste.filter((f) => etatEcran.choisies.has(f.id)).sort((a, b) => (a.numero < b.numero ? -1 : 1));

  // Une facture cochée puis masquée par un filtre part quand même : l'écran le dit (R468-10).
  const masquees = (visibles) => {
    const n = etatEcran.choisies.size - visibles.filter((f) => etatEcran.choisies.has(f.id)).length;
    return n && !thai ? h("span", { class: "avertissement", role: "status" }, pluriel(n, "dont {n} masquée par le filtre, qui partira aussi", "dont {n} masquées par le filtre, qui partiront aussi")) : null;
  };

  // Un PDF par facture, nommé par son numéro, dans une archive. Rien ne sort si une facture échoue.
  async function unParFacture() {
    const choisies = facturesChoisies();
    if (!choisies.length) return toast(tr("Choisissez au moins une facture."), true);
    if (etatEcran.occupe || archiveEnCours) return;
    let fini;
    archiveEnCours = new Promise((ok) => (fini = ok));
    etatEcran.occupe = true;
    etatEcran.progres = tr("Préparation du PDF…");
    rendre();
    try {
      const { archiveFactures } = await import("../releves-lot.mjs");
      const progres = (i, n) => {
        etatEcran.progres = tr("Fabrication des PDF : {i} sur {n}", { i, n });
        const zone = racine.querySelector(".fid-progres");
        if (zone) zone.textContent = etatEcran.progres;
      };
      const { nom, octets } = await archiveFactures({ factures: choisies, slug: (entiteActive() || {}).slug, fabriquer: (liste) => fabriquerPdfFactures(liste), progres });
      enregistrer([new File([octets], nom, { type: "application/zip" })]);
      toast(pluriel(choisies.length, "Archive enregistrée avec {n} facture.", "Archive enregistrée avec {n} factures."));
    } catch (err) {
      toast(err.message, true);
    }
    etatEcran.occupe = false;
    etatEcran.progres = "";
    archiveEnCours = null;
    fini();
    // Écran quitté pendant la fabrication : le redessiner reposerait la classe de sa barre d'action sur l'écran suivant.
    if (racine.isConnected) rendre();
  }

  async function telecharger({ partage = false } = {}) {
    const choisies = facturesChoisies();
    if (!choisies.length) return toast(t("choisir_une", tr("Choisissez au moins une facture.")), true);
    toast(t("pdf_en_cours", tr("Préparation du PDF…")));
    try {
      const { blob, nom } = await fabriquerPdfFactures(choisies);
      const fichier = new File([blob], nom, { type: "application/pdf" });
      if (partage && partageFichiers([fichier])) {
        const res = await partager([fichier]);
        if (res !== "ok" && res !== "annule") enregistrer([fichier]);
      } else enregistrer([fichier]);
    } catch (err) {
      toast(err.message, true);
    }
  }

  function marquerEnvoyees() {
    const choisies = etatEcran.liste.filter((f) => etatEcran.choisies.has(f.id));
    if (!choisies.length) return toast(t("choisir_une", tr("Choisissez au moins une facture.")), true);
    const champ = h("input", { type: "date", id: "fid-date-envoi", value: aujourdhui(), max: aujourdhui() });
    const fermer = modal(
      t("marquer", tr("Marquer envoyée à la fiduciaire")),
      h(
        "div",
        { class: "modal-corps" },
        h("p", null, t("choisies", pluriel(choisies.length, "{n} facture choisie", "{n} factures choisies"), { n: choisies.length })),
        h("label", { for: "fid-date-envoi" }, t("date_envoi", tr("Date d'envoi"))),
        champ,
        h("div", { class: "actions" }, h("button", { class: "secondaire", type: "button", onclick: () => fermer() }, simple ? "✕" : tr("Annuler")), h("button", { class: "principal", type: "button", onclick: () => { const jour = champ.value; fermer(); agir(() => etat.store.fiduciaireEnvoyer(choisies.map((f) => f.id), jour), (n) => { etatEcran.choisies.clear(); return t("marquees", pluriel(n, "{n} facture marquée envoyée.", "{n} factures marquées envoyées."), { n }); }); } }, t("marquer", tr("Marquer envoyée à la fiduciaire"))))
      )
    );
  }

  // Réglages de la fiduciaire de l'entreprise ouverte (reglages.fiduciaire) : ce qui demandait un développeur (audit du 16.11.2026, section 2).
  // L'émetteur, le compte et le QR code viennent des Réglages de l'entreprise ; ils sont copiés sur chaque facture le jour de l'émission.
  function blocReglages() {
    if (simple || !(peut("fiduciaire.gerer") && peut("reglages.ecrire"))) return null;
    const r = reglages();
    const f = reglagesFid(r);
    const brut = (r.fiduciaire || {});
    const entreprise = (entiteActive() || {}).nom || "";
    const id = (k) => id_(`fid-reg-${k}`);
    // Les champs sont gardés ici : l'écran n'est pas encore dans la page au premier affichage (pas de document.getElementById).
    const champs = {};
    const texte = (k, aide) => champ(LIBELLES_REGLAGES[k](), (champs[k] = h("input", { type: "text", id: id(k), value: typeof brut[k] === "string" ? brut[k] : "", placeholder: FID_DEFAUT[k], maxlength: k.startsWith("prefixe") ? 12 : 60, disabled: !etatEcran.m36 })), aide);
    const caseActif = h("input", { type: "checkbox", id: id("actif"), checked: f.actif, disabled: !etatEcran.m36 });
    const depuis = h("input", { type: "date", id: id("depuis"), value: f.depuis || "", disabled: !etatEcran.m36 });
    const caseReleves = h("input", { type: "checkbox", id: id("releves"), checked: relevesAllumes(r) });
    const exemple = h("p", { class: "aide" });
    const montrerExemple = () => {
      const val = (k) => (champs[k] && champs[k].value) || FID_DEFAUT[k];
      const annee = aujourdhui().slice(0, 4);
      exemple.textContent = tr("Exemple de numéros, {facture} pour une facture et {avoir} pour un avoir.", { facture: formaterNumero("facture", annee, 1, val("prefixe_facture").trim()), avoir: formaterNumero("avoir", annee, 1, val("prefixe_avoir").trim()) });
    };
    // La version montrée : un réglage changé ailleurs entre-temps se refuse au lieu d'être écrasé.
    const versionLue = cx.versionReglages();
    const enregistrer = async (e) => {
      e.preventDefault();
      const lu = (k) => ((champs[k] && champs[k].value) || "").trim();
      const pf = lu("prefixe_facture") || FID_DEFAUT.prefixe_facture;
      const pa = lu("prefixe_avoir") || FID_DEFAUT.prefixe_avoir;
      if (![pf, pa].every((x) => /^[A-Za-z0-9-]{1,12}$/.test(x))) return toast(tr("Un préfixe ne contient que des lettres, des chiffres ou des tirets (12 au plus)."), true);
      if (pf.toUpperCase() === pa.toUpperCase()) return toast(tr("Les factures et les avoirs ont chacun leur préfixe."), true);
      // Les autres clés du bloc (disponible, reprise d'une migration) sont gardées : seuls les champs de ce formulaire se réécrivent.
      const nouveau = { ...brut, actif: caseActif.checked, depuis: depuis.value || "", releves: caseReleves.checked };
      for (const k of Object.keys(FID_DEFAUT)) if (k !== "depuis") { const v = lu(k); if (v && v !== FID_DEFAUT[k]) nouveau[k] = v; else delete nouveau[k]; }
      if (f.actif && !nouveau.actif && !(await confirmer(tr("Arrêter les factures pour la fiduciaire dans {entreprise} ? Plus aucune facture ne sera proposée ; celles déjà émises restent et se corrigent par un avoir.", { entreprise }), tr("Arrêter"), true))) return;
      if ((pf !== f.prefixe_facture || pa !== f.prefixe_avoir) && etatEcran.liste.length && !(await confirmer(tr("Changer de préfixe démarre une nouvelle série de numéros, à partir de 1. Les factures déjà émises gardent leur numéro. Continuer ?"), tr("Changer")))) return;
      try {
        await enregistrerReglages({ ...structuredClone(r), fiduciaire: nouveau }, versionLue);
        toast(tr("Réglages de la fiduciaire enregistrés."));
        etatEcran.reglagesOuverts = true;
        await agir(async () => null, null);
      } catch (err) {
        toast(err.message, true);
      }
    };
    const details = h(
      "details",
      { class: "fid-reglages", open: etatEcran.reglagesOuverts || undefined, ontoggle: (e) => { etatEcran.reglagesOuverts = e.target.open; } },
      h("summary", null, tr("Réglages des factures pour la fiduciaire")),
      h(
        "form",
        { class: "fid-reglages-corps", oninput: montrerExemple, onsubmit: enregistrer },
        etatEcran.m36 ? null : h("p", { class: "avertissement" }, tr("Ces réglages ne s'appliquent pas encore, la base attend sa mise à jour (migration 36).")),
        h("label", { class: "case", for: id("actif") }, caseActif, " ", tr("{entreprise} émet des factures pour la fiduciaire", { entreprise })),
        h("p", { class: "aide" }, tr("Case décochée, aucune facture n'est proposée dans cette entreprise. Ce qui a déjà été facturé reste ici et se corrige par un avoir.")),
        h("label", { class: "case", for: id("releves") }, caseReleves, " ", tr("Relevés mensuels par partenaire")),
        h("p", { class: "aide" }, tr("Un document par partenaire et par mois de service, avec les numéros des factures. Visible avec les droits de gérer la fiduciaire et de voir les nets.")),
        champ(tr("Date de départ"), depuis, tr("Un service reçu avant cette date et jamais facturé n'est pas proposé. Laissée vide, la date ne limite rien.")),
        h("div", { class: "fid-reglages-grille" }, texte("prefixe_facture"), texte("prefixe_avoir")),
        exemple,
        h("div", { class: "fid-reglages-grille" }, texte("titre_facture"), texte("titre_avoir"), texte("ref_facture"), texte("ref_avoir")),
        h("div", { class: "fid-reglages-grille" }, texte("mot_commission", tr("Pour un service payé sur place, la commission reçue du prestataire.")), texte("mot_marge", tr("Pour un service payé chez nous, la marge (prix de vente moins net payé)."))),
        h("p", { class: "aide" }, tr("L'émetteur est {nom}. Son identité, son compte bancaire et son QR code se règlent dans Réglages. Ils sont copiés sur chaque facture le jour de l'émission, les changer ensuite ne modifie pas les factures déjà émises.", { nom: (r.emetteur || {}).nom || entreprise })),
        h("p", { class: "aide" }, tr("Les textes de la facture sont en anglais, la fiduciaire les lit tels quels. Un champ vide reprend le texte par défaut.")),
        h("div", { class: "actions" }, h("button", { class: "principal", type: "submit", disabled: !etatEcran.m36 }, tr("Enregistrer")))
      )
    );
    montrerExemple();
    return details;
  }

  function rendre() {
    if (!etatEcran.choisies.size) document.documentElement.classList.remove("a-barre-action");
    const f = etatEcran.filtres;
    const visibles = trierFactures(rechercherFactures(etatEcran.liste, f), etatEcran.tri);
    // Mook ne voit ni avoirs à émettre ni services à revoir : ce sont des décisions de responsable.
    const duMois = integre ? facturesAPreparer({ preparer: etatEcran.preparer, id: cx.id, mois: integre.mois }) : etatEcran.preparer;
    const aPreparer = duMois.filter((l) => (l.type === "facture" || !simple) && !(simple && l.a_revoir && !l.type));
    const factures = aPreparer.filter(creable);
    const nomMois = (m) => { const [a, mm] = m.split("-"); if (simple) return `${mm}/${a}`; const x = new Intl.DateTimeFormat(langueActive() === "en" ? "en-GB" : "fr-FR", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${m}-01T00:00:00Z`)); return x.charAt(0).toUpperCase() + x.slice(1); };
    // Recherche dans « À préparer » (pas pour l'écran simple) : service, client, dossier, destinataire. Elle ne change que les cartes montrées ; « Tout créer »
    // disparaît tant qu'elle est active, pour ne jamais créer d'un coup des factures que la personne ne voit pas.
    const rechPrep = simple ? "" : etatEcran.recherchePrep.trim();
    const textePrep = (l) => { const r = cx.db.reservations.find((x) => x.id === l.reservation_id); const d = r && cx.dossierDe(r.dossier_id); const c = d && cx.clientDe(d.client_id); return [l.libelle, l.destinataire_nom, r && r.libelle, c && [c.prenom, c.nom].filter(Boolean).join(" "), d && d.ref].filter(Boolean).join(" "); };
    const motsPrep = normaliser(rechPrep).split(/\s+/).filter(Boolean);
    // Le mois du service. « sans » : les lignes sans date. Un mois qui n'a plus de ligne revient à « tous ».
    const moisDe_ = (l) => (l.date_service ? String(l.date_service).slice(0, 7) : "sans");
    const moisPrep = [...new Set(aPreparer.map(moisDe_))].sort().reverse();
    if (!moisPrep.includes(etatEcran.moisPrep)) etatEcran.moisPrep = "";
    const duMoisChoisi = etatEcran.moisPrep ? aPreparer.filter((l) => moisDe_(l) === etatEcran.moisPrep) : aPreparer;
    const prepVisibles = motsPrep.length ? duMoisChoisi.filter((l) => { const t = normaliser(textePrep(l)); return motsPrep.every((x) => t.includes(x)); }) : duMoisChoisi;
    // Les cases d'une ligne partie (créée, devenue incomplète) s'effacent. Créer ne prend que des factures affichées par le mois et la recherche.
    for (const k of etatEcran.cochesPrep) if (!factures.some((l) => cleDe(l) === k)) etatEcran.cochesPrep.delete(k);
    const creables = prepVisibles.filter(creable);
    const choisiesPrep = creables.filter((l) => etatEcran.cochesPrep.has(cleDe(l)));
    const cachees = etatEcran.cochesPrep.size - choisiesPrep.length;
    const idRecherchePrep = id_("fid-f-prep");
    const champPrep = (aPreparer.length < 2 && !rechPrep && !etatEcran.moisPrep) || thai ? null : h("div", { class: "fid-filtres" },
      moisPrep.length > 1 ? h("label", { class: "fid-filtre", for: id_("fid-f-prep-mois") }, h("span", null, tr("Mois du service")), h("select", { id: id_("fid-f-prep-mois"), onchange: (e) => { etatEcran.moisPrep = e.target.value; rendre(); document.getElementById(id_("fid-f-prep-mois"))?.focus(); } },
        h("option", { value: "", selected: !etatEcran.moisPrep }, `${tr("Tous les mois")} (${aPreparer.length})`),
        moisPrep.map((m) => h("option", { value: m, selected: m === etatEcran.moisPrep }, `${m === "sans" ? tr("Sans date") : nomMois(m)} (${aPreparer.filter((l) => moisDe_(l) === m).length})`)))) : null,
      simple ? null : h("label", { class: "fid-filtre fid-recherche", for: idRecherchePrep }, h("span", null, tr("Rechercher")), h("input", { id: idRecherchePrep, type: "search", value: etatEcran.recherchePrep, placeholder: tr("Service, client, dossier, destinataire"), autocomplete: "off", oninput: (e) => { etatEcran.recherchePrep = e.target.value; const pos = e.target.selectionStart; rendre(); const champ = document.getElementById(idRecherchePrep); if (champ) { champ.focus(); try { champ.setSelectionRange(pos, pos); } catch { /* type sans curseur */ } } } })),
      rechPrep || etatEcran.moisPrep ? h("p", { class: "fid-etat aide", "aria-live": "polite" }, tr("{n} sur {total}", { n: prepVisibles.length, total: aPreparer.length }), " · ", h("button", { class: "lien", type: "button", onclick: () => { etatEcran.recherchePrep = ""; etatEcran.moisPrep = ""; rendre(); } }, tr("Effacer les filtres"))) : null);
    const choixPrep = thai || creables.length < 2 && !etatEcran.cochesPrep.size ? null : h("div", { class: "fid-selection" },
      choisiesPrep.length < creables.length ? h("button", { class: "lien", type: "button", onclick: () => { for (const l of creables) etatEcran.cochesPrep.add(cleDe(l)); rendre(); } }, creables.length === 1 ? tr("Cocher la facture") : tr("Cocher les {n} factures", { n: creables.length })) : null,
      etatEcran.cochesPrep.size ? h("button", { class: "lien", type: "button", onclick: () => { etatEcran.cochesPrep.clear(); rendre(); } }, tr("Tout décocher")) : null,
      choisiesPrep.length ? h("span", { class: "aide", role: "status" }, tr("{n} cochées, {montant}", { n: choisiesPrep.length, montant: cx.formatSommes(choisiesPrep.map((l) => ({ montant: l.montant, devise: l.devise }))) })) : null,
      cachees ? h("span", { class: "avertissement", role: "status" }, pluriel(cachees, N_("{n} cochée masquée par le filtre ne sera pas créée"), N_("{n} cochées masquées par le filtre ne seront pas créées"))) : null);
    // Le bouton de tête : les cochées, sinon tout ce qui est affiché. Sous une recherche, seules les cochées se créent : jamais d'un coup des
    // factures que la personne ne voit pas.
    const aCreer = choisiesPrep.length ? choisiesPrep : rechPrep || creables.length < 2 ? [] : creables;
    const libelleCreer = choisiesPrep.length
      ? (aCreer.length === 1 ? tr("Créer la facture cochée") : tr("Créer les {n} factures cochées", { n: aCreer.length }))
      : etatEcran.moisPrep && etatEcran.moisPrep !== "sans"
        ? t("creer_tout", tr("Tout créer pour {mois} ({n})", { n: aCreer.length, mois: langueActive() === "en" ? nomMois(etatEcran.moisPrep) : nomMois(etatEcran.moisPrep).toLowerCase() }), { n: aCreer.length })
        : t("creer_tout", tr("Tout créer ({n})", { n: aCreer.length }), { n: aCreer.length });
    const confirmerEtCreer = async () => {
      const question = aCreer.length > 1
        ? t("confirmer_tout", tr("Créer {n} factures, pour {montant} ? Leurs numéros se suivent et une facture émise ne se supprime pas : une erreur se corrige par un avoir.", { n: aCreer.length, montant: cx.formatSommes(aCreer.map((l) => ({ montant: l.montant, devise: l.devise }))) }), { n: aCreer.length })
        : tr("Créer la facture de {montant} ? Une facture émise ne se supprime pas : une erreur se corrige par un avoir.", { montant: formatMontant(aCreer[0].montant, aCreer[0].devise) });
      if (!(await confirmer(question, aCreer.length > 1 ? t("creer_tout", pluriel(aCreer.length, N_("Créer {n} facture"), N_("Créer {n} factures")), { n: aCreer.length }) : t("creer", tr("Créer la facture")), false, simple ? "✕" : tr("Annuler")))) return;
      creerToutes(aCreer);
    };
    const mois = [...new Set(etatEcran.liste.map((x) => String(x.date_facture).slice(0, 7)))].sort().reverse();
    const choix = (id, libelle, options, valeur, onchange) => h("label", { class: "fid-filtre", for: id }, h("span", null, libelle), h("select", { id, onchange: (e) => onchange(e.target.value) }, options.map(([v, l]) => h("option", { value: v, selected: v === valeur }, l))));
    // La recherche garde le curseur : l'écran se redessine à chaque frappe, le champ reprend le focus au même endroit.
    const idRecherche = id_("fid-f-recherche");
    const champRecherche = h("label", { class: "fid-filtre fid-recherche", for: idRecherche }, h("span", null, tr("Rechercher")), h("input", { id: idRecherche, type: "search", value: f.recherche, placeholder: tr("Numéro, destinataire, date"), autocomplete: "off", oninput: (e) => { f.recherche = e.target.value; const pos = e.target.selectionStart; rendre(); const champ = document.getElementById(idRecherche); if (champ) { champ.focus(); try { champ.setSelectionRange(pos, pos); } catch { /* type sans curseur */ } } } }));
    const filtreActif = !!(f.mois || f.envoyee || f.recherche.trim());
    const effacerFiltres = () => { f.mois = ""; f.envoyee = ""; f.recherche = ""; rendre(); };
    // Le total est celui des factures affichées (avoirs déduits), devise par devise.
    const etatListe = h("p", { class: "fid-etat aide", "aria-live": "polite" }, visibles.length ? [filtreActif ? [tr("{n} sur {total}", { n: visibles.length, total: etatEcran.liste.length }), " · "] : null, pluriel(visibles.length, "{n} facture dans la liste", "{n} factures dans la liste"), ", ", tr("total {montant}", { montant: cx.formatSommes(visibles.map((x) => ({ montant: x.montant, devise: x.devise }))) })] : tr("Aucune facture ne correspond."), filtreActif ? [" · ", h("button", { class: "lien", type: "button", onclick: effacerFiltres }, tr("Effacer les filtres"))] : null);
    const actif = reglagesFid(reglages()).actif;
    // replaceChildren écrirait « null » : les blocs absents sont retirés.
    racine.replaceChildren(...[
      integre ? null : h("div", { class: "entete" }, h("div", null, h("h1", null, titre), h("p", { class: "sous" }, thai ? TH.intro.th : tr("Une facture par service, adressée à l'entreprise prestataire, pour la seule part qui revient à l'agence : la commission reçue, ou la marge quand le client a payé chez nous. Jamais ce que le client a payé en tout.")))),
      simple || integre ? null : ongletsFiduciaire("factures"),
      actif ? null : h("p", { class: "avertissement fid-inactif" }, t("inactif", tr("{entreprise} n'émet pas de factures pour la fiduciaire. Ce qui a déjà été facturé reste ici et se corrige par un avoir.", { entreprise: (entiteActive() || {}).nom || "" }))),
      // Entreprise inactive sans rien à corriger : pas de bloc « À préparer », dont le texte d'aide laisserait croire que des factures viendront.
      !actif && !aPreparer.length ? null : h(
        "section",
        { class: "fid-bloc", "aria-labelledby": id_("fid-titre-prep") },
        h("div", { class: "fid-bloc-tete" }, h("h2", { id: id_("fid-titre-prep") }, t("a_preparer", tr("À préparer")), aPreparer.length ? h("span", { class: "badge-compte" }, String(aPreparer.length)) : null), aCreer.length ? h("button", { class: choisiesPrep.length ? "principal" : "secondaire", type: "button", disabled: etatEcran.occupe, onclick: confirmerEtCreer }, libelleCreer) : null),
        blocRefus(),
        aPreparer.length ? [champPrep, choixPrep, prepVisibles.length ? [h("div", { class: "fid-liste" }, prepVisibles.slice(0, etatEcran.nbPrep).map(carteAPreparer)), plus(prepVisibles.length, etatEcran.nbPrep, () => { etatEcran.nbPrep += 24; rendre(); })] : h("p", { class: "aide" }, tr("Aucun service ne correspond."))] : vide(t("rien", tr("Rien à préparer pour le moment")), simple ? "" : tr("Une facture se prépare quand l'agence a reçu de l'argent sur un service : la commission du prestataire, ou la marge une fois le client et le prestataire payés."))
      ),
      h(
        "section",
        { class: "fid-bloc", "aria-labelledby": id_("fid-titre-emises") },
        h("div", { class: "fid-bloc-tete" }, h("h2", { id: id_("fid-titre-emises") }, t("emises", tr("Factures émises")))),
        h(
          "div",
          { class: "fid-filtres" },
          choix(id_("fid-f-mois"), t("mois", tr("Mois")), [["", t("tous_mois", tr("Tous les mois"))], ...mois.map((m) => [m, nomMois(m)])], f.mois, (v) => { f.mois = v; rendre(); }),
          choix(id_("fid-f-envoi"), t("envoi", tr("Envoi")), [["", t("toutes", tr("Toutes"))], ["non", t("non_envoyees", tr("Pas encore envoyées"))], ["oui", t("envoyees", tr("Envoyées"))]].map(([v, l]) => [v, simple ? l : `${l} (${rechercherFactures(etatEcran.liste, { ...f, envoyee: v }).length})`]), f.envoyee, (v) => { f.envoyee = v; rendre(); }),
          // Recherche et tri : pas dans l'écran simple (thaï), dont les textes sont relus à part.
          simple ? null : champRecherche,
          simple ? null : choix(id_("fid-f-tri"), tr("Trier par"), [["", tr("Ordre d'origine")], ...TRIS_FACTURES.flatMap(([cle, libelle]) => [[`${cle}:1`, tr("{colonne}, croissant", { colonne: tr(libelle) })], [`${cle}:-1`, tr("{colonne}, décroissant", { colonne: tr(libelle) })]])], etatEcran.tri.cle ? `${etatEcran.tri.cle}:${etatEcran.tri.sens}` : "", (v) => { const [cle, sens] = v.split(":"); etatEcran.tri = { cle: cle || "", sens: Number(sens) || 1 }; rendre(); })
        ),
        simple || !etatEcran.liste.length ? null : etatListe,
        visibles.length
          ? [
              h("div", { class: "fid-selection" }, h("button", { class: "lien", type: "button", onclick: () => { for (const x of visibles.filter((y) => !y.envoyee_le)) etatEcran.choisies.add(x.id); choisir(); } }, t("choisir_non_envoyees", tr("Choisir toutes celles pas encore envoyées"))), etatEcran.choisies.size ? h("span", { class: "aide" }, t("choisies", pluriel(etatEcran.choisies.size, "{n} facture choisie", "{n} factures choisies"), { n: etatEcran.choisies.size })) : null, masquees(visibles)),
              h("div", { class: "fid-liste" }, visibles.slice(0, etatEcran.nbEmises).map(carteFacture)),
              plus(visibles.length, etatEcran.nbEmises, () => { etatEcran.nbEmises += 60; rendre(); }),
              !etatEcran.choisies.size ? null : barreAction(
                h("button", { class: "principal", type: "button", disabled: !etatEcran.choisies.size || etatEcran.occupe, onclick: () => telecharger() }, t("telecharger", tr("Télécharger la sélection (PDF)"))),
                // En thaï : pas encore de libellé relu, le bouton n'est pas montré.
                // L'avancement s'écrit dans le bouton : la barre reste à l'écran, quelle que soit la longueur de la liste.
                thai ? null : h("button", { class: "secondaire fid-progres", type: "button", "aria-live": "polite", disabled: etatEcran.occupe, onclick: unParFacture }, etatEcran.progres || tr("Un PDF par facture")),
                partageFichiers([new File([""], "a.pdf", { type: "application/pdf" })]) ? h("button", { class: "secondaire", type: "button", disabled: !etatEcran.choisies.size || etatEcran.occupe, onclick: () => telecharger({ partage: true }) }, t("partager", tr("Partager le PDF"))) : null,
                h("button", { class: "secondaire", type: "button", disabled: !etatEcran.choisies.size || etatEcran.occupe, onclick: marquerEnvoyees }, t("marquer", tr("Marquer envoyée à la fiduciaire")))
              ),
            ]
          : etatEcran.liste.length && !simple ? null : vide(t("aucune", tr("Aucune facture pour le moment")), simple ? "" : tr("Les factures créées apparaissent ici, à télécharger et à marquer comme envoyées."))
      ),
      blocReglages(),
    ].filter(Boolean));
  }

  let pret;
  try {
    pret = await charger();
  } catch (err) {
    racine.append(vide(titre, err.message));
    return racine;
  }
  if (!pret) {
    racine.append(h("div", { class: "entete" }, h("h1", null, titre)), vide(t("pas_prete", tr("Cette fonction n'est pas encore prête")), simple ? "" : tr("La migration 28 de la base n'est pas appliquée. Voir docs/gestion/migration-28-fiduciaire.sql.")));
    return racine;
  }
  if (archiveEnCours) {
    etatEcran.occupe = true;
    archiveEnCours.then(() => {
      etatEcran.occupe = false;
      // Un écran quitté entre-temps n'est pas redessiné : il reposerait la classe de sa barre d'action sur le suivant.
      if (racine.isConnected) rendre();
    });
  }
  rendre();
  return racine;
}
