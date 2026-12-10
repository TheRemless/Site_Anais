// À encaisser, les commissions des partenaires (20.11.2026) : chaque partenaire avec ses dossiers dessous, chacun avec ce qu'il reste à recevoir.
// Anaïs coche les dossiers que le partenaire lui a payés, voit le total coché et encaisse la sélection d'un geste : un enregistrement par dossier,
// avec la date et le moyen. Un montant différent du prévu se règle dans la feuille : le reste viendra plus tard, ou le dossier est soldé avec un motif.
// Le calcul vit dans encaisser-calc.mjs : chaque total affiché est la somme des montants de sa liste.
import { etat, nomClient, chargerDossier, appliquerLignes, naviguer } from "../etat.mjs";
import { contexteEntreprise } from "../contexte-entreprise.mjs";
import { h, modal, confirmer, toast, saisie, erreurChamp, focusPremiereErreur, icone } from "../ui.mjs";
import { aujourdhui, formatDate, ajouterJours, arrondi } from "../calc.mjs";
import { aRecevoirParPartenaire, recuesParPartenaire, sommeRestes, sommeMontants, natureMontant, ecrituresEncaissement, VALEURS_ANNULATION, MOTIFS_ECART, NOTE_ECART_MAX, correctionCommission, derniereCorrection, texteCorrection, luCorrection, retourEncaisser, CLE_RETOUR, MOTIFS_CORRECTION, NOTE_CORRECTION_MAX } from "../encaisser-calc.mjs";
import { commissionDuPartenaire } from "../courses-partenaire-calc.mjs";
import { apercuFacture } from "./suivi-facture.mjs";
import { separerNets } from "../nets-documents.mjs";
import { tr, N_, pluriel } from "../i18n.mjs";
import { jourLocal } from "../contexte-org.mjs";
import { listeFiltrable } from "./liste-filtrable.mjs";
import { somme } from "../liste-filtrable-calc.mjs";
import { entreeMontant, montrerCompris, refuserMontant, refusMontant } from "./champ-montant.mjs";
import { lireMontant, erreurDatePaiement } from "../montant-calc.mjs";

// Un seul encaissement à la fois, même si l'écran est redessiné pendant l'envoi : pas de double clic, pas de double encaissement.
let envoiEnCours = false;
const CLE_MOYEN = "gestion-encaisser-moyen";

const lireMoyen = () => {
  try {
    return localStorage.getItem(CLE_MOYEN) || "";
  } catch {
    return "";
  }
};
const garderMoyen = (v) => {
  try {
    localStorage.setItem(CLE_MOYEN, v);
  } catch {
    // stockage refusé : le moyen sera simplement redemandé
  }
};

const libelleMotif = (k) => {
  const m = MOTIFS_ECART.find(([cle]) => cle === k);
  return m ? tr(m[1]) : "";
};

// Le montant tapé, lu par lireMontant, ou null (vide ou illisible).
const montantDe = (entree) => lireMontant(entree.value).valeur ?? null;
// Un montant écrit mais illisible : sa raison, sous le champ. Vide : le message propre à la feuille le demande.
const raisonIllisible = (entree) => {
  const { erreur } = lireMontant(entree.value);
  return erreur && erreur !== "vide" ? refusMontant(erreur) : "";
};

// Les services d'un dossier chez ce partenaire, en une ligne : libellés et dates.
const servicesTexte = (rs) => rs.map((r) => [r.libelle, r.date_service ? formatDate(r.date_service) : ""].filter(Boolean).join(", ")).join(" ; ");

// Ouvrir le dossier depuis la liste (bouton « Dossier ») : la liste note sa hauteur, les dossiers cochés et le dossier ouvert, avec l'heure
// (retourEncaisser). La fiche de ce dossier propose « À encaisser » pendant quelques minutes, même après un passage par un de ses documents ;
// la liste retrouve sa hauteur et sa sélection à son retour, une seule fois.
const noterRetour = (dossierId, coches, entite) => {
  try {
    sessionStorage.setItem(CLE_RETOUR, JSON.stringify({ t: Date.now(), y: Math.round(window.scrollY), coches: [...coches], dossierId, entite }));
  } catch {
    // sans stockage : la liste repartira en haut, sans la sélection
  }
};
// La note d'une autre entreprise reste pour sa section (la Comptabilité en montre plusieurs).
const lireRetour = (entite) => {
  try {
    const v = sessionStorage.getItem(CLE_RETOUR);
    const note = v && JSON.parse(v).entite;
    if (note && note !== entite) return null;
    sessionStorage.removeItem(CLE_RETOUR);
    return retourEncaisser(v);
  } catch {
    return null;
  }
};
// Les refus de corriger_commission (migration 119), en mots.
const REFUS_CORRECTION = {
  change: N_("Ce service a changé depuis l'ouverture (encaissement, saisie ou prix) : rien n'a été corrigé. Vérifiez la liste."),
  droits: N_("Votre rôle ne permet pas de corriger une commission."),
  entite: N_("L'entreprise a changé : rien n'a été corrigé. Rouvrez la liste."),
  documents: N_("La facture n'a pas pu suivre le nouveau prix : rien n'a été corrigé."),
  introuvable: N_("Ce service n'existe plus."),
  lecture_manquante: N_("Ce service a changé depuis l'ouverture (encaissement, saisie ou prix) : rien n'a été corrigé. Vérifiez la liste."),
};

