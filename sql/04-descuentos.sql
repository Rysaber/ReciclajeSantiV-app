begin;
alter table public.tares add column active boolean not null default true,
  add column is_bag boolean not null default false;
create unique index tares_single_bag on public.tares (is_bag) where is_bag;
commit;
