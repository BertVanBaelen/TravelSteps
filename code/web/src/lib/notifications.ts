import type { AppNotification } from '@travelsteps/shared';
import { daysBetween, dayOf } from './travel';

export type NotificationGroupKey = 'today' | 'week' | 'earlier';

export interface NotificationGroup {
  key: NotificationGroupKey;
  items: AppNotification[];
}

/**
 * Splits notifications (newest first) into today, the six days before and earlier, by calendar
 * day in the device's (or the given) time zone. Empty groups are left out.
 */
export function groupNotifications(
  items: AppNotification[],
  now: Date = new Date(),
  timeZone?: string,
): NotificationGroup[] {
  const today = dayOf(now.toISOString(), timeZone);
  const groups: NotificationGroup[] = [
    { key: 'today', items: [] },
    { key: 'week', items: [] },
    { key: 'earlier', items: [] },
  ];
  for (const n of items) {
    const age = daysBetween(dayOf(n.createdAt, timeZone), today);
    groups[age <= 0 ? 0 : age < 7 ? 1 : 2]!.items.push(n);
  }
  return groups.filter((g) => g.items.length > 0);
}
