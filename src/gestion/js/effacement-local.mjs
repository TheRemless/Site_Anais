// Effacer une personne, durées de conservation et départ d'une agence en démonstration (?demo, store-local.mjs) : les gestes et les refus des migrations
// 248 et 249, sur les données inventées du navigateur. La base fait foi (docs/gestion/verif-effacement.mjs) ; ici l'écran se montre et s'essaie.
import { TABLES_JAMAIS_REMISES } from "./export-organisation-calc.mjs";
import { personneSaisie } from "./effacement-calc.mjs";

const JOUR = 86400e3;
const DUREES = { journal: [1095, 90, 3650], demandes_site: [365, 30, 3650], documents_historique: [365, 30, 3650], whatsapp_evenements: [30, 7, 30], whatsapp_medias: [90, 7, 90], corbeille: [90, 7, 90], notifications: [90, 7, 90], fichiers_oublies: [365, 30, 3650] };
const DELAI_FERMETURE = 30;
const chiffres = (t) => String(t || "").replace(/\D/g, "");
const memeTel = (a, b) => chiffres(a).length >= 9 && chiffres(a).slice(-9) === chiffres(b).slice(-9);
const simple = (t) => String(t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim().replace(/\s+/g, " ");
const echappe = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Un nom, accents et séparateurs libres (« QUARTEFEUILLE/Zélie », « zelie_quartefeuille »).
const motifNom = (n) => `(?<!\\p{L})${simple(n).split(/[\s'’.,;/_-]+/).map((m) => [...m].map((c) => (/[a-z]/.test(c) ? `${c}[\\u0300-\\u036f]*` : echappe(c))).join("")).join("[\\s'’.,;/_-]+")}(?![\\p{L}\\u0300-\\u036f])`;
const refusDroit = () => Object.assign(new Error("Réservé à l'administration générale"), { code: "42501" });

// `data` : les tables de la démo ; `utilisateur()` ; `organisation()` : son identifiant ; `editrice` ; `resumeDe(dossier)` ; `aujourdhui()` : AAAA-MM-JJ ; `uid()` ; `langue()` : celle de l'écran (la démo n'a pas d'agence à elle).
export function effacementLocal({ data, utilisateur, organisation, editrice, resumeDe, aujourdhui, uid, maintenant = () => new Date().toISOString(), langue = () => (data.organisations.find((o) => o.id === organisation()) || {}).langue }) {
  data.effacements = data.effacements || [];
  data.conservation = data.conservation || {};
  data.fermetures = data.fermetures || {};
  const entites = (org = organisation()) => new Set(data.entites.filter((e) => e.organisation_id === org).map((e) => e.id));
  const exiger = () => { if (!utilisateur().super_admin) throw refusDroit(); };
  const exigerEditeur = () => { if (!utilisateur().plateforme) throw Object.assign(new Error("Réservé à l'éditeur du logiciel"), { code: "42501" }); };

  // Toutes les lignes d'une table de la démo qui sont à l'organisation.
  const listes = () => Object.entries(data).filter(([, v]) => Array.isArray(v) && v.length && typeof v[0] === "object" && v[0]);
  const aOrg = (l, org, ents, convs, fils) => l.organisation_id === org || ents.has(l.entite_id) || convs.has(l.conversation_id) || fils.has(l.conversation_id);
  const lignesOrg = (org) => {
    const ents = entites(org);
    const convs = new Set((data.whatsapp_conversations || []).filter((c) => c.organisation_id === org).map((c) => c.id));
    const fils = new Set((data.agent_conversations || []).filter((c) => ents.has(c.entite_id)).map((c) => c.id));
    return Object.fromEntries(listes().map(([t, v]) => [t, t === "organisations" ? v.filter((o) => o.id === org) : v.filter((l) => aOrg(l, org, ents, convs, fils))]).filter(([, v]) => v.length));
  };

  function effacer({ clients = [], conversations = [], distincts = [], noms: oui = [], saisi = null, choix = {}, essai = true, jeton = null }, faire) {
    exiger();
    const s = saisi ? personneSaisie(saisi) : null;
    if (saisi && !s) return { refus: "saisie" };
    const org = organisation(), ents = entites();
    const cs = new Set(clients.filter((id) => data.clients.some((c) => c.id === id && ents.has(c.entite_id))));
    const gardes = new Set(distincts.filter((id) => !cs.has(id)));
    const toutesConvs = (data.whatsapp_conversations || []).filter((c) => c.organisation_id === org);
    const vs = new Set(conversations.filter((id) => toutesConvs.some((c) => c.id === id)));
    const tels = () => [...data.clients.filter((c) => cs.has(c.id)), ...toutesConvs.filter((c) => vs.has(c.id)), ...(s ? [s] : [])].map((x) => x.telephone).filter((t) => chiffres(t).length >= 7);
    const telsGardes = data.clients.filter((c) => gardes.has(c.id)).map((c) => c.telephone).filter(Boolean);
    // Un numéro seul ne suffit pas, il a pu changer de propriétaire : il faut le lien, ou le numéro et le nom.
    const mots = (t) => simple(t).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    const siens = () => [...data.clients.filter((c) => cs.has(c.id)), ...(s ? [s] : [])];
    // Tous les mots du nom trouvé sont dans le sien, prénom compris : « Paul Passavant » et « Passavant » ne sont pas « Ursule Passavant » (eff_est_elle).
    const nomme = (nom) => mots(nom).length > 0 && siens().some((c) => mots(nom).every((x) => mots([c.prenom, c.nom].filter(Boolean).join(" ")).includes(x)) && (!c.prenom || mots(c.prenom).some((x) => mots(nom).includes(x))));
    const aSonNumero = (c) => tels().some((t) => memeTel(t, c.telephone));
    for (const c of toutesConvs) if (!gardes.has(c.id) && !gardes.has(c.client_id) && ((cs.has(c.client_id) && (nomme(c.nom) || !mots(c.nom).length) && (mots(c.nom).length > 1 || aSonNumero(c))) || (!c.client_id && mots(c.nom).length > 1 && nomme(c.nom) && aSonNumero(c)))) vs.add(c.id);
    for (const c of toutesConvs) if (vs.has(c.id) && telsGardes.some((t) => memeTel(t, c.telephone))) vs.delete(c.id);
    if (!cs.size && !vs.size && !s) return { refus: conversations.some((id) => toutesConvs.some((c) => c.id === id)) ? "numero_partage" : "introuvable" };
    const partenaire = toutesConvs.find((c) => vs.has(c.id) && c.partenaire_id);
    if (partenaire) return { refus: "partenaire", noms: [((data.partenaires || []).find((p) => p.id === partenaire.partenaire_id) || {}).nom || partenaire.nom] };
    const nomDe = (c) => [c.prenom, c.nom].filter(Boolean).join(" ");
    // Prénom et nom d'une fiche : cherchés partout. Un nom de profil ou d'un seul tenant attend qu'on le coche (effacer_personne, p_noms).
    const deux = (n) => /\S\s+\S/.test(n || "") && n.length >= 5;
    const fichesNoms = [...data.clients.filter((c) => cs.has(c.id)), ...(s ? [s] : [])].filter((c) => c.prenom && c.nom);
    let noms = fichesNoms.map(nomDe).filter(deux);
    let attente = [...new Set([...data.clients.filter((c) => cs.has(c.id) && !c.prenom).map((c) => c.nom), ...toutesConvs.filter((c) => vs.has(c.id)).map((c) => c.nom)])].filter((n) => deux(n) && !noms.some((x) => simple(x) === simple(n)));
    noms = [...noms, ...attente.filter((n) => oui.includes(n))];
    attente = attente.filter((n) => !oui.includes(n));
    const mails = [...data.clients.filter((c) => cs.has(c.id)), ...(s ? [s] : [])].map((c) => simple(c.email)).filter(Boolean);
    // Une fiche déjà supprimée à son nom est peut-être une homonyme : la base et la démo demandent.
    const parties = new Map((data.journal || []).filter((j) => j.table_name === "clients" && ents.has(j.entite_id) && !data.clients.some((c) => c.id === j.cible)).map((j) => [j.cible, j]));
    const anciennes = new Set(clients.filter((id) => parties.has(id)));
    const autres = [
      ...data.clients.filter((c) => ents.has(c.entite_id) && !cs.has(c.id)).map((c) => ({ id: c.id, genre: "client", nom: nomDe(c), entreprise: (data.entites.find((e) => e.id === c.entite_id) || {}).nom, raisons: [tels().some((t) => memeTel(t, c.telephone)) && "telephone", mails.includes(simple(c.email)) && "email", toutesConvs.some((v) => vs.has(v.id) && v.client_id === c.id) && "conversation", [...noms, ...attente].some((n) => simple(n) === simple(nomDe(c))) && "nom"].filter(Boolean) })),
      ...[...parties.values()].filter((j) => !anciennes.has(j.cible) && noms.some((n) => simple(n) === simple(j.libelle))).map((j) => ({ id: j.cible, genre: "supprimee", nom: j.libelle, entreprise: (data.entites.find((e) => e.id === j.entite_id) || {}).nom, raisons: ["nom"] })),
      ...toutesConvs.filter((c) => !vs.has(c.id) && !gardes.has(c.client_id) && !c.partenaire_id && !telsGardes.some((t) => memeTel(t, c.telephone))).map((c) => ({ id: c.id, genre: "conversation", nom: c.nom || c.telephone, entreprise: c.telephone, raisons: [cs.has(c.client_id) && "reliee", aSonNumero(c) && "telephone", [...noms, ...attente].some((n) => simple(n) === simple(c.nom)) && "nom"].filter(Boolean) })),
    ].filter((x) => x.raisons.length);
    if (autres.some((x) => !gardes.has(x.id))) return { refus: "autres_fiches", fiches: autres.filter((x) => !gardes.has(x.id)) };
    // Le numéro d'une fiche ou d'une conversation gardée reste celui de l'autre, dans tous les textes.
    const aUnAutre = (t) => data.clients.some((c) => ents.has(c.entite_id) && !cs.has(c.id) && memeTel(t, c.telephone)) || toutesConvs.some((c) => !vs.has(c.id) && memeTel(t, c.telephone));
    const telsSeuls = tels().filter((t) => !aUnAutre(t));
    const publics = [...(data.partenaires || []).map((p) => p.nom), ...(data.prestations || []).map((p) => p.libelle), ...(data.trajets || []).flatMap((t) => [t.de, t.vers]), ...data.entites.map((e) => e.nom)].map(simple).join(" | ");
    const equipe = (data.profils || []).map((p) => simple(p.nom)).filter(Boolean);
    const homonymes = autres.filter((x) => x.raisons.includes("nom")).length;
    if (homonymes) (noms = []), (attente = []);
    const ecartes = [...noms, ...attente].flatMap((n) => (equipe.some((e) => e.includes(simple(n))) ? [{ nom: n, raison: "equipe" }] : publics.includes(simple(n)) ? [{ nom: n, raison: "lieu" }] : []));
    const garder = (n) => !ecartes.some((e) => e.nom === n);
    noms = noms.filter(garder);
    attente = attente.filter(garder);

    const dossiers = data.dossiers.filter((d) => cs.has(d.client_id));
    const ajd = aujourdhui();
    const services = (d) => data.reservations.filter((r) => r.dossier_id === d.id && r.statut !== "annule").map((r) => r.date_service).filter(Boolean);
    const fin = (d) => [d.date_retour, d.date_depart, ...services(d)].filter(Boolean).sort().pop() || null;
    const enCours = dossiers.filter((d) => !d.annule && !d.sans_suite_le && (fin(d) ? fin(d) >= ajd : !!d.accepte_le));
    if (enCours.length) return { refus: "en_cours", dossiers: enCours.map((d) => ({ ref: d.ref, fin: fin(d) })) };
    // L'argent encore ouvert, dans les deux sens (dossiers_argent_ouvert) : dit avec ses montants, à confirmer en le sachant.
    const netDe = (r) => (data.reservations_nets || []).find((n) => n.reservation_id === r.id) || {};
    const actifs = (d) => data.reservations.filter((r) => r.dossier_id === d.id && r.statut !== "annule");
    const engage = (d, r) => !d.annule && !d.sans_suite_le && (d.accepte_le || d.a_facture || (r && r.statut === "confirme"));
    const arrondi = (n) => Math.round(n * 100) / 100;
    const argent = dossiers.flatMap((d) => {
      const r = resumeDe(d), l = [], rendre = Math.max(r.a_rembourser || 0, r.trop_percu || 0);
      if (rendre > 0.005) l.push(["rembourser", rendre]);
      if (engage(d) && r.total - r.recu > 0.005) l.push(["solde", r.total - r.recu]);
      const du = (surPlace, prevu, fait, date) => actifs(d).filter((x) => !!x.paye_sur_place === surPlace && engage(d, x) && !netDe(x)[date]).reduce((t, x) => t + Math.max(0, (Number(netDe(x)[prevu]) || 0) - (Number(netDe(x)[fait]) || 0)), 0);
      const com = du(true, "commission_prevue", "commission_recue", "commission_recue_le"), net = du(false, "net_prevu", "net_paye", "paye_le");
      if (com > 0.005) l.push(["commission", com]);
      if (net > 0.005) l.push(["net", net]);
      return l.map(([quoi, montant]) => ({ ref: d.ref, quoi, montant: arrondi(montant), devise: r.devise }));
    });
    if (argent.length && !choix.argent) return { refus: "argent", argent, dossiers: [...new Set(argent.map((x) => x.ref))] };

    const ids = new Set(dossiers.map((d) => d.id));
    const gardesD = new Set(dossiers.filter((d) => data.documents.some((x) => x.dossier_id === d.id && x.type !== "devis") || data.paiements.some((p) => p.dossier_id === d.id) || (engage(d) && resumeDe(d).total)
      || actifs(d).some((r) => { const n = netDe(r); return Number(n.net_paye) || Number(n.commission_recue) || (engage(d, r) && (Number(n.net_prevu) || Number(n.commission_prevue) || (r.paye_sur_place && Number(r.montant_vente)))); })).map((d) => d.id));
    const docsGardes = new Set(data.documents.filter((x) => gardesD.has(x.dossier_id) && x.type !== "devis").map((x) => x.id));
    for (const d of gardesD) if (!data.documents.some((x) => x.dossier_id === d && docsGardes.has(x.id))) { const der = data.documents.filter((x) => x.dossier_id === d).sort((a, b) => String(a.date_emission).localeCompare(String(b.date_emission))).pop(); if (der) docsGardes.add(der.id); }
    const fils = new Set((data.agent_conversations || []).filter((c) => ids.has(c.dossier_id) || vs.has(c.whatsapp_conversation_id)).map((c) => c.id));
    const efface = {}, remplace = {};
    const copie = faire.copie;
    const retirer = (t, si) => { if (!Array.isArray(copie[t])) return; const n = copie[t].filter(si).length; if (n) (efface[t] = (efface[t] || 0) + n), (copie[t] = copie[t].filter((l) => !si(l))); };
    const fichiers = (copie.pieces || []).filter((p) => ids.has(p.dossier_id)).length + (copie.whatsapp_messages || []).filter((m) => vs.has(m.conversation_id)).reduce((n, m) => n + (m.medias || []).filter((x) => x.chemin).length, 0);
    for (const p of (copie.pieces || []).filter((x) => ids.has(x.dossier_id))) delete (copie.fichiers || {})[p.chemin];
    retirer("pieces", (p) => ids.has(p.dossier_id));
    for (const t of ["whatsapp_messages", "whatsapp_notes", "whatsapp_propositions", "whatsapp_brouillons"]) retirer(t, (l) => vs.has(l.conversation_id));
    for (const t of ["agent_messages", "agent_cartes", "agent_fichiers"]) retirer(t, (l) => fils.has(l.conversation_id));
    retirer("agent_conversations", (c) => fils.has(c.id));
    retirer("agent_memoire", (m) => cs.has(m.client_id));
    retirer("demandes_site", (d) => ids.has(d.dossier_id) || (ents.has(d.entite_id) && ((telsSeuls.some((t) => memeTel(t, d.telephone)) && mots(d.nom).length > 1 && nomme(d.nom)) || noms.some((n) => simple(n) === simple(d.nom)))));
    const reservees = new Set((copie.demandes_site || []).filter((d) => ents.has(d.entite_id) && telsSeuls.some((t) => memeTel(t, d.telephone))).map((d) => `demandes_site:${d.id}`));
    retirer("taches", (t) => ids.has(t.dossier_id) || vs.has(t.whatsapp_conversation_id));
    for (const t of ["notifications"]) retirer(t, (l) => [...cs, ...vs, ...ids].some((id) => JSON.stringify(l).includes(id)));
    // Un dossier supprimé qui touche à l'argent reste, sans ses textes (corbeille_comptable).
    const sienne = (c) => cs.has((c.ligne || {}).client_id) || anciennes.has((c.ligne || {}).client_id);
    const comptable = (c) => ((c.liees || {}).paiements || []).length || ((c.liees || {}).reservations_nets || []).some((n) => Number(n.net_paye) || Number(n.commission_recue) || Number(n.net_prevu) || Number(n.commission_prevue)) || ((c.ligne || {}).accepte_le && ((c.liees || {}).reservations || []).some((r) => Number(r.montant_vente)));
    const gardesC = (copie.corbeille || []).filter((c) => sienne(c) && comptable(c));
    for (const c of gardesC) (Object.assign(c.ligne, { notes: null, bandeau: null, champs: {} }), (c.liees = { ...c.liees, taches: [], paiements: (c.liees.paiements || []).map((p) => ({ ...p, note: null })), reservations: (c.liees.reservations || []).map((r) => ({ ...r, lieu_pickup: "", notes: "", champs: {}, details: {} })) }));
    retirer("corbeille", (c) => sienne(c) && !comptable(c));
    retirer("corbeille_documents", (c) => ids.has((c.ligne || {}).dossier_id));
    retirer("whatsapp_conversations", (c) => vs.has(c.id));
    for (const c of copie.whatsapp_conversations || []) if (cs.has(c.client_id)) c.client_id = (copie.clients.find((x) => gardes.has(x.id) && x.entite_id === c.entite_id && memeTel(x.telephone, c.telephone)) || {}).id || null;
    const rs = new Set(copie.reservations.filter((r) => ids.has(r.dossier_id) && !gardesD.has(r.dossier_id)).map((r) => r.id));
    retirer("reservations_nets", (n) => rs.has(n.reservation_id));
    retirer("reservations", (r) => rs.has(r.id));
    for (const doc of copie.documents) if (docsGardes.has(doc.id)) { const c = copie.clients.find((x) => x.id === (copie.dossiers.find((d) => d.id === doc.dossier_id) || {}).client_id) || {}; doc.contenu.client_fige = doc.contenu.client_fige || { civilite: c.civilite || null, prenom: c.prenom || null, nom: c.nom, adresse: c.adresse || null }; }
    retirer("documents", (x) => ids.has(x.dossier_id) && !docsGardes.has(x.id));
    retirer("dossiers", (d) => ids.has(d.id) && !gardesD.has(d.id));
    for (const r of copie.reservations) if (gardesD.has(r.dossier_id)) Object.assign(r, { lieu_pickup: "", notes: "", champs: {} });
    for (const p of copie.paiements) if (gardesD.has(p.dossier_id)) p.note = null;
    for (const d of copie.dossiers) if (gardesD.has(d.id)) Object.assign(d, { notes: "", bandeau: "", champs: {} });
    if (gardesD.size) remplace.dossiers = gardesD.size;

    // Les textes des autres et le journal : le nom et les coordonnées partent, la ligne reste.
    const motifs = [...noms.map(motifNom), ...fichesNoms.filter((c) => noms.includes(nomDe(c))).map((c) => motifNom(`${c.nom} ${c.prenom}`)), ...mails.map(echappe), ...telsSeuls.map((t) => (chiffres(t).slice(-9).split("").join("[\\s().\\/-]{0,3}"))).map((t) => `(?:\\+|00)?[\\d\\s().-]{0,6}${t}`)];
    const motif = motifs.length ? new RegExp(motifs.join("|"), "giu") : null;
    const mot = langue() !== "en" ? "[effacé]" : "[erased]";
    const FIGEES = new Set(["clients", "organisations", "entites", "profils", "partenaires", "membres", "roles", "effacements", "journal", "paie_employes", "paie_fiches", "banque_mouvements"]);
    // Les accents d'un texte partent avec le nom, jamais ceux du reste de la phrase : on cherche sur une copie décomposée, on rend le texte recomposé.
    const changer = (t) => t.normalize("NFD").replace(motif, mot).normalize("NFC");
    const textes = (v) => (typeof v === "string" ? [v] : v && typeof v === "object" ? Object.values(v).flatMap(textes) : []);
    const trouver = (re) => { const liste = []; let n = 0; for (const [t, v] of listes()) { if (FIGEES.has(t) || /^(corbeille|notifications)/.test(t)) continue; for (const l of copie[t] || v) { if (!(aOrg(l, org, ents, new Set(toutesConvs.map((c) => c.id)), new Set()))) continue; const x = textes(l).find((y) => y.normalize("NFD").search(re) >= 0); if (x) { n++; if (liste.length < 100) liste.push({ cle: clef1(t, l), table: t, voyage: voyage(t, l), ref: t === "dossiers" ? l.ref : (data.dossiers.find((d) => d.id === l.dossier_id) || {}).ref, extrait: (t === "demandes_site" && l.nom && l.nom !== x ? `${l.nom} ${x}` : x).replace(/\s+/g, " ").slice(0, 120) }); } } } return { n, extraits: liste }; };
    const extraits = [];
    const enVoyage = new Set(data.dossiers.filter((d) => ents.has(d.entite_id) && !ids.has(d.id) && !d.annule && !d.sans_suite_le && (fin(d) || "") >= ajd).map((d) => d.id));
    const clef1 = (t, l) => `${t}:${l.id}`, voyage = (t, l) => enVoyage.has(t === "dossiers" ? l.id : l.dossier_id), tenues = new Set(choix.garder || []), cochees = new Set(choix.retirer || []);
    const nettoyer = (v) => (typeof v === "string" ? (v.normalize("NFD").search(motif) >= 0 ? changer(v) : v) : Array.isArray(v) ? v.map(nettoyer) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, nettoyer(x)])) : v);
    if (motif) for (const [t, v] of listes()) {
      if (FIGEES.has(t)) continue;
      copie[t] = copie[t].map((l) => {
        if (t === "documents" && (l.type !== "devis" || (l.contenu || {}).client_fige)) return l;
        const x = textes(l).find((y) => y.normalize("NFD").search(motif) >= 0);
        if (!x || voyage(t, l) || reservees.has(clef1(t, l)) || tenues.has(clef1(t, l))) return l;
        if (extraits.length < 20) extraits.push({ cle: clef1(t, l), table: t, ref: t === "dossiers" ? l.ref : (data.dossiers.find((d) => d.id === l.dossier_id) || {}).ref, extrait: x.replace(/\s+/g, " ").slice(0, 120) });
        remplace[t] = (remplace[t] || 0) + 1;
        return nettoyer(l);
      });
      void v;
    }
    for (const l of copie.journal) if ([...cs, ...anciennes, ...vs, ...ids, ...rs].includes(l.cible)) { (remplace.journal = (remplace.journal || 0) + 1), (l.libelle = l.table_name === "dossiers" ? l.libelle : mot), (l.details = Object.fromEntries(Object.keys(l.details || {}).map((k) => [k, "modifié"]))); } else if (motif && textes(l).some((y) => y.normalize("NFD").search(motif) >= 0)) (remplace.journal = (remplace.journal || 0) + 1), Object.assign(l, nettoyer(l));
    const vide = langue() !== "en" ? "Personne effacée" : "Erased person";
    for (const c of copie.clients) if (cs.has(c.id) && (copie.dossiers.some((d) => d.client_id === c.id) || gardesC.some((k) => k.ligne.client_id === c.id))) (remplace.clients = (remplace.clients || 0) + 1), Object.assign(c, { civilite: null, prenom: null, nom: `${vide} ${c.id.slice(0, 8)}`, adresse: null, telephone: null, email: null, notes: null, champs: {} });
    retirer("clients", (c) => cs.has(c.id) && !copie.dossiers.some((d) => d.client_id === c.id) && !gardesC.some((k) => k.ligne.client_id === c.id));
    const garde = [];
    if (gardesD.size) garde.push({ quoi: "dossiers", n: gardesD.size, raison: "comptabilite" }, { quoi: "documents", n: docsGardes.size, raison: "facture" });
    if (gardesC.length) garde.push({ quoi: "corbeille", n: gardesC.length, raison: "comptabilite" });
    const payes = copie.paiements.filter((p) => gardesD.has(p.dossier_id)).length;
    if (payes) garde.push({ quoi: "paiements", n: payes, raison: "comptabilite" });
    const famille = [...new Set([...fichesNoms.map((c) => c.nom), ...noms.filter((n) => oui.includes(n)).map((n) => n.split(/\s+/).pop())])].filter((n) => n && n.length >= 3);
    const reMots = famille.length ? new RegExp(famille.map(motifNom).join("|"), "giu") : null, reColle = fichesNoms.length ? new RegExp(fichesNoms.map((c) => `(?:${motifNom(c.prenom + c.nom)}|${motifNom(c.nom + c.prenom)})`).join("|"), "giu") : null;
    const citees = motif ? trouver(motif).extraits.map((m) => ({ ...m, avis: m.voyage ? "voyage" : reservees.has(m.cle) ? "numero" : "sur" })) : [];
    const collees = reColle ? trouver(reColle).extraits.map((m) => ({ ...m, avis: "proche" })) : [];
    const mentions = [...citees, ...collees, ...(reMots ? trouver(reMots).extraits.map((m) => ({ ...m, avis: "nom_seul" })) : [])].filter((m, i, l) => l.findIndex((x) => x.cle === m.cle) === i).map(({ voyage: _, ...m }) => m);
    const mentions_n = Object.fromEntries(["sur", "voyage", "numero", "proche", "nom_seul"].map((a) => [a, mentions.filter((m) => m.avis === a).length]));
    const clefs = new Set(mentions.filter((m) => cochees.has(m.cle)).map((m) => m.cle));
    const tous = [motif, reColle, reMots, ...fichesNoms.map((c) => new RegExp(motifNom(c.prenom), "giu"))].filter(Boolean);
    const vider = (v) => (typeof v === "string" ? tous.reduce((t, re) => (t.normalize("NFD").search(re) >= 0 ? t.normalize("NFD").replace(re, mot).normalize("NFC") : t), v) : Array.isArray(v) ? v.map(vider) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, vider(x)])) : v);
    if (copie.demandes_site) copie.demandes_site = copie.demandes_site.filter((d) => !clefs.has(`demandes_site:${d.id}`));
    for (const t of new Set([...clefs].map((k) => k.split(":")[0]))) copie[t] = copie[t].map((l) => (clefs.has(clef1(t, l)) ? vider(l) : l));
    const decisions = { retirees: clefs.size, gardees: mentions.length - clefs.size, laisses: {} };
    const candidats = attente.map((nom) => ({ nom, ...trouver(new RegExp(motifNom(nom), "iu")) }));
    if (s && !Object.keys(efface).length && !Object.keys(remplace).length && !mentions.length) return { refus: "aucune_trace" };
    const renommer = (o) => Object.fromEntries(Object.entries(o).map(([k, n]) => [{ pieces: "pieces_jointes", corbeille_documents: "documents_historique" }[k] || k, n]));
    const bilan = {
      nom: nomDe(data.clients.find((c) => cs.has(c.id)) || s || {}) || (toutesConvs.find((c) => vs.has(c.id)) || {}).nom || tels()[0] || "", entreprises: [...new Set([...data.clients.filter((c) => cs.has(c.id)), ...dossiers].map((x) => (data.entites.find((e) => e.id === x.entite_id) || {}).nom))].filter(Boolean),
      dossiers_effaces: dossiers.filter((d) => !gardesD.has(d.id)).map((d) => d.ref), dossiers_gardes: dossiers.filter((d) => gardesD.has(d.id)).map((d) => d.ref), efface: renommer(efface), remplace: renommer(remplace), garde, reste: {}, fichiers, homonymes, ecartes, extraits, argent, mentions, mentions_n, candidats, anciennes: anciennes.size, conversations: toutesConvs.filter((c) => vs.has(c.id)).map((c) => ({ nom: c.nom, telephone: c.telephone, n: (data.whatsapp_messages || []).filter((m) => m.conversation_id === c.id).length })), cherches: [...new Set([...noms, ...mails, ...telsSeuls])], conversations_gardees: 0,
    };
    const clef = JSON.stringify(bilan);
    if (essai) return { ...bilan, decisions, essai: true, jeton: clef };
    if (jeton !== clef) return { refus: "perime" };
    faire.valider();
    const recu = { id: uid(), organisation_id: org, genre: "personne", fait_le: maintenant(), fait_par: utilisateur().user_id, perimetre: { efface: bilan.efface, remplace: bilan.remplace, fichiers, ...decisions } };
    data.effacements.unshift(recu);
    return { ...bilan, decisions, nom: undefined, essai: false, recu: recu.id, fait_le: recu.fait_le };
  }

  const comptes = () => {
    const ents = entites(), org = organisation();
    const ARGENT = ["paiements", "documents", "reservations_nets", "fiduciaire_factures", "fiduciaire_releves", "paie_fiches"]; // jamais purgés
    const limite = (f) => new Date(Date.now() - jours(f) * JOUR).toISOString();
    const n = (l, si) => (l || []).filter(si).length;
    return {
      journal: n(data.journal, (x) => ents.has(x.entite_id) && !ARGENT.includes(x.table_name) && x.created_at < limite("journal")),
      demandes_site: n(data.demandes_site, (x) => ents.has(x.entite_id) && !x.dossier_id && x.statut !== "confirmee" && x.created_at < limite("demandes_site")),
      documents_historique: 0, whatsapp_evenements: 0,
      whatsapp_medias: n(data.whatsapp_messages, (x) => (data.whatsapp_conversations || []).some((c) => c.id === x.conversation_id && c.organisation_id === org) && x.envoye_le < limite("whatsapp_medias") && (x.medias || []).some((m) => m.statut === "copie")),
      corbeille: n(data.corbeille, (x) => ents.has(x.entite_id) && !((x.liees || {}).paiements || []).length && !((x.liees || {}).reservations_nets || []).length && x.supprime_le < limite("corbeille")),
      fichiers_oublies: 0, // la démo range ses fichiers avec leur dossier
      notifications: n(data.notifications, (x) => x.organisation_id === org && x.cree_le < limite("notifications")),
    };
  };
  const reglage = () => data.conservation[organisation()] || { active: false, durees: {} };
  const jours = (f) => reglage().durees[f] ?? DUREES[f][0];
  const conservation = () => {
    exiger();
    const c = comptes(), r = reglage();
    return { active: !!r.active, modifie_le: r.modifie_le || null, dernier_passage: null, dernier_bilan: {}, familles: Object.entries(DUREES).map(([famille, [defaut, mini, maxi]]) => ({ famille, jours: jours(famille), defaut, mini, maxi, propre: famille in r.durees, a_purger: c[famille] })) };
  };
  const demande = (org) => { const f = data.fermetures[org]; return f && !f.annulee_le ? { demandee_le: f.demandee_le, effacable_le: f.effacable_le, exporte_le: f.exporte_le || null } : null; };
  const fermeture = () => {
    if (!utilisateur().plateforme) exiger();
    const o = data.organisations.find((x) => x.id === organisation()) || {};
    return { organisation: o.nom, delai: DELAI_FERMETURE, editrice: o.id === editrice && !!utilisateur().plateforme, demande: demande(o.id), demandes: utilisateur().plateforme ? data.organisations.filter((x) => demande(x.id)).map((x) => ({ organisation_id: x.id, nom: x.nom, ...demande(x.id) })).sort((a, b) => a.effacable_le.localeCompare(b.effacable_le)) : [] };
  };
  return {
    // `sauver` : remplace les données de la démo par la copie travaillée. L'aperçu ne l'appelle jamais.
    effacer(choix) {
      const copie = structuredClone(data);
      return effacer(choix, { copie, valider: () => { for (const k of Object.keys(data)) if (k in copie) data[k] = copie[k]; } });
    },
    faits() {
      exiger();
      return { effacements: data.effacements.filter((e) => e.organisation_id === organisation()).map(({ id, genre, fait_le, fait_par, perimetre }) => ({ id, genre, fait_le, fait_par, perimetre })), fichiers_en_attente: 0 };
    },
    conservation,
    regler({ durees = {}, active = null }) {
      exiger();
      const r = structuredClone(reglage());
      for (const [f, v] of Object.entries(durees)) {
        if (!DUREES[f]) throw new Error("Famille de données inconnue");
        if (v === null) delete r.durees[f];
        else if (!Number.isInteger(v) || v < DUREES[f][1] || v > DUREES[f][2]) throw new Error(`Durée hors limites : de ${DUREES[f][1]} à ${DUREES[f][2]} jours`);
        else r.durees[f] = v;
      }
      if (active !== null) (r.active = !!active), (r.modifie_le = maintenant());
      data.conservation[organisation()] = r;
      return conservation();
    },
    fermeture,
    demander(nom) {
      exiger();
      const org = organisation(), o = data.organisations.find((x) => x.id === org);
      if (org === editrice && utilisateur().plateforme) throw new Error("L'organisation qui édite le logiciel ne se ferme pas");
      if (simple(nom) !== simple(o.nom)) throw Object.assign(new Error("Le nom ne correspond pas à celui de votre agence"), { code: "42501" });
      if (!demande(org)) data.fermetures[org] = { demandee_le: maintenant(), effacable_le: new Date(Date.now() + DELAI_FERMETURE * JOUR).toISOString(), annulee_le: null };
      return fermeture();
    },
    annuler() {
      exiger();
      if (demande(organisation())) data.fermetures[organisation()].annulee_le = maintenant();
      return fermeture();
    },
    tables() {
      exiger();
      const t = lignesOrg(organisation());
      if (demande(organisation())) data.fermetures[organisation()].export_debut = maintenant(); // la base retient le début de l'export, par compte
      const o = data.organisations.find((x) => x.id === organisation());
      return { organisation: { id: o.id, nom: o.nom }, tables: Object.entries(t).filter(([n]) => !TABLES_JAMAIS_REMISES.includes(`public.${n}`)).map(([table, l]) => ({ table, lignes: l.length })), fichiers: (data.pieces || []).filter((p) => entites().has(p.entite_id)).map((p) => ({ seau: "pieces", chemin: p.chemin })) };
    },
    page(table, depuis, lignes) {
      exiger();
      return structuredClone((lignesOrg(organisation())[table] || []).slice(depuis, depuis + lignes));
    },
    noterExport(manquants) {
      exiger();
      const debut = demande(organisation()) && data.fermetures[organisation()].export_debut;
      if (!debut) return false;
      Object.assign(data.fermetures[organisation()], { exporte_le: debut, export_debut: null, exporte_manquants: Number(manquants) || 0 });
      return true;
    },
    effacerOrganisation({ organisation: org, nom = null, essai = true, jeton = null, sansExport = false }) {
      exigerEditeur();
      const o = data.organisations.find((x) => x.id === org);
      if (!o) return { refus: "introuvable" };
      if (org === editrice) return { refus: "editrice" };
      const f = demande(org);
      if (!f) return { refus: "sans_demande" };
      const lignes = lignesOrg(org);
      const efface = Object.fromEntries(Object.entries(lignes).map(([t, l]) => [t, l.length]));
      const depuis = f.exporte_le ? (lignes.journal || []).filter((j) => j.created_at > f.exporte_le).length : 0;
      const clef = JSON.stringify(efface), possible = f.effacable_le <= maintenant();
      if (essai) return { essai: true, jeton: clef, nom: o.nom, effacable_le: f.effacable_le, possible, exporte_le: f.exporte_le, exporte_manquants: (data.fermetures[org] || {}).exporte_manquants || 0, travail_depuis: depuis, archives_gardees: 0, encaissements_gardes: 0, efface, fichiers: (data.pieces || []).filter((p) => entites(org).has(p.entite_id)).length };
      if (!possible) return { refus: "delai", effacable_le: f.effacable_le };
      if (simple(nom) !== simple(o.nom)) return { refus: "nom" };
      if ((!f.exporte_le || depuis) && !sansExport) return { refus: f.exporte_le ? "export_perime" : "sans_export" };
      if (jeton !== clef) return { refus: "perime" };
      for (const [t, l] of Object.entries(lignes)) { const s = new Set(l); data[t] = data[t].filter((x) => !s.has(x)); }
      const recu = uid();
      data.effacements.unshift({ id: recu, organisation_id: org, genre: "organisation", fait_le: maintenant(), fait_par: utilisateur().user_id, perimetre: { efface, remplace: {}, fichiers: 0 } });
      delete data.fermetures[org];
      return { essai: false, efface, fichiers: 0, recu };
    },
  };
}
