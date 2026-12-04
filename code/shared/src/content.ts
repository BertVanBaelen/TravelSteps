import { z } from 'zod';

// ---------- Basics ----------

export const uuidSchema = z.string().uuid('Ongeldig ID');
export const assetIdSchema = z.string().uuid('Ongeldig foto-ID');

const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Datum moet het formaat JJJJ-MM-DD hebben');

/** Any parseable date-time; normalised to a UTC ISO string. */
const isoDateTimeSchema = z
  .string()
  .refine((s) => !Number.isNaN(Date.parse(s)), 'Ongeldige datum/tijd')
  .transform((s) => new Date(s).toISOString());

// ---------- Stats ----------

export const FIXED_STATS = [
  { key: 'afstand', label: 'Afstand', unit: 'km' },
  { key: 'hoogtemeters', label: 'Hoogtemeters', unit: 'm' },
  { key: 'maxHoogte', label: 'Max. hoogte', unit: 'm' },
  { key: 'temperatuur', label: 'Temperatuur', unit: '°C' },
  { key: 'duur', label: 'Duur', unit: 'u:mm' },
] as const;
export type FixedStatKey = (typeof FIXED_STATS)[number]['key'];

export const customStatSchema = z.object({
  label: z.string().trim().min(1, 'Label is verplicht').max(40),
  value: z.string().trim().min(1, 'Waarde is verplicht').max(40),
  unit: z.string().trim().max(15).optional(),
});
export type CustomStat = z.infer<typeof customStatSchema>;

const optionalNumber = (min: number, max: number) =>
  z.number().finite().min(min).max(max).optional();

export const statsSchema = z.object({
  /** km */
  afstand: optionalNumber(0, 100_000),
  /** m */
  hoogtemeters: optionalNumber(0, 100_000),
  /** m */
  maxHoogte: optionalNumber(-500, 9_000),
  /** °C */
  temperatuur: optionalNumber(-90, 70),
  /** minutes */
  duur: z.number().int().min(0).max(100_000).optional(),
  custom: z.array(customStatSchema).max(20).default([]),
});
export type Stats = z.infer<typeof statsSchema>;

// ---------- Locations & segments (filled in Phase 5) ----------

export const TRANSPORT_MODES = ['lopen', 'fietsen', 'auto', 'trein', 'vliegtuig', 'boot'] as const;
export type TransportMode = (typeof TRANSPORT_MODES)[number];

export const locationSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  name: z.string().trim().max(120).optional(),
});
export type Location = z.infer<typeof locationSchema>;

/** Modes that follow roads/trails; the others are drawn as a straight (dashed) line. */
export const ROUTED_MODES: readonly TransportMode[] = ['lopen', 'fietsen', 'auto'];

export const segmentSchema = z.object({
  mode: z.enum(TRANSPORT_MODES),
  /** Cached route as [lat, lng] pairs. */
  geometry: z
    .array(z.tuple([z.number(), z.number()]))
    .max(20_000)
    .optional(),
  distanceKm: z.number().min(0).optional(),
  /** Elevation gain in metres (routed segments only). */
  ascentM: z.number().min(0).optional(),
  /** Mode + end points the geometry was calculated for; recalculated only when it changes. */
  key: z.string().max(200).optional(),
  /** 'route' = followed roads/trails; 'straight' = straight line (by design or as fallback). */
  source: z.enum(['route', 'straight']).optional(),
});
export type Segment = z.infer<typeof segmentSchema>;

export type LatLng = [number, number];

// ---------- Travels ----------

/**
 * Named colours a travel can have (V3): its line on the map, the ring around its cover and its
 * chip. Always shown together with the travel's name, never as the only cue. The order matches
 * the colours travels got automatically before V3, so existing travels keep their look.
 */
export const TRAVEL_COLORS = {
  forest: '#1b6b45',
  fjord: '#2f6fb3',
  sunset: '#e2553a',
  heather: '#8a4fa8',
  ochre: '#a8620f',
  lagoon: '#0e7c86',
  slate: '#4f5b66',
  berry: '#b4316f',
} as const;
export type TravelColor = keyof typeof TRAVEL_COLORS;
export const TRAVEL_COLOR_KEYS = Object.keys(TRAVEL_COLORS) as TravelColor[];
export const travelColorSchema = z.enum(TRAVEL_COLOR_KEYS as [TravelColor, ...TravelColor[]]);

