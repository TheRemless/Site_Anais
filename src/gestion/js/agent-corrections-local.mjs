// Démonstration : agent_correction et agent_fusion (migrations 301 et 302) sur les données du navigateur, mêmes contrôles, mêmes refus.
const invalide = () => new Error("Réponse invalide");
const copie = (x) => structuredClone(x);
const TABLES = { reservation: "reservations", dossier: "dossiers", client: "clients" };
const DELAI = 60 * 60000;
const version = (l) => (l && l.updated_at) || "-";
const COLONNES = {
  reservation: { partenaire: ["partenaire_id", "prestation_id", "trajet_id", "paye_sur_place", "details", "montant_vente"], reglement: ["paye_sur_place"], modele_voucher: ["details"], sens: ["details"], lieu_pickup: ["lieu_pickup"], drop_off: ["details"], heure_pickup: ["heure_pickup"], adultes: ["personnes", "details", "montant_vente"], enfants: ["personnes", "details", "montant_vente"], prix: ["montant_vente"], libelle: ["libelle"] },
  dossier: { notes: ["notes"], date_depart: ["date_depart"], date_retour: ["date_retour"], client_id: ["client_id"] },
  client: { nom: ["nom"], prenom: ["prenom"], telephone: ["telephone"], hotel: ["adresse"] },
};
const CLES_DETAILS = { modele_voucher: ["modele_voucher"], sens: ["type_trajet", "programme_trajet", "duree_h", "drop_off"], drop_off: ["drop_off"], partenaire: ["pickup_zone", "lignes_ids"], adultes: ["lignes_ids"], enfants: ["lignes_ids"] };

const priseParMoi = (c, utilisateur) => {
  if (c.statut === "validee" && c.resultat) return { ok: true, deja: true, resultat: copie(c.resultat) };
  if (c.statut !== "proposee") return { ok: false, raison: "decidee", statut: c.statut, par: c.decide_par || null };
  if (!c.prise_le || c.prise_par !== utilisateur.user_id) return { ok: false, raison: c.prise_le ? "reprise" : "libre", par: c.prise_par || null };
  return null;
};
const valider = (c, utilisateur, plus) => {
  const maintenant = new Date().toISOString();
  Object.assign(c, { statut: "validee", decide_le: maintenant, decide_par: utilisateur.user_id, resultat: { fait_le: maintenant, fait_par: utilisateur.user_id, ...plus, defaire: { journal: true } } });
};
const marquerDefait = (c, utilisateur) => (c.resultat = { ...c.resultat, defait_le: new Date().toISOString(), defait_par: utilisateur.user_id });
const defaisable = (c) => {
  if (c.statut !== "validee" || !c.resultat) return { ok: false, raison: "decidee", statut: c.statut, par: c.decide_par || null };
  if (c.resultat.defait_le) return { ok: true, deja: true, defait: true, resultat: copie(c.resultat) };
  if (Date.parse(c.resultat.fait_le) < Date.now() - DELAI) return { ok: false, raison: "delai" };
  return null;
};
const journal = (data) => (data.agent_corrections = data.agent_corrections || {});
const toucher = (ligne, patch) => Object.assign(ligne, copie(patch), { updated_at: new Date(Math.max(Date.now(), Date.parse(ligne.updated_at || 0) + 1)).toISOString() });
const droitCible = (cible) => (cible === "client" ? "clients.ecrire" : "dossiers.ecrire");
// Un net ou une commission déjà payés sur ce service (agent_service_paye).
const servicePaye = (data, id) => (data.reservations_nets || []).some((n) => n.reservation_id === id && (Number(n.net_paye) || Number(n.commission_recue)));
// Partenaire ou tarif changé (agent_nets_partenaire) : le net et la commission de l'ancien ne le suivent pas ; rend ce qu'il y avait.
const CHAMPS_NETS = ["net_prevu", "net_prevu_auto", "commission_prevue", "commission_prevue_auto"];
const changeDeTarif = (colonnes) => ["partenaire_id", "prestation_id", "trajet_id"].some((k) => k in colonnes);
function viderNets(data, id) {
  const n = (data.reservations_nets || []).find((x) => x.reservation_id === id);
  if (!n) return null;
  const avant = Object.fromEntries(CHAMPS_NETS.map((k) => [k, n[k] ?? null]));
  if (n.net_paye == null && !n.paye_le) (n.net_prevu = null), (n.net_prevu_auto = null);
  if (n.commission_recue == null && !n.commission_recue_le) (n.commission_prevue = null), (n.commission_prevue_auto = null);
  return avant;
}
function rendreNets(data, id, avant) {
  const n = (data.reservations_nets || []).find((x) => x.reservation_id === id);
  if (!n || !avant) return;
  if (n.net_paye == null && !n.paye_le) Object.assign(n, { net_prevu: avant.net_prevu, net_prevu_auto: avant.net_prevu_auto });
  if (n.commission_recue == null && !n.commission_recue_le) Object.assign(n, { commission_prevue: avant.commission_prevue, commission_prevue_auto: avant.commission_prevue_auto });
}

