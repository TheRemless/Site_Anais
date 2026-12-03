// Boîte WhatsApp de plus de 500 conversations (02.12.2026). La boîte lisait ses 500 plus récentes et rien d'autre : les plus anciennes auraient
// disparu de la liste, de la recherche, des filtres et des fiches. Elle les a maintenant toutes, sans relire toute la boîte à chaque message :
//   1. la première page (les 500 plus récentes) se lit comme avant, et l'écran s'affiche avec elle ;
//   2. pleine, les pages suivantes se lisent en arrière-plan, puis `surComplet()` fait relire la boîte, complète ;
//   3. ensuite, chaque lecture demande ensemble : la première page, les conversations changées depuis la dernière fois (`updated_at`, tenu par un
//      déclencheur de la base à chaque changement), et les identifiants de toutes celles que la personne a le droit de lire MAINTENANT ;
//   4. une ancienne n'est montrée que si son identifiant vient d'être rendu : effacée, reclassée ailleurs ou droit retiré, elle sort à la lecture
//      suivante, quelle que soit la taille de la boîte. Un identifiant inconnu (droit rendu) fait relire les pages ;
//   5. la mémoire appartient à une personne (`pour`) : une déconnexion ou un autre compte la vide.
// Sous 500 conversations, rien ne change : une seule lecture. Logique pure, testée par tests/gestion-whatsapp-pages.test.js.
export const PAGE_CONVERSATIONS = 500;
// Une écriture longue porte l'heure de son début : on reprend deux minutes en arrière pour ne pas la manquer.
const MARGE = 2 * 60 * 1000;
const PAGES_MAX = 40;
// Deux pages se recouvrent : une conversation effacée entre les deux décale les suivantes, et sans recouvrement une autre serait sautée.
const RECOUVREMENT = 25;

const date = (d) => Date.parse(d || "") || 0;
// L'ordre de la base : le dernier message d'abord, sans message à la fin, puis l'identifiant.
const ordre = (a, b) => date(b.dernier_message_le) - date(a.dernier_message_le) || (a.id < b.id ? -1 : 1);

// `lirePage(debut)` et `lireChangees(depuis)` rendent des lignes (toutes les changées), `lireIdentifiants()` tous les identifiants lisibles ; une panne lève.
export function boiteComplete({ lirePage, lireChangees, lireIdentifiants, surComplet = () => {}, page = PAGE_CONVERSATIONS }) {
  let connues = null; // toutes les conversations lues, par identifiant ; null : la boîte tient dans une page, ou les suivantes ne sont pas encore lues
  let depuis = 0;
  let enCours = null;
  let tour = 0;
  let personne = null;

  const noter = (lignes) => {
    for (const c of lignes) {
      const d = connues.get(c.id);
      if (!d || date(c.updated_at) >= date(d.updated_at)) connues.set(c.id, c);
      depuis = Math.max(depuis, date(c.updated_at));
    }
  };
  // Tout ce qui est en mémoire, ou en route, est jeté.
  function oublier() {
    tour++;
    connues = null;
    depuis = 0;
    enCours = null;
  }
  // Les pages suivantes, l'une après l'autre. Un échec ne dit rien : la lecture suivante réessaie.
  function lireLeReste(recentes) {
    if (enCours) return enCours;
    const moi = tour;
    const lecture = (async () => {
      const lues = [...recentes];
      for (let n = 1; n < PAGES_MAX; n++) {
        const l = await lirePage(n * (page - RECOUVREMENT));
        if (moi !== tour) return;
        lues.push(...l);
        if (l.length < page) break;
      }
      const avant = connues;
      connues = new Map();
      noter(lues);
      // Ce qui a été lu par ailleurs pendant ces pages (un message arrivé, un classement) reste s'il est plus récent.
      if (avant) for (const [id, c] of avant) if (connues.has(id)) noter([c]);
      surComplet();
    })()
      .catch((err) => console.warn(err))
      .finally(() => enCours === lecture && (enCours = null));
    return (enCours = lecture);
  }

  return {
    // À qui est cette boîte : un autre compte ouvert dans ce navigateur (autre onglet compris) n'hérite de rien. Vrai si la personne a changé.
    pour(id) {
      const change = personne !== null && personne !== id;
      personne = id;
      if (change) oublier();
      return change;
    },
    // À lancer en même temps que la première page. null : rien à demander. Une panne remonte, comme celle de la première page : mieux vaut garder
    // l'écran d'avant et le dire que montrer une ancienne sans savoir si la personne la lit encore.
    complement() {
      if (!connues) return Promise.resolve(null);
      const moi = tour;
      return Promise.all([lireChangees(new Date(depuis - MARGE).toISOString()), lireIdentifiants()]).then(([changees, identifiants]) => (moi === tour ? { changees, identifiants } : null));
    },
    // La première page lue (et son complément) : la boîte à montrer.
    completer(recentes, complement) {
      if (!Array.isArray(recentes)) return recentes;
      if (recentes.length < page) {
        // Elle tient dans une page (ou n'y tient plus que là) : la première page dit tout.
        oublier();
        return recentes;
      }
      if (!connues || !complement) return lireLeReste(recentes), recentes;
      const { changees, identifiants } = complement;
      const presentes = new Set([...recentes, ...changees].map((c) => c.id));
      const lisibles = new Set(identifiants);
      for (const id of connues.keys()) if (!lisibles.has(id) && !presentes.has(id)) connues.delete(id);
      noter(recentes);
      noter(changees);
      if (identifiants.some((id) => !connues.has(id))) lireLeReste(recentes);
      return [...connues.values()].sort(ordre);
    },
    complete: () => connues !== null,
    oublier,
  };
}
