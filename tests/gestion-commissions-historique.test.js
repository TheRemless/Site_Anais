// tests/gestion-commissions-historique.test.js : l'historique des commissions (07.12.2026), sans limite de durée.
// Les états, la recherche, les filtres, les comptes de puces et les totaux (chaque total égale la somme de la liste affichée).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { lignesCommissions, filtrerCommissions, comptesParEtat, totauxCommissions, totauxParMois, moisPresents, ETATS } from "../src/gestion/js/commissions-historique-calc.mjs";

const AJD = "2026-12-05";
const resa = (id, date, extra = {}) => ({ id, dossier_id: `d-${id}`, partenaire_id: null, date_service: date, statut: "confirme", paye_sur_place: true, libelle: `Course ${id}`, ...extra });
const reservations = [
  resa("a", "2026-10-09"), // reçue en octobre
  resa("b", "2026-11-03"), // reçue en novembre
  resa("c", "2026-11-18"), // versement partiel, reste 150
  resa("d", "2026-11-27"), // annoncée, pas reçue
  resa("e", "2026-11-12"), // commission 0
  resa("f", "2026-12-04"), // passée, rien saisi
  resa("g", "2026-12-08"), // à venir
  resa("h", "2026-11-20", { statut: "annule" }), // annulée : exclue
  resa("i", "2026-11-21", { paye_sur_place: false }), // payée chez nous : exclue
  resa("j", "2026-11-22"), // dossier écarté : exclu
];
const nets = {
  a: { commission_prevue: 230, commission_recue: 230, commission_recue_le: "2026-10-10" },
  b: { commission_prevue: 420, commission_recue: 420, commission_recue_le: "2026-11-04" },
  c: { commission_prevue: 250, commission_recue: 100, commission_partielle_le: "2026-11-24" },
  d: { commission_prevue: 230 },
  e: { commission_prevue: 0 },
};
const netDe = (r) => nets[r.id] || null;
const lignes = lignesCommissions(reservations, netDe, { ecartees: new Set(["d-j"]), ajd: AJD });
const par = (id) => lignes.find((l) => l.cle === id);

test("les états : reçue, partielle (demandée), annoncée, sans commission, à demander, à venir", () => {
  assert.deepEqual(lignes.map((l) => [l.cle, l.etat]), [["a", "recue"], ["b", "recue"], ["c", "demandee"], ["d", "demandee"], ["e", "aucune"], ["f", "a_demander"], ["g", "prevue"]]);
  assert.ok(ETATS.every((e) => lignes.some((l) => l.etat === e)), "chaque état est essayé");
});

test("annulée, payée chez nous et dossier écarté n'apparaissent pas", () => {
  assert.equal(par("h"), undefined);
  assert.equal(par("i"), undefined);
  assert.equal(par("j"), undefined);
});

test("reçu et reste : un versement partiel compte pour reçu, le reste est ce qui manque", () => {
  assert.equal(par("c").recu, 100);
  assert.equal(par("c").reste, 150);
  assert.equal(par("d").reste, 230);
  assert.equal(par("a").reste, 0);
  assert.equal(par("e").reste, 0);
  assert.equal(par("f").reste, 0);
});

test("aucune limite de durée : octobre et novembre sont là", () => {
  assert.deepEqual(moisPresents(lignes).map((m) => m.mois), ["2026-12", "2026-11", "2026-10"]);
});

test("la recherche : accents, majuscules, mots dans le désordre", () => {
  const texteDe = (l) => ({ a: "Élodie Martin Krabi Airport", b: "Tom Becker Phuket", c: "Sara Conti Ao Nang", d: "Sara Conti Trang" }[l.cle] || "");
  const trouve = (q) => filtrerCommissions(lignes, { recherche: q, texteDe }).map((l) => l.cle);
  assert.deepEqual(trouve("elodie"), ["a"]);
  assert.deepEqual(trouve("KRABI martin"), ["a"]);
  assert.deepEqual(trouve("sara"), ["c", "d"]);
  assert.deepEqual(trouve("sara trang"), ["d"]);
  assert.deepEqual(trouve("zzz"), []);
  assert.equal(trouve("").length, lignes.length);
});

test("l'état et le mois se cumulent avec la recherche", () => {
  assert.deepEqual(filtrerCommissions(lignes, { etat: "recue" }).map((l) => l.cle), ["a", "b"]);
  assert.deepEqual(filtrerCommissions(lignes, { mois: "2026-11" }).map((l) => l.cle), ["b", "c", "d", "e"]);
  assert.deepEqual(filtrerCommissions(lignes, { etat: "demandee", mois: "2026-11" }).map((l) => l.cle), ["c", "d"]);
  assert.deepEqual(filtrerCommissions(lignes, { etat: "recue", mois: "2026-12" }), []);
});

test("le compte d'une puce est ce qu'elle montre", () => {
  const dansNovembre = filtrerCommissions(lignes, { mois: "2026-11" });
  const c = comptesParEtat(dansNovembre);
  assert.equal(c.toutes, 4);
  for (const e of ETATS) assert.equal(c[e], filtrerCommissions(dansNovembre, { etat: e }).length, `puce ${e}`);
});

