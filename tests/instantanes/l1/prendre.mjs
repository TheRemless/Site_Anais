// Instantanés de référence « type Zwald » : prompts de l'Assistant et du tri WhatsApp, textes des documents et messages livrés,
// pris sur master avant les lots du socle multi-agences. Un lot qui doit ne rien changer pour Zwald compare :
//   node tests/instantanes/l1/prendre.mjs --verifier      (code 1 et la première ligne qui diffère)
//   node tests/instantanes/l1/prendre.mjs                 (réécrit les fichiers : seulement pour un changement voulu et dit dans la PR)
// Ce n'est pas un test de la CI : les lots en cours changent ces textes exprès.
// Les réglages, noms de clients et messages d'ici sont inventés (dépôt public) : les réglages réels de Zwald vivent dans sa base.
// Un lot qui déplace une règle du code vers les réglages passe à sa reprise les valeurs ajoutées dans REGLAGES ci-dessous.
import fs from "node:fs";
import { consignes, contexteDuJour } from "../../../supabase/functions/agent/prompt.js";
import { demandeTri, promptPreparation } from "../../../supabase/functions/whatsapp/proposer.js";
import { parametresResume, parametresPromesse } from "../../../supabase/functions/whatsapp/suivi.js";
import { completerReglages } from "../../../src/gestion/js/defauts.mjs";
import { DEFAUTS_TEXTES } from "../../../src/gestion/js/textes-voucher.mjs";
import { variablesVoucher, PAIEMENT_CHAUFFEUR, DEJA_PAYE } from "../../../src/gestion/js/message-voucher-calc.mjs";

const REGLAGES = {
  ztp: { fonctionnement: "sur_mesure" },
  secret: { fonctionnement: "excursions" },
  taxi: { fonctionnement: "taxi" },
};
const ENTREPRISES = { ztp: "Zwald Travel Planner", secret: "Secret Travel & Tour", taxi: "VIP Taxi Lanta" };
const de = (slug) => ({ nom: ENTREPRISES[slug], slug, reglages: completerReglages(REGLAGES[slug]) });
const MESSAGES = [
  { id: "m1", sens: "entrant", type: "text", texte: "Hello, can you take us to the airport on Friday?", envoye_le: "2026-11-20T03:00:00Z" },
  { id: "m2", sens: "sortant", type: "text", texte: "Hello Alex, sure. What time is your flight?", envoye_le: "2026-11-20T03:05:00Z" },
  { id: "m3", sens: "entrant", type: "text", texte: "FD3217 at 14:00, two adults and one child. I will pay tomorrow.", envoye_le: "2026-11-20T03:10:00Z" },
];

const bloc = (titre, v) => `===== ${titre} =====\n${typeof v === "string" ? v : JSON.stringify(v, null, 1)}\n`;

const fichiers = {};
for (const slug of Object.keys(ENTREPRISES)) {
  const { nom, reglages } = de(slug);
  const unifie = slug === "ztp" ? null : { entreprises: [de(slug), de(slug === "secret" ? "taxi" : "secret")] };
  const base = { entreprise: nom, reglages, lieu: "Koh Lanta (Thaïlande)", prenomEquipe: slug === "ztp" ? "Anaïs" : "Nani" };
  fichiers[`zwald-prompt-assistant-${slug}.txt`] = [
    bloc("consignes, sans droits", consignes(base)),
    bloc("consignes, partenaires et nets, WhatsApp et vouchers", consignes({ ...base, partenaires: true, nets: true, whatsapp: slug !== "ztp", vouchers: slug !== "ztp" })),
    unifie ? bloc("consignes, espace unifié", consignes({ ...base, partenaires: true, nets: true, unifie })) : "",
    bloc("contexte du jour", contexteDuJour({ aujourdhui: "2026-11-20", jour: "vendredi", lieuCourt: "Koh Lanta" })),
    ...(slug === "ztp" ? [] : [bloc("préparation d'une réponse WhatsApp", promptPreparation({ ...base, messages: MESSAGES, nomProfil: "Alex", aujourdhui: "2026-11-20", unifie }))]),
  ].join("\n");
  fichiers[`zwald-textes-${slug}.txt`] = bloc("réglages livrés (messages, conditions, libellés, civilités)", reglages);
}
fichiers["zwald-prompt-whatsapp-tri.txt"] = [
  bloc("tri, conversation à trier", demandeTri(MESSAGES, { aTrier: true })),
  bloc("tri, conversation rangée", demandeTri(MESSAGES, { aTrier: false })),
  bloc("résumé", parametresResume(MESSAGES)),
  bloc("promesse de paiement", parametresPromesse(MESSAGES[2].texte, "2026-11-20")),
].join("\n");
fichiers["zwald-textes-vouchers.txt"] = [
  bloc("textes imprimés par défaut", DEFAUTS_TEXTES),
  bloc("paiement au chauffeur", PAIEMENT_CHAUFFEUR),
  bloc("déjà payé", DEJA_PAYE),
  bloc("variables du message, à encaisser", variablesVoucher({ paiement: "sur_place", solde: 1500, entreprise: ENTREPRISES.taxi })),
  bloc("variables du message, payé", variablesVoucher({ paiement: "paye", entreprise: ENTREPRISES.secret })),
].join("\n");

const ici = new URL("./", import.meta.url);
const verifier = process.argv.includes("--verifier");
let ecarts = 0;
for (const [nom, texte] of Object.entries(fichiers)) {
  const cible = new URL(nom, ici);
  if (!verifier) { fs.writeFileSync(cible, texte); console.log(`écrit : ${nom}`); continue; }
  const attendu = fs.existsSync(cible) ? fs.readFileSync(cible, "utf8") : "";
  if (attendu === texte) { console.log(`identique : ${nom}`); continue; }
  ecarts++;
  const a = attendu.split("\n"), b = texte.split("\n");
  const k = b.findIndex((l, i) => l !== a[i]);
  console.log(`DIFFÉRENT : ${nom}, ligne ${k < 0 ? b.length + 1 : k + 1}\n  référence : ${(a[k] ?? "(fin)").slice(0, 200)}\n  actuel    : ${(b[k] ?? "(fin)").slice(0, 200)}`);
}
process.exit(ecarts ? 1 : 0);
