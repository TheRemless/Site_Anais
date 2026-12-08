// Le relevé des mouvements du mois pour la fiduciaire : le format qu'elle a validé en décembre 2026. Chaque mouvement du compte, rangé par catégorie,
// partenaire par partenaire, avec la commission de l'agence, les soldes et le total des commissions. Il part de la banque et d'elle seule : un service
// sans mouvement n'y est pas. Calcul pur, testé par tests/gestion-releve-banque.test.js.

// Les mots du document, en anglais comme tout ce qui part à la fiduciaire.
export const MOTS = {
  titre: "Bank movements",
  brouillon: "DRAFT, not complete",
  devise: (d) => `Amounts in ${d}`,
  date: "Bank date",
  montant: "Amount",
  commission: "Commission",
  sousTotal: (m) => `Subtotal ${m}`,
  partie: (m) => `part of the ${m} transfer`,
  suite: " (continued)",
  page: (i, n) => `Page ${i} of ${n}`,
  soldeDebut: "Opening balance",
  entrees: "Total in",
  sorties: "Total out",
  soldeFin: "Closing balance",
  commissions: "Total commissions",
  sansPartenaire: "Partner name missing",
  client: "Client",
  facture: (ref) => `invoice ${ref}`,
  remboursementService: "Refund of a service",
  remboursementClient: "Refund to client",
  salaire: "Salary",
  fraisVirement: "Bank transfer fee",
  depense: "Expense",
  inexplique: "Not explained yet",
  autre: "Other movement",
};

// L'ordre du document. `partenaires` : la section se range par partenaire et porte la commission.
export const SECTIONS = [
  { cle: "commissions", titre: "Money in: commissions from partners", sens: 1, partenaires: true },
  { cle: "clients", titre: "Money in: client payments", sens: 1 },
  { cle: "remboursements_partenaires", titre: "Money in: partner refund owed to a client", sens: 1 },
  { cle: "autres_entrees", titre: "Money in: other", sens: 1 },
  { cle: "inexplique_entrees", titre: "Money in: not explained yet", sens: 1 },
  { cle: "partenaires", titre: "Money out: payments to partners", sens: -1, partenaires: true },
  { cle: "remboursements_clients", titre: "Money out: refunds to clients", sens: -1 },
  { cle: "depenses", titre: "Money out: expenses", sens: -1 },
  { cle: "salaires", titre: "Money out: salary", sens: -1 },
  { cle: "autres_sorties", titre: "Money out: other", sens: -1 },
  { cle: "inexplique_sorties", titre: "Money out: not explained yet", sens: -1 },
];

// Les natures sans fiche, dites d'une phrase fixe : [à l'entrée, à la sortie].
const PHRASES = {
  apport: ["Money added by the shareholder", "Money added by the shareholder"],
  pret_recu: ["Loan from the shareholder", "Loan from the shareholder"],
  pret_rembourse: ["Repayment of the shareholder loan", "Repayment of the shareholder loan"],
  retrait: ["Withdrawal by the shareholder", "Withdrawal by the shareholder"],
  transfert: ["Transfer from another company account", "Transfer to another company account"],
  erreur: ["Transfer received by mistake or returned", "Return of a transfer received by mistake"],
};

const c2 = (n) => Math.round((Number(n) || 0) * 100);
// Ce qui empêche un document définitif (l'écart de solde aussi).
export const BLOQUANTS = ["inexplique", "partenaire", "client", "commission"];

// La part de l'agence sur un service payé chez nous, d'après la règle de la base (fiduciaireCalcul : droits, remise, devise étrangère). null : on ne
// peut pas la dire, jamais zéro à sa place. La marge vérifiée d'abord ; sinon la marge des montants d'aujourd'hui, jamais celle d'une vieille facture.
// Un service payé sur place n'a pas de net à payer : une sortie rattachée à lui se vérifie. Un prix en devise étrangère ne compte que converti.
export function partAgence(calcul, annule = false) {
  if (annule || (calcul && calcul.dossier_annule)) return 0;
  if (!calcul || calcul.cas === "sur_place") return null;
  if (calcul.pret) return Number(calcul.cible) || 0;
  const etrangere = !!calcul.devise_vente;
  const vente = etrangere ? (calcul.vente_convertie_perimee ? null : calcul.vente_convertie) : calcul.montant_vente;
  // Vente à zéro : le prix est porté par un autre service, pour Gestion c'est « pas de prix ».
  if (vente === null || vente === undefined || vente === "" || c2(vente) <= 0) return null;
  // Le prix converti est déjà noté remise déduite.
  return (c2(vente) - (etrangere ? 0 : c2(calcul.remise)) - Math.max(c2(calcul.net_prevu), c2(calcul.net_paye))) / 100;
}

