// Lot Administration (MR-13, MR-16) : logique pure de l'écran Administration (src/gestion/js/admin-calc.mjs) et accroches de admin.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { refusCreation, codePris, nettoyer, droitsOuverts, codeLibre, erreursEntreprise, deviseProposee, ACTIVITES, modeleDeLActivite, rolePropose, resumeRole, adresseConnue, emailPlausible, etatInvitation } from "../src/gestion/js/admin-calc.mjs";
import { droitsProposes } from "../src/gestion/js/droits.mjs";
import { finDuLien, HEURES_LIEN, invitationsPermises, INVITATIONS_PAR_JOUR, annulationPermise, lireDemande } from "../supabase/functions/invitation/calc.js";
import { HEURES_LIEN as HEURES_ECRAN, messageLien } from "../src/gestion/js/compte-calc.mjs";

const admin = fs.readFileSync(new URL("../src/gestion/js/views/admin.mjs", import.meta.url), "utf8");

test("code d'entreprise : tiré du nom, jamais en double, toujours accepté par la base", () => {
  assert.equal(codeLibre("Agence Bleue", []), "agence-bleue");
  assert.equal(codeLibre("Agence Bleue", [{ slug: "agence-bleue" }]), "agence-bleue-2");
  assert.equal(codeLibre("Agence Bleue", [{ slug: "agence-bleue" }, { slug: "agence-bleue-2" }]), "agence-bleue-3");
  for (const n of ["Éàü Çà", "!!!", "  ", "x".repeat(200), "Île-de-France 2", "Ko Phi Phi / Krabi"]) assert.match(codeLibre(n, []), /^[a-z0-9][a-z0-9-]{0,39}$/, n);
});

test("nouvelle entreprise : une erreur par champ, nom unique sans tenir compte de la casse", () => {
  assert.deepEqual(Object.keys(erreursEntreprise({})).sort(), ["activite", "devise", "nom"]);
  assert.deepEqual(erreursEntreprise({ nom: "Neuve", activite: "autre", devise: "EUR" }, [{ nom: "Ancienne" }]), {});
  assert.ok(erreursEntreprise({ nom: " ancienne ", activite: "autre", devise: "EUR" }, [{ nom: "Ancienne" }]).nom);
  assert.ok(erreursEntreprise({ nom: "x".repeat(121), activite: "autre", devise: "EUR" }).nom);
});

test("devise proposée : celle de l'organisation, sinon celle commune aux entreprises, jamais devinée", () => {
  const proposees = ["EUR", "USD", "CHF"];
  assert.equal(deviseProposee({ organisation: { devise: "chf" }, proposees }), "CHF");
  assert.equal(deviseProposee({ organisation: {}, entites: [{ id: "a" }, { id: "b" }], reglages: { a: { devise: "EUR" }, b: { devise: "EUR" } }, proposees }), "EUR");
  assert.equal(deviseProposee({ organisation: {}, entites: [{ id: "a" }, { id: "b" }], reglages: { a: { devise: "EUR" }, b: { devise: "USD" } }, proposees }), "");
  assert.equal(deviseProposee({ organisation: { devise: "XYZ" }, proposees }), "");
});

test("activités : quatre choix dans les mots de l'agence, « autre » sans modèle", () => {
  assert.deepEqual(ACTIVITES.map((a) => a.id), ["travel_planner", "tour_agency", "transfers", "autre"]);
  assert.equal(modeleDeLActivite("autre"), null);
  assert.equal(modeleDeLActivite("tour_agency"), "tour_agency");
  assert.equal(modeleDeLActivite("inconnu"), null);
  for (const a of ACTIVITES) assert.doesNotMatch(JSON.stringify(a), /slug|modèle|entité|uuid|Lanta|Krabi|Zwald|WhatsApp/i);
});

