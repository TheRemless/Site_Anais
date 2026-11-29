// Liste « reste à faire » d'une organisation neuve et état « prêt à travailler » (lot L17, migration 176).
// Logique pure, sans écran ni base : la même règle que mise_en_route_calcul() en SQL (verif-mise-en-route-liste.mjs compare les deux).
// La base fait foi sur un vrai compte (etat_mise_en_route) ; ce fichier donne l'ordre, les libellés, les liens et la règle de calcul.
import { completerReglages, reglagesIncomplets } from "./defauts.mjs";
import { N_ } from "./i18n.mjs";

// Une étape : son libellé, ce qu'elle demande, l'écran qui la règle. Réglages s'ouvre toujours sur l'onglet Entreprise (la route
// n'accepte aucun paramètre et l'écran appartient à un autre lot) : l'aide nomme donc l'onglet et le champ exacts. `humaine` : seule une personne peut dire qu'elle est faite
// (aucun champ de l'outil ne le prouve), l'administrateur la coche. `entreprise` : une ligne par entreprise de l'organisation.
export const ETAPES = [
  { etape: "identite", entreprise: true, libelle: N_("Identité de l'entreprise"), aide: N_("Nom, adresse et coordonnées du pied de page (Réglages, onglet Entreprise), devise (onglet Paiement)."), lien: "#/reglages" },
  { etape: "logo", entreprise: true, libelle: N_("Logo"), aide: N_("Il s'imprime en tête des documents (Réglages, onglet Apparence, Logo)."), lien: "#/reglages" },
  { etape: "paiement", entreprise: true, libelle: N_("Paiement et conditions"), aide: N_("Informations de paiement (Réglages, onglet Paiement) et conditions de paiement (onglet Textes des documents)."), lien: "#/reglages" },
  { etape: "taxes", entreprise: true, humaine: true, libelle: N_("Taxes"), aide: N_("Si l'entreprise est assujettie, écrivez sa mention (Réglages, onglet Dossiers et listes, Mention de TVA). Ensuite, ou si elle ne l'est pas, touchez « C'est réglé »."), lien: "#/reglages" },
  { etape: "numerotation", entreprise: true, humaine: true, libelle: N_("Numérotation"), aide: N_("Vérifiez le préfixe des numéros de dossier (Réglages, onglet Dossiers et listes), même s'il reste vide."), lien: "#/reglages" },
  { etape: "catalogue", entreprise: true, libelle: N_("Catalogue ou partenaires"), aide: N_("Au moins une formule avec son prix, ou une prestation d'un partenaire."), lien: "#/catalogue", lienPartenaires: "#/partenaires" },
  { etape: "equipe", libelle: N_("Une personne invitée"), aide: N_("Invitez une autre personne depuis Administration, Utilisateurs."), lien: "#/admin" },
  { etape: "site", libelle: N_("Site relié"), aide: N_("Envoyez une demande d'essai depuis le formulaire de votre site : elle arrive dans Demandes du site."), lien: "#/demandes" },
  // Pas de lien : le numéro se relie avec l'éditeur tant que le libre-service n'existe pas (lots L10 et L15). Facultative pour la même raison.
  { etape: "whatsapp", libelle: N_("WhatsApp relié"), aide: N_("Nous relions votre numéro avec vous. Les messages arrivent ensuite dans l'outil."), lien: null },
  { etape: "essai", libelle: N_("Premier document envoyé"), aide: N_("Envoyez un premier devis, une facture ou un voucher, même pour un dossier d'essai."), lien: "#/dossiers/nouveau" },
];
const PAR_CLE = Object.fromEntries(ETAPES.map((d, i) => [d.etape, { ...d, ordre: i }]));
export const definition = (etape) => PAR_CLE[etape] || null;
// Lignes d'état ajoutées par la base en fin de liste : jamais affichées comme étapes.
const ETATS = new Set(["pret", "liste_masquee", "pret_vu"]);

