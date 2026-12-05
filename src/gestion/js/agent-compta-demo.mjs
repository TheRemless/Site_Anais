// Démonstration de l'Assistant comptable (03.12.2026). Rien ne part chez Anthropic. Les VRAIS outils (agent-compta-lecture.mjs, les mêmes
// que la fonction « agent ») tournent sur ce que les écrans de la démo lisent, avec ses droits ; un agent simulé lit la question en quelques
// mots (le mois, l'entreprise, le partenaire, la référence), appelle un outil puis met son résultat en phrases, en français ou en anglais.
// Il n'additionne rien : chaque chiffre vient du résultat. Il ne modifie rien ; noter de l'argent passe par une carte (agent-argent-demo.mjs).
import { OUTILS_COMPTA, executerCompta, aUnAccesCompta } from "./agent-compta-lecture.mjs";
import { langueActive, moisLong, localeActive } from "./i18n.mjs";

// ---- La source : les lignes que les écrans lisent -----------------------------------------------------------------------------------------
// `store` : le magasin de démonstration ; `permissions(id)`, `voitTout(id)`, `banque(id)` : ses droits ; `options` : celles de l'agence.
export async function sourceComptaDemo({ store, data, organisation, permissions, voitTout, banque, options }) {
  if (!organisation) return null;
  const lues = await store.charger();
  const entites = () => lues.entites.filter((e) => e.organisation_id === organisation);
  const de = (table, e) => structuredClone((lues[table] || []).filter((r) => r.entite_id === e));
  const source = {
    permis: true,
    organisation,
    entreprises: async () => entites().map((e) => ({ id: e.id, slug: e.slug, nom: e.nom, publie_site: e.publie_site, reglages: structuredClone(data.reglages[e.id] || {}), permissions: permissions(e.id), voit_tout: voitTout(e.id), banque: banque(e.id) })),
    options: async () => options,
    reservations: async (e) => de("reservations", e),
    nets: async (e) => de("reservations_nets", e),
    dossiers: async (e) => de("dossiers", e),
    clients: async (_e, ids) => structuredClone(lues.clients.filter((c) => ids.includes(c.id))),
    partenaires: async (e) => de("partenaires", e),
    sortisBanque: async (e) => store.banqueNetsSortis(e),
    sortiesEnAttente: async (e) => (typeof store.netsSortiesEnAttente === "function" ? store.netsSortiesEnAttente(e) : null),
    faits: async (entiteId, debut, fin, jour) => store.analyseFaits({ entiteId, debut, fin, jour }),
    aPreparer: async () => store.fiduciaireAPreparer(),
    factures: async (e) => {
      const l = await store.fiduciaireListe();
      return l === null ? null : l.filter((f) => f.entite_id === e);
    },
    releveLignes: async (e, mois) => store.releveLignes(e, mois),
    releveVersions: async (e, mois) => store.relevesListe(e, mois),
    calcul: async (id) => store.fiduciaireCalcul(id),
    journal: async (entiteId, cibles, limite) => (await store.journal({ entiteId, limite: 500 })).filter((l) => cibles.includes(l.cible)).slice(0, limite),
    comptes: async () => (await store.banqueComptes()).filter((c) => c.organisation_id === organisation),
    devisesCachees: async () => (typeof store.banqueDevisesCachees === "function" ? (await store.banqueDevisesCachees(organisation)) : null),
    contreparties: async () => (typeof store.banqueContreparties === "function" ? store.banqueContreparties(organisation) : []),
    disparues: async () => (typeof store.banquePartsDisparues === "function" ? store.banquePartsDisparues(organisation) : []),
    imports: async (compteId) => structuredClone((data.banque_imports || []).filter((i) => i.compte_id === compteId && i.statut === "garde")),
    partsFiches: async () => structuredClone((data.banque_rapprochements || []).filter((r) => r.organisation_id === organisation && r.statut === "valide" && r.cible_id)),
    // La démonstration ne garde pas les réponses (migration 261) : comme une base sans la table.
    reponses: async (ids) => (typeof store.comptaReponses === "function" ? store.comptaReponses(ids) : null),
    banqueMois: async (compteId, periode) => store.banqueMois(compteId, periode),
    // Comme à l'écran, les paiements et les documents d'un dossier se lisent en l'ouvrant : la liste des dossiers ne les porte pas.
    paiementsDossiers: async (_e, ids) => (await Promise.all(ids.map((id) => store.dossierComplet(id)))).flatMap((x) => structuredClone((x && x.paiements) || [])),
    documents: async (_e, ids) => (await Promise.all(ids.map((id) => store.dossierComplet(id)))).flatMap((x) => structuredClone((x && x.documents) || [])).map((x) => ({ ...x, numero: (x.contenu || {}).numero || "" })),
    paie: async (e) => {
      const [employes, fiches] = await Promise.all([store.paieEmployes(e), store.paieFiches(e)]);
      return employes && fiches ? { employes, fiches } : null;
    },
    paiements: async (entiteId, du, au) => store.paiementsPeriode({ entiteId, du, au }),
  };
  const [liste, opts] = [await source.entreprises(), await source.options()];
  return aUnAccesCompta(liste, opts) ? source : null;
}

