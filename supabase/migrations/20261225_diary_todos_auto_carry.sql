-- 일기장 할 일: 자동 넘김(↻) 켜고 끄기
-- 켜진 일(기본)만 못 하면 다음 날로 자동으로 넘어가고, 끈 일은 그날에 남아 「늦은 일」(빨간 글자)로 보인다.
-- 이 SQL을 실행하기 전에는 예전처럼 못 한 일이 모두 넘어가고 ↻ 버튼이 보이지 않는다.

alter table public.diary_todos
  add column if not exists auto_carry boolean not null default true;
