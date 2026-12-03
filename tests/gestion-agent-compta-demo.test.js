// Assistant comptable sur la démonstration : pour CHAQUE mois de la démo, les totaux des outils égalent ceux des écrans (calculés ici
// comme les vues les calculent, sur les lignes qu'elles chargent), et l'Assistant de la démo répond de bout en bout, en français et en
// anglais, en réservant la discussion à qui tient les mêmes droits.
const test = require("node:test");
const assert = require("node:assert/strict");

const stockage = new Map();
globalThis.localStorage = { getItem: (k) => stockage.get(k) ?? null, setItem: (k, v) => stockage.set(k, String(v)), removeItem: (k) => stockage.delete(k) };

const c2 = (x) => Math.round(Number(x || 0) * 100);
const total = (l, f = (x) => x) => l.reduce((s, x) => s + c2(f(x)), 0) / 100;

async function demo() {
  const [{ creer }, C, D, calc, ops, enc, banque, releves, stats, droits, i18n] = await Promise.all(
    ["store-local", "agent-compta-lecture", "agent-compta-demo", "calc", "operations-calc", "encaisser-calc", "banque-calc", "releves-calc", "stats-calc", "droits", "i18n"].map((m) => import(`../src/gestion/js/${m}.mjs`))
  );
  const store = creer();
  const d = await store.charger();
  const brut = () => JSON.parse(stockage.get([...stockage.keys()].find((k) => k.startsWith("gestion-zwald-demo-v"))));
  return { store, d, brut, C, D, calc, ops, enc, banque, releves, stats, droits, i18n };
}

