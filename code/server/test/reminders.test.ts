import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { updateProfileSchema, type Role } from '@travelsteps/shared';
import { ContentStore } from '../src/content/store.js';
import { migrations, openDatabase, type DB } from '../src/db.js';
import { ReminderScheduler } from '../src/notifications/reminders.js';
import { NotificationService } from '../src/notifications/service.js';
import { UserRepository, type UserRecord } from '../src/users/repository.js';

const BRUSSELS = 'Europe/Brussels';
const NEW_YORK = 'America/New_York';
const PHOTO = '11111111-1111-4111-8111-111111111111';

let dir: string;
let db: DB;
let users: UserRepository;
let content: ContentStore;
let notifications: NotificationService;
let reminders: ReminderScheduler;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'travelsteps-reminders-'));
  db = openDatabase(':memory:');
  users = new UserRepository(db);
  content = new ContentStore(db);
  content.load();
  notifications = new NotificationService(db, content, users, dir, undefined);
  reminders = new ReminderScheduler(db, users, content, notifications);
});

afterEach(() => {
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

function user(name: string, role: Role = 'traveller', timeZone: string | null = BRUSSELS) {
  const u = users.create({ username: name, displayName: name, passwordHash: 'x', role });
  return users.update(u.id, { timeZone });
}

/** Lofoten, ongoing since 4 July 2026 (so 8 July is day 5). */
function travel(owner: UserRecord, extra: { endDate?: string | null; startDate?: string } = {}) {
  return content.createTravel(
    { name: 'Lofoten', startDate: extra.startDate ?? '2026-07-04', endDate: extra.endDate ?? null },
    owner.id,
  );
}

const sent = (u: UserRecord) =>
  db
    .prepare("SELECT day FROM notifications WHERE user_id = ? AND type = 'reminder' ORDER BY id")
    .pluck()
    .all(u.id) as string[];

const at = (iso: string) => new Date(iso);

describe('day reminder scheduler', () => {
  it('sends one reminder at the chosen local time and never again for that day', () => {
    const bert = user('bert');
    travel(bert);
    expect(reminders.run(at('2026-07-08T18:59:00Z'))).toBe(0); // 20:59 in Brussels
    expect(reminders.run(at('2026-07-08T19:00:00Z'))).toBe(1); // 21:00
    expect(reminders.run(at('2026-07-08T19:05:00Z'))).toBe(0); // next run: already sent
    expect(sent(bert)).toEqual(['2026-07-08']);
    expect(reminders.run(at('2026-07-09T19:00:00Z'))).toBe(1);
    expect(sent(bert)).toEqual(['2026-07-08', '2026-07-09']);
  });

  it('does not send afterwards when the server missed the moment', () => {
    const bert = user('bert');
    travel(bert);
    expect(reminders.run(at('2026-07-08T19:30:00Z'))).toBe(0);
    expect(sent(bert)).toEqual([]);
  });

  it('uses each traveller’s own time zone and reminder time', () => {
    const bert = user('bert');
    const piet = user('piet', 'traveller', NEW_YORK);
    users.update(piet.id, { reminderTime: '20:30' });
    const t = travel(bert);
    content.invite(t.id, piet.id, bert.id);
    content.acceptInvitation(t.id, piet.id);

    reminders.run(at('2026-07-08T19:00:00Z')); // 21:00 Brussels, 15:00 New York
    expect(sent(bert)).toEqual(['2026-07-08']);
    expect(sent(piet)).toEqual([]);

    reminders.run(at('2026-07-09T00:30:00Z')); // 20:30 in New York on 8 July
    expect(sent(piet)).toEqual(['2026-07-08']);
    expect(sent(bert)).toEqual(['2026-07-08']);
  });

  it('belongs to the day the reminder time fell on, also just after midnight', () => {
    const bert = user('bert', 'traveller', 'UTC');
    users.update(bert.id, { reminderTime: '23:58' });
    travel(bert);
    expect(reminders.run(at('2026-07-09T00:03:00Z'))).toBe(1);
    expect(sent(bert)).toEqual(['2026-07-08']);
  });

  it('falls back to the server time zone when the app reported none', () => {
    const bert = user('bert', 'traveller', null);
    travel(bert);
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: zone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(at('2026-07-08T12:00:00Z'));
    users.update(bert.id, { reminderTime: parts });
    expect(reminders.run(at('2026-07-08T12:00:00Z'))).toBe(1);
  });

  it('skips rest days, days with a step, ended and future travels', () => {
    const bert = user('bert');
    const t = travel(bert);
    content.setRestDay(t.id, '2026-07-08', bert.id);
    expect(reminders.run(at('2026-07-08T19:00:00Z'))).toBe(0);

    content.createPost({ title: 'Dag 6', date: '2026-07-09T10:00:00Z', travelId: t.id }, bert.id);
    expect(reminders.run(at('2026-07-09T19:00:00Z'))).toBe(0);
    // A step on the 9th does not cover the 10th.
    expect(reminders.run(at('2026-07-10T19:00:00Z'))).toBe(1);

    const ended = user('ended');
    travel(ended, { endDate: '2026-07-07' });
    expect(reminders.run(at('2026-07-08T19:00:00Z'))).toBe(0);
    expect(sent(ended)).toEqual([]);

    const future = user('future');
    travel(future, { startDate: '2026-07-09' });
    expect(reminders.run(at('2026-07-08T19:00:00Z'))).toBe(0);
  });

  it('counts a step on the day in the traveller’s own time zone', () => {
    const bert = user('bert');
    const t = travel(bert);
    // 01:30 on 9 July in Brussels: no step on the 8th.
    content.createPost({ title: 'Laat', date: '2026-07-08T23:30:00Z', travelId: t.id }, bert.id);
    expect(reminders.run(at('2026-07-08T19:00:00Z'))).toBe(1);
  });

  it('only reminds people who may post, who have it on and are not disabled', () => {
    const bert = user('bert');
    const viewer = user('kijker', 'viewer');
    const invited = user('uitgenodigd');
    const off = user('uit');
    const gone = user('weg');
    const t = travel(bert);
    content.setViewers(t.id, [viewer.id]);
    content.invite(t.id, invited.id, bert.id);
    for (const u of [off, gone]) {
      content.invite(t.id, u.id, bert.id);
      content.acceptInvitation(t.id, u.id);
    }
    users.update(off.id, { reminderEnabled: false });
    users.update(gone.id, { disabled: true });

    expect(reminders.run(at('2026-07-08T19:00:00Z'))).toBe(1);
    expect(sent(bert)).toEqual(['2026-07-08']);
    for (const u of [viewer, invited, off, gone]) expect(sent(u)).toEqual([]);
  });

  it('reads a reminder when a step for that day is published, drops it for a rest day', () => {
    const bert = user('bert');
    const t = travel(bert);
    reminders.run(at('2026-07-08T19:00:00Z'));
    reminders.run(at('2026-07-09T19:00:00Z'));
    expect(notifications.list(bert.id).unread).toBe(2);

    content.createPost({ title: 'Dag 5', date: '2026-07-08T15:00:00Z', travelId: t.id }, bert.id);
    notifications.resolveReminders(t.id);
    const items = notifications.list(bert.id).items;
    expect(items.map((n) => [n.day, n.read])).toEqual([
      ['2026-07-09', false],
      ['2026-07-08', true],
    ]);

    content.setRestDay(t.id, '2026-07-09', bert.id);
    notifications.dropReminders(t.id, '2026-07-09');
    expect(notifications.list(bert.id).items.map((n) => n.day)).toEqual(['2026-07-08']);
  });

  it('builds the push message with both actions in the recipient’s language', () => {
    const bert = user('bert');
    const t = travel(bert);
    const nl = notifications.reminderPayload(t.id, '2026-07-08', 'nl');
    expect(nl.title).toBe('Dag 5 vergeten?');
    expect(nl.body).toBe(
      'Woensdag 8 juli heeft nog geen stap in Lofoten. Een paar zinnen en één foto is genoeg.',
    );
    expect(nl.actions?.map((a) => a.action)).toEqual(['write', 'rest']);
    expect(nl.writeUrl).toBe(`/posts/nieuw?reis=${t.id}&datum=2026-07-08`);
    expect(nl.restDay).toEqual({ travelId: t.id, day: '2026-07-08' });
    expect(notifications.reminderPayload(t.id, '2026-07-08', 'en').title).toBe('Forgot day 5?');
  });
});

describe('notification list', () => {
  it('shows the step photo and the reminder fields', () => {
    const bert = user('bert');
    const lies = user('lies');
    const t = travel(bert);
    const post = content.createPost(
      { title: 'Henningsvær', date: '2026-07-08T10:00:00Z', travelId: t.id, photos: [PHOTO] },
      bert.id,
    );
    notifications.notify([bert.id], {
      type: 'comment',
      actorId: lies.id,
      travelId: t.id,
      postId: post.id,
    });
    reminders.run(at('2026-07-09T19:00:00Z'));
    const [reminder, comment] = notifications.list(bert.id).items;
    expect(comment).toMatchObject({ type: 'comment', photoAssetId: PHOTO, ids: [expect.any(Number)] });
    expect(reminder).toMatchObject({
      type: 'reminder',
      day: '2026-07-09',
      dayNumber: 6,
      travelName: 'Lofoten',
      photoAssetId: null,
      actor: null,
      actors: [],
    });
  });

  it('combines likes per step and day and marks the whole group read', () => {
    const bert = user('bert');
    const [jonas, marleen, lies] = [user('jonas'), user('marleen'), user('lies')];
    const t = travel(bert);
    const post = content.createPost(
      { title: 'Eerste', date: '2026-07-08T10:00:00Z', travelId: t.id },
      bert.id,
    );
    const like = (actor: UserRecord, createdAt: string) => {
      notifications.notify([bert.id], {
        type: 'like',
        actorId: actor.id,
        travelId: t.id,
        postId: post.id,
      });
      db.prepare('UPDATE notifications SET created_at = ? WHERE id = (SELECT MAX(id) FROM notifications)').run(createdAt);
    };
    like(jonas, '2026-07-08T09:00:00Z');
    like(marleen, '2026-07-08T12:00:00Z');
    like(lies, '2026-07-09T09:00:00Z'); // the next day: a row of its own

    const { items, unread } = notifications.list(bert.id);
    expect(unread).toBe(3);
    expect(items).toHaveLength(2);
    expect(items[0]!.actors.map((a) => a.displayName)).toEqual(['lies']);
    expect(items[1]!.actors.map((a) => a.displayName)).toEqual(['marleen', 'jonas']);
    expect(items[1]!.ids).toHaveLength(2);

    notifications.markRead(bert.id, items[1]!.ids);
    const after = notifications.list(bert.id);
    expect(after.unread).toBe(1);
    expect(after.items.map((n) => n.read)).toEqual([false, true]);
  });

  it('does not combine a read like with an unread one', () => {
    const bert = user('bert');
    const [jonas, marleen] = [user('jonas'), user('marleen')];
    const t = travel(bert);
    const post = content.createPost(
      { title: 'Eerste', date: '2026-07-08T10:00:00Z', travelId: t.id },
      bert.id,
    );
    for (const actor of [jonas, marleen]) {
      notifications.notify([bert.id], {
        type: 'like',
        actorId: actor.id,
        travelId: t.id,
        postId: post.id,
      });
    }
    notifications.markRead(bert.id, [notifications.list(bert.id).items[0]!.ids.at(-1)!]);
    expect(notifications.list(bert.id).items).toHaveLength(2);
  });
});

describe('migration 11 (reminders)', () => {
  it('keeps notification ids and links, and adds the reminder type', () => {
    const file = path.join(dir, 'old.db');
    const old = new Database(file);
    old.pragma('foreign_keys = OFF');
    for (const sql of migrations.slice(0, 10)) old.exec(sql);
    old.pragma('user_version = 10');
    const now = '2026-07-01T10:00:00.000Z';
    old
      .prepare(
        `INSERT INTO users (id, username, display_name, password_hash, role, created_at, updated_at)
         VALUES ('u1', 'bert', 'Bert', 'x', 'traveller', ?, ?)`,
      )
      .run(now, now);
    old
      .prepare(
        `INSERT INTO travels (id, slug, owner_id, name, start_date, created_at, updated_at, color)
         VALUES ('t1', 'lofoten', 'u1', 'Lofoten', '2026-07-01', ?, ?, 'forest')`,
      )
      .run(now, now);
    old
      .prepare(
        `INSERT INTO posts (id, travel_id, author_id, slug, title, date, created_at, updated_at, published_at)
         VALUES ('p1', 't1', 'u1', 'eerste', 'Eerste', ?, ?, ?, ?)`,
      )
      .run(now, now, now, now);
    old
      .prepare(
        `INSERT INTO comments (id, post_id, user_id, text, created_at, updated_at)
         VALUES ('c1', 'p1', 'u1', 'Mooi!', ?, ?)`,
      )
      .run(now, now);
    const insert = old.prepare(
      `INSERT INTO notifications (id, user_id, type, actor_id, travel_id, post_id, comment_id, created_at, read_at)
       VALUES (?, 'u1', ?, 'u1', 't1', 'p1', ?, ?, ?)`,
    );
    insert.run(7, 'like', null, now, now);
    insert.run(12, 'comment', 'c1', now, null);
    old.close();

    const upgraded = openDatabase(file);
    try {
      const rows = upgraded
        .prepare('SELECT id, type, comment_id, read_at, day FROM notifications ORDER BY id')
        .all();
      expect(rows).toEqual([
        { id: 7, type: 'like', comment_id: null, read_at: now, day: null },
        { id: 12, type: 'comment', comment_id: 'c1', read_at: null, day: null },
      ]);
      expect(upgraded.prepare('SELECT reminder_enabled, reminder_time, time_zone FROM users').get())
        .toEqual({ reminder_enabled: 1, reminder_time: '21:00', time_zone: null });
      upgraded
        .prepare(
          "INSERT INTO notifications (user_id, type, travel_id, day, created_at) VALUES ('u1', 'reminder', 't1', '2026-07-02', ?)",
        )
        .run(now);
      expect(upgraded.prepare('SELECT MAX(id) AS id FROM notifications').get()).toEqual({ id: 13 });
      // Deleting the comment still removes its notification (the cascade survived the rebuild).
      upgraded.prepare("DELETE FROM comments WHERE id = 'c1'").run();
      expect(upgraded.prepare('SELECT COUNT(*) AS n FROM notifications').get()).toEqual({ n: 2 });
      // Deleting a user removes the reminder bookkeeping too.
      upgraded
        .prepare(
          `INSERT INTO users (id, username, display_name, password_hash, role, created_at, updated_at)
           VALUES ('u2', 'lies', 'Lies', 'x', 'traveller', ?, ?)`,
        )
        .run(now, now);
      upgraded.prepare("INSERT INTO reminders_sent VALUES ('u2', 't1', '2026-07-02')").run();
      upgraded.prepare("DELETE FROM users WHERE id = 'u2'").run();
      expect(upgraded.prepare('SELECT COUNT(*) AS n FROM reminders_sent').get()).toEqual({ n: 0 });
    } finally {
      upgraded.close();
    }
  });
});

describe('profile reminder settings', () => {
  it('accepts a time and an IANA time zone and refuses anything else', () => {
    const ok = updateProfileSchema.safeParse({
      reminderEnabled: false,
      reminderTime: '07:05',
      timeZone: 'Europe/Brussels',
    });
    expect(ok.success).toBe(true);
    for (const bad of [
      { reminderTime: '24:00' },
      { reminderTime: '9:00' },
      { timeZone: 'Mars/Olympus' },
      { timeZone: '' },
      {},
    ]) {
      expect(updateProfileSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });
});
