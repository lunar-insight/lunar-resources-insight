import React from 'react';
import styles from './OutdatedMark.module.scss';

const RECALCULATION = 'recalculated when editing ends';

interface OutdatedMarkProps {
  /** What is out of date, when it is not clear from the mark's place. */
  subject?: string;
  /** Shows when the values are computed again, which the tooltip tells otherwise. */
  isDetailed?: boolean;
}

/** Marks values computed before the edit in progress. */
export const OutdatedMark: React.FC<OutdatedMarkProps> = ({ subject, isDetailed = false }) => (
  <span className={styles.mark} title={isDetailed ? undefined : `${subject ?? 'Values'} from before the edit, ${RECALCULATION}`}>
    <span className={`material-symbols-outlined ${styles.icon}`} aria-hidden="true">history</span>
    Out of date{isDetailed && `, ${RECALCULATION}`}
  </span>
);