test("démonstration : chaque mois, les totaux des outils égalent ceux des écrans", async () => {
  const { store, d, brut, C, D, calc, ops, enc, banque, releves, stats, droits } = await demo();
  // Les relevés par partenaire allumés dans les entreprises qui ont la fiduciaire, pour les comparer aussi.
  for (const e of d.entites) {
    const r = d.reglages[e.id];
    if (r.fonctionnement === "excursions") await store.enregistrerReglages(e.id, { ...r, fiduciaire: { ...(r.fiduciaire || {}), actif: true, disponible: true, releves: true } });
  }
  const data = brut();
  const profil = data.profils.find((p) => p.super_admin);
  const contexte = { profil, membres: data.membres, roles: data.roles };
  const organisation = profil.organisation_id;
  const options = (data.organisations.find((o) => o.id === organisation) || {}).options || [];
  const source = await D.sourceComptaDemo({ store, data, organisation, permissions: (e) => droits.permissionsDans(contexte, e), voitTout: (e) => droits.voitTout(contexte, e), banque: (e) => droits.permissionsDans(contexte, e).includes("banque.voir") && options.includes("banque"), options });
  assert.ok(source, "la démo a de quoi parler d'argent");
  const entreprises = await source.entreprises();
  const aujourdhui = calc.aujourdhui();
  const ctx = { compta: source, aujourdhui };
  const outil = async (nom, entree) => (await C.executerCompta(nom, entree, ctx)).resultat;
  const mois = [...new Set([...d.reservations.map((r) => (r.date_service || "").slice(0, 7)), ...(data.banque_imports || []).map((i) => i.periode), aujourdhui.slice(0, 7), "2020-01"].filter(Boolean))].sort();
  assert.ok(mois.length >= 3);
  let compares = 0;
  let relevesCompares = 0;
  for (const e of entreprises) {
    const acces = C.accesDe(e, options);
    // Les lignes de l'écran : celles de l'entreprise active (etat.db).
    const db = { reservations: d.reservations.filter((r) => r.entite_id === e.id), dossiers: d.dossiers.filter((x) => x.entite_id === e.id), nets: d.reservations_nets.filter((x) => x.entite_id === e.id) };
    const netDe = (r) => db.nets.find((n) => n.reservation_id === r.id) || null;
    const ecartees = new Set(db.dossiers.filter((x) => x.annule).map((x) => x.id));
    const nom = e.nom;
    for (const m of ["", ...mois]) {
      const lignes = m ? db.reservations.filter((r) => (r.date_service || "").startsWith(m)) : db.reservations;
      const r = await outil("compta_dus", { vue: "", mois: m, partenaire: "", entreprise: "" });
      const bloc = r.entreprises.find((x) => x.entreprise === nom) || {};
      if (acces.nets) {
        const ecran = total(ops.duParPartenaire(lignes, netDe, ecartees), (g) => g.reste);
        assert.equal(bloc.nets_a_payer ? bloc.nets_a_payer.net_total_reste : 0, ecran, `nets à payer ${nom} ${m || "tout"}`);
        compares++;
      }
      if (acces.commissions) {
        const ecran = enc.sommeRestes(enc.aRecevoirParPartenaire(lignes, netDe, { ecartees, ajd: aujourdhui }));
        assert.equal(bloc.commissions_a_recevoir ? bloc.commissions_a_recevoir.commission_total : 0, ecran, `commissions à recevoir ${nom} ${m || "tout"}`);
        compares++;
      }
      if (acces.clients && !m) {
        const dus = db.dossiers.map((x) => calc.resume(x, { documents: [], paiements: [], clients: d.clients }, d.reglages[e.id])).filter((x) => (x.statut === "accepte" || x.statut === "acompte") && x.reste > 0);
        const parDevise = {};
        for (const x of dus) parDevise[String(x.devise).toUpperCase()] = total([parDevise[String(x.devise).toUpperCase()] || 0, x.reste]);
        assert.deepEqual(Object.fromEntries(((bloc.clients_nous_doivent || {}).totaux || []).map((t) => [t.devise, t.reste])), parDevise, `clients à encaisser ${nom}`);
        compares++;
      }
    }
    // Statistiques et fiduciaire, mois par mois.
    for (const m of mois.filter((x) => x <= aujourdhui.slice(0, 7))) {
      const point = await outil("compta_mois", { mois: m, entreprise: "" });
      if (acces.stats) {
        const periode = C.periodeDuMois(m, aujourdhui);
        const faits = await store.analyseFaits({ entiteId: e.id, debut: periode.comparaison[0], fin: periode.au, jour: aujourdhui });
        const bloc = point.entreprises.find((x) => x.entreprise === nom) || {};
        for (const devise of stats.devises(faits, "")) {
          const ctxS = { du: periode.du, au: periode.au, jour: aujourdhui, devise };
          const rendu = (bloc.chiffres || []).find((x) => x.devise === String(devise).toUpperCase()) || {};
          for (const [mesure, cle] of [["vendu", "ventes"], ["encaisse", "encaisse_des_clients"], ["commission_recue", "commission_recue"], ["commission_prevue", "commission_prevue_des_services"], ["net_paye", "net_paye"]]) {
            assert.equal(rendu[cle] ? rendu[cle].montant : 0, stats.valeur(mesure, faits, ctxS).montant, `${mesure} ${nom} ${m} ${devise}`);
            compares++;
          }
        }
      }
      if (acces.releves) {
        const ecran = releves.relevesDuMois(await store.releveLignes(e.id, m), await store.relevesListe(e.id, m));
        const f = await outil("compta_fiduciaire", { mois: m, entreprise: nom });
        const bloc = f.entreprises[0].releves_par_partenaire;
        assert.equal(bloc.lignes.length, Math.min(ecran.length, C.LIGNES_MAX), `relevés ${nom} ${m}`);
        for (const [i, x] of bloc.lignes.entries()) assert.deepEqual([x.commission_recue, x.net_paye, x.net_solde_du_releve], [ecran[i].totaux.entrees, ecran[i].totaux.sorties, ecran[i].totaux.solde], `relevé ${x.partenaire} ${m}`);
        compares++;
        relevesCompares += bloc.lignes.length;
      }
    }
    if (acces.preparer) {
      const ecran = (await store.fiduciaireAPreparer()).filter((x) => x.entite_id === e.id);
      const f = await outil("compta_fiduciaire", { mois: "", entreprise: nom });
      for (const type of ["facture", "avoir"]) assert.equal(total(f.entreprises[0].a_emettre[`${type}s`], (x) => x.montant), total(ecran.filter((x) => x.type === type), (x) => x.montant), `à émettre ${type} ${nom}`);
      compares++;
    }
  }
  // La banque, mois par mois : la synthèse de l'écran Banque.
  for (const compte of await source.comptes()) {
    for (const m of mois) {
      const lu = await store.banqueMois(compte.id, m);
      const point = m <= aujourdhui.slice(0, 7) ? await outil("compta_mois", { mois: m, entreprise: "" }) : null;
      if (!point) continue;
      const rendu = point.banque.comptes.find((x) => x.lien.includes(compte.id));
      assert.equal(rendu.releve_importe, !!lu.imp, `relevé ${m}`);
      if (!lu.imp) continue;
      const s = banque.syntheseMois(lu);
      assert.deepEqual([rendu.entrees, rendu.sorties, rendu.reste_a_expliquer.mouvements, rendu.reste_a_expliquer.montant], [s.entrees, s.sorties, s.restant, s.montant_restant], `banque ${m}`);
      compares++;
    }
  }
  assert.ok(compares > 40, `${compares} comparaisons`);
  assert.ok(relevesCompares > 5, `${relevesCompares} relevés comparés`);
});

