// Écran Comptabilité : ce que la personne peut ouvrir, entreprise par entreprise. Mêmes règles que les écrans d'origine (droits, module,
// réglage de l'entreprise). Logique pure, courte : le menu la lit à chaque affichage.
import { moduleAllume, fonctionnementDe } from "./modules.mjs";
import { estTaxi } from "./taxi-calc.mjs";
import { reglagesFid } from "./fiduciaire-calc.mjs";
import { relevesAllumes, peutVoirReleves } from "./releves-calc.mjs";

export const ONGLETS = ["banque", "fiduciaire", "releves", "encaisser", "commissions", "du", "salaires"];

// Les onglets d'une entreprise pour cette personne. `x` : { permissions, reglages, publieSite, options, voitTout }.
export function ongletsDe({ permissions = [], reglages = {}, publieSite, options = [], voitTout = false }) {
  const peut = (c) => permissions.includes(c);
  const allume = (m) => moduleAllume(m, { reglages, publieSite, options });
  // Une entreprise qui n'émet pas de factures pour la fiduciaire (Taxi) n'a ni cet onglet ni les relevés.
  const fid = allume("fiduciaire") && reglagesFid(reglages).actif;
  const ouvert = {
    banque: peut("banque.voir") && allume("banque"),
    fiduciaire: fid && peut("fiduciaire.preparer"),
    releves: fid && relevesAllumes(reglages) && peutVoirReleves(peut, { voitTout, reglages }),
    encaisser: (peut("finances.voir") && !estTaxi(reglages)) || (peut("partenaires.nets") && fonctionnementDe(reglages) !== "sur_mesure"),
    // Toutes les courses de Taxi avec leur commission (07.12.2026) : les commissions sont des nets, donc le droit des nets.
    commissions: peut("partenaires.nets") && estTaxi(reglages),
    du: peut("partenaires.nets") && allume("du"),
    salaires: peut("salaires.voir") && allume("salaires"),
  };
  return ONGLETS.filter((o) => ouvert[o]);
}

// Toutes les entreprises de la personne : [{ id, onglets }], celles qui n'ouvrent rien sont absentes. Les salaires ont leur propre entrée au
// menu : seuls, ils n'ouvrent pas la Comptabilité.
export const accesComptables = (entreprises) => entreprises.map((e) => ({ id: e.id, onglets: ongletsDe(e) })).filter((e) => e.onglets.some((o) => o !== "salaires"));
// Les onglets de l'écran, toutes entreprises réunies, dans l'ordre.
export const ongletsReunis = (acces) => ONGLETS.filter((o) => o !== "salaires" && acces.some((a) => a.onglets.includes(o)));
