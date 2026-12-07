import React, { useMemo } from 'react';
import { layerStatsService } from 'services/LayerStatsService';
import { lineCount, type InspectorGroup } from 'services/inspector/inspectorLayers';
import type { FeatureResults } from 'services/inspector/InspectorStore';
import type { SparkScale } from 'components/inspector/Sparkline/Sparkline';
import type { Feature } from 'components/navigation/FeaturesSection/types';
import { CATEGORY_COLOR, pointLimit } from 'components/inspector/lineView';
import { DatasetLine, type ChartControl, type LineContext } from './DatasetLine';
import { PendingLine } from './PendingLine';
import styles from './InspectorWindow.module.scss';

interface LayerListProps {
  feature: Feature;
  groups: InspectorGroup[];
  results: FeatureResults;
  sparkScale: SparkScale;
  chartControl?: (lineId: string, unit: string) => ChartControl;
}

/**
 * Cards by category, one per symbol, one line per dataset reporting it. A shape
 * still computing lists every line, those without a result as pending.
 */
export const LayerList: React.FC<LayerListProps> = ({ feature, groups, results, sparkScale, chartControl }) => {
  const { samples, kind, areaKm2, center } = results;
  const fractions = useMemo(() => {
    const lengthKm = samples?.[samples.length - 1]?.distanceKm ?? 0;
    return (samples ?? []).map(s => (lengthKm > 0 ? s.distanceKm / lengthKm : 0));
  }, [samples]);
  const context = useMemo<LineContext>(() => ({ kind, areaKm2, center }), [kind, areaKm2, center]);
  const pending = kind === 'shape' && results.status === 'computing';
  // Taken over every line, not the filtered ones, so filtering never moves the bars
  const limitSlot = Object.values(results.lines).some(result => pointLimit(result, results) !== null);

  if (groups.length === 0) {
    return <p className={styles.emptyList}>No layer matches the filter.</p>;
  }

  return (
    <>
      {groups.map(group => (
        <section key={group.category} aria-label={group.label}>
          <div className={styles.group} style={{ '--cat': CATEGORY_COLOR[group.category] } as React.CSSProperties}>
            <span>{group.label}</span>
            <span className={styles.groupCount}>{lineCount(group)}</span>
            <span className={styles.rule} />
          </div>
          {group.cards.map(card => (
            <div key={card.symbol} className={styles.card}>
              <div className={styles.cardHead}>
                <span className={styles.symbol}>{card.symbol}</span>
                <span className={styles.cardName}>{card.name}</span>
                {card.lines.length > 1 && <span className={styles.datasetCount}>{card.lines.length} datasets</span>}
              </div>
              {card.lines.map(line => {
                const result = results.lines[line.id];
                if (!result) {
                  return pending ? <PendingLine key={line.id} line={line} progress={results.progress?.[line.id]} /> : null;
                }
                return (
                  <DatasetLine
                    key={line.id}
                    feature={feature}
                    line={line}
                    result={result}
                    results={context}
                    moon={layerStatsService.getFileStats(result.file.filename)}
                    sparkScale={sparkScale}
                    sparkFractions={fractions}
                    limitSlot={limitSlot}
                    chart={chartControl?.(line.id, line.unit)}
                  />
                );
              })}
            </div>
          ))}
        </section>
      ))}
    </>
  );
};