export function agentCorrectionLocal(data, { carte: c, utilisateur, droit, sauve }, geste) {
  if (!c || !["correction", "rattachement"].includes(c.genre)) return { ok: false, raison: "introuvable" };
  const d = c.donnees || {};
  const table = data[TABLES[d.cible]];
  if (!table || !d.cible_id) return { ok: false, raison: "introuvable" };
  const ligne = table.find((x) => x.id === d.cible_id);
  if (!geste) {
    const refus = defaisable(c);
    if (refus) return refus;
    const j = journal(data)[c.id];
    if (!j) return { ok: false, raison: "ecran" };
    if (!ligne || version(ligne) !== j.apres.vu) return { ok: false, raison: "change" };
    const docs = j.avant.documents.map((x) => ({ avant: x, doc: data.documents.find((y) => y.id === x.id) }));
    if (docs.some(({ avant, doc }) => !doc || version(doc) !== j.apres.documents[avant.id])) return { ok: false, raison: "change_document" };
    if (!droit(ligne.entite_id, droitCible(d.cible)) || (("montant_vente" in j.avant.ligne || "paye_sur_place" in j.avant.ligne) && !droit(ligne.entite_id, "finances.voir"))) return { ok: false, raison: "droit" };
    if (("partenaire_id" in j.avant.ligne || "paye_sur_place" in j.avant.ligne) && servicePaye(data, ligne.id)) return { ok: false, raison: "paiement" };
    if (("montant_vente" in j.avant.ligne || "paye_sur_place" in j.avant.ligne) && (data.paiements || []).some((p) => p.dossier_id === ligne.dossier_id && Date.parse(p.updated_at || p.created_at) > Date.parse(c.resultat.fait_le))) return { ok: false, raison: "paiement" };
    for (const { avant, doc } of docs) toucher(doc, { contenu: avant.contenu });
    toucher(ligne, j.avant.ligne);
    if (d.cible === "reservation" && changeDeTarif(j.avant.ligne)) rendreNets(data, ligne.id, j.nets);
    marquerDefait(c, utilisateur);
    sauve();
    return { ok: true, defait: true, resultat: copie(c.resultat) };
  }
  const refus = priseParMoi(c, utilisateur);
  if (refus) return refus;
  const v = geste.valeurs;
  const documents = geste.documents || [];
  if (!v || !Object.keys(v).length || !geste.vu || !Array.isArray(documents)) throw invalide();
  const champs = (d.changements || []).map((x) => x.champ);
  const permis = new Set(champs.flatMap((f) => (COLONNES[d.cible] || {})[f] || []));
  if (Object.keys(v).some((k) => !permis.has(k))) throw invalide();
  if (!ligne) return { ok: false, raison: "introuvable" };
  if (!droit(ligne.entite_id, droitCible(d.cible))) return { ok: false, raison: "droit" };
  if (ligne.statut === "annule" || (d.cible === "dossier" && ligne.annule)) return { ok: false, raison: "annule" };
  if (version(ligne) !== geste.vu) return { ok: false, raison: "change" };
  let argent = false;
  if (d.cible === "reservation") {
    const cles = new Set(champs.flatMap((f) => CLES_DETAILS[f] || []));
    if ("details" in v) for (const k of new Set([...Object.keys(ligne.details || {}), ...Object.keys(v.details || {})])) if (JSON.stringify((ligne.details || {})[k]) !== JSON.stringify((v.details || {})[k]) && !cles.has(k)) throw invalide();
    // Un montant sans que la carte change le prix ou les personnes : seulement des lignes d'option retirées avec le partenaire, jamais plus.
    const avantIds = (ligne.details || {}).lignes_ids;
    const apresIds = (v.details || {}).lignes_ids;
    const retirees = Array.isArray(avantIds) && Array.isArray(apresIds) && apresIds.length < avantIds.length && apresIds.every((x) => avantIds.includes(x));
    if ("montant_vente" in v && !champs.some((f) => ["prix", "adultes", "enfants"].includes(f)) && Number(v.montant_vente) !== Number(ligne.montant_vente) && !(retirees && Number(v.montant_vente) <= Number(ligne.montant_vente))) throw invalide();
    const partenaire = "partenaire_id" in v && (v.partenaire_id || null) !== (ligne.partenaire_id || null);
    const mode = "paye_sur_place" in v && !!v.paye_sur_place !== !!ligne.paye_sur_place;
    if ((partenaire || mode) && data.reservations_nets.some((n) => n.reservation_id === ligne.id && (Number(n.net_paye) || Number(n.commission_recue)))) return { ok: false, raison: "paiement" };
    argent = mode || ("montant_vente" in v && Number(v.montant_vente) !== Number(ligne.montant_vente));
  }
  if (d.cible === "dossier" && "client_id" in v) {
    if (v.client_id !== ((d.changements || []).find((x) => x.champ === "client_id") || {}).valeur) throw invalide();
    if (!data.clients.some((x) => x.id === v.client_id)) return { ok: false, raison: "droit" };
  }
  if (d.cible === "client" && "nom" in v && !String(v.nom || "").trim()) throw invalide();
  if ((argent || documents.length) && !droit(ligne.entite_id, "finances.voir")) return { ok: false, raison: "droit" };
  if (documents.length && (d.cible !== "reservation" || !droit(ligne.entite_id, "documents.ecrire"))) return { ok: false, raison: "droit" };
  const docs = [];
  for (const x of documents) {
    const doc = data.documents.find((y) => y.id === x.id && y.dossier_id === ligne.dossier_id);
    if (!doc) return { ok: false, raison: "introuvable" };
    if (!x.vu || version(doc) !== x.vu) return { ok: false, raison: "change_document" };
    docs.push({ doc, contenu: x.contenu });
  }
  const avant = { ligne: copie(Object.fromEntries(Object.keys(v).map((k) => [k, ligne[k] ?? null]))), documents: docs.map(({ doc }) => ({ id: doc.id, contenu: copie(doc.contenu) })) };
  for (const x of docs) toucher(x.doc, { contenu: x.contenu });
  toucher(ligne, v);
  journal(data)[c.id] = { nets: d.cible === "reservation" && changeDeTarif(v) ? viderNets(data, ligne.id) : null, avant, apres: { vu: version(ligne), documents: Object.fromEntries(docs.map(({ doc }) => [doc.id, version(doc)])) } };
  valider(c, utilisateur, { dossier_id: d.cible === "reservation" ? ligne.dossier_id : d.cible === "dossier" ? ligne.id : null });
  sauve();
  return { ok: true, resultat: copie(c.resultat) };
}

