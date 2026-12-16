import React from 'react';
import { DERIVED_INDEX_BY_LAYER_ID } from 'components/navigation/submenu/DerivedIndices/data';
import { MapList } from './MapList';
import { EntryColors } from './EntryColors';
import styles from './EntryMaps.module.scss';

interface EntryMapsProps {
  entryId: string;
  /** The maps of the entry, the top one first. */
  maps: readonly string[];
}

/**
 * Panel of an entry: the list of its maps, then its colors. A derived index tells
 * what its low and high values mean between the two.
 */
export const EntryMaps: React.FC<EntryMapsProps> = ({ entryId, maps }) => {
  // A derived index is an entry of its own, so its entry id is its layer id.
  const index = DERIVED_INDEX_BY_LAYER_ID[entryId];

  return (
    <div className={styles.entryMaps}>
      <MapList entryId={entryId} maps={maps} />
      {index && (
        <div className={styles.interpretation}>
          <span className={styles.interpretationLabel}>{index.lowLabel}</span>
          <span className={styles.interpretationArrow} aria-hidden="true">{'◄' + '─'.repeat(20) + '►'}</span>
          <span className={styles.interpretationLabel}>{index.highLabel}</span>
        </div>
      )}
      <EntryColors entryId={entryId} maps={maps} />
    </div>
  );
};
