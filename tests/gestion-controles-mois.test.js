// Les questions de la comptabilité sur des mois fabriqués (générateur de la relecture B du 03.12.2026) : partenaires aux noms proches, virements groupés, frais,
// noms coupés ou écrits autrement par la banque, nom thaï, espèces, clients. On sait ce qui est vrai, donc on compte :
//   * un mois où tout est rapproché ne pose aucune question ;
//   * le bouton mis en avant n'est JAMAIS faux. Il l'était 9 fois sur 100 avant la relecture ;
//   * il sert quand même : sans lui, « zéro faux » se gagnerait en ne proposant rien.
import { test } from "node:test";
import assert from "node:assert/strict";
const C = await import("../src/gestion/js/controles-compta-calc.mjs");

const jour = (a, n) => new Date(Date.parse(a) + n * 864e5).toISOString().slice(0, 10);
const NOMS = ["Grottes Exemple", "Lagon Bleu", "Blue Planet", "Blue Horizon Resort", "Thara Tour", "Keaw Longtail", "JP Boat", "Lanta Diving Center", "Siam Diving", "สมชาย ทัวร์"];
const BANQUE = ["GROTTES EXEMPLE CO", "LAGON BLEU CO LTD", "BLUE PLANET CO", "BLUE HORIZON RE", "MS. THARA S", "KEAW K", "MR JAKKRIT P", "LANTA DIVING CT", "SIAM DIVING", "นาย สมชาย ใจดี"];

// `brouille` : la date notée s'écarte de celle du virement, et la moitié des mouvements n'a pas de numéro de compte.
function fabriquer(graine, brouille) {
  let g = graine;
  const h = (n) => {
    g = (g + 0x6d2b79f5) | 0;
    let t = Math.imul(g ^ (g >>> 15), 1 | g);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % n;
  };
  const services = [], nets = new Map(), mv = [], parts = [], paiements = [];
  let k = 0;
  const bouge = (date, montant, nom) => {
    const m = { id: `m${k++}`, date, montant, statut: "rapproche", contrepartie: nom ? { nom, ...(brouille && h(2) ? {} : { compte: String(1000 + BANQUE.indexOf(nom)) }) } : {}, description: "" };
    mv.push(m);
    return m;
  };
  const lie = (m, cible, id, montant) => parts.push({ id: `p${k++}`, mouvement_id: m.id, cible, cible_id: id, montant, libelle: "", statut: "valide" });
  const notee = (le) => (brouille ? jour(le, h(5) - 2) : le);
  for (let p = 0; p < 10; p++) {
    const groupe = [];
    for (let i = 0, nb = 2 + h(5); i < nb; i++) {
      const id = `s${p}-${i}`, ds = jour("2026-11-01", h(30)), sur = h(4) > 0, montant = [200, 400, 600, 600, 1000, 333.5][h(6)] * (sur ? 1 : 4), le = jour(ds, h(15)), n = { id: `N${id}` };
      n[sur ? "commission_prevue" : "net_prevu"] = montant;
      const noter = (moyen, d, lot) => Object.assign(n, sur ? { commission_recue: montant, commission_recue_le: d, commission_recue_moyen: moyen } : { net_paye: montant, paye_le: d, paye_moyen: moyen, ...(lot ? { paye_lot: lot } : {}) });
      const f = h(10);
      if (f < 6) groupe.push({ n, sur, montant, ds, noter });
      else if (f < 8) noter("especes", le);
      else {
        lie(bouge(le, sur ? montant : -montant, BANQUE[p]), sur ? "commission" : "net", n.id, montant);
        noter("virement", notee(le));
      }
      services.push({ id, entite_id: p < 7 ? "S" : "T", dossier_id: `D${id}`, partenaire_id: `P${p}`, libelle: id, date_service: ds, statut: "confirme", paye_sur_place: sur });
      nets.set(id, n);
    }
    for (const sur of [true, false]) {
      const l = groupe.filter((x) => x.sur === sur);
      if (!l.length) continue;
      const le = jour(l.map((x) => x.ds).sort().at(-1), 3 + h(10));
      const m = bouge(le, l.reduce((s, x) => s + x.montant, 0) * (sur ? 1 : -1), BANQUE[p]);
      const d = notee(le);
      for (const x of l) (x.noter("virement", d, `L${p}`), lie(m, sur ? "commission" : "net", x.n.id, x.montant));
    }
  }
  for (let i = 0; i < 8; i++) {
    const d = jour("2026-11-01", h(30)), montant = 1000 + h(5) * 500, id = `pay${i}`;
    paiements.push({ id, entite_id: "S", dossier_id: `DC${i}`, montant, date: i % 2 ? notee(d) : d, moyen: i % 2 ? "virement" : "especes", client: `Client ${"ABCDEFGH"[i]}nne Martin${i}` });
    if (i % 2) lie(bouge(d, montant, h(2) ? `MS ${"ABCDEFGH"[i]}NNE MARTIN${i}` : "SOMEONE ELSE"), "paiement", id, montant);
  }
  return { services, nets, mv, parts, paiements, h };
}
const imports = ["2026-10", "2026-11", "2026-12", "2027-01"].map((periode) => ({ periode, statut: "garde" }));
const voir = (w) => ["2026-11", "2026-12"].flatMap((mois) => C.constats({ cachees: [], mois, ajd: "2027-02-10", paiements: w.paiements, parts: w.parts, factures: [], reponses: [], comptes: [{ id: "B", devise: "THB", banque: "K", libelle: "", rapproche: true, imports, mouvements: w.mv }], entreprises: ["S", "T"].map((e) => ({ id: e, devise: "THB", reglages: {}, reservations: w.services.filter((r) => r.entite_id === e), netDe: (r) => w.nets.get(r.id), ecartees: new Set(), partenaires: NOMS.map((nom, i) => ({ id: `P${i}`, nom })), peut: () => true })) }));