const texte = (x) => String(x ?? "").trim() !== "";
const compte = (x) => (Array.isArray(x) ? x.length : Number(x) || 0);

// Les étapes d'une organisation, dans l'ordre de la base : chaque entreprise (par date de création), puis l'organisation.
// entreprises : [{ id, actif, publie_site, reglages (enregistrés, complétés ici), catalogue: [lignes], prestations: [lignes] }] ;
// humaines : [{ etape, entite_id }] (mise_en_route_etapes) ; profils : comptes de l'organisation ({ actif, super_admin, membre }) ;
// demandesSite, documents, reservations : listes (ou nombres pour les deux premières) ; options : organisations.options ;
// whatsapp : la ligne whatsapp_reglages de l'organisation, ou null.
export function calculerEtapes({ entreprises = [], humaines = [], profils = [], demandesSite = 0, documents = 0, reservations = [], options = [], whatsapp = null } = {}) {
  const coche = (etape, id) => humaines.some((h) => h.etape === etape && h.entite_id === id);
  const lignes = [];
  // Une entreprise désactivée ne s'ouvre plus : ses étapes ne comptent pas (comme en SQL).
  for (const e of entreprises.filter((x) => x.actif !== false)) {
    const r = completerReglages(e.reglages || {});
    // reglagesIncomplets() lu sans être modifié : une entreprise de transferts s'arrête après l'identité, c'est donc la partie identité.
    const identiteManque = reglagesIncomplets({ ...r, fonctionnement: "taxi" });
    const taxi = r.fonctionnement === "taxi";
    lignes.push({ etape: "identite", entite_id: e.id, obligatoire: true, fait: identiteManque.length === 0 });
    lignes.push({ etape: "logo", entite_id: e.id, obligatoire: false, fait: texte(r.apparence && r.apparence.logo) });
    // Transferts : le client paie le chauffeur, l'outil n'émet aucune facture (reglagesIncomplets s'arrête aussi à l'identité) ; ni paiement
    // ni taxes à régler, même pour une entreprise assujettie, dont la mention n'aurait aucun document où s'imprimer (R381-10).
    if (!taxi) {
      lignes.push({ etape: "paiement", entite_id: e.id, obligatoire: true, fait: reglagesIncomplets(r).length === identiteManque.length });
      lignes.push({ etape: "taxes", entite_id: e.id, obligatoire: true, fait: coche("taxes", e.id) });
    }
    lignes.push({ etape: "numerotation", entite_id: e.id, obligatoire: true, fait: coche("numerotation", e.id) });
    // Une formule active au prix positif, ou une prestation active (un supplément seul ou un prix à 0 ne suffit pas).
    const formule = (e.catalogue || []).some((c) => c.actif !== false && (c.kind || "formule") === "formule" && Number(c.prix) > 0);
    const prestations = Array.isArray(e.prestations) ? e.prestations.filter((p) => p.actif !== false).length : compte(e.prestations);
    lignes.push({ etape: "catalogue", entite_id: e.id, obligatoire: true, fait: formule || prestations > 0 });
  }
  // Équipe : comptes actifs qui administrent ou ont un rôle (`membre`) ; un compte sans rôle ne compte pas.
  lignes.push({ etape: "equipe", entite_id: null, obligatoire: false, fait: profils.filter((p) => p.actif !== false && (p.super_admin || p.membre)).length >= 2 });
  // Site : seulement si une entreprise active a l'écran « Demandes du site » (publie sur un site, en excursions ou en transferts).
  const avecSite = entreprises.some((e) => e.actif !== false && e.publie_site === true && ["excursions", "taxi"].includes(completerReglages(e.reglages || {}).fonctionnement));
  if (avecSite) lignes.push({ etape: "site", entite_id: null, obligatoire: false, fait: compte(demandesSite) > 0 });
  if ((options || []).includes("whatsapp")) {
    const relie = !!(whatsapp && texte(whatsapp.numero) && !["ACCOUNT_OFFBOARDED", "PARTNER_REMOVED"].includes(whatsapp.etat_compte || ""));
    lignes.push({ etape: "whatsapp", entite_id: null, obligatoire: false, fait: relie });
  }
  const voucher = (reservations || []).some((x) => x.details && Object.prototype.hasOwnProperty.call(x.details, "voucher_fige"));
  // Documents : la liste (seuls ceux notés envoyés comptent, un brouillon non) ou le nombre de documents déjà envoyés.
  const envoyes = Array.isArray(documents) ? documents.filter((d) => d && d.envoye_le).length : compte(documents);
  lignes.push({ etape: "essai", entite_id: null, obligatoire: true, fait: envoyes > 0 || voucher });
  return lignes;
}

