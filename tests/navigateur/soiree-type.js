// Soirée type du lot V12 (02.12.2026), données fictives : à coller dans la console de /gestion/?demo, puis recharger. Remplace les services de demain de « Excursions démo ».
// Soirée type (données fictives) : à exécuter dans la page ?demo, puis recharger.
(() => {
  const CLE = "gestion-zwald-demo-v13";
  const d = JSON.parse(localStorage.getItem(CLE));
  const dec = (n) => { const t = new Date(); t.setDate(t.getDate() + n); return `${t.getFullYear()}-${String(t.getMonth()+1).padStart(2,"0")}-${String(t.getDate()).padStart(2,"0")}`; };
  const uid = () => crypto.randomUUID();
  const demain = dec(1);
  const e2 = d.entites.find((e) => e.slug === "excursions");
  const e3 = d.entites.find((e) => e.slug === "taxi");
  const admin = d.profils.find((p) => p.super_admin);
  // vider demain chez Secret et Taxi
  d.reservations = d.reservations.filter((r) => !(r.entite_id === e2.id && r.date_service === demain));
  d.reservations = d.reservations.filter((r) => !(r.details && r.details.soiree_type));
  d.clients = d.clients.filter((c) => !c.soiree_type); d.dossiers = d.dossiers.filter((x) => !x.soiree_type);
  d.whatsapp_conversations = d.whatsapp_conversations.filter((c) => !c.soiree_type);
  const prest = d.prestations.filter((p) => p.entite_id === e2.id);
  const pr = (i) => prest[i % prest.length];
  const clients = [
    ["Anna", "Keller", "+44 7700 900101", "Hotel Sunset, Room 12"],
    ["Marc", "Dubois", "+44 7700 900102", "Lanta Demo Resort, Villa 3"],
    ["Sophie", "Lang", "+44 7700 900103", "Villa Demo, Klong Nin"],
    ["Tom", "Weber", "+44 7700 900104", "Hotel Palm, Room 4"],
    ["Jana", "Novak", "+44 7700 900105", "Lanta Demo Lodge, Klong Khong"],
  ].map(([prenom, nom, tel, adr], i) => ({ id: uid(), created_at: dec(-5), entite_id: e2.id, civilite: "", prenom, nom, adresse: adr + "\nKoh Lanta", telephone: tel, email: "", notes: "", soiree_type: true }));
  const dossiers = clients.map((c, i) => ({ id: uid(), created_at: dec(-4), entite_id: e2.id, ref: `EX-2026-09${i + 1}`, client_id: c.id, pays: "Excursion", bandeau: "Excursion", date_depart: null, date_retour: null, accepte_le: dec(-4), annule: false, notes: "", responsable_id: admin.user_id, acompte_pct: null, dossier_lie_id: null, soiree_type: true }));
  const res = (ci, p, libelle, heure, lieu, extra = {}) => ({ id: uid(), created_at: dec(-3), updated_at: dec(-3), entite_id: e2.id, dossier_id: dossiers[ci].id, ligne_id: "", prestation_id: p.id, trajet_id: null, partenaire_id: p.partenaire_id, libelle, date_service: demain, heure_pickup: heure, lieu_pickup: lieu, personnes: { adultes: 2, enfants: 0, bebes: 0 }, statut: "confirme", reference_partenaire: "", montant_vente: 2400, notes: "", details: { soiree_type: true }, cree_par: admin.user_id, ...extra });
  const nouvelles = [
    res(0, pr(0), "4 Islands by longtail, full day", "08:00", "Hotel Sunset, Klong Dao"),
    res(1, pr(15), "One Day Trip Koh Rok + Koh Ha", "07:30", "Lanta Demo Resort, Klong Nin"),
    res(1, pr(10), "Sunset by longtail, 2 hours", "16:00", "Lanta Demo Resort, Klong Nin"),
    res(2, pr(20), "Mangrove kayaking, half day", "", "Villa Demo, Klong Nin"),
    res(3, pr(11), "One Day Trip Koh Phi Phi + Bamboo Island", "09:00", "Hotel Palm, Long Beach", { paye_sur_place: true, montant_vente: 1800 }),
    res(4, pr(13), "Phi Phi Bamboo Island + Sunset", "08:30", "Lanta Demo Lodge, Klong Khong"),
  ];
  // Jana : rappel déjà parti cet après-midi
  // Aujourd'hui : deux services payés sur place (fin de journée, Q-10).
  // Le second chez Sophie, pas chez Tom : de minuit à 6 h (Bangkok), le Point du soir compte aussi la matinée qui commence (point-soir-calc), et ce service
  // du jour rejoignait les envois de Tom, que les scénarios R449-06 et R449-32 suivent (essais rouges sur master de 17 h à 23 h UTC).
  nouvelles.push(res(1, pr(15), "One Day Trip Koh Rok + Koh Ha", "07:30", "Lanta Demo Resort, Klong Nin", { date_service: dec(0), paye_sur_place: true, montant_vente: 2400 }), res(2, pr(11), "One Day Trip Koh Phi Phi + Bamboo Island", "09:00", "Hotel Palm, Long Beach", { date_service: dec(0), paye_sur_place: true, montant_vente: 1800 }));
  nouvelles[5].details.pickup_annonce = { le: new Date().toISOString(), par: "lien" };
  // Q-04 : Anna a trois adultes sur le dossier (ligne du document), deux sur le service.
  d.documents = (d.documents || []).filter((x) => !x.soiree_type);
  nouvelles[0].ligne_id = "ligne-soiree-anna";
  d.documents.push({ id: uid(), entite_id: e2.id, dossier_id: dossiers[0].id, type: "facture", created_at: dec(-3), soiree_type: true, contenu: { lignes: [{ id: "ligne-soiree-anna", titre: "4 Islands by longtail, full day", par: "pp", prestation_id: nouvelles[0].prestation_id, qte: 3, prix: 800, date_service: demain }] } });
  d.clients.push(...clients); d.dossiers.push(...dossiers); d.reservations.push(...nouvelles);
  // Anna : conversation ouverte, numéro différent de la fiche. Tom : conversation, même numéro.
  const conv = (c, tel) => ({ id: uid(), created_at: new Date().toISOString(), updated_at: new Date().toISOString(), organisation_id: "demo-organisation", nom: c.prenom, entite_id: e2.id, entite_source: "manuel", client_id: c.id, dossier_id: dossiers[clients.indexOf(c)].id, dernier_message_le: new Date().toISOString(), dernier_sens: "entrant", non_lus: 0, reponses: "auto", tri: { preparer: false, motif: "suivi_reservation", entreprise: "secret", le: new Date().toISOString() }, telephone: tel, dernier_texte: "Thanks!", dernier_type: "text", attend_depuis: null, soiree_type: true });
  d.whatsapp_conversations.push(conv(clients[0], "+447700900999"), conv(clients[3], "+447700900104"));
  d.whatsapp_messages = d.whatsapp_messages.filter((m) => !m.soiree_type);
  const il = new Date(Date.now() - 3600e3).toISOString();
  for (const c of d.whatsapp_conversations.filter((c) => c.soiree_type)) d.whatsapp_messages.push({ id: uid(), conversation_id: c.id, sens: "entrant", origine: "client", type: "text", texte: "Thanks, see you tomorrow!", medias: [], envoye_le: il, recu_le: il, modifie_le: null, supprime_le: null, soiree_type: true });
  localStorage.setItem(CLE, JSON.stringify(d));
  return `ok ${nouvelles.length} services, demain ${demain}`;
})()