for (const brouille of [false, true])
  test(`${brouille ? "dates et comptes brouillés" : "mois propres"} : aucune question sur un mois rapproché, aucun bouton principal faux`, { timeout: 120000 }, () => {
    const n = { principaux: 0, questions: 0, manquantJuste: 0, manquants: 0, recuPasNote: 0, recuJuste: 0 };
    const juste = (s, liens) => s.mouvements.every((m) => m.parts.every((q) => liens.some((p) => p.cible === q.cible && p.cible_id === q.cible_id && p.mouvement_id === m.mouvement_id && p.montant === q.montant)));
    for (let z = 0; z < 120; z++) {
      const w = fabriquer(99 + z * 7919, brouille);
      assert.deepEqual(voir(w).map((c) => c.id), [], `mois ${z} : tout est rapproché`);
      const liens = w.parts;
      const controler = (monde, quoi) => {
        const qs = voir(monde);
        for (const c of qs) {
          n.questions++;
          assert.ok(new Set(c.fiches.map((f) => f.cle)).size === c.fiches.length && c.solutions.filter((s) => s.principal).length <= 1);
          for (const s of c.solutions) if (s.principal) { n.principaux++; assert.equal(s.code, "rattacher"); assert.ok(juste(s, liens), `mois ${z}, ${quoi} : ${JSON.stringify(c.pourquoi)} ${JSON.stringify(s.mouvements)}`); }
        }
        const fiches = qs.flatMap((c) => c.fiches.map((f) => f.cle));
        assert.equal(new Set(fiches).size, fiches.length, "une fiche ne fait jamais deux questions");
        return qs;
      };
      // Un rapprochement pas encore fait.
      const p = liens[w.h(liens.length)];
      const c = controler({ ...w, parts: liens.filter((x) => x !== p) }, "un rapprochement manque").find((q) => q.fiches.some((f) => f.fiche_id === p.cible_id));
      if (c) (n.manquants++, (n.manquantJuste += c.solutions[0].principal ? 1 : 0));
      // Rien n'est encore expliqué.
      controler({ ...w, parts: [] }, "rien d'expliqué");
      // L'argent n'est jamais arrivé : les fiches sont là, aucun virement n'est proposé en principal.
      const att = liens.filter((x) => x.mouvement_id === p.mouvement_id);
      const jamais = controler({ ...w, mv: w.mv.filter((m) => m.id !== p.mouvement_id), parts: liens.filter((x) => !att.includes(x)) }, "argent jamais arrivé");
      assert.ok(jamais.every((q) => !q.solutions.some((s) => s.principal)), "rien à relier");
      // Le partenaire a payé, rien n'est noté.
      const com = liens.filter((x) => x.cible === "commission");
      const y = com[w.h(com.length)];
      const id = [...w.nets].find(([, net]) => net.id === y.cible_id)[0];
      const nets = new Map(w.nets).set(id, { id: y.cible_id, commission_prevue: w.nets.get(id).commission_prevue });
      const q = controler({ ...w, nets, parts: liens.filter((x) => x !== y) }, "payé, rien de noté").find((x) => x.fiches.some((f) => f.fiche_id === y.cible_id));
      if (q) (n.recuPasNote++, (n.recuJuste += q.solutions[0].principal ? 1 : 0));
    }
    assert.ok(n.principaux > 600 && n.manquantJuste > n.manquants * 0.5 && n.recuJuste > n.recuPasNote * 0.5, JSON.stringify(n));
  });
