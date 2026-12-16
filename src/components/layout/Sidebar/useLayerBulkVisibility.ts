import { useState } from 'react';

export function useLayerBulkVisibility(
  selectedEntries: string[],
  visibleEntries: ReadonlySet<string>,
  setVisibleEntries: (ids: Set<string>) => void,
) {
  const [snapshot, setSnapshot] = useState<Set<string> | null>(null);

  const showAll = () => {
    const allHidden = selectedEntries.length > 0 &&
      selectedEntries.every(id => !visibleEntries.has(id));

    if (allHidden && snapshot !== null) {
      const restored = new Set([...snapshot].filter(id => selectedEntries.includes(id)));
      setVisibleEntries(restored);
      setSnapshot(null);
      return;
    }

    const anyHidden = selectedEntries.some(id => !visibleEntries.has(id));
    if (!anyHidden) return;

    setSnapshot(new Set(visibleEntries));
    setVisibleEntries(new Set(selectedEntries));
  };

  const hideAll = () => {
    const allVisible = selectedEntries.length > 0 &&
      selectedEntries.every(id => visibleEntries.has(id));

    if (allVisible && snapshot !== null) {
      const restored = new Set([...snapshot].filter(id => selectedEntries.includes(id)));
      setVisibleEntries(restored);
      setSnapshot(null);
      return;
    }

    const anyVisible = selectedEntries.some(id => visibleEntries.has(id));
    if (!anyVisible) return;

    setSnapshot(new Set(visibleEntries));
    setVisibleEntries(new Set());
  };

  return { showAll, hideAll };
}
