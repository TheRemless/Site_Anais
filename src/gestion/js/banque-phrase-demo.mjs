// Banque, « Dites-le en une phrase » en démonstration (02.12.2026) : des règles simples tiennent lieu de l'IA pour que l'écran se montre
// sans serveur. En ligne, la fonction « banque » (action « traduire ») fait le même travail par l'IA et rend la même forme. Rien n'est
// écrit : la proposition se valide par la personne.
// Forme rendue : { nature, parts: [{ cible, cible_id, montant, libelle }], correction: { net_id, reservation_id, entite_id, avant, apres } | null,
//   resume, comprise: bool }.
const sansAccents = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const nombres = (t) => [...String(t).matchAll(/\d+(?:[ '’.,]\d{3})*(?:[.,]\d{1,2})?/g)].map((x) => Number(x[0].replace(/[ '’]/g, "").replace(/,(\d{1,2})$/, ".$1").replace(/,/g, "")));

export function phraseDemo(texte, m, data) {
  const t = sansAccents(texte);
  const montant = Math.abs(Number(m.montant));
  const dossiers = data.dossiers || [];
  const partenaires = data.partenaires || [];
  const resa = data.reservations || [];
  const nets = data.reservations_nets || [];
  const dossier = dossiers.find((d) => d.ref && t.includes(sansAccents(d.ref)));
  const partenaire = partenaires.find((p) => p.nom && t.includes(sansAccents(p.nom))) || partenaires.find((p) => p.nom && sansAccents(m.description).includes(sansAccents(p.nom).toUpperCase().toLowerCase()));
  const chiffres = nombres(texte).filter((n) => n > 0);
  const nature =
    /commission/.test(t) ? "commission"
    : /salaire|paie/.test(t) ? "salaire"
    : /rembours/.test(t) && m.montant > 0 ? "rembourse_recu"
    : /rembours/.test(t) ? "rembourse_client"
    : /fiduciaire|comptable/.test(t) ? "fiduciaire"
    : /frais/.test(t) ? "frais"
    : /transfert|entre (mes|nos) comptes/.test(t) ? "transfert"
    : /apport/.test(t) ? "apport"
    : /retrait/.test(t) ? "retrait"
    : /paiement|acompte|solde/.test(t) && m.montant > 0 ? "paiement"
    : null;
  if (!nature) return { comprise: false, resume: "", parts: [], correction: null };
  const base = { comprise: true, nature, correction: null };
  if (nature === "commission" || nature === "rembourse_recu") {
    // Le service : dans le dossier cité, chez le partenaire cité ou reconnu dans le libellé du relevé.
    const services = resa.filter((r) => r.statut !== "annule" && (!dossier || r.dossier_id === dossier.id) && (!partenaire || r.partenaire_id === partenaire.id));
    const avec = services.map((r) => ({ r, n: nets.find((x) => x.reservation_id === r.id) })).filter((x) => x.n);
    // La commission dite (« elle était de 225 », « la commission est de 225 ») corrige celle du dossier.
    const dite = /(?:etait|est|vaut|fait|de)\s+(?:en realite\s+)?(?:de\s+)?(\d[\d '’.,]*)/.exec(t);
    const vraie = dite ? nombres(dite[1])[0] : null;
    // La prestation citée dans la phrase (« Koh Rok ») passe devant, puis la commission la plus proche du montant dit.
    const cite = (r) => sansAccents(r.libelle).split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && t.includes(w)).length;
    const choisi = avec.sort((a, b) => cite(b.r) - cite(a.r) || Math.abs((a.n.commission_prevue ?? 0) - (vraie ?? montant)) - Math.abs((b.n.commission_prevue ?? 0) - (vraie ?? montant)))[0];
    if (!choisi) return { ...base, comprise: false, resume: "", parts: [] };
    const nomP = ((partenaires.find((p) => p.id === choisi.r.partenaire_id) || {}).nom) || "";
    const ref = ((dossiers.find((d) => d.id === choisi.r.dossier_id) || {}).ref) || "";
    if (nature === "commission" && vraie && vraie !== Number(choisi.n.commission_prevue ?? NaN)) base.correction = { net_id: choisi.n.id, reservation_id: choisi.r.id, entite_id: choisi.r.entite_id, avant: choisi.n.commission_prevue ?? null, apres: vraie };
    return {
      ...base,
      parts: [{ cible: nature, cible_id: choisi.n.id, montant, libelle: [nomP, ref, choisi.r.libelle].filter(Boolean).join(" · ") }],
      resume: { fiche: [nomP, ref, choisi.r.libelle].filter(Boolean).join(" · ") },
    };
  }
  if (nature === "frais") return { ...base, parts: [{ cible: "depense", categorie: "frais_bancaires", montant, libelle: "" }], resume: {} };
  if (nature === "fiduciaire") return { ...base, parts: [{ cible: "depense", categorie: "honoraires_fiduciaire", montant, libelle: "" }], resume: {} };
  return { ...base, parts: [{ cible: nature, cible_id: null, montant: chiffres.includes(montant) || !chiffres.length ? montant : montant, libelle: "" }], resume: {} };
}
