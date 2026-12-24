-- 일기장 할 일 (날짜별 To-do). 다 못 한 일은 앱이 오늘로 자동으로 넘긴다.
-- moved_to: 다른 날로 넘긴 날짜(넘긴 원래 항목에만), origin_date: 처음 적은 날짜(넘어온 항목에만)
CREATE TABLE IF NOT EXISTS public.diary_todos (
  id text PRIMARY KEY,
  entry_date date NOT NULL,
  text text NOT NULL DEFAULT '',
  done boolean NOT NULL DEFAULT false,
  done_at timestamptz,
  sort_order double precision NOT NULL DEFAULT 0,
  origin_date date,
  moved_to date,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS diary_todos_entry_date_idx ON public.diary_todos (entry_date);

ALTER TABLE public.diary_todos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS diary_todos_anon_all ON public.diary_todos;
CREATE POLICY diary_todos_anon_all
  ON public.diary_todos
  FOR ALL
  TO anon, authenticated
  USING (true)
  WITH CHECK (true);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.diary_todos TO anon, authenticated;
