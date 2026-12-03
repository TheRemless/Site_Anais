// Le relevé de la fiduciaire : par partenaire, la date de chaque mouvement bancaire et la commission. Rien qui ne soit passé en banque.
import { test } from "node:test";
import assert from "node:assert/strict";
import { lignesBanque, parPartenaire, partAgence, paginer, hauteurGroupe } from "../src/gestion/js/releve-banque-calc.mjs";

const A = { id: "a", nom: "Alpha", adresse: "1 rue" };
const Z = { id: "z", nom: "Zeta", adresse: "" };
const nets = new Map([
  ["n1", { partenaire: Z }], ["n2", { partenaire: Z }], ["n3", { partenaire: A }],
  ["n4", { partenaire: A, net_prevu: 1000, net_paye: 1000, part: 200 }],
]);
const part = (mouvement_id, cible, cible_id, montant, statut = "valide") => ({ mouvement_id, cible, cible_id, montant, statut });
const mv = (id, date, montant, rang = 1) => ({ id, date, montant, rang });

test("un mouvement groupé fait une ligne, un net donne la part de l'agence, le reste n'y est pas", () => {
  const comptes = [{
    mouvements: [mv("m1", "2026-11-10", 900), mv("m2", "2026-11-05", -400, 2), mv("m3", "2026-11-20", -600), mv("m4", "2026-11-21", 50), mv("m5", "2026-12-01", 70)],
    rapprochements: [part("m1", "commission", "n1", 600), part("m1", "commission", "n2", 300), part("m2", "net", "n4", 400), part("m3", "net", "n4", 600), part("m4", "commission", "n3", 50, "propose"), part("m5", "commission", "n3", 70), part("m4", "commission", "autre-entreprise", 50), part("m4", "paiement", "n3", 50)],
  }];
  const r = parPartenaire(lignesBanque({ mois: "2026-11", comptes, nets }));
  assert.deepEqual(r.groupes.map((g) => [g.nom, g.lignes, g.total]), [
    ["Alpha", [{ date: "2026-11-05", commission: 80 }, { date: "2026-11-20", commission: 120 }], 200],
    ["Zeta", [{ date: "2026-11-10", commission: 900 }], 900],
  ]);
  assert.deepEqual([r.total, r.mouvements], [1100, 3]);
});

test("part de l'agence : ce qui est facturé, sinon vente moins remise moins net", () => {
  assert.equal(partAgence({ deja_facture: 900, montant_vente: 1, net_paye: 5 }), 900);
  assert.equal(partAgence({ deja_facture: 0, montant_vente: 4200, remise: 100, net_prevu: 3300, net_paye: 3300 }), 800);
  assert.equal(partAgence({ deja_facture: 0, montant_vente: 100, net_paye: 300 }), 0);
  assert.equal(partAgence({ deja_facture: 0, dossier_annule: true, montant_vente: 100, net_paye: 10 }), 0);
  assert.equal(partAgence(null), 0);
});

test("pages : aucune ligne perdue ni en double, un partenaire n'est coupé que s'il dépasse une page", () => {
  let graine = 7;
  const alea = (n) => ((graine = (graine * 16807) % 2147483647), graine % n);
  for (let tour = 0; tour < 300; tour++) {
    const groupes = Array.from({ length: 1 + alea(40) }, (_, i) => ({ nom: `P${i}`, total: 1, lignes: Array.from({ length: 1 + (alea(12) ? alea(8) : alea(130)) }, (_, j) => ({ date: `${i}-${j}`, commission: 1 })) }));
    const pages = paginer(groupes, { premiere: 41, suivantes: 44 });
    assert.deepEqual(pages.flat().flatMap((g) => g.lignes.map((l) => l.date)), groupes.flatMap((g) => g.lignes.map((l) => l.date)));
    pages.forEach((p, i) => {
      assert.ok(p.length, "aucune page vide");
      assert.ok(p.reduce((s, g) => s + Math.max(2, g.lignes.length + (g.sousTotal ? 1 : 0)), 0) <= (i ? 44 : 41), `page ${i + 1} trop pleine`);
    });
    for (const g of groupes) if (hauteurGroupe(g) <= 41) assert.equal(pages.flat().filter((x) => x.nom === g.nom).length, 1);
  }
});
