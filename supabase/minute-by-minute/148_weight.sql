-- Minute by Minute: height and weight (for BMI), on the Future page. Optional, like the rest.
alter table profiles add column if not exists height_in smallint check (height_in between 36 and 96);
alter table profiles add column if not exists weight_lb smallint check (weight_lb between 50 and 800);