// Pourquoi la part est inconnue, pour dire quoi faire.
export function raisonSansPart(calcul) {
  if (!calcul) return "droits";
  if (calcul.cas === "sur_place") return "sur_place";
  return calcul.devise_vente ? "devise" : "prix";
}

export const initiales = (client) => [client && client.prenom, client && client.nom].map((x) => String(x || "").trim()).filter(Boolean).map((x) => `${[...x][0].toUpperCase()}.`).join("");

// Les fiches que les mouvements visent, lues dans ce que l'écran a déjà : le service et son partenaire, le paiement et son dossier.
// `parts` : Map(id de la ligne de nets -> part de l'agence ou null), pour les nets payés.
export function fichesDepuis({ brut, paiements = [], parts = new Map(), raisons = new Map() }) {
  const b = brut || {};
  const index = (l) => new Map((l || []).map((x) => [x.id, x]));
  const nets = index(b.reservations_nets);
  const resas = index(b.reservations);
  const partenaires = index(b.partenaires);
  const dossiers = index(b.dossiers);
  const clients = index(b.clients);
  const payes = index(paiements);
  return {
    net(id) {
      const n = nets.get(id);
      const r = n && resas.get(n.reservation_id);
      if (!r) return null;
      const p = partenaires.get(r.partenaire_id) || {};
      return {
        reservationId: r.id,
        entiteId: r.entite_id,
        libelle: r.libelle || "",
        partenaire: { id: p.id || "", nom: p.nom || "", adresse: String((p.contact || {}).adresse || "").replace(/\s*\n\s*/g, ", ").trim() },
        du: Math.max(c2(n.net_prevu), c2(n.net_paye)) / 100,
        part: parts.has(id) ? parts.get(id) : null,
        raison: raisons.get(id) || "prix",
      };
    },
    paiement(id) {
      const p = payes.get(id);
      if (!p) return null;
      const d = dossiers.get(p.dossier_id) || {};
      const c = clients.get(d.client_id);
      // Dossier ou client que la personne ne voit pas : la ligne serait anonyme, elle se signale.
      return { dossierId: d.id || "", ref: d.ref || "", initiales: initiales(c), incomplet: !d.id || (!!d.client_id && !c) };
    },
  };
}

const texteClient = (debut, f) => [[debut, f && f.initiales].filter(Boolean).join(" "), f && f.ref ? MOTS.facture(f.ref) : ""].filter(Boolean).join(", ");

