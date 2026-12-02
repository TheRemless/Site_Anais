-- Retour de la migration 207 (relevés par partenaire). Refusé s'il existe des relevés marqués envoyés : ils sont la trace de ce qui est parti
-- à la fiduciaire. Les factures, les réservations et les réglages ne sont pas touchés (la clé reglages.fiduciaire.releves reste, sans effet).
begin;

do $$
begin
  -- Deux « if » : la table absente (retour rejoué) ne doit pas être lue.
  if to_regclass('public.fiduciaire_releves') is not null then
    if exists (select 1 from fiduciaire_releves where envoye_le is not null) then
      raise exception 'retour 207 refusé : des relevés sont marqués envoyés. Les exporter puis retirer la mention d''envoi avant de revenir.';
    end if;
  end if;
end $$;

drop function if exists retirer_envoi_releve_fiduciaire(uuid);
drop function if exists noter_telechargement_releve_fiduciaire(uuid);
drop function if exists envoyer_releves_fiduciaire(uuid[], date);
drop function if exists preparer_releve_fiduciaire(uuid, text, date);
drop function if exists fiduciaire_releve_partenaire(uuid, text, date);
drop function if exists fiduciaire_releve_lignes(uuid, date);
drop table if exists fiduciaire_releves;
drop function if exists fiduciaire_releve_voit(uuid);
drop function if exists fiduciaire_releve_figer();

commit;
