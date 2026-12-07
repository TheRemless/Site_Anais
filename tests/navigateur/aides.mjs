// Ce que partagent les essais : la démo ouverte à une heure fixe, tout incident noté avec l'écran où il arrive, et le passage d'un écran à
// l'autre sans attente fixe.
import fs from "node:fs";
import path from "node:path";
import { test as base, expect } from "@playwright/test";
import { RACINE } from "./construire.mjs";
import { definirLangue, pretLangue, trDans } from "../../src/gestion/js/i18n.mjs";
import { EN } from "../../src/gestion/js/i18n-en.mjs";

// Le dictionnaire anglais de l'outil ; le stockage du navigateur n'existe pas ici.
definirLangue("en");
await pretLangue();
export { expect };
// Mercredi 2 décembre 2026, 10 h à Koh Lanta : les données de la démo sont relatives à ce jour.
export const MAINTENANT = new Date("2026-12-02T10:00:00+07:00");
export const ORDINATEUR = { width: 1440, height: 900 };
export const TELEPHONE = { width: 390, height: 844 };
export const CLES = { "?demo": "gestion-zwald-demo-v13", "?demo=agence": "gestion-demo-agence-v2" };

// Les textes du code (tr, N_) qui n'ont pas d'entrée dans le dictionnaire anglais.
const SANS_TRADUCTION = (() => {
  const dossiers = ["src/gestion/js", "src/gestion/js/views"].map((d) => path.join(RACINE, d));
  const textes = new Set();
  for (const d of dossiers) for (const f of fs.readdirSync(d)) if (f.endsWith(".mjs") && !f.startsWith("i18n")) for (const m of fs.readFileSync(path.join(d, f), "utf8").matchAll(/\b(?:tr|N_)\(\s*"((?:[^"\\]|\\.)*)"/g)) textes.add(JSON.parse(`"${m[1]}"`));
  return [...textes].filter((x) => !(x in EN));
})();

