// Le relevé de la fiduciaire (Jérémy, 03.12.2026) : partenaire, date du mouvement bancaire, commission de l'entreprise. Seulement ce qu'un mouvement du
// compte explique : un service sans mouvement rattaché n'y est pas. Calcul pur.
// Les mots du document, en anglais comme les autres pour la fiduciaire.
export const MOTS = {
  titre: "Partner commissions", devise: (d) => `Amounts in ${d}`, partenaire: "Partner", date: "Bank date", commission: "Commission", sousTotal: "Subtotal", total: "Total",
  sansNom: "Partner name missing", suite: " (continued)", page: (i, n) => `Page ${i} of ${n}`,
};
const c2 = (n) => Math.round((Number(n) || 0) * 100);

// Les mouvements du mois rattachés à une commission ou à un net de ces services, un par mouvement et par partenaire.
// comptes : [{ mouvements, rapprochements }] ; nets : Map(id de la ligne de nets -> { net_prevu, net_paye, partenaire, part }), `part` : la part de l'agence
// du service (le net payé en plusieurs fois la répartit au prorata de chaque sortie, pour que la somme reste juste).
export function lignesBanque({ mois, comptes, nets }) {
  const lignes = [];
  for (const compte of comptes) {
    const parMouvement = new Map();
    for (const r of compte.rapprochements || []) {
      if (r.statut !== "valide" || !["commission", "net"].includes(r.cible) || !nets.has(r.cible_id)) continue;
      if (!parMouvement.has(r.mouvement_id)) parMouvement.set(r.mouvement_id, []);
      parMouvement.get(r.mouvement_id).push(r);
    }
    for (const m of compte.mouvements || []) {
      if (!String(m.date).startsWith(mois)) continue;
      const parPartenaire = new Map();
      for (const r of parMouvement.get(m.id) || []) {
        const n = nets.get(r.cible_id);
        const du = Math.max(c2(n.net_prevu), c2(n.net_paye));
        const commission = r.cible === "commission" ? c2(r.montant) : du ? Math.round((c2(n.part) * Math.abs(c2(r.montant))) / du) : 0;
        const p = n.partenaire || {};
        const cle = p.id || "";
        if (!parPartenaire.has(cle)) parPartenaire.set(cle, { partenaire: p, commission: 0 });
        parPartenaire.get(cle).commission += commission;
      }
      for (const x of parPartenaire.values()) lignes.push({ date: m.date, rang: m.rang || 0, ...x });
    }
  }
  return lignes.sort((a, b) => a.date.localeCompare(b.date) || a.rang - b.rang).map(({ rang, ...l }) => ({ ...l, commission: l.commission / 100 }));
}

// Trié par partenaire : [{ nom, adresse, lignes: [{ date, commission }], total }], et le total du mois.
export function parPartenaire(lignes) {
  const groupes = new Map();
  for (const l of lignes) {
    const cle = l.partenaire.id || "";
    if (!groupes.has(cle)) groupes.set(cle, { nom: l.partenaire.nom || "", adresse: l.partenaire.adresse || "", lignes: [], total: 0 });
    const g = groupes.get(cle);
    g.lignes.push({ date: l.date, commission: l.commission });
    g.total = (c2(g.total) + c2(l.commission)) / 100;
  }
  const tri = [...groupes.values()].sort((a, b) => a.nom.localeCompare(b.nom, "en"));
  return { groupes: tri, total: tri.reduce((s, g) => s + c2(g.total), 0) / 100, mouvements: lignes.length };
}

// La part de l'agence sur un service payé chez nous : ce qui est facturé à la fiduciaire, sinon vente moins remise moins net. `calcul` : fiduciaireCalcul.
export function partAgence(calcul, annule = false) {
  if (!calcul || annule || calcul.dossier_annule) return 0;
  if (calcul.pret) return Number(calcul.cible) || 0;
  if (c2(calcul.deja_facture)) return Number(calcul.deja_facture);
  if (calcul.montant_vente === null || calcul.montant_vente === undefined) return 0;
  return Math.max(0, (c2(calcul.montant_vente) - c2(calcul.remise) - Math.max(c2(calcul.net_prevu), c2(calcul.net_paye))) / 100);
}

// Découpe en pages sans séparer un partenaire, sauf s'il dépasse une page entière (son nom est alors repris). `hauteurs` : lignes par page.
const hauteurNom = (g) => Math.ceil((14 * Math.ceil((String(g.nom || "").length || 1) / 48) + 11 * Math.ceil(String(g.adresse || "").length / 75) + 5) / 18.6);
export const hauteurGroupe = (g) => Math.max(2, hauteurNom(g), g.lignes.length + (g.lignes.length > 1 ? 1 : 0));
export function paginer(groupes, { premiere, suivantes }) {
  const pages = [[]];
  let reste = premiere;
  const nouvelle = () => (pages.push([]), (reste = suivantes));
  for (const g of groupes) {
    if (hauteurGroupe(g) > reste && pages.at(-1).length) nouvelle();
    let suite = g.lignes;
    let repris = false;
    while (suite.length + 1 > reste && suite.length > 1) {
      pages.at(-1).push({ ...g, lignes: suite.slice(0, reste - 1), repris, sousTotal: false });
      suite = suite.slice(reste - 1);
      repris = true;
      nouvelle();
    }
    const bloc = { ...g, lignes: suite, repris, sousTotal: g.lignes.length > 1 };
    pages.at(-1).push(bloc);
    reste -= hauteurGroupe(bloc) + (repris && suite.length === 1 ? 1 : 0);
  }
  return pages;
}