test("rôle proposé : le plus porté de l'entreprise, jamais l'administration, l'Éditeur à défaut", () => {
  const roles = [
    { id: "a", entite_id: "e", nom: "Administrateur", systeme: true, tous_droits: true },
    { id: "ed", entite_id: "e", nom: "Éditeur", systeme: true },
    { id: "lec", entite_id: "e", nom: "Lecteur", systeme: true },
    { id: "x", entite_id: "autre", nom: "Éditeur", systeme: true },
  ];
  assert.equal(rolePropose("e", roles, []).id, "ed");
  assert.equal(rolePropose("e", roles, [{ entite_id: "e", role_id: "lec" }, { entite_id: "e", role_id: "a" }, { entite_id: "e", role_id: "a" }]).id, "lec");
  assert.equal(rolePropose("e", roles, [{ entite_id: "e", role_id: "lec" }, { entite_id: "e", role_id: "ed" }]).id, "ed");
  assert.equal(rolePropose("vide", roles, []), null);
});

test("résumé d'un rôle : lu dans ses permissions, groupes masqués jamais nommés", () => {
  const proposes = droitsProposes("excursions");
  const lecteur = resumeRole({ permissions: ["clients.lire", "dossiers.lire"], portee: "mes_dossiers" }, proposes, { masques: ["WhatsApp"] });
  assert.deepEqual(lecteur.voit, ["Clients", "Dossiers"]);
  assert.ok(lecteur.pas.includes("Finances") && !lecteur.pas.includes("WhatsApp"));
  assert.equal(lecteur.montants, false);
  assert.equal(lecteur.sesDossiers, true);
  const tout = resumeRole({ tous_droits: true }, proposes);
  assert.equal(tout.tout, true);
  assert.deepEqual(tout.pas, []);
});

test("adresse déjà connue : membre ou invitation en attente ; une autre organisation n'est jamais visible", () => {
  const profils = [{ user_id: "1", email: "Nina@Agence.test" }, { user_id: "2", email: "neuf@agence.test" }];
  assert.equal(adresseConnue(" nina@agence.test ", profils, []).etat, "membre");
  assert.equal(adresseConnue("neuf@agence.test", profils, [{ user_id: "2" }]).etat, "en_attente");
  assert.equal(adresseConnue("ailleurs@autre.test", profils, []), null);
  assert.ok(emailPlausible("a@b.co") && !emailPlausible("a@b") && !emailPlausible("a b@c.de"));
});

test("invitation en attente : valable, expirée ou date inconnue ; fin du lien écrite par la fonction", () => {
  const t = new Date("2026-12-01T10:00:00Z");
  assert.equal(etatInvitation({ expire_le: "2026-12-01T10:30:00Z" }, t), "valable");
  assert.equal(etatInvitation({ expire_le: "2026-12-01T09:59:00Z" }, t), "expiree");
  assert.equal(etatInvitation({}, t), "inconnue");
  assert.equal(finDuLien(t), new Date(t.getTime() + HEURES_LIEN * 3600e3).toISOString());
});

