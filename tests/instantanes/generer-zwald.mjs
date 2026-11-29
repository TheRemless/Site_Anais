// Instantanés Zwald du lot L5 (prompt de l'agent, tri et textes WhatsApp envoyés à Claude). Version prise sur master f48c600f, avant le
// lot : signatures de master, réglages d'avant la migration 158 (zwald-reglages-avant.json).
//   node tests/instantanes/generer-zwald.mjs --ecrire   (réécrit les fichiers zwald-*.txt)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { consignes } from "../../supabase/functions/agent/prompt.js";
import { blocApporteur } from "../../supabase/functions/agent/apporteur.js";
import { demandeTri, promptPreparation } from "../../supabase/functions/whatsapp/proposer.js";
import { parametresPromesse, parametresResume } from "../../supabase/functions/whatsapp/suivi.js";
import { blocTon } from "../../supabase/functions/whatsapp/ton.js";

const ICI = path.dirname(fileURLToPath(import.meta.url));
export const AVANT = JSON.parse(fs.readFileSync(path.join(ICI, "zwald-reglages-avant.json"), "utf8"));
const NOMS = { ztp: "Zwald Travel Planner", secret: "Secret Travel & Tour", taxi: "VIP Taxi Lanta" };
const lieu = (r) => r.assistant_voix.lieu;
const qui = (r) => r.responsable.prenom;

export const MESSAGES = [
  { id: "m1", sens: "entrant", texte: "Hello, we are 4 people at Pimalai, can we book a transfer to Krabi airport on 3rd December?", envoye_le: "2026-11-29T02:00:00Z" },
  { id: "m2", sens: "sortant", texte: "Hello! Yes of course, what time is your flight?", envoye_le: "2026-11-29T02:05:00Z" },
  { id: "m3", sens: "entrant", texte: "Flight FD3217 at 14:30. Also do you have a 4 islands tour?", envoye_le: "2026-11-29T02:07:00Z" },
  { id: "m4", sens: "sortant", texte: "Customer: 2 pax tomorrow, are you available at 9am?", envoye_le: "2026-11-29T02:09:00Z" },
];

// `R` : les réglages par entreprise ; `appels` : comment chaque fonction est appelée (master ou après le lot).
export function generer(R, appels = {}) {
  const unifie = (actif) => ({ entreprises: [actif, actif === "secret" ? "taxi" : "secret"].map((s) => ({ nom: NOMS[s], slug: s, reglages: R[s] })) });
  // langueLocale et pays : ce que la fonction passe pour Zwald (organisations.pays = TH) ; master les ignore.
  const c = (slug, opts = {}) => consignes({ entreprise: NOMS[slug], reglages: R[slug], lieu: lieu(R[slug]), prenomEquipe: qui(R[slug]), langueLocale: "thaï", ...opts });
  const out = {};
  out["prompt-ztp"] = c("ztp", { partenaires: true, nets: true, vouchers: true });
  out["prompt-ztp-sans-nets"] = c("ztp", { partenaires: true, nets: false });
  out["prompt-secret"] = c("secret", { partenaires: true, nets: true, whatsapp: true, vouchers: true });
  out["prompt-taxi"] = c("taxi", { partenaires: true, nets: true, whatsapp: true, vouchers: true });
  out["prompt-secret-unifie"] = c("secret", { partenaires: true, nets: true, whatsapp: true, vouchers: true, unifie: unifie("secret") });
  out["prompt-taxi-unifie"] = c("taxi", { partenaires: true, nets: false, whatsapp: true, unifie: unifie("taxi") });
  out["prompt-secret-regles-vides"] = consignes({ entreprise: NOMS.secret, reglages: R.secret_regles_vides, lieu: "Koh Lanta", prenomEquipe: "Nani", langueLocale: "thaï" });
  const fiches = [{ id: "11111111-1111-4111-8111-111111111111", entite_id: "e-secret", entreprise: "secret", nom: "Jade" }];
  const entites = [{ id: "e-secret", slug: "secret", nom: NOMS.secret }, { id: "e-taxi", slug: "taxi", nom: NOMS.taxi }];
  const app = appels.apporteur || ((info, o) => blocApporteur(info, o));
  out["apporteur-unifie"] = app({ nom: "Jade", ref: "A-11111111", fiches, entites }, { qui: "Nani", unifie: true }, R);
  out["apporteur-sans-fiche"] = app({ nom: "", ref: null, fiches: [], entites: entites.slice(0, 1) }, { qui: "Nani", unifie: false }, R);
  const tri = appels.tri || ((messages, o) => demandeTri(messages, o));
  out["tri-a-trier"] = tri(MESSAGES, { aTrier: true }, R);
  out["tri-range"] = tri(MESSAGES, { aTrier: false, debut: MESSAGES.slice(0, 1) }, R);
  for (const slug of ["secret", "taxi"]) {
    const p = promptPreparation({ entreprise: NOMS[slug], reglages: R[slug], messages: MESSAGES, nomProfil: "Stefan", aujourdhui: "2026-11-29", unifie: unifie(slug), pays: "TH" });
    out[`whatsapp-preparation-${slug}`] = [p.qui, p.systeme, p.appris, p.contexte, p.texte].join("\n\n=====\n\n");
  }
  const resume = appels.resume || ((m) => parametresResume(m));
  const promesse = appels.promesse || ((t, a) => parametresPromesse(t, a));
  out["whatsapp-resume"] = resume(MESSAGES, R).messages[0].content;
  out["whatsapp-promesse"] = promesse("I will confirm tomorrow", "2026-11-29", R).messages[0].content;
  const ton = appels.ton || ((o) => blocTon(o));
  const paires = [{ client: "How much to the airport?", nani: "1,200 THB per car", le: "2026-11-20T01:00:00Z" }];
  out["whatsapp-ton"] = ton({ paires, corrections: [], texteClient: "airport", signatures: [NOMS.secret, NOMS.taxi] }, R);
  return out;
}

if (process.argv.includes("--ecrire")) {
  for (const [nom, texte] of Object.entries(generer(AVANT))) fs.writeFileSync(path.join(ICI, `zwald-${nom}.txt`), texte);
  console.log("instantanés écrits");
}
