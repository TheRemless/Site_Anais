// Démonstration du module Banque (01.12.2026) : un compte, un relevé inventé au format de l'export Krungthai Business, des propositions
// et une question. Aucune donnée réelle : numéros, noms et montants sont fabriqués ici. Les dépôts de clients reprennent le montant de
// paiements de la démo pour que les propositions pointent sur de vraies fiches de la démo.
import { lireReleve, controlerReleve, empreinteMouvement, formatCentiemes, finDuMois } from "./banque-releve.mjs";

const fmt = (c) => formatCentiemes(c);
const jj = (iso) => iso.split("-").reverse().join("/");

// La grille d'un mois : en-tête, titres, soldes, mouvements, totaux. `depots` : montants (centièmes) des paiements à reprendre.
export function grilleDemo(periode, { numero, devise, depots = [], partenaires = ["BATEAUX EXEMPLE", "PLONGEE EXEMPLE"] }) {
  const [a, m] = periode.split("-");
  const jour = (j, h) => `${String(j).padStart(2, "0")}/${m}/${a}  ${h}`;
  const lignes = [
    [jour(3, "09:12"), "IORSDT", "014-7000011111", depots[0] || 450000],
    [jour(5, "18:40"), "XBSDT", "Transfer From Camille Durand", 120000],
    [jour(6, "10:02"), "IORSWT", "TR to 7000022222 BATEAUX DU SUD 20261106005000000001", -330000],
    [jour(6, "10:02"), "IORSFE", "Transaction Fee", -500],
    [jour(9, "14:20"), "IORSDT", "014-7000033333", depots[1] || 240000],
    [jour(12, "11:05"), "NBSDT", "TR fr 9000044444", 20000],
    [jour(14, "16:31"), "IORSWT", "TR to 7000055555 Somchai K 20261114005000000002", -130000],
    [jour(14, "16:31"), "IORSFE", "Transaction Fee", -500],
    // Cas réels du 02.12.2026, en données inventées : deux virements de 200 le même soir d'un partenaire pour une seule commission
    // notée ; un complément de 25 sur une commission notée 200 qui vaut 225 ; un remboursement de prestation à reverser au client.
    [jour(16, "20:41"), "NBSDT", `TR fr 7000123456 ${partenaires[0]}`, 20000],
    [jour(16, "20:44"), "NBSDT", `TR fr 7000123456 ${partenaires[0]}`, 20000],
    [jour(18, "09:47"), "IORSDT", "014-7000066666", (depots[2] || 80000) + (depots[3] || 70000)],
    [jour(19, "09:15"), "NBSDT", `TR fr 7000123456 ${partenaires[0]}`, 2500],
    [jour(21, "13:10"), "IORSWT", "TR to 7000077777 CABINET COMPTA 20261121005000000003", -350000],
    [jour(21, "13:10"), "IORSFE", "Transaction Fee", -500],
    [jour(22, "11:30"), "NBSDT", `TR fr 7000234567 ${partenaires[1]}`, 160000],
    [jour(25, "08:55"), "IORSDT", "014-7000088888", 60000],
    // Virement vers l'associée : l'IA y voit un transfert entre comptes, c'est un salaire.
    [jour(28, "18:05"), "IORSWT", "TR to 7000345678 ASSOCIEE EXEMPLE 20261128005000000005", -900000],
    [jour(28, "18:05"), "IORSFE", "Transaction Fee", -500],
    [jour(Number(finDuMois(periode).slice(-2)), "17:20"), "IORSWT", "TR to 7000099999 Marie Exemple 20261130005000000004", -1500000],
    [jour(Number(finDuMois(periode).slice(-2)), "17:20"), "IORSFE", "Transaction Fee", -500],
  ];
  // Un solde de départ qui garde le compte positif tout le mois (un prospect voit cette démo).
  const debut = 6000000;
  let solde = debut;
  const corps = lignes.map(([d, code, desc, montant]) => {
    solde += montant;
    return [d, code, desc, "", fmt(montant), "0.00", fmt(solde), code.startsWith("IORS") ? "Krungthai Business" : "-"];
  });
  const sorties = lignes.filter((l) => l[3] < 0);
  const entrees = lignes.filter((l) => l[3] > 0);
  const [an, mo] = [Number(a), Number(m)];
  const demande = `${mo === 12 ? an + 1 : an}-${String(mo === 12 ? 1 : mo + 1).padStart(2, "0")}-01`;
  return [
    ["Account Statement"],
    ["Account Name", "SOCIETE EXEMPLE"],
    ["Account Number", numero],
    ["Account Type", "Savings"],
    ["Currency", devise],
    ["Statement Period", `${m}/${a}`],
    ["Request Date", jj(demande)],
    ["Date/ Time", "Transaction Code", "Description", "Cheque No.", "Withdrawal / Deposit", "Tax", "Balance", "Channel"],
    ["", "", "BEGINNING BALANCE", "", "", "", fmt(debut), ""],
    ...corps,
    ["", "", "ENDING BALANCE", "", "", "", fmt(solde), ""],
    ["", "", `Total Withdrawal ${sorties.length} items`, "", fmt(-sorties.reduce((t, l) => t + l[3], 0)), "", "", ""],
    ["", "", `Total Deposit ${entrees.length} items`, "", fmt(entrees.reduce((t, l) => t + l[3], 0)), "", "", ""],
  ];
}

