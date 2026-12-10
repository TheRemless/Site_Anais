// Corriger après validation (lot D, 10.12.2026) : une fois un dossier créé, l'Assistant le corrige au lieu d'en refaire un second. Trois outils,
// chacun donne une carte que la personne valide : « correction » (une réservation, un dossier ou une fiche cliente, sur une liste blanche de
// champs), « fusion_clients » (deux fiches du même client) et « rattachement » (un dossier chez le bon client). Rien n'est écrit ici.
// Annuler un dossier en trop : proposer_annulation (groupes.js), déjà là.
// `deps` : les aides d'outils.js (passées par lui, pour ne pas l'importer en retour).

const S = (description) => ({ type: "string", description });
const obj = (properties) => ({ type: "object", additionalProperties: false, required: Object.keys(properties), properties });

export const CHAMPS_CORRECTION = {
  reservation: ["partenaire", "reglement", "modele_voucher", "sens", "lieu_pickup", "drop_off", "heure_pickup", "adultes", "enfants", "prix", "libelle"],
  dossier: ["notes", "date_depart", "date_retour"],
  client: ["nom", "prenom", "telephone", "hotel"],
};
const MODELES = ["billet", "bateau", "transfert", "activite", "location", "aucun"];
export const NOMS_OUTILS_CORRECTIONS = ["proposer_correction", "proposer_fusion_clients", "proposer_rattachement"];

export const OUTILS_CORRECTIONS = [
  {
    name: "proposer_correction",
    description:
      "Corrige ce qui est DÉJÀ créé (une carte validée par erreur, une saisie fausse) : une carte « avant → après » que la personne valide. Jamais un second dossier ni une seconde fiche pour corriger. Un seul objet par carte : un service (R-… de lire_dossier), un dossier (D-… ou son numéro) ou une fiche cliente (C-… de chercher_clients). Champs d'un service : partenaire (le nom, \"\" pour aucun), reglement (sur_place ou nous), modele_voucher (billet, bateau, transfert, activite, location, aucun), sens (aller_simple ou retour_depart ; pour ajouter un retour, proposer_reservation), lieu_pickup, drop_off, heure_pickup, adultes, enfants, prix (seulement un montant tapé dans la conversation), libelle. D'un dossier : notes, date_depart, date_retour. D'une fiche : nom, prenom, telephone, hotel. Pour la date d'un service ou ses sièges, proposer_modification.",
    input_schema: obj({
      titre: S("Titre court de la carte."),
      cible: { type: "string", enum: ["reservation", "dossier", "client"] },
      ref: S("R-…, D-… (ou le numéro du dossier) ou C-…"),
      changements: { type: "array", items: obj({ champ: S("Un champ de la cible, de la liste ci-dessus."), valeur: S("La nouvelle valeur.") }), description: "Un ou plusieurs champs du même objet." },
      raison: S("Pourquoi, en une phrase, pour la personne."),
    }),
  },
  {
    name: "proposer_fusion_clients",
    description: "Deux fiches pour le même client : propose de les fusionner (carte à valider). La fiche gardée reçoit les dossiers de l'autre, qui n'est supprimée qu'ensuite. Cherche d'abord les deux fiches avec chercher_clients.",
    input_schema: obj({ titre: S("Titre court de la carte."), garder: S("Référence C-… de la fiche à garder (la plus complète)."), absorbe: S("Référence C-… de la fiche en trop."), raison: S("Pourquoi ce sont les mêmes, en une phrase.") }),
  },
  {
    name: "proposer_rattachement",
    description: "Un dossier rattaché au mauvais client : propose de le passer sur la bonne fiche (carte à valider). La fiche d'avant reste.",
    input_schema: obj({ titre: S("Titre court de la carte."), dossier: S("Référence D-… ou numéro du dossier."), client: S("Référence C-… de la bonne fiche."), raison: S("Pourquoi, en une phrase.") }),
  },
];

const nomDe = (c) => [c && c.prenom, c && c.nom].filter(Boolean).join(" ");

