import React from 'react';
import { ToggleButton, TooltipTrigger } from 'react-aria-components';
import { ButtonTooltip } from 'components/layout/Tooltip/ButtonTooltip';
import { ValueBar } from 'components/inspector/ValueBar/ValueBar';
import { MiniViewer } from 'components/inspector/MiniViewer/MiniViewer';
import { CoverageIcon, EmptySlot, LimitIcon, SpreadIcon } from 'components/inspector/RowIcons/RowIcons';
import { PopoverFooter } from 'components/inspector/ShowOnMap/PopoverFooter';
import { ShowOnMapToggle } from 'components/inspector/ShowOnMap/ShowOnMapToggle';
import type { Feature } from 'components/navigation/FeaturesSection/types';
import { Sparkline, type SparkScale } from 'components/inspector/Sparkline/Sparkline';
import { StatPopover } from 'components/inspector/StatPopover/StatPopover';
import { barView, CATEGORY_COLOR, fullLineName, pointLimit } from 'components/inspector/lineView';
import type { LayerStats } from 'services/LayerStatsService';
import type { InspectorLine } from 'services/inspector/inspectorLayers';
import type { FeatureResults, LineResult } from 'services/inspector/InspectorStore';
import { formatValue, showsCoverage, spreadState } from 'services/inspector/inspectorStatistics';
import { MAX_CHART_LAYERS } from 'services/inspector/chartSelection';
import styles from './InspectorWindow.module.scss';

export interface ChartControl {
  color?: string;
  isFull: boolean;
  onToggle: () => void;
}

/** What a line reads of its feature's results. Equal between updates, so unchanged lines skip rendering. */
export type LineContext = Pick<FeatureResults, 'kind' | 'areaKm2' | 'center'>;

interface DatasetLineProps {
  feature: Feature;
  line: InspectorLine;
  result: LineResult;
  results: LineContext;
  /** Whole Moon statistics of the line's file. */
  moon: LayerStats;
  sparkScale: SparkScale;
  sparkFractions: number[];
  /** Chart button of a line feature's row. */
  chart?: ChartControl;
  /** A point's lines keep a slot right of the bar once any of them is at its map's limit. */
  limitSlot?: boolean;
}

const ChartButton: React.FC<{ line: InspectorLine; chart: ChartControl }> = ({ line, chart }) => {
  const picked = chart.color !== undefined;
  const disabled = !picked && chart.isFull;
  const tooltip = picked ? 'Remove from the chart'
    : disabled ? `The ${line.unit} chart holds ${MAX_CHART_LAYERS} layers. Remove one to add another.`
    : 'Show on the chart';
  return (
    <TooltipTrigger delay={400}>
      <ToggleButton
        isSelected={picked}
        isDisabled={disabled}
        onChange={chart.onToggle}
        aria-label={`${line.symbol} · ${line.datasetShort} on the chart`}
        className={styles.chartToggle}
        style={picked ? ({ '--series': chart.color } as React.CSSProperties) : undefined}
      >
        <span className="material-symbols-outlined" aria-hidden="true">show_chart</span>
      </ToggleButton>
      <ButtonTooltip placement="top">{tooltip}</ButtonTooltip>
    </TooltipTrigger>
  );
};

/** Dataset name, then the variant read when the layer has variants. */
export const DatasetName: React.FC<{ line: InspectorLine }> = ({ line }) => (
  <span className={styles.name} title={fullLineName(line)}>
    <span className={styles.dataset}>{line.datasetLabel}</span>
    {line.variantLabel && <span className={styles.variant}>{line.variantLabel}</span>}
  </span>
);

export const DatasetLine = React.memo<DatasetLineProps>(({
  feature, line, result, results, moon, sparkScale, sparkFractions, chart, limitSlot = false,
}) => {
  const categoryColor = CATEGORY_COLOR[line.category];
  const bar = barView(line, result, moon);
  const isShape = results.kind === 'shape';
  const isLine = results.kind === 'line';
  const hasValue = result.value !== undefined && !result.noData;
  const picture = { feature, line, file: result.file };

  // A point's bar holds its picture. Lines have none, and a shape's sits in its spread popover.
  const pointPicture = results.kind === 'point' && hasValue;
  let graphic: React.ReactNode = (
    <ValueBar
      view={bar}
      categoryColor={categoryColor}
      chart={pointPicture ? <MiniViewer {...picture} /> : undefined}
      footer={pointPicture ? <PopoverFooter feature={feature} file={result.file} /> : undefined}
    />
  );
  if (isLine && hasValue && result.profile) {
    graphic = <Sparkline profile={result.profile} fractions={sparkFractions} scale={sparkScale} moon={moon} categoryColor={categoryColor} />;
  } else if (isShape) {
    const spread = hasValue && result.stats
      ? spreadState(result.stats, moon, results.areaKm2, result.resolutionKm)
      : null;
    const coverage = hasValue ? result.stats?.coverage : undefined;
    graphic = (
      <span className={styles.barSet}>
        {spread ? <SpreadIcon state={spread} line={line} categoryColor={categoryColor} picture={picture} /> : <EmptySlot />}
        {graphic}
        {showsCoverage(coverage) ? <CoverageIcon coverage={coverage} /> : <EmptySlot />}
      </span>
    );
  } else if (limitSlot) {
    const limit = pointLimit(result, results);
    graphic = (
      <span className={styles.barSet}>
        {graphic}
        {limit ? <LimitIcon state={limit} line={line} picture={picture} longitudes={result.clip?.longitudes} /> : <EmptySlot />}
      </span>
    );
  }

  let value: React.ReactNode = null;
  if (hasValue) {
    value = (
      <>
        {results.kind !== 'point' && <span className={styles.lead}>avg </span>}
        {formatValue(result.value!, line.decimals)}
        {line.unit && <span className={styles.unit}> {line.unit}</span>}
      </>
    );
  } else if (bar.kind === 'no-data') {
    value = (
      <StatPopover content={bar.popover} label={bar.popover.title} className={styles.noDataText}>
        {bar.popover.title}
      </StatPopover>
    );
  }

  return (
    <div className={`${styles.datasetLine} ${hasValue ? '' : styles.lineNoData}`} data-line={line.id}>
      {chart && hasValue ? <ChartButton line={line} chart={chart} /> : isLine && <span className={styles.chartSlot} />}
      {hasValue ? <ShowOnMapToggle line={line} file={result.file} className={styles.mapToggle} /> : <EmptySlot />}
      <DatasetName line={line} />
      {graphic}
      <span className={styles.value}>{value}</span>
    </div>
  );
});
DatasetLine.displayName = 'DatasetLine';