// Les données de départ de la démo : un compte et le relevé du mois d'avant, déjà importé, avec ses propositions.
export function banqueDemo({ data, organisationId, entiteId, devise, periode, uid, maintenant }) {
  const compte = { id: uid(), cree_le: maintenant, organisation_id: organisationId, entite_id: entiteId, format: "krungthai", banque: "Banque exemple", libelle: "Compte courant", numero: "123-4-56789-0", devise, titulaire: "Société exemple", actif: true, mot_de_passe_pose_le: maintenant };
  // Des paiements dans la devise du compte : la base ne rapproche pas entre devises (PR 429).
  const deviseDe = (id) => String(((data.reglages || {})[id] || {}).devise || devise);
  const paiements = (data.paiements || []).filter((p) => Number(p.montant) > 0 && deviseDe(p.entite_id) === devise).slice(0, 4);
  const depots = paiements.map((p) => Math.round(Number(p.montant) * 100));
  const cas = casDemo(data, { periode, uid, maintenant });
  const grille = grilleDemo(periode, { numero: compte.numero, devise, depots, partenaires: cas.noms });
  const r = lireReleve(grille);
  const controles = controlerReleve(r, { compte, aujourdhui: maintenant.slice(0, 10) });
  const imp = { id: uid(), importe_le: maintenant, organisation_id: organisationId, entite_id: entiteId, compte_id: compte.id, periode, source: "xls", fichier: `Historical_${periode}.xls`, empreinte: "0".repeat(64), demande_le: r.demande_le, solde_debut: r.solde_debut / 100, solde_fin: r.solde_fin / 100, entrees: r.mouvements.filter((m) => m.montant > 0).length, montant_entrees: r.mouvements.filter((m) => m.montant > 0).reduce((t, m) => t + m.montant, 0) / 100, sorties: r.mouvements.filter((m) => m.montant < 0).length, montant_sorties: -r.mouvements.filter((m) => m.montant < 0).reduce((t, m) => t + m.montant, 0) / 100, controles, alertes_confirmees: false, statut: "garde" };
  const ids = new Map(r.mouvements.map((m) => [m.rang, uid()]));
  const mouvements = r.mouvements.map((m) => ({ id: ids.get(m.rang), import_id: imp.id, compte_id: compte.id, organisation_id: organisationId, entite_id: entiteId, rang: m.rang, date: m.date, heure: m.heure, code: m.code, description: m.description, cheque: "", montant: m.montant / 100, taxe: 0, solde: m.solde / 100, canal: m.canal, contrepartie: m.contrepartie, empreinte: empreinteMouvement(m), frais_de: m.frais_de ? ids.get(m.frais_de) : null, statut: "a_expliquer", note: "" }));
  // Les lignes de départ, retrouvées par leur libellé (les cas ajoutés le 02.12.2026 décalent les rangs).
  const LIBELLES = { 1: "7000011111", 2: "Camille Durand", 3: "BATEAUX DU SUD", 5: "7000033333", 7: "Somchai K", 9: "7000066666", 10: "CABINET COMPTA", 12: "7000088888", 13: "Marie Exemple" };
  const parRang = (n) => mouvements.find((m) => !m.frais_de && m.description.includes(LIBELLES[n]));
  const rapprochements = [];
  const proposer = (m, parts, { origine = "ia", confiance = 85, raison = "", apprendre = {} } = {}) => {
    const lot = uid();
    for (const p of parts) rapprochements.push({ id: uid(), organisation_id: organisationId, entite_id: entiteId, mouvement_id: m.id, lot, cible: p.cible, cible_id: p.cible_id || null, cible_entite_id: p.cible_entite_id || null, montant: p.montant ?? Math.abs(m.montant), categorie: p.categorie || "", libelle: p.libelle || "", apprendre, origine, confiance, raison, statut: "propose", propose_le: maintenant });
    m.statut = "propose";
  };
  const client = (p) => {
    const d = (data.dossiers || []).find((x) => x.id === p.dossier_id) || {};
    const c = (data.clients || []).find((x) => x.id === d.client_id) || {};
    return `${[c.prenom, c.nom].filter(Boolean).join(" ") || "Client"} · ${d.ref || ""} · paiement du ${p.date.split("-").reverse().join(".")}`;
  };
  // Frais : règle du code.
  for (const m of mouvements.filter((x) => x.frais_de)) proposer(m, [{ cible: "depense", categorie: "frais_bancaires", libelle: "Frais de virement" }], { origine: "regle", confiance: 100, raison: "Frais du virement de la même minute." });
  if (paiements[0]) proposer(parRang(1), [{ cible: "paiement", cible_id: paiements[0].id, cible_entite_id: paiements[0].entite_id, libelle: client(paiements[0]) }], { confiance: 92, raison: "Même montant que le paiement, deux jours avant le dépôt.", apprendre: { genre: "client" } });
  if (paiements[1]) proposer(parRang(5), [{ cible: "paiement", cible_id: paiements[1].id, cible_entite_id: paiements[1].entite_id, libelle: client(paiements[1]) }], { confiance: 74, raison: "Même montant ; aucun autre paiement de ce montant dans le mois.", apprendre: { genre: "client" } });
  if (paiements[2] && paiements[3]) proposer(parRang(9), [paiements[2], paiements[3]].map((p) => ({ cible: "paiement", cible_id: p.id, cible_entite_id: p.entite_id, montant: Number(p.montant), libelle: client(p) })), { confiance: 81, raison: "Le dépôt égale deux paiements en espèces de la même semaine.", apprendre: { genre: "associe" } });
  proposer(parRang(10), [{ cible: "depense", categorie: "honoraires_fiduciaire", libelle: "Honoraires fiduciaire" }], { confiance: 95, raison: "Virement vers un cabinet comptable.", apprendre: { genre: "fiduciaire", categorie: "honoraires_fiduciaire" } });
  proposer(parRang(13), [{ cible: "salaire", libelle: "Salaire" }], { confiance: 88, raison: "Virement vers une personne de l'équipe en fin de mois.", apprendre: { genre: "personne", categorie: "salaires" } });
  // Les cas du 02.12.2026 : l'IA met les deux virements de 200 sur la même commission (le second bute), et voit un transfert dans le
  // virement vers l'associée.
  const virements = mouvements.filter((m) => m.description.includes("7000123456"));
  if (cas.r1) for (const m of virements.filter((x) => Math.abs(x.montant) === 200)) proposer(m, [{ cible: "commission", cible_id: cas.r1.net.id, cible_entite_id: cas.r1.net.entite_id, libelle: cas.r1.libelle }], { confiance: 78, raison: "Virement du partenaire, même montant que la commission notée sur ce service.", apprendre: { genre: "partenaire" } });
  const associee = mouvements.find((m) => m.description.includes("ASSOCIEE EXEMPLE"));
  if (associee) proposer(associee, [{ cible: "transfert", libelle: "Transfert vers le compte de l'associée" }], { confiance: 72, raison: "Le compte porte le nom de l'associée : virement entre ses comptes." });
  const questions = [
    { id: uid(), cree_le: maintenant, organisation_id: organisationId, entite_id: entiteId, import_id: imp.id, mouvements: [parRang(3).id, parRang(7).id], question: "Ces deux virements vont-ils à des partenaires ? Le nom du bénéficiaire ne correspond à aucun partenaire.", choix: ["Oui, nets de partenaires", "Non, autre chose"], statut: "ouverte", reponse: "" },
    { id: uid(), cree_le: maintenant, organisation_id: organisationId, entite_id: entiteId, import_id: imp.id, mouvements: [parRang(2).id, parRang(12).id], question: "À qui appartiennent ces comptes ? Aucun paiement enregistré ne correspond aux montants.", choix: ["Un client", "Un partenaire", "Apport de l'associée"], statut: "ouverte", reponse: "" },
  ];
  const categories = [
    ["frais_bancaires", "Frais bancaires", "Bank fees", 10, true], ["honoraires_fiduciaire", "Honoraires fiduciaire", "Accountant fees", 20, false], ["salaires", "Salaires", "Salaries", 30, true],
    ["loyer", "Loyer", "Rent", 40, false], ["carburant_transport", "Carburant et transport", "Fuel and transport", 50, false], ["telephone_internet", "Téléphone et internet", "Phone and internet", 60, false],
    ["publicite", "Publicité", "Advertising", 70, false], ["fournitures", "Fournitures", "Supplies", 80, false], ["impots_taxes", "Impôts et taxes", "Taxes and duties", 90, false], ["divers", "Divers", "Other", 100, false],
  ].map(([cle, libelle, libelle_en, ordre, systeme]) => ({ id: uid(), organisation_id: organisationId, cle, libelle, libelle_en, ordre, actif: true, systeme }));
  const depenses = [
    { id: uid(), cree_le: maintenant, organisation_id: organisationId, entite_id: entiteId, date: `${periode}-08`, montant: 1200, devise, categorie: "carburant_transport", libelle: "Carburant du minibus", fournisseur: "Station exemple", note: "", moyen: "especes", piece: null, annule_le: null },
    { id: uid(), cree_le: maintenant, organisation_id: organisationId, entite_id: entiteId, date: `${periode}-15`, montant: 899, devise, categorie: "telephone_internet", libelle: "Forfait téléphone", fournisseur: "Opérateur exemple", note: "", moyen: "carte", piece: null, annule_le: null },
  ];
  return { banque_comptes: [compte], banque_imports: [imp], banque_mouvements: mouvements, banque_rapprochements: rapprochements, banque_questions: questions, banque_categories: categories, banque_depenses: depenses, banque_contreparties: [] };
}

