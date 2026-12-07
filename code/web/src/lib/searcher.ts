export interface SearchState<T> {
  status: 'idle' | 'loading' | 'ready' | 'error';
  query: string;
  results: T[];
}

interface Options<T> {
  /** Quiet time after the last keystroke before a request goes out. */
  delayMs: number;
  /** Shorter input never searches. */
  minChars: number;
  load: (query: string, signal: AbortSignal) => Promise<T[]>;
  onState: (state: SearchState<T>) => void;
}

/**
 * Search as you type without a request per keystroke: waits for a pause, aborts the request that
 * is still running when the text changes, and ignores an answer that arrives out of order.
 */
export function createSearcher<T>({ delayMs, minChars, load, onState }: Options<T>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let controller: AbortController | undefined;

  function stop() {
    clearTimeout(timer);
    timer = undefined;
    controller?.abort();
    controller = undefined;
  }

  function run(text: string) {
    stop();
    const mine = new AbortController();
    controller = mine;
    onState({ status: 'loading', query: text, results: [] });
    load(text, mine.signal).then(
      (results) => {
        if (controller === mine) onState({ status: 'ready', query: text, results });
      },
      () => {
        if (controller === mine) onState({ status: 'error', query: text, results: [] });
      },
    );
  }

  return {
    /** Every change of the text; searches once the typing pauses. */
    input(text: string) {
      stop();
      const query = text.trim();
      if (query.length < minChars) {
        onState({ status: 'idle', query, results: [] });
        return;
      }
      timer = setTimeout(() => run(query), delayMs);
    },
    /** Search now (the Zoek button, Enter). */
    submit(text: string) {
      const query = text.trim();
      if (query.length >= minChars) run(query);
    },
    cancel() {
      stop();
    },
  };
}
