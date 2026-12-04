import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  ROUTED_MODES,
  routePreviewSchema,
  type RoutePreview,
  type RoutingCapabilities,
} from '@travelsteps/shared';
import { currentUser, requireTraveller } from '../auth/guard.js';
import { PostRouting, sumSegments } from '../routing/posts.js';

const latSchema = z.coerce.number().min(-90).max(90);
const lngSchema = z.coerce.number().min(-180).max(180);
/** `lat`/`lng` of the map or the photos: results near it come first (never a restriction). */
const searchQuerySchema = z
  .object({
    q: z.string().trim().min(2).max(200),
    lat: latSchema.optional(),
    lng: lngSchema.optional(),
  })
  .transform(({ q, lat, lng }) => ({
    q,
    bias: lat !== undefined && lng !== undefined ? { lat, lng } : undefined,
  }));
const reverseQuerySchema = z.object({
  lat: latSchema,
  lng: lngSchema,
  /** `1`: also the venue / address / locality candidates (one more upstream call on Nominatim). */
  place: z.enum(['0', '1']).optional(),
});

/** Traveller-only helpers for the location editor: route preview and place search (proxied). */
export async function routingRoutes(app: FastifyInstance): Promise<void> {
  const { content, routing } = app.ctx;
  const postRouting = new PostRouting(content, routing);
  app.addHook('preHandler', requireTraveller);

  app.post(
    '/preview',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (req): Promise<RoutePreview> => {
      const input = routePreviewSchema.parse(req.body);
      const segments = await routing.segments(input.locations, input.segments);
      const me = currentUser(req);
      const requested = input.travelId ?? content.defaultTravelFor(me.id)?.id;
      // The previous post is only looked up in travels the user may see.
      const travelId = requested && content.canView(me, requested) ? requested : undefined;
      const arrival = travelId
        ? await postRouting.arrival(
            travelId,
            input.date ?? new Date().toISOString(),
            input.postId,
            input.locations,
            input.arrival,
          )
        : null;
      return {
        segments,
        arrival,
        ...sumSegments(segments),
        fallback: [...segments, ...(arrival?.geometry ? [arrival] : [])].some(
          (s) => ROUTED_MODES.includes(s.mode) && s.source !== 'route',
        ),
      };
    },
  );

  app.get('/capabilities', async (): Promise<RoutingCapabilities> => ({
    autocomplete: routing.configured,
  }));

  app.get(
    '/search',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (req) => {
      const { q, bias } = searchQuerySchema.parse(req.query);
      return { results: await routing.search(q, bias) };
    },
  );

  // Search as you type; only with an OpenRouteService key (see /capabilities).
  app.get(
    '/suggest',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (req) => {
      const { q, bias } = searchQuerySchema.parse(req.query);
      return { results: await routing.suggest(q, bias) };
    },
  );

  app.get(
    '/reverse',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (req) => {
      const { lat, lng, place } = reverseQuerySchema.parse(req.query);
      if (place === '1')
        return {
          name: await routing.reverse(lat, lng),
          place: await routing.reversePlace(lat, lng),
        };
      return { name: await routing.reverse(lat, lng) };
    },
  );
}