// `cx` : l'entreprise de la section (l'active par défaut). Tout ce qui s'écrit ici part avec elle, même si le menu en montre une autre.
// `compte(r)` : les services montrés (tous par défaut, ceux jusqu'à la fin du mois dans la Comptabilité). `integre` : posé par la Comptabilité,
// { seul(section), lien(adresse) } ; la sélection vit dans une section à la fois, la barre du bas est unique.
// `gestesSeuls` : un autre écran (Commissions de Taxi) ne veut que les trois gestes, avec les mêmes feuilles et les mêmes contrôles ; `compte`
// doit alors viser les services du geste. Rien n'est dessiné, et la note de retour d'À encaisser n'est ni lue ni écrite.
export function sectionCommissions({ rafraichir, ecrit, cx = contexteEntreprise(), compte = () => true, integre = null, gestesSeuls = false }) {
  const { prix, voitNets, reglages, modeTaxi, netReservation, enregistrerLie, dossiersAnnules, dossierDe } = cx;
  const clientDuDossier = (d) => (d ? nomClient(cx.clientDe(d.client_id)) : "");
  const nomDe = (id) => cx.nomPartenaire(id) || tr("Sans partenaire");
  // La trace d'une correction, aux montants de l'écran.
  const correctionTexte = (n) => texteCorrection(n, prix);
  const lien = integre ? integre.lien : (adresse) => adresse;
  // L'écran d'origine suit l'entreprise du menu ; la Comptabilité garde celle de la section, tant que la personne y a accès.
  const perimee = () => (integre ? !cx.accessible() : etat.entiteId !== cx.id);
  const ajd = aujourdhui();
  const ecartees = dossiersAnnules();
  // Un index des nets par réservation, construit une fois par rendu : les deux listes le parcourent sans recherche linéaire.
  const netDe = cx.netDe;
  const partenaires = aRecevoirParPartenaire(cx.db.reservations.filter(compte), netDe, { ecartees, ajd });
  // Corriger une commission (ou le prix et la commission) : la personne voit les nets et écrit dans les dossiers. Jamais Mook, jamais le partenaire.
  const corrige = ecrit && voitNets();
  const retour = gestesSeuls ? null : lireRetour(cx.id);
  // Toutes les commissions reçues, sans limite de durée (la liste se filtre et se trie, voir plus bas).
  const recues = recuesParPartenaire(cx.db.reservations, netDe, { ecartees });
  const total = sommeRestes(partenaires.flatMap((p) => p.dossiers));
  const moyens = (reglages().listes.moyens || []).filter((m) => !m.archive);
  const nomMoyen = (id) => {
    const m = (reglages().listes.moyens || []).find((x) => x.id === id);
    return m ? tr(m.label) : "";
  };

  // ---- La sélection : une case par dossier, un total par partenaire et en bas de l'écran -------------------------------------------
  const parCle = new Map(partenaires.flatMap((p) => p.dossiers.map((d) => [d.cle, d])));
  // Revenu d'un dossier : la sélection d'avant revient (seulement les dossiers encore dans la liste).
  const coches = new Set(((retour && retour.coches) || []).filter((c) => parCle.has(c)));
  const sousTotaux = new Map();
  const barreTexte = h("p", { class: "enc-barre-texte", "aria-live": "polite" });
  const barreBouton = h("button", { class: "principal", type: "button", onclick: () => ouvrirFeuille([...coches].map((c) => parCle.get(c)).filter(Boolean)) }, tr("Encaisser la sélection"));
  const barre = h("div", { class: "barre-fixe enc-barre", hidden: true }, barreTexte, barreBouton);
  const maj = () => {
    const choisis = [...coches].map((c) => parCle.get(c)).filter(Boolean);
    if (choisis.length && integre) integre.seul(noeud);
    barre.hidden = !choisis.length;
    barreTexte.textContent = choisis.length ? pluriel(choisis.length, N_("{n} dossier coché, {total}"), N_("{n} dossiers cochés, {total}"), { total: prix(sommeRestes(choisis)) }) : "";
    for (const p of partenaires) {
      const el = sousTotaux.get(p.partenaire_id || "");
      if (!el) continue;
      const siens = p.dossiers.filter((d) => coches.has(d.cle));
      el.textContent = siens.length ? tr("coché : {total}", { total: prix(sommeRestes(siens)) }) : "";
    }
  };

  const ligneDossier = (d) => {
    const dossier = dossierDe(d.dossier_id);
    const nom = clientDuDossier(dossier) || (dossier && dossier.ref) || tr("Dossier");
    const sans = d.sansCommission === d.reservations.length;
    const tags = [
      d.aVenir ? h("span", { class: "tag" }, tr("à venir")) : null,
      d.sansCommission ? h("span", { class: "tag" }, sans ? tr("sans commission prévue") : tr("{n} sans commission", { n: d.sansCommission })) : null,
      d.dejaRecu > 0 ? h("span", { class: "tag" }, d.partielLe ? tr("déjà reçu {montant} le {date}", { montant: prix(d.dejaRecu), date: formatDate(d.partielLe) }) : tr("déjà reçu {montant}", { montant: prix(d.dejaRecu) })) : null,
      d.reservations.some((r) => derniereCorrection(netDe(r))) ? h("span", { class: "tag tag-corrigee" }, tr("corrigée")) : null,
    ].filter(Boolean);
    const corrections = d.reservations.map((r) => correctionTexte(netDe(r))).filter(Boolean);
    // Ordinateur : le nom reste le texte de la case, un clic coche le dossier ; le dossier s'ouvre par son propre bouton.
    // Téléphone (audit mobile n° 35) : le nom est le lien vers le dossier, « Corriger » passe dans le menu « … » de la ligne,
    // et la ligne perd ses deux boutons (page de 6 écrans à 390 px). Un lien dans une étiquette ne coche pas la case.
    const ouvrir = () => noterRetour(d.dossier_id, coches, cx.id);
    const texte = h(
      "span",
      { class: "enc-texte" },
      h("span", { class: "enc-client seulement-bureau" }, nom),
      h("a", { class: "enc-client enc-client-lien seulement-mobile", href: lien(`#/dossier/${d.dossier_id}`), "aria-label": tr("Ouvrir le dossier : {client}", { client: nom }), onclick: ouvrir }, nom),
      h("span", { class: "enc-detail" }, [dossier && dossier.ref, servicesTexte(d.reservations)].filter(Boolean).join(" · ")),
      tags.length ? h("span", { class: "enc-tags" }, tags) : null,
      corrections.length ? h("span", { class: "enc-detail enc-correction" }, corrections.join(" ; ")) : null
    );
    const montant = h("strong", { class: "enc-montant" }, sans ? "—" : prix(d.reste));
    const actions = h(
      "span",
      { class: "enc-actions" },
      h("a", { class: "bouton secondaire petit enc-ouvrir seulement-bureau", href: lien(`#/dossier/${d.dossier_id}`), "aria-label": tr("Ouvrir le dossier : {client}", { client: nom }), onclick: ouvrir }, tr("Dossier")),
      corrige ? h("button", { class: "secondaire petit enc-corriger seulement-bureau", type: "button", "aria-label": tr("Corriger la commission : {client}", { client: nom }), onclick: () => ouvrirCorrection(d) }, tr("Corriger")) : null,
      // Téléphone : un seul bouton de 44 px par ligne, seulement s'il y a une commission à corriger (le dossier s'ouvre par le nom).
      corrige
        ? h(
            "button",
            {
              class: "bouton-icone secondaire enc-plus seulement-mobile",
              type: "button",
              "aria-haspopup": "dialog",
              "aria-label": tr("Plus d'actions : {client}", { client: nom }),
              title: tr("Plus d'actions"),
              onclick: () => {
                const geste = (libelle, faire) => h("button", { class: "secondaire menu-geste", type: "button", onclick: () => (fermer(), faire()) }, libelle);
                const fermer = modal(nom, h("div", { class: "modal-corps menu-gestes" }, geste(tr("Corriger la commission"), () => ouvrirCorrection(d)), geste(tr("Ouvrir le dossier"), () => (ouvrir(), naviguer(lien(`#/dossier/${d.dossier_id}`))))), { feuille: true, protege: false });
              },
            },
            icone("ellipsis", 22)
          )
        : null
    );
    // Classe posée ici plutôt qu'un :has() en CSS, que Safari ne lit qu'à partir d'iOS 15.4 (relecture de la PR 367).
    const classeLigne = corrige ? "enc-dossier avec-plus" : "enc-dossier";
    if (!ecrit) return h("li", { class: classeLigne }, h("div", { class: "enc-case" }, texte, montant), actions);
    const input = h("input", { type: "checkbox", "data-dossier": d.dossier_id, checked: coches.has(d.cle) });
    // Montant coché en couleur : classe « coche » sur la case (plutôt que :has(input:checked), absent d'iOS 15.0 à 15.3).
    const caseLigne = h("label", { class: coches.has(d.cle) ? "enc-case coche" : "enc-case" }, input, texte, montant);
    input.addEventListener("change", () => {
      if (input.checked) coches.add(d.cle);
      else coches.delete(d.cle);
      caseLigne.classList.toggle("coche", input.checked);
      maj();
    });
    return h("li", { class: classeLigne }, caseLigne, actions);
  };

  // « 2 dossiers à recevoir, 3 à venir » : un service pas encore fait n'est pas à réclamer. Un dossier qui a déjà un service fait se compte
  // avec ceux à recevoir, comme dans « Le mois ».
  const toutAVenir = (d) => d.reservations.every((r) => r.date_service && r.date_service >= ajd);
  const texteDossiers = (liste) => {
    const venir = liste.filter(toutAVenir).length;
    const faits = liste.length - venir;
    return [faits || !venir ? pluriel(faits, N_("{n} dossier à recevoir"), N_("{n} dossiers à recevoir")) : null, venir ? tr("{n} à venir", { n: venir }) : null].filter(Boolean).join(", ");
  };
  const cartePartenaire = (p) => {
    const dus = p.dossiers.filter((d) => d.coche);
    const sous = h("span", { class: "enc-coche", "aria-live": "polite" });
    sousTotaux.set(p.partenaire_id || "", sous);
    return h(
      "section",
      { class: "enc-partenaire" },
      h(
        "div",
        { class: "enc-tete" },
        h("h3", null, p.partenaire_id ? h("a", { href: lien(`#/partenaire/${p.partenaire_id}`) }, nomDe(p.partenaire_id)) : nomDe(p.partenaire_id)),
        h("span", { class: "droite-pile" }, h("strong", null, prix(p.reste)), h("span", null, texteDossiers(p.dossiers)), sous)
      ),
      h("ul", { class: "enc-liste" }, p.dossiers.map(ligneDossier)),
      ecrit && dus.length
        ? h(
            "div",
            { class: "enc-pied" },
            // Les dossiers passés avec une commission prévue : ceux d'un « tout encaisser » au prévu. Les autres se cochent à la main.
            h("button", { class: "secondaire petit", type: "button", onclick: () => ouvrirFeuille(dus) }, dus.length === p.dossiers.length ? tr("Tout encaisser") : pluriel(dus.length, N_("Encaisser {n} dossier passé"), N_("Encaisser {n} dossiers passés"))),
            h("span", { class: "aide" }, tr("soit {total}", { total: prix(sommeRestes(dus)) }))
          )
        : null
    );
  };

  // ---- La feuille d'encaissement : date, moyen, un montant par dossier (le prévu d'avance) -----------------------------------------
  const ouvrirFeuille = (dossiers) => {
    if (!dossiers.length || envoiEnCours) return;
    // La feuille appartient à l'entreprise où elle a été ouverte : rien ne s'écrit si elle n'est plus là (perimee).
    const date = saisie(h("input", { id: "enc-date", type: "date", value: jourLocal(), max: jourLocal(), required: true }), "date");
    const memo = lireMoyen();
    const moyen = h("select", { id: "enc-moyen" }, moyens.map((m) => h("option", { value: m.id, selected: m.id === memo }, tr(m.label))));
    const totalTexte = h("p", { class: "enc-total", "aria-live": "polite" });
    const bouton = h("button", { class: "principal", type: "submit" }, tr("Encaisser"));
    const plusieursPartenaires = new Set(dossiers.map((d) => d.partenaire_id || "")).size > 1;
    const blocs = dossiers.map((d, i) => {
      const dossier = dossierDe(d.dossier_id);
      const sans = d.sansCommission === d.reservations.length;
      const id = `enc-m-${i}`;
      const montant = entreeMontant({ id, value: sans ? "" : String(d.reste), required: true });
      const nom = `enc-suite-${i}`;
      const radio = (valeur, libelle) => {
        const label = h("label", { class: "case" }, h("input", { type: "radio", name: nom, value: valeur }), h("span", null, libelle));
        return { input: label.querySelector("input"), label };
      };
      const plusTard = radio("plus_tard", tr("Le reste viendra plus tard"));
      const solder = radio("solder", tr("Solder le dossier"));
      const resteTexte = h("span", { class: "aide" });
      const choixSuite = h("fieldset", { class: "enc-choix", hidden: true }, h("legend", null, tr("Moins que prévu")), plusTard.label, resteTexte, solder.label);
      const motifs = MOTIFS_ECART.map(([k, l]) => {
        const label = h("label", { class: "case puce" }, h("input", { type: "radio", name: `enc-motif-${i}`, value: k }), h("span", null, tr(l)));
        return { input: label.querySelector("input"), label };
      });
      const note = h("input", { id: `enc-note-${i}`, type: "text", maxlength: String(NOTE_ECART_MAX), autocomplete: "off" });
      const ecartTexte = h("p", { class: "ecart-reception", "aria-live": "polite" });
      const choixMotif = h("fieldset", { class: "enc-motif", hidden: true }, h("legend", null, tr("Motif de l'écart")), h("div", { class: "puces" }, motifs.map((m) => m.label)), h("div", { class: "champ" }, h("label", { for: `enc-note-${i}` }, tr("Note (facultative)")), note));
      const lire = () => {
        const v = montantDe(montant);
        const nature = natureMontant(d, v);
        const suite = nature === "moins" ? (plusTard.input.checked ? "plus_tard" : solder.input.checked ? "solder" : null) : "solder";
        const motif = (motifs.find((m) => m.input.checked) || {}).input;
        return { v, nature, suite, motif: motif ? motif.value : null, note: note.value };
      };
      const majBloc = () => {
        const { v, nature, suite } = lire();
        choixSuite.hidden = nature !== "moins";
        if (nature === "moins") resteTexte.textContent = tr("{reste} restent à recevoir sur ce dossier.", { reste: prix(arrondi(d.reste - v)) });
        const ecart = nature === "libre" || nature === "invalide" ? 0 : arrondi(d.dejaRecu + v - d.prevue);
        const avecMotif = suite === "solder" && ecart !== 0;
        choixMotif.hidden = !avecMotif;
        ecartTexte.textContent = avecMotif ? (ecart > 0 ? tr("{ecart} de plus que prévu.", { ecart: prix(ecart) }) : tr("{ecart} de moins que prévu.", { ecart: prix(-ecart) })) : "";
      };
      [montant, plusTard.input, solder.input].forEach((x) => x.addEventListener("input", () => (majBloc(), majTotal())));
      [plusTard.input, solder.input].forEach((x) => x.addEventListener("change", () => (majBloc(), majTotal())));
      const noeud = h(
        "li",
        { class: "enc-feuille-dossier" },
        h("p", { class: "enc-feuille-titre" }, h("strong", null, clientDuDossier(dossier) || (dossier && dossier.ref) || tr("Dossier")), h("span", null, [dossier && dossier.ref, plusieursPartenaires ? nomDe(d.partenaire_id) : null].filter(Boolean).join(" · "))),
        h("p", { class: "aide" }, sans ? tr("Pas de commission prévue : saisissez le montant reçu.") : d.dejaRecu > 0 ? tr("Reste prévu {reste}, déjà reçu {recu}.", { reste: prix(d.reste), recu: prix(d.dejaRecu) }) : tr("Prévu {reste}.", { reste: prix(d.reste) })),
        h("div", { class: "champ" }, h("label", { for: id }, tr("Montant reçu")), montant),
        choixSuite,
        ecartTexte,
        choixMotif
      );
      return { d, montant, lire, majBloc, noeud, champs: { montant, suite: plusTard.input, motif: motifs[0].input } };
    });
    const majTotal = () => {
      const montants = blocs.map((b) => montantDe(b.montant));
      const t = sommeMontants(montants);
      totalTexte.textContent = tr("Total encaissé : {total}", { total: prix(t) });
      bouton.textContent = blocs.length > 1 ? tr("Encaisser {n} dossiers", { n: blocs.length }) : tr("Encaisser {total}", { total: prix(t) });
    };
    const erreurs = { montant: tr("Saisissez le montant reçu."), date: tr("Indiquez la date de réception."), suite: tr("Choisissez si le reste viendra plus tard ou si le dossier est soldé."), motif: tr("Choisissez le motif de l'écart.") };
    const fermer = modal(
      dossiers.length > 1 ? tr("Encaisser {n} dossiers", { n: dossiers.length }) : tr("Encaisser la commission"),
      h(
        "form",
        {
          class: "modal-corps enc-feuille",
          novalidate: true,
          onsubmit: async (e) => {
            e.preventDefault();
            if (envoiEnCours) return;
            if (perimee()) {
              fermer();
              toast(tr("L'entreprise a changé : rien n'a été encaissé. Rouvrez la liste."), true);
              return;
            }
            // Un dossier qui a bougé depuis l'ouverture (versement noté sur un autre appareil, synchronisation) : on n'écrit rien, la liste se relit.
            const frais = new Map(aRecevoirParPartenaire(cx.db.reservations.filter(compte), netReservation, { ecartees: dossiersAnnules(), ajd }).flatMap((p) => p.dossiers.map((d) => [d.cle, d])));
            if (blocs.some((b) => { const f = frais.get(b.d.cle); return !f || f.reste !== b.d.reste || f.dejaRecu !== b.d.dejaRecu || f.reservations.length !== b.d.reservations.length; })) {
              fermer();
              toast(tr("Un dossier a changé depuis l'ouverture : rien n'a été encaissé. Vérifiez la liste."), true);
              rafraichir();
              return;
            }
            // Tout se vérifie avant d'écrire quoi que ce soit : un dossier mal rempli n'en laisse pas d'autres à moitié encaissés.
            const plan = [];
            [date, ...blocs.flatMap((b) => Object.values(b.champs))].forEach((c) => erreurChamp(c, null));
            // La feuille est en novalidate : le max du champ ne suffit pas, la date se contrôle comme celle d'un paiement.
            if (erreurDatePaiement(date.value, jourLocal()) === "futur") {
              erreurChamp(date, tr("La date du paiement ne peut pas être dans le futur."));
              return date.focus();
            }
            for (const b of blocs) {
              const raison = raisonIllisible(b.montant);
              if (raison) return refuserMontant(b.montant, raison);
              const l = b.lire();
              const r = ecrituresEncaissement(b.d, netReservation, { montant: l.v, date: date.value, moyen: moyen.value, suite: l.suite, motif: l.motif, note: l.note });
              if (r.erreur) {
                erreurChamp(r.erreur === "date" ? date : b.champs[r.erreur], erreurs[r.erreur]);
                focusPremiereErreur(e.target);
                return;
              }
              plan.push(r);
            }
            envoiEnCours = true;
            bouton.disabled = true;
            bouton.textContent = tr("Enregistrement…");
            garderMoyen(moyen.value);
            let faits = 0;
            try {
              for (const r of plan) {
                let ecrites = 0;
                for (const x of r.ecritures) {
                  // Un service réglé entre-temps (autre appareil, synchronisation) n'est pas encaissé une seconde fois.
                  const n = netReservation({ id: x.reservation_id });
                  if (n && n.commission_recue_le) continue;
                  await enregistrerLie("reservations_nets", "reservation_id", x.reservation_id, x.valeurs);
                  ecrites++;
                }
                if (ecrites) faits++;
              }
              fermer();
              toast(faits ? pluriel(faits, N_("{n} dossier encaissé."), N_("{n} dossiers encaissés.")) : tr("Rien à encaisser : ces dossiers étaient déjà réglés."));
            } catch (err) {
              fermer();
              toast(faits ? `${pluriel(faits, N_("{n} dossier encaissé."), N_("{n} dossiers encaissés."))} ${tr("Arrêt : {message}", { message: err.message })}` : tr("Enregistrement impossible : {message}", { message: err.message }), true);
            } finally {
              envoiEnCours = false;
              rafraichir();
            }
          },
        },
        h("div", { class: "grille-form compacte" }, h("div", { class: "champ" }, h("label", { for: "enc-date" }, tr("Reçu le")), date), h("div", { class: "champ" }, h("label", { for: "enc-moyen" }, tr("Moyen de paiement")), moyen)),
        h("ul", { class: "enc-feuille-liste" }, blocs.map((b) => b.noeud)),
        // Le total et le bouton restent en bas de la feuille, même avec beaucoup de dossiers cochés.
        h("div", { class: "barre-modal enc-feuille-barre" }, totalTexte, h("button", { class: "secondaire", type: "button", onclick: () => fermer() }, tr("Annuler")), bouton)
      ),
      { feuille: true }
    );
    blocs.forEach((b) => {
      montrerCompris(b.montant, () => reglages().devise, lireMontant);
      b.majBloc();
    });
    majTotal();
  };

  // ---- Corriger : la commission seule, ou le prix de vente et la commission (23.11.2026, migration 119) ----------------------------------
  // Un service à la fois : un dossier avec plusieurs services chez ce partenaire propose d'abord de choisir lequel. Le motif est obligatoire.
  // Ce qui a déjà été reçu ne bouge pas ; un prix changé passe par le chemin commun de la facture (total montré, confirmation si elle est partie).
  const ouvrirCorrection = (d) => {
    if (envoiEnCours || !d.reservations.length) return;
    const entite = cx.id;
    const dossier = dossierDe(d.dossier_id);
    const taxi = modeTaxi();
    let r = d.reservations[0];
    // Ce que la feuille a lu à l'ouverture, service par service : la base refuse la correction si l'un de ces montants a changé depuis.
    const ouverture = new Map(d.reservations.map((x) => [x.id, luCorrection(x, netReservation(x))]));

    const radio = (nom, valeur, libelle, coche = false) => {
      const label = h("label", { class: "case puce" }, h("input", { type: "radio", name: nom, value: valeur, checked: coche }), h("span", null, libelle));
      return { input: label.querySelector("input"), label };
    };
    const choixService = d.reservations.length > 1 ? d.reservations.map((x, i) => radio("corr-service", x.id, [x.libelle, x.date_service ? formatDate(x.date_service) : ""].filter(Boolean).join(", "), i === 0)) : [];
    const modeCommission = radio("corr-mode", "commission", tr("La commission seule"), true);
    const modePrix = radio("corr-mode", "prix", tr("Le prix et la commission"));
    const prixChamp = entreeMontant({ id: "corr-prix" });
    // Le montant compris sous les deux champs, posé une fois la feuille ouverte.
    let majCompris = () => {};
    const prixAide = h("span", { class: "aide" });
    const blocPrix = h("div", { class: "champ", hidden: true }, h("label", { for: "corr-prix" }, taxi ? tr("Nouveau prix de la course") : tr("Nouveau prix de vente")), prixChamp, prixAide);
    const commission = entreeMontant({ id: "corr-commission", required: true });
    const commissionAide = h("span", { class: "aide" });
    const recap = h("p", { class: "corr-recap", "aria-live": "polite" });
    const facture = h("p", { class: "bandeau-info corr-facture", hidden: true });
    const motifs = MOTIFS_CORRECTION.map(([k, l]) => radio("corr-motif", k, tr(l)));
    const note = h("input", { id: "corr-note", type: "text", maxlength: String(NOTE_CORRECTION_MAX), autocomplete: "off" });
    const noteLabel = h("label", { for: "corr-note" }, tr("Note (facultative)"));
    const bouton = h("button", { class: "principal", type: "submit" }, tr("Enregistrer la correction"));

    const mode = () => (modePrix.input.checked ? "prix" : "commission");
    const motif = () => (motifs.find((m) => m.input.checked) || {}).input?.value || null;
    const remplir = () => {
      const n = netReservation(r) || {};
      commission.value = n.commission_prevue === null || n.commission_prevue === undefined ? "" : String(Number(n.commission_prevue));
      prixChamp.value = r.montant_vente === null || r.montant_vente === undefined ? "" : String(Number(r.montant_vente));
      const actuelle = n.commission_prevue === null || n.commission_prevue === undefined ? tr("aucune") : prix(Number(n.commission_prevue));
      commissionAide.textContent = commissionDuPartenaire(n) ? tr("Actuelle : {montant}, annoncée par le partenaire.", { montant: actuelle }) : tr("Actuelle : {montant}.", { montant: actuelle });
      prixAide.textContent = tr("Actuel : {montant}.", { montant: r.montant_vente === null || r.montant_vente === undefined ? tr("aucun") : prix(Number(r.montant_vente)) });
      majCompris();
    };
    // Le récapitulatif suit la saisie : ancienne et nouvelle commission, ce qui reste à recevoir du partenaire.
    const majRecap = () => {
      blocPrix.hidden = mode() !== "prix";
      noteLabel.textContent = motif() === "autre" ? tr("Note (obligatoire)") : tr("Note (facultative)");
      const n = netReservation(r) || {};
      const avant = n.commission_prevue === null || n.commission_prevue === undefined ? null : Number(n.commission_prevue);
      const c = montantDe(commission);
      const recu = Number(n.commission_recue) || 0;
      const phrases = [];
      if (c !== null && c >= 0) {
        if (avant !== null && arrondi(c) !== arrondi(avant)) phrases.push(tr("Commission {avant} → {apres} ({ecart}).", { avant: prix(avant), apres: prix(c), ecart: (c > avant ? "+" : "−") + prix(Math.abs(arrondi(c - avant))) }));
        if (c < recu) phrases.push(tr("Le partenaire a déjà versé {recu} : la commission ne peut pas descendre en dessous.", { recu: prix(recu) }));
        else if (recu > 0) phrases.push(arrondi(c - recu) === 0 ? tr("Déjà reçu {recu} : le service sera soldé.", { recu: prix(recu) }) : tr("Déjà reçu {recu} : il restera {reste} à recevoir.", { recu: prix(recu), reste: prix(arrondi(c - recu)) }));
        else phrases.push(c === 0 ? tr("Plus rien à recevoir : le service sera soldé.") : tr("À recevoir du partenaire : {reste}.", { reste: prix(c) }));
      }
      recap.textContent = phrases.join(" ");
      // Le prix change sur un service déjà facturé : la facture n'est jamais modifiée en silence (Taxi : prix interne, jamais montré).
      const a = apercuPrixSaisi();
      const textes = a ? texteFacture(a) : [];
      facture.hidden = !textes.length;
      facture.textContent = textes.join(" ");
    };
    choixService.forEach((x) => x.input.addEventListener("change", () => { r = d.reservations.find((y) => y.id === x.input.value) || r; remplir(); majRecap(); }));
    [modeCommission.input, modePrix.input, ...motifs.map((m) => m.input)].forEach((x) => x.addEventListener("change", majRecap));
    [commission, prixChamp].forEach((x) => x.addEventListener("input", majRecap));

    // L'aperçu de la facture pour le prix saisi (apercuFacture), ou null quand le prix ne change pas ou que le service n'est sur aucun document.
    function apercuPrixSaisi() {
      const p = montantDe(prixChamp);
      if (mode() !== "prix" || p === null || !(p > 0) || arrondi(p) === arrondi(Number(r.montant_vente) || 0)) return null;
      return apercuFacture(r, { montant_vente: arrondi(p) });
    }
    // Ce que deviennent les factures, en mots : elle suit (total), elle a été envoyée (confirmation demandée), ou elle garde l'ancien prix et pourquoi.
    function texteFacture(a) {
      if (a.taxi) return [];
      const nomDoc = (type) => (type === "facture_locale" ? tr("La facture locale") : tr("La facture"));
      const t = [];
      if (a.changements.length && !a.droit) t.push(tr("Votre rôle ne permet pas de modifier la facture : elle garde l'ancien prix, à corriger par une personne qui en a le droit."));
      else if (a.suit) {
        if (arrondi(a.avant) !== arrondi(a.apres)) t.push(tr("{doc} suit le nouveau prix : total {avant} → {apres}.", { doc: nomDoc(a.type), avant: prix(a.avant), apres: prix(a.apres) }));
        else if (arrondi(a.placeAvant) !== arrondi(a.placeApres)) t.push(tr("{doc} suit le nouveau prix : à régler sur place {avant} → {apres}.", { doc: nomDoc(a.type), avant: prix(a.placeAvant), apres: prix(a.placeApres) }));
        else t.push(tr("{doc} suit le nouveau prix.", { doc: nomDoc(a.type) }));
        if (a.envoye) t.push(tr("Elle a été envoyée au client le {date} : il faudra la lui renvoyer. Une confirmation vous sera demandée.", { date: formatDate(a.envoye) }));
      }
      for (const x of a.restants) t.push(tr("{doc} répartit ce service sur {n} lignes : elle garde l'ancien prix, à corriger dans le document.", { doc: nomDoc(x.type), n: x.lignes }));
      return t;
    }

    const erreurs = {
      commission: tr("Saisissez la nouvelle commission (0 ou plus, deux décimales au plus)."),
      prix: tr("Saisissez le nouveau prix (plus que 0, deux décimales au plus)."),
      sous_recu: tr("Le partenaire a déjà versé plus que ce montant : annulez d'abord la réception dans « Commissions reçues »."),
      au_dessus_prix: tr("La commission dépasse le prix de vente."),
      inchange: tr("Rien ne change : modifiez la commission ou le prix."),
      motif: tr("Choisissez le motif de la correction."),
      note: tr("Ajoutez une note courte pour « Autre »."),
      reglee: tr("Cette commission est déjà soldée."),
    };
    const champDe = { commission, prix: prixChamp, sous_recu: commission, au_dessus_prix: commission, inchange: commission, motif: motifs[0].input, note, reglee: commission };
    const fermer = modal(
      tr("Corriger la commission"),
      h(
        "form",
        {
          class: "modal-corps enc-feuille corr-feuille",
          novalidate: true,
          onsubmit: async (e) => {
            e.preventDefault();
            if (envoiEnCours) return;
            if (perimee()) {
              fermer();
              toast(tr("L'entreprise a changé : rien n'a été corrigé. Rouvrez la liste."), true);
              return;
            }
            const frais = cx.db.reservations.find((x) => x.id === r.id);
            if (!frais) return void fermer();
            Object.values(champDe).forEach((c) => erreurChamp(c, null));
            const illisible = [commission, ...(mode() === "prix" ? [prixChamp] : [])].find(raisonIllisible);
            if (illisible) return refuserMontant(illisible, raisonIllisible(illisible));
            const choix = { mode: mode(), commission: montantDe(commission), prix: montantDe(prixChamp), motif: motif(), note: note.value };
            const res = correctionCommission(frais, netReservation(frais), choix);
            if (res.erreur) {
              erreurChamp(champDe[res.erreur], erreurs[res.erreur]);
              focusPremiereErreur(e.target);
              return;
            }
            // La facture : ce qu'elle devient, confirmé avant d'écrire si elle est déjà partie. Elle s'écrit avec le reste, dans la même transaction.
            const a = res.prix !== null ? apercuPrixSaisi() : null;
            if (a && !a.taxi && a.droit && a.suit && a.envoye) {
              const ok = await confirmer(`${texteFacture(a).join(" ")}`, tr("Enregistrer la correction"));
              if (!ok) return;
            }
            const documents = a && a.droit ? a.changements.map(({ doc, suite }) => ({ id: doc.id, updated_at: doc.updated_at, contenu: separerNets(suite).contenu, complet: suite })) : [];
            envoiEnCours = true;
            bouton.disabled = true;
            bouton.textContent = tr("Enregistrement…");
            try {
              await appliquerLignes(async () => {
                const x = await etat.store.corrigerCommission({ reservationId: frais.id, entiteId: entite, commission: res.commission, prix: res.prix, motif: choix.motif, note: res.note, lu: ouverture.get(frais.id), documents });
                const complets = new Map(documents.map((dd) => [dd.id, dd.complet]));
                return { resultat: x, lignes: { reservations_nets: [x.nets], reservations: [x.reservation], documents: (x.documents || []).map((dd) => ({ ...dd, contenu: complets.get(dd.id) })) } };
              });
              fermer();
              const fait = res.solde ? tr("Commission corrigée : {montant}, le service est soldé.", { montant: prix(res.apres) }) : tr("Commission corrigée : {montant}, reste à recevoir {reste}.", { montant: prix(res.apres), reste: prix(res.reste) });
              const garde = a && !a.taxi && (a.restants.length || (a.changements.length && !a.droit)) ? ` ${tr("La facture garde l'ancien prix : corrigez-la dans le document.")}` : "";
              toast(fait + garde);
            } catch (err) {
              fermer();
              const refus = ((err.message || "").match(/corriger_commission:(\w+)/) || [])[1];
              toast(refus && REFUS_CORRECTION[refus] ? tr(REFUS_CORRECTION[refus]) : refus && erreurs[refus] ? erreurs[refus] : tr("Enregistrement impossible : {message}", { message: err.message }), true);
            } finally {
              envoiEnCours = false;
              // La liste se redessine avec les nouveaux montants : les dossiers cochés et la hauteur restent.
              if (!gestesSeuls) noterRetour(null, coches, cx.id);
              rafraichir();
            }
          },
        },
        h("p", { class: "enc-feuille-titre" }, h("strong", null, clientDuDossier(dossier) || (dossier && dossier.ref) || tr("Dossier")), h("span", null, [dossier && dossier.ref, nomDe(d.partenaire_id)].filter(Boolean).join(" · "))),
        choixService.length ? h("fieldset", { class: "enc-motif" }, h("legend", null, tr("Service")), h("div", { class: "puces" }, choixService.map((x) => x.label))) : h("p", { class: "aide" }, servicesTexte(d.reservations)),
        h("fieldset", { class: "enc-motif" }, h("legend", null, tr("Ce qui change")), h("div", { class: "puces" }, modeCommission.label, modePrix.label)),
        blocPrix,
        h("div", { class: "champ" }, h("label", { for: "corr-commission" }, tr("Nouvelle commission")), commission, commissionAide),
        recap,
        facture,
        h("fieldset", { class: "enc-motif" }, h("legend", null, tr("Motif")), h("div", { class: "puces" }, motifs.map((m) => m.label)), h("div", { class: "champ" }, noteLabel, note)),
        h("p", { class: "aide" }, tr("L'ancien montant reste dans le journal et sur la fiche du service. Le voucher et les messages au client ne montrent jamais la commission.")),
        h("div", { class: "barre-modal enc-feuille-barre" }, h("button", { class: "secondaire", type: "button", onclick: () => fermer() }, tr("Annuler")), bouton)
      ),
      { feuille: true, ferme: () => window.removeEventListener("hashchange", quitter) }
    );
    // Changer d'écran, d'entreprise ou de compte ferme la feuille : elle ne reste pas ouverte sur un autre écran (l'enregistrement le refusait déjà).
    const ecranOuverture = location.hash;
    const quitter = () => {
      if (location.hash !== ecranOuverture || perimee()) fermer();
    };
    window.addEventListener("hashchange", quitter);
    const devise = () => reglages().devise;
    const comprisC = montrerCompris(commission, devise, lireMontant);
    const comprisPrix = montrerCompris(prixChamp, devise, lireMontant);
    majCompris = () => (comprisC(), comprisPrix());
    remplir();
    majRecap();
    // Les factures du dossier ne sont pas chargées sur cet écran : l'avertissement de facture se recalcule une fois qu'elles sont là.
    chargerDossier(d.dossier_id).then(majRecap).catch(() => {});
  };

  // ---- Reçues, sans limite de durée : revoir un encaissement, annuler une erreur ----------------------------------------------------
  const annuler = async (d) => {
    const dossier = dossierDe(d.dossier_id);
    // Une réception ancienne a pu entrer dans un relevé ou une facture déjà envoyés : on le dit avant d'annuler.
    const ancienne = !!d.le && d.le < ajouterJours(ajd, -90);
    const ok = await confirmer((ancienne ? tr("Cette réception date de plus de 90 jours : si son mois a déjà été relevé ou envoyé à la fiduciaire, le relevé sera marqué modifié.") + " " : "") + tr("Annuler la réception de {montant} pour {client} ? Le dossier revient dans les commissions à recevoir.", { montant: prix(d.recu), client: clientDuDossier(dossier) || (dossier && dossier.ref) || "" }), tr("Annuler la réception"), true, tr("Garder"));
    if (!ok || envoiEnCours) return;
    envoiEnCours = true;
    try {
      for (const r of d.reservations) await enregistrerLie("reservations_nets", "reservation_id", r.id, VALEURS_ANNULATION);
      toast(tr("Le dossier revient dans les commissions à recevoir."));
    } catch (err) {
      toast(tr("Enregistrement impossible : {message}", { message: err.message }), true);
    } finally {
      envoiEnCours = false;
      rafraichir();
    }
  };
  if (gestesSeuls) return { ouvrirFeuille, ouvrirCorrection, annuler };
  // Une commission reçue (un dossier chez un partenaire) telle que la liste la décrit ; `annuler(d)` défait la réception.
  const decrireRecue = (d, partenaireId) => {
    const dossier = dossierDe(d.dossier_id);
    const quoi = [
      d.partiel ? tr("versement partiel le {date}", { date: formatDate(d.le) }) : tr("reçue le {date}", { date: formatDate(d.le) }),
      d.moyen ? nomMoyen(d.moyen) : null,
      d.ecart ? tr("écart {ecart}", { ecart: (d.ecart > 0 ? "+" : "−") + prix(Math.abs(d.ecart)) }) : null,
      d.motif ? [libelleMotif(d.motif), d.note].filter(Boolean).join(" : ") : null,
      d.parCorrection ? tr("soldée par correction") : null,
    ].filter(Boolean);
    const nom = clientDuDossier(dossier) || (dossier && dossier.ref) || tr("Dossier");
    const services = servicesTexte(d.reservations);
    const partenaire = nomDe(partenaireId);
    return { ...d, cle: d.cle, dossier, nom, ref: (dossier && dossier.ref) || "", services, quoi, partenaire, partenaire_id: partenaireId || "", texte: [nom, dossier && dossier.ref, services, modeTaxi() ? "" : partenaire, d.moyen ? nomMoyen(d.moyen) : "", d.motif ? libelleMotif(d.motif) : ""].filter(Boolean).join(" ") };
  };
  const lignesRecues = recues.flatMap((p) => p.dossiers.map((d) => decrireRecue(d, p.partenaire_id)));
  const nbRecues = lignesRecues.length;
  // La liste des commissions reçues : recherche, versements partiels et écarts, mois de réception, partenaire (pas pour Taxi : ses chauffeurs ne sont pas
  // connus de l'outil), tri sur chaque colonne ; le pied additionne ce qui est affiché.
  const sectionRecues = () => {
    const partenairesRecus = [...new Map(lignesRecues.map((l) => [l.partenaire_id, l.partenaire])).entries()];
    const colonnes = [
      { cle: "date", titre: tr("Reçue le"), rendu: (l) => formatDate(l.le), tri: (l) => l.le || "", mobile: "sous" },
      { cle: "client", titre: tr("Client"), rendu: (l) => h("span", null, h("a", { class: "enc-client", href: lien(`#/dossier/${l.dossier_id}`), onclick: () => noterRetour(l.dossier_id, coches, cx.id) }, l.nom), l.ref ? h("small", { class: "liste-sous" }, l.ref) : null), tri: (l) => l.nom, mobile: "titre" },
      ...(modeTaxi() ? [] : [{ cle: "partenaire", titre: tr("Partenaire"), rendu: (l) => l.partenaire, tri: (l) => l.partenaire, mobile: "sous" }]),
      { cle: "detail", titre: tr("Détail"), rendu: (l) => h("span", null, l.services, h("small", { class: "liste-sous" }, l.quoi.join(", "))), rendu_mobile: (l) => [l.services, l.quoi.join(", ")].filter(Boolean).join(" · "), tri: (l) => l.services, mobile: "pied" },
      { cle: "recu", titre: tr("Reçu"), num: true, rendu: (l) => prix(l.recu), tri: (l) => l.recu, mobile: "droite" },
    ];
    return listeFiltrable({
      id: `commissions-recues|${cx.id}`,
      lignes: lignesRecues,
      texte: (l) => l.texte,
      recherche: { placeholder: modeTaxi() ? tr("Client, référence, course") : tr("Client, partenaire, référence"), libelle: tr("Rechercher une commission reçue") },
      puces: [
        { valeur: "", libelle: tr("Toutes") },
        { valeur: "partiel", libelle: tr("Versements partiels"), test: (l) => l.partiel },
        { valeur: "ecart", libelle: tr("Avec écart"), test: (l) => !!l.ecart },
      ],
      date: (l) => l.le,
      libelleMois: tr("Mois de réception"),
      extras: modeTaxi() || partenairesRecus.length < 2 ? [] : [{ cle: "partenaire", libelle: tr("Partenaire"), options: partenairesRecus.map(([valeur, libelle]) => ({ valeur, libelle })), test: (l, v) => l.partenaire_id === v }],
      colonnes,
      tri: { cle: "date", decroissant: true },
      actions: ecrit ? (l) => h("button", { class: "lien", type: "button", onclick: () => annuler(l) }, tr("Annuler"), h("span", { class: "visuellement-cache" }, ` ${l.nom}`)) : null,
      vide: [tr("Aucune commission reçue"), ""],
      pied: (v) => [pluriel(v.length, N_("{n} commission dans la liste"), N_("{n} commissions dans la liste")), tr("Reçu {montant}", { montant: prix(somme(v, (l) => l.recu)) })],
    });
  };


  const noeud = h(
    "div",
    { class: "enc-commissions" },
    partenaires.length
      ? h(
          "section",
          { class: "commissions-recevoir" },
          h("h2", null, tr("Commissions des prestataires")),
          h("p", { class: "aide" }, ecrit ? tr("Cochez les dossiers que le partenaire vous a payés. Le total coché s'affiche sous son nom et un montant différent se corrige avant d'encaisser.") : tr("Ce que chaque partenaire doit encore, dossier par dossier.")),
          partenaires.map(cartePartenaire),
          ecrit ? barre : null
        )
      : null,
    nbRecues
      ? h(
          "section",
          { class: "commissions-recues" },
          h("h2", null, tr("Commissions reçues"), h("span", { class: "tag" }, nbRecues)),
          sectionRecues().noeud,
          ecrit && !modeTaxi() ? h("p", { class: "bandeau-info" }, tr("Si une facture pour la fiduciaire a déjà été créée pour ce service, elle ne s'annule pas d'ici : vérifiez l'écran Fiduciaire.")) : null
        )
      : null
  );
  // La Comptabilité : choisir dans une autre entreprise décoche ici.
  noeud.decocher = () => {
    if (!coches.size) return;
    coches.clear();
    for (const i of noeud.querySelectorAll(".enc-case input:checked")) (i.checked = false), i.closest(".enc-case").classList.remove("coche");
    maj();
  };
  // Revenu d'un dossier : la sélection d'avant (barre et sous-totaux), puis la même hauteur.
  if (coches.size) maj();
  // Après la mise en haut d'un écran neuf (app.mjs, restaurerDefilement) : une fois l'écran posé, puis une seconde pour une mise en page tardive.
  if (retour) for (const ms of [0, 150]) setTimeout(() => window.scrollTo(0, retour.y), ms);
  const tousDossiers = partenaires.flatMap((p) => p.dossiers);
  return { noeud, total, nbPartenaires: partenaires.length, nbVenir: tousDossiers.filter(toutAVenir).length, nbFaits: tousDossiers.filter((d) => !toutAVenir(d)).length, rien: !partenaires.length };
}
