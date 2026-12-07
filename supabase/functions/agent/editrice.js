// Demandes d'amélioration réservées à l'organisation éditrice (29.11.2026, audit produit AS-01). Une demande d'amélioration part en issue
// publique sur le dépôt de l'éditeur et c'est l'éditeur qui la relit : une agence cliente ne doit ni voir l'outil, ni la carte, ni le
// lien GitHub. Logique pure, testée par tests/gestion-assistant-vague2.test.js.

// L'organisation de l'éditeur : celle du plus ancien compte éditeur actif (profils.plateforme) rattaché à une organisation, sinon la plus
// ancienne organisation (celle d'avant la migration 42). Même règle que organisation_editrice() (migration 156) et organisationEditrice()
// de assistant/budget.js (PR du lot L2) : quand celle-ci sera fusionnée, ce fichier pourra l'importer.
export function organisationEditrice({ profils = [], organisations = [] } = {}) {
  const existe = new Set(organisations.map((o) => o.id));
  const parDate = (a, b) => String(a.created_at || "").localeCompare(String(b.created_at || "")) || String(a.user_id || a.id).localeCompare(String(b.user_id || b.id));
  const editeur = profils.filter((p) => p.plateforme && p.actif && p.organisation_id && existe.has(p.organisation_id)).sort(parDate)[0];
  if (editeur) return editeur.organisation_id;
  const premiere = [...organisations].sort(parDate)[0];
  return premiere ? premiere.id : null;
}

// L'organisation `organisation` est-elle l'éditrice ? Sans organisation connue ou sans liste lisible : non (rien de public ne part).
export function estEditrice(organisation, lecture) {
  if (!organisation || !lecture) return false;
  return organisationEditrice(lecture) === organisation;
}

// R372-12 (relecture de la PR 372) : une seule lecture, organisation_editrice() de la migration 156 (clé de service), au lieu de toutes les
// organisations et de tous les comptes éditeurs à chaque demande. Sans la 156 (fonction absente) : les deux listes, même règle, comme avant.
// Rend { ok: true, organisation } ou { ok: false, erreur } ; une lecture en échec ne rend jamais éditrice (rien de public ne part).
const ABSENTE = ["42883", "PGRST202"];
export async function lireOrganisationEditrice(admin) {
  const r = await admin.rpc("organisation_editrice");
  if (!r.error) return { ok: true, organisation: typeof r.data === "string" && r.data ? r.data : null };
  if (!ABSENTE.includes(r.error.code)) return { ok: false, erreur: r.error.message };
  const [profils, organisations] = await Promise.all([
    admin.from("profils").select("user_id, organisation_id, plateforme, actif, created_at").eq("plateforme", true),
    admin.from("organisations").select("id, created_at"),
  ]);
  if (profils.error || organisations.error) return { ok: false, erreur: (profils.error || organisations.error).message };
  return { ok: true, organisation: organisationEditrice({ profils: profils.data || [], organisations: organisations.data || [] }) };
}

// L'organisation `organisation` est-elle l'éditrice, d'après lireOrganisationEditrice ?
export function estEditriceLue(organisation, lue) {
  return !!organisation && !!lue && lue.ok === true && lue.organisation === organisation;
}

export const OUTIL_AMELIORATION = "proposer_amelioration";

// Les outils envoyés à Claude : jamais proposer_amelioration. Refonte du 06.12.2026 : la carte « Amélioration de l'outil » disparaît au profit de
// « Signaler » (retours, PR 488), aussi dans l'organisation éditrice. Un appel quand même fait est refusé par la boucle (boucle.js). Les demandes déjà
// faites restent lisibles dans l'Assistant (« Améliorations demandées ») ; `editrice` ne choisit plus que la phrase du contexte.
export function outilsSelonEditrice(outils, _editrice) {
  return outils.filter((o) => o.name !== OUTIL_AMELIORATION);
}

// La ligne du contexte hors organisation éditrice : les consignes communes parlent encore de l'entretien et de l'outil (prompt.js, lot L5).
// Dans l'organisation éditrice : la demande passe par « Signaler » (feuille Dire, « Ce truc ne va pas », ou Plus, « Mes retours »).
export const AMELIORATION_PAR_SIGNALER = "\nDemandes d'amélioration de l'outil : elles passent par « Signaler », l'outil proposer_amelioration n'existe plus. Si la personne demande un changement de l'outil qui demande du code, dis-lui en une phrase de le signaler : « Ce truc ne va pas » dans la feuille Dire, ou « Mes retours » dans Plus.";
export const SANS_AMELIORATION = "\nDemandes d'amélioration de l'outil : indisponibles dans cette organisation, l'outil proposer_amelioration n'existe pas. Si la personne demande un changement de l'outil qui demande du code, dis-lui en une phrase de passer par le support, sans entretien ni mention d'un dépôt public.";
