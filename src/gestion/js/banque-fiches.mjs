// Banque, expliquer à la main (02.12.2026) : les fiches qu'un mouvement peut régler, cherchées dans toutes les entreprises de l'organisation
// que la personne voit (décision du 01.12.2026 : un compte ouvert sous une entreprise reçoit les commissions d'une autre), et les refus de la
// base rendus en mots. Fonctions pures, sans écran : testées par tests/gestion-banque-expliquer.test.js.
import { N_ } from "./i18n.mjs";

const nombre = (x) => (x === null || x === undefined || x === "" ? null : Number(x));
const c2 = (x) => Math.round(Number(x) * 100);
const sansAccents = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

// Un numéro (compte, carte, chèque, IBAN) ne s'affiche jamais en entier : même règle que le masque du prompt de l'IA
// (supabase/functions/banque/rapprocher.js, relectures R407-06 et R409-09), reprise ici pour l'écran (défaut du 02.12.2026 : la fenêtre
// « Expliquer » montrait le libellé brut du relevé). Suites de 7 chiffres ou plus, numéros à tirets de 6 chiffres ou plus, carte en
// quatre groupes de quatre ; restent les 4 derniers chiffres d'un long numéro, les 2 derniers d'un court. Une date AAAA-MM-JJ ou
// JJ-MM-AAAA et un montant à groupes de trois chiffres restent.
const chiffresDe = (x) => String(x).replace(/\D/g, "");
const finMasquee = (x) => {
  const c = chiffresDe(x);
  return `…${c.slice(c.length >= 10 ? -4 : -2)}`;
};
export const masquerNumeros = (texte) =>
  String(texte ?? "")
    .replace(/\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?\b/g, finMasquee)
    .replace(/\b\d{4}(?: \d{4}){3}\b/g, finMasquee)
    .replace(/\d+(?:-\d+)*/g, (x) => {
      if (/^\d{4}-\d{2}-\d{2}$/.test(x) || /^\d{2}-\d{2}-\d{4}$/.test(x)) return x;
      const c = chiffresDe(x);
      return (x.includes("-") ? c.length >= 6 : c.length >= 7) ? finMasquee(x) : x;
    });

// Jusqu'où une fiche se rapproche, comme banque_valider_ligne (migration 217) : un net ou une commission réglés en partie vont jusqu'au prévu
// (250 notés payés sur 600 : la sortie du solde de 350 se rapproche) ; réglés au-dessus du prévu, jusqu'au réglé ; une commission soldée
// (commission_recue_le), jusqu'au reçu. Nul si rien n'est noté.
// Les montants (centièmes) qui désignent la fiche, pour le tri de la liste : réglée en partie, ce qui reste à rapprocher du montant noté, ou
// le solde ; sinon ce qui reste. Même règle que montantsReconnus de la fonction « banque » (rapprocher.js).
function reconnus(cible, n, attenduC, resteC) {
  const regle = c2(nombre(cible === "net" ? n.net_paye : n.commission_recue) || 0);
  const prevu = c2(nombre(cible === "net" ? n.net_prevu : n.commission_prevue) || 0);
  const enPartie = cible !== "service" && regle > 0 && regle < prevu && attenduC === prevu;
  const deja = prevu - resteC;
  // Le solde déjà rapproché avant le versement noté (net 600, 400 notés, 200 rapprochés) : ce qui reste libre désigne aussi la fiche.
  return enPartie && deja < regle ? [regle - deja, prevu - regle, ...(deja > 0 && deja === prevu - regle ? [resteC] : [])] : [resteC];
}
const leplus = (a, b) => (a === null ? b : b === null ? a : Math.max(a, b));
export function attenduFiche(cible, n) {
  if (!n) return null;
  if (cible === "net") return leplus(nombre(n.net_paye), nombre(n.net_prevu));
  if (cible !== "commission") return null;
  const recu = nombre(n.commission_recue);
  return n.commission_recue_le && recu !== null ? recu : leplus(recu, nombre(n.commission_prevue));
}

