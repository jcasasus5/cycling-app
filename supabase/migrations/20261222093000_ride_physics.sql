alter table public.user_settings
  add column bike_weight_kg numeric not null default 9 check (bike_weight_kg between 1 and 80),
  add column trainer_difficulty integer not null default 100 check (trainer_difficulty between 0 and 100),
  add column trainer_max_grade numeric not null default 0 check (trainer_max_grade between 0 and 50),
  add column trainer_descent_limit numeric not null default 10 check (trainer_descent_limit between 0 and 50);