// Prête quand toutes les étapes obligatoires sont faites (la base pose alors organisations.pret_le, une seule fois).
export const estPrete = (lignes) => lignes.some((l) => l.entite_id) && lignes.filter((l) => !ETATS.has(l.etape) && l.obligatoire).every((l) => l.fait);

// Ce que l'accueil montre, d'après les lignes de la base (etat_mise_en_route) :
// les étapes de l'entreprise active, puis celles de l'organisation ; les lignes d'autres entreprises comptent dans le reste à faire.
// `partenaires` : l'entreprise travaille avec des partenaires (le lien du catalogue mène alors à Partenaires).
// `site` : l'entreprise active a l'écran « Demandes du site » ; sinon l'étape Site s'affiche sans bouton (elle se fait dans une autre entreprise).
export function listeAccueil(lignes, { entiteId = null, partenaires = false, site = true } = {}) {
  const etat = (cle) => lignes.some((l) => l.etape === cle && l.fait);
  const etapes = lignes.filter((l) => !ETATS.has(l.etape) && definition(l.etape));
  const visibles = etapes
    .filter((l) => l.entite_id === null || l.entite_id === entiteId)
    .map((l) => {
      const d = definition(l.etape);
      const lien = l.etape === "site" && !site ? null : partenaires && d.lienPartenaires ? d.lienPartenaires : d.lien;
      return { ...l, libelle: d.libelle, aide: d.aide, humaine: !!d.humaine, lien };
    });
  const obligatoires = etapes.filter((l) => l.obligatoire);
  const autres = obligatoires.filter((l) => l.entite_id !== null && l.entite_id !== entiteId && !l.fait).length;
  return {
    pret: etat("pret"),
    masquee: etat("liste_masquee"),
    pretVu: etat("pret_vu"),
    etapes: visibles,
    faites: visibles.filter((l) => l.fait).length,
    // Compteur du titre : les étapes obligatoires affichées ici, faites sur total (R381-14).
    obligatoiresFaites: visibles.filter((l) => l.obligatoire && l.fait).length,
    obligatoiresTotal: visibles.filter((l) => l.obligatoire).length,
    restantesIci: visibles.filter((l) => l.obligatoire && !l.fait).length,
    restantes: obligatoires.filter((l) => !l.fait).length,
    // Étapes obligatoires d'autres entreprises de l'organisation encore à faire (on les règle en changeant d'entreprise).
    autresEntreprises: autres,
    // Étapes qui ne se confirment que dans la liste (taxes, numérotation) encore à faire, dans toute l'organisation : tant qu'il en
    // reste, la liste ne se masque pas (la base le refuse aussi), sinon l'organisation n'aurait plus aucun moyen de devenir prête.
    humainesRestantes: obligatoires.filter((l) => !l.fait && definition(l.etape).humaine).length,
  };
}

// La liste s'affiche tant que l'organisation n'est pas prête et que l'administrateur ne l'a pas masquée.
export const listeVisible = (accueil) => !!accueil && !accueil.pret && !accueil.masquee && accueil.etapes.length > 0;
// Une fois prête, un message dit que c'est fini et propose la suite, jusqu'à ce que l'administrateur le ferme (R381-06).
export const messagePret = (accueil) => !!accueil && accueil.pret && !accueil.pretVu;
