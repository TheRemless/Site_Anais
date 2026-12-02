-- Retour de la migration 257 : retire le registre et le verrou des mises en ligne. L'outil n'en dépend pas, seule la commande
-- scripts/mettre-en-ligne.mjs refuse alors de partir. Refusé pendant une mise en ligne.
-- PERTE : le registre des migrations jouées. Avant, refaire sa copie : node scripts/mettre-en-ligne.mjs <commit> --cible production --geler

begin;

do $$
begin
  if to_regclass('mise_en_ligne.verrou') is not null then
    if exists (select 1 from mise_en_ligne.verrou) then
      raise exception 'retour 257 : une mise en ligne est en cours';
    end if;
  end if;
end
$$;

drop table if exists mise_en_ligne.passages;
drop table if exists mise_en_ligne.verrou;
drop table if exists mise_en_ligne.registre;
drop schema if exists mise_en_ligne;

commit;
