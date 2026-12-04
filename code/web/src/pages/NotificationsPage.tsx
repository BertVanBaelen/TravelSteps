import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { AppNotification, NotificationPage, UserRef } from '@travelsteps/shared';
import { api, errorMessage } from '../api';
import { useUser } from '../auth/AuthContext';
import { useBlog } from '../blog/BlogContext';
import { Avatar, AvatarStack } from '../components/Avatar';
import { useCelebrate } from '../components/Celebration';
import { EmptyState } from '../components/EmptyState';
import { Alert } from '../components/Field';
import {
  BellIcon,
  CalendarIcon,
  CheckIcon,
  CloseIcon,
  CommentIcon,
  FootprintIcon,
  HeartIcon,
  MailIcon,
  MoonIcon,
  PencilIcon,
} from '../components/icons';
import { SkeletonCards } from '../components/Skeleton';
import { PageActions, usePageTitle } from '../components/PageTitle';
import { PushToggle } from '../components/PushToggle';
import { messages, useLanguage, useT } from '../i18n';
import { dateFormat, formatDateTime, formatRelative, mediaUrl } from '../lib/format';
import { groupNotifications } from '../lib/notifications';
import { useOnline } from '../offline/db';

/** Icon that says what happened, on the corner of the avatar. */
function badgeIcon(type: string): ReactNode {
  switch (type) {
    case 'like':
      return <HeartIcon />;
    case 'comment':
      return <CommentIcon />;
    case 'post':
      return <FootprintIcon />;
    case 'invite':
      return <MailIcon />;
    case 'reminder':
      return <CalendarIcon />;
    default:
      return <BellIcon />;
  }
}

/** "Jonas en Marleen", or "Jonas, Marleen en 2 anderen" for more. */
function actorNames(actors: UserRef[], language: string): string {
  const names = actors.map((a) => a.displayName);
  if (names.length === 0) return messages().blog.deletedUser;
  const shown = names.slice(0, 2);
  const extra = names.length - shown.length;
  const list = extra > 0 ? [...shown, messages().notifications.others(extra)] : shown;
  return new Intl.ListFormat(language, { style: 'long', type: 'conjunction' }).format(list);
}

/** The one short line. Types this version does not know get a generic line, never a crash. */
function Line({ n }: { n: AppNotification }) {
  const msg = useT();
  const language = useLanguage();
  const title = <em>{n.postTitle ?? ''}</em>;
  const around = (parts: { before: string; after: string }) => (
    <>
      {parts.before}
      {title}
      {parts.after}
    </>
  );
  switch (n.type) {
    case 'post':
      return around(
        msg.notifications.post(n.actor?.displayName ?? msg.blog.deletedUser, n.travelName ?? ''),
      );
    case 'like':
      return around(
        msg.notifications.like(actorNames(n.actors, language), Math.max(1, n.actors.length)),
      );
    case 'comment':
      return around(msg.notifications.comment(n.actor?.displayName ?? msg.blog.deletedUser));
    case 'invite':
      return <>{msg.notifications.invite(n.actor?.displayName ?? msg.blog.deletedUser, n.travelName ?? '')}</>;
    default:
      return <>{msg.notifications.other}</>;
  }
}

function link(n: AppNotification): string | null {
  if (n.postId) return n.type === 'comment' ? `/post/${n.postId}#reacties` : `/post/${n.postId}`;
  if (n.travelId) return `/reizen/${n.travelId}`;
  return null;
}

