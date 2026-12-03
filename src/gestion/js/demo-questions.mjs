// Démonstration des questions de la comptabilité (03.12.2026), trois cas inventés dans le mois du relevé de démo :
//   1. une commission de 600 notée reçue par virement le 22 et facturée, sans mouvement ; le même jour, 1 600 du même partenaire expliqués à la main
//      « remboursement à reverser au client » ;
//   2. une commission de 400 attendue pour le service du 23, rien de noté, aucun mouvement ;
//   3. 1 000 notés reçus par virement le 1er du mois suivant : le relevé s'arrête avant, aucune question.
const plat = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/[^A-Z0-9 ]/g, "").trim();
export function questionsDemo(data, { uid, maintenant }) {
  const m = (data.banque_mouvements || []).find((x) => Number(x.montant) === 1600 && x.statut === "a_expliquer" && (x.contrepartie || {}).nom);
  const entite = m && (data.partenaires.find((p) => plat(p.nom) === plat(m.contrepartie.nom)) || {}).entite_id;
  const premier = entite && data.partenaires.find((p) => p.entite_id === entite && plat(p.nom) === plat(m.contrepartie.nom));
  const second = entite && data.partenaires.find((p) => p.entite_id === entite && p.id !== premier.id && data.reservations.some((r) => r.partenaire_id === p.id && r.paye_sur_place));
  const dossier = entite && data.dossiers.find((d) => d.entite_id === entite && !d.annule && d.client_id);
  if (!premier || !second || !dossier) return false;
  const periode = m.date.slice(0, 7);
  const [a, mo] = periode.split("-").map(Number);
  const suivant = mo === 12 ? `${a + 1}-01` : `${a}-${String(mo + 1).padStart(2, "0")}`;
  const service = (partenaire, jour, libelle, vente, net) => {
    const r = { id: uid(), created_at: maintenant, updated_at: maintenant, entite_id: entite, dossier_id: dossier.id, partenaire_id: partenaire.id, prestation_id: null, trajet_id: null, date_service: jour, heure: "", libelle, personnes: { adultes: 2, enfants: 0, bebes: 0 }, montant_vente: vente, statut: "confirme", paye_sur_place: true, details: {} };
    data.reservations.push(r);
    data.reservations_nets.push({ id: uid(), entite_id: entite, reservation_id: r.id, net_prevu: null, net_paye: null, paye_le: null, commission_recue: null, commission_recue_le: null, ...net });
    return r;
  };
  const r1 = service(premier, `${periode}-21`, "Journée aux grottes", 3000, { commission_prevue: 600, commission_recue: 600, commission_recue_le: `${periode}-22`, commission_recue_moyen: "virement" });
  service(second, `${periode}-23`, "Lagon au coucher du soleil", 2000, { commission_prevue: 400 });
  service(premier, `${periode}-28`, "Deux jours dans les îles", 5000, { commission_prevue: 1000, commission_recue: 1000, commission_recue_le: `${suivant}-01`, commission_recue_moyen: "virement" });
  data.fiduciaire_factures.push({ id: uid(), created_at: maintenant, entite_id: entite, entite_slug: "", reservation_id: r1.id, type: "facture", annee: a, seq: 902, numero: `COM-${a}-902`, date_facture: `${periode}-22`, montant: 600, devise: (data.reglages[entite] || {}).devise || "", libelle: `Commission on ${r1.libelle}`, cas: "sur_place", destinataire_id: premier.id, destinataire: { nom: premier.nom, adresse: (premier.contact || {}).adresse || "" }, emetteur: {}, envoyee_le: null });
  data.banque_rapprochements.push({ id: uid(), organisation_id: m.organisation_id, entite_id: m.entite_id, mouvement_id: m.id, lot: uid(), cible: "autre", cible_id: null, cible_entite_id: null, montant: 1600, categorie: "", libelle: "remboursement à reverser au client", apprendre: {}, origine: "personne", confiance: null, raison: "", statut: "valide", propose_le: maintenant });
  m.statut = "rapproche";
  return true;
}