// Les entreprises de l'organisation du compte.
export const entitesOrganisation = (brut, organisationId) => new Set(((brut && brut.entites) || []).filter((e) => e.organisation_id === organisationId).map((e) => e.id));

// Le rang d'une fiche : le montant exact d'abord, puis l'écart relatif de montant (10 % pèsent comme 3 jours) ajouté à l'écart de dates.
const score = (ecart, vise, jours) => (ecart === 0 ? 0 : 1e6) + (vise ? (ecart / vise) * 30 : 0) + Math.min(jours, 999);

// Commissions (cible « commission », entrée) ou nets payés aux partenaires (cible « net », sortie) qu'un mouvement peut régler.
// Rend [{ id (reservations_nets.id), entite_id, reservation_id, dossier_id, ref, client, partenaire, libelle, date, attendu, prevue, recue,
//   deja (validé sur cette fiche, tous relevés confondus), reste }], les plus proches du montant puis de la date d'abord. `recherche` filtre sur le
// partenaire, le dossier, le client, la prestation ou le montant.
// `manquantes` : les services sans commission notée sont aussi rendus (attendu nul), pour la noter depuis la Banque ; cible « service » : tous
// les services, montant attendu = prix de vente (un remboursement de prestation).
// Devises (défaut vu le 02.12.2026 : des paiements en CHF de ztp proposés et affichés « THB » sur un compte en THB) : chaque fiche porte
// la devise de son entreprise (`deviseDe(entite_id)`) ; une fiche d'une autre devise que le compte (`devise`) n'est rendue que si
// `autresDevises`, marquée `autreDevise` : l'écran la montre sans permettre de la choisir (la base compare les montants sans conversion).
// Compte sans devise : on ne peut pas juger, tout passe. Fiche sans devise connue : comptée comme une autre devise (jamais en silence).
const memeDevise = (fiche, compte) => !compte || (!!fiche && String(fiche).toUpperCase() === String(compte).toUpperCase());
export function fichesCandidates(brut, { cible, entites, montant, date, recherche = "", deja = new Map(), annules = new Set(), manquantes = false, devise = "", deviseDe = () => "", autresDevises = false, limite = 40 }) {
  const b = brut || {};
  const resa = new Map((b.reservations || []).map((r) => [r.id, r]));
  const dossiers = new Map((b.dossiers || []).map((d) => [d.id, d]));
  const clients = new Map((b.clients || []).map((c) => [c.id, c]));
  const partenaires = new Map((b.partenaires || []).map((p) => [p.id, p]));
  const cible_ = cible === "net" ? "net" : cible === "service" ? "service" : "commission";
  const mots = sansAccents(recherche).split(/\s+/).filter(Boolean);
  const vise = c2(Math.abs(Number(montant) || 0));
  const jour = (iso) => (iso ? Date.parse(`${String(iso).slice(0, 10)}T00:00:00Z`) / 86400000 : null);
  const jMvt = jour(date);
  const out = [];
  // Un service qui n'a pas encore de ligne privée (aucune commission jamais notée) se propose aussi : son identifiant provisoire est celui
  // de la réservation, la ligne naît quand la commission est notée.
  const nets = b.reservations_nets || [];
  const avecNet = manquantes ? new Set(nets.map((n) => n.reservation_id)) : null;
  const sansNet = manquantes ? (b.reservations || []).filter((r) => !avecNet.has(r.id)).map((r) => ({ id: `service:${r.id}`, entite_id: r.entite_id, reservation_id: r.id })) : [];
  for (const n of [...nets, ...sansNet]) {
    if (entites && !entites.has(n.entite_id)) continue;
    const r = resa.get(n.reservation_id);
    if (!r) continue;
    // Un dossier annulé ne reçoit plus de commission (relecture indépendante de la PR 424).
    const dossier = dossiers.get(r.dossier_id);
    // Un remboursement vient souvent d'un service annulé : celui-là reste proposé, et dit annulé.
    const annule = r.statut === "annule" || annules.has(r.dossier_id) || !!(dossier && dossier.annule);
    if (annule && cible_ !== "service") continue;
    const attendu = cible_ === "service" ? nombre(r.montant_vente) : attenduFiche(cible_, n);
    if (attendu === null && !manquantes && cible_ !== "service") continue;
    // Une commission ne manque que sur un service payé sur place : payé chez nous, le partenaire n'en reverse pas.
    if (attendu === null && cible_ === "commission" && !r.paye_sur_place) continue;
    const d = dossiers.get(r.dossier_id) || {};
    const c = clients.get(d.client_id);
    const fiche = {
      id: n.id,
      entite_id: n.entite_id,
      reservation_id: r.id,
      dossier_id: r.dossier_id,
      ref: d.ref || "",
      client: c ? [c.prenom, c.nom].filter(Boolean).join(" ") : "",
      partenaire: (partenaires.get(r.partenaire_id) || {}).nom || "",
      libelle: r.libelle || "",
      date: r.date_service || null,
      attendu,
      exact: false,
      annule,
      soldee: cible_ === "commission" && !!n.commission_recue_le,
      prevue: cible_ === "commission" ? nombre(n.commission_prevue) : nombre(n.net_prevu),
      recue: cible_ === "commission" ? nombre(n.commission_recue) : nombre(n.net_paye),
      deja: (deja.get(`${cible_}:${n.id}`) || 0) / 100,
      devise: deviseDe(n.entite_id) || "",
    };
    fiche.autreDevise = !memeDevise(fiche.devise, devise);
    if (fiche.autreDevise && !autresDevises) continue;
    fiche.reste = attendu === null ? null : Math.max(0, c2(attendu) - c2(fiche.deja)) / 100;
    if (mots.length) {
      const texte = sansAccents([fiche.ref, fiche.client, fiche.partenaire, fiche.libelle, String(attendu), String(attendu).replace(".", ",")].join(" "));
      if (!mots.every((m) => texte.includes(m))) continue;
    }
    const ecart = attendu === null ? vise : Math.min(...reconnus(cible_, n, c2(attendu), c2(fiche.reste)).map((x) => Math.abs(x - vise)));
    fiche.exact = attendu !== null && ecart === 0;
    const jours = jMvt !== null && fiche.date ? Math.abs(jour(fiche.date) - jMvt) : 365;
    // Un service sans commission notée n'est proposé que s'il est proche du mouvement (45 jours) : la liste reste courte.
    if (attendu === null && cible_ === "commission" && jours > 45) continue;
    out.push({ fiche, rang: score(ecart, vise, jours) + (fiche.autreDevise ? 1e7 : 0) });
  }
  return out.sort((a, b) => a.rang - b.rang).slice(0, limite).map((x) => x.fiche);
}

