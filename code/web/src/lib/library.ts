import type { LibraryPhoto } from '@travelsteps/shared';

export interface StepGroup {
  postId: string;
  /** Any photo of the step: carries its title, date and travel. */
  first: LibraryPhoto;
  /** Indexes into the flat photo list. */
  items: number[];
}

/** Photos per step, in the order the list has them (newest step first, photo order kept). */
export function groupBySteps(photos: LibraryPhoto[]): StepGroup[] {
  const map = new Map<string, StepGroup>();
  photos.forEach((p, i) => {
    const g = map.get(p.postId);
    if (g) g.items.push(i);
    else map.set(p.postId, { postId: p.postId, first: p, items: [i] });
  });
  return [...map.values()];
}

/** The slideshow tells the trip: oldest step first, the photos of a step in their own order. */
export function slideshowOrder(photos: LibraryPhoto[]): LibraryPhoto[] {
  return groupBySteps(photos)
    .reverse()
    .flatMap((g) => g.items.map((i) => photos[i]!));
}
