import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import type { PostDetail, PostInput, RoutePreview, TravelSummary } from '@travelsteps/shared';
import { ApiError, api, errorMessage } from '../api';
import { useUser } from '../auth/AuthContext';
import { CameraButton } from '../components/CameraButton';
import { DatePicker, TimePicker } from '../components/DateTimePicker';
import { Alert, Field, SelectField } from '../components/Field';
import { LazyRichTextEditor } from '../components/LazyRichTextEditor';
import { LocationEditor, normalizeRoute, type RouteValue } from '../components/LocationEditor';
import { Markdown } from '../components/Markdown';
import { usePageTitle } from '../components/PageTitle';
import { PhotoPicker } from '../components/PhotoPicker';
import { SelectedPhotos } from '../components/SelectedPhotos';
import { SkeletonCards } from '../components/Skeleton';
import { StatsEditor, formToStats, statsToForm, type StatsForm } from '../components/StatsEditor';
import { travelOption } from '../components/TravelPicker';
import { CheckIcon, PhotoIcon, PlusIcon, SendIcon, TrashIcon } from '../components/icons';
import { pointKey, usePlaceNaming } from '../components/placeNaming';
import { useCelebrate } from '../components/Celebration';
import { useConfirm } from '../components/ConfirmDialog';
import { useLanguage, useT } from '../i18n';
import {
  dateFormat,
  formatDay,
  formatNumber,
  formatShortDateTime,
  fromLocalInput,
  parseNumber,
  toLocalInput,
} from '../lib/format';
import { suggestFromPhotos, suggestionPatch, type Touched } from '../lib/places';
import { travelDay } from '../lib/travel';
import { usePhotoPoints } from '../lib/usePhotoPoints';
import { db, newPostId, useOnline, withTimeout } from '../offline/db';
import { forgetLocalPhotos, resolvePhotoIds, useLocalPhotos } from '../offline/photos';
import { queuePost, savePost } from '../offline/sync';

const EMPTY_ROUTE: RouteValue = { locations: [], segments: [], arrival: { mode: 'lopen' } };
/** Max wait for local (IndexedDB) reads before the editor continues without them. */
const LOCAL_TIMEOUT_MS = 2000;

type Section = 1 | 2 | 3;

/** The requested travel (?reis=) if the user may post in it, else the most recent ongoing one, else the newest. */
function defaultTravel(travels: TravelSummary[], requested: string | null): string {
  const today = new Date().toISOString().slice(0, 10);
  const postable = travels
    .filter((t) => t.canPost)
    .sort((a, b) => b.startDate.localeCompare(a.startDate));
  return (
    postable.find((t) => t.id === requested)?.id ??
    postable.find((t) => t.startDate <= today && (!t.endDate || t.endDate >= today))?.id ??
    postable[0]?.id ??
    ''
  );
}

interface Suggestion {
  afstand?: number;
  hoogtemeters?: number;
}