// Paiements de clients (cible « paiement ») qu'un dépôt peut régler, lus par entreprise autour de la date (paiementsPeriode du magasin).
// Un paiement reçu dans une autre devise que celle du dossier garde son montant d'origine (origine_montant, origine_devise) : montré à côté.
export function paiementsCandidats(brut, paiements, { montant, date, recherche = "", deja = new Map(), devise = "", deviseDe = () => "", autresDevises = false, limite = 40 }) {
  const b = brut || {};
  const dossiers = new Map((b.dossiers || []).map((d) => [d.id, d]));
  const clients = new Map((b.clients || []).map((c) => [c.id, c]));
  const mots = sansAccents(recherche).split(/\s+/).filter(Boolean);
  const vise = c2(Math.abs(Number(montant) || 0));
  const jour = (iso) => (iso ? Date.parse(`${String(iso).slice(0, 10)}T00:00:00Z`) / 86400000 : null);
  const jMvt = jour(date);
  return (paiements || [])
    .filter((p) => Number(p.montant) > 0)
    .map((p) => {
      const d = dossiers.get(p.dossier_id) || {};
      const c = clients.get(d.client_id);
      const dejaP = (deja.get(`paiement:${p.id}`) || 0) / 100;
      // La devise d'un paiement est celle de son dossier (la facture), sinon celle de l'entreprise.
      const dev = d.devise || deviseDe(p.entite_id) || "";
      const origine = p.origine_montant && p.origine_devise ? { montant: Number(p.origine_montant), devise: p.origine_devise } : null;
      return { id: p.id, entite_id: p.entite_id, dossier_id: p.dossier_id, ref: d.ref || "", client: c ? [c.prenom, c.nom].filter(Boolean).join(" ") : "", date: p.date, montant: Number(p.montant), moyen: p.moyen || "", deja: dejaP, reste: Math.max(0, c2(p.montant) - c2(dejaP)) / 100, devise: dev, origine, autreDevise: !memeDevise(dev, devise) };
    })
    .filter((p) => autresDevises || !p.autreDevise)
    .filter((p) => !mots.length || mots.every((m) => sansAccents([p.ref, p.client, String(p.montant), String(p.montant).replace(".", ",")].join(" ")).includes(m)))
    .map((p) => ({ ...p, exact: c2(p.deja ? p.reste : p.montant) === vise }))
    .map((p) => ({ p, rang: score(Math.abs(c2(p.deja ? p.reste : p.montant) - vise), vise, jMvt !== null && p.date ? Math.abs(jour(p.date) - jMvt) : 365) + (p.autreDevise ? 1e7 : 0) }))
    .sort((a, b) => a.rang - b.rang)
    .slice(0, limite)
    .map((x) => x.p);
}

