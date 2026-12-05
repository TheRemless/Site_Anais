// Le client Claude des jeux d'essai (eval-agent, eval-whatsapp, eval-banque) : clé, SDK, et relevé de chaque appel (jetons, durée).
// Clé : ANTHROPIC_API_KEY, sinon le trousseau macOS (service « Eval assistant Gestion »). Jamais dans un fichier.
// Le SDK vient du dossier privé du jeu d'essai (npm install @anthropic-ai/sdk), ou de EVAL_SDK : il n'est pas une dépendance du dépôt.
import { join } from "node:path";
import { homedir } from "node:os";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { coutEstime } from "../../supabase/functions/agent/prompt.js";

export function clientReel() {
  let cle = process.env.ANTHROPIC_API_KEY;
  if (!cle) {
    try {
      cle = execFileSync("security", ["find-generic-password", "-s", "Eval assistant Gestion", "-w"], { encoding: "utf8" }).trim();
    } catch {
      /* pas de clé dans le trousseau */
    }
  }
  if (!cle) throw new Error("clé absente : ANTHROPIC_API_KEY ou trousseau « Eval assistant Gestion »");
  const req = createRequire(join(process.env.EVAL_SDK || join(homedir(), "Desktop/Gestion-Test/eval-assistant"), "package.json"));
  const { default: Anthropic } = req("@anthropic-ai/sdk");
  return new Anthropic({ apiKey: cle, timeout: 120_000, maxRetries: 2 });
}

// Le même client, qui note chaque appel dans `releve` et applique les réglages essayés (`effort`) sans toucher au code de la fonction.
export function mesurer(client, releve, { effort = null } = {}) {
  const regler = (p) => (effort ? { ...p, output_config: { ...(p.output_config || {}), effort } } : p);
  const noter = (m, debut) => releve.push({ modele: m.model, ms: Date.now() - debut, usage: m.usage, cout_usd: coutEstime(m.usage, m.model), arret: m.stop_reason });
  const messages = (api) => ({
    create: async (p, o) => {
      const debut = Date.now();
      const m = await api.create(regler(p), o);
      noter(m, debut);
      return m;
    },
    stream: (p, o) => {
      const debut = Date.now();
      const flux = api.stream(regler(p), o);
      let note = false;
      return {
        [Symbol.asyncIterator]: () => flux[Symbol.asyncIterator](),
        finalMessage: async () => {
          const m = await flux.finalMessage();
          if (!note) noter(m, debut);
          note = true;
          return m;
        },
        abort: () => flux.abort(),
        get currentMessage() {
          return flux.currentMessage;
        },
      };
    },
  });
  return { messages: messages(client.messages), beta: { messages: messages(client.beta.messages) } };
}

const centile = (l, p) => (l.length ? [...l].sort((a, b) => a - b)[Math.min(l.length - 1, Math.ceil(p * l.length) - 1)] : 0);
// Le bilan d'un passage : coût, jetons par sorte et durées des appels.
export function bilan(releve) {
  const somme = (k) => releve.reduce((s, a) => s + (Number(a.usage && a.usage[k]) || 0), 0);
  const ms = releve.map((a) => a.ms);
  return {
    appels: releve.length,
    cout_usd: Math.round(releve.reduce((s, a) => s + a.cout_usd, 0) * 1e6) / 1e6,
    jetons: { entree: somme("input_tokens"), sortie: somme("output_tokens"), cache_lus: somme("cache_read_input_tokens"), cache_ecrits: somme("cache_creation_input_tokens") },
    ms_median: centile(ms, 0.5),
    ms_p95: centile(ms, 0.95),
  };
}

export const arguments_ = (argv = process.argv.slice(2)) => Object.fromEntries(argv.reduce((acc, a, i, t) => (a.startsWith("--") ? [...acc, [a.slice(2), t[i + 1] && !t[i + 1].startsWith("--") ? t[i + 1] : true]] : acc), []));
