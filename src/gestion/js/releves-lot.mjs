// Tous les relevés d'un mois, ou toutes les factures choisies, en un geste : un PDF séparé par partenaire ou par facture, réunis dans une
// archive. Ici ce qui se teste sans navigateur : la sélection, la préparation des versions l'une après l'autre, la liste exacte des documents,
// leurs noms et l'archive. L'écran (views/releves.mjs, views/fiduciaire.mjs) fournit la base et le fabricant de PDF.
import { construireZip, nomsUniques } from "./zip-simple.mjs";
import { tr } from "./i18n.mjs";

// Les marques (\p{M}) restent : sans elles un nom thaï perd ses voyelles et ses tons.
export const fichierSur = (s, defaut = "partner") =>
  String(s || "").normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^\p{L}\p{M}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 60) || defaut;
export const nomReleve = (mois, nom, version) => `statement-${mois}-${fichierSur(nom, "no-name")}-v${version}`;

export const precedenteDe = (versions, v) => versions.filter((x) => x.envoye_le && x.version < v.version).sort((a, b) => b.version - a.version)[0] || null;

// Une version dont la première ligne copiée n'avait pas de nom (ancienne facture sans destinataire) s'imprime avec celui de l'écran : l'écran,
// le fichier et le PDF disent le même nom (R468-03). La version en base ne change pas.
const nommee = (version, releve) => {
  const p = (version.contenu || {}).partenaire || {};
  if (String(p.nom || "").trim() || !releve.nom) return version;
  return { ...version, contenu: { ...version.contenu, partenaire: { nom: releve.nom, adresse: p.adresse || releve.adresse || "" } } };
};

// Le même document pour le PDF d'un seul partenaire et pour sa copie dans une archive : mêmes chiffres, même nom.
export const documentPartenaire = (mois, { releve, version }) => ({
  nom: nomReleve(mois, releve.nom, version.version),
  demande: { releves: [{ version: nommee(version, releve), precedente: precedenteDe(releve.versions, version) }] },
});

// La sélection se retient par ce qu'on a décoché : tout est choisi à l'ouverture, un partenaire apparu ensuite aussi.
export function selection(releves, exclus) {
  const avec = releves.filter((r) => r.cle);
  const choisis = avec.filter((r) => !exclus.has(r.cle));
  return { avec, choisis, partiel: choisis.length < avec.length };
}

// La version à imprimer d'un relevé : l'envoyée si rien n'a changé, sinon la version prête, sinon une préparée maintenant (la base copie les
// chiffres) et relue.
export async function versionAJour({ releve, preparer, lister }) {
  if (releve.etat.code === "envoye") return releve.etat.envoyee;
  if (releve.etat.pret) return releve.etat.pret;
  const id = await preparer(releve.cle);
  const v = ((await lister()) || []).find((x) => x.id === id);
  if (!v) throw new Error(tr("Le relevé préparé n'a pas pu être relu."));
  return v;
}

const stable = (v) => JSON.stringify(v, (_, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x));

// Les versions à imprimer, l'une après l'autre (la base copie les chiffres de chacune).
// cles : les partenaires choisis, ou null pour tout le mois. relire() : les relevés du moment. versionAJour(releve) : la version à imprimer.
export async function preparerLot({ cles = null, relire, versionAJour, nomDe, progres = () => {} }) {
  const frais = await relire();
  const avec = frais.filter((r) => r.cle);
  const choisis = cles
    ? cles.map((cle) => {
        const r = avec.find((x) => x.cle === cle);
        if (!r) throw new Error(tr("Un relevé choisi n'a plus rien pour ce mois. Aucun fichier n'est sorti : vérifiez la sélection et recommencez."));
        return r;
      })
    : avec;
  if (!choisis.length) throw new Error(tr("Aucun relevé pour ce mois."));
  // Toujours dans l'ordre de l'écran.
  const ordre = avec.filter((r) => choisis.includes(r));
  const lot = [];
  for (const [i, releve] of ordre.entries()) {
    progres(i + 1, ordre.length);
    try {
      lot.push({ releve, version: await versionAJour(releve) });
    } catch (err) {
      throw new Error(tr("Relevé de {nom} : {erreur} Aucun fichier n'est sorti. Les versions déjà préparées resserviront au prochain essai.", { nom: nomDe(releve), erreur: phrase(err.message) }));
    }
  }
  // cles et sansPartenaire : le mois tel qu'il a été lu pour ce lot, comparé avant de remettre quoi que ce soit.
  return { lot, partiel: ordre.length < avec.length, total: avec.length, cles: avec.map((r) => r.cle), sansPartenaire: sansDe(frais) };
}
const sansDe = (releves) => (releves.find((r) => !r.cle) || {}).brutes || [];
export const phrase = (s) => (/[.!?]$/.test(String(s).trim()) ? String(s).trim() : `${String(s).trim()}.`);

