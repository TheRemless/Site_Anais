// Banque (module « banque », option payante, migrations 200 à 206, 01.12.2026) : le relevé du mois importé et contrôlé par le code,
// chaque mouvement rapproché (l'IA propose, la personne valide d'un clic ou en lot), les questions de l'IA, le registre des dépenses et la
// vue du mois prête pour la fiduciaire.
// En tête, l'équation du mois : solde de départ + entrées − sorties = solde final, et où en est le rapprochement.
// Droits : « banque.voir » lit tout ; « banque.rapprocher » importe (avec « salaires.voir »), valide, répond, tient les dépenses ; « banque.regler » gère les comptes.
// Un mouvement classé « salaire » propose de créer la fiche de salaire (module Salaires) : lienSalaire() de banque-calc.mjs.
// Sans « salaires.voir », une ligne de salaire arrive « masque » : le montant seul, aucun geste (la base les refuse, migration 213), et
// l'import d'un relevé est fermé (la fonction « banque » le refuse).
import { etat, peut, naviguer, moduleActif, organisationActiveId, permissionsDe, dossiersAnnules, reglagesDe } from "../etat.mjs";
import { MOYENS_DEFAUT } from "../defauts.mjs";
import { nomMoyen } from "../reglages-calc.mjs";
import { h, modal, toast, confirmer, champ, depot, puces, squelette, icone } from "../ui.mjs";
import { formatMontant, formatDate, aujourdhui } from "../calc.mjs";
import { vide, telecharger } from "./commun.mjs";
import { tr, N_, pluriel, moisLong } from "../i18n.mjs";
import {
  STATUTS_MOUVEMENT, TYPES_PART, TYPES_ENTREE, TYPES_SORTIE, TITRES_CONTROLE, propositionsParMouvement, validesParMouvement, mouvementsFiltres, compteParStatut, lotsSurs,
  lienSalaire, lotsIaAffiches, restesFiches, lotEpuise, syntheseMois, csvMois, texteControle, moisDecale, DETAIL_SALAIRE, adresseBanque, datesLisibles, deviseCompteProposee,
} from "../banque-calc.mjs";
import { attenduFiche, masquerNumeros, entitesOrganisation, fichesCandidates, paiementsCandidats, AVEC_FICHE, MANQUE_FICHE, refusLisible } from "../banque-fiches.mjs";

const CSS = "css/banque.css";
const ERREURS = {
  compte_introuvable: N_("Ce compte n'est plus accessible."),
  droit: N_("Vos droits ne permettent pas ce geste."),
  mot_de_passe_manquant: N_("Le fichier est protégé par un mot de passe : posez-le d'abord dans Comptes."),
  mot_de_passe: N_("Le mot de passe enregistré pour ce compte n'ouvre pas ce fichier. Corrigez-le dans Comptes."),
  format: N_("Ce fichier n'est pas un export Excel de la banque (.xls) ni un PDF."),
  xlsx_chiffre: N_("Ce fichier Excel récent est chiffré : exportez le relevé au format .xls ou en PDF."),
  chiffrement_non_pris: N_("Le chiffrement de ce fichier n'est pas pris en charge : exportez le relevé en PDF."),
  trop_gros: N_("Fichier trop gros : 8 Mo au plus."),
  releve_titres_absents: N_("Les colonnes du relevé n'ont pas été trouvées : ce fichier n'est pas un relevé de compte."),
  releve_periode_absente: N_("La période du relevé (mois et année) manque dans le fichier."),
  plafond_du_mois: N_("Le plafond du mois de l'IA est atteint : le rapprochement par l'IA reprend le mois prochain."),
  limite_jour: N_("Trop de demandes à l'IA aujourd'hui : réessayez demain."),
  // Lot L9 (migration 231) : le quota IA de l'organisation atteint, ou pas encore réglé (une agence ne voit jamais de montant).
  quota_atteint: N_("Le quota IA du mois est atteint. Le rapprochement par l'IA reprend à la remise à zéro, la saisie manuelle reste ouverte."),
  non_configure: N_("La lecture des fichiers ou l'IA n'est pas encore configurée sur le serveur."),
  migration_manquante: N_("Le module Banque n'est pas encore installé dans la base."),
  deja_importe: N_("Ce mois vient d'être importé par quelqu'un d'autre : rechargez."),
};
const erreurTexte = (code) => (ERREURS[code] ? tr(ERREURS[code]) : String(code || "").startsWith("pdf_") ? tr("Le PDF n'a pas pu être lu : réessayez ou utilisez l'export Excel.") : tr("Le serveur a refusé la demande ({code}).", { code }));

// Refus de la base (migrations 206 et 213) qu'un geste de cet écran peut rencontrer : marqués ici pour leur traduction, l'écran les
// passe par tr() (agir). Défaut du 02.12.2026 : « Cette fiche est déjà rapprochée… » s'affichait en français sur l'interface anglaise.
export const REFUS_BASE = [
  N_("Cette fiche est déjà rapprochée pour tout son montant"),
  N_("Ce montant dépasse celui de la fiche"),
  N_("Cette fiche est dans une autre devise que le compte"),
  N_("Cette sorte de rapprochement ne va pas dans le sens du mouvement"),
  N_("Cette sorte de rapprochement ne prend pas de fiche"),
  N_("Les parts validées dépassent le montant du mouvement"),
  N_("Choix vide ou trop long"),
  N_("Droit « banque.rapprocher » manquant"),
  N_("Montant manquant"),
  N_("Parts invalides"),
  N_("Paiement introuvable"),
  N_("Mouvement déjà rapproché"),
  N_("Mouvement introuvable"),
  N_("Mouvement ignoré : le rouvrir avant de le classer"),
  N_("Relevé annulé ou remplacé"),
  N_("Une dépense est une sortie"),
  N_("Catégorie inconnue"),
  N_("Question introuvable"),
  N_("Question déjà répondue ou close"),
  N_("Réponse vide ou trop longue"),
  N_("Un remboursement client vise un remboursement noté dans le dossier"),
];

// Le montant d'une fiche que vise une proposition, comme la base le compte (banque_valider_ligne, migration 206) ; null si l'écran ne
// la connaît pas (la base reste juge).
const nombre = (x) => (x === null || x === undefined || x === "" ? null : Number(x));
function montantFiche(cible, id, depenses) {
  const b = etat.brut || {};
  const trouver = (t) => (b[t] || []).find((x) => x.id === id);
  if (cible === "paiement") return nombre((trouver("paiements") || {}).montant);
  if (cible === "net" || cible === "commission") return attenduFiche(cible, trouver("reservations_nets"));
  if (cible === "depense") return nombre(((depenses || []).find((x) => x.id === id) || {}).montant);
  return null;
}

// Un singulier écrit sans nombre (« le mouvement restant ») : pluriel() y collerait « 1 » devant (défaut vu le 02.12.2026 :
// « 1 Ask the AI about the remaining transaction »).
const unOuPlusieurs = (n, un, plusieurs) => (n === 1 ? tr(un) : tr(plusieurs, { n }));

const fichierEnBase64 = (f) =>
  new Promise((ok, ko) => {
    const lecteur = new FileReader();
    lecteur.onload = () => ok(String(lecteur.result).split(",")[1] || "");
    lecteur.onerror = () => ko(lecteur.error);
    lecteur.readAsDataURL(f);
  });

