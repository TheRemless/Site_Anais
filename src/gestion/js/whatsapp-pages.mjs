// Boîte WhatsApp de plus de 500 conversations (02.12.2026). La boîte lisait ses 500 plus récentes et rien d'autre : les plus anciennes auraient
// disparu de la liste, de la recherche, des filtres et des fiches. Elle les a maintenant toutes, sans relire toute la boîte à chaque message :
//   1. la première page (les 500 plus récentes) se lit comme avant, et l'écran s'affiche avec elle ;
//   2. pleine, les pages suivantes se lisent en arrière-plan, puis `surComplet()` fait relire la boîte, complète ;
//   3. ensuite, chaque lecture demande la première page et les conversations changées depuis la dernière fois (`updated_at`, tenu par un
//      déclencheur de la base à chaque changement) : classement, archivage ou attribution d'une ancienne, par n'importe qui ;
//   4. toutes les 15 minutes, les pages suivantes sont relues : une conversation effacée, ou reclassée dans une entreprise que la personne ne lit pas,
//      sort de la liste ;
//   5. la mémoire appartient à une personne et à ses droits : elle repart de la première page dès que l'un ou l'autre change (`pour`, `repartir`).
// Sous 500 conversations, rien ne change : une seule lecture. Logique pure, testée par tests/gestion-whatsapp-pages.test.js.
export const PAGE_CONVERSATIONS = 500;
const AGE_MAX = 15 * 60 * 1000;
// Une écriture longue porte l'heure de son début : on reprend deux minutes en arrière pour ne pas la manquer.
const MARGE = 2 * 60 * 1000;
const PAGES_MAX = 40;
// Deux pages se recouvrent : une conversation effacée entre les deux décale les suivantes, et sans recouvrement une autre serait sautée.
const RECOUVREMENT = 25;

const date = (d) => Date.parse(d || "") || 0;
// L'ordre de la base : le dernier message d'abord, sans message à la fin, puis l'identifiant.
const ordre = (a, b) => date(b.dernier_message_le) - date(a.dernier_message_le) || (a.id < b.id ? -1 : 1);

// `lirePage(debut)` et `lireChangees(depuis)` rendent des lignes, ou lèvent. `maintenant` : l'horloge, pour les tests.
export function boiteComplete({ lirePage, lireChangees, surComplet = () => {}, maintenant = () => Date.now(), page = PAGE_CONVERSATIONS }) {
  let connues = null; // toutes les conversations lues, par identifiant ; null : la boîte tient dans une page, ou les suivantes ne sont pas encore lues
  let completeLe = 0;
  let depuis = 0;
  let enCours = null;
  let tour = 0;
  let personne = null;
  let derniere = null; // la dernière première page lue

  const noter = (lignes) => {
    for (const c of lignes) {
      const d = connues.get(c.id);
      if (!d || date(c.updated_at) >= date(d.updated_at)) connues.set(c.id, c);
      depuis = Math.max(depuis, date(c.updated_at));
    }
  };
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
      if (moi !== tour) return;
      const premiere = connues === null;
      const avant = connues;
      connues = new Map();
      noter(lues);
      // Ce qui a été lu par ailleurs pendant ces pages (un message arrivé, un classement) reste s'il est plus récent.
      if (avant) for (const [id, c] of avant) if (connues.has(id)) noter([c]);
      completeLe = maintenant();
      if (premiere) surComplet();
    })()
      .catch((err) => console.warn(err))
      .finally(() => enCours === lecture && (enCours = null));
    return (enCours = lecture);
  }
  // Tout ce qui est en mémoire, ou en route, est jeté.
  function oublier() {
    tour++;
    connues = null;
    depuis = 0;
    enCours = null;
  }

  return {
    // À lancer en même temps que la première page. null : rien à demander.
    changees: () => (connues ? Promise.resolve(lireChangees(new Date(depuis - MARGE).toISOString())).catch(() => null) : Promise.resolve(null)),
    // La première page lue (et les changées) : la boîte à montrer.
    completer(recentes, changees) {
      if (!Array.isArray(recentes)) return recentes;
      derniere = recentes;
      if (recentes.length < page) {
        // Elle tient dans une page (ou n'y tient plus que là) : la première page dit tout.
        tour++;
        connues = null;
        return recentes;
      }
      if (!connues) return lireLeReste(recentes), recentes;
      // Plus récente que la dernière de la page et pourtant absente : effacée, ou plus lisible.
      const presentes = new Set(recentes.map((c) => c.id));
      const seuil = date(recentes[recentes.length - 1].dernier_message_le);
      for (const [id, c] of connues) if (!presentes.has(id) && date(c.dernier_message_le) > seuil) connues.delete(id);
      noter(recentes);
      if (changees) noter(changees);
      if (!changees || changees.length >= page || maintenant() - completeLe > AGE_MAX) lireLeReste(recentes);
      return [...connues.values()].sort(ordre);
    },
    complete: () => connues !== null,
    oublier() {
      oublier();
      derniere = null;
    },
    // À qui est cette boîte : un autre compte ouvert dans ce navigateur (autre onglet compris) n'hérite de rien. Vrai si la mémoire a été jetée.
    pour(id) {
      const change = personne !== null && personne !== id;
      personne = id;
      if (change) (oublier(), (derniere = null));
      return change;
    },
    // Les droits ont changé : on repart de la première page, la seule que la base vient de filtrer avec les droits d'aujourd'hui.
    repartir() {
      if (!connues && !enCours) return null;
      oublier();
      if (derniere && derniere.length >= page) lireLeReste(derniere);
      return derniere;
    },
  };
}
