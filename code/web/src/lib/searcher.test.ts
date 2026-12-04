import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSearcher, type SearchState } from './searcher';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function setup(loads: Record<string, Promise<string[]> | string[]> = {}) {
  const states: SearchState<string>[] = [];
  const calls: { query: string; signal: AbortSignal }[] = [];
  const searcher = createSearcher<string>({
    delayMs: 300,
    minChars: 3,
    load: (query, signal) => {
      calls.push({ query, signal });
      return Promise.resolve(loads[query] ?? [`${query}!`]);
    },
    onState: (s) => states.push(s),
  });
  return { searcher, states, calls };
}

describe('createSearcher', () => {
  it('zoekt pas na een pauze, niet bij elke toets', async () => {
    const { searcher, calls, states } = setup();
    for (const text of ['piz', 'pizz', 'pizze', 'pizzer']) {
      searcher.input(text);
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(calls).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(300);
    expect(calls.map((c) => c.query)).toEqual(['pizzer']);
    expect(states.at(-1)).toEqual({ status: 'ready', query: 'pizzer', results: ['pizzer!'] });
  });

  it('zoekt niet onder de minimumlengte en leegt de lijst', async () => {
    const { searcher, calls, states } = setup();
    searcher.input('pi');
    await vi.advanceTimersByTimeAsync(1000);
    expect(calls).toHaveLength(0);
    expect(states.at(-1)).toEqual({ status: 'idle', query: 'pi', results: [] });
    searcher.input('   ');
    expect(states.at(-1)!.status).toBe('idle');
  });

  it('breekt het lopende verzoek af als de tekst verandert', async () => {
    let resolveFirst: (r: string[]) => void = () => undefined;
    const states: SearchState<string>[] = [];
    const signals: AbortSignal[] = [];
    const searcher = createSearcher<string>({
      delayMs: 300,
      minChars: 3,
      load: (query, signal) => {
        signals.push(signal);
        return query === 'eerste'
          ? new Promise((r) => (resolveFirst = r))
          : Promise.resolve(['tweede!']);
      },
      onState: (s) => states.push(s),
    });
    searcher.input('eerste');
    await vi.advanceTimersByTimeAsync(300);
    expect(signals[0]!.aborted).toBe(false);
    searcher.input('tweede');
    expect(signals[0]!.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(300);
    // The slow first answer arrives last and must not replace the second.
    resolveFirst(['eerste!']);
    await vi.advanceTimersByTimeAsync(0);
    expect(states.at(-1)).toEqual({ status: 'ready', query: 'tweede', results: ['tweede!'] });
    expect(states.some((s) => s.results.includes('eerste!'))).toBe(false);
  });

  it('meldt een fout zonder de aanroeper te laten crashen', async () => {
    const states: SearchState<string>[] = [];
    const searcher = createSearcher<string>({
      delayMs: 0,
      minChars: 3,
      load: () => Promise.reject(new Error('stuk')),
      onState: (s) => states.push(s),
    });
    searcher.submit('pizza');
    await vi.advanceTimersByTimeAsync(0);
    expect(states.at(-1)).toEqual({ status: 'error', query: 'pizza', results: [] });
  });

  it('submit zoekt meteen en annuleert het wachtende verzoek', async () => {
    const { searcher, calls } = setup();
    searcher.input('pizza');
    searcher.submit('pizza');
    await vi.advanceTimersByTimeAsync(1000);
    expect(calls).toHaveLength(1);
  });

  it('cancel laat niets meer binnenkomen', async () => {
    const { searcher, calls, states } = setup();
    searcher.input('pizza');
    searcher.cancel();
    await vi.advanceTimersByTimeAsync(1000);
    expect(calls).toHaveLength(0);
    expect(states).toHaveLength(0);
  });
});
