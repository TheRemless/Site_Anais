-- Retour en arrière de la migration 161 : les contraintes pays, locale et devise de la migration 157, à l'identique (forme seule).
-- Garde : une organisation dont la valeur n'a que la forme permise par la 161 (locale « zh-Hant-TW » ou « es-419 ») arrête le retour avant
-- toute écriture, message qui nomme la colonne et la valeur. Rejouable sans effet.
begin;

do $$
declare
  r record;
begin
  for r in select id, nom, pays, devise, locale from organisations order by id loop
    if r.pays is not null and r.pays !~ '^[A-Z]{2}$' then
      raise exception 'Retour 161 refusé, rien n''est écrit : organisations.pays « % » (organisation %, %) refusé par la contrainte de la 157.', r.pays, r.id, r.nom;
    end if;
    if r.devise is not null and r.devise !~ '^[A-Z]{3}$' then
      raise exception 'Retour 161 refusé, rien n''est écrit : organisations.devise « % » (organisation %, %) refusée par la contrainte de la 157.', r.devise, r.id, r.nom;
    end if;
    if r.locale is not null and r.locale !~ '^[a-z]{2,3}(-[A-Z]{2})?$' then
      raise exception 'Retour 161 refusé, rien n''est écrit : organisations.locale « % » (organisation %, %) refusée par la contrainte de la 157.', r.locale, r.id, r.nom;
    end if;
  end loop;
end $$;

alter table organisations drop constraint if exists organisations_pays_format;
alter table organisations add constraint organisations_pays_format check (pays is null or pays ~ '^[A-Z]{2}$');
alter table organisations drop constraint if exists organisations_locale_format;
alter table organisations add constraint organisations_locale_format check (locale is null or locale ~ '^[a-z]{2,3}(-[A-Z]{2})?$');
alter table organisations drop constraint if exists organisations_devise_format;
alter table organisations add constraint organisations_devise_format check (devise is null or devise ~ '^[A-Z]{3}$');

commit;