/** "Woensdag 8 juli" for the day a reminder is about. */
function longDay(day: string): string {
  const text = dateFormat({ weekday: 'long', day: 'numeric', month: 'long' }).format(
    new Date(`${day}T12:00:00`),
  );
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function NotificationsPage() {
  const msg = useT();
  // "‹ Meldingen" as one back control leaves room for "Alles gelezen" on a phone.
  usePageTitle(msg.notifications.title, { back: '/', backLabel: msg.notifications.title });
  const me = useUser();
  const online = useOnline();
  const navigate = useNavigate();
  const celebrate = useCelebrate();
  const { setUnread, reloadTravellers } = useBlog();
  const [items, setItems] = useState<AppNotification[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** Invitations handled on this page (accepted or declined). */
  const [handled, setHandled] = useState<Set<number>>(new Set());

  const load = useCallback(() => {
    api<NotificationPage>('/notifications')
      .then((r) => {
        setItems(r.items);
        setUnread(r.unread);
      })
      .catch((err) => setError(errorMessage(err)));
  }, [setUnread]);

  useEffect(load, [load]);

  const groups = useMemo(() => groupNotifications(items ?? []), [items]);

  /** One row can stand for several notifications (combined likes); no ids marks all as read. */
  async function markRead(ids?: number[]) {
    const r = await api<{ unread: number }>('/notifications/read', {
      method: 'POST',
      body: ids ? { ids } : {},
    });
    setUnread(r.unread);
    setItems(
      (list) =>
        list?.map((n) =>
          ids === undefined || n.ids.some((id) => ids.includes(id)) ? { ...n, read: true } : n,
        ) ?? null,
    );
  }

  function open(n: AppNotification) {
    if (!n.read) void markRead(n.ids).catch(() => undefined);
    const to = link(n);
    if (to) navigate(to);
  }

  async function answer(n: AppNotification, accept: boolean) {
    if (!n.travelId) return;
    setError(null);
    setNotice(null);
    try {
      if (accept) await api(`/travels/${n.travelId}/invitation/accept`, { method: 'POST' });
      else await api(`/travels/${n.travelId}/members/${me.id}`, { method: 'DELETE' });
      setHandled((s) => new Set(s).add(n.id));
      if (accept) void celebrate('invite');
      setNotice(accept ? msg.notifications.accepted : msg.notifications.declined);
      if (!n.read) await markRead(n.ids);
      reloadTravellers();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  function writeStep(n: AppNotification) {
    if (!n.travelId || !n.day) return;
    if (!n.read) void markRead(n.ids).catch(() => undefined);
    navigate(`/posts/nieuw?reis=${n.travelId}&datum=${n.day}`);
  }

  /** The server removes the reminder together with marking the day. */
  async function restDay(n: AppNotification) {
    if (!n.travelId || !n.day) return;
    setError(null);
    setNotice(null);
    try {
      await api(`/travels/${n.travelId}/rest-days/${n.day}`, { method: 'PUT' });
      setNotice(msg.notifications.restNoted);
      load();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  function reminderBody(n: AppNotification) {
    const reminderTime = me.reminderTime ?? '21:00';
    return (
      <div className="notification-body">
        <strong className="notification-title">{msg.notifications.reminderTitle(n.dayNumber ?? 1)}</strong>
        <span>{msg.notifications.reminderBody(longDay(n.day ?? ''), n.travelName ?? '')}</span>
        <div className="row-actions">
          <button type="button" className="btn btn-primary" onClick={() => writeStep(n)}>
            <PencilIcon />
            {msg.notifications.reminderWrite}
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => void restDay(n)}
            disabled={!online}
          >
            <MoonIcon />
            {msg.notifications.reminderRest}
          </button>
        </div>
        {!online && <span className="muted small">{msg.journey.restOffline}</span>}
        <span className="muted small">
          {msg.notifications.reminderFooter(reminderTime)}{' '}
          <Link to="/profiel/meldingen" className="btn-text">
            {msg.notifications.reminderAdjust}
          </Link>
        </span>
        <time className="muted" dateTime={n.createdAt} title={formatDateTime(n.createdAt)}>
          {formatRelative(n.createdAt)}
        </time>
      </div>
    );
  }

  function row(n: AppNotification) {
    const reminder = n.type === 'reminder' && n.day !== null && n.travelId !== null;
    return (
      <li key={n.id} className={n.read ? 'notification' : 'notification unread'}>
        <div className="notification-lead">
          {reminder ? (
            <span className="notification-icon">
              <CalendarIcon />
            </span>
          ) : n.actors.length > 1 ? (
            <AvatarStack users={n.actors} max={3} />
          ) : (
            <Avatar user={n.actor} size="m" />
          )}
          {!reminder && (
            <span className={`notification-badge notification-badge-${n.type}`} aria-hidden>
              {badgeIcon(n.type)}
            </span>
          )}
        </div>
        {reminder ? (
          reminderBody(n)
        ) : (
          <div className="notification-body">
            <button type="button" className="notification-text" onClick={() => open(n)}>
              <Line n={n} />
              {n.excerpt && (
                <span
                  className={
                    n.type === 'comment' ? 'notification-excerpt quote' : 'notification-excerpt'
                  }
                >
                  {n.excerpt}
                </span>
              )}
            </button>
            <time className="muted" dateTime={n.createdAt} title={formatDateTime(n.createdAt)}>
              {formatRelative(n.createdAt)}
            </time>
            {n.type === 'invite' && n.travelId && !handled.has(n.id) && (
              <div className="row-actions">
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => void answer(n, true)}
                >
                  <CheckIcon />
                  {msg.notifications.accept}
                </button>
                <button type="button" className="btn" onClick={() => void answer(n, false)}>
                  <CloseIcon />
                  {msg.notifications.decline}
                </button>
                <Link to={`/reizen/${n.travelId}`} className="btn-text">
                  {n.travelName}
                </Link>
              </div>
            )}
          </div>
        )}
        {n.photoAssetId && (
          <button
            type="button"
            className="notification-photo"
            tabIndex={-1}
            aria-hidden
            onClick={() => open(n)}
          >
            <img src={mediaUrl(n.photoAssetId, 'thumbnail')} alt="" loading="lazy" />
          </button>
        )}
      </li>
    );
  }

  return (
    <section className="page">
      {items?.some((n) => !n.read) && (
        <PageActions>
          <button
            type="button"
            className="btn btn-small"
            onClick={() => void markRead().catch(() => undefined)}
          >
            <CheckIcon />
            {msg.notifications.markAll}
          </button>
        </PageActions>
      )}
      {error && <Alert kind="error">{error}</Alert>}
      {notice && <Alert kind="success">{notice}</Alert>}
      {items === null && !error && <SkeletonCards count={4} />}
      {items?.length === 0 && <EmptyState icon={<BellIcon />} text={msg.notifications.empty} />}
      {groups.map((g) => (
        <section key={g.key} className="notification-group">
          <h2 className="notification-group-title">
            {g.key === 'today'
              ? msg.notifications.groupToday(g.items.filter((n) => !n.read).length)
              : g.key === 'week'
                ? msg.notifications.groupWeek
                : msg.notifications.groupEarlier}
          </h2>
          <ul className="notification-list card">{g.items.map(row)}</ul>
        </section>
      ))}
      <PushToggle />
    </section>
  );
}
