// Droits sensibles (migration 256) : liste de départ identique en base et dans l'outil, réglage de l'éditeur.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { DEPART, listeEnVigueur, choixDe, aEnregistrer, parGroupe } from "../src/gestion/js/droits-sensibles-calc.mjs";
import { PERMISSIONS, TOUTES_PERMISSIONS } from "../src/gestion/js/defauts.mjs";

const choixPour = (l) => Object.fromEntries(TOUTES_PERMISSIONS.map((c) => [c, choixDe(l, c)]));

test("la liste de départ est la même en base et dans l'outil, et ne nomme que des droits du catalogue", () => {
  const sql = fs.readFileSync("docs/gestion/migration-256-droits-sensibles.sql", "utf8");
  const bloc = sql.slice(sql.indexOf("with depart (personne, role)"), sql.indexOf("regle as ("));
  const [personne, role] = [...bloc.matchAll(/array\[([^\]]+)\]/g)].map((m) => m[1].match(/'([^']+)'/g).map((x) => x.slice(1, -1)));
  assert.deepEqual([personne, role], [[...DEPART.personne], [...DEPART.role]]);
  for (const c of [...personne, ...role]) assert.ok(TOUTES_PERMISSIONS.includes(c), c);
});

test("les droits d'écran, hors catalogue de la base, sont ceux que la base accepte dans un rôle", () => {
  const sql = fs.readFileSync("docs/gestion/migration-256-droits-sensibles.sql", "utf8");
  const acceptes = [...sql.matchAll(/x <> '([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual(acceptes, PERMISSIONS.filter((p) => p.interface).map((p) => p.code));
});

test("réglage : aller et retour, liste de départ enregistrée vide, valeur abîmée ignorée", () => {
  assert.deepEqual(aEnregistrer(choixPour(listeEnVigueur(null))), {});
  const v = { personne: ["clients.supprimer"], role: ["finances.voir"] };
  assert.deepEqual(aEnregistrer(choixPour(listeEnVigueur(v))), v);
  for (const x of [null, {}, { personne: "x" }, []]) assert.deepEqual(listeEnVigueur(x), listeEnVigueur(DEPART));
  assert.deepEqual(listeEnVigueur({ personne: ["inconnu.x", "exports.faire"], role: ["exports.faire"] }), { personne: ["exports.faire"], role: [] });
  assert.deepEqual(parGroupe().flatMap((g) => g.droits.map((d) => d.code)).sort(), [...TOUTES_PERMISSIONS].sort());
});

test("écran : réservé à l'éditeur, rien ne s'enregistre avant la lecture du réglage", () => {
  const vue = fs.readFileSync("src/gestion/js/views/droits-sensibles-editeur.mjs", "utf8");
  assert.match(vue, /if \(!\(etat\.moi && etat\.moi\.plateforme\)/);
  assert.match(vue, /disabled: true, onclick: enregistrer/);
});
