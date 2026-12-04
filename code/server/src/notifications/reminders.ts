import type { FastifyBaseLogger } from 'fastify';
import { isTraveller } from '@travelsteps/shared';
import type { DB } from '../db.js';
import type { ContentStore } from '../content/store.js';
import type { UserRepository } from '../users/repository.js';
import type { NotificationService } from './service.js';
import { localParts, minutesOf, zoneOrServer } from './time.js';

/** How often the scheduler looks. */
export const REMINDER_INTERVAL_MS = 5 * 60 * 1000;
/**
 * A reminder is only sent in the first minutes after its time (two runs). A server that was
 * down at that moment does not send it afterwards.
 */
const WINDOW_MINUTES = 10;

/**
 * "Forgot day N?" (V3-6): once a day, at the time chosen by each traveller in their own time
 * zone, remind them of an ongoing travel they may post in whose day has no step and is not a
 * rest day. `reminders_sent` keeps it to one reminder per user, travel and day.
 */
export class ReminderScheduler {
  constructor(
    private readonly db: DB,
    private readonly users: UserRepository,
    private readonly content: ContentStore,
    private readonly notifications: NotificationService,
    private readonly log?: FastifyBaseLogger,
  ) {}

  /** One run at `now`; returns the number of reminders sent. */
  run(now: Date = new Date()): number {
    let sent = 0;
    for (const user of this.users.list()) {
      if (user.disabled || !user.reminderEnabled || !isTraveller(user.role)) continue;
      try {
        sent += this.remindUser(user, now);
      } catch (err) {
        this.log?.error({ err: String(err), userId: user.id }, 'Herinnering versturen mislukt');
      }
    }
    return sent;
  }

  private remindUser(user: ReturnType<UserRepository['list']>[number], now: Date): number {
    const zone = zoneOrServer(user.timeZone);
    const late = (localParts(now, zone).minutes - minutesOf(user.reminderTime) + 1440) % 1440;
    if (late >= WINDOW_MINUTES) return 0;
    // The day the reminder time fell on (still yesterday shortly after midnight).
    const day = localParts(new Date(now.getTime() - late * 60_000), zone).day;
    const markSent = this.db.prepare(
      'INSERT OR IGNORE INTO reminders_sent (user_id, travel_id, day) VALUES (?, ?, ?)',
    );
    let sent = 0;
    for (const travel of this.content.listTravels()) {
      if (!this.content.canPost(user, travel.id)) continue;
      if (day < travel.startDate || (travel.endDate !== null && day > travel.endDate)) continue;
      if (this.content.restDays(travel.id).includes(day)) continue;
      const hasStep = this.content
        .listPosts(travel.id)
        .some((p) => localParts(new Date(p.date), zone).day === day);
      if (hasStep) continue;
      if (markSent.run(user.id, travel.id, day).changes === 0) continue;
      this.notifications.remind(user.id, travel.id, day);
      sent++;
    }
    return sent;
  }
}
