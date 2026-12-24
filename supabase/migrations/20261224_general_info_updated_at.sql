-- 일반정보수집: 마지막 수정 시각(updated_at)
-- 앱이 30초마다 "개수 + 마지막 수정 시각"만 확인하고, 바뀌었을 때만 전체 목록을 받기 위해 필요하다.
-- 이 SQL을 실행하기 전에는 예전 방식(5분마다 전체 다시 받기, 정보 화면에서만)으로 동작한다.

alter table public.general_info_items
  add column if not exists updated_at timestamptz not null default now();

create or replace function public.general_info_items_touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists general_info_items_touch_updated_at on public.general_info_items;
create trigger general_info_items_touch_updated_at
  before update on public.general_info_items
  for each row execute function public.general_info_items_touch_updated_at();

create index if not exists general_info_items_updated_at_idx
  on public.general_info_items (updated_at desc);
