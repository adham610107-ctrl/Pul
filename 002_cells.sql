-- Each banknote owns one cell (1..200). New notes take the lowest free cell; deleting frees it.
alter table public.banknotes add column cell_no smallint check (cell_no between 1 and 200);
update public.banknotes b set cell_no = r.rn
  from (select id, row_number() over (partition by user_id order by created_at) rn from public.banknotes) r where r.id = b.id;
alter table public.banknotes alter column cell_no set not null;
alter table public.banknotes add constraint banknotes_cell_unique unique (user_id, cell_no);

create or replace function public.enforce_cap() returns trigger language plpgsql as $$
declare free int;
begin
  perform pg_advisory_xact_lock(hashtext(new.user_id::text));
  select min(g) into free from generate_series(1,200) g
    where not exists (select 1 from public.banknotes where user_id = new.user_id and cell_no = g);
  if free is null then raise exception 'TARGET_REACHED'; end if;
  new.cell_no := free;
  return new;
end $$;
