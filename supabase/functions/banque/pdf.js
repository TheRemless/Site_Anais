// Relevé en PDF, source de secours (module Banque, 01.12.2026) : Claude recopie les lignes du PDF dans une forme fixe, puis le code les remet
// dans la grille de l'export Excel et refait exactement les mêmes contrôles (releve.js). Claude ne décide de rien ici : une ligne mal lue
// fait échouer l'équation des soldes ou le solde courant, et l'import est refusé.
// Dans le PDF de Krungthai, retraits et dépôts sont deux colonnes sans signe : la forme les garde séparés, le code met le signe.
// Logique pure, testée par tests/gestion-banque-rapprocher.test.js.

export const SCHEMA_PDF = {
  type: "object",
  additionalProperties: false,
  required: ["nom", "numero", "type", "devise", "periode", "demande_le", "solde_debut", "solde_fin", "total_retraits", "total_depots", "mouvements"],
  properties: {
    nom: { type: "string" },
    numero: { type: "string" },
    type: { type: "string" },
    devise: { type: "string" },
    periode: { type: "string", description: "MM/AAAA, comme imprimé" },
    demande_le: { type: "string", description: "JJ/MM/AAAA, comme imprimé" },
    solde_debut: { type: "string" },
    solde_fin: { type: "string" },
    total_retraits: { type: "object", additionalProperties: false, required: ["nombre", "montant"], properties: { nombre: { type: "integer" }, montant: { type: "string" } } },
    total_depots: { type: "object", additionalProperties: false, required: ["nombre", "montant"], properties: { nombre: { type: "integer" }, montant: { type: "string" } } },
    mouvements: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["date", "code", "description", "retrait", "depot", "taxe", "solde", "canal"],
        properties: {
          date: { type: "string", description: "JJ/MM/AAAA HH:MM" },
          code: { type: "string" },
          description: { type: "string", description: "toute la description, lignes de suite comprises, séparées par une espace" },
          retrait: { type: "string", description: "montant sans signe, ou vide" },
          depot: { type: "string", description: "montant sans signe, ou vide" },
          taxe: { type: "string" },
          solde: { type: "string" },
          canal: { type: "string" },
        },
      },
    },
  },
};

export const PROMPT_PDF = `Recopie ce relevé bancaire dans la forme demandée, exactement comme il est imprimé.
- Une entrée par ligne de mouvement, dans l'ordre du relevé, de la première à la dernière page. Ne saute aucune ligne, n'en ajoute aucune.
- Les montants tels qu'imprimés (séparateurs compris), sans les recalculer. Un retrait va dans « retrait », un dépôt dans « depot », l'autre reste vide.
- Les lignes BEGINNING BALANCE et ENDING BALANCE donnent solde_debut et solde_fin ; les lignes Total Withdrawal et Total Deposit donnent les totaux.
- Une description sur deux lignes se recolle en une seule.
- Si une valeur est illisible, laisse-la vide : le code refusera l'import plutôt que d'enregistrer une valeur devinée.`;

export function parametresPdf(pdfBase64, modele) {
  return {
    model: modele,
    max_tokens: 64000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA_PDF } },
    messages: [
      {
        role: "user",
        content: [
          { type: "document", source: { type: "base64", media_type: "application/pdf", data: pdfBase64 } },
          { type: "text", text: PROMPT_PDF },
        ],
      },
    ],
  };
}

// La lecture de Claude → la grille de l'export Excel (mêmes titres, mêmes lignes de solde et de totaux), que lit lireReleve().
export function grilleDepuisPdf(v) {
  const net = (x) => String(x ?? "").trim();
  const signe = (m) => (net(m.retrait) ? `-${net(m.retrait).replace(/^-/, "")}` : net(m.depot));
  return [
    ["Account Statement"],
    ["Account Name", net(v.nom)],
    ["Account Number", net(v.numero)],
    ["Account Type", net(v.type)],
    ["Currency", net(v.devise)],
    ["Statement Period", net(v.periode)],
    ["Request Date", net(v.demande_le)],
    ["Date/ Time", "Transaction Code", "Description", "Cheque No.", "Withdrawal / Deposit", "Tax", "Balance", "Channel"],
    ["", "", "BEGINNING BALANCE", "", "", "", net(v.solde_debut), ""],
    ...(Array.isArray(v.mouvements) ? v.mouvements : []).map((m) => [net(m.date), net(m.code), net(m.description), "", signe(m), net(m.taxe), net(m.solde), net(m.canal)]),
    ["", "", "ENDING BALANCE", "", "", "", net(v.solde_fin), ""],
    ["", "", `Total Withdrawal ${Number(v.total_retraits?.nombre) || 0} items`, "", net(v.total_retraits?.montant), "", "", ""],
    ["", "", `Total Deposit ${Number(v.total_depots?.nombre) || 0} items`, "", net(v.total_depots?.montant), "", "", ""],
  ];
}