// Après la fabrication, qui dure : chaque version imprimée doit toujours être celle du moment, et le mois doit avoir les mêmes partenaires et les
// mêmes services sans prestataire, sinon la synthèse, le classeur et les PDF ne diraient pas la même chose (R468-01). Un autre onglet ou une
// autre personne a pu préparer à nouveau (un brouillon se réécrit sous le même identifiant) ou changer un montant.
// Rend la lecture vérifiée : le classeur se construit sur elle.
export async function verifierLot({ lot, cles, sansPartenaire, relire, nomDe }) {
  const frais = await relire();
  const echec = (message) => {
    throw new Error(message);
  };
  for (const { releve, version } of lot) {
    const r = frais.find((x) => x.cle === releve.cle);
    const courante = r && (r.etat.code === "envoye" ? r.etat.envoyee : r.etat.pret);
    if (!courante || courante.id !== version.id || stable(courante.contenu) !== stable(version.contenu)) {
      echec(tr("Les chiffres de {nom} ont changé pendant la préparation. Aucun fichier n'est sorti : recommencez.", { nom: nomDe(releve) }));
    }
  }
  const avec = frais.filter((r) => r.cle);
  const apparus = avec.filter((r) => !cles.includes(r.cle));
  if (apparus.length) echec(tr("Un partenaire est apparu pendant la préparation : {nom}. Aucun fichier n'est sorti : vérifiez la sélection et recommencez.", { nom: apparus.map(nomDe).join(", ") }));
  if (avec.length !== cles.length) echec(tr("Un partenaire n'a plus rien pour ce mois depuis le début de la préparation. Aucun fichier n'est sorti : recommencez."));
  if (stable(sansDe(frais)) !== stable(sansPartenaire)) echec(tr("Les services sans prestataire ont changé pendant la préparation. Aucun fichier n'est sorti : recommencez."));
  return frais;
}

// Les documents d'un lot de relevés : un par partenaire choisi, puis la synthèse seule. Deux noms qui se confondent reçoivent un suffixe.
export function documentsDuLot({ mois, slug, devise, lot, partiel, total, sansPartenaire }) {
  const partenaires = lot.map((x) => documentPartenaire(mois, x));
  const noms = nomsUniques(partenaires.map((d) => `${d.nom}.pdf`));
  partenaires.forEach((d, i) => (d.nom = noms[i].slice(0, -4)));
  return { partenaires, synthese: { nom: `statements-${mois}-${slug}-summary${partiel ? "-partial" : ""}`, demande: { synthese: syntheseDe({ mois, devise, lot, partiel, total, sansPartenaire }), releves: [] } } };
}

// Sélection partielle : la synthèse ne compte que les relevés choisis et le dit ; les services sans prestataire n'y sont pas.
export function syntheseDe({ mois, devise, lot, partiel, total, sansPartenaire }) {
  const releves = lot.map((x) => documentPartenaire(mois, x).demande.releves[0]);
  return {
    mois,
    emetteur: releves[0].version.contenu.emetteur,
    devise,
    releves,
    sansPartenaire: partiel ? [] : sansPartenaire,
    partiel: partiel ? { choisis: lot.length, total, sansNonInclus: sansPartenaire.length } : null,
  };
}

// documents : [{ nom, demande }] ; fabriquer(demande, nom) rend { nom, blob }. Un échec arrête tout : jamais une archive incomplète.
export async function fabriquerDocuments({ documents, fabriquer, nomDe = (d) => d.nom, progres = () => {} }) {
  const sortie = [];
  for (const [i, d] of documents.entries()) {
    progres(i + 1, documents.length);
    try {
      const { blob, nom } = await fabriquer(d.demande, d.nom);
      sortie.push({ nom, blob });
    } catch (err) {
      throw new Error(tr("{nom} : {erreur} Aucun fichier n'est sorti.", { nom: nomDe(d), erreur: phrase(err.message) }));
    }
  }
  return sortie;
}

// fichiers : [{ nom, blob ou octets }]. Rend les octets de l'archive.
export async function archive(fichiers, date = new Date()) {
  const contenu = await Promise.all(fichiers.map(async (f) => [f.nom, f.octets || new Uint8Array(await f.blob.arrayBuffer())]));
  return construireZip(contenu, { date });
}

// Les factures choisies, une par fichier nommé par son numéro, dans une archive. Le mois dans le nom quand elles en ont un seul.
export async function archiveFactures({ factures, slug, fabriquer, progres, date }) {
  const mois = [...new Set(factures.map((f) => String(f.date_facture || "").slice(0, 7)))];
  const noms = nomsUniques(factures.map((f) => `${f.numero}.pdf`));
  const documents = factures.map((f, i) => ({ nom: noms[i], demande: [f] }));
  const sortis = await fabriquerDocuments({ documents, fabriquer, progres, nomDe: (d) => d.demande[0].numero });
  const fichiers = sortis.map((x, i) => ({ nom: noms[i], blob: x.blob }));
  return { nom: `invoices-${mois.length === 1 && mois[0] ? mois[0] : "selection"}-${slug}.zip`, octets: await archive(fichiers, date) };
}

// « Tout créer » : chaque ligne est émise l'une après l'autre ; un refus ne bloque pas les suivantes. Une réponse perdue en route ne veut pas
// dire que la facture n'existe pas : avant d'annoncer un service « non facturé », la liste est relue (R468-15).
// avant : les factures connues avant de commencer. relire() : la liste de la base. verifie : false quand elle n'a pas pu être relue.
export async function emettreToutes(lignes, emettre, { avant = [], relire = null } = {}) {
  let creees = 0;
  let refusees = [];
  for (const ligne of lignes) {
    try {
      await emettre(ligne);
      creees++;
    } catch (err) {
      refusees.push({ ligne, erreur: err.message });
    }
  }
  if (!refusees.length || !relire) return { creees, refusees, verifie: true };
  let liste;
  try {
    liste = await relire();
  } catch {
    return { creees, refusees, verifie: false };
  }
  const connues = new Set(avant.map((f) => f.id));
  const nee = (l) => (liste || []).some((f) => !connues.has(f.id) && f.type === "facture" && f.reservation_id === l.reservation_id && (!f.destinataire_id || !l.destinataire_cle || f.destinataire_id === l.destinataire_cle));
  const reste = refusees.filter((x) => !nee(x.ligne));
  return { creees: creees + refusees.length - reste.length, refusees: reste, verifie: true };
}