const QUESTIONS = [
  ["Où en est novembre ?", "compta_mois"],
  ["Where do we stand this month?", "compta_mois"],
  ["Qui nous doit de l'argent ?", "compta_dus"],
  ["Who owes us money?", "compta_dus"],
  ["Qu'est-ce qu'on doit aux partenaires ?", "compta_dus"],
  ["How much commission is still to receive?", "compta_dus"],
  ["Que manque-t-il pour boucler novembre ?", "compta_a_boucler"],
  ["What is missing to close October?", "compta_a_boucler"],
  ["Qu'est-ce qui reste à faire pour la fiduciaire ?", "compta_fiduciaire"],
  ["Which invoices do we still have to send the accountant?", "compta_fiduciaire"],
  ["Combien a-t-on dépensé en octobre ?", "compta_mois"],
  ["How much did we receive last month?", "compta_mois"],
  // Les questions mal traitées de la relecture du 03.12.
  ["Est-ce que je peux payer Rose ?", "compta_dus"],
  ["C'est bon pour novembre ?", "compta_a_boucler"],
  ["Combien j'ai gagné cette année ?", "compta_mois"],
];

test("démonstration : l'Assistant répond en français et en anglais, avec des liens permis, et réserve la discussion", async () => {
  const { store, d, brut, i18n } = await demo();
  const { morceauxLiens } = await import("../src/gestion/js/agent-liens.mjs");
  const secret = d.entites.find((e) => e.slug === "excursions") || d.entites[1];
  for (const e of d.entites) await store.enregistrerReglages(e.id, { ...d.reglages[e.id], agent_ia: true });
  const demander = async (texte) => {
    const ev = [];
    const r = await store.agentEnvoyer({ entite_id: secret.id, texte, conversation_id: null }, (x) => ev.push(x));
    return { r, outils: ev.filter((x) => x.t === "etape").map((x) => x.outil), texte: ev.filter((x) => x.t === "texte").map((x) => x.delta).join(""), id: (ev.find((x) => x.t === "conversation") || {}).id };
  };
  for (const langue of ["fr", "en"]) {
    i18n.forcerLangue(langue);
    await i18n.pretLangue();
    for (const [question, attendu] of QUESTIONS) {
      const q = await demander(question);
      assert.deepEqual(q.r, { ok: true }, question);
      assert.deepEqual(q.outils, [attendu], question);
      assert.ok(q.texte.length > 20, question);
      assert.doesNotMatch(q.texte, /undefined|NaN|\[object|null/, `${question} : ${q.texte}`);
      assert.doesNotMatch(q.texte, /https?:/);
      // Chaque « #/ » écrit est un lien de la liste blanche.
      const liens = morceauxLiens(q.texte).filter((m) => m.lien);
      assert.equal(liens.length, (q.texte.match(/#\//g) || []).length, `${question} : ${q.texte}`);
      const conv = brut().agent_conversations.find((c) => c.id === q.id);
      assert.ok((conv.droits_requis || []).length > 0, `discussion réservée : ${question}`);
      const messages = brut().agent_messages.filter((m) => m.conversation_id === q.id);
      assert.ok(JSON.stringify(messages.filter((m) => m.role === "user")).includes("relire avec l'outil"), "le résultat brut n'est pas gardé");
    }
  }
  i18n.forcerLangue("fr");
  // Une autre personne de l'équipe sans ces droits ne voit pas la discussion ; avec eux, oui.
  const q = await demander("Qui nous doit de l'argent ?");
  const data = brut();
  const conv = data.agent_conversations.find((c) => c.id === q.id);
  assert.ok(conv.droits_requis.some((x) => x.endsWith(":partenaires.nets")));
  const lues = await store.agentConversations(secret.id);
  assert.ok(lues.some((c) => c.id === q.id), "sa propriétaire la relit");
  // « Crée les commissions » : rien n'est écrit, l'Assistant montre d'abord ce qui reste à regarder, sans jamais dire que c'est fait.
  const avantNets = JSON.stringify(brut().reservations_nets);
  const c = await demander("Une commission du partenaire ATV, crée les commissions");
  assert.deepEqual(c.outils, ["compta_a_boucler"]);
  assert.doesNotMatch(c.texte, /c'est fait|j'ai (créé|rattaché|enregistré)/i);
  assert.equal(JSON.stringify(brut().reservations_nets), avantNets);
  // Une question ordinaire ne réserve rien.
  const o = await demander("Course samedi : pickup à Hotel Sunset, rendez-vous à Koh Lanta Hospital à 16:00");
  assert.ok(!(brut().agent_conversations.find((c) => c.id === o.id).droits_requis || []).length);
});
