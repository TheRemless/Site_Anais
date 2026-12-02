-- Retour en arrière de la migration 237 (lot L16) : profils.langue n'accepte plus que 'fr' et 'en'.
-- Revenir AUSSI à la version précédente de l'écran et de la fonction « rappels » : elles lisent de nouveau le droit et le type de compte.
-- (L'écran de la 237, s'il reste en ligne, retombe sur definir_ma_langue quand choisir_ma_langue manque : 'fr' et 'en' seulement.)
-- Chaque compte repris par la 237 retrouve sa langue d'avant (langues_avant_237). Un compte passé en 'th' après coup (Mon compte, invitation)
-- passe en 'en', la langue de repli qu'il lisait sur les écrans sans textes thaïs. Rien d'autre ne change. Rejouable.
-- Garde exprès (relecture R421-09) : definir_ma_langue revient à sa règle d'avant ('fr' et 'en'), avec search_path = public, pg_temp, plus sûr que le public seul de la migration 13.
-- Lecture de contrôle, avant et après : select coalesce(langue, '(vide)') as langue, count(*) from profils group by 1 order by 1;
begin;

do $$
declare
  contrainte record;
begin
  for contrainte in
    select c.conname from pg_constraint c
    where c.conrelid = 'public.profils'::regclass and c.contype = 'c'
      and c.conkey = array[(select attnum from pg_attribute where attrelid = 'public.profils'::regclass and attname = 'langue')]::smallint[]
  loop
    execute format('alter table profils drop constraint %I', contrainte.conname);
  end loop;
  if to_regclass('public.langues_avant_237') is not null then
    execute 'update profils p set langue = l.langue from langues_avant_237 l where l.user_id = p.user_id and p.langue = ''th''';
  end if;
  update profils set langue = 'en' where langue = 'th';
  alter table profils add constraint profils_langue_check check (langue in ('fr', 'en'));
end $$;

drop table if exists langues_avant_237;
drop function if exists choisir_ma_langue(text);

create or replace function definir_ma_langue(l text) returns void language sql security definer set search_path = public, pg_temp as $$
  update profils set langue = l where user_id = auth.uid() and l in ('fr', 'en')
$$;
revoke all on function definir_ma_langue(text) from public, anon;
grant execute on function definir_ma_langue(text) to authenticated;

commit;