// Le relevé d'un compte et d'un mois. `imp` : le relevé importé (soldes) ; `rapprochements` : seuls les validés comptent ; `fiches` : fichesDepuis.
// Rend les sections (montants positifs), les soldes, et `manques` : ce que la personne doit voir avant d'envoyer.
export function releveMouvements({ imp, mouvements = [], rapprochements = [], depenses = [], categories = [], fiches }) {
  const validees = new Map();
  for (const r of rapprochements) if (r.statut === "valide") validees.set(r.mouvement_id, [...(validees.get(r.mouvement_id) || []), r]);
  const depenseDe = new Map(depenses.map((d) => [d.id, d]));
  const categorieDe = new Map(categories.map((c) => [c.cle, c]));
  const lignes = [];
  const manques = [];
  const vus = new Set();
  const manque = (type, m, plus = {}) => {
    const cle = `${type}:${plus.cle || (m && m.id) || ""}`;
    if (vus.has(cle)) return;
    vus.add(cle);
    manques.push({ type, mouvement: m || null, ...plus });
  };

  for (const m of [...mouvements].sort((a, b) => String(a.date).localeCompare(String(b.date)) || (a.rang || 0) - (b.rang || 0))) {
    const total = c2(m.montant);
    if (!total) continue;
    const entree = total > 0;
    const sens = (cle) => (entree ? `${cle}_entrees` : `${cle}_sorties`);
    const miennes = [];
    const poser = (section, montant, plus = {}) => miennes.push({ section, date: m.date, mouvementId: m.id, montant, ...plus });
    // Un net ou une commission : une ligne par mouvement et par partenaire, même quand elle couvre plusieurs services.
    const parPartenaire = new Map();
    const chezPartenaire = (section, montant, commission, f) => {
      const p = (f && f.partenaire) || {};
      if (!p.nom) manque("partenaire", m);
      else if (!p.adresse) manque("adresse", m, { cle: p.id, partenaireId: p.id, nom: p.nom });
      const cle = `${section}:${p.id || ""}`;
      const x = parPartenaire.get(cle) || parPartenaire.set(cle, { section, montant: 0, commission: 0, partenaire: p }).get(cle);
      x.montant += montant;
      x.commission = commission === null || x.commission === null ? null : x.commission + commission;
    };
    let couvert = 0;
    for (const r of validees.get(m.id) || []) {
      const montant = Math.abs(c2(r.montant));
      couvert += montant;
      if (r.cible === "commission" && entree) chezPartenaire("commissions", montant, montant, fiches.net(r.cible_id));
      else if (r.cible === "net" && !entree) {
        const f = fiches.net(r.cible_id);
        const du = f ? c2(f.du) : 0;
        // Payé en plusieurs fois : la part de l'agence suit chaque sortie au prorata, la somme reste juste.
        const commission = f && f.part !== null && du ? Math.round((c2(f.part) * montant) / du) : null;
        const plus = { cle: r.cible_id, reservationId: f && f.reservationId, nom: f && f.partenaire.nom };
        if (commission === null) manque("commission", m, { ...plus, raison: (f && f.raison) || "prix" });
        else if (commission < 0) manque("perte", m, plus);
        chezPartenaire("partenaires", montant, commission, f);
      } else if (r.cible === "paiement") {
        const f = fiches.paiement(r.cible_id);
        if (!f || f.incomplet) manque("client", m);
        poser("clients", montant, { libelle: texteClient(MOTS.client, f) });
      } else if (r.cible === "rembourse_client") {
        const f = r.cible_id ? fiches.paiement(r.cible_id) : null;
        if (r.cible_id && (!f || f.incomplet)) manque("client", m);
        poser("remboursements_clients", montant, { libelle: texteClient(MOTS.remboursementClient, f) });
      } else if (r.cible === "rembourse_recu") {
        const f = r.cible_id ? fiches.net(r.cible_id) : null;
        if (r.cible_id && (!f || !f.partenaire.nom)) manque("partenaire", m);
        poser("remboursements_partenaires", montant, { libelle: [MOTS.remboursementService, f && f.partenaire.nom].filter(Boolean).join(", ") });
      } else if (r.cible === "depense") {
        const d = depenseDe.get(r.cible_id) || {};
        const cle = r.categorie || d.categorie || "";
        const cat = categorieDe.get(cle) || {};
        // Un salaire noté comme dépense reste un salaire : la section des salaires, sans le nom de la personne.
        if (cle === "salaires") {
          poser("salaires", montant, { libelle: MOTS.salaire });
          continue;
        }
        const fournisseur = String(d.fournisseur || "").trim();
        let nom = cle === "frais_bancaires" && m.frais_de ? MOTS.fraisVirement : cat.libelle_en || "";
        if (!nom) {
          nom = cat.libelle || r.libelle || MOTS.depense;
          manque("texte", m, { texte: nom });
        }
        poser("depenses", montant, { libelle: [nom, fournisseur].filter(Boolean).join(", ") });
      } else if (r.cible === "salaire") {
        poser("salaires", montant, { libelle: MOTS.salaire });
      } else if (PHRASES[r.cible]) {
        poser(sens("autres"), montant, { libelle: PHRASES[r.cible][entree ? 0 : 1] });
      } else {
        const texte = String(r.libelle || m.note || "").trim() || MOTS.autre;
        manque("texte", m, { texte });
        poser(sens("autres"), montant, { libelle: texte });
      }
    }
    for (const x of parPartenaire.values()) miennes.push({ ...x, date: m.date, mouvementId: m.id });
    const reste = Math.abs(total) - couvert;
    if (reste > 0) {
      // Un salaire expliqué mais masqué à la personne (sans « salaires.voir ») reste un salaire ; masqué et pas expliqué, rien ne dit ce qu'il est.
      // Un mouvement ignoré est expliqué par sa note.
      if (m.masque && m.statut === "rapproche") poser("salaires", reste, { libelle: MOTS.salaire });
      else if (m.statut === "ignore") {
        const texte = String(m.note || "").trim() || MOTS.autre;
        manque("texte", m, { texte });
        poser(sens("autres"), reste, { libelle: texte });
      } else {
        manque("inexplique", m, { reste: reste / 100 });
        poser(sens("inexplique"), reste, { libelle: MOTS.inexplique });
      }
    }
    // Un virement réparti sur plusieurs lignes le dit sur chacune : la fiduciaire retrouve la somme de son relevé.
    if (miennes.length > 1) for (const l of miennes) l.partie = Math.abs(total) / 100;
    lignes.push(...miennes);
  }

  const somme = (l, champ = "montant") => l.reduce((s, x) => s + (x[champ] || 0), 0);
  const euros = (l) => ({ ...l, montant: l.montant / 100, commission: l.commission === null || l.commission === undefined ? l.commission : l.commission / 100 });
  const sections = SECTIONS.map((s) => {
    const dedans = lignes.filter((l) => l.section === s.cle);
    if (!dedans.length) return null;
    const section = { ...s, total: somme(dedans) / 100, commission: s.partenaires && !dedans.some((l) => l.commission === null) ? somme(dedans, "commission") / 100 : null };
    if (s.partenaires) {
      const groupes = new Map();
      for (const l of dedans) {
        const id = l.partenaire.id || "";
        if (!groupes.has(id)) groupes.set(id, { nom: l.partenaire.nom || MOTS.sansPartenaire, adresse: l.partenaire.adresse || "", lignes: [] });
        groupes.get(id).lignes.push(l);
      }
      section.groupes = [...groupes.values()].sort((a, b) => a.nom.localeCompare(b.nom, "en")).map((g) => ({ ...g, sousTotal: g.lignes.length > 1 ? somme(g.lignes) / 100 : null, lignes: g.lignes.map(euros) }));
    } else {
      // Les dépenses, les plus grosses d'abord (les frais bancaires se suivent à la fin) ; le reste dans l'ordre du compte.
      section.lignes = (s.cle === "depenses" ? [...dedans].sort((a, b) => b.montant - a.montant) : dedans).map(euros);
    }
    return section;
  }).filter(Boolean);

  const total = (sens) => somme(lignes.filter((l) => SECTIONS.find((s) => s.cle === l.section).sens === sens));
  const entrees = total(1);
  const sorties = total(-1);
  const debut = imp ? c2(imp.solde_debut) : 0;
  const fin = imp ? c2(imp.solde_fin) : 0;
  const ecart = fin - (debut + entrees - sorties);
  if (ecart) manques.unshift({ type: "ecart", mouvement: null, montant: ecart / 100 });
  return {
    sections,
    soldeDebut: debut / 100,
    entrees: entrees / 100,
    sorties: sorties / 100,
    soldeFin: fin / 100,
    commissions: lignes.some((l) => l.commission === null) ? null : somme(lignes, "commission") / 100,
    mouvements: new Set(lignes.map((l) => l.mouvementId)).size,
    manques,
    // Définitif : chaque baht est expliqué, nommé, avec sa commission, et le document retombe sur le solde de la banque. Sinon c'est un brouillon.
    definitif: !ecart && !manques.some((x) => BLOQUANTS.includes(x.type)),
  };
}