export async function proposerCorrectionOutil(nom, e, ctx, memo, deps) {
  const { texte, trouverRef, candidatsDossier, choisirLigne, plusieursDossiers, permissionsDans, entrepriseDe, partenaireDepuisNom, dateValide, heureValide, refDe, annonceParLaPersonne, netsDuControle, estEntrepriseDeCourses, estSurMesure, DROIT_ECRIRE, DROIT_PARTENAIRES, SANS_DROIT } = deps;
  const droit = (entiteId, p) => permissionsDans(ctx, entiteId).includes(p);
  const entite = (id) => {
    const x = entrepriseDe(ctx, id);
    return x ? { entite_id: id, entreprise: x.slug } : { entite_id: id };
  };
  const lireDossierRef = async (ref) => {
    const [dossiers, clients, reservations] = ctx.dossierPour ? await ctx.dossierPour(ref) : await Promise.all([ctx.charger("dossiers"), ctx.charger("clients"), ctx.charger("reservations")]);
    const choix = choisirLigne(candidatsDossier(ref, dossiers), ctx);
    return { choix, clients, reservations };
  };
  const client = async (ref) => trouverRef(ref, ctx.clientParRef ? await ctx.clientParRef(ref) : (await ctx.charger("clients")) || []);

  if (nom === "proposer_fusion_clients") {
    const [g, a] = [await client(e.garder), await client(e.absorbe)];
    if (!g || !a) return { erreur: "client_introuvable", conseil: "Cherche les deux fiches avec chercher_clients." };
    if (g.id === a.id) return { erreur: "meme_fiche" };
    const peut = droit(a.entite_id, "clients.fusionner") || (droit(a.entite_id, "clients.supprimer") && droit(a.entite_id, DROIT_ECRIRE));
    if (!peut) return SANS_DROIT;
    return { genre: "fusion_clients", titre: texte(e.titre, 120), donnees: { garder_id: g.id, absorbe_id: a.id, ...entite(g.entite_id), garder_nom: texte(nomDe(g), 80), absorbe_nom: texte(nomDe(a), 80), raison: texte(e.raison, 240) } };
  }

  if (nom === "proposer_rattachement") {
    const { choix } = await lireDossierRef(e.dossier);
    if (choix.plusieurs) return plusieursDossiers(ctx, choix.plusieurs);
    const d = choix.ligne;
    if (!d) return { erreur: "dossier_introuvable" };
    const c = await client(e.client);
    if (!c) return { erreur: "client_introuvable" };
    if (!droit(d.entite_id, DROIT_ECRIRE)) return SANS_DROIT;
    if (d.annule) return { erreur: "dossier_annule" };
    if (d.client_id === c.id) return { erreur: "deja_ce_client" };
    const avant = await client(refDe("C", d.client_id));
    return { genre: "rattachement", titre: texte(e.titre, 120), donnees: { cible: "dossier", cible_id: d.id, dossier_id: d.id, ...entite(d.entite_id), libelle: texte(d.ref, 30), changements: [{ champ: "client_id", avant: texte(nomDe(avant), 80), valeur: c.id, affiche: texte(nomDe(c), 80) }], raison: texte(e.raison, 240) } };
  }

  // proposer_correction
  const cible = e.cible;
  const voulus = Array.isArray(e.changements) ? e.changements.slice(0, 11) : [];
  if (!CHAMPS_CORRECTION[cible] || !voulus.length) return { erreur: "correction_vide" };
  let ligne;
  let libelle = "";
  let dossierId = null;
  if (cible === "reservation") {
    ligne = trouverRef(e.ref, ctx.parRef ? await ctx.parRef("reservations", e.ref) : await ctx.charger("reservations"));
    if (!ligne) return { erreur: "reservation_introuvable" };
    if (ligne.statut === "annule") return { erreur: "deja_annule" };
    libelle = texte(ligne.libelle, 160);
    dossierId = ligne.dossier_id;
  } else if (cible === "dossier") {
    const { choix } = await lireDossierRef(e.ref);
    if (choix.plusieurs) return plusieursDossiers(ctx, choix.plusieurs);
    ligne = choix.ligne;
    if (!ligne) return { erreur: "dossier_introuvable" };
    if (ligne.annule) return { erreur: "dossier_annule" };
    libelle = texte(ligne.ref, 30);
    dossierId = ligne.id;
  } else {
    ligne = await client(e.ref);
    if (!ligne) return { erreur: "client_introuvable", conseil: "Cherche la fiche avec chercher_clients." };
    libelle = texte(nomDe(ligne), 80);
  }
  if (!droit(ligne.entite_id, cible === "client" ? "clients.ecrire" : DROIT_ECRIRE)) return SANS_DROIT;
  // La lecture ciblée de la fonction rend ces clés de « details » en colonnes (index.ts, COLONNES).
  const dt = ligne.details || { drop_off: ligne.drop_off, modele_voucher: ligne.modele_voucher, type_trajet: ligne.type_trajet };
  const pers = ligne.personnes || {};
  const changements = [];
  const courses = cible === "reservation" && estEntrepriseDeCourses(ctx, ligne.entite_id);
  const surMesure = cible === "reservation" && estSurMesure(ctx, ligne.entite_id);
  for (const x of voulus) {
    const champ = texte(x && x.champ, 30);
    if (!CHAMPS_CORRECTION[cible].includes(champ)) return { erreur: "champ_non_corrigeable", conseil: `Champs possibles : ${CHAMPS_CORRECTION[cible].join(", ")}.` };
    if (changements.some((y) => y.champ === champ)) return { erreur: "champ_en_double" };
    if (courses && (champ === "reglement" || champ === "modele_voucher")) return { erreur: "champ_non_corrigeable", conseil: "Une course se paie au chauffeur et n'a pas de voucher." };
    if (surMesure && (champ === "modele_voucher" || champ === "sens")) return { erreur: "champ_non_corrigeable", conseil: "Cette entreprise n'a ni voucher ni sens de trajet." };
    const lu = texte(x.valeur, champ === "notes" ? 1000 : 200);
    let valeur = lu;
    let affiche;
    let avant;
    if (champ === "partenaire") {
      if (!droit(ligne.entite_id, DROIT_PARTENAIRES)) return SANS_DROIT;
      const tous = ((await ctx.charger("partenaires")) || []).filter((p) => p && p.entite_id === ligne.entite_id);
      const p = lu ? partenaireDepuisNom(lu, tous.filter((q) => q.actif !== false)) : null;
      if (lu && !p) return { erreur: "partenaire_introuvable" };
      valeur = p ? p.id : "";
      affiche = p ? texte(p.nom, 80) : "";
      avant = texte((tous.find((q) => q.id === ligne.partenaire_id) || {}).nom, 80);
    } else if (champ === "reglement") {
      if (!droit(ligne.entite_id, "finances.voir")) return SANS_DROIT;
      valeur = lu === "chez_nous" ? "nous" : lu;
      if (!["sur_place", "nous"].includes(valeur)) return { erreur: "valeur_invalide" };
      avant = ligne.paye_sur_place ? "sur_place" : "nous";
    } else if (champ === "modele_voucher") {
      if (!MODELES.includes(lu)) return { erreur: "valeur_invalide" };
      avant = dt.modele_voucher || "";
    } else if (champ === "sens") {
      if (!["aller_simple", "retour_depart"].includes(lu)) return { erreur: "valeur_invalide", conseil: "Pour ajouter un retour : proposer_reservation avec les lieux inversés." };
      avant = dt.type_trajet === "retour_depart" ? "retour_depart" : "aller_simple";
    } else if (champ === "prix") {
      if (!droit(ligne.entite_id, "finances.voir")) return SANS_DROIT;
      const n = Number(String(lu).replace(/[ ,']/g, ""));
      const tapes = new Set([...(memo.tapes || []), ...(memo.nani || [])]);
      if (!Number.isFinite(n) || n < 0 || !tapes.has(n)) return { erreur: "prix_non_tape", conseil: "Seulement un montant écrit dans la conversation." };
      const interdit = (memo.internes instanceof Set && memo.internes.has(n)) || netsDuControle(memo).bloquants.has(n);
      if (interdit && !annonceParLaPersonne(memo, n)) return { erreur: "prix_egal_net" };
      valeur = n;
      avant = ligne.montant_vente === null || ligne.montant_vente === undefined ? "" : Number(ligne.montant_vente);
    } else if (champ === "heure_pickup") {
      if (!heureValide(lu)) return { erreur: "valeur_invalide" };
      avant = texte(ligne.heure_pickup, 10);
    } else if (champ === "adultes" || champ === "enfants") {
      if (!/^\d{1,2}$/.test(lu)) return { erreur: "valeur_invalide" };
      valeur = Number(lu);
      avant = Number(pers[champ]) || 0;
    } else if (champ === "date_depart" || champ === "date_retour") {
      if (!dateValide(lu)) return { erreur: "valeur_invalide" };
      avant = ligne[champ] || "";
    } else {
      if ((champ === "nom" || champ === "libelle" || champ === "lieu_pickup" || champ === "drop_off") && !lu) return { erreur: "valeur_invalide" };
      avant = texte(champ === "drop_off" ? dt.drop_off : champ === "hotel" ? ligne.adresse : ligne[champ], champ === "notes" ? 1000 : 200);
    }
    if (String(avant) === String(champ === "partenaire" ? affiche : valeur)) return { erreur: "rien_a_corriger", conseil: `Le champ « ${champ} » a déjà cette valeur.` };
    changements.push({ champ, avant, valeur, ...(affiche !== undefined ? { affiche } : {}) });
  }
  return { genre: "correction", titre: texte(e.titre, 120), donnees: { cible, cible_id: ligne.id, ...(dossierId ? { dossier_id: dossierId } : {}), ...entite(ligne.entite_id), libelle, changements, raison: texte(e.raison, 240) } };
}