/** One of the three parts of the editor: open, or folded to a tick and a one-line summary. */
function EditorSection({
  n,
  title,
  summary,
  open,
  done,
  onToggle,
  children,
}: {
  n: Section;
  title: string;
  summary: string;
  open: boolean;
  done: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const msg = useT();
  return (
    <section className="card editor-section" id={`editor-section-${n}`}>
      <h2 className="editor-section-head">
        <button
          type="button"
          className="editor-section-toggle"
          aria-expanded={open}
          aria-controls={`editor-section-body-${n}`}
          onClick={onToggle}
        >
          <span className={done ? 'editor-step done' : 'editor-step'} aria-hidden="true">
            {done ? <CheckIcon /> : n}
          </span>
          <span className="editor-section-title">
            {title}
            {!open && <span className="editor-section-summary">{summary}</span>}
          </span>
          {!open && <span className="editor-section-change">{msg.editor.change}</span>}
        </button>
      </h2>
      {open && (
        <div id={`editor-section-body-${n}`} className="editor-section-body stack">
          {children}
        </div>
      )}
    </section>
  );
}

export function PostEditorPage() {
  const msg = useT();
  const language = useLanguage();
  const me = useUser();
  const params = useParams();
  const [search, setSearch] = useSearchParams();
  const navigate = useNavigate();
  const online = useOnline();
  const confirm = useConfirm();
  const celebrate = useCelebrate();
  const conceptId = search.get('concept');
  const requestedTravel = useRef(search.get('reis'));
  // "Stap toevoegen" on an empty day of the route list (V3-5): that day, at noon.
  const requestedDay = /^\d{4}-\d{2}-\d{2}$/.test(search.get('datum') ?? '')
    ? search.get('datum')
    : null;
  // Existing post being edited, or a (restored) draft of a new post.
  const [postId] = useState(() => params.id ?? conceptId ?? newPostId());
  const isNew = !params.id;
  usePageTitle(isNew ? msg.editor.newTitle : msg.editor.editTitle, {
    back: isNew ? '/' : `/post/${postId}`,
    backLabel: msg.common.cancel,
  });

  const [travels, setTravels] = useState<TravelSummary[] | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [baseUpdatedAt, setBaseUpdatedAt] = useState<string | undefined>();
  const [localNotice, setLocalNotice] = useState(false);
  const [canDelete, setCanDelete] = useState(false);

  const [travelId, setTravelId] = useState('');
  const [title, setTitle] = useState('');
  const [date, setDate] = useState(() =>
    isNew && requestedDay ? `${requestedDay}T12:00` : toLocalInput(new Date().toISOString()),
  );
  const [body, setBody] = useState('');
  const [photos, setPhotos] = useState<string[]>([]);
  const [route, setRoute] = useState<RouteValue>(EMPTY_ROUTE);
  const [stats, setStats] = useState<StatsForm>(() => statsToForm({ custom: [] }));
  const [suggestion, setSuggestion] = useState<Suggestion | null>(null);
  const [preview, setPreview] = useState(false);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [busyLabel, setBusyLabel] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  /** The open part of the editor: a new step starts at the photos, an existing one is folded. */
  const [open, setOpen] = useState<Section | null>(isNew ? 1 : null);
  /** How far a new step has come (parts before it get a tick). */
  const [reached, setReached] = useState<number>(isNew ? 1 : 4);

  const names = usePlaceNaming(route, setRoute);

  // A one-day travel has no date to choose: the step is on that day, only the time varies.
  const fixedDay = travels?.find((t) => t.id === travelId && t.endDate === t.startDate)?.startDate;
  useEffect(() => {
    if (!fixedDay) return;
    setDate((d) =>
      d.startsWith(`${fixedDay}T`) ? d : `${fixedDay}T${d.split('T')[1] ?? '12:00'}`,
    );
  }, [fixedDay]);

  function applyInput(input: PostInput, statsForm?: StatsForm) {
    if (input.travelId) setTravelId(input.travelId);
    setTitle(input.title);
    setDate(toLocalInput(input.date));
    setBody(input.body ?? '');
    setPhotos(input.photos ?? []);
    const next = normalizeRoute({
      locations: input.locations ?? [],
      segments: input.segments ?? [],
      arrival: input.arrival ?? null,
    });
    // Places that are already there are never named (or renamed) behind the traveller's back.
    names.seed(next.locations);
    setRoute(next);
    setStats(statsForm ?? statsToForm({ ...input.stats, custom: input.stats?.custom ?? [] }));
    setBaseUpdatedAt(input.baseUpdatedAt);
  }

  /**
   * What the traveller has decided themselves. Suggestions from the photos only fill the rest:
   * everything of an existing or restored step counts as decided, so does a requested travel/day.
   */
  const touched = useRef<Touched>({
    travel: Boolean(requestedTravel.current),
    date: Boolean(requestedDay),
  });

  async function loadServer(): Promise<void> {
    const { post } = await api<{ post: PostDetail }>(`/posts/${postId}`);
    setCanDelete(post.canDelete);
    applyInput({ ...post, baseUpdatedAt: post.updatedAt });
  }

  useEffect(() => {
    let cancelled = false;
    api<{ travels: TravelSummary[] }>('/travels')
      .then((r) => {
        if (cancelled) return;
        setTravels(r.travels);
        if (isNew) setTravelId((t) => t || defaultTravel(r.travels, requestedTravel.current));
      })
      .catch(() => setTravels((t) => t ?? []));

    (async () => {
      // A local version (draft or queued) wins over the server version. Local storage must never
      // block the editor: on errors or when it hangs, continue without the local version.
      const local = await withTimeout(
        Promise.all([db.drafts.get(postId), db.outbox.get(postId)]).then(([d, o]) => d ?? o),
        LOCAL_TIMEOUT_MS,
        undefined,
      ).catch((err: unknown) => {
        console.warn('Local draft could not be read', err);
        return undefined;
      });
      if (cancelled) return;
      if (local) {
        touched.current = { travel: true, date: true, places: true };
        applyInput(local.input, 'statsForm' in local ? local.statsForm : undefined);
        if (isNew && 'section' in local && local.section) {
          setOpen(local.section);
          setReached(local.section);
        }
        if (!isNew) {
          setLocalNotice(true);
          // Only the permission is needed from the server; the local version stays.
          api<{ post: PostDetail }>(`/posts/${postId}`)
            .then((r) => !cancelled && setCanDelete(r.post.canDelete))
            .catch(() => undefined);
        }
      } else if (!isNew) {
        touched.current = { travel: true, date: true, places: true };
        await loadServer();
      }
      if (!cancelled) setLoaded(true);
    })().catch((err) => {
      if (!cancelled) setError(errorMessage(err));
    });
    return () => {
      cancelled = true;
    };
  }, [postId]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- Suggestions from the photos: travel, date and time, and the places ----
  const localPhotos = useLocalPhotos(photos);
  const photoPoints = usePhotoPoints(photos, localPhotos);
  const photoSuggestion = useMemo(
    () => suggestFromPhotos(photoPoints, travels ?? []),
    [photoPoints, travels],
  );
  const [suggested, setSuggested] = useState<{ travel: boolean; date: boolean; places: number }>({
    travel: false,
    date: false,
    places: 0,
  });
  const [hints, setHints] = useState<Record<string, string>>({});
  /** The places now are what an earlier suggestion put there (and may be replaced by a better one). */
  const placesSuggested = useRef(false);
  const current = useRef({ travelId, date, locations: route.locations });
  current.current = { travelId, date, locations: route.locations };

  useEffect(() => {
    if (!loaded || !isNew) return;
    const patch = suggestionPatch(
      photoSuggestion,
      touched.current,
      current.current,
      placesSuggested.current,
    );
    if (patch.travelId) setTravelId(patch.travelId);
    if (patch.takenAt) setDate(toLocalInput(patch.takenAt));
    if (patch.places) {
      const places = patch.places.slice(0, 50);
      placesSuggested.current = true;
      setRoute((r) =>
        normalizeRoute(
          {
            ...r,
            locations: places.map((c) => ({
              lat: c.lat,
              lng: c.lng,
              ...(c.name ? { name: c.name } : {}),
            })),
          },
          r.locations[0],
        ),
      );
      setHints(
        Object.fromEntries(
          places.filter((c) => c.from).map((c) => [pointKey(c), msg.locations.fromPhoto(c.from!)]),
        ),
      );
    }
    if (patch.travelId || patch.takenAt || patch.places) {
      setSuggested((s) => ({
        travel: Boolean(patch.travelId) || s.travel,
        date: Boolean(patch.takenAt) || s.date,
        places: patch.places?.length ?? s.places,
      }));
    }
  }, [photoSuggestion, loaded]); // eslint-disable-line react-hooks/exhaustive-deps

  function buildInput(strict: boolean): PostInput {
    let parsedStats;
    try {
      parsedStats = formToStats(stats);
    } catch (err) {
      if (strict) throw err;
      parsedStats = { custom: [] };
    }
    return {
      travelId: travelId || undefined,
      title,
      date: date ? fromLocalInput(date) : new Date().toISOString(),
      body,
      photos,
      locations: route.locations,
      segments: route.segments,
      arrival: route.arrival,
      stats: parsedStats,
      ...(baseUpdatedAt ? { baseUpdatedAt } : {}),
    };
  }

  // Autosave a local draft while writing.
  const routeSig = [
    route.locations,
    route.segments.map((s) => s.mode),
    route.arrival?.mode ?? null,
  ];
  const snapshot = JSON.stringify([travelId, title, date, body, photos, routeSig, stats, open]);
  const first = useRef(true);
  /** Set once the post is published or queued: no more autosaves or URL changes. */
  const done = useRef(false);
  const pendingSave = useRef<Promise<unknown>>(Promise.resolve());
  const draftRecord = () => ({
    id: postId,
    isNew,
    input: buildInput(false),
    statsForm: stats,
    section: open ?? (1 as Section),
    savedAt: Date.now(),
  });
  useEffect(() => {
    if (!loaded || done.current) return;
    if (first.current) {
      first.current = false;
      return;
    }
    const t = window.setTimeout(() => {
      if (done.current) return;
      const save = db.drafts
        .put(draftRecord())
        .then(() => {
          if (isNew && !conceptId && !done.current)
            setSearch({ concept: postId }, { replace: true });
        })
        .catch((err: unknown) => console.warn('Draft could not be stored locally', err));
      pendingSave.current = save;
    }, 800);
    return () => window.clearTimeout(t);
  }, [snapshot, loaded]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Removes the local draft/outbox copy in the background (after a pending autosave). */
  function forgetLocal() {
    void pendingSave.current
      .then(() => Promise.all([db.drafts.delete(postId), db.outbox.delete(postId)]))
      .catch((err: unknown) => console.warn('Local draft could not be deleted', err));
  }

  function onRoute(p: RoutePreview) {
    if (route.locations.length < 2 && p.distanceKm === 0) {
      setSuggestion(null);
      return;
    }
    const km = Math.round(p.distanceKm * 10) / 10;
    const m = Math.round(p.ascentM);
    const next: Suggestion = {};
    const fixed = { ...stats.fixed };
    let filled = false;
    for (const [key, val] of [
      ['afstand', km],
      ['hoogtemeters', m],
    ] as const) {
      if (val <= 0) continue;
      const current = fixed[key].trim();
      if (!current) {
        fixed[key] = String(val).replace('.', ',');
        filled = true;
      } else if (parseNumber(current) !== val) {
        next[key] = val;
      }
    }
    if (filled) setStats((s) => ({ ...s, fixed: { ...s.fixed, ...pick(fixed, s.fixed) } }));
    setSuggestion(next.afstand !== undefined || next.hoogtemeters !== undefined ? next : null);
  }

  function takeSuggestion() {
    if (!suggestion) return;
    setStats((s) => ({
      ...s,
      fixed: {
        ...s.fixed,
        ...(suggestion.afstand !== undefined
          ? { afstand: String(suggestion.afstand).replace('.', ',') }
          : {}),
        ...(suggestion.hoogtemeters !== undefined
          ? { hoogtemeters: String(suggestion.hoogtemeters) }
          : {}),
      },
    }));
    setSuggestion(null);
  }

  /** Queues the post locally; false when local storage does not respond. */
  async function queueLocally(input: PostInput): Promise<boolean> {
    const ok = await withTimeout(
      pendingSave.current.then(() => queuePost(postId, isNew, input)).then(() => true),
      LOCAL_TIMEOUT_MS * 2,
      false,
    ).catch(() => false);
    if (ok) {
      done.current = true;
      navigate('/', { replace: true });
    } else {
      setError(msg.sync.localFailed);
      setBusy(false);
    }
    return ok;
  }

  async function finish(input: PostInput) {
    setBusy(true);
    setBusyLabel(null);
    setError(null);
    setConflict(false);
    // A new step first gets its full-screen animation; only then is it published.
    if (isNew) await celebrate('step');
    if (!navigator.onLine) {
      await queueLocally(input);
      return;
    }
    try {
      // Photos taken in the app are in Immich before the step goes out (the step then shows them).
      if (input.photos?.some((id) => localPhotos.has(id))) setBusyLabel(msg.editor.uploadingPhotos);
      const resolved = { ...input, photos: await resolvePhotoIds(input.photos ?? []) };
      setBusyLabel(null);
      const post = await savePost(postId, isNew, resolved);
      // Navigate right away; cleaning up the local copy must not hold up the user.
      done.current = true;
      forgetLocal();
      void forgetLocalPhotos(input.photos ?? []);
      navigate(`/post/${post.id}`, { replace: true });
    } catch (err) {
      setBusyLabel(null);
      if (err instanceof ApiError && (err.status === 0 || err.status >= 500)) {
        await queueLocally(input);
        return;
      }
      if (err instanceof ApiError && err.status === 409 && err.code === 'CONFLICT')
        setConflict(true);
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    // Enter in a field of the first parts goes to the next part, it does not publish.
    if (isNew && open !== null && open !== 3) {
      goTo((open + 1) as Section);
      return;
    }
    if (!title.trim()) {
      setError(msg.editor.titleRequired);
      goTo(3);
      return;
    }
    let input: PostInput;
    try {
      input = buildInput(true);
    } catch (err) {
      setError((err as Error).message);
      goTo(3);
      return;
    }
    void finish(input);
  }

  function goTo(n: Section | null) {
    setOpen(n);
    if (n) {
      setReached((r) => Math.max(r, n));
      // After the section has opened, bring it into view (the sticky bar must not cover it).
      window.setTimeout(
        () => document.getElementById(`editor-section-${n}`)?.scrollIntoView({ block: 'start' }),
        0,
      );
    }
  }

  /** "Bewaar als concept": the draft is written now; the list is in Profiel. */
  async function saveDraft() {
    setBusy(true);
    await withTimeout(db.drafts.put(draftRecord()), LOCAL_TIMEOUT_MS, null).catch(() => null);
    done.current = true;
    navigate('/profiel');
  }

  function keepMine() {
    setBaseUpdatedAt(undefined);
    const input = buildInput(true);
    delete input.baseUpdatedAt;
    void finish(input);
  }

  async function takeServer() {
    if (!(await confirm({ title: msg.sync.takeServerTitle, message: msg.sync.confirmTakeServer })))
      return;
    await withTimeout(
      Promise.all([db.drafts.delete(postId), db.outbox.delete(postId)]),
      LOCAL_TIMEOUT_MS,
      null,
    ).catch(() => null);
    setConflict(false);
    setError(null);
    setLocalNotice(false);
    first.current = true;
    await loadServer().catch((err) => setError(errorMessage(err)));
  }

  async function discardLocal() {
    if (
      !(await confirm({
        title: msg.sync.discardTitle,
        message: msg.sync.confirmDiscard,
        confirmLabel: msg.sync.discard,
        danger: true,
      }))
    )
      return;
    await withTimeout(
      Promise.all([db.drafts.delete(postId), db.outbox.delete(postId)]),
      LOCAL_TIMEOUT_MS,
      null,
    ).catch(() => null);
    setLocalNotice(false);
    first.current = true;
    await loadServer().catch((err) => setError(errorMessage(err)));
  }

  /** Deletes the step (V3-4: moved here from the step page) and goes to its travel. */
  async function remove() {
    if (
      !(await confirm({
        title: msg.post.deleteTitle,
        message: msg.post.confirmDelete,
        confirmLabel: msg.common.delete,
        danger: true,
      }))
    )
      return;
    setBusy(true);
    setError(null);
    try {
      await api(`/posts/${postId}`, { method: 'DELETE' });
      done.current = true;
      forgetLocal();
      navigate(travelId ? `/reizen/${travelId}` : '/', { replace: true });
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  if (!loaded && !error) return <SkeletonCards count={1} />;
  const postable = travels?.filter((t) => t.canPost || t.id === travelId) ?? null;
  if (postable && postable.length === 0) {
    return (
      <section className="page">
        <div className="card empty">
          <p>{msg.timeline.noTravel}</p>
          <Link to="/reizen/nieuw" className="btn btn-primary">
            <PlusIcon />
            {msg.travels.new}
          </Link>
        </div>
      </section>
    );
  }

  const travel = travels?.find((t) => t.id === travelId);
  const [dayPart = '', timePart = '12:00'] = date.split('T');
  const dayNumber = travel && dayPart ? travelDay(travel, dayPart) : null;
  const whenText = date ? formatShortDateTime(fromLocalInput(date)) : '';
  const suggestedWhat = [
    suggested.travel ? msg.editor.suggestTravel : null,
    suggested.date ? msg.editor.suggestDate : null,
    suggested.places > 0 ? msg.editor.suggestPlaces(suggested.places) : null,
  ].filter((x): x is string => x !== null);
  const lastPart = open === 3 || open === null;

  const sectionProps = (n: Section) => ({
    n,
    open: open === n,
    done: isNew ? n < reached || (n === reached && open !== n && reached > 1) : true,
    onToggle: () => goTo(open === n ? null : n),
  });

  return (
    <section className="page editor-page">
      {localNotice && (
        <Alert kind="info">
          {msg.sync.localVersion}{' '}
          <button type="button" className="btn-text" onClick={() => void discardLocal()}>
            {msg.sync.discardLocal}
          </button>
        </Alert>
      )}
      {!online && <Alert kind="info">{msg.sync.offlineEditor}</Alert>}
      <form className="stack" onSubmit={submit}>
        {isNew && (
          <ol className="editor-progress" aria-label={msg.editor.progress}>
            {([1, 2, 3] as const).map((n) => (
              <li key={n}>
                <button
                  type="button"
                  className={open === n ? 'active' : n < reached ? 'reached' : ''}
                  aria-current={open === n ? 'step' : undefined}
                  onClick={() => goTo(n)}
                >
                  {n} ·{' '}
                  {n === 1
                    ? msg.editor.sectionPhotos
                    : n === 2
                      ? msg.editor.sectionWhere
                      : msg.editor.sectionStory}
                </button>
              </li>
            ))}
          </ol>
        )}

        <EditorSection
          {...sectionProps(1)}
          title={msg.editor.sectionPhotos}
          summary={msg.editor.photosSummary(photos.length)}
        >
          <div className="photo-sources">
            <CameraButton
              disabled={!me.hasImmichKey}
              onAdded={(ids) => setPhotos((p) => [...p, ...ids.filter((id) => !p.includes(id))])}
            />
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setPicking(true)}
              disabled={!online}
            >
              <PhotoIcon />
              {msg.photos.fromImmich}
            </button>
          </div>
          {!me.hasImmichKey && <p className="muted">{msg.photos.needsKey}</p>}
          {!online && <p className="muted">{msg.sync.photosOnlineOnly}</p>}
          {me.hasImmichKey && <p className="muted">{msg.photos.cameraHint}</p>}
          <SelectedPhotos photos={photos} onChange={setPhotos} />
          {isNew && photos.length === 0 && (
            <button type="button" className="btn btn-link" onClick={() => goTo(2)}>
              {msg.editor.skipPhotos}
            </button>
          )}
        </EditorSection>

        <EditorSection
          {...sectionProps(2)}
          title={msg.editor.sectionWhere}
          summary={msg.editor.whereSummary(travel?.name ?? '', whenText, route.locations.length)}
        >
          {suggestedWhat.length > 0 && (
            <Alert kind="info">
              {msg.editor.suggested(
                new Intl.ListFormat(language, { style: 'long', type: 'conjunction' }).format(
                  suggestedWhat,
                ),
              )}
            </Alert>
          )}
          {postable && postable.length > 1 && (
            <SelectField
              label={msg.editor.travel}
              name="travelId"
              value={travelId}
              onChange={(v) => {
                touched.current.travel = true;
                setTravelId(v);
              }}
              options={postable.map((t) =>
                travelOption(t, t.owner.id !== me.id ? ` (${t.owner.displayName})` : ''),
              )}
            />
          )}
          {fixedDay ? (
            <p className="muted">{msg.editor.oneDayTravel(formatDay(fixedDay))}</p>
          ) : (
            <div className="field">
              <label className="field-label" htmlFor="post-day">
                {msg.editor.dayRow}
              </label>
              <DatePicker
                id="post-day"
                title={msg.editor.dayRow}
                value={dayPart}
                onChange={(d) => {
                  touched.current.date = true;
                  setDate(`${d}T${timePart}`);
                }}
              />
              {dayNumber !== null && (
                <span className="field-hint">
                  {dateFormat({ weekday: 'long' }).format(new Date(`${dayPart}T12:00:00`))} ·{' '}
                  {msg.editor.dayNumber(dayNumber)}
                </span>
              )}
            </div>
          )}
          <div className="field">
            <span className="field-label">{msg.editor.timeRow}</span>
            <TimePicker
              title={msg.editor.timeRow}
              value={timePart}
              onChange={(t) => {
                touched.current.date = true;
                setDate(`${dayPart}T${t}`);
              }}
            />
          </div>
          <h3 className="editor-subtitle">{msg.locations.title}</h3>
          <LocationEditor
            value={route}
            onChange={setRoute}
            names={names}
            travelId={travelId}
            postId={isNew ? undefined : postId}
            date={date ? fromLocalInput(date) : new Date().toISOString()}
            photoCount={photos.length}
            photoPoints={photoPoints}
            hints={hints}
            onRoute={onRoute}
            onEdit={() => {
              touched.current.places = true;
            }}
          />
        </EditorSection>

        <EditorSection
          {...sectionProps(3)}
          title={msg.editor.sectionStory}
          summary={msg.editor.storySummary(title.trim())}
        >
          <Field
            label={msg.editor.title}
            name="title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={150}
            required
          />
          <div className="field">
            <div className="field-head">
              <span className="field-label">{msg.editor.body}</span>
              <div className="segmented">
                <button
                  type="button"
                  className={!preview ? 'active' : ''}
                  onClick={() => setPreview(false)}
                >
                  {msg.editor.write}
                </button>
                <button
                  type="button"
                  className={preview ? 'active' : ''}
                  onClick={() => setPreview(true)}
                >
                  {msg.editor.preview}
                </button>
              </div>
            </div>
            {preview ? (
              <div className="markdown-preview">
                {body.trim() ? (
                  <Markdown>{body}</Markdown>
                ) : (
                  <p className="muted">{msg.editor.previewEmpty}</p>
                )}
              </div>
            ) : (
              <LazyRichTextEditor
                id="body"
                aria-label={msg.editor.body}
                minHeight={220}
                value={body}
                onChange={setBody}
                maxLength={50_000}
              />
            )}
            <span className="field-hint">{msg.richText.hint}</span>
          </div>
          <details className="editor-stats">
            <summary>{msg.editor.statsOptional}</summary>
            <div className="stack">
              <p className="muted">
                {msg.editor.statsFromRoute} {msg.editor.statsHint}
              </p>
              {suggestion && (
                <Alert kind="info">
                  {msg.locations.suggestion(
                    suggestion.afstand !== undefined
                      ? `${formatNumber(suggestion.afstand)} km`
                      : null,
                    suggestion.hoogtemeters !== undefined
                      ? `${formatNumber(suggestion.hoogtemeters)} m`
                      : null,
                  )}{' '}
                  <button type="button" className="btn-text" onClick={takeSuggestion}>
                    {msg.locations.takeOver}
                  </button>
                </Alert>
              )}
              <StatsEditor value={stats} onChange={setStats} />
            </div>
          </details>
        </EditorSection>

        {error && <Alert kind="error">{error}</Alert>}
        {conflict && (
          <div className="row-actions">
            <button type="button" className="btn btn-secondary" onClick={keepMine} disabled={busy}>
              {msg.sync.keepMine}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => void takeServer()}
              disabled={busy}
            >
              {msg.sync.takeServer}
            </button>
          </div>
        )}

        <div className="editor-bar">
          {isNew && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => void saveDraft()}
              disabled={busy}
            >
              {msg.editor.saveDraft}
            </button>
          )}
          {isNew && !lastPart ? (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => goTo(((open ?? 0) + 1) as Section)}
            >
              {msg.editor.next}
            </button>
          ) : (
            <button className="btn btn-primary" type="submit" disabled={busy}>
              <SendIcon />
              {busy
                ? (busyLabel ?? msg.common.saving)
                : !online
                  ? msg.sync.saveOffline
                  : isNew
                    ? msg.editor.publish
                    : msg.common.save}
            </button>
          )}
        </div>
      </form>

      {!isNew && canDelete && (
        <section className="card danger-zone" aria-labelledby="stap-verwijderen">
          <h2 id="stap-verwijderen">{msg.post.delete}</h2>
          <p className="muted">{msg.post.deleteHint}</p>
          <button
            type="button"
            className="btn btn-secondary btn-danger"
            onClick={() => void remove()}
            disabled={busy || !online}
          >
            <TrashIcon />
            {msg.post.delete}
          </button>
        </section>
      )}

      {picking && (
        <PhotoPicker
          initial={photos}
          onClose={() => setPicking(false)}
          onDone={(ids) => {
            setPhotos(ids);
            setPicking(false);
          }}
        />
      )}
    </section>
  );
}

/** Only the keys that were empty in `current` (so typing in the meantime is never overwritten). */
function pick(
  filled: StatsForm['fixed'],
  current: StatsForm['fixed'],
): Partial<StatsForm['fixed']> {
  const out: Partial<StatsForm['fixed']> = {};
  for (const key of ['afstand', 'hoogtemeters'] as const) {
    if (!current[key].trim() && filled[key]) out[key] = filled[key];
  }
  return out;
}