// Les sortes qui exigent une fiche (contrainte banque_rapprochements_check, migration 205).
export const AVEC_FICHE = ["paiement", "net", "commission", "rembourse_recu", "rembourse_client"];
export const MANQUE_FICHE = {
  paiement: N_("Choisissez le paiement que ce dépôt règle."),
  commission: N_("Choisissez la commission que ce virement règle."),
  net: N_("Choisissez le service dont ce virement paie le net."),
  rembourse_recu: N_("Choisissez le service que le partenaire rembourse."),
  rembourse_client: N_("Choisissez le remboursement enregistré dans le dossier du client."),
  service: N_("Choisissez le service que ce mouvement concerne."),
};

// Un refus de la base, en mots. Les refus écrits pour l'écran (REFUS_BASE de la vue) passent tels quels ; une erreur technique de Postgres
// (contrainte, relation, clé en double) n'arrive jamais brute à l'écran (défaut du 02.12.2026).
const TECHNIQUE = /violates|constraint|relation "|duplicate key|null value in column|invalid input syntax|permission denied|column .* does not exist|function .* does not exist/i;
export function refusLisible(message) {
  const m = String(message || "");
  if (/banque_rapprochements_check/.test(m)) return N_("Cette sorte d'explication demande de choisir la fiche qu'elle règle.");
  if (/banque_rapprochements_unique/.test(m)) return N_("Cette fiche est déjà liée à ce mouvement.");
  // Deux gestes au même instant sur les mêmes fiches (verrous de la migration 217) : la base en annule un, entier.
  if (/deadlock detected|lock timeout|could not serialize/i.test(m)) return N_("Quelqu'un d'autre modifie la même fiche au même instant : rien n'a été enregistré, recommencez.");
  if (/failed to fetch|networkerror|load failed|timed? ?out|aborted/i.test(m)) return N_("La connexion a coupé : vérifiez le réseau, puis réessayez.");
  if (/permission denied/i.test(m)) return N_("Vos droits ne permettent pas ce geste.");
  if (TECHNIQUE.test(m)) return N_("La base a refusé l'enregistrement : rien n'a été changé. Rechargez l'écran et réessayez.");
  return m;
}
