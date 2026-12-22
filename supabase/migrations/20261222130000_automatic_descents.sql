-- Zero now means automatic, as for climbs. Keep old zero limits flat.
alter table public.user_settings alter column trainer_descent_limit set default 0;
update public.user_settings set enable_negative_grades = false where trainer_descent_limit = 0;
update public.user_settings set trainer_descent_limit = 0 where trainer_descent_limit = 10;
