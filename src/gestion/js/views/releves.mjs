// Relevés mensuels par partenaire (migration 207) : un document par partenaire et par mois de service, pour la fiduciaire, à la place d'une
// pile de factures. Les factures individuelles continuent d'exister, le relevé les cite. Réservé à « fiduciaire.gerer » et « partenaires.nets ».
// Un mois : #/fiduciaire/releves/2026-11 ; un partenaire : #/fiduciaire/releves/2026-11/<partenaire>.
import { etat, peut, reglages, entiteActive, voitToutDans } from "../etat.mjs";
import { h, modal, toast, confirmer } from "../ui.mjs";
import { formatMontant, formatDate } from "../calc.mjs";
import { jourLocal } from "../contexte-org.mjs";
import { texteManque } from "../fiduciaire-textes.mjs";
import { relevesDuMois, totauxDuMois, moisVoisin, versementsDe, relevesAllumes, peutVoirReleves, dateCommission } from "../releves-calc.mjs";
import { moisEn } from "../releves-textes.mjs";
import { feuillesDuMois, classeur, csv } from "../releves-tableur.mjs";
import { fabriquerPdfReleves } from "./releves-pdf.mjs";
import { feuilleFacture } from "./fiduciaire-pdf.mjs";
import { ongletsFiduciaire, lienService } from "./fiduciaire-onglets.mjs";
import { boutonsManque, avecSortieEnAttente } from "./fiduciaire-actions.mjs";
import { chargerSortisBanque } from "./paiement-partenaire.mjs";
import { apercuA4, vide } from "./commun.mjs";
import { partageFichiers, partager, enregistrer } from "./partage.mjs";
import { langueActive, tr } from "../i18n.mjs";

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const nomMois = (mois) => {
  const t = new Intl.DateTimeFormat(langueActive() === "en" ? "en-GB" : "fr-FR", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${mois}-01T00:00:00Z`));
  return t.charAt(0).toUpperCase() + t.slice(1);
};
const fichierSur = (s) => String(s || "").normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "partner";

const CHAMPS = {
  date_service: () => tr("Date du service"),
  dossier: () => tr("Dossier"),
  libelle: () => tr("Service"),
  annule: () => tr("Annulé"),
  sur_place: () => tr("Payé sur place"),
  vente: () => tr("Vente"),
  net_prevu: () => tr("Net prévu"),
  net_paye: () => tr("Net payé"),
  paiements: () => tr("Versements"),
  commission_prevue: () => tr("Commission prévue"),
  commission_recue: () => tr("Commission reçue"),
  commission_recue_le: () => tr("Commission reçue le"),
  part: () => tr("Part de l'agence"),
  factures: () => tr("Factures et avoirs"),
};
const MONTANTS = new Set(["vente", "net_prevu", "net_paye", "commission_prevue", "commission_recue", "part"]);

export async function vueReleves(moisUrl, cleUrl) {
  const racine = h("div", { "data-titre": tr("Relevés par partenaire"), "data-large": true, class: "fiduciaire releves" });
  const titre = h("div", { class: "entete" }, h("div", null, h("h1", null, tr("Relevés par partenaire")), h("p", { class: "sous" }, tr("Un document par partenaire et par mois de service : les services, les factures émises, les commissions reçues et les nets payés. Ce n'est pas une facture."))));
  const bloquer = (t, texte) => {
    racine.replaceChildren(titre, vide(t, texte, h("a", { class: "bouton secondaire", href: "#/fiduciaire" }, tr("Ouvrir l'écran Fiduciaire"))));
    return racine;
  };
  if (!peutVoirReleves(peut, { voitTout: voitToutDans(etat.entiteId), reglages: reglages() })) return bloquer(tr("Accès réservé"), tr("Les relevés montrent les nets payés : ils demandent les droits de gérer la fiduciaire et de voir les nets, sur tous les dossiers d'une entreprise qui a l'écran Fiduciaire."));
  if (!relevesAllumes(reglages())) return bloquer(tr("Relevés éteints"), tr("Allumez-les dans les réglages en bas de l'écran Fiduciaire."));

  const entiteId = etat.entiteId;
  const devise = reglages().devise || (etat.db.reglages || {}).devise || "";
  // Sans mois dans l'adresse : le mois qui vient de finir, celui qu'on envoie à la fiduciaire. Le jour de l'organisation, comme la base
  // (jour_organisation), pas celui de l'appareil (relecture R405-06).
  const courant = jourLocal().slice(0, 7);
  const mois = /^\d{4}-(0[1-9]|1[0-2])$/.test(moisUrl || "") ? moisUrl : moisVoisin(courant, -1);
  const cle = cleUrl ? decodeURIComponent(cleUrl) : null;
  const lien = (m, c = null) => `#/fiduciaire/releves/${m}${c ? `/${encodeURIComponent(c)}` : ""}`;
  const m = (v) => formatMontant(v, devise);
  const etatEcran = { releves: [], factures: [], occupe: false };

  async function charger() {
    const versions = await etat.store.relevesListe(entiteId, mois);
    if (versions === null) return false;
    const [lignes, factures] = await Promise.all([etat.store.releveLignes(entiteId, mois), etat.store.fiduciaireListe()]);
    etatEcran.releves = relevesDuMois(lignes, versions);
    etatEcran.factures = (factures || []).filter((f) => f.entite_id === entiteId);
    return true;
  }

  async function agir(travail, succes) {
    if (etatEcran.occupe) return;
    etatEcran.occupe = true;
    rendre();
    let erreur = null;
    let retour;
    try {
      retour = await travail();
    } catch (err) {
      erreur = err;
    }
    try {
      await charger();
    } catch (err) {
      erreur = erreur || err;
    }
    etatEcran.occupe = false;
    rendre();
    if (erreur) toast(erreur.message, true);
    else if (succes) toast(succes(retour));
  }

  // ---- État d'un relevé -------------------------------------------------------------------------------------------
  const libelleEtat = (r) => {
    const e = r.etat;
    if (e.code === "sans_partenaire") return tr("Sans prestataire");
    if (e.code === "envoye") return tr("Envoyé le {date}", { date: formatDate(e.envoyee.envoye_le) });
    if (e.code === "modifie") return e.pret ? tr("Modifié, version {n} à envoyer", { n: e.pret.version }) : tr("Modifié depuis l'envoi");
    if (e.code === "prepare") return tr("Préparé");
    if (e.code === "perime") return tr("À préparer à nouveau");
    return tr("À préparer");
  };
  const badge = (r) => h("span", { class: `rel-etat ${r.etat.code}` }, libelleEtat(r));
  const aEnvoyer = (r) => r.etat.pret && r.etat.code !== "envoye";

  // ---- Fichiers ---------------------------------------------------------------------------------------------------
  const sortir = async (fichier, partage) => {
    if (partage && partageFichiers([fichier])) {
      const res = await partager([fichier]);
      if (res !== "ok" && res !== "annule") enregistrer([fichier]);
    } else enregistrer([fichier]);
  };

  // La version à imprimer d'un relevé : l'envoyée si rien n'a changé, sinon une version préparée maintenant (la base copie les chiffres).
  async function versionAJour(r) {
    if (r.etat.code === "envoye") return r.etat.envoyee;
    if (r.etat.pret) return r.etat.pret;
    const id = await etat.store.relevePreparer(entiteId, r.cle, mois);
    const versions = await etat.store.relevesListe(entiteId, mois);
    const v = (versions || []).find((x) => x.id === id);
    if (!v) throw new Error(tr("Le relevé préparé n'a pas pu être relu."));
    return v;
  }
  // Les chiffres sont relus au moment d'imprimer : l'écran a pu rester ouvert pendant qu'un montant changeait ailleurs.
  const relire = async () => {
    await charger();
    return etatEcran.releves;
  };
  // Une version qui sort de l'outil (téléchargée ou partagée) peut partir par e-mail : la base la garde telle quelle, « préparer » en
  // créera une nouvelle (relecture R405-02). Noté avant de sortir le fichier.
  const noterTelecharges = async (versions) => {
    for (const v of versions) if (!v.envoye_le && !v.telecharge_le) await etat.store.releveNoterTelechargement(v.id);
  };
  const precedenteDe = (versions, v) => versions.filter((x) => x.envoye_le && x.version < v.version).sort((a, b) => b.version - a.version)[0] || null;
  const nomFichier = (r, v) => `statement-${mois}-${fichierSur(r.nom)}-v${v.version}`;

  async function pdfPartenaire(r, partage = false, ancienne = null) {
    await agir(async () => {
      toast(tr("Préparation du PDF…"));
      // Une version déjà envoyée se retélécharge telle quelle ; sinon le relevé du moment.
      const frais = ancienne ? r : (await relire()).find((x) => x.cle === r.cle);
      if (!frais) throw new Error(tr("Rien à mettre sur ce relevé"));
      const v = ancienne || (await versionAJour(frais));
      const { blob, nom } = await fabriquerPdfReleves({ releves: [{ version: v, precedente: precedenteDe(frais.versions, v) }] }, nomFichier(frais, v));
      await noterTelecharges([v]);
      await sortir(new File([blob], nom, { type: "application/pdf" }), partage);
    });
  }

  async function pdfDuMois(partage = false) {
    if (!etatEcran.releves.some((r) => r.cle)) return toast(tr("Aucun relevé pour ce mois."), true);
    await agir(async () => {
      toast(tr("Préparation du PDF…"));
      const avec = (await relire()).filter((r) => r.cle);
      if (!avec.length) throw new Error(tr("Aucun relevé pour ce mois."));
      const releves = [];
      for (const r of avec) {
        const version = await versionAJour(r);
        releves.push({ version, precedente: precedenteDe(r.versions, version) });
      }
      const emetteur = releves[0].version.contenu.emetteur;
      const sans = etatEcran.releves.find((r) => !r.cle);
      const { blob, nom } = await fabriquerPdfReleves({ synthese: { mois, emetteur, devise, releves, sansPartenaire: sans ? sans.brutes : [] }, releves }, `statements-${mois}-${entiteActive().slug}`);
      await noterTelecharges(releves.map((x) => x.version));
      await sortir(new File([blob], nom, { type: "application/pdf" }), partage);
    });
  }

  // Le tableur dit les chiffres d'aujourd'hui, avec l'état de chaque relevé.
  const etatEn = (r) => {
    const e = r.etat;
    if (e.code === "envoye") return `Sent ${e.envoyee.envoye_le} (v${e.envoyee.version})`;
    if (e.code === "modifie") return `Changed since version ${e.envoyee.version}`;
    if (e.code === "prepare") return `Prepared, not sent (v${e.pret.version})`;
    return e.code === "sans_partenaire" ? "On no statement" : "Not prepared";
  };
  function tableur(type) {
    const feuilles = feuillesDuMois({ releves: etatEcran.releves, devise, mois, etat: etatEn });
    const nom = `statements-${mois}-${entiteActive().slug}.${type}`;
    const fichier = type === "xlsx" ? new File([classeur(feuilles)], nom, { type: XLSX }) : new File([csv(feuilles[1].lignes)], nom, { type: "text/csv;charset=utf-8" });
    enregistrer([fichier]);
  }

  // ---- Envoi ------------------------------------------------------------------------------------------------------
  function marquer(liste) {
    const jour = jourLocal();
    const champDate = h("input", { type: "date", id: "rel-date-envoi", value: jour, max: jour });
    const fermer = modal(
      tr("Marquer envoyé à la fiduciaire"),
      h(
        "div",
        { class: "modal-corps" },
        h("p", null, liste.length === 1 ? tr("Relevé de {nom}, version {n}.", { nom: liste[0].nom, n: liste[0].etat.pret.version }) : tr("{n} relevés préparés de {mois}.", { n: liste.length, mois: nomMois(mois) })),
        h("p", { class: "aide" }, tr("Une version envoyée est gardée telle quelle. Un avoir ou un montant corrigé ensuite s'affichera comme une modification.")),
        h("label", { for: "rel-date-envoi" }, tr("Date d'envoi")),
        champDate,
        h("div", { class: "actions" }, h("button", { class: "secondaire", type: "button", onclick: () => fermer() }, tr("Annuler")), h("button", { class: "principal", type: "button", onclick: () => { const jour = champDate.value; if (!jour) return toast(tr("La date d'envoi manque"), true); fermer(); agir(() => etat.store.relevesEnvoyer(liste.map((r) => r.etat.pret.id), jour), (n) => tr("{n} relevé(s) marqué(s) envoyé(s).", { n })); } }, tr("Marquer envoyé")))
      )
    );
  }

  async function retirerEnvoi(r) {
    if (!(await confirmer(tr("Retirer la mention d'envoi du relevé de {nom} ? À faire seulement s'il n'est pas parti.", { nom: r.nom }), tr("Retirer"), true))) return;
    agir(() => etat.store.releveRetirerEnvoi(r.etat.envoyee.id), () => tr("Mention d'envoi retirée."));
  }

  function voirFacture(numero) {
    const f = etatEcran.factures.find((x) => x.numero === numero);
    if (!f) return toast(tr("Cette facture n'est pas dans la liste chargée."), true);
    const fermer = modal(f.numero, h("div", { class: "modal-corps" }, apercuA4(() => feuilleFacture(f)).zone, h("div", { class: "actions" }, h("button", { class: "secondaire", type: "button", onclick: () => fermer() }, tr("Fermer")))), { large: true });
  }

  // ---- Morceaux d'écran -------------------------------------------------------------------------------------------
  const barreMois = () =>
    h(
      "div",
      { class: "rel-mois" },
      h("a", { class: "bouton secondaire rel-pas", href: lien(moisVoisin(mois, -1), null), "aria-label": tr("Mois précédent") }, "‹"),
      h("label", { class: "sr-seulement", for: "rel-choix-mois" }, tr("Mois du service")),
      h("select", { id: "rel-choix-mois", onchange: (e) => (location.hash = lien(e.target.value)) }, [...new Set([mois, ...Array.from({ length: 25 }, (_, i) => moisVoisin(courant, 1 - i))])].sort().reverse().map((x) => h("option", { value: x, selected: x === mois }, nomMois(x)))),
      h("a", { class: "bouton secondaire rel-pas", href: lien(moisVoisin(mois, 1), null), "aria-label": tr("Mois suivant") }, "›")
    );

  // Le flux du mois, écrit comme l'opération qu'il est : entrées moins sorties égale solde.
  const flux = (t) =>
    h(
      "section",
      { class: "rel-flux", "aria-label": tr("Flux d'argent du mois") },
      h(
        "div",
        { class: "rel-operation" },
        h("div", { class: "rel-terme" }, h("span", null, tr("Commissions reçues")), h("strong", null, m(t.entrees))),
        h("span", { class: "rel-signe", "aria-hidden": "true" }, "−"),
        h("div", { class: "rel-terme" }, h("span", null, tr("Nets payés")), h("strong", null, m(t.sorties))),
        h("span", { class: "rel-signe", "aria-hidden": "true" }, "="),
        h("div", { class: "rel-terme solde" }, h("span", null, tr("Solde")), h("strong", null, m(t.solde)))
      ),
      h(
        "dl",
        { class: "rel-a-cote" },
        [[tr("Part de l'agence"), m(t.part)], [tr("Facturé, avoirs déduits"), m(t.facture)], [tr("Reste à payer aux partenaires"), m(t.reste_net)], [tr("Commissions à recevoir"), m(t.reste_commission)]].map(([a, b]) => h("div", null, h("dt", null, a), h("dd", null, b)))
      )
    );

  function vueMois() {
    const liste = etatEcran.releves;
    const avec = liste.filter((r) => r.cle);
    const prets = avec.filter(aEnvoyer);
    const modifies = avec.filter((r) => r.etat.code === "modifie").length;
    const total = totauxDuMois(liste);
    if (!liste.length) return [vide(tr("Aucun service en {mois}", { mois: nomMois(mois) }), tr("Les relevés suivent la date du service (sans date : la première facture, sinon le paiement). Choisissez un autre mois."))];
    const rangee = (r) =>
      h(
        r.cle ? "a" : "div",
        { class: `rel-rangee${r.cle ? "" : " sans"}`, href: r.cle ? lien(mois, r.cle) : null },
        h("span", { class: "rel-nom" }, h("strong", null, r.cle ? r.nom : tr("Sans prestataire")), h("small", null, r.cle ? tr("{n} service(s)", { n: r.totaux.services }) : tr("{n} service(s) sur aucun relevé : ajoutez le prestataire à la réservation", { n: r.totaux.services })), r.totaux.sans_facture && r.cle ? h("small", { class: "rel-manque" }, tr("{n} sans facture", { n: r.totaux.sans_facture })) : null),
        [[tr("Reçu"), r.totaux.entrees], [tr("Payé"), r.totaux.sorties], [tr("Solde"), r.totaux.solde], [tr("Part agence"), r.totaux.part]].map(([libelle, v]) => h("span", { class: "rel-valeur" }, h("small", null, libelle), h("span", null, m(v)))),
        h("span", { class: "rel-colonne-etat" }, badge(r))
      );
    return [
      flux(total),
      modifies ? h("p", { class: "rel-alerte", role: "status" }, tr("{n} relevé(s) envoyé(s) ont changé depuis l'envoi. Ouvrez-les pour voir quoi.", { n: modifies })) : null,
      h(
        "div",
        { class: "rel-actions" },
        h("button", { class: "principal", type: "button", disabled: etatEcran.occupe || !avec.length, onclick: () => pdfDuMois() }, tr("PDF du mois")),
        partageFichiers([new File([""], "a.pdf", { type: "application/pdf" })]) ? h("button", { class: "secondaire", type: "button", disabled: etatEcran.occupe || !avec.length, onclick: () => pdfDuMois(true) }, tr("Partager")) : null,
        h("button", { class: "secondaire", type: "button", disabled: etatEcran.occupe, onclick: () => tableur("xlsx") }, tr("Excel")),
        h("button", { class: "secondaire", type: "button", disabled: etatEcran.occupe, onclick: () => tableur("csv") }, tr("CSV")),
        prets.length ? h("button", { class: "secondaire rel-fin", type: "button", disabled: etatEcran.occupe, onclick: () => marquer(prets) }, tr("Marquer envoyés ({n})", { n: prets.length })) : null
      ),
      h("div", { class: "rel-liste" }, h("div", { class: "rel-titres", "aria-hidden": "true" }, [tr("Partenaire"), tr("Reçu"), tr("Payé"), tr("Solde"), tr("Part agence"), tr("Relevé")].map((x) => h("span", null, x))), liste.map(rangee)),
    ];
  }

  const valeurChangee = (champ, v) => {
    if (v === null || v === "") return tr("rien");
    if (typeof v === "boolean") return v ? tr("oui") : tr("non");
    if (MONTANTS.has(champ)) return m(v);
    if (champ === "date_service" || champ === "commission_recue_le") return formatDate(v);
    // Listes écrites par comparer() : « numéro montant » pour les factures, « date montant » pour les versements, séparés par « + ».
    if (champ === "factures" || champ === "paiements") return v.split(" + ").map((x) => { const [a, montant] = x.split(" "); return `${champ === "paiements" ? formatDate(a) : a} (${m(Number(montant))})`.trim(); }).join(" + ");
    return String(v);
  };
  const blocChangements = (r) => {
    const e = r.etat;
    if (!e.changements.length) return null;
    const envoye = e.code === "modifie";
    return h(
      "section",
      { class: "rel-changements" },
      h("h2", null, envoye ? tr("Ce qui a changé depuis l'envoi du {date}", { date: formatDate(e.envoyee.envoye_le) }) : tr("Ce qui a changé depuis la préparation")),
      h("p", { class: "aide" }, envoye ? tr("La version {n} envoyée reste telle quelle. Téléchargez la nouvelle version, envoyez-la puis marquez-la envoyée.", { n: e.envoyee.version }) : tr("Le PDF se refera avec les chiffres d'aujourd'hui.")),
      h(
        "ul",
        null,
        e.changements.map((c) =>
          h(
            "li",
            null,
            h("strong", null, [c.ligne.dossier, c.ligne.libelle].filter(Boolean).join(", ")),
            c.type === "ajoute" ? h("p", null, tr("Ajouté au relevé")) : c.type === "retire" ? h("p", null, tr("Retiré du relevé")) : h("ul", null, c.champs.map((x) => h("li", null, tr("{champ} :", { champ: CHAMPS[x.champ]() }), " ", h("s", null, valeurChangee(x.champ, x.avant)), " ", h("span", { class: "sr-seulement" }, tr("devient")), h("b", null, valeurChangee(x.champ, x.apres)))))
          )
        )
      )
    );
  };

  const raisons = (l) => l.manque.map((x) => texteManque(x, m(l.reste_net), l.net_prevu !== null && l.net_prevu !== undefined && Number(l.net_prevu) === 0)).join(" ; ");
  // Le motif d'un service bloqué est un lien vers ce service dans son dossier (relecture R446-03).
  const motif = (l, texte) => {
    const resa = l.manque.length && l.origine === "service" ? etat.db.reservations.find((x) => x.id === l.reservation_id) : null;
    return resa ? h("a", { class: "rel-puce manque rel-puce-lien", href: lienService(resa) }, texte) : h("span", { class: "rel-puce manque" }, texte);
  };

  const carteLigne = (brute) => {
    // À l'affichage seulement : le contenu du relevé (PDF, tableur, versions) ne porte pas les sorties de banque.
    const l = avecSortieEnAttente(brute);
    const paiements = versementsDe(l);
    const notes = [];
    if (l.origine === "autre") notes.push(h("span", { class: "rel-puce" }, tr("Prestataire changé : seules ses factures restent ici")));
    if (l.origine === "supprime") notes.push(h("span", { class: "rel-puce" }, tr("Service supprimé : seules ses factures restent ici")));
    if (l.annule) notes.push(h("span", { class: "rel-puce" }, tr("Annulé")));
    if (l.signal === "sans_facture") notes.push(motif(l, l.manque.length ? tr("Sans facture : {raison}", { raison: raisons(l) }) : tr("Sans facture")));
    if (l.signal === "ecart") notes.push(motif(l, l.part === null ? (l.manque.length ? tr("Facturé, à revoir : {raison}", { raison: raisons(l) }) : tr("Facturé, à revoir")) : tr("Part {part}, facturé {facture}", { part: m(l.part), facture: m(l.facture) })));
    const donnee = (libelle, ...valeur) => h("div", null, h("dt", null, libelle), h("dd", null, ...valeur));
    const rien = "–";
    return h(
      "article",
      { class: `rel-service${l.signal ? " signale" : ""}${l.annule || l.origine !== "service" ? " gris" : ""}` },
      h(
        "div",
        { class: "rel-service-haut" },
        h("p", { class: "rel-service-meta" }, [l.date_service ? formatDate(l.date_service) : null, l.dossier || null, l.client || null].filter(Boolean).join("  ")),
        h("h3", null, l.libelle),
        notes.length ? h("div", { class: "rel-puces" }, notes) : null,
        // Chaque motif « sans facture » a son action (retour du 02.12.2026) : noter le paiement du prestataire ici même, ou aller à
        // l'écran qui règle le manque. Après un paiement noté, le relevé se relit.
        l.signal ? boutonsManque(l, { apres: () => charger().then(() => rendre()) }) : null
      ),
      h(
        "dl",
        { class: "rel-donnees" },
        donnee(tr("Vente"), l.origine === "service" && l.vente !== null && l.vente !== undefined ? m(l.vente) : rien),
        // Le montant attendu selon le mode de paiement, et l'autre s'il existe : tout ce que les totaux comptent se voit.
        l.sur_place || l.entree ? donnee(tr("Commission reçue"), l.entree ? m(l.entree) : rien, dateCommission(l) ? h("small", null, formatDate(dateCommission(l))) : null) : null,
        !l.sur_place || paiements.length ? donnee(tr("Net payé"), paiements.length ? paiements.map((p) => h("span", { class: "rel-versement" }, m(p.montant), p.date ? h("small", null, formatDate(p.date)) : null)) : rien) : null,
        donnee(tr("Part agence"), l.origine === "service" && l.part !== null ? m(l.part) : rien),
        donnee(tr("Factures"), l.factures.length ? l.factures.map((f) => h("button", { class: "lien rel-facture", type: "button", onclick: () => voirFacture(f.numero) }, h("span", null, f.numero), h("small", null, m(f.montant)))) : rien)
      )
    );
  };

  function vuePartenaire(r) {
    const e = r.etat;
    const retour = h("a", { class: "rel-retour", href: lien(mois) }, tr("‹ Tous les partenaires de {mois}", { mois: nomMois(mois) }));
    const partageable = partageFichiers([new File([""], "a.pdf", { type: "application/pdf" })]);
    const anciennes = r.versions.filter((v) => v.envoye_le);
    return [
      retour,
      h("div", { class: "rel-fiche" }, h("div", null, h("h2", null, r.nom), r.adresse ? h("p", { class: "aide" }, r.adresse) : null), badge(r)),
      flux(r.totaux),
      blocChangements(r),
      h(
        "div",
        { class: "rel-actions" },
        h("button", { class: "principal", type: "button", disabled: etatEcran.occupe, onclick: () => pdfPartenaire(r) }, e.code === "modifie" ? tr("PDF de la nouvelle version") : tr("PDF du relevé")),
        partageable ? h("button", { class: "secondaire", type: "button", disabled: etatEcran.occupe, onclick: () => pdfPartenaire(r, true) }, tr("Partager")) : null,
        e.code === "a_preparer" || e.code === "perime" || (e.code === "modifie" && !e.pret) ? h("button", { class: "secondaire", type: "button", disabled: etatEcran.occupe, onclick: () => agir(() => etat.store.relevePreparer(entiteId, r.cle, mois), () => tr("Relevé préparé.")) }, tr("Préparer sans télécharger")) : null,
        aEnvoyer(r) ? h("button", { class: "secondaire rel-fin", type: "button", disabled: etatEcran.occupe, onclick: () => marquer([r]) }, tr("Marquer envoyé")) : null,
        e.envoyee && r.versions[0].id === e.envoyee.id ? h("button", { class: "lien rel-fin", type: "button", disabled: etatEcran.occupe, onclick: () => retirerEnvoi(r) }, tr("Retirer la mention d'envoi")) : null
      ),
      r.lignes.length ? h("div", { class: "rel-services" }, r.lignes.map(carteLigne)) : vide(tr("Plus aucun service"), tr("Ce relevé a été envoyé, mais aucun service de ce mois ne revient plus à ce partenaire.")),
      anciennes.length ? h("section", { class: "rel-historique" }, h("h2", null, tr("Versions envoyées")), h("ul", null, anciennes.map((v) => h("li", null, h("span", null, tr("Version {n}, envoyée le {date}", { n: v.version, date: formatDate(v.envoye_le) })), h("button", { class: "lien", type: "button", disabled: etatEcran.occupe, onclick: () => pdfPartenaire(r, false, v) }, tr("Télécharger")))))) : null,
    ];
  }

  function rendre() {
    // Le motif « une sortie en banque attend » dépend des sorties, lues à part : l'écran se redessine une fois quand elles arrivent.
    chargerSortisBanque(rendre);
    const r = cle ? etatEcran.releves.find((x) => x.cle === cle) : null;
    const corps = cle && r ? vuePartenaire(r) : vueMois();
    racine.setAttribute("aria-busy", etatEcran.occupe ? "true" : "false");
    racine.replaceChildren(...[titre, ongletsFiduciaire("releves"), r ? null : barreMois(), ...corps, r ? null : h("p", { class: "aide rel-note" }, tr("Les documents remis à la fiduciaire sont en anglais ({mois}). Le mois suit la date du service ; un service sans date suit sa première facture, sinon son paiement.", { mois: moisEn(mois) }))].filter(Boolean));
  }

  let pret;
  try {
    pret = await charger();
  } catch (err) {
    return bloquer(tr("Relevés indisponibles"), err.message);
  }
  if (!pret) return bloquer(tr("Cette fonction n'est pas encore prête"), tr("La migration 207 de la base n'est pas appliquée. Voir docs/gestion/migration-207-releves-partenaires.sql."));
  rendre();
  return racine;
}
