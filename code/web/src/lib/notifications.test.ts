import { describe, expect, it } from 'vitest';
import type { AppNotification } from '@travelsteps/shared';
import { groupNotifications } from './notifications';

const note = (id: number, createdAt: string): AppNotification => ({
  id,
  type: 'like',
  actor: null,
  actors: [],
  ids: [id],
  photoAssetId: null,
  day: null,
  dayNumber: null,
  travelId: null,
  travelName: null,
  postId: null,
  postTitle: null,
  excerpt: null,
  createdAt,
  read: false,
});

describe('groupNotifications', () => {
  const now = new Date('2026-07-08T20:00:00Z');
  const zone = 'Europe/Brussels';
  const keys = (items: AppNotification[]) =>
    groupNotifications(items, now, zone).map((g) => [g.key, g.items.map((n) => n.id)]);

  it('groups by calendar day: today, the six days before, earlier', () => {
    expect(
      keys([
        note(1, '2026-07-08T19:50:00Z'),
        note(2, '2026-07-08T00:30:00Z'), // 02:30 on 8 July in Brussels: still today
        note(3, '2026-07-07T21:30:00Z'), // 23:30 on 7 July: yesterday
        note(4, '2026-07-02T10:00:00Z'), // six days ago
        note(5, '2026-07-01T10:00:00Z'), // seven days ago
      ]),
    ).toEqual([
      ['today', [1, 2]],
      ['week', [3, 4]],
      ['earlier', [5]],
    ]);
  });

  it('uses the time zone for the calendar day, not 24 hours', () => {
    // 22:30 UTC on the 7th is 00:30 on the 8th in Brussels (today), 18:30 on the 7th in New York.
    expect(groupNotifications([note(1, '2026-07-07T22:30:00Z')], now, zone)[0]!.key).toBe('today');
    expect(groupNotifications([note(1, '2026-07-07T22:30:00Z')], now, 'America/New_York')[0]!.key)
      .toBe('week');
  });

  it('leaves empty groups out', () => {
    expect(keys([note(1, '2026-01-01T10:00:00Z')])).toEqual([['earlier', [1]]]);
    expect(keys([])).toEqual([]);
  });
});