test("chaque total égale la somme de la liste, et les mois s'additionnent au total", () => {
  const t = totauxCommissions(lignes);
  assert.deepEqual(t, { n: 7, recu: 230 + 420 + 100, attendu: 150 + 230 });
  const parMois = totauxParMois(lignes);
  assert.deepEqual(parMois.map((m) => m.mois), ["2026-12", "2026-11", "2026-10"]);
  assert.equal(parMois.reduce((s, m) => s + m.n, 0), t.n);
  assert.equal(parMois.reduce((s, m) => s + m.recu, 0), t.recu);
  assert.equal(parMois.reduce((s, m) => s + m.attendu, 0), t.attendu);
  // Une liste filtrée a ses propres totaux : ce que l'écran affiche, pas autre chose.
  assert.deepEqual(totauxCommissions(filtrerCommissions(lignes, { etat: "demandee" })), { n: 2, recu: 100, attendu: 380 });
  assert.deepEqual(totauxCommissions([]), { n: 0, recu: 0, attendu: 0 });
});

test("un service du jour reste « à venir » : la commission se demande le lendemain", () => {
  const l = lignesCommissions([resa("z", AJD)], () => null, { ajd: AJD });
  assert.equal(l[0].etat, "prevue");
});

test("le module ne touche ni l'écran ni la base", () => {
  const src = fs.readFileSync(new URL("../src/gestion/js/commissions-historique-calc.mjs", import.meta.url), "utf8");
  assert.ok(!/document\.|window\.|localStorage|fetch\(/.test(src));
});

// Cas relevés par la relecture indépendante du 07.12.2026.
import { aRecevoirParPartenaire, recuesParPartenaire, sommeRestes } from "../src/gestion/js/encaisser-calc.mjs";

test("une correction qui solde sans rien de reçu n'est pas « reçue » : comme recuesParPartenaire, elle est sans commission", () => {
  const rs = [resa("k", "2026-11-10")];
  const net = { commission_prevue: 0, commission_recue_le: "2026-11-12", commission_soldee_par_correction: true };
  const [l] = lignesCommissions(rs, () => net, { ajd: AJD });
  assert.equal(l.etat, "aucune");
  assert.equal(recuesParPartenaire(rs, () => net).length, 0);
  // Avec un montant réellement reçu, elle reste « reçue ».
  const [r] = lignesCommissions(rs, () => ({ ...net, commission_recue: 100 }), { ajd: AJD });
  assert.equal(r.etat, "recue");
});

test("une course sans date n'est pas perdue : à venir, comme dans À encaisser, et dans « sans date » par mois", () => {
  const rs = [resa("s", null), resa("t", "2026-11-03")];
  const net = (r) => (r.id === "s" ? { commission_prevue: 200 } : { commission_prevue: 100, commission_recue: 100, commission_recue_le: "2026-11-04" });
  const l = lignesCommissions(rs, net, { ajd: AJD });
  assert.equal(l.length, 2);
  const s = l.find((x) => x.cle === "s");
  assert.equal(s.etat, "prevue");
  assert.equal(s.date, "");
  const mois = totauxParMois(l);
  assert.deepEqual(mois.map((m) => m.mois), ["2026-11", ""]);
  assert.equal(mois.reduce((a, m) => a + m.attendu, 0), totauxCommissions(l).attendu);
  assert.deepEqual(moisPresents(l).map((m) => m.mois), ["2026-11", ""]);
});

test("le reste à recevoir est le même qu'À encaisser, y compris sur un service du jour ou à venir", () => {
  const rs = [resa("p", "2026-11-18"), resa("q", AJD), resa("r2", "2026-12-20"), resa("v", "2026-11-02")];
  const nets = { p: { commission_prevue: 250, commission_recue: 100, commission_partielle_le: "2026-11-24" }, q: { commission_prevue: 300 }, r2: { commission_prevue: 120 }, v: { commission_prevue: 90, commission_recue: 90, commission_recue_le: "2026-11-05" } };
  const netDe2 = (r) => nets[r.id] || null;
  const l = lignesCommissions(rs, netDe2, { ajd: AJD });
  const aEncaisser = aRecevoirParPartenaire(rs, netDe2, { ajd: AJD }).flatMap((p) => p.dossiers);
  assert.equal(totauxCommissions(l).attendu, sommeRestes(aEncaisser));
  assert.equal(totauxCommissions(l).attendu, 150 + 300 + 120);
  assert.equal(l.find((x) => x.cle === "q").reste, 300);
});

test("commission à 0 avec un versement : « demandée », reste 0, pas « partielle »", () => {
  const [l] = lignesCommissions([resa("m", "2026-11-10")], () => ({ commission_prevue: 0, commission_recue: 50 }), { ajd: AJD });
  assert.equal(l.etat, "demandee");
  assert.equal(l.reste, 0);
});
