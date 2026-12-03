// Données inventées du banc de mesure : la démo d'Anaïs (demo-anais.mjs, déjà fictive) grossie à 500 clients et 500 dossiers de l'entreprise
// d'excursions, avec une conversation WhatsApp de 400 messages et 120 conversations. Exécuté DANS la page de la démo (aucune importation ici).
// Numéros de la plage de fiction britannique (+44 7700 900xxx). Tirage fixe : deux passages sèment exactement la même chose.
export function grossir({ cle, lignes = 500, conversations = 120, messages = 400 }) {
  const d = JSON.parse(localStorage.getItem(cle));
  const e = d.entites.find((x) => x.slug === "excursions");
  const num = (n, l = 3) => String(n).padStart(l, "0");
  let graine = 7;
  const uid = () => {
    let s = "";
    while (s.length < 32) s += ((graine = (graine * 48271) % 2147483647) >>> 0).toString(16).padStart(8, "0");
    return `${s.slice(0, 8)}-${s.slice(8, 12)}-4${s.slice(13, 16)}-a${s.slice(17, 20)}-${s.slice(20, 32)}`;
  };
  const jour = (n) => new Date(Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
  const PRENOMS = ["Alice", "Ben", "Chloe", "David", "Emma", "Felix", "Grace", "Hugo", "Iris", "Jonas"];
  const NOMS = ["Walker", "Martin", "Keller", "Rossi", "Dubois", "Larsen", "Novak", "Silva", "Meyer", "Costa"];
  const mien = (t) => d[t].filter((x) => x.entite_id === e.id);
  const [dossiers, reservations] = [mien("dossiers"), mien("reservations").filter((r) => r.date_service)];
  const modeleClient = mien("clients")[0];
  for (let i = 0; i < lignes; i++) {
    const c = { ...modeleClient, id: uid(), created_at: jour(-(i % 300)), prenom: PRENOMS[i % 10], nom: `${NOMS[Math.floor(i / 10) % 10]} ${num(i)}`, telephone: `+44 7700 900${num(i)}`, email: `client${num(i)}@example.com`, adresse: `Hotel Sunset, Room ${i}\nKoh Lanta` };
    const md = dossiers[i % dossiers.length];
    const ds = { ...md, id: uid(), created_at: c.created_at, ref: `EX-2026-${num(5000 + i, 4)}`, client_id: c.id, dossier_lie_id: null };
    const mr = reservations[i % reservations.length];
    d.clients.push(c);
    d.dossiers.push(ds);
    const r = { ...mr, id: uid(), dossier_id: ds.id, created_at: c.created_at, updated_at: c.created_at, date_service: jour((i % 360) - 330) };
    d.reservations.push(r);
    const net = d.reservations_nets.find((n) => n.reservation_id === mr.id);
    if (net) d.reservations_nets.push({ ...net, ...(net.id ? { id: uid() } : {}), reservation_id: r.id });
  }
  const mc = d.whatsapp_conversations.find((c) => c.entite_id === e.id) || d.whatsapp_conversations[0];
  const iso = (min) => new Date(Date.now() - min * 60000).toISOString();
  let longue = null;
  for (let i = 0; i < conversations; i++) {
    const n = i ? 2 : messages;
    const c = { ...mc, id: uid(), client_id: null, dossier_id: null, nom: i ? `Contact ${num(i)}` : "Contact long", telephone: `+44 7700 901${num(i)}`, dernier_message_le: iso(i * 9 + 5), created_at: iso(90000), updated_at: iso(i * 9 + 5), non_lus: i % 7 ? 0 : 1 };
    if (!i) longue = c.id;
    d.whatsapp_conversations.push(c);
    const mm = d.whatsapp_messages.find((m) => m.type === "text") || d.whatsapp_messages[0];
    for (let k = 0; k < n; k++) d.whatsapp_messages.push({ ...mm, id: uid(), conversation_id: c.id, wa_id: `perf-${i}-${k}`, sens: k % 3 ? "entrant" : "sortant", origine: k % 3 ? "client" : "app", texte: `Message ${k + 1} du banc de mesure, une question sur le bateau de demain matin.`, recu_le: iso(i * 9 + 5 + (n - 1 - k) * 11), envoye_le: iso(i * 9 + 5 + (n - 1 - k) * 11), created_at: iso(i * 9 + 5 + (n - 1 - k) * 11) });
  }
  localStorage.setItem(cle, JSON.stringify(d));
  localStorage.setItem("gestion-zwald-entite", e.id);
  return { entite: e.id, longue, dossier: d.dossiers.filter((x) => x.entite_id === e.id).at(-1).id, taille: localStorage.getItem(cle).length };
}

// Les réponses de la base factice : les tables de la démo grossie, avec la pagination, les filtres simples et le comptage de PostgREST.
export function baseFactice(donnees, { utilisateur }) {
  const d = structuredClone(donnees);
  d.reglages = Object.entries(donnees.reglages).map(([entite_id, valeur]) => ({ entite_id, valeur, updated_at: "2026-12-01T00:00:00Z" }));
  d.whatsapp_conversations = [...d.whatsapp_conversations].sort((a, b) => String(b.dernier_message_le).localeCompare(String(a.dernier_message_le)));
  d.dossiers_resume = d.dossiers.map((x) => ({ dossier_id: x.id, total: d.reservations.filter((r) => r.dossier_id === x.id).reduce((s, r) => s + (Number(r.montant_vente) || 0), 0), devise: "THB", recu: 0, sur_place: 0, parts: {}, a_rembourser: 0, trop_percu: 0 }));
  d.organisations = d.organisations.map((o) => ({ ...o, options: ["whatsapp", "assistant"] }));
  d.partages_clients = d.partages_clients || [];
  const PERMISSIONS = ["whatsapp.lire"];
  return (url, req) => {
    const p = url.pathname;
    if (p.startsWith("/auth/")) return { donnees: { id: utilisateur.user_id, email: utilisateur.email } };
    if (p === "/rest/v1/rpc/toutes_permissions") return { donnees: PERMISSIONS };
    // Sauvegarde saine : sans elle, l'outil afficherait son bandeau d'alerte et pousserait tout l'écran.
    if (p === "/rest/v1/rpc/sauvegarde_etat") return { donnees: { dernier_succes: new Date().toISOString(), maintenant: new Date().toISOString() } };
    if (p.startsWith("/rest/v1/rpc/")) return { donnees: [] };
    if (!p.startsWith("/rest/v1/")) return { donnees: {} };
    // La démo range quelques tables autrement qu'en lignes (un objet par clé) : pour la base factice, elles sont vides.
    let lignes = Array.isArray(d[p.slice(9)]) ? d[p.slice(9)] : [];
    for (const [k, v] of url.searchParams) {
      const apres = v.match(/^(gte?)\.(.*)$/);
      if (apres) {
        const n = (x) => (/^\d{4}-\d\d-\d\d/.test(x) ? Date.parse(x) : x);
        lignes = lignes.filter((x) => (apres[1] === "gt" ? n(x[k]) > n(apres[2]) : n(x[k]) >= n(apres[2])));
      } else if (v.startsWith("eq.")) lignes = lignes.filter((x) => String(x[k]) === v.slice(3));
      else if (v.startsWith("in.(")) {
        const s = new Set(v.slice(4, -1).split(",").map((x) => x.replace(/^"|"$/g, "")));
        lignes = lignes.filter((x) => s.has(String(x[k])));
      }
    }
    if (url.searchParams.get("order") === "id.asc") lignes = [...lignes].sort((a, b) => (a.id < b.id ? -1 : 1));
    const total = lignes.length;
    const debut = Number(url.searchParams.get("offset") || 0);
    const page = lignes.slice(debut, debut + Number(url.searchParams.get("limit") || 1000));
    const colonnes = url.searchParams.get("select");
    const sortie = colonnes && !/[*(:]/.test(colonnes) ? page.map((x) => Object.fromEntries(colonnes.split(",").map((c) => [c.trim(), x[c.trim()] ?? null]))) : page;
    const seul = /vnd\.pgrst\.object/.test(req.headers.accept || "");
    return { donnees: seul ? sortie[0] || null : sortie, tetes: { "content-range": `${total ? `${debut}-${debut + page.length - 1}` : "*"}/${total}` } };
  };
}
