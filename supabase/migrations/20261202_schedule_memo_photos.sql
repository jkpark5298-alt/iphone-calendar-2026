-- 일정 기록의 「메모」와 「사진」용. Supabase SQL Editor에서 한 번 실행한다.
-- 실행하기 전에는 앱의 일정 입력 폼에 메모·사진 칸이 나오지 않고, 기존 일정 저장에는 영향이 없다.

-- 1) 일정별 메모(추가 사항)
alter table public.calendar_schedules
  add column if not exists memo text default '';

-- 2) 일정별 사진 목록: [{"url": "...", "path": "schedules/<일정id>/<파일>"}, ...]
--    사진 파일은 diary-photos 버킷의 schedules/ 폴더에 저장된다.
alter table public.calendar_schedules
  add column if not exists photos jsonb default '[]'::jsonb;

-- 3) API가 새 열을 바로 인식하도록 스키마 캐시를 새로 고친다.
notify pgrst, 'reload schema';
