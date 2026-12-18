"""Run the Audius activity migration on a temporary local PostgreSQL.

pip install pgserver psycopg2-binary   (run as a non-root user)
python supabase/tests/audius_activity_labels.py

Or point TEST_DATABASE_URL at an empty, throwaway local database. Never a real one.
"""
import os
from pathlib import Path
import tempfile

import psycopg2

ROOT = Path(__file__).resolve().parents[2]
MIGRATION = ROOT / 'supabase/migrations/20261217170000_audius_activity_labels.sql'

BOOTSTRAP = """
create role anon; create role authenticated; create role service_role;
create table play_events (id bigint generated always as identity primary key, release_id text, day int);
create table telemetry_events (id uuid primary key default gen_random_uuid(), user_id uuid,
  event_type text, payload jsonb, created_at timestamptz default clock_timestamp());
create table audius_weekly_contests (week_start date primary key, tracks jsonb);
create table audius_contest_art (song_id text, week_start date, cover_url text);
create table song_max_scores (song_id text primary key, max_score int);
insert into audius_weekly_contests values
  ('2026-12-07', '[{"id":"ZRRBr6","title":"ya twin","artist":"Ronnie Stelly","artwork":"a.jpg"}]'),
  ('2026-12-14', '[{"id":"ZRRBr6","title":"ya twin","artist":"Ronnie Stelly","artwork":"a.jpg"}]');
insert into audius_contest_art values ('aud-ZRRBr6_deluxe', '2026-12-14', 'deluxe.webp');
insert into song_max_scores values ('audius-timezone-kisses', 1);
insert into play_events (release_id, day) values
  ('aud-ZRRBr6', 6), ('aud-8OBQ4Y9', 9), ('aud-bpP18AM', null), ('audius-deadly', null),
  ('day-351_deluxe', null), ('card-351', 351), ('day-014', 14), ('some-other-song', 77);
"""

with tempfile.TemporaryDirectory() as tmp:
    url = os.environ.get('TEST_DATABASE_URL')
    db = None
    if not url:
        import pgserver
        db = pgserver.get_server(tmp)
        url = db.get_uri()
    conn = psycopg2.connect(url)
    conn.autocommit = True
    cur = conn.cursor()

    def rows(sql, *args):
        cur.execute(sql, args)
        return cur.fetchall()

    cur.execute(BOOTSTRAP)
    before = rows('select id, day from play_events order by id')
    cur.execute(MIGRATION.read_text())
    cur.execute(MIGRATION.read_text())  # safe to run twice
    assert rows('select id, day from play_events order by id') == before, 'migration must not touch rows'

    preview = sorted(rows('select * from repair_play_event_days()'))
    assert [r[1:] for r in preview] == [(1, 0), (2, 0)], preview
    assert rows('select id, day from play_events order by id') == before, 'preview must not touch rows'

    applied = sorted(rows('select * from repair_play_event_days(true)'))
    assert [r[1:] for r in applied] == [(1, 1), (2, 2)], applied
    assert [r[0] for r in rows('select day from play_events order by id')] == [None, None, None, None, 351, 351, 14, 77]
    assert rows('select release_id, old_day, new_day from play_event_day_repairs order by play_event_id') == [
        ('aud-ZRRBr6', 6, None), ('aud-8OBQ4Y9', 9, None), ('day-351_deluxe', None, 351)]
    assert rows('select * from repair_play_event_days(true)') == []

    # An old cached client still sends the wrong day.
    assert rows("insert into play_events (release_id, day) values ('aud-ZRRBr6', 6) returning day") == [(None,)]
    assert rows("insert into play_events (release_id, day) values ('day-014_deluxe', null) returning day") == [(14,)]

    cur.execute("""insert into telemetry_events (event_type, payload) values
      ('game_end', '{"songId":"aud-ZRRBr6_deluxe","title":"spoofed","cover":"evil.jpg","score":5}'),
      ('game_end', '{"songId":"aud-unknown9","title":"spoofed"}'),
      ('game_end', '{"songId":"audius-timezone-kisses"}'),
      ('game_end', '{"songId":"card-351","title":"spoofed"}'),
      ('daily_claim', '{"day":351}'), ('page_view', '{}')""")
    feed = [r[0] for r in rows("select payload from get_recent_activity(array['game_end','daily_claim'], 30) order by created_at")]
    assert feed == [
        {'songId': 'aud-ZRRBr6_deluxe', 'score': 5, 'title': 'ya twin', 'artist': 'Ronnie Stelly', 'cover': 'deluxe.webp'},
        {'songId': 'aud-unknown9'},
        {'songId': 'audius-timezone-kisses', 'title': 'Timezone Kisses'},
        {'songId': 'card-351'}, {'day': 351}], feed
    for role in ('anon', 'authenticated'):
        assert rows("select has_function_privilege(%s, 'repair_play_event_days(boolean)', 'execute')", role) == [(False,)]
    conn.close()
    if db:
        db.cleanup()
print('audius activity migration: all checks passed')
