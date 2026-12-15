import { useEffect, useState } from 'react';
import { stacService, StacItem } from 'services/StacService';

/** STAC records by path. A record keeps its place while others load; a path still loading is absent. */
export function useStacItems(paths: readonly string[]): ReadonlyMap<string, StacItem | null> {
  const [items, setItems] = useState<ReadonlyMap<string, StacItem | null>>(new Map());
  const key = paths.join('\n');

  useEffect(() => {
    let cancelled = false;
    const wanted = key ? key.split('\n') : [];
    Promise.all(wanted.map(path => stacService.fetchStacItem(path).then(item => [path, item] as const)))
      .then(loaded => {
        if (!cancelled) setItems(previous => new Map([...previous, ...loaded]));
      });
    return () => { cancelled = true; };
  }, [key]);

  return items;
}
