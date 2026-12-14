// Agent de Gestion : la boucle d'outils d'un échange (un message de la personne). Sans dépendance : le client Anthropic, la base et
// l'écran sont passés en paramètres. Le même code sert à la fonction Supabase (index.ts) et au jeu d'essai (scripts/eval-agent).
import { DUREE_MAX_MS, TOURS_MAX, parametres, texteVisible } from "./prompt.js";
import { executer, outilsDuContexte, peutRegler } from "./outils.js";
import { peutLireDonnees } from "./lecture.js";
import { blocProcedures } from "./procedures.js";
import { OUTIL_AMELIORATION, outilsSelonEditrice } from "./editrice.js";
import { gardien } from "./retenue.js";

// anthropic : le client du SDK (anthropic.beta.messages.stream).
// messages  : l'historique au format de l'API, complété en place (message de la personne déjà ajouté par l'appelant).
// garder(role, contenu) : ajoute un message à l'historique et le garde en base (lève une erreur si la base refuse).
// garderCarte(carte)    : enregistre une proposition et la rend avec son identifiant, ou null.
// envoyer(evenement)    : vers l'écran (texte au fil de l'eau, étape, frise, carte, erreur).
// Rend { statut, dernierTexte } ; les erreurs du SDK remontent à l'appelant, qui les classe.
// outils : facultatif, la liste envoyée à Claude (celle des droits par défaut). Passée, elle borne aussi l'exécution : un outil absent de
// la liste est refusé, même si le modèle l'appelle.
// arret : facultatif, () => Promise<boolean>, vrai quand la personne a demandé « Arrêter » (migration 144). Lu entre deux morceaux du flux
// et avant chaque tour : le flux est coupé, rien de partiel n'est gardé, la boucle rend « arret ».
// limiteMur : facultatif, en millisecondes depuis `debut`. Un appel à Claude lancé juste avant DUREE_MAX_MS peut durer encore longtemps : à
// la limite, le flux est coupé pendant qu'il coule (offre gratuite de Supabase : 150 s au mur, coupure 15 s avant). Rien de partiel n'est
// gardé ; les outils déjà joués restent dans l'historique et « Relancer » repart de là sans les refaire.
// relecture : facultatif, { modele, peutPayer(appels) } : un second modèle relit chaque carte qui crée ou change une réservation ou de
// l'argent (relecture.js). Une carte à corriger (contrôles ou relecture) est retenue une fois, puis affichée de toute façon (retenue.js).
export async function tourner({ anthropic, modele, systeme, appris = "", contexte, messages, ctx, memo, garder, garderCarte, envoyer, appels, debut = Date.now(), maintenant = () => Date.now(), outils, arret = null, limiteMur = null, relecture = null }) {
  let statut = "ok";
  let dernierTexte = "";
  const cartes = gardien({ relecture: relecture ? { anthropic, ...relecture } : null, messages, appels, garderCarte, envoyer, debut, maintenant, limiteMur, toursMax: TOURS_MAX });
  const arrete = async () => {
    if (!arret || !(await arret())) return null;
    await envoyer({ t: "erreur", erreur: "arret" });
    return { statut: "arret", dernierTexte };
  };
  // « Lire avant d'agir » et les titres des procédures (lot C, procedures.js), ajoutés aux consignes quand la fonction a posé ces outils.
  const consignesLot = blocProcedures(ctx, { lecture: peutLireDonnees(ctx) }) + (peutRegler(ctx) ? ctx.regler.consignes || "" : "");
  try {
    for (let tour = 0; tour < TOURS_MAX; tour++) {
      const fin = await arrete();
      if (fin) return fin;
      if (maintenant() - debut > DUREE_MAX_MS) {
        await envoyer({ t: "erreur", erreur: "trop_long" });
        return { statut: "trop_long", dernierTexte };
      }
      // La boîte WhatsApp passe sa propre liste (outils) : elle remplace celle des droits. Sinon, celle des droits de la personne ; en espace
      // unifié Secret et Taxi, celle des deux entreprises (outils.js, outilsDuContexte).
      // La demande d'amélioration de l'outil n'existe plus, éditrice comprise : elle passe par Signaler (editrice.js, AS-01, refonte du 06.12.2026).
      const p = parametres({ modele, systeme, appris, contexte, messages, outils: outilsDuContexte(ctx), ...(outils ? { outils } : {}) });
      if (consignesLot) p.system[0] = { ...p.system[0], text: p.system[0].text + consignesLot };
      const stream = anthropic.beta.messages.stream({ ...p, tools: outilsSelonEditrice(p.tools, ctx?.editrice !== false) });
      let coupe = null;
      // R372-06 : une minuterie indépendante coupe aussi le flux qui n'envoie plus rien (attente du premier morceau, réflexion longue).
      let depasse = false;
      const reste = limiteMur ? limiteMur - (maintenant() - debut) : 0;
      const minuterie = limiteMur && reste > 0 && typeof setTimeout === "function" ? setTimeout(() => ((depasse = true), stream.abort && stream.abort()), reste) : null;
      try {
        for await (const ev of stream) {
          if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") await envoyer({ t: "texte", delta: ev.delta.text });
          if (arret && (coupe = await arrete())) break;
          if (depasse || (limiteMur && maintenant() - debut > limiteMur)) {
            depasse = true;
            break;
          }
        }
      } catch (err) {
        if (!depasse) throw err;
      } finally {
        if (minuterie) clearTimeout(minuterie);
      }
      if (depasse && !coupe) {
        await envoyer({ t: "erreur", erreur: "trop_long" });
        coupe = { statut: "trop_long", dernierTexte };
      }
      if (coupe) {
        // Les jetons déjà comptés par Anthropic pour l'appel coupé (tout le contexte en entrée) vont au journal et au plafond du mois.
        try {
          const partiel = stream.currentMessage;
          if (partiel && partiel.usage) appels.push({ usage: partiel.usage, modele: partiel.model });
        } catch {
          // pas d'instantané : rien à compter
        }
        try {
          stream.abort && stream.abort();
        } catch {
          // déjà fermé
        }
        return coupe;
      }
      const reponse = await stream.finalMessage();
      appels.push({ usage: reponse.usage, modele: reponse.model });
      // Le contenu tel quel (blocs de réflexion compris) : il repart à l'identique au tour suivant.
      await garder("assistant", reponse.content);
      const visible = texteVisible(reponse.content);
      if (visible) dernierTexte = visible;
      // Un refus arrive en HTTP 200 : on regarde stop_reason avant le contenu.
      if (reponse.stop_reason === "refusal") {
        await envoyer({ t: "erreur", erreur: "refus" });
        return { statut: "refus", dernierTexte };
      }
      const appelsOutils = reponse.content.filter((b) => b.type === "tool_use");
      if (reponse.stop_reason === "max_tokens") {
        // Un appel d'outil coupé n'est jamais exécuté ; l'historique reste valide avec une réponse d'erreur.
        if (appelsOutils.length) await garder("user", appelsOutils.map((b) => ({ type: "tool_result", tool_use_id: b.id, content: JSON.stringify({ erreur: "coupe" }), is_error: true })));
        await envoyer({ t: "erreur", erreur: "coupe" });
        return { statut: "coupe", dernierTexte };
      }
      if (reponse.stop_reason !== "tool_use" || !appelsOutils.length) break;
      // Les outils d'un même tour s'exécutent ensemble ; leurs résultats repartent dans un seul message.
      const joues = await Promise.all(
        appelsOutils.map(async (b) => {
          if ((outils && !outils.some((o) => o.name === b.name)) || b.name === OUTIL_AMELIORATION) return { type: "tool_result", tool_use_id: b.id, content: JSON.stringify({ erreur: "outil_non_permis" }), is_error: true };
          await envoyer({ t: "etape", outil: b.name });
          const r = await executer(b.name, b.input, ctx, memo);
          if (r.panne) console.error("agent : outil", b.name, r.panne);
          if (r.planning) await envoyer({ t: "planning", planning: r.planning });
          // Les vouchers trouvés (trouver_vouchers) : l'écran en fait les cartes, avec l'aperçu fabriqué dans le navigateur.
          if (r.vouchers) await envoyer({ t: "vouchers", vouchers: r.vouchers });
          // Un souvenir retenu (outil retenir, migration 186) : « Retenu : … » sous la réponse, avec Oublier.
          if (r.souvenir) await envoyer({ t: "souvenir", souvenir: r.souvenir });
          return { b, r, problemes: r.carte ? await cartes.relire(r) : null };
        })
      );
      // Les cartes passent par le gardien une à une, dans l'ordre des appels : affichée, ou retenue pour être corrigée.
      const resultats = [];
      for (const joue of joues) {
        // Un outil refusé a déjà son résultat.
        if (joue.type === "tool_result") {
          resultats.push(joue);
          continue;
        }
        const { b, r, problemes } = joue;
        const sortie = r.carte ? await cartes.carte(r, tour, problemes) : r;
        resultats.push({ type: "tool_result", tool_use_id: b.id, content: JSON.stringify(sortie.contenu), ...(sortie.erreur ? { is_error: true } : {}) });
      }
      await garder("user", resultats);
    }
    return { statut, dernierTexte };
  } finally {
    await cartes.vider();
  }
}