export class Gestion {
  constructor(page, langue = "fr") {
    this.page = page;
    this.langue = langue;
    this.ou = "ouverture";
    this.incidents = [];
    // Messages que l'essai provoque exprès : l'outil a raison de les montrer.
    this.admis = [];
    const noter = (quoi) => this.incidents.push(`${this.ou} : ${quoi}`);
    page.on("console", (m) => m.type() === "error" && noter(`console : ${m.text()}`));
    page.on("pageerror", (e) => noter(`erreur JavaScript : ${e.message}`));
    page.on("response", (r) => r.status() >= 400 && noter(`${r.status()} ${r.url()}`));
    page.on("requestfailed", (r) => r.failure()?.errorText !== "net::ERR_ABORTED" && noter(`requête en échec ${r.url()}`));
  }
  // Un texte de l'interface dans la langue de l'essai, par le dictionnaire de l'outil : un libellé renommé se renomme ici, pas deux fois.
  t(fr, vars) {
    // Sans traduction, l'outil et l'essai afficheraient tous deux le français et tomberaient d'accord (R433-03).
    if (this.langue === "en" && !(fr in EN)) this.incidents.push(`${this.ou} : « ${fr} » n'a pas de traduction anglaise`);
    return trDans(this.langue, fr, vars);
  }
  async preparer() {
    await this.page.clock.setFixedTime(MAINTENANT);
    // La démo ne sort jamais du navigateur : toute autre adresse est coupée et notée.
    await this.page.route((u) => u.hostname !== "127.0.0.1", (r) => (this.incidents.push(`${this.ou} : appel extérieur ${r.request().url()}`), r.abort()));
    await this.page.addInitScript((l) => localStorage.getItem("gestion-langue") || localStorage.setItem("gestion-langue", l), this.langue);
  }
  async demo(recherche = "?demo", { dossier = "/gestion/", adresse = "" } = {}) {
    this.ou = `${dossier === "/gestion/" ? "" : dossier}${recherche}${adresse}`;
    await this.page.goto(`${dossier}${recherche}${adresse}`);
    await expect(this.page.locator("#app h1").first()).toBeVisible({ timeout: 30_000 });
  }
  // Fait `action` et attend un écran neuf. `marque` : ce qui doit être remplacé (l'écran, ou toute la coque au changement de personne).
  async neuf(action, marque = "#principal > *") {
    await this.page.evaluate((s) => document.querySelectorAll(s).forEach((n) => (n.dataset.vu = "1")), marque);
    await action();
    await this.page.waitForFunction(() => {
      const n = document.querySelector("#principal") ? document.querySelector("#principal > *") : document.querySelector("#app > *");
      return n && !n.closest("[data-vu]") && !!document.querySelector("#app h1") && (n.dataset.route !== undefined || n.classList.contains("vide") || !document.querySelector(".coque"));
    });
  }
  hash() {
    return this.page.evaluate(() => location.hash || "#/");
  }
  async aller(adresse) {
    this.ou = `${this.ici || ""} ${adresse}`.trim();
    const ici = await this.hash();
    if (ici === adresse) return;
    // Un écran à deux volets (Assistant, WhatsApp) prend lui-même un changement d'adresse sur sa route, sans être refait : on repasse par l'accueil.
    const route = (a) => a.split(/[/?]/)[1];
    if (route(ici) === route(adresse)) await this.neuf(() => this.page.evaluate(() => (location.hash = "#/")));
    await this.neuf(() => this.page.evaluate((a) => (location.hash = a), adresse));
  }
  utilisateurs() {
    return this.page.locator("#demo-utilisateur option").evaluateAll((o) => o.map((x) => ({ id: x.value, nom: x.textContent })));
  }
  async utilisateur(id) {
    const choix = this.page.locator("#demo-utilisateur");
    if ((await choix.inputValue()) !== id) await this.neuf(() => choix.selectOption(id), "#app > *");
  }
  entreprises() {
    return this.page.locator("#entite-menu option").evaluateAll((o) => o.map((x) => x.textContent));
  }
  async entreprise(nom) {
    const choix = this.page.locator("#entite-menu, #entite-haut").locator("visible=true");
    // La fiche dossier a sa propre barre au téléphone (data-tete-propre, refonte fidèle du 07.12.2026) : le choix de l'entreprise se fait depuis l'accueil.
    if (!(await choix.count())) await this.aller("#/");
    if ((await choix.evaluate((s) => s.selectedOptions[0].textContent)) !== nom) await this.neuf(() => choix.selectOption({ label: nom }), "#app > *");
  }
  menu() {
    return this.page.locator(".menu-ecrans a").evaluateAll((l) => l.map((a) => ({ adresse: a.getAttribute("href"), nom: a.querySelector("span").textContent })));
  }
  donnees(recherche = "?demo") {
    return this.page.evaluate((cle) => JSON.parse(localStorage.getItem(cle)), CLES[recherche]);
  }
  dialogue() {
    return this.page.getByRole("dialog").last();
  }
  bouton(fr, dans = this.page.locator("main")) {
    return dans.getByRole("button", { name: this.t(fr), exact: true });
  }
  // En anglais, aucun texte français du code sans traduction à l'écran. Vide tant que le dictionnaire est complet.
  async sansFrancais() {
    if (!SANS_TRADUCTION.length) return;
    const vus = await this.page.evaluate((liste) => {
      const cherches = new Set(liste);
      const vus = new Set();
      const noter = (x) => cherches.has((x || "").trim()) && vus.add(x.trim());
      const marche = document.createTreeWalker(document.getElementById("app"), NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
      while (marche.nextNode()) {
        const n = marche.currentNode;
        if (n.nodeType === Node.TEXT_NODE) noter(n.data);
        else for (const a of ["aria-label", "title", "placeholder"]) noter(n.getAttribute(a));
      }
      return [...vus];
    }, SANS_TRADUCTION);
    for (const x of vus) this.incidents.push(`${this.ou} : « ${x} » affiché en français dans l'interface anglaise`);
  }
  // L'écran affiché : un titre, aucun bandeau d'erreur, aucune valeur ratée dans le texte.
  async sain() {
    if ((await this.page.evaluate(() => document.documentElement.lang)) === "en") await this.sansFrancais();
    const e = await this.page.evaluate(() => {
      const visible = (n) => n.getClientRects().length > 0;
      // Les écrans sans menu (éditeur du logiciel, demande d'essai) n'ont pas de <main>.
      const principal = document.querySelector("main") || document.getElementById("app");
      return {
        titre: document.title,
        // Sur téléphone, une conversation ouverte a son nom en h2 et la liste, avec le h1, est cachée.
        h1: [...principal.querySelectorAll("h1, h2")].filter(visible).map((n) => n.textContent.trim())[0] || "",
        erreurs: [...document.querySelectorAll("#app [role=alert], #toasts .erreur")].filter(visible).map((n) => n.textContent.trim()).filter(Boolean),
        rates: (principal.innerText.match(/\b(undefined|NaN|Invalid Date)\b|\[object \w+\]/g) || []).slice(0, 3),
      };
    });
    const tete = [this.t("Cet écran n'a pas pu s'afficher"), ""];
    if (tete.includes(e.h1)) this.incidents.push(`${this.ou} : titre « ${e.h1} »`);
    if (!e.titre.trim() || /undefined/.test(e.titre)) this.incidents.push(`${this.ou} : titre d'onglet « ${e.titre} »`);
    e.erreurs = e.erreurs.filter((x) => !this.admis.includes(x));
    if (e.erreurs.length) this.incidents.push(`${this.ou} : bandeau d'erreur « ${e.erreurs.join(" | ")} »`);
    if (e.rates.length) this.incidents.push(`${this.ou} : « ${e.rates.join(", ")} » dans le texte`);
  }
}

// Chaque essai reçoit sa démo ; à la fin, la liste des incidents doit être vide.
export const test = base.extend({
  langue: ["fr", { option: true }],
  gestion: async ({ page, langue }, use) => {
    const g = new Gestion(page, langue);
    await g.preparer();
    await use(g);
    expect(g.incidents, "incidents relevés pendant l'essai").toEqual([]);
  },
});

// La table des routes de app.mjs, lue dans sa source : une route ajoutée sans adresse d'essai fait échouer adresses.spec.mjs.
export function routes() {
  const source = fs.readFileSync(path.join(RACINE, "src/gestion/js/app.mjs"), "utf8");
  const table = source.slice(source.indexOf("const ROUTES = ["), source.indexOf("\n];", source.indexOf("const ROUTES = [")));
  const lues = [...table.matchAll(/^ {2}\[\/(.+)\/, "([\w-]+)",/gm)].map((m) => ({ motif: new RegExp(m[1]), cle: m[2] }));
  const lignes = table.split("\n").filter((l) => /^ {2}\[/.test(l)).length;
  if (!lues.length || lues.length !== lignes) throw new Error(`table des routes de app.mjs : ${lues.length} lues sur ${lignes}`);
  return lues;
}