// Les fiches des cas du 02.12.2026 dans les données de la démo : deux services d'un même partenaire, le même jour, à 200 de commission
// chacun (le second vaut en réalité 225), et un service d'un autre partenaire remboursé (1 600 à reverser au client). Rien n'est créé si
// la démo n'a pas assez de services.
function casDemo(data, { periode, uid, maintenant }) {
  const resa = data.reservations || [];
  const nets = (data.reservations_nets = data.reservations_nets || []);
  const parPartenaire = new Map();
  for (const r of resa) if (r.partenaire_id && r.statut !== "annule") parPartenaire.set(r.partenaire_id, [...(parPartenaire.get(r.partenaire_id) || []), r]);
  const tries = [...parPartenaire.entries()].sort((a, b) => b[1].length - a[1].length);
  const nom = (id) => ((data.partenaires || []).find((p) => p.id === id) || {}).nom || "";
  const netDe = (r) => {
    let n = nets.find((x) => x.reservation_id === r.id);
    if (!n) nets.push((n = { id: uid(), entite_id: r.entite_id, reservation_id: r.id, net_prevu: null, net_paye: null, paye_le: null }));
    return n;
  };
  const [p1, p2] = tries;
  if (!p1 || p1[1].length < 2 || !p2) return { noms: undefined };
  const jour = `${periode}-16`;
  const fiche = (r, commission) => {
    r.date_service = jour;
    const n = netDe(r);
    Object.assign(n, { commission_prevue: commission, commission_prevue_auto: commission, commission_recue: null, commission_recue_le: null });
    return { r, net: n, libelle: `${nom(r.partenaire_id)} · ${r.libelle || ""}` };
  };
  const r1 = fiche(p1[1][0], 200);
  const r2 = fiche(p1[1][1], 200);
  const r3 = { r: p2[1][0], net: netDe(p2[1][0]) };
  r3.r.date_service = `${periode}-12`;
  // Une facture de commission pour le premier service : le justificatif que Gestion relie seul.
  data.fiduciaire_factures = data.fiduciaire_factures || [];
  if (!data.fiduciaire_factures.some((f) => f.reservation_id === r1.r.id)) {
    data.fiduciaire_factures.push({ id: uid(), created_at: maintenant, entite_id: r1.r.entite_id, entite_slug: "", reservation_id: r1.r.id, type: "facture", annee: Number(periode.slice(0, 4)), seq: 901, numero: `COM-${periode.slice(0, 4)}-901`, date_facture: jour, montant: 200, devise: "", libelle: r1.libelle, cas: "sur_place", destinataire: { nom: nom(p1[0]), adresse: "" }, destinataire_id: p1[0], emetteur: {} });
  }
  const majuscules = (x) => String(x || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9 ]/g, "").slice(0, 30) || "PARTENAIRE";
  return { noms: [majuscules(nom(p1[0])), majuscules(nom(p2[0]))], r1, r2, r3 };
}