export const travelInputSchema = z
  .object({
    name: z.string().trim().min(1, 'Naam is verplicht').max(100, 'Naam is te lang'),
    description: z.string().max(20_000, 'Beschrijving is te lang').default(''),
    startDate: isoDateSchema,
    endDate: isoDateSchema.nullable().default(null),
    coverAssetId: assetIdSchema.nullable().default(null),
    /** Omitted: a free colour on create, unchanged on update. */
    color: travelColorSchema.optional(),
  })
  .refine((t) => !t.endDate || t.endDate >= t.startDate, {
    message: 'De einddatum ligt voor de startdatum',
    path: ['endDate'],
  });
export type TravelInput = z.input<typeof travelInputSchema>;

export type TravelRole = 'owner' | 'member' | 'invited';

export interface TravelMember extends UserRef {
  status: 'invited' | 'accepted';
}

export interface Travel {
  id: string;
  slug: string;
  name: string;
  description: string;
  startDate: string;
  endDate: string | null;
  coverAssetId: string | null;
  /** Added in V3; always set. */
  color: TravelColor;
  owner: UserRef;
  /** Invited and accepted members (without the owner). */
  members: TravelMember[];
  /** Users allowed to see the travel; only filled for those who may manage it. */
  viewerIds: string[];
  /** The current user's relation to the travel. */
  myRole: TravelRole | null;
  /** Owner or admin: edit details, members, viewers, delete any post. */
  canManage: boolean;
  /** Owner or accepted member: may add posts. */
  canPost: boolean;
  canDownloadOriginal: boolean;
  /** V3-5: days ("YYYY-MM-DD") deliberately left empty, sorted. A step on that day wins. */
  restDays: string[];
  createdAt: string;
  updatedAt: string;
}

