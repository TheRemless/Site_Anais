-- Retour de la migration 212 : les fiches restent lisibles, plus aucune ne s'émet ni ne s'annule.
begin;
drop function if exists paie_emettre(jsonb), paie_annuler(uuid, text);
drop function if exists paie_texte(jsonb, text, integer);
drop trigger if exists paie_figer_fiche on paie_fiches;
drop function if exists paie_figer_fiche();
drop trigger if exists paie_garder_fiche on paie_fiches;
drop function if exists paie_garder_fiche();
commit;