export async function vueBanque() {
  if (!document.querySelector(`link[data-feuille="banque"]`)) document.head.append(h("link", { rel: "stylesheet", "data-feuille": "banque", href: new URL(CSS, document.baseURI).href }));
  const titre = tr("Banque");
  const racine = h("div", { "data-titre": titre, "data-large": true, class: "banque" });
  if (!peut("banque.voir")) return h("div", { "data-titre": titre }, h("div", { class: "entete" }, h("h1", null, titre)), vide(tr("Accès réservé"), tr("Cet écran demande le droit de voir les relevés bancaires.")));
  // Droits lus sur l'entreprise du compte, qui peut être une autre entreprise de l'organisation (la base les vérifie là) : posés plus
  // bas, une fois le compte choisi (relecture indépendante de la PR 424).
  let ecrit = peut("banque.rapprocher");
  let regle = peut("banque.regler");
  let voitSalaires = peut("salaires.voir");
  let importe = ecrit && voitSalaires;
  const IMPORT_RESERVE = N_("Importer un relevé demande aussi le droit de voir les salaires : le relevé les montre.");
  const categorieProposee = (c) => voitSalaires || c.cle !== "salaires";
  const params = new URLSearchParams(location.hash.split("?")[1] || "");
  const moisAvant = moisDecale(aujourdhui().slice(0, 7), -1);
  const ecran = { comptes: null, compteId: params.get("compte") || null, periode: /^\d{4}-\d{2}$/.test(params.get("mois") || "") ? params.get("mois") : moisAvant, onglet: params.get("vue") || "mouvements", filtre: "a_traiter", recherche: "", choisis: new Set(), d: null, occupe: false };

  racine.append(squelette(5));
  try {
    ecran.comptes = await etat.store.banqueComptes();
  } catch (err) {
    racine.replaceChildren(h("div", { class: "entete" }, h("h1", null, titre)), vide(tr("Lecture impossible"), err.message));
    return racine;
  }
  if (ecran.comptes === null) {
    racine.replaceChildren(h("div", { class: "entete" }, h("h1", null, titre)), vide(tr("Module pas encore installé"), tr(ERREURS.migration_manquante)));
    return racine;
  }
  // Les comptes de l'entreprise active ; sans compte ici, ceux des autres entreprises de l'organisation (défaut du 02.12.2026 : le compte
  // ouvert sous une entreprise reçoit les commissions d'une autre, et l'écran ouvert depuis celle-ci disait « Aucun compte bancaire »).
  const orgActive = organisationActiveId();
  const ici = (() => {
    const propres = ecran.comptes.filter((c) => c.entite_id === etat.entiteId && c.actif);
    return propres.length ? propres : ecran.comptes.filter((c) => c.actif && c.organisation_id && c.organisation_id === orgActive);
  })();
  const premierCompte = () => (ici[0] || {}).id || null;
  const nomEntite = (id) => ((etat.brut.entites || []).find((e) => e.id === id) || {}).nom || "";
  if (!ecran.compteId || !ici.some((c) => c.id === ecran.compteId)) ecran.compteId = premierCompte();
  const compte = () => ecran.comptes.find((c) => c.id === ecran.compteId) || null;
  if (compte() && compte().entite_id !== etat.entiteId) {
    const droits = permissionsDe(compte().entite_id);
    ecrit = droits.includes("banque.rapprocher");
    regle = droits.includes("banque.regler");
    voitSalaires = droits.includes("salaires.voir");
    importe = ecrit && voitSalaires;
  }
  const devise = () => (compte() || {}).devise || "";
  const argent = (n) => formatMontant(n, devise());
  // La devise d'une entreprise (réglages complétés, comme le reste de Gestion). Une proposition (IA, règle) dont la fiche est dans une autre
  // devise que le compte ne se valide pas : la base compare les montants sans conversion (relecture de la PR 429).
  const deviseEntite = (id) => (id ? String((reglagesDe(id) || {}).devise || "") : "");
  // Un paiement est dans la devise de son dossier, que la proposition ne dit pas : jugé ici seulement si aucun dossier de l'entreprise n'est
  // facturé dans la devise du compte. La base juge dans tous les cas (migration 217).
  const factureDans = (entiteId, code) => (etat.brut.dossiers || []).some((x) => x.entite_id === entiteId && String(x.devise || "").toUpperCase() === code);
  const propositionAutreDevise = (p) => {
    const code = devise().toUpperCase();
    return !!code && p.parts.some((r) => ["paiement", "commission", "net"].includes(r.cible) && r.cible_entite_id && deviseEntite(r.cible_entite_id).toUpperCase() !== code && !(r.cible === "paiement" && factureDans(r.cible_entite_id, code)));
  };
  const sansAutreDevise = (parMvt) => new Map([...parMvt].map(([id, lots]) => [id, lots.filter((p) => !propositionAutreDevise(p))]));
  const enCentiemes = (c) => argent(c / 100);

  const adresse = () => adresseBanque(ecran);
  const changerAdresse = () => history.replaceState(history.state, "", adresse());
  // Compte pris par défaut (adresse sans compte, ou compte disparu) : l'adresse le dit aussitôt.
  if (ecran.compteId && params.get("compte") !== ecran.compteId && location.hash.startsWith("#/banque")) changerAdresse();
  const lisible = (texte) => datesLisibles(texte, formatDate);
  // Ce qui reste à rapprocher des fiches visées par les propositions du mois (restesFiches), recalculé à chaque rendu des mouvements.
  let restes = new Map();

  async function charger() {
    if (!ecran.compteId) return;
    ecran.d = await etat.store.banqueMois(ecran.compteId, ecran.periode);
    ecran.choisis.clear();
  }

  async function agir(travail, succes) {
    if (ecran.occupe) return;
    ecran.occupe = true;
    try {
      const r = await travail();
      if (succes) toast(typeof succes === "function" ? succes(r) : succes);
      await charger();
    } catch (err) {
      // Les refus de la base arrivent en français (migration 206) : traduits s'ils sont connus du dictionnaire (REFUS_BASE).
      // Une erreur technique de Postgres (contrainte, relation) n'arrive jamais brute (refusLisible, défaut du 02.12.2026).
      toast(tr(refusLisible(err.message || String(err))), true);
    } finally {
      ecran.occupe = false;
      rendre();
    }
  }

  // ---- En-tête ---------------------------------------------------------------------------------------------------------------
  const libelleMois = (p) => `${moisLong(`${p}-01`)} ${p.slice(0, 4)}`;
  function entete() {
    const c = compte();
    const choixCompte = ici.length > 1
      ? h("select", { class: "banque-compte-choix", "aria-label": tr("Compte"), onchange: async (e) => ((ecran.compteId = e.target.value), changerAdresse(), await charger(), rendre()) }, ici.map((x) => h("option", { value: x.id, selected: x.id === ecran.compteId }, `${x.libelle || x.banque} …${String(x.numero).replace(/\D/g, "").slice(-4)}`)))
      : null;
    return h(
      "div",
      { class: "entete" },
      h("div", null, h("h1", null, titre), c ? h("p", { class: "sous" }, [c.banque, c.libelle, `…${String(c.numero).replace(/\D/g, "").slice(-4)}`, c.devise, c.entite_id !== etat.entiteId ? tr("compte de {entreprise}", { entreprise: nomEntite(c.entite_id) }) : ""].filter(Boolean).join(" · ")) : null, choixCompte),
      h(
        "div",
        { class: "entete-actions" },
        c ? h("div", { class: "banque-mois", role: "group", "aria-label": tr("Mois") },
          h("button", { type: "button", class: "bouton-icone", "aria-label": tr("Mois précédent"), onclick: () => changerMois(-1) }, icone("retour")),
          h("span", { class: "banque-mois-nom", "aria-live": "polite" }, libelleMois(ecran.periode)),
          h("button", { type: "button", class: "bouton-icone banque-suivant", "aria-label": tr("Mois suivant"), disabled: ecran.periode >= moisAvant, onclick: () => changerMois(1) }, icone("retour"))) : null,
        regle ? h("button", { type: "button", class: "secondaire", onclick: fenetreComptes }, tr("Comptes")) : null,
        c && importe ? h("button", { type: "button", class: "principal", onclick: fenetreImport }, icone("telecharger"), tr("Importer le relevé")) : null
      )
    );
  }
  async function changerMois(n) {
    ecran.periode = moisDecale(ecran.periode, n);
    changerAdresse();
    racine.querySelector(".banque-corps")?.setAttribute("aria-busy", "true");
    await charger();
    rendre();
  }

  // ---- L'équation du mois ----------------------------------------------------------------------------------------------------
  function equation() {
    const imp = ecran.d.imp;
    const n = compteParStatut(ecran.d.mouvements);
    const total = ecran.d.mouvements.length || 1;
    const bloc = (libelle, valeur, signe) => h("div", { class: "banque-terme" }, h("span", { class: "banque-terme-libelle" }, libelle), h("span", { class: "banque-terme-valeur" }, signe ? h("span", { class: "banque-signe", "aria-hidden": "true" }, signe) : null, argent(valeur)));
    const ok = (imp.controles || []).every((c) => c.etat !== "bloquant");
    const alertes = (imp.controles || []).filter((c) => c.etat === "alerte").length;
    return h(
      "section",
      { class: "banque-equation", "aria-label": tr("Le mois en un coup d'œil") },
      h(
        "div",
        { class: "banque-termes" },
        bloc(tr("Solde au début"), Number(imp.solde_debut)),
        bloc(pluriel(imp.entrees, N_("{n} entrée"), N_("{n} entrées")), Number(imp.montant_entrees), "+"),
        bloc(pluriel(imp.sorties, N_("{n} sortie"), N_("{n} sorties")), Number(imp.montant_sorties), "−"),
        h("div", { class: "banque-terme banque-terme-fin" }, h("span", { class: "banque-terme-libelle" }, tr("Solde à la fin")), h("span", { class: "banque-terme-valeur" }, h("span", { class: "banque-signe", "aria-hidden": "true" }, "="), argent(Number(imp.solde_fin))))
      ),
      h(
        "div",
        { class: "banque-avancement" },
        h("div", { class: "banque-barre", role: "img", "aria-label": tr("{r} rapprochés, {p} à valider, {a} à expliquer", { r: n.rapproche + n.ignore, p: n.propose, a: n.a_expliquer }) },
          h("span", { class: "rapproche", style: `--part: ${((n.rapproche + n.ignore) / total) * 100}%` }),
          h("span", { class: "propose", style: `--part: ${(n.propose / total) * 100}%` }),
          h("span", { class: "a_expliquer", style: `--part: ${(n.a_expliquer / total) * 100}%` })),
        h("p", { class: "banque-legende" },
          h("span", { class: "point rapproche" }, tr("{n} rapprochés", { n: n.rapproche + n.ignore })),
          h("span", { class: "point propose" }, tr("{n} à valider", { n: n.propose })),
          h("span", { class: "point a_expliquer" }, tr("{n} à expliquer", { n: n.a_expliquer })),
          h("button", { type: "button", class: "lien banque-controles-lien", onclick: () => fenetreControles(imp) }, ok ? (alertes ? pluriel(alertes, N_("Contrôles passés, {n} alerte"), N_("Contrôles passés, {n} alertes")) : tr("Tous les contrôles sont passés")) : tr("Un contrôle a échoué")))
      )
    );
  }

  function fenetreControles(imp) {
    modal(tr("Contrôles du relevé"), h("div", null, listeControles(imp.controles || []), h("p", { class: "aide" }, tr("Importé le {date}{fichier}.", { date: formatDate(imp.importe_le), fichier: imp.fichier ? ` (${imp.fichier})` : "" }))));
  }
  function listeControles(controles) {
    const marque = { ok: ["coche", tr("Passé")], alerte: ["alerte", tr("À lire")], bloquant: ["fermer", tr("Bloque l'import")], sans_objet: ["info", tr("Sans objet")] };
    return h("ul", { class: "banque-controles" }, controles.map((c) => h("li", { class: `controle ${c.etat}` }, h("span", { class: "controle-marque", title: marque[c.etat][1] }, icone(marque[c.etat][0], 16), h("span", { class: "visuellement-cache" }, marque[c.etat][1])), h("span", null, h("strong", null, tr(TITRES_CONTROLE[c.code] || c.code)), h("span", { class: "controle-texte" }, texteControle(c, enCentiemes, { date: formatDate, mois: libelleMois }))))));
  }

  // ---- Mouvements ------------------------------------------------------------------------------------------------------------
  function ongletMouvements() {
    const parMvt = propositionsParMouvement(ecran.d.rapprochements);
    const valides = validesParMouvement(ecran.d.rapprochements);
    restes = restesFiches(ecran.d.rapprochements, (cible, id) => montantFiche(cible, id, ecran.d.depenses));
    const n = compteParStatut(ecran.d.mouvements);
    const filtre = ecran.filtre === "a_traiter" ? "tous" : ecran.filtre;
    const filtres = puces({
      libelle: tr("Afficher"),
      valeur: ecran.filtre,
      options: [
        { valeur: "a_traiter", libelle: tr("À traiter"), nombre: n.propose + n.a_expliquer },
        { valeur: "tous", libelle: tr("Tous"), nombre: ecran.d.mouvements.length },
        { valeur: "entrees", libelle: tr("Entrées") },
        { valeur: "sorties", libelle: tr("Sorties") },
        { valeur: "rapproche", libelle: tr("Rapprochés") },
      ],
      onchange: (v) => ((ecran.filtre = v), rendre()),
    });
    const recherche = h("input", { type: "search", class: "banque-recherche", placeholder: tr("Chercher un montant, un compte, un nom"), "aria-label": tr("Chercher dans les mouvements"), value: ecran.recherche, oninput: (e) => ((ecran.recherche = e.target.value), rendreListe()) });
    const zone = h("ol", { class: "banque-liste", "aria-label": tr("Mouvements du relevé") });
    // La barre de lot suit la liste affichée, recherche comprise : un geste en lot ne prend jamais une ligne que la recherche cache.
    const zoneLot = h("div");
    const rendreListe = () => {
      let l = mouvementsFiltres(ecran.d.mouvements, { filtre, recherche: ecran.recherche });
      if (ecran.filtre === "a_traiter") l = l.filter((m) => m.statut === "propose" || m.statut === "a_expliquer");
      zone.replaceChildren(...(l.length ? l.map((m) => ligneMouvement(m, parMvt.get(m.id) || [], valides.get(m.id) || [])) : [h("li", { class: "banque-vide" }, ecran.filtre === "a_traiter" ? tr("Tout est rapproché pour ce mois.") : tr("Aucun mouvement ne correspond."))]));
      const lot = barreLot(l);
      zoneLot.replaceChildren(...(lot ? [lot] : []));
    };
    // Un singulier sans nombre (« Valider la proposition choisie ») : pluriel() y collerait « 1 » devant.
    const nombreOuUn = (n, un, plusieurs) => (n === 1 ? tr(un) : tr(plusieurs, { n }));
    function barreLot(liste) {
      const surs = lotsSurs(new Map([...sansAutreDevise(parMvt)].filter(([id]) => liste.some((m) => m.id === id && !m.masque))), 80, restes);
      // Un mouvement dont une proposition est déjà cochée garde le choix de la personne.
      const ia = lotsIaAffiches(sansAutreDevise(parMvt), liste.filter((m) => !(parMvt.get(m.id) || []).some((p) => ecran.choisis.has(p.lot))), restes);
      if (!ecrit || !(surs.length || ecran.choisis.size || ia.length)) return null;
      return h("div", { class: "banque-lot", role: "region", "aria-label": tr("Validation en lot") },
        ecran.choisis.size
          ? h("button", { type: "button", class: "principal", onclick: () => agir(() => etat.store.banqueRpc("banque_valider", { p_lots: [...ecran.choisis] }), (k) => pluriel(k, N_("{n} part validée"), N_("{n} parts validées"))) }, icone("coche"), nombreOuUn(ecran.choisis.size, N_("Valider la proposition choisie"), N_("Valider les {n} propositions choisies")))
          : surs.length ? h("button", { type: "button", class: "principal", onclick: () => agir(() => etat.store.banqueRpc("banque_valider", { p_lots: surs }), (k) => pluriel(k, N_("{n} part validée"), N_("{n} parts validées"))) }, icone("coche"), nombreOuUn(surs.length, N_("Valider la proposition sûre"), N_("Valider les {n} propositions sûres"))) : null,
        ia.length
          ? h("button", { type: "button", class: "secondaire", onclick: () => {
            // Coche seulement, une proposition par mouvement : la personne relit, décoche ce qui ne va pas, puis valide.
            for (const lot of ia) ecran.choisis.add(lot);
            rendre();
          } }, icone("etincelle"), nombreOuUn(ia.length, N_("Cocher la proposition de l'IA affichée"), N_("Cocher les {n} propositions de l'IA affichées")))
          : null,
        h("span", { class: "aide" }, ecran.choisis.size ? tr("Cochées dans la liste : relisez-les avant de valider.") : surs.length ? tr("Confiance de 80 % ou plus. Les autres se valident une à une.") : tr("Les propositions de l'IA se cochent ici ou une à une, puis se valident après lecture.")));
    }
    rendreListe();
    // L'IA ne reçoit pas les lignes masquées.
    const pourIa = ecran.d.mouvements.filter((m) => m.statut === "a_expliquer" && !m.masque).length;
    const relancer = ecrit && (pourIa > 0)
      ? h("button", { type: "button", class: "secondaire", onclick: rapprocherIa }, icone("etincelle"), unOuPlusieurs(pourIa, N_("Demander à l'IA pour le mouvement restant"), N_("Demander à l'IA pour les {n} mouvements restants")))
      : null;
    return h("div", null, h("div", { class: "banque-filtres" }, filtres.noeud, recherche, relancer), zoneLot, zone);
  }

  function ligneMouvement(m, propositions, valides) {
    const entree = m.montant > 0;
    const cp = m.contrepartie || {};
    const agit = ecrit && !m.masque;
    const qui = m.masque ? tr("Salaire") : [cp.nom, cp.compte ? `${tr("compte")} …${String(cp.compte).slice(-4)}` : "", cp.frais ? tr("frais bancaires") : ""].filter(Boolean).join(" · ") || masquerNumeros(m.description);
    const parent = m.frais_de ? ecran.d.mouvements.find((x) => x.id === m.frais_de) : null;
    return h(
      "li",
      { class: `banque-mvt ${m.statut}`, "data-id": m.id },
      h(
        "div",
        { class: "banque-mvt-tete" },
        h("time", { class: "banque-mvt-date", datetime: m.date }, formatDate(m.date), h("span", null, m.heure)),
        h("div", { class: "banque-mvt-quoi" }, h("span", { class: "banque-mvt-qui" }, qui), h("span", { class: "banque-mvt-desc" }, m.masque ? `${m.code} · ${tr(DETAIL_SALAIRE)}` : parent ? tr("Frais du virement de {heure}", { heure: parent.heure }) : `${m.code} · ${masquerNumeros(m.description)}`)),
        h("span", { class: `banque-mvt-montant ${entree ? "entree" : "sortie"}` }, `${entree ? "+" : "−"} ${argent(Math.abs(m.montant))}`),
        h("span", { class: `banque-statut ${m.statut}` }, tr(STATUTS_MOUVEMENT[m.statut]))
      ),
      valides.length ? blocValide(m, valides) : null,
      m.statut === "ignore" ? h("p", { class: "banque-note" }, tr("Ignoré"), m.note ? ` : ${m.note}` : "", agit ? h("button", { type: "button", class: "lien", onclick: () => agir(() => etat.store.banqueRpc("banque_rouvrir", { p_mouvement: m.id }), tr("Mouvement rouvert")) }, tr("Rouvrir")) : null) : null,
      m.statut !== "rapproche" && m.statut !== "ignore" ? propositions.map((p, i) => blocProposition(m, p, i)) : null,
      agit && m.statut === "a_expliquer" && !propositions.length ? h("div", { class: "banque-mvt-actions" }, h("button", { type: "button", class: "secondaire", onclick: () => fenetreClasser(m) }, tr("Expliquer")), h("button", { type: "button", class: "lien", onclick: () => ignorer(m) }, tr("Ignorer"))) : null
    );
  }

  const libellePartVue = (m, r) => (m.masque || (r.libelle_masque && (r.cible === "salaire" || r.categorie === "salaires")) ? tr(DETAIL_SALAIRE) : r.libelle_masque ? tr("Détail réservé à qui voit cette fiche") : r.libelle || "");

  function blocValide(m, valides) {
    const salaire = voitSalaires && valides.some((r) => r.cible === "salaire");
    return h(
      "div",
      { class: "banque-explique" },
      h("ul", null, valides.map((r) => h("li", null, h("span", { class: "banque-part-type" }, tr(TYPES_PART[r.cible])), h("span", { class: `banque-part-libelle${m.masque || r.libelle_masque ? " masque" : ""}` }, libellePartVue(m, r)), h("span", { class: "banque-part-montant" }, argent(Number(r.montant)))))),
      h("div", { class: "banque-mvt-actions" },
        salaire && moduleActif("salaires") && peut("salaires.gerer") ? h("a", { class: "bouton secondaire", href: lienSalaire(m, ecran.d.mouvements.filter((x) => x.frais_de === m.id).reduce((t, x) => t + Math.abs(Number(x.montant)), 0), devise()) }, tr("Créer la fiche de salaire")) : null,
        ecrit && !m.masque ? h("button", { type: "button", class: "lien", onclick: async () => (await confirmer(tr("Défaire ce rapprochement ? Le mouvement redevient à expliquer. Une dépense créée par la validation reste au registre."), tr("Rouvrir"))) && agir(() => etat.store.banqueRpc("banque_rouvrir", { p_mouvement: m.id }), tr("Mouvement rouvert")) }, tr("Rouvrir")) : null)
    );
  }

  function blocProposition(m, p, rang) {
    const origine = { regle: tr("Règle"), contrepartie: tr("Compte connu"), ia: tr("IA"), personne: tr("Saisie") }[p.origine] || p.origine;
    const agit = ecrit && !m.masque;
    // La fiche visée est déjà rapprochée pour tout son montant (défaut du 02.12.2026) : ni coche ni « Valider », la proposition le dit.
    const epuise = lotEpuise(p, restes);
    const autreDev = propositionAutreDevise(p);
    const coche = agit && !epuise && !autreDev ? h("input", { type: "checkbox", class: "banque-choix", "aria-label": tr("Choisir cette proposition pour la valider en lot"), checked: ecran.choisis.has(p.lot), onchange: (e) => {
      // Une seule proposition cochée par mouvement : deux lots du même mouvement dépasseraient son montant.
      if (e.target.checked) {
        for (const autre of propositionsParMouvement(ecran.d.rapprochements).get(m.id) || []) ecran.choisis.delete(autre.lot);
        ecran.choisis.add(p.lot);
      } else ecran.choisis.delete(p.lot);
      rendre();
    } }) : null;
    return h(
      "div",
      { class: `banque-proposition${rang ? " autre" : ""}` },
      h("div", { class: "banque-proposition-tete" }, coche, h("span", { class: "banque-origine" }, origine), p.confiance !== null && p.confiance !== undefined ? h("span", { class: `banque-confiance${p.confiance >= 80 ? " forte" : ""}` }, tr("confiance {n} %", { n: p.confiance })) : null),
      h("ul", null, p.parts.map((r) => h("li", null, h("span", { class: "banque-part-type" }, tr(TYPES_PART[r.cible])), h("span", { class: `banque-part-libelle${m.masque || r.libelle_masque ? " masque" : ""}` }, libellePartVue(m, r)), h("span", { class: "banque-part-montant" }, argent(Number(r.montant)))))),
      p.raison ? h("p", { class: "banque-raison" }, lisible(p.raison)) : null,
      epuise ? h("p", { class: "banque-epuise", role: "note" }, icone("alerte", 16), tr("Fiche déjà rapprochée pour tout son montant : refusez cette proposition, puis expliquez le mouvement autrement.")) : null,
      autreDev ? h("p", { class: "banque-epuise", role: "note" }, icone("alerte", 16), tr("La fiche proposée est dans une autre devise que le compte : refusez cette proposition, puis expliquez le mouvement autrement.")) : null,
      agit
        ? h("div", { class: "banque-mvt-actions" },
          epuise || autreDev ? null : h("button", { type: "button", class: "principal", onclick: () => agir(() => etat.store.banqueRpc("banque_valider", { p_lots: [p.lot] }), tr("Rapprochement validé")) }, tr("Valider")),
          h("button", { type: "button", class: "secondaire", onclick: () => agir(() => etat.store.banqueRpc("banque_refuser", { p_lots: [p.lot] }), tr("Proposition refusée")) }, tr("Refuser")),
          rang === 0 ? h("button", { type: "button", class: "lien", onclick: () => fenetreClasser(m) }, tr("Expliquer autrement")) : null)
        : null
    );
  }

  async function ignorer(m) {
    const note = h("input", { type: "text", maxlength: 200, id: "banque-note" });
    const fermer = modal(tr("Ignorer ce mouvement"), h("form", { onsubmit: (e) => (e.preventDefault(), fermer(), agir(() => etat.store.banqueRpc("banque_ignorer", { p_mouvement: m.id, p_note: note.value }), tr("Mouvement ignoré"))) },
      h("p", null, tr("Le mouvement sort de la liste à traiter et apparaît comme ignoré dans la vue du mois.")),
      champ(tr("Pourquoi (pour la fiduciaire)"), note),
      h("div", { class: "actions" }, h("button", { type: "submit", class: "principal" }, tr("Ignorer")))));
  }

  // Expliquer à la main : une ou plusieurs parts, validées aussitôt. Un paiement, une commission ou un net se choisit dans la liste des
  // fiches de toutes les entreprises de l'organisation (défaut du 02.12.2026 : « Commission reçue » n'offrait aucun choix et la base
  // refusait l'enregistrement par une erreur de contrainte ; la liste des paiements lisait la seule entreprise active, vide).
  function fenetreClasser(m) {
    const entree = m.montant > 0;
    const types = (entree ? TYPES_ENTREE : TYPES_SORTIE).filter((t) => voitSalaires || t !== "salaire");
    const cats = ecran.d.categories.filter((c) => c.actif && categorieProposee(c));
    const c = compte() || {};
    const entites = entitesOrganisation(etat.brut, c.organisation_id || orgActive);
    // Ce qui est déjà validé ce mois sur chaque fiche (la base compte tous les mois : elle reste juge).
    const deja = new Map();
    for (const r of ecran.d.rapprochements) if (r.statut === "valide" && r.cible_id) deja.set(`${r.cible}:${r.cible_id}`, (deja.get(`${r.cible}:${r.cible_id}`) || 0) + Math.round(Number(r.montant) * 100));
    // La devise d'une fiche : celle de son entreprise (réglages) ; le compte a la sienne.
    const deviseDe = deviseEntite;
    let autresDevises = false;
    // Les paiements des clients se lisent à la demande, autour de la date du mouvement, dans chaque entreprise de l'organisation.
    let paiements = null;
    const lirePaiements = async () => {
      if (paiements) return paiements;
      const jour = (n) => new Date(Date.parse(`${m.date}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
      // Une entreprise où la personne ne voit pas les paiements rend une liste vide (la base filtre) ; une vraie erreur de lecture se dit.
      const lus = await Promise.all([...entites].map((id) => etat.store.paiementsPeriode({ entiteId: id, du: jour(-120), au: jour(30) })));
      paiements = lus.flat().filter(Boolean);
      return paiements;
    };
    const parts = [];
    const corps = h("div", { class: "banque-parts" });
    const reste = h("p", { class: "aide", "aria-live": "polite" });
    const resteCentiemes = () => Math.round(Math.abs(m.montant) * 100) - parts.reduce((t, p) => t + Math.round(Number(p.somme.value || 0) * 100), 0);

    // La liste des fiches d'une part : une recherche et des boutons radio, les plus proches du montant d'abord.
    function choixFiche(part, nomGroupe) {
      const recherche = h("input", { type: "search", class: "banque-fiche-recherche", "aria-label": tr("Chercher une fiche"), placeholder: tr("Partenaire, dossier, client ou montant") });
      const liste = h("div", { class: "banque-fiches", role: "radiogroup", "aria-label": tr("Fiches") });
      const caseDevises = h("input", { type: "checkbox", onchange: (e) => ((autresDevises = e.target.checked), dessiner()) });
      const ligneDevises = h("label", { class: "case banque-autres-devises", hidden: true }, caseDevises, h("span", null));
      const noeud = h("div", { class: "banque-fiche-choix" }, recherche, liste, ligneDevises);
      let jeton = 0;
      async function dessiner() {
        const cible = part.type.value;
        const moi = ++jeton;
        const montantPart = Number(part.somme.value) || Math.abs(m.montant);
        let fiches;
        if (cible === "paiement") {
          liste.replaceChildren(h("p", { class: "aide" }, tr("Lecture des paiements…")));
          let lus;
          try {
            lus = await lirePaiements();
          } catch (err) {
            if (moi === jeton) liste.replaceChildren(h("p", { class: "aide erreur", role: "alert" }, tr("Lecture des paiements impossible : {message}", { message: tr(refusLisible(err.message)) })));
            return;
          }
          if (moi !== jeton) return;
          fiches = paiementsCandidats(etat.brut, lus, { montant: montantPart, date: m.date, recherche: recherche.value, deja, devise: devise(), deviseDe, autresDevises: true }).map((p) => ({ id: p.id, titre: [p.client, p.ref].filter(Boolean).join(" · ") || tr("Paiement"), detail: [formatDate(p.date), p.moyen ? tr(nomMoyen([...MOYENS_DEFAUT, ...((reglagesDe(p.entite_id) || {}).moyens || [])], p.moyen)) : "", p.origine ? tr("reçu {montant}", { montant: formatMontant(p.origine.montant, p.origine.devise) }) : ""].filter(Boolean).join(" · "), montant: p.montant, devise: p.devise, autreDevise: p.autreDevise, reste: p.reste, deja: p.deja }));
        } else {
          fiches = fichesCandidates(etat.brut, { cible, entites, montant: montantPart, date: m.date, recherche: recherche.value, deja, annules: dossiersAnnules(), devise: devise(), deviseDe, autresDevises: true }).map((f) => ({ id: f.id, titre: [f.partenaire, f.ref, f.client].filter(Boolean).join(" · ") || tr("Service"), detail: [f.libelle, f.date ? formatDate(f.date) : ""].filter(Boolean).join(" · "), montant: f.attendu, devise: f.devise, autreDevise: f.autreDevise, reste: f.reste, deja: f.deja }));
        }
        // Les fiches d'une autre devise que le compte : cachées par défaut, montrées sur demande, jamais choisissables (la base compare les
        // montants sans conversion : 200 CHF ne règlent pas 200 THB).
        {
          const autres = fiches.filter((f) => f.autreDevise).length;
          ligneDevises.hidden = !autres;
          ligneDevises.lastChild.textContent = unOuPlusieurs(autres, N_("Montrer la fiche dans une autre devise que le compte"), N_("Montrer les {n} fiches dans une autre devise que le compte"));
          if (!autresDevises) fiches = fiches.filter((f) => !f.autreDevise);
        }
        // Une fiche choisie que la recherche cache n'est plus choisie : on n'enregistre jamais ce qu'on ne voit pas.
        if (part.fiche && !fiches.some((f) => f.id === part.fiche)) {
          part.fiche = null;
          part.ficheTexte = "";
        }
        if (!fiches.length) {
          liste.replaceChildren(h("p", { class: "aide" }, recherche.value ? tr("Aucune fiche ne correspond à cette recherche.") : cible === "paiement" ? tr("Aucun paiement de client enregistré autour de cette date. Enregistrez-le dans le dossier, puis revenez ici.") : tr("Aucun service avec un montant attendu. Notez-le dans le dossier, puis revenez ici.")));
          return;
        }
        liste.replaceChildren(...fiches.map((f) => {
          return h("label", { class: "case banque-fiche", "data-epuisee": f.reste === 0 ? "" : null }, h("input", { type: "radio", name: nomGroupe, value: f.id, checked: part.fiche === f.id, disabled: (f.deja > 0 && f.reste === 0) || f.autreDevise, onchange: () => {
            part.fiche = f.id;
            part.ficheTexte = f.titre;
            // Le montant de la part : ce qui reste sur la fiche, sans dépasser ce qui reste du mouvement.
            const dispo = (resteCentiemes() + Math.round(Number(part.somme.value || 0) * 100)) / 100;
            const vise = f.reste !== null && f.reste !== undefined && f.reste > 0 ? f.reste : f.montant;
            if (vise > 0) part.somme.value = String(Math.min(vise, dispo));
            majReste();
          } }),
            h("span", { class: "banque-fiche-texte" }, h("span", { class: "banque-fiche-titre" }, f.titre), f.detail ? h("span", { class: "banque-fiche-detail" }, f.detail) : null),
            h("span", { class: "banque-fiche-montant" }, formatMontant(f.montant, f.devise || devise()), f.autreDevise ? h("span", { class: "banque-fiche-reste" }, tr("autre devise que le compte")) : null, f.deja ? h("span", { class: "banque-fiche-reste" }, tr("{n} déjà rapprochés ce mois", { n: argent(f.deja) })) : null));
        }));
      }
      let attente = null;
      recherche.oninput = () => (clearTimeout(attente), (attente = setTimeout(() => ((attente = null), dessiner()), 150)));
      // Entrée dans la recherche ne doit pas envoyer le formulaire avec une fiche que la recherche va cacher (relecture de la PR 424).
      recherche.onkeydown = (e) => {
        if (e.key !== "Enter") return;
        e.preventDefault();
        clearTimeout(attente);
        attente = null;
        dessiner();
      };
      // Avant l'envoi : la liste est redessinée si une recherche attend encore, pour que la fiche choisie soit bien visible.
      const finir = async () => {
        if (!attente) return;
        clearTimeout(attente);
        attente = null;
        await dessiner();
      };
      return { noeud, dessiner, finir };
    }

    const ajouterPart = (montant) => {
      const rang = parts.length;
      const type = h("select", { "aria-label": tr("Nature") }, types.map((t) => h("option", { value: t }, tr(TYPES_PART[t]))));
      const cat = h("select", { "aria-label": tr("Catégorie") }, cats.map((x) => h("option", { value: x.cle }, x.libelle)));
      const somme = h("input", { type: "number", inputmode: "decimal", step: "0.01", min: "0.01", value: montant, "aria-label": tr("Montant"), oninput: majReste });
      const libelle = h("input", { type: "text", maxlength: 200, "aria-label": tr("Libellé"), placeholder: tr("Libellé (facultatif)") });
      const p = { type, cat, somme, libelle, fiche: null, ficheTexte: "" };
      const choix = choixFiche(p, `banque-fiche-${m.id}-${rang}-${Date.now()}`);
      p.finir = choix.finir;
      const ligne = h("div", { class: "banque-part" }, type, cat, somme, libelle, parts.length ? h("button", { type: "button", class: "bouton-icone", "aria-label": tr("Retirer cette part"), onclick: () => (ligne.remove(), parts.splice(parts.indexOf(p), 1), majReste()) }, icone("fermer")) : null, choix.noeud);
      const majType = () => {
        cat.hidden = type.value !== "depense";
        const avecFiche = AVEC_FICHE.includes(type.value);
        choix.noeud.hidden = !avecFiche;
        p.fiche = null;
        p.ficheTexte = "";
        if (avecFiche) choix.dessiner();
      };
      type.onchange = majType;
      if (!entree) type.value = "depense";
      parts.push(p);
      corps.append(ligne);
      majType();
      majReste();
    };
    function majReste() {
      const r = resteCentiemes();
      reste.textContent = r === 0 ? tr("Le montant est entièrement expliqué.") : r > 0 ? tr("Reste {n} à expliquer.", { n: argent(r / 100) }) : tr("Les parts dépassent le mouvement de {n}.", { n: argent(-r / 100) });
      reste.classList.toggle("erreur", r < 0);
    }
    ajouterPart(Math.abs(m.montant));
    const fermer = modal(
      tr("Expliquer {montant} du {date}", { montant: argent(Math.abs(m.montant)), date: formatDate(m.date) }),
      h("form", {
        onsubmit: async (e) => {
          e.preventDefault();
          await Promise.all(parts.map((p) => p.finir()));
          // Une sorte qui règle une fiche demande la fiche : sans elle, la base refuserait (contrainte de la migration 205).
          const sansFiche = parts.find((p) => AVEC_FICHE.includes(p.type.value) && !p.fiche);
          if (sansFiche) return toast(tr(MANQUE_FICHE[sansFiche.type.value]), true);
          if (parts.some((p) => !(Number(p.somme.value) > 0))) return toast(tr("Montant manquant"), true);
          if (resteCentiemes() < 0) return toast(tr("Les parts validées dépassent le montant du mouvement"), true);
          const lignes = parts.map((p) => ({ cible: p.type.value, cible_id: AVEC_FICHE.includes(p.type.value) ? p.fiche : null, montant: Number(p.somme.value), categorie: p.type.value === "depense" ? p.cat.value : "", libelle: p.libelle.value.trim() || (p.type.value === "depense" ? p.cat.selectedOptions[0].textContent : p.ficheTexte || tr(TYPES_PART[p.type.value])), apprendre: genrePour(p.type.value) }));
          fermer();
          agir(() => etat.store.banqueRpc("banque_classer", { p_mouvement: m.id, p_parts: lignes }), tr("Mouvement expliqué"));
        },
      },
      h("p", { class: "banque-rappel" }, masquerNumeros(m.description)),
      corps,
      reste,
      h("button", { type: "button", class: "lien", onclick: () => ajouterPart((Math.max(0, resteCentiemes()) / 100) || "") }, icone("ajouter"), tr("Ajouter une part")),
      h("div", { class: "actions" }, h("button", { type: "submit", class: "principal" }, tr("Enregistrer")))),
      { large: true }
    );
  }
  const genrePour = (type) => ({ paiement: { genre: "client" }, commission: { genre: "partenaire" }, net: { genre: "partenaire" }, apport: { genre: "associe" }, transfert: { genre: "interne" }, salaire: { genre: "personne", categorie: "salaires" } })[type] || {};

  async function rapprocherIa() {
    if (ecran.occupe) return;
    ecran.occupe = true;
    const attente = toast(tr("L'IA lit le relevé et prépare ses propositions…"));
    try {
      const r = await etat.store.banqueFonction({ action: "rapprocher", compte_id: ecran.compteId, import_id: ecran.d.imp.id });
      if (r.statut !== 200) toast(erreurTexte(r.corps.erreur), true);
      else if (r.corps.statut_ia && !["ok", "demo", "sans_ia"].includes(r.corps.statut_ia)) toast(tr("L'IA n'a pas répondu ({statut}) : les règles du code sont posées, réessayez plus tard.", { statut: r.corps.statut_ia }), true);
      else toast(tr("{p} propositions, {q} questions.", { p: r.corps.propositions || 0, q: r.corps.questions || 0 }));
      await charger();
    } catch (err) {
      toast(err.message, true);
    } finally {
      if (attente && attente.remove) attente.remove();
      ecran.occupe = false;
      rendre();
    }
  }

  // ---- Questions -------------------------------------------------------------------------------------------------------------
  function ongletQuestions() {
    const qs = ecran.d.questions.filter((q) => q.statut !== "close");
    if (!qs.length) return vide(tr("Aucune question"), tr("L'IA n'a rien à demander pour ce mois."));
    const ouvertes = qs.filter((q) => q.statut === "ouverte").length;
    return h(
      "div",
      { class: "banque-questions" },
      qs.map((q) => {
        const mvts = q.mouvements.map((id) => ecran.d.mouvements.find((m) => m.id === id)).filter(Boolean);
        const autre = h("input", { type: "text", maxlength: 600, "aria-label": tr("Votre réponse"), placeholder: tr("Votre réponse") });
        const repondre = (texte) => texte.trim() && agir(() => etat.store.banqueRpc("banque_repondre", { p_question: q.id, p_reponse: texte.trim() }), tr("Réponse gardée"));
        return h(
          "article",
          { class: `banque-question ${q.statut}` },
          h("p", { class: "banque-question-texte" }, lisible(q.question)),
          h("ul", { class: "banque-question-mvts" }, mvts.map((m) => h("li", null, formatDate(m.date), " ", h("strong", null, `${m.montant > 0 ? "+" : "−"} ${argent(Math.abs(m.montant))}`), " ", h("span", null, (m.contrepartie || {}).nom || ((m.contrepartie || {}).compte ? `${tr("compte")} …${String(m.contrepartie.compte).slice(-4)}` : masquerNumeros(m.description)))))),
          q.statut === "repondue"
            ? h("p", { class: "banque-reponse" }, icone("coche", 16), lisible(q.reponse))
            : ecrit
              ? h("form", { class: "banque-repondre", onsubmit: (e) => (e.preventDefault(), repondre(autre.value)) }, (q.choix || []).map((c) => h("button", { type: "button", class: "secondaire", onclick: () => repondre(c) }, lisible(c))), autre, h("button", { type: "submit", class: "principal" }, tr("Répondre")))
              : null
        );
      }),
      ecrit && !ouvertes && qs.length ? h("div", { class: "actions" }, h("button", { type: "button", class: "principal", onclick: rapprocherIa }, icone("etincelle"), tr("Relancer le rapprochement avec ces réponses"))) : null
    );
  }

  // ---- Dépenses --------------------------------------------------------------------------------------------------------------
  function ongletDepenses() {
    const deps = ecran.d.depenses.filter((x) => !x.annule_le);
    const cat = new Map(ecran.d.categories.map((c) => [c.cle, c]));
    const moyens = { banque: tr("Compte"), especes: tr("Espèces"), carte: tr("Carte"), autre: tr("Autre") };
    return h(
      "div",
      null,
      h("div", { class: "banque-filtres" }, h("p", { class: "sous" }, tr("Tout ce qui sort sans être lié à un dossier. Les frais et les dépenses validés depuis le relevé arrivent ici seuls.")), ecrit ? h("button", { type: "button", class: "principal", onclick: () => fenetreDepense() }, icone("ajouter"), tr("Ajouter une dépense")) : null),
      deps.length
        ? h("table", { class: "banque-table" },
          h("thead", null, h("tr", null, h("th", null, tr("Date")), h("th", null, tr("Catégorie")), h("th", null, tr("Libellé")), h("th", null, tr("Payé par")), h("th", { class: "num" }, tr("Montant")), h("th", null, h("span", { class: "visuellement-cache" }, tr("Pièce"))))),
          h("tbody", null, deps.map((x) => h("tr", { tabindex: ecrit && !x.masque ? 0 : null, onclick: ecrit && !x.masque ? () => fenetreDepense(x) : null, onkeydown: ecrit && !x.masque ? (e) => e.key === "Enter" && fenetreDepense(x) : null },
            h("td", { "data-titre": tr("Date") }, formatDate(x.date)),
            h("td", { "data-titre": tr("Catégorie") }, (cat.get(x.categorie) || {}).libelle || x.categorie),
            h("td", { "data-titre": tr("Libellé") }, x.masque ? h("span", { class: "banque-part-libelle masque" }, tr(DETAIL_SALAIRE)) : x.libelle, x.fournisseur ? h("span", { class: "aide" }, ` · ${x.fournisseur}`) : null),
            h("td", { "data-titre": tr("Payé par") }, moyens[x.moyen] || x.moyen),
            h("td", { class: "num", "data-titre": tr("Montant") }, formatMontant(Number(x.montant), x.devise)),
            h("td", null, x.piece ? h("button", { type: "button", class: "bouton-icone", "aria-label": tr("Ouvrir la pièce {nom}", { nom: x.piece.nom || "" }), onclick: async (e) => (e.stopPropagation(), window.open(await etat.store.banqueLienPiece(x.piece.chemin), "_blank", "noopener")) }, icone("trombone", 16)) : x.masque ? null : h("span", { class: "banque-sans-piece", title: tr("Pièce manquante") }, "—"))))))
        : vide(tr("Aucune dépense ce mois-ci"), ecrit ? tr("Ajoutez une dépense payée en espèces, ou validez celles que propose le relevé.") : "")
    );
  }

  function fenetreDepense(x = null) {
    const cats = ecran.d.categories.filter((c) => (c.actif && categorieProposee(c)) || (x && c.cle === x.categorie));
    const date = h("input", { type: "date", required: true, value: x ? x.date : aujourdhui() });
    const montant = h("input", { type: "number", inputmode: "decimal", step: "0.01", min: "0.01", required: true, value: x ? x.montant : "" });
    const categorie = h("select", { required: true }, cats.map((c) => h("option", { value: c.cle, selected: x && c.cle === x.categorie }, c.libelle)));
    const libelle = h("input", { type: "text", maxlength: 200, value: x ? x.libelle : "" });
    const fournisseur = h("input", { type: "text", maxlength: 120, value: x ? x.fournisseur : "" });
    const moyen = h("select", null, [["especes", tr("Espèces")], ["carte", tr("Carte")], ["banque", tr("Compte")], ["autre", tr("Autre")]].map(([v, t]) => h("option", { value: v, selected: x ? x.moyen === v : v === "especes" }, t)));
    let fichier = null;
    const piece = depot({ id: "banque-piece", accept: "application/pdf,image/png,image/jpeg,image/webp", max: 10 * 1024 * 1024, onchange: (e) => (fichier = e.target.files[0] || null) });
    const fermer = modal(
      x ? tr("Dépense du {date}", { date: formatDate(x.date) }) : tr("Nouvelle dépense"),
      h("form", {
        class: "banque-form",
        onsubmit: (e) => {
          e.preventDefault();
          fermer();
          agir(async () => {
            const id = x ? x.id : crypto.randomUUID();
            const p = { entite_id: (compte() || {}).entite_id || etat.entiteId, date: date.value, montant: Number(montant.value), categorie: categorie.value, libelle: libelle.value, fournisseur: fournisseur.value, moyen: moyen.value };
            const enregistre = await etat.store.banqueRpc("banque_depense_enregistrer", { p: x ? { ...p, id } : p });
            const vraiId = typeof enregistre === "string" ? enregistre : id;
            if (fichier) await etat.store.banqueRpc("banque_depense_enregistrer", { p: { ...p, id: vraiId, piece: await etat.store.banqueDeposerPiece(p.entite_id, vraiId, fichier) } });
          }, x ? tr("Dépense modifiée") : tr("Dépense ajoutée"));
        },
      },
      champ(tr("Date"), date), champ(tr("Montant"), montant), champ(tr("Catégorie"), categorie), champ(tr("Libellé"), libelle), champ(tr("Fournisseur"), fournisseur), champ(tr("Payé par"), moyen),
      champ(x && x.piece ? tr("Remplacer la pièce ({nom})", { nom: x.piece.nom }) : tr("Pièce (facture, reçu)"), piece, tr("PDF ou photo, 10 Mo au plus.")),
      h("div", { class: "actions" },
        x ? h("button", { type: "button", class: "danger", onclick: async () => (await confirmer(tr("Annuler cette dépense ? Un rapprochement qui la cite redevient à expliquer."), tr("Annuler la dépense"), true)) && (fermer(), agir(() => etat.store.banqueRpc("banque_depense_annuler", { p_id: x.id }), tr("Dépense annulée"))) }, tr("Annuler la dépense")) : null,
        h("button", { type: "submit", class: "principal" }, tr("Enregistrer"))))
    );
  }

  // ---- Vue du mois -----------------------------------------------------------------------------------------------------------
  function ongletMois() {
    const s = syntheseMois({ imp: ecran.d.imp, mouvements: ecran.d.mouvements, rapprochements: ecran.d.rapprochements, depenses: ecran.d.depenses, categories: ecran.d.categories });
    const ligne = (libelle, valeur, classe = "") => h("tr", { class: classe }, h("th", { scope: "row" }, libelle), h("td", { class: "num" }, valeur === null ? "—" : argent(valeur)));
    const types = Object.keys(TYPES_PART).filter((t) => s.parType[t]);
    return h(
      "div",
      { class: "banque-mois-vue" },
      h("div", { class: `banque-etat-mois ${s.pret ? "pret" : "pas-pret"}` }, icone(s.pret ? "coche" : "alerte", 18), s.pret ? tr("Mois prêt pour la fiduciaire : chaque mouvement est expliqué.") : pluriel(s.restant, N_("Il reste {n} mouvement à expliquer avant d'envoyer le mois."), N_("Il reste {n} mouvements à expliquer avant d'envoyer le mois."))),
      h("div", { class: "banque-mois-grille" },
        h("table", { class: "banque-synthese" }, h("caption", null, tr("Compte")),
          h("tbody", null, ligne(tr("Solde au début"), s.solde_debut), ligne(tr("Entrées"), s.entrees), ligne(tr("Sorties"), s.sorties), ligne(tr("Solde à la fin"), s.solde_fin, "total"))),
        h("table", { class: "banque-synthese" }, h("caption", null, tr("Ce qui explique les mouvements")),
          h("tbody", null, types.length ? types.map((t) => ligne(tr(TYPES_PART[t]), s.parType[t])) : h("tr", null, h("td", { colspan: 2 }, tr("Rien de validé pour l'instant."))), s.restant ? ligne(tr("Encore à expliquer"), s.montant_restant, "reste") : null)),
        h("table", { class: "banque-synthese" }, h("caption", null, tr("Dépenses par catégorie")),
          h("thead", null, h("tr", null, h("th", null, tr("Catégorie")), h("th", { class: "num" }, tr("Compte")), h("th", { class: "num" }, tr("Hors compte")))),
          h("tbody", null, s.categories.length ? s.categories.map((c) => h("tr", null, h("th", { scope: "row" }, c.libelle, c.sans_piece ? h("span", { class: "banque-manque" }, pluriel(c.sans_piece, N_("{n} pièce manquante"), N_("{n} pièces manquantes"))) : null), h("td", { class: "num" }, argent(c.banque)), h("td", { class: "num" }, argent(c.especes)))) : h("tr", null, h("td", { colspan: 3 }, tr("Aucune dépense."))))))
      ,
      h("div", { class: "actions" },
        h("button", { type: "button", class: "secondaire", onclick: () => telecharger(`banque-${ecran.periode}.csv`, csvMois({ mouvements: ecran.d.mouvements, rapprochements: ecran.d.rapprochements, categories: ecran.d.categories }), "text/csv;charset=utf-8") }, icone("telecharger"), tr("Télécharger le mois (CSV)")),
        h("button", { type: "button", class: "secondaire", onclick: () => window.print() }, tr("Imprimer")))
    );
  }

  // ---- Import ----------------------------------------------------------------------------------------------------------------
  function fenetreImport() {
    let fichier = null;
    let base64 = "";
    let lecturePdf = null;
    const zone = h("div", { class: "banque-import-resultat", "aria-live": "polite" });
    const entree = depot({ id: "banque-fichier", accept: ".xls,.pdf", max: 8 * 1024 * 1024, onchange: (e) => ((fichier = e.target.files[0] || null), fichier && lire()) });
    const fermer = modal(tr("Importer le relevé du mois"), h("div", null, h("p", null, tr("L'export Excel de la banque (.xls), ou le PDF du relevé. Le fichier est lu et contrôlé avant tout enregistrement.")), entree, zone), { large: true });
    async function lire() {
      zone.replaceChildren(squelette(3, { cartes: false }));
      try {
        base64 = await fichierEnBase64(fichier);
        const r = await etat.store.banqueFonction({ action: "lire", compte_id: ecran.compteId, fichier: base64, fichier_nom: fichier.name, periode_demo: ecran.periode });
        if (r.statut !== 200) return zone.replaceChildren(h("p", { class: "erreur", role: "alert" }, erreurTexte(r.corps.erreur)));
        // Un PDF lu par l'IA revient scellé : l'import enregistre exactement ce qui est montré ici, sans nouvelle lecture.
        lecturePdf = r.corps.lecture_pdf || null;
        montrer(r.corps);
      } catch (err) {
        zone.replaceChildren(h("p", { class: "erreur", role: "alert" }, err.message));
      }
    }
    function montrer(a) {
      const bloque = a.controles.filter((c) => c.etat === "bloquant" && c.code !== "reimport");
      const reimport = a.controles.find((c) => c.code === "reimport" && c.etat === "bloquant");
      const alertes = a.controles.filter((c) => c.etat === "alerte");
      const remplacer = reimport ? h("input", { type: "checkbox", id: "banque-remplacer" }) : null;
      const lu = alertes.length ? h("input", { type: "checkbox", id: "banque-alertes" }) : null;
      const bouton = h("button", { type: "button", class: "principal", disabled: !!bloque.length, onclick: importer }, tr("Importer {n} mouvements", { n: a.mouvements.length }));
      const maj = () => (bouton.disabled = !!bloque.length || (remplacer && !remplacer.checked) || (lu && !lu.checked));
      if (remplacer) remplacer.onchange = maj;
      if (lu) lu.onchange = maj;
      maj();
      // Pas de « null » parmi les enfants : replaceChildren l'écrirait en toutes lettres (défaut du 01.12.2026).
      zone.replaceChildren(...[
        h("p", { class: "banque-import-titre" }, tr("Relevé de {mois}, compte {compte}, {devise}", { mois: libelleMois(a.periode), compte: a.compte.numero, devise: a.compte.devise })),
        listeControles(a.controles),
        remplacer ? h("label", { class: "case" }, remplacer, tr("Remplacer le relevé déjà importé pour ce mois. Les dépenses créées depuis ce relevé sont annulées, sauf celles qui ont une pièce ou une note : elles sont reproposées sur la nouvelle ligne.")) : null,
        lu ? h("label", { class: "case" }, lu, unOuPlusieurs(alertes.length, N_("J'ai lu l'alerte, importer quand même"), N_("J'ai lu les {n} alertes, importer quand même"))) : null,
        bloque.length ? h("p", { class: "erreur", role: "alert" }, tr("Un contrôle bloque l'import : le fichier n'est pas enregistré.")) : null,
        h("div", { class: "actions" }, bouton),
      ].filter(Boolean));
      async function importer() {
        bouton.disabled = true;
        bouton.setAttribute("aria-busy", "true");
        const r = await etat.store.banqueFonction({ action: "importer", compte_id: ecran.compteId, fichier: base64, fichier_nom: fichier.name, periode_demo: ecran.periode, remplacer: !!(remplacer && remplacer.checked), confirmer_alertes: !!(lu && lu.checked), ...(lecturePdf ? { lecture_pdf: lecturePdf } : {}) }).catch((err) => ({ statut: 0, corps: { erreur: err.message } }));
        if (r.statut !== 200) {
          bouton.removeAttribute("aria-busy");
          if (r.corps.controles) return montrer(r.corps);
          return zone.append(h("p", { class: "erreur", role: "alert" }, erreurTexte(r.corps.erreur)));
        }
        fermer();
        ecran.periode = r.corps.periode;
        ecran.onglet = "mouvements";
        ecran.filtre = "a_traiter";
        changerAdresse();
        toast(tr("Relevé importé : {n} mouvements.", { n: r.corps.mouvements.length }));
        await charger();
        rendre();
        rapprocherIa();
      }
    }
  }

  // ---- Comptes ---------------------------------------------------------------------------------------------------------------
  function fenetreComptes() {
    const liste = h("div", { class: "banque-comptes" });
    const dessiner = () =>
      liste.replaceChildren(
        ...ecran.comptes.filter((c) => c.entite_id === etat.entiteId).map((c) => {
          const mdp = h("input", { type: "password", autocomplete: "off", spellcheck: "false", maxlength: 255, "aria-label": tr("Mot de passe des fichiers de {compte}", { compte: c.libelle || c.banque }) });
          return h("article", { class: "carte" },
            h("p", { class: "carte-titre" }, [c.banque, c.libelle].filter(Boolean).join(" · ") || tr("Compte")),
            h("p", { class: "carte-sous" }, `…${String(c.numero).replace(/\D/g, "").slice(-4)} · ${c.devise}${c.actif ? "" : ` · ${tr("inactif")}`}`),
            h("p", { class: "aide" }, c.mot_de_passe_pose_le ? tr("Mot de passe des fichiers posé le {date}. Il n'est jamais réaffiché.", { date: formatDate(c.mot_de_passe_pose_le) }) : tr("Aucun mot de passe posé : nécessaire si la banque protège ses exports.")),
            h("form", { class: "banque-mdp", onsubmit: async (e) => {
              e.preventDefault();
              if (!mdp.value) return;
              const r = await etat.store.banqueFonction({ action: "mot_de_passe", compte_id: c.id, mot_de_passe: mdp.value });
              mdp.value = "";
              if (r.statut !== 200) return toast(erreurTexte(r.corps.erreur), true);
              toast(tr("Mot de passe enregistré"));
              ecran.comptes = await etat.store.banqueComptes();
              dessiner();
            } }, champ(tr("Mot de passe des fichiers"), mdp), h("button", { type: "submit", class: "secondaire" }, tr("Enregistrer le mot de passe"))));
        }),
        formulaireCompte()
      );
    const formulaireCompte = () => {
      const banque = h("input", { type: "text", maxlength: 80, required: true });
      const libelle = h("input", { type: "text", maxlength: 80 });
      const numero = h("input", { type: "text", maxlength: 40, required: true, pattern: "[0-9 \\-]{4,40}", inputmode: "numeric" });
      const deviseC = h("input", { type: "text", maxlength: 3, required: true, pattern: "[A-Za-z]{3}", value: deviseCompteProposee([...ecran.comptes.filter((c) => c.entite_id === etat.entiteId), ...ecran.comptes], etat.db.reglages) });
      const titulaire = h("input", { type: "text", maxlength: 120 });
      return h("details", { class: "banque-nouveau-compte" }, h("summary", null, tr("Ajouter un compte")),
        h("form", { class: "banque-form", onsubmit: async (e) => {
          e.preventDefault();
          try {
            await etat.store.banqueRpc("banque_compte_enregistrer", { p: { entite_id: etat.entiteId, format: "krungthai", banque: banque.value, libelle: libelle.value, numero: numero.value, devise: deviseC.value.toUpperCase(), titulaire: titulaire.value } });
            ecran.comptes = await etat.store.banqueComptes();
            toast(tr("Compte ajouté"));
            dessiner();
          } catch (err) {
            toast(err.message, true);
          }
        } },
        champ(tr("Banque"), banque), champ(tr("Libellé"), libelle), champ(tr("Numéro de compte"), numero, tr("Le numéro du relevé : le fichier d'un autre compte sera refusé.")), champ(tr("Devise"), deviseC), champ(tr("Titulaire"), titulaire),
        h("p", { class: "aide" }, tr("Format de l'export : Krungthai Business (Excel et PDF).")),
        h("div", { class: "actions" }, h("button", { type: "submit", class: "principal" }, tr("Ajouter le compte")))));
    };
    dessiner();
    modal(tr("Comptes bancaires"), liste, { large: true, ferme: () => ((ecran.compteId = ecran.compteId || premierCompte()), naviguer(adresse())) });
  }

  // ---- Rendu -----------------------------------------------------------------------------------------------------------------
  function rendre() {
    const c = compte();
    const corps = h("div", { class: "banque-corps" });
    if (!c) corps.append(vide(tr("Aucun compte bancaire"), regle ? tr("Ajoutez le compte de l'entreprise pour importer ses relevés.") : tr("Une personne qui règle la banque doit d'abord ajouter le compte."), regle ? h("button", { type: "button", class: "principal", onclick: fenetreComptes }, tr("Ajouter un compte")) : null));
    else if (!ecran.d.imp) {
      corps.append(vide(tr("Pas de relevé pour {mois}", { mois: libelleMois(ecran.periode) }), importe ? tr("Importez l'export Excel ou le PDF du relevé : il sera contrôlé avant d'être enregistré.") : ecrit ? tr(IMPORT_RESERVE) : "", importe ? h("button", { type: "button", class: "principal", onclick: fenetreImport }, tr("Importer le relevé")) : null));
      if (ecran.d.depenses.length) corps.append(h("h2", null, tr("Dépenses du mois")), ongletDepenses());
    } else {
      const ouvertes = ecran.d.questions.filter((q) => q.statut === "ouverte").length;
      const n = compteParStatut(ecran.d.mouvements);
      const onglets = [
        ["mouvements", tr("Mouvements"), n.propose + n.a_expliquer],
        ["questions", tr("Questions"), ouvertes],
        ["depenses", tr("Dépenses"), null],
        ["mois", tr("Vue du mois"), null],
      ];
      const barre = h("div", { class: "banque-onglets", role: "tablist", "aria-label": tr("Parties de l'écran") },
        onglets.map(([cle, libelle, nombre]) => h("button", { type: "button", role: "tab", id: `banque-onglet-${cle}`, "aria-selected": String(ecran.onglet === cle), "aria-controls": "banque-panneau", class: "banque-onglet", onclick: () => ((ecran.onglet = cle), changerAdresse(), rendre()) }, libelle, nombre ? h("span", { class: "banque-onglet-nombre" }, nombre) : null)));
      const panneau = h("div", { id: "banque-panneau", role: "tabpanel", "aria-labelledby": `banque-onglet-${ecran.onglet}` }, { mouvements: ongletMouvements, questions: ongletQuestions, depenses: ongletDepenses, mois: ongletMois }[ecran.onglet]?.() || ongletMouvements());
      corps.append(equation(), barre, panneau);
    }
    racine.replaceChildren(entete(), corps);
  }

  try {
    await charger();
  } catch (err) {
    racine.replaceChildren(h("div", { class: "entete" }, h("h1", null, titre)), vide(tr("Lecture impossible"), err.message));
    return racine;
  }
  rendre();
  return racine;
}
