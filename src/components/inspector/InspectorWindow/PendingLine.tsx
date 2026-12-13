import React from 'react';
import { EmptySlot } from 'components/inspector/RowIcons/RowIcons';
import type { InspectorLine } from 'services/inspector/inspectorLayers';
import type { LineProgress } from 'services/inspector/InspectorStore';
import { DatasetName } from './DatasetLine';
import styles from './InspectorWindow.module.scss';
import pending from './PendingLine.module.scss';

interface PendingLineProps {
  line: InspectorLine;
  progress?: LineProgress;
}

/**
 * A shape's line still computing: waiting for its first request, or reading.
 * Laid out as a done line, so nothing moves when the value arrives.
 */
export const PendingLine = React.memo<PendingLineProps>(({ line, progress }) => {
  const reading = progress?.started === true;
  const share = reading && progress.total ? progress.read! / progress.total : undefined;
  const state = !reading ? 'Waiting' : share === undefined ? 'Reading' : `Reading ${Math.floor(share * 100)}%`;
  const trackState = !reading ? pending.waiting : share === undefined ? pending.single : '';

  return (
    <div className={`${styles.datasetLine} ${reading ? '' : styles.lineNoData}`} data-line={line.id}>
      <EmptySlot />
      <DatasetName line={line} />
      <span className={styles.barSet}>
        <EmptySlot />
        <span className={pending.bar} aria-hidden="true">
          <span className={`${pending.track} ${trackState}`}>
            {reading && <span className={pending.fill} style={share === undefined ? undefined : { width: `${share * 100}%` }} />}
          </span>
        </span>
        <EmptySlot />
      </span>
      <span className={`${styles.value} ${pending.state}`}>{state}</span>
    </div>
  );
});
PendingLine.displayName = 'PendingLine';
