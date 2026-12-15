import React from 'react';
import { MapList } from './MapList';
import { EntryColors } from './EntryColors';
import styles from './EntryMaps.module.scss';

interface EntryMapsProps {
  entryId: string;
  /** The maps of the entry, the top one first. */
  maps: readonly string[];
}

/** Panel of an entry with several maps: the list of its maps, then its colors. */
export const EntryMaps: React.FC<EntryMapsProps> = ({ entryId, maps }) => (
  <div className={styles.entryMaps}>
    <MapList entryId={entryId} maps={maps} />
    <EntryColors entryId={entryId} maps={maps} />
  </div>
);