/** A calendar day ("YYYY-MM-DD"), e.g. a rest day in a URL. */
export const daySchema = isoDateSchema.refine((s) => {
  const d = new Date(`${s}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(s);
}, 'Ongeldige datum');

export const travelMemberInputSchema = z.object({ userId: uuidSchema });
export const travelViewersInputSchema = z.object({
  userIds: z
    .array(uuidSchema)
    .max(500)
    .refine((a) => new Set(a).size === a.length, 'Dubbele gebruiker'),
});

/** A stat summed (or maximised) over all posts of a travel. */
export interface TravelStat {
  key: string;
  label: string;
  unit: string;
  value: number;
}

export interface TravelSummary extends Travel {
  postCount: number;
  photoCount: number;
  /** Total length of all routes (segments + connections between posts). */
  distanceKm: number;
  /**
   * V3-5: route length under your own power (walking + cycling) and in total (all modes, equal to
   * `distanceKm`).
   */
  distanceByGroup: { ownPower: number; total: number };
  stats: TravelStat[];
}

// ---------- Posts ----------

export const postInputSchema = z.object({
  /** Client-chosen ID on create, so a retried offline upload never creates a duplicate. */
  id: uuidSchema.optional(),
  /** Defaults to the author's most recent ongoing travel. */
  travelId: uuidSchema.optional(),
  title: z.string().trim().min(1, 'Titel is verplicht').max(150, 'Titel is te lang'),
  date: isoDateTimeSchema,
  body: z.string().max(50_000, 'Tekst is te lang').default(''),
  photos: z
    .array(assetIdSchema)
    .max(100, "Maximaal 100 foto's per stap")
    .refine((a) => new Set(a).size === a.length, 'Een foto staat er dubbel in')
    .default([]),
  locations: z.array(locationSchema).max(50).default([]),
  segments: z.array(segmentSchema).max(49).default([]),
  /** How the previous post's last location connects to this post's first location. */
  arrival: segmentSchema.nullable().default(null),
  stats: statsSchema.default({ custom: [] }),
  /** On update: the `updatedAt` the edit was based on; a newer server version gives 409. */
  baseUpdatedAt: z.string().max(40).optional(),
});
export type PostInput = z.input<typeof postInputSchema>;

export interface Post {
  id: string;
  slug: string;
  travelId: string;
  /** null when the author's account was deleted. */
  authorId: string | null;
  title: string;
  date: string;
  body: string;
  photos: string[];
  locations: Location[];
  segments: Segment[];
  arrival: Segment | null;
  stats: Stats;
  createdAt: string;
  updatedAt: string;
}

export interface SocialCounts {
  likeCount: number;
  commentCount: number;
  likedByMe: boolean;
}

/** Permissions of the current user on a post. */
export interface PostPermissions {
  canEdit: boolean;
  canDelete: boolean;
  canDownloadOriginal: boolean;
}

export interface PostSummary extends SocialCounts, PostPermissions {
  id: string;
  travelId: string;
  travelName: string;
  /** null = deleted user ("Verwijderde gebruiker"). */
  author: UserRef | null;
  title: string;
  date: string;
  excerpt: string;
  coverAssetId: string | null;
  photoCount: number;
  /** All photos in order (first = cover). */
  photos: string[];
  stats: Stats;
  locations: Location[];
  /** Segments with simplified geometry (for the mini map). */
  segments: Segment[];
  arrival: Segment | null;
  /** First few people who liked the post. */
  likers: UserRef[];
  /** The latest comments (oldest first), at most 2. */
  latestComments: Comment[];
  updatedAt: string;
}

/** A step before or after another one in the same travel (V3-4). */
export interface PostNeighbour {
  id: string;
  title: string;
  date: string;
  coverAssetId: string | null;
}

export interface PostDetail extends Post, SocialCounts, PostPermissions {
  travelName: string;
  author: UserRef | null;
  /**
   * V3-4: the previous (older) and next (newer) step in the same travel. Missing in pages cached
   * by older versions.
   */
  neighbours?: { previous: PostNeighbour | null; next: PostNeighbour | null };
}

// ---------- Blogs, subscriptions & notifications ----------

/** A traveller in the "whose blog" selector. */
export interface Traveller extends UserRef {
  /** The current user gets notifications about this traveller's blog. */
  subscribed: boolean;
  /** Number of this traveller's travels the current user may see (added in v1.1). */
  travelCount: number;
}

/** 'reminder' (V3-6): a travel day that still has no step. */
export type NotificationType = 'post' | 'invite' | 'like' | 'comment' | 'reminder';

export interface AppNotification {
  id: number;
  type: NotificationType;
  /** Who did it; null when that user was deleted (and for a 'reminder'). */
  actor: UserRef | null;
  /** Everyone behind a combined 'like' (newest first, starting with `actor`); else just `actor`. */
  actors: UserRef[];
  /** Every notification id behind this row; marking the row read marks them all. */
  ids: number[];
  /** First photo of the step (shown through the media proxy), or null. */
  photoAssetId: string | null;
  /** 'reminder': the empty travel day (`YYYY-MM-DD`) and its number in the travel. */
  day: string | null;
  dayNumber: number | null;
  travelId: string | null;
  travelName: string | null;
  postId: string | null;
  postTitle: string | null;
  /**
   * Short explanation: the comment text for 'comment', a preview of the post text for 'post'
   * and 'like', the travel description for 'invite'. Null when there is nothing to show.
   */
  excerpt: string | null;
  createdAt: string;
  read: boolean;
}

export interface NotificationPage {
  items: AppNotification[];
  unread: number;
}

/**
 * Push services are public HTTPS hosts; refusing IP addresses, localhost and single-label
 * names keeps the server from posting to internal hosts on a user's behalf.
 */
function isPublicPushEndpoint(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  const host = url.hostname.toLowerCase();
  return (
    url.protocol === 'https:' &&
    host.includes('.') &&
    !host.startsWith('[') &&
    !/^[\d.]+$/.test(host) &&
    !host.endsWith('.localhost') &&
    !host.endsWith('.local') &&
    !host.endsWith('.internal') &&
    !host.endsWith('.lan')
  );
}

export const pushSubscriptionSchema = z.object({
  endpoint: z.string().url().max(1000).refine(isPublicPushEndpoint, 'Ongeldig adres'),
  keys: z.object({
    p256dh: z.string().min(1).max(200),
    auth: z.string().min(1).max(100),
  }),
});
export type PushSubscriptionInput = z.infer<typeof pushSubscriptionSchema>;

/** Payload of a Web Push message (read by the service worker). */
export interface PushPayload {
  title: string;
  body: string;
  /** App path to open on click. */
  url: string;
  tag?: string;
  /** Buttons on the notification (the day reminder); browsers without buttons open `url`. */
  actions?: { action: 'write' | 'rest'; title: string }[];
  /** Where the 'write' button goes. */
  writeUrl?: string;
  /** What the 'rest' button marks. */
  restDay?: { travelId: string; day: string };
}

// ---------- Map, routing & geocoding ----------

export interface MapPost {
  id: string;
  travelId: string;
  author: UserRef | null;
  title: string;
  date: string;
  coverAssetId: string | null;
  locations: Location[];
  segments: Segment[];
  arrival: Segment | null;
}

/** What a search result is: a venue (restaurant, hotel…), a street address or a place/area. */
export type GeocodeKind = 'venue' | 'address' | 'place';

export interface GeocodeResult {
  /** Full label ("Pizzeria Roma, Gent, België"). */
  name: string;
  lat: number;
  lng: number;
  kind?: GeocodeKind;
  /** The short name on its own ("Pizzeria Roma"). */
  title?: string;
  /** What is left of the label ("Gent, België"). */
  context?: string;
}

/** Names a picked point can get: a venue within ~30 m, the street address, or the locality. */
export interface PlaceCandidates {
  venue?: { name: string; kind?: string; distanceM?: number };
  address?: string;
  locality?: string;
}

export interface RoutingCapabilities {
  /** Search-as-you-type is available (OpenRouteService key); otherwise search on request only. */
  autocomplete: boolean;
}

export const routePreviewSchema = z.object({
  travelId: uuidSchema.optional(),
  postId: uuidSchema.optional(),
  date: isoDateTimeSchema.optional(),
  locations: z.array(locationSchema).max(50),
  segments: z.array(segmentSchema).max(49).default([]),
  arrival: segmentSchema.nullable().default(null),
});
export type RoutePreviewInput = z.input<typeof routePreviewSchema>;

export interface RoutePreview {
  segments: Segment[];
  arrival: Segment | null;
  /** Sum over the post's own segments (not the arrival). */
  distanceKm: number;
  ascentM: number;
  /** True when a routed segment fell back to a straight line. */
  fallback: boolean;
}

// ---------- Library ----------

export interface LibraryPhoto {
  assetId: string;
  postId: string;
  postTitle: string;
  /** Who published the photo. */
  authorId: string | null;
  canDownloadOriginal: boolean;
  date: string;
  travelId: string;
  travelName: string;
}

export interface FeedPage {
  items: PostSummary[];
  nextCursor: string | null;
}

// ---------- Likes & comments ----------

export const commentInputSchema = z.object({
  text: z
    .string()
    .trim()
    .min(1, 'Reactie mag niet leeg zijn')
    .max(2000, 'Reactie mag maximaal 2000 tekens zijn'),
});
export type CommentInput = z.infer<typeof commentInputSchema>;

export interface UserRef {
  id: string;
  displayName: string;
  avatarUrl: string | null;
}

export interface Comment {
  id: string;
  postId: string;
  author: UserRef;
  text: string;
  createdAt: string;
  updatedAt: string;
  canEdit: boolean;
  canDelete: boolean;
}

// ---------- Immich ----------

export interface ImmichAsset {
  id: string;
  takenAt: string | null;
  fileName: string | null;
  width: number | null;
  height: number | null;
  lat: number | null;
  lng: number | null;
  place: string | null;
}

/** Result of a photo upload to the traveller's Immich. */
export interface UploadResult {
  asset: ImmichAsset;
  /** `duplicate`: Immich already had this exact file (a retry after a dropped connection). */
  status: 'created' | 'duplicate';
}

/** Largest photo the app uploads (the original, as the phone camera made it). */
export const UPLOAD_MAX_BYTES = 25 * 1024 * 1024;
/** Image types the upload accepts (the request `Content-Type`). */
export const UPLOAD_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
] as const;

export interface ImmichAssetPage {
  items: ImmichAsset[];
  nextPage: number | null;
}

export interface ImmichAlbum {
  id: string;
  name: string;
  assetCount: number;
  thumbnailAssetId: string | null;
}

export type MediaSize = 'thumbnail' | 'preview' | 'original';

export interface TrustedUsers {
  trusted: UserRef[];
  candidates: UserRef[];
}

// ---------- Settings ----------

export type SettingSource = 'addon' | 'env' | 'default';

export interface SettingItem {
  key: string;
  label: string;
  value: string | null;
  secret: boolean;
  source: SettingSource;
}

export interface ServiceStatus {
  configured: boolean;
  ok: boolean;
  detail: string | null;
}

export interface SettingsResponse {
  version: string;
  mode: 'addon' | 'docker';
  settings: SettingItem[];
  /** Immich status with the admin's own API key. */
  immich: ServiceStatus;
  routing: ServiceStatus;
  /** Web Push is available (VAPID keys could be created). */
  push: ServiceStatus;
  /** Nightly database backups in the data folder. */
  backup: ServiceStatus;
}
