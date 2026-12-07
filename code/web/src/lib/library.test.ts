import { describe, expect, it } from 'vitest';
import type { LibraryPhoto } from '@travelsteps/shared';
import { groupBySteps, slideshowOrder } from './library';

const photo = (assetId: string, postId: string): LibraryPhoto => ({
  assetId,
  postId,
  postTitle: `Stap ${postId}`,
  authorId: null,
  canDownloadOriginal: false,
  date: '2026-07-01T10:00:00.000Z',
  travelId: 't',
  travelName: 'Reis',
});

// The list is newest step first, the photos of a step in their own order.
const list = [photo('a1', 'B'), photo('a2', 'B'), photo('a3', 'A'), photo('a4', 'A'), photo('a5', 'A')];

describe('library grouping', () => {
  it('groups the photos per step in list order', () => {
    const groups = groupBySteps(list);
    expect(groups.map((g) => [g.postId, g.items])).toEqual([
      ['B', [0, 1]],
      ['A', [2, 3, 4]],
    ]);
    expect(groups[1]!.first.postTitle).toBe('Stap A');
  });

  it('keeps every photo exactly once', () => {
    const all = groupBySteps(list).flatMap((g) => g.items);
    expect(all.sort()).toEqual([0, 1, 2, 3, 4]);
  });

  it('plays the slideshow oldest step first without reversing a step', () => {
    expect(slideshowOrder(list).map((p) => p.assetId)).toEqual(['a3', 'a4', 'a5', 'a1', 'a2']);
  });

  it('copes with an empty list', () => {
    expect(groupBySteps([])).toEqual([]);
    expect(slideshowOrder([])).toEqual([]);
  });
});