// ---- Lire la question ------------------------------------------------------------------------------------------------------------------------
const plat = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[’‘]/g, "'");
const MOIS = ["janvier|january", "fevrier|february", "mars|march", "avril|april", "mai|may", "juin|june", "juillet|july", "aout|august", "septembre|september", "octobre|october", "novembre|november", "decembre|december"];
const decale = (mois, n) => {
  const d = new Date(`${mois}-01T12:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 7);
};
export function moisDemande(texte, aujourdhui) {
  const t = plat(texte);
  const iso = /\b(20\d{2}-(?:0[1-9]|1[0-2]))\b/.exec(t);
  if (iso) return iso[1];
  const courant = aujourdhui.slice(0, 7);
  if (/mois dernier|mois passe|last month/.test(t)) return decale(courant, -1);
  if (/ce mois|this month/.test(t)) return courant;
  // « may » seul se confond avec le verbe : en anglais il faut « in may » ou « may 2026 ».
  const i = MOIS.findIndex((m) => new RegExp(`\\b(${m === "mai|may" ? "mai|in may|for may|may 20\\d\\d" : m})\\b`).test(t));
  if (i < 0) return "";
  const annee = Number(aujourdhui.slice(0, 4)) - (i + 1 > Number(aujourdhui.slice(5, 7)) ? 1 : 0);
  return `${annee}-${String(i + 1).padStart(2, "0")}`;
}
export function entreeComptaDemo(texte, aujourdhui, { entreprises = [], partenaires = [] } = {}) {
  const t = plat(texte);
  // La boîte WhatsApp et les vouchers ont leurs propres réponses.
  if (/conversation|whatsapp|message|voucher|ecrit|wrote/.test(t)) return null;
  const mois = moisDemande(texte, aujourdhui);
  const e = entreprises.find((x) => plat(x.nom).split(/\s+/).some((m) => m.length >= 4 && new RegExp(`\\b${m}\\b`).test(t)) || new RegExp(`\\b${x.slug}\\b`).test(t));
  const entreprise = e ? e.nom : "";
  const partenaire = (partenaires.find((p) => p && plat(p).length >= 4 && t.includes(plat(p))) || "");
  const numero = (/\b(com|cn)-\d{4}-\d+\b/.exec(t) || [])[0];
  const ref = (/\b(?:inv-)?20\d{2}-\d{3,5}\b/.exec(t) || [])[0];
  // « Est-ce que je peux payer Rose ? » : le nom tel qu'écrit, même s'il ne désigne aucun partenaire (la réponse le dira).
  const payer = /(?:peux|peut|puis|can)[ -](?:je|on|i|we)?\s*(?:payer|pay) +(?:le |la |les |the )?([\p{L}][\p{L} '-]{1,40}?)\s*\??$/u.exec(t);
  if (payer) return { nom: "compta_dus", entree: { vue: "nets", mois: "", partenaire: payer[1].trim(), client: "", entreprise } };
  const client = /(?:est-ce que |did |have )?(?:les |mme |m\. |monsieur |madame |the )([\p{L}][\p{L}'-]{2,30})s? (?:ont|a|ont-ils|have|has)[ -](?:ils )?(?:paye|paid)/u.exec(t);
  if (client) return { nom: "compta_dus", entree: { vue: "clients", mois: "", partenaire: "", client: client[1], entreprise } };
  if (/c'est bon (pour|en)|tout est bon|is (it|everything) ok|are we good|all good/.test(t)) return { nom: "compta_a_boucler", entree: { mois, entreprise } };
  if (/(gagne|earn|made).*(cette annee|this year)/.test(t)) return { nom: "compta_mois", entree: { mois: aujourdhui.slice(0, 4), entreprise } };
  // « C'est une commission de … », « crée les commissions » : on regarde d'abord ce qui est noté sans mouvement. Rien n'est écrit.
  if (/(cree|creer|ajoute|enregistre|note)r? (les|la|une|des) commissions?|c'est une commission|une commission du partenaire|create (the )?commissions?|it'?s a commission/.test(t)) return { nom: "compta_a_boucler", entree: { mois: mois || "", entreprise } };
  if (numero || (ref && /pourquoi|why|detail|calcul|montant|amount|commission|qui a|who changed|change/.test(t))) return { nom: "compta_detail", entree: { recherche: (numero || ref).toUpperCase(), entreprise: "" } };
  if (/pourquoi (ce|cette|le|la) |why (is|this|the) |qui a (change|modifie)|who (changed|edited)/.test(t) && partenaire) return { nom: "compta_detail", entree: { recherche: partenaire, entreprise } };
  if (/fiduciaire|comptable|accountant|fiduciary|releves? (par|des) partenaire|partner statement|a facturer|to invoice/.test(t)) return { nom: "compta_fiduciaire", entree: { mois, entreprise } };
  if (/boucl|clotur|cloture|manque|close|closing|missing|left to do|reste a faire/.test(t)) return { nom: "compta_a_boucler", entree: { mois, entreprise } };
  const commissions = /commission/.test(t);
  const nets = /on doit|nous devons|a payer|do we owe|we owe|payable|\bnets?\b/.test(t) && !/qui nous doit|owes us/.test(t);
  const clients = /client|customer/.test(t);
  if (/nous doit|on nous doit|nous doivent|owes? us|owed to us|a encaisser|to collect|on doit|nous devons|do we owe|we owe|a recevoir|to receive|reste du|outstanding|impaye|unpaid/.test(t)) {
    const vue = /qui nous doit|who owes us/.test(t) && !commissions && !clients ? "" : commissions ? "commissions" : nets ? "nets" : clients ? "clients" : "";
    return { nom: "compta_dus", entree: { vue, mois, partenaire, client: "", entreprise } };
  }
  const point = /ou en (est|sommes)|bilan|where (do|are) we|depense|expense|chiffre d'affaires|revenue|sales|a-t-on encaisse|combien.*(recu|gagne|depense|vendu|encaisse)|how much.*(receive|earn|spend|spent|sold|collect|make)/.test(t);
  const duMois = !!mois && /point|resume|comment|summary|overview|how (is|was|did)|banque|bank/.test(t);
  if (point || duMois) return { nom: "compta_mois", entree: { mois, entreprise } };
  return null;
}
export const questionCompta = (texte, aujourdhui) => !!entreeComptaDemo(texte, aujourdhui, {}) || /(pourquoi|why|qui a (change|modifie)|who (changed|edited)).*(montant|commission|net|facture|prix|amount|invoice|price)/.test(plat(texte));

// ---- La réponse -----------------------------------------------------------------------------------------------------------------------------
const en = () => langueActive() === "en";
const L = (fr, an) => (en() ? an : fr);
const m = (n, devise = "") => `${new Intl.NumberFormat(localeActive(), { maximumFractionDigits: 2 }).format(Number(n) || 0)}${devise ? ` ${devise}` : ""}`.replace(/[  ]/g, " ");
const nomMois = (mois) => `${moisLong(`${mois}-01`)} ${mois.slice(0, 4)}`;
const jj = (iso) => (iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : "");
const pluriel = (n, un, plusieurs) => `${n} ${n > 1 ? plusieurs : un}`;
const LECTURE_SEULE = () => L("Rien n'est enregistré sans votre clic : dites-moi ce qui est payé ou reçu, je prépare la carte.", "Nothing is saved without your click: tell me what was paid or received and I prepare the card.");

// `pourNous` : la question « qui nous doit » ne parle pas de ce qu'on doit.
function phraseDus(r, { pourNous = false } = {}) {
  if (r.etat === "introuvable") return L(`Aucun ${r.erreur === "partenaire_inconnu" ? "partenaire" : "client"} visible ne porte ce nom : je ne peux pas dire ce qui est dû.${r.proches && r.proches.length ? ` Vouliez-vous dire ${r.proches.join(" ou ")} ?` : " Lequel est-ce ?"}`, `No visible ${r.erreur === "partenaire_inconnu" ? "partner" : "client"} has that name, so I cannot say what is due.${r.proches && r.proches.length ? ` Did you mean ${r.proches.join(" or ")}?` : " Which one is it?"}`);
  if (r.etat === "pas_verifiable" && r.pourquoi) return L(`Je ne peux pas le vérifier : ${r.pourquoi}.`, "I cannot check this with your access.");
  if (r.dossiers) return [L(r.dossiers.some((x) => x.reste_du_client > 0) ? "**Non, pas tout.**" : "**Oui, tout est réglé** d'après les versements notés.", r.dossiers.some((x) => x.reste_du_client > 0) ? "**Not in full.**" : "**Yes, paid in full** according to the recorded payments."), ...r.dossiers.slice(0, 4).map((x) => `- ${x.client}, ${x.dossier} : ${L("reçu", "received")} ${m(x.paye_par_le_client, x.devise)}, ${L("reste", "left")} ${m(x.reste_du_client, x.devise)}${x.versements.length ? ` (${x.versements.map((v) => `${jj(v.date)} ${m(v.montant)}`).join(", ")})` : ""} ${x.lien}`)].join("\n");
  const out = [];
  const dep = r.a_departager_avant_de_payer;
  if (dep) out.push(L("**Pas encore** : une sortie en banque est déjà rattachée à ces services et attend votre réponse dans « Dû aux partenaires ».", "**Not yet**: a bank payment is already attached to these services and waits for your answer in \u201cOwed to partners\u201d."), ...dep.slice(0, 3).map((x) => `- ${x.partenaire}, ${x.dossier} : ${m(x.net_reste, x.devise)} ${x.lien}`), "");
  const v = r.a_verifier_avant_de_payer;
  if (v && v.etat === "trouve") out.push(L("**Pas encore : vérifiez d'abord ces sorties en banque**, elles ont peut-être déjà payé.", "**Not yet: check these bank payments first**, they may already have paid."), ...v.sorties.slice(0, 3).map((x) => `- ${jj(x.date)}, ${m(x.montant, x.devise)}, ${x.qui || x.compte} ${x.lien}`), "");
  else if (v) out.push(L("**La banque n'a pas pu être vérifiée** : je ne conseille pas de payer avant.", "**The bank could not be checked**: I would not pay before it is."), v.releves_non_importes ? `- ${L("Relevés pas importés", "Statements not imported")} : ${v.releves_non_importes.slice(0, 3).map((x) => `${x.compte} ${x.mois}`).join(", ")}` : "", "");
  if (r.etat === "plusieurs") out.push(L(`Plusieurs partenaires répondent à ce nom : ${r.partenaires_trouves.join(", ")}. Lequel ?`, `Several partners match: ${r.partenaires_trouves.join(", ")}. Which one?`), "");
  if ((r.totaux_par_devise || []).length) {
    out.push(L("**En tout**, toutes entreprises, au " + jj(r.au) + (r.mois_des_services ? `, services de ${nomMois(r.mois_des_services)}` : "") + " :", `**In total**, all businesses, as of ${jj(r.au)}${r.mois_des_services ? `, services of ${nomMois(r.mois_des_services)}` : ""}:`));
    for (const t of r.totaux_par_devise) out.push([`- ${t.devise}`, t.clients_nous_doivent !== undefined ? `${L("clients nous doivent", "clients owe us")} ${m(t.clients_nous_doivent, t.devise)}` : "", t.commission_a_recevoir !== undefined ? `${L("commissions à recevoir", "commissions to receive")} ${m(t.commission_a_recevoir, t.devise)}` : "", !pourNous && t.net_a_payer !== undefined ? `${L("nets à payer", "net prices to pay")} ${m(t.net_a_payer, t.devise)}` : ""].filter(Boolean).join(", "));
  }
  for (const b of r.entreprises) {
    const l = [`**${b.entreprise}**`];
    const c = b.clients_nous_doivent;
    if (c && c.lignes.length) l.push(...c.lignes.slice(0, 4).map((x) => `- ${x.client || x.dossier} (${x.dossier}) : ${m(x.reste, x.devise)} ${x.lien}`), c.lignes.length > 4 || c.liste_coupee ? `- ${L("et d'autres", "and more")} : ${c.lien}` : "");
    const k = b.commissions_a_recevoir;
    if (k && (k.commission_total || k.services_sans_commission_notee)) l.push(`${L("Commissions à recevoir", "Commissions to receive")} : ${m(k.commission_total, k.devise)} ${k.lien}`, k.services_sans_commission_notee ? `- ${pluriel(k.services_sans_commission_notee, L("service payé sur place sans commission notée", "service paid on the spot with no commission noted"), L("services payés sur place sans commission notée", "services paid on the spot with no commission noted"))}` : "", ...k.par_partenaire.filter((x) => x.reste).slice(0, 4).map((x) => `- ${x.partenaire} : ${m(x.reste, x.devise)}${x.par_mois ? ` (${x.par_mois.map((y) => `${y.mois} ${m(y.reste)}`).join(", ")})` : ""}`));
    const n = b.nets_a_payer;
    if (!pourNous && n && n.par_partenaire.length) l.push(`${L("Nets à payer", "Net prices to pay")} : ${m(n.net_total_reste, n.devise)} ${n.lien}`, ...n.par_partenaire.slice(0, 4).map((x) => `- ${x.partenaire} : ${m(x.net_reste, x.devise)} (${x.net_par_mois.map((y) => `${y.mois} ${m(y.net_reste)}`).join(", ")})`));
    if (l.length > 1) out.push("", ...l.filter(Boolean));
  }
  if (r.acces_limite) out.push("", L("Votre accès ne montre pas tout : ", "Your access does not show everything: ") + r.acces_limite.map((x) => `${x.entreprise} (${x.non_visible_pour_son_acces.join(", ")})`).join(", ") + ".");
  if (!out.filter(Boolean).length) return r.conseil || L("Rien à signaler avec votre accès.", "Nothing to report with your access.");
  out.push("", pourNous ? L("Les commissions se rattachent au mois du service ; les clients sont comptés à ce jour.", "Commissions belong to the month of the service; clients are counted as of today.") : L("Commissions et nets se rattachent au mois du service ; les clients sont comptés à ce jour.", "Commissions and net prices belong to the month of the service; clients are counted as of today."));
  return out.join("\n");
}
function phraseAnnee(r) {
  const out = [`**${r.annee}**, ${r.periode}.`];
  for (const b of r.entreprises) for (const bloc of b.chiffres) out.push(`- ${b.entreprise} : ${L("revenu", "revenue")} ${bloc.revenu ? m(bloc.revenu.montant, bloc.devise) : "–"}, ${L("marge des services", "service margin")} ${bloc.marge_des_services ? m(bloc.marge_des_services.montant, bloc.devise) : "–"}${bloc.services_a_marge_inconnue && bloc.services_a_marge_inconnue.montant ? ` (${L("marge inconnue sur", "margin unknown on")} ${m(bloc.services_a_marge_inconnue.montant, bloc.devise)} ${L("de ventes", "of sales")})` : ""} ${b.lien}`);
  out.push("", L("Le revenu n'enlève ni les dépenses ni les salaires.", "Revenue does not deduct expenses or salaries."));
  return out.join("\n");
}
function phraseMois(r, { constats = false } = {}) {
  if (r.annee) return phraseAnnee(r);
  const out = [`**${nomMois(r.mois)}**, ${r.periode}, ${L("comparé", "compared")} ${r.comparee_a}.`];
  for (const c of (r.banque || { comptes: [] }).comptes) {
    out.push("", `**${L("Banque", "Bank")}, ${c.compte}** (${c.entreprise}) ${c.lien}`);
    if (!c.releve_importe) out.push(`- ${L("Relevé pas encore importé.", "Statement not imported yet.")}`);
    else {
      out.push(`- ${L("Entrées", "In")} ${m(c.entrees, c.devise)}, ${L("sorties", "out")} ${m(c.sorties, c.devise)}`, `- ${L("À expliquer", "To explain")} : ${pluriel(c.reste_a_expliquer.mouvements, L("mouvement", "transaction"), L("mouvements", "transactions"))}, ${m(c.reste_a_expliquer.montant, c.devise)}`);
      if (c.depenses_par_categorie.length) out.push(`- ${L("Dépenses", "Expenses")} : ${c.depenses_par_categorie.slice(0, 4).map((x) => `${x.categorie} ${m(x.montant, c.devise)}`).join(", ")}`);
    }
  }
  const NOMS = { revenu: L("Revenu", "Revenue"), marge_des_services: L("Marge des services", "Service margin"), ventes: L("Ventes", "Sales"), encaisse_des_clients: L("Encaissé des clients", "Collected from clients"), commission_recue: L("Commissions reçues", "Commissions received"), commission_prevue_des_services: L("Commissions prévues", "Expected commissions"), net_paye: L("Nets payés", "Net prices paid") };
  for (const b of r.entreprises) {
    const l = [`**${b.entreprise}**`];
    for (const bloc of b.chiffres || []) {
      for (const [cle, nom] of Object.entries(NOMS)) {
        const x = bloc[cle];
        if (!x || (!x.montant && !x.periode_comparee)) continue;
        l.push(`- ${nom} : ${m(x.montant, bloc.devise)} (${L("mois d'avant", "month before")} ${m(x.periode_comparee, bloc.devise)})`);
      }
    }
    const k = b.commission_encore_a_recevoir_sur_les_services_du_mois;
    if (k && k.commission_reste) l.push(`- ${L("Commissions encore à recevoir sur les services du mois", "Commissions still to receive on this month's services")} : ${m(k.commission_reste, b.devise)} ${k.lien}`);
    const n = b.net_encore_a_payer_sur_les_services_du_mois;
    if (n && n.net_reste) l.push(`- ${L("Nets encore à payer sur les services du mois", "Net prices still to pay on this month's services")} : ${m(n.net_reste, b.devise)} ${n.lien}`);
    if (l.length > 1) out.push("", ...l);
  }
  if (constats) out.push("", ...phraseConstats(r));
  out.push("", L("Une commission reçue compte à sa date de réception, une commission prévue à la date du service : les deux chiffres peuvent différer.", "A received commission counts on the day it came in, an expected one on the day of the service: the two figures can differ."));
  return out.join("\n");
}
// Les constats d'abord : ce qui est vérifié, supposé, les solutions dans l'ordre, une question.
function phraseConstats(r) {
  const out = [];
  for (const c of (r.constats || []).slice(0, 1)) {
    out.push(`**${c.entreprise}**${c.partenaire ? `, ${c.partenaire}` : ""}${c.dossier ? `, ${c.dossier}` : ""} : ${c.constat}`, `- ${L("Vérifié", "Checked")} : ${c.verifie}`, `- ${L("Supposé", "Assumed")} : ${c.suppose}`);
    for (const s of c.solutions) out.push(`- ${s.rang}. ${s.proposition} ${s.lien || ""}`.trim());
    if (!c.solutions.some((s) => s.lien)) out.push(`- ${c.lien}`);
    out.push("");
  }
  if (out.length) {
    if (r.total_constats > 1) out.push(L(`${r.total_constats - 1} autres constats ensuite.`, `${r.total_constats - 1} more findings after this one.`));
    out.push(L("Je n'ai rien enregistré. Laquelle de ces solutions est la bonne ?", "I have not saved anything. Which of these is right?"), "");
  }
  return out;
}
// `ecrire` : la personne demande de créer ou de rattacher. La réponse dit d'abord que rien ne s'écrit d'ici.
function phraseBoucler(r, { ecrire = false } = {}) {
  if (r.etat === "introuvable") return r.conseil || L("Je ne trouve pas ce mois ou cette entreprise.", "I cannot find that month or business.");
  const mois = nomMois(r.mois);
  const n = r.points_a_regler;
  const trous = [...r.entreprises.flatMap((e) => (e.non_verifiable || []).map((x) => `${e.entreprise}, ${x}`)), ...(r.banque_partielle ? [r.banque_partielle] : [])];
  const tete = r.etat === "a_regler"
    ? L(`**Pas encore** : ${n} point${n > 1 ? "s" : ""} à régler avant de boucler ${mois}.`, `**Not yet**: ${n} item${n > 1 ? "s" : ""} to sort out before closing ${mois}.`)
    : r.etat === "zero_verifie"
      ? L(`**Oui**, rien ne reste à régler pour ${mois} dans ce qui a été vérifié.`, `**Yes**, nothing is left to do for ${mois} in what was checked.`)
      : L(`**Je ne peux pas le confirmer** pour ${mois}${r.mois_termine ? "" : " (le mois n'est pas fini)"}.`, `**I cannot confirm it** for ${mois}${r.mois_termine ? "" : " (the month is not over)"}.`);
  const out = [ecrire ? L("Je n'enregistre rien sans votre clic. Avant d'ajouter une commission, regardez ce qui est déjà noté sans mouvement en banque.", "I save nothing without your click. Before adding a commission, check what is already noted with no bank transaction.") : tete];
  if (!ecrire) {
    if (trous.length) out.push("", L("Non vérifié : ", "Not checked: ") + trous.slice(0, 3).join(" ; ") + ".");
    const points = r.entreprises.flatMap((e) => e.a_regler.map((x) => ({ e: e.entreprise, ...x })));
    if (points.length) out.push("", ...points.slice(0, 3).map((x) => `- ${x.e}, ${x.quoi} : ${x.dit}${x.montants ? `, ${x.montants.map((v) => m(v.montant, v.devise)).join(", ")}` : ""} ${x.lien || ""}`.trim()));
    if (points.length > 3) out.push(L(`Et ${points.length - 3} autres.`, `And ${points.length - 3} more.`));
  }
  const constats = phraseConstats(r);
  if (constats.length) out.push("", ...constats);
  else out.push("", LECTURE_SEULE());
  return out.join("\n").trim();
}
function phraseFiduciaire(r) {
  const out = [];
  for (const b of r.entreprises) {
    out.push(`**${b.entreprise}** (${L(`relevés de ${nomMois(r.mois)} ; à émettre, à ce jour`, `statements of ${nomMois(r.mois)}; to issue, as of today`)})`);
    const a = b.a_emettre;
    const sommes = [...a.factures.map((x) => `${pluriel(x.nombre, L("facture", "invoice"), L("factures", "invoices"))} ${m(x.montant, x.devise)}`), ...a.avoirs.map((x) => `${pluriel(x.nombre, L("avoir", "credit note"), L("avoirs", "credit notes"))} ${m(x.montant, x.devise)}`)];
    out.push(`- ${L("À émettre", "To issue")} : ${sommes.join(", ") || L("rien", "nothing")} ${a.lien}`);
    if (b.a_revoir) out.push(`- ${L("À revoir", "To review")} : ${b.a_revoir.lignes.length}`);
    if (b.factures_pas_encore_envoyees && b.factures_pas_encore_envoyees.totaux.length) out.push(`- ${L("Émises, pas envoyées", "Issued, not sent")} : ${b.factures_pas_encore_envoyees.totaux.map((x) => `${x.nombre}, ${m(x.montant, x.devise)}`).join(" ; ")}`);
    if (b.pas_encore_facturable && b.pas_encore_facturable.par_raison.length) out.push(`- ${L("Pas encore facturable", "Not billable yet")} : ${b.pas_encore_facturable.par_raison.map((x) => `${x.raison.toLowerCase()} (${x.services})`).join(", ")}`);
    for (const x of (b.releves_par_partenaire || { lignes: [] }).lignes.slice(0, 6)) out.push(`- ${L("Relevé", "Statement")} ${x.partenaire} : ${x.etat} ${x.lien}`);
    out.push("");
  }
  if (r.fiduciaire_eteinte && r.fiduciaire_eteinte.length) out.push(L(`Sans fiduciaire : ${r.fiduciaire_eteinte.join(", ")}.`, `No accountant files for: ${r.fiduciaire_eteinte.join(", ")}.`));
  if (!r.entreprises.length) return r.conseil;
  return out.join("\n").trim();
}
function phraseDetail(r) {
  const out = [];
  for (const s of r.services) {
    out.push(`**${s.dossier}**, ${s.client}, ${s.service}${s.date_service ? `, ${jj(s.date_service)}` : ""} (${s.entreprise}) ${s.lien}`);
    out.push(`- ${L("Payé", "Paid")} ${s.paye}`);
    const v = (x) => (x === null || x === undefined ? L("pas noté", "not noted") : m(x, s.devise));
    if (s.commission_prevue !== undefined) out.push(`- ${L("Commission prévue", "Expected commission")} ${v(s.commission_prevue)}, ${L("reçue", "received")} ${v(s.commission_recue)}${s.commission_recue_le ? ` ${L("le", "on")} ${jj(s.commission_recue_le)}` : ""}`);
    if (s.net_prevu !== undefined) out.push(`- ${L("Prix de vente", "Sale price")} ${v(s.prix_de_vente)}, ${L("net prévu", "net price")} ${v(s.net_prevu)}, ${L("payé", "paid")} ${v(s.net_paye)}`);
    if (s.commission_correction) out.push(`- ${L("Corrigée le", "Corrected on")} ${jj(s.commission_correction.le)} : ${v(s.commission_correction.commission_avant)} → ${v(s.commission_correction.commission_apres)}`);
    const c = s.calcul_de_la_facture;
    if (c && c.ce_qui_manque) out.push(`- ${L("Pas encore facturable", "Not billable yet")} : ${c.ce_qui_manque.map((x) => x.toLowerCase()).join(", ")} (${L("déjà facturé", "already invoiced")} ${v(c.deja_facture)})`);
    else if (c) out.push(`- ${L("Revient à l'agence", "Due to the agency")} ${v(c.montant_qui_revient_a_l_agence)}, ${L("déjà facturé", "already invoiced")} ${v(c.deja_facture)}`);
    for (const f of s.factures_pour_la_fiduciaire || []) out.push(`- ${f.numero} : ${m(f.montant, f.devise)}, ${jj(f.date)}, ${f.envoyee_le ? `${L("envoyée le", "sent on")} ${jj(f.envoyee_le)}` : L("pas envoyée", "not sent")}`);
    if (Array.isArray(s.historique)) for (const h of s.historique.slice(0, 3)) out.push(`- ${jj(h.le.slice(0, 10))}, ${h.qui} : ${h.changements.map((x) => `${x.champ} ${x.avant ?? "–"} → ${x.apres ?? "–"}`).join(", ")}`);
    out.push("");
  }
  return out.join("\n").trim();
}
export function phraseCompta(nom, r, question = "") {
  const pourNous = /qui nous doit|nous doivent|who owes us|owed to us/.test(plat(question));
  // Les conseils des résultats parlent au modèle : la démonstration a ses propres phrases.
  if (r.erreur === "partenaire_inconnu") return phraseDus(r);
  if (r.erreur === "lecture_du_du_en_panne") return L("**Je ne peux pas le vérifier** : ce qui est dû n'a pas pu être lu en entier. Je ne conseille pas de payer, réessayez.", "**I cannot check this**: the amounts due could not be fully read. I would not pay yet, please try again.");
  if (r.erreur === "facture_inconnue") return L("Aucune facture de la fiduciaire visible ne porte ce numéro.", "No fiduciary invoice you can see has that number.");
  if (r.erreur) return r.erreur === "outil_non_permis" ? L("Je ne peux pas lire cela avec cet accès.", "I cannot read this with your access.") : L("Je ne trouve rien sous ce nom, ce mois ou cette référence. Pouvez-vous préciser ?", "I cannot find anything under that name, month or reference. Can you be more precise?");
  const ecrire = /cree|creer|ajoute|enregistre|rattache|create|add the|attach/.test(plat(question));
  const constats = /ou en|c'est bon|manque|where|good|missing/.test(plat(question));
  return { compta_dus: (x) => phraseDus(x, { pourNous }), compta_mois: (x) => phraseMois(x, { constats }), compta_a_boucler: (x) => phraseBoucler(x, { ecrire }), compta_fiduciaire: phraseFiduciaire, compta_detail: phraseDetail }[nom](r);
}

// Un tour simulé : { appel, resultat, phrase }, ou null quand la question n'est pas de la comptabilité.
export async function repondreComptaDemo(texte, source, aujourdhui) {
  const entreprises = await source.entreprises();
  const partenaires = [];
  for (const e of entreprises) partenaires.push(...(await source.partenaires(e.id)).map((p) => p.nom));
  const choix = entreeComptaDemo(texte, aujourdhui, { entreprises, partenaires });
  if (!choix) return null;
  const { resultat } = await executerCompta(choix.nom, choix.entree, { compta: source, aujourdhui });
  return { appel: { type: "tool_use", id: `toolu_demo_${Math.random().toString(36).slice(2, 10)}`, name: choix.nom, input: choix.entree }, resultat, phrase: phraseCompta(choix.nom, resultat, texte) };
}
export { OUTILS_COMPTA };
