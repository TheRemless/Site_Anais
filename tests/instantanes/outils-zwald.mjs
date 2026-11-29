// Les outils envoyés à Claude (noms, descriptions, schémas), en un texte stable. Pris sur master avant le lot L5 :
//   node tests/instantanes/outils-zwald.mjs <dossier du dépôt> > tests/instantanes/zwald-outils.json
import path from "node:path";
import { pathToFileURL } from "node:url";
export async function outilsTexte(racine) {
  const m = await import(pathToFileURL(path.join(racine, "supabase/functions/agent/outils.js")).href);
  const a = await import(pathToFileURL(path.join(racine, "supabase/functions/agent/ameliorer.js")).href);
  const listes = { OUTILS: m.OUTILS, OUTILS_UNIFIES: m.OUTILS_UNIFIES, OUTILS_WHATSAPP_LECTURE: m.OUTILS_WHATSAPP_LECTURE, OUTILS_AMELIORER: a.OUTILS_AMELIORER };
  return JSON.stringify(listes, null, 1);
}
if (process.argv[2]) process.stdout.write(await outilsTexte(process.argv[2]));