test("admin.mjs : ni terme interne, ni lieu, ni WhatsApp, ni « administratrice » dans un texte visible (MR-04, MR-08, MR-13)", () => {
  const textes = [...admin.matchAll(/\btr\(\s*"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]).join("\n");
  assert.doesNotMatch(textes, /Supabase|WhatsApp|thaï|administratrice|Code court|slug|Lanta|Krabi|Zwald/i);
  assert.doesNotMatch(admin, /wa\.me/);
  assert.doesNotMatch(admin, /pattern: "\[a-z0-9-\]\+"/, "plus de motif rejeté par le navigateur");
});

test("admin.mjs : nouvelle entreprise idempotente, invitation sans accès confirmée, accroche de la PR 393 sans HTML", () => {
  assert.match(admin, /const cle = typeof crypto !== "undefined" && crypto\.randomUUID \? crypto\.randomUUID\(\) : null;/);
  assert.match(admin, /if \(envoi\) return envoi;/);
  assert.match(admin, /if \(!choisis\.length && !\(await confirmerSansAcces\(\)\)\)/);
  // R398-05 : « Choisir un accès » est le bouton principal et a le focus ; fermer la fenêtre ne crée rien.
  const sansAcces = admin.slice(admin.indexOf("const confirmerSansAcces"), admin.indexOf("const confirmerSansAcces") + 1500);
  assert.ok(sansAcces.includes('class: "principal", "data-autofocus": true, "data-sans-attente": true, onclick: () => (rendre(false), fermer()) }, tr("Choisir un accès")'));
  assert.ok(sansAcces.includes('class: "secondaire", "data-sans-attente": true, onclick: () => (rendre(true), fermer()) }, tr("Créer sans accès")'));
  assert.match(sansAcces, /ferme: \(\) => rendre\(false\)/);
  assert.match(admin, /export function nouveauClientModal\(apres = \(\) => \{\}, pre = \{\}\)/);
  const bloc = admin.slice(admin.indexOf("export function nouveauClientModal"), admin.indexOf("export function reprendreClientModal"));
  assert.doesNotMatch(bloc, /innerHTML|insertAdjacentHTML|outerHTML/);
  for (const id of ["nc-organisation", "nc-modele", "nc-nom", "nc-email", "nc-langue"]) assert.ok(bloc.includes(`"${id}"`), id);
});

test("R398-01 : les droits d'un module que l'agence n'a pas ne sont ni proposés ni nommés (Banque, WhatsApp, Salaires)", () => {
  const proposes = droitsProposes("excursions");
  const sans = droitsOuverts(proposes, { reglages: { fonctionnement: "excursions" }, options: [] });
  for (const prefixe of ["banque.", "whatsapp.", "salaires."]) assert.ok(!sans.some((p) => p.code.startsWith(prefixe)), prefixe);
  const resume = resumeRole({ permissions: ["clients.lire"] }, sans);
  assert.ok(![...resume.voit, ...resume.pas].some((g) => /Banque|WhatsApp|Salaires/.test(g)), JSON.stringify(resume));
  const avec = droitsOuverts(proposes, { reglages: { fonctionnement: "excursions", modules: { salaires: true } }, options: ["banque", "whatsapp"] });
  for (const prefixe of ["banque.", "whatsapp.", "salaires."]) assert.ok(avec.some((p) => p.code.startsWith(prefixe)), prefixe);
  const pose = droitsOuverts(proposes, { reglages: { fonctionnement: "excursions" }, options: [] }, (c) => c === "banque.voir");
  assert.ok(pose.some((p) => p.code === "banque.voir"), "un droit déjà posé reste, pour pouvoir le retirer");
  assert.ok(sans.some((p) => p.code === "clients.lire"), "les droits communs restent");
});

test("R398-07 : un nom invisible, de contrôle ou de direction est nettoyé à l'écran et refusé s'il ne reste rien", () => {
  assert.equal(nettoyer("\u200b"), "");
  assert.equal(nettoyer("Agence\u202e\u0007 Bleue"), "Agence Bleue");
  assert.ok(erreursEntreprise({ nom: "\u200b\u200b", activite: "autre", devise: "EUR" }).nom);
  assert.deepEqual(erreursEntreprise({ nom: "Agence\u202e", activite: "autre", devise: "EUR" }), {});
});

test("R398-09 : la demande d'essai ouvre « Nouveau client » par son paramètre pre, plus par les identifiants de champs", () => {
  const essai = fs.readFileSync(new URL("../src/gestion/js/views/demandes-essai.mjs", import.meta.url), "utf8");
  assert.match(essai, /nouveauClientModal\(apres, preremplissage\(d\)\)/);
  assert.doesNotMatch(essai, /getElementById\("nc-/);
  const bloc = admin.slice(admin.indexOf("export function nouveauClientModal"), admin.indexOf("export function reprendreClientModal"));
  for (const champ of ["organisation", "nom", "email"]) assert.match(bloc, new RegExp(`propre\\(pre\\.${champ}, \\d+\\)`), champ);
  assert.match(bloc, /MODELES\.some\(\(m\) => m\.id === pre\.modele\)/);
  assert.match(bloc, /LANGUES\.some\(\(l\) => l\.code === pre\.langue\)/);
});

test("R398-10 : une seule durée de lien, la même pour la fonction, l'écran, la démo et le message envoyé", () => {
  assert.equal(HEURES_ECRAN, HEURES_LIEN);
  assert.match(messageLien({ lien: "https://x", langue: "fr", type: "invite" }), new RegExp(`reste valable ${HEURES_LIEN} heures`));
  assert.doesNotMatch(admin, /expire vite/);
  const demo = fs.readFileSync(new URL("../src/gestion/js/store-local.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(demo, /24 \* 3600e3/);
});

test("R398-11 : code toujours valide (40 au plus, même après 999 homonymes ou au hasard) et chaque refus dit en phrase de l'écran", () => {
  const pris = [{ slug: "x".repeat(32) }, ...Array.from({ length: 998 }, (_, i) => ({ slug: `${"x".repeat(32)}-${i + 2}` }))];
  for (const c of [codeLibre("x".repeat(80), pris), codeLibre("Agence Bleue", [], "AbC123xyz"), codeLibre("Agence Bleue", [], "!!!")]) assert.match(c, /^[a-z0-9][a-z0-9-]{0,39}$/, c);
  assert.notEqual(codeLibre("Agence", [], "a1"), codeLibre("Agence", [], "b2"));
  assert.ok(codePris({ code: "23505", message: "code_pris" }) && !codePris({ code: "23505", message: "nom_pris" }));
  assert.equal(refusCreation({ code: "23505", message: "nom_pris" }).champ, "nom");
  assert.equal(refusCreation({ code: "22023", message: "devise_invalide" }).champ, "devise");
  for (const err of [{ code: "42501", message: "Réservé à l'administration" }, { code: "22023", message: "Code court invalide" }, { message: "boum" }]) {
    const r = refusCreation(err);
    assert.equal(r.champ, null);
    assert.doesNotMatch(r.texte, /code|22023|42501|boum/i);
  }
});

test("R398-12 : quota de 50 invitations par organisation et par 24 heures, refusé avant tout compte créé", () => {
  assert.equal(INVITATIONS_PAR_JOUR, 50);
  assert.ok(invitationsPermises(0) && invitationsPermises(49) && !invitationsPermises(50) && invitationsPermises(null));
  const fonction = fs.readFileSync(new URL("../supabase/functions/invitation/index.ts", import.meta.url), "utf8");
  const avant = fonction.indexOf("invitationsPermises(envoyees)");
  assert.ok(avant > 0 && avant < fonction.indexOf('generateLink({ type: "invite", email: lu.email, options: { redirectTo: lu.retour } })'), "le quota est compté avant la création du compte");
  assert.match(fonction, /\.eq\("organisation_id", organisation\)\.eq\("table_name", "comptes"\)\.eq\("action", "invite"\)/);
  assert.match(admin, /r\.erreur === "trop_invitations"/);
});

test("R398-13 : l'erreur du choix d'activité est reliée à chaque bouton radio", () => {
  assert.match(admin, /r\.setAttribute\("aria-describedby", `\$\{choix\.id\}-erreur`\)/);
  assert.match(admin, /r\.removeAttribute\("aria-describedby"\)/);
});

test("R398-14 : annuler une invitation ne supprime jamais un compte qui s'est connecté", () => {
  assert.ok(annulationPermise({ last_sign_in_at: null }) && !annulationPermise({ last_sign_in_at: "2026-12-02T08:00:00Z" }) && !annulationPermise(null));
  const id = "11111111-2222-4333-8444-555555555555";
  assert.deepEqual(lireDemande({ action: "annuler_invitation", user_id: id }), { ok: true, action: "annuler_invitation", userId: id });
  assert.equal(lireDemande({ action: "annuler_invitation", user_id: "x" }).ok, false);
  const fonction = fs.readFileSync(new URL("../supabase/functions/invitation/index.ts", import.meta.url), "utf8");
  assert.ok(fonction.indexOf("annulationPermise(u.user)") < fonction.indexOf("admin.auth.admin.deleteUser(lu.userId)"), "contrôle avant la suppression");
  assert.match(admin, /action: "annuler_invitation"/);
});