const LIENS = ["whatsapp_conversations", "banque_contreparties"];
export async function agentFusionLocal(data, { carte: c, utilisateur, sauve, store }, geste) {
  if (!c || c.genre !== "fusion_clients") return { ok: false, raison: "introuvable" };
  let { garder_id: g, absorbe_id: a } = c.donnees || {};
  if (!geste) {
    const refus = defaisable(c);
    if (refus) return refus;
    const j = journal(data)[c.id];
    if (!j) return { ok: false, raison: "ecran" };
    const garde = data.clients.find((x) => x.id === c.resultat.garder_id);
    if (!garde || version(garde) !== j.apres.vu || data.clients.some((x) => x.id === c.resultat.absorbe_id)) return { ok: false, raison: "change" };
    data.clients.push(copie(j.avant.absorbe));
    for (const d of data.dossiers) if (d.client_id === garde.id && j.avant.dossiers.includes(d.id)) d.client_id = j.avant.absorbe.id;
    for (const t of LIENS) for (const x of data[t] || []) if (j.avant[t].includes(x.id)) x.client_id = j.avant.absorbe.id;
    data.agent_memoire = [...(data.agent_memoire || []).filter((m) => !j.avant.copies.includes(m.id)), ...copie(j.avant.memoire)];
    toucher(garde, Object.fromEntries(["civilite", "prenom", "nom", "telephone", "email", "adresse", "notes"].map((k) => [k, j.avant.garde[k] ?? null])));
    delete journal(data)[c.id];
    marquerDefait(c, utilisateur);
    sauve();
    return { ok: true, defait: true, resultat: copie(c.resultat) };
  }
  const refus = priseParMoi(c, utilisateur);
  if (refus) return refus;
  if (geste.echange) [g, a] = [a, g];
  const garde = data.clients.find((x) => x.id === g);
  const absorbe = data.clients.find((x) => x.id === a);
  if (!garde || !absorbe) return { ok: false, raison: "introuvable" };
  if (version(garde) !== geste.vu_garder || version(absorbe) !== geste.vu_absorbe) return { ok: false, raison: "change" };
  const avant = {
    garde: copie(garde),
    absorbe: copie(absorbe),
    dossiers: data.dossiers.filter((d) => d.client_id === a).map((d) => d.id),
    memoire: copie((data.agent_memoire || []).filter((m) => m.client_id === a)),
    ...Object.fromEntries(LIENS.map((t) => [t, (data[t] || []).filter((x) => x.client_id === a).map((x) => x.id)])),
  };
  const copies = avant.memoire.map((m) => ({ ...copie(m), id: crypto.randomUUID(), client_id: g }));
  try {
    // Les droits et les règles entre entreprises sont ceux de la fusion de l'écran Clients.
    await store.fusionnerClients({ garder: g, absorbe: a });
  } catch (err) {
    return { ok: false, raison: "droit", motif: err.message };
  }
  for (const t of LIENS) for (const x of data[t] || []) if (avant[t].includes(x.id)) x.client_id = g;
  data.agent_memoire = [...(data.agent_memoire || []).filter((m) => m.client_id !== a), ...copies];
  // Comme fusionner_clients : les champs vides de la fiche gardée se remplissent, un autre téléphone ou e-mail passe dans les notes.
  const gardee = data.clients.find((x) => x.id === g);
  const vide = (x) => !String(x || "").trim();
  const ajout = [
    !vide(absorbe.telephone) && !vide(avant.garde.telephone) && absorbe.telephone.replace(/\D/g, "") !== avant.garde.telephone.replace(/\D/g, "") ? `Autre téléphone : ${absorbe.telephone.trim()}` : "",
    !vide(absorbe.email) && !vide(avant.garde.email) && absorbe.email.trim().toLowerCase() !== avant.garde.email.trim().toLowerCase() ? `Autre e-mail : ${absorbe.email.trim()}` : "",
  ].filter(Boolean);
  const notes = [avant.garde.notes, absorbe.notes !== avant.garde.notes ? absorbe.notes : "", ...ajout].filter((x) => !vide(x)).join("\n");
  toucher(gardee, { ...Object.fromEntries(["civilite", "prenom", "nom", "telephone", "email", "adresse"].filter((k) => vide(avant.garde[k]) && !vide(absorbe[k])).map((k) => [k, absorbe[k]])), notes });
  journal(data)[c.id] = { avant: { ...avant, copies: copies.map((m) => m.id) }, apres: { vu: version(gardee) } };
  valider(c, utilisateur, { garder_id: g, absorbe_id: a, dossiers: avant.dossiers.length });
  sauve();
  return { ok: true, resultat: copie(c.resultat) };
}
