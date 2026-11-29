// Réglages d'une entreprise type Zwald après la reprise de la migration 158 (lot L5) : les tests qui décrivent le comportement de Zwald
// partent de là, une entreprise neuve part de réglages vides. Valeurs d'exemple, aucune donnée réelle.
import fs from "node:fs";
const REPRISE = JSON.parse(fs.readFileSync(new URL("./instantanes/zwald-reprise-158.json", import.meta.url), "utf8")).reprise;
const PAR_FONCTIONNEMENT = { sur_mesure: "ztp", excursions: "secret", taxi: "taxi" };
// Comme la migration : une clé de assistant_voix n'est écrite que si elle est absente (la voix fr ou en aussi si elle est vide).
export function zwald(reglages = {}, cle = null) {
  const r = reglages || {};
  const reprise = REPRISE[cle || PAR_FONCTIONNEMENT[r.fonctionnement || "sur_mesure"]] || {};
  const av = { ...(r.assistant_voix || {}) };
  for (const [k, v] of Object.entries(reprise)) if (!(k in av) || (["fr", "en"].includes(k) && String(av[k]).trim() === "")) av[k] = v;
  return { ...r, assistant_voix: av };
}
export const REPRISE_158 = REPRISE;
