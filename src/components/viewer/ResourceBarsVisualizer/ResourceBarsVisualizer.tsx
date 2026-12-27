import React, { useEffect, useRef, useMemo, useState } from 'react';
import * as d3 from 'd3';
// Adds transition() to selections. d3 declares no side effects, so a production
// build leaves this module out unless it is imported by name.
import 'd3-transition';
import { layersConfig, type LayerConfig } from 'geoConfigExporter';
import {
  ELEMENT_REFERENCE_RANGES,
  COMPOUND_REFERENCE_RANGES,
  MINERAL_REFERENCE_RANGES,
} from 'constants/elementReferenceRanges';
import { entryOfLayer, mapsOfEntry } from 'utils/layerEntries';
import { getElementSymbol, getCompoundSymbol, getMineralSymbol } from 'utils/layerSymbols';
import { ElementDatasetPicker } from 'components/ui/ElementDatasetPicker/ElementDatasetPicker';
import styles from './ResourceBarsVisualizer.module.scss';

export type BarCategory = 'chemical' | 'compound' | 'mineral';

export interface ResourceData {
  layerName: string;
  value: number;
  abundanceScore: number;
  continuousPosition: number;
  symbol: string;
  elementName: string;
  units: string;
  category: BarCategory;
}

export interface CountRateData {
  layerName: string;
  value: number;
  symbol: string;
  displayName: string;
}

// Why a map has no value: the server has no data at the point, the request
// failed, or no reading has covered the map yet.
type MissingReason = 'no-data' | 'unavailable' | 'unread';

export interface NodataResourceData {
  layerName: string;
  symbol: string;
  elementName: string;
  units: string;
  category: BarCategory;
  reason: MissingReason;
}

// A scanned map, with the value undefined where it has none.
interface ScannedMap {
  layerName: string;
  layerConfig: LayerConfig;
  value: number | undefined;
  reason: MissingReason;
}

interface Position {
  x: number;
  y: number;
}

interface ResourceBarsVisalizerProps {
  values: { [key: string]: number };
  nodataLayerIds?: string[];
  unavailableLayerIds?: string[];
  unreadLayerIds?: string[];
  width?: number;
  height?: number;
  activeDatasetBySymbol?: Map<string, string>;
  onSelectDataset?: (symbol: string, layerName: string) => void;
  isPaused?: boolean;
}

const PANEL_HEIGHT = 220;
const MAX_HATCH_OPACITY = 0.35;

const CHART_MARGIN_TOP = 30;
const CHART_MARGIN_LEFT = 0;
const CHART_AXIS_WIDTH = 50;
const CHART_MARGIN_BOTTOM = 55;
const SYMBOL_BOX_SIZE = 24;
// From the bottom line of the chart to the center of the symbol's box
const SYMBOL_Y_OFFSET = 20;

const greens = d3.scaleSequential(d3.interpolateGreens).domain([1, 0]);
const blues = d3.scaleSequential(d3.interpolateBlues).domain([1, 0]);
const purples = d3.scaleSequential(d3.interpolatePurples).domain([1, 0]);

const MISSING_TEXT: Record<MissingReason, { bar: string; value: string; list: string }> = {
  'no-data': { bar: 'N/A', value: '—', list: 'No data here' },
  unavailable: { bar: '?', value: '?', list: 'Reading unavailable' },
  unread: { bar: '…', value: '…', list: 'Not read yet' },
};
const MISSING_OPACITY: Record<MissingReason, number> = { 'no-data': 0.2, unavailable: 0.45, unread: 0.8 };

// Decimals set per dataset in the layer config, 2 when it sets none
function formatLayerValue(layerName: string, value: number): string {
  return value.toFixed(layersConfig.layers[layerName]?.decimals ?? 2);
}

function barCategoryOf(layerConfig: LayerConfig): BarCategory {
  if (layerConfig.category === 'compound') return 'compound';
  if (layerConfig.category === 'mineral') return 'mineral';
  return 'chemical';
}

// Layers resolving to the same symbol are candidates for one bar
function resolveSymbol(layerName: string, layerConfig: LayerConfig): string {
  const fallback = layerName.substring(0, 2).toUpperCase();
  switch (barCategoryOf(layerConfig)) {
    case 'compound':
      return layerConfig.compound ? getCompoundSymbol(layerConfig.compound) : fallback;
    case 'mineral':
      return layerConfig.mineral ? getMineralSymbol(layerConfig.mineral) : fallback;
    default:
      return layerConfig.element ? getElementSymbol(layerConfig.element) : fallback;
  }
}

function elementNameOf(layerConfig: LayerConfig): string {
  return barCategoryOf(layerConfig) === 'chemical' ? (layerConfig.element ?? '') : '';
}

function unitsOf(layerConfig: LayerConfig): string {
  return ELEMENT_REFERENCE_RANGES[elementNameOf(layerConfig)]?.units ?? 'wt%';
}

// The default order of Layer Management, the top map of the globe first
function sortMaps(maps: ScannedMap[]): ScannedMap[] {
  const order = mapsOfEntry(entryOfLayer(maps[0].layerName, layersConfig), layersConfig);
  return maps.sort((a, b) => order.indexOf(a.layerName) - order.indexOf(b.layerName));
}

function scoreInRange(value: number, range: { min: number; max: number }): number {
  const score = ((value - range.min) / (range.max - range.min)) * 100;
  return Math.min(100, Math.max(0, score));
}

function findLayerEntry(layerName: string): [string, LayerConfig] | undefined {
  return Object.entries(layersConfig.layers).find(([layerId, config]) => {
    return layerId === layerName || config.element === layerName;
  });
}

export function calculateAbundanceScore(layerName: string, value: number): number {
  const layerEntry = findLayerEntry(layerName);

  if (!layerEntry) {
    console.warn(`Layer configuration not found for: ${layerName}`);
    return 50;
  }

  const [, layerConfig] = layerEntry;

  if (layerConfig.category === 'compound' && layerConfig.compound) {
    const range = COMPOUND_REFERENCE_RANGES[layerConfig.compound];
    return range ? scoreInRange(value, range) : 50;
  }

  if (layerConfig.category === 'mineral' && layerConfig.mineral) {
    const range = MINERAL_REFERENCE_RANGES[layerConfig.mineral];
    return range ? scoreInRange(value, range) : 50;
  }

  const elementName = layerConfig.element;

  if (!elementName) {
    console.warn(`No element defined for layer: ${layerName}`);
    return 50;
  }

  const range = ELEMENT_REFERENCE_RANGES[elementName];

  if (!range) {
    console.warn(`No elemental range defined for element: ${elementName}. Supported elements: ${Object.keys(ELEMENT_REFERENCE_RANGES).join(', ')}`);
    return 50;
  }

  return scoreInRange(value, range);
}

// Compares with the bars in the page, so a chart that left the page and came
// back empty counts as different.
function isDrawn(svgEl: SVGSVGElement, data: ResourceData[], nodataData: NodataResourceData[]): boolean {
  const svg = d3.select(svgEl);
  const bars = svg.selectAll<SVGGElement, ResourceData>('.resource-group').data();
  const nodataBars = svg.selectAll<SVGGElement, NodataResourceData>('.nodata-group').data();
  return bars.length === data.length
    && nodataBars.length === nodataData.length
    && bars.every((bar, i) => bar.layerName === data[i].layerName)
    && nodataBars.every((bar, i) =>
      bar.layerName === nodataData[i].layerName && bar.reason === nodataData[i].reason
    );
}

function updateBarsOnly(svgEl: SVGSVGElement, data: ResourceData[]): void {
  const svg = d3.select(svgEl);

  const groups = svg.selectAll<SVGGElement, ResourceData>('.resource-group')
    .data(data, d => d.layerName);

  groups.select<SVGTextElement>('.data-value')
    .text(d => formatLayerValue(d.layerName, d.value));

  groups.each(function(d) {
    const groupId = d.layerName.replace(/[^a-zA-Z0-9]/g, '-');
    d3.select(svgEl)
      .selectAll(`#hatch-grad-${groupId} stop`)
      .filter((_, i) => i === 1)
      .attr('stop-opacity', d.continuousPosition * MAX_HATCH_OPACITY);
  });
}

// Returns the center of each symbol's box, for the pickers placed on them.
function renderBarsPanel(
  svgEl: SVGSVGElement,
  data: ResourceData[],
  nodataData: NodataResourceData[],
  colorScale: d3.ScaleSequential<string>
): Record<string, Position> {
  const getColor = (d: ResourceData) => colorScale(1 - d.continuousPosition);
  const svg = d3.select(svgEl);
  svg.selectAll('*').remove();

  const defs = svg.append('defs');
  defs.append('pattern')
    .attr('id', 'resource-hatch-white')
    .attr('patternUnits', 'userSpaceOnUse')
    .attr('width', 4)
    .attr('height', 4)
    .append('line')
    .attr('x1', 0).attr('y1', 0)
    .attr('x2', 4).attr('y2', 4)
    .attr('stroke', 'white')
    .attr('stroke-width', 0.75);

  const actualWidth = svgEl.clientWidth;
  const actualHeight = svgEl.clientHeight;

  const margin = { top: CHART_MARGIN_TOP, right: 0, bottom: CHART_MARGIN_BOTTOM, left: CHART_MARGIN_LEFT };
  const axisWidth = CHART_AXIS_WIDTH;
  const innerWidth = actualWidth - margin.left - margin.right;
  const innerHeight = actualHeight - margin.top - margin.bottom;

  const g = svg
    .append('g')
    .attr('transform', `translate(${margin.left},${margin.top})`);

  const yScale = d3.scaleLinear().domain([0, 1]).range([innerHeight, 0]);

  const yAxis = d3.axisLeft(yScale)
    .tickValues([0, 0.25, 0.5, 0.75, 1])
    .tickFormat((d) => {
      const labels: Record<number, string> = {
        0: 'LOW',
        0.25: '0.25%',
        0.5: 'MED',
        0.75: '0.75%',
        1: 'HIGH'
      };
      return labels[d as number] || '';
    });

  g.append('g')
    .attr('class', 'y-axis')
    .attr('transform', `translate(${axisWidth}, 0)`)
    .call(yAxis)
    .selectAll('text')
    .style('fill', 'var(--text-primary)')
    .style('font-size', '11px')
    .style('font-weight', 'bold');

  g.selectAll('.y-axis line').style('stroke', 'var(--text-primary)');

  g.selectAll('.threshold-line')
    .data([0.25, 0.5, 0.75])
    .enter()
    .append('line')
    .attr('class', 'threshold-line')
    .attr('x1', axisWidth)
    .attr('x2', innerWidth)
    .attr('y1', d => yScale(d))
    .attr('y2', d => yScale(d))
    .style('stroke', '#fff')
    .style('stroke-dasharray', '3,3')
    .style('opacity', 0.4);

  g.selectAll('.reference-bar')
    .data([{ position: 0 }, { position: 1 }])
    .enter()
    .append('line')
    .attr('class', 'reference-bar')
    .attr('x1', axisWidth)
    .attr('x2', innerWidth)
    .attr('y1', d => yScale(d.position))
    .attr('y2', d => yScale(d.position))
    .style('stroke', '#ffffff')
    .style('opacity', 0.4);

  const allLayerNames = [
    ...data.map(d => d.layerName),
    ...nodataData.map(d => d.layerName),
  ];

  const xScale = d3.scaleBand()
    .domain(allLayerNames)
    .range([axisWidth, innerWidth])
    .padding(0.3);

  const effectiveBandwidth = Math.min(
    xScale.bandwidth(),
    (innerWidth - axisWidth) * (1 - xScale.padding()) / 4
  );
  const xOffset = (xScale.bandwidth() - effectiveBandwidth) / 2;

  const resourceGroups = g.selectAll('.resource-group')
    .data(data)
    .enter()
    .append('g')
    .attr('class', 'resource-group')
    .attr('transform', d => `translate(${xScale(d.layerName)}, 0)`);

  const HATCH_BOTTOM_Y = innerHeight + 56;

  resourceGroups.each(function(d) {
    const groupId = d.layerName.replace(/[^a-zA-Z0-9]/g, '-');
    const gradId  = `hatch-grad-${groupId}`;
    const maskId  = `hatch-mask-${groupId}`;

    const grad = defs.append('linearGradient')
      .attr('id', gradId)
      .attr('gradientUnits', 'userSpaceOnUse')
      .attr('x1', 0).attr('y1', 0)
      .attr('x2', 0).attr('y2', HATCH_BOTTOM_Y);

    grad.append('stop')
      .attr('offset', '0%')
      .attr('stop-color', 'white')
      .attr('stop-opacity', 0);

    grad.append('stop')
      .attr('offset', `${((innerHeight / HATCH_BOTTOM_Y) * 100).toFixed(1)}%`)
      .attr('stop-color', 'white')
      .attr('stop-opacity', d.continuousPosition * MAX_HATCH_OPACITY);

    grad.append('stop')
      .attr('offset', '100%')
      .attr('stop-color', 'white')
      .attr('stop-opacity', 0);

    const mask = defs.append('mask').attr('id', maskId);
    mask.append('rect')
      .attr('x', xOffset)
      .attr('y', 0)
      .attr('width', effectiveBandwidth)
      .attr('height', HATCH_BOTTOM_Y)
      .attr('fill', `url(#${gradId})`);

    d3.select(this)
      .insert('rect', ':first-child')
      .attr('class', 'resource-hatch-bg')
      .attr('x', xOffset)
      .attr('y', 0)
      .attr('width', effectiveBandwidth)
      .attr('height', HATCH_BOTTOM_Y)
      .attr('fill', 'url(#resource-hatch-white)')
      .attr('mask', `url(#${maskId})`);
  });

  const NOISE_COUNT = 5;
  const noiseBarW = (effectiveBandwidth / NOISE_COUNT) * 0.65;
  const noiseStep = effectiveBandwidth / NOISE_COUNT;

  const noiseGroups = resourceGroups.append('g')
    .attr('class', 'resource-noise-group');

  noiseGroups.each(function(d) {
    const noiseGroup = d3.select(this);
    for (let i = 0; i < NOISE_COUNT; i++) {
      noiseGroup.append('rect')
        .attr('class', 'noise-bar')
        .attr('x', xOffset + i * noiseStep + (noiseStep - noiseBarW) / 2)
        .attr('width', noiseBarW)
        .attr('fill', getColor(d))
        .attr('opacity', 0.75)
        .attr('y', yScale(0))
        .attr('height', 0);
    }
  });

  noiseGroups.each(function() {
    const groupEl = this;
    const resourceGroupEl = groupEl.parentElement!;

    d3.select(groupEl).selectAll<SVGRectElement, unknown>('.noise-bar').each(function() {
      const barEl = this;
      const bar = d3.select(this);

      // A strip takes a new value only when its movement ends, which keeps the bars calm.
      function animateNoise() {
        if (!barEl.isConnected) return;
        const datum = d3.select<SVGGElement, ResourceData>(resourceGroupEl as unknown as SVGGElement).datum();
        const maxH = Math.max(
          yScale(0) - yScale(datum.continuousPosition),
          innerHeight * 0.08
        );
        const jitter = 0.15;
        const h = maxH * (1 - jitter + Math.random() * jitter);
        bar.transition()
          .duration(150 + Math.random() * 200)
          .ease(d3.easeSinInOut)
          .attr('fill', getColor(datum))
          .attr('y', yScale(0) - h)
          .attr('height', h)
          .on('end', animateNoise);
      }
      animateNoise();
    });
  });

  g.selectAll('.element-separator')
    .data(data.slice(0, -1))
    .enter()
    .append('line')
    .attr('class', 'element-separator')
    .attr('x1', d => (xScale(d.layerName) || 0) + xScale.bandwidth() + xScale.padding() * xScale.bandwidth() / 2)
    .attr('x2', d => (xScale(d.layerName) || 0) + xScale.bandwidth() + xScale.padding() * xScale.bandwidth() / 2)
    .attr('y1', innerHeight + 5)
    .attr('y2', innerHeight + 45)
    .style('stroke', '#fff')
    .style('stroke-width', 1)
    .style('opacity', 0.3);

  resourceGroups.append('rect')
    .attr('class', 'element-symbol-square')
    .attr('x', xOffset + effectiveBandwidth / 2 - SYMBOL_BOX_SIZE / 2)
    .attr('y', innerHeight + SYMBOL_Y_OFFSET - SYMBOL_BOX_SIZE / 2)
    .attr('width', SYMBOL_BOX_SIZE)
    .attr('height', SYMBOL_BOX_SIZE)
    .attr('fill', 'none')
    .attr('stroke', '#fff')
    .attr('stroke-width', 1.5)
    .attr('rx', 2);

  resourceGroups.append('text')
    .attr('class', 'element-symbol')
    .attr('x', xOffset + effectiveBandwidth / 2)
    .attr('y', innerHeight + SYMBOL_Y_OFFSET)
    .attr('dy', '0.32em')
    .attr('text-anchor', 'middle')
    .style('font-size', d => d.symbol.length > 4 ? '8px' : d.symbol.length > 3 ? '10px' : '12px')
    .style('font-weight', 'bold')
    .style('fill', '#fff')
    .style('font-family', 'Arial, sans-serif')
    .text(d => d.symbol);

  resourceGroups.append('text')
    .attr('class', 'resource-value data-value')
    .attr('x', xOffset + effectiveBandwidth / 2)
    .attr('y', innerHeight + 45)
    .attr('text-anchor', 'middle')
    .style('font-size', '12px')
    .style('fill', 'var(--text-primary)')
    .style('font-family', 'Courier New, monospace')
    .text(d => formatLayerValue(d.layerName, d.value));

  const nodataGroups = g.selectAll<SVGGElement, NodataResourceData>('.nodata-group')
    .data(nodataData)
    .enter()
    .append('g')
    .attr('class', 'nodata-group')
    .attr('transform', d => `translate(${xScale(d.layerName)}, 0)`)
    .style('opacity', d => MISSING_OPACITY[d.reason]);

  // A layer waiting for its first reading is drawn lighter than an empty one.
  const inkOf = (d: NodataResourceData) => d.reason === 'unread' ? '#ccc' : '#666';

  nodataGroups.append('rect')
    .attr('class', 'nodata-bar')
    .attr('x', xOffset)
    .attr('y', 0)
    .attr('width', effectiveBandwidth)
    .attr('height', innerHeight)
    .attr('fill', 'none')
    .attr('stroke', d => d.reason === 'unavailable' ? '#8a6d3b' : '#666')
    .attr('stroke-width', 1.5)
    .attr('stroke-dasharray', d => d.reason === 'unavailable' ? '2,3' : '5,3');

  nodataGroups.append('text')
    .attr('class', 'nodata-label')
    .attr('x', xOffset + effectiveBandwidth / 2)
    // The dots of an ellipsis are at the foot of its line, which is above MED.
    .attr('y', d => innerHeight / 2 - (d.reason === 'unread' ? 14 : 0))
    .attr('text-anchor', 'middle')
    .attr('dominant-baseline', 'middle')
    .style('font-size', d => d.reason === 'unread' ? '24px' : '11px')
    .style('font-weight', 'bold')
    .style('fill', d => d.reason === 'unavailable' ? '#d0a85c' : '#bbb')
    .style('font-family', 'Courier New, monospace')
    .style('letter-spacing', '0.08em')
    .text(d => MISSING_TEXT[d.reason].bar);

  nodataGroups.append('rect')
    .attr('class', 'element-symbol-square')
    .attr('x', xOffset + effectiveBandwidth / 2 - SYMBOL_BOX_SIZE / 2)
    .attr('y', innerHeight + SYMBOL_Y_OFFSET - SYMBOL_BOX_SIZE / 2)
    .attr('width', SYMBOL_BOX_SIZE)
    .attr('height', SYMBOL_BOX_SIZE)
    .attr('fill', 'none')
    .attr('stroke', inkOf)
    .attr('stroke-width', 1.5)
    .attr('rx', 2);

  nodataGroups.append('text')
    .attr('class', 'element-symbol')
    .attr('x', xOffset + effectiveBandwidth / 2)
    .attr('y', innerHeight + SYMBOL_Y_OFFSET)
    .attr('dy', '0.32em')
    .attr('text-anchor', 'middle')
    .style('font-size', d => d.symbol.length > 4 ? '8px' : d.symbol.length > 3 ? '10px' : '12px')
    .style('font-weight', 'bold')
    .style('fill', inkOf)
    .style('font-family', 'Arial, sans-serif')
    .text(d => d.symbol);

  nodataGroups.append('text')
    .attr('class', 'resource-value')
    .attr('x', xOffset + effectiveBandwidth / 2)
    .attr('y', innerHeight + 45)
    .attr('text-anchor', 'middle')
    .style('font-size', '12px')
    .style('fill', d => d.reason === 'unread' ? '#ccc' : '#555')
    .style('font-family', 'Courier New, monospace')
    .text(d => MISSING_TEXT[d.reason].value);

  const rollDur = 40;
  const rollPts = 30;
  const rollBaseY = innerHeight * 0.96;
  const rollAmp = innerHeight * 0.038;
  const rollLineGen = d3.line<{ x: number; y: number }>()
    .x(d => d.x)
    .y(d => d.y)
    .curve(d3.curveBasis);
  const genRollPts = () =>
    Array.from({ length: rollPts }, (_, i) => ({
      x: xOffset + (i / (rollPts - 1)) * effectiveBandwidth,
      y: rollBaseY + (Math.random() - 0.5) * rollAmp * 2,
    }));

  // The sweeping trace and the pulse both read as a live reading that found
  // nothing, which only applies to a point the server answered for. The other
  // bars without a value render static.
  const scanningGroups = nodataGroups.filter(d => d.reason === 'no-data');

  scanningGroups.each(function() {
    const rollGroup = this;
    const rollPath = d3.select(rollGroup)
      .append('path')
      .attr('fill', 'none')
      .attr('stroke', '#aaa')
      .attr('stroke-width', 1)
      .attr('stroke-linecap', 'round')
      .style('opacity', 0.75)
      .attr('d', rollLineGen(genRollPts()) ?? '');

    function rollMorph() {
      if (!rollGroup.isConnected) return;
      rollPath
        .transition()
        .duration(rollDur + Math.random() * rollDur * 0.25)
        .ease(d3.easeSinInOut)
        .attr('d', rollLineGen(genRollPts()) ?? '')
        .on('end', rollMorph);
    }
    rollMorph();
  });

  scanningGroups.each(function() {
    const node = this;
    function pulse() {
      d3.select(node)
        .transition()
        .duration(1200)
        .ease(d3.easeSinInOut)
        .style('opacity', 0.8)
        .transition()
        .duration(1200)
        .ease(d3.easeSinInOut)
        .style('opacity', 0.2)
        .on('end', pulse);
    }
    pulse();
  });

  return Object.fromEntries([...data, ...nodataData].map(({ symbol, layerName }) => [symbol, {
    x: margin.left + xScale(layerName)! + xScale.bandwidth() / 2,
    y: margin.top + innerHeight + SYMBOL_Y_OFFSET,
  }]));
}

// Draws a chart, or updates it while its bars read the same maps.
function useBarsPanel(
  data: ResourceData[],
  nodataData: NodataResourceData[],
  colorScale: d3.ScaleSequential<string>
) {
  const svgRef = useRef<SVGSVGElement>(null);
  // Every bar has its place here, so a picker can appear without a redraw.
  const [symbolPositions, setSymbolPositions] = useState<Record<string, Position>>({});

  useEffect(() => {
    if (!svgRef.current) return;
    if (isDrawn(svgRef.current, data, nodataData)) updateBarsOnly(svgRef.current, data);
    else setSymbolPositions(renderBarsPanel(svgRef.current, data, nodataData, colorScale));
  }, [data, nodataData, colorScale]);

  return { svgRef, symbolPositions };
}

export const ResourceBarsVisualizer: React.FC<ResourceBarsVisalizerProps> = ({
  values,
  nodataLayerIds = [],
  unavailableLayerIds = [],
  unreadLayerIds = [],
  width: propWidth,
  activeDatasetBySymbol,
  onSelectDataset,
  isPaused = false,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(propWidth);
  const [internalActiveDataset, setInternalActiveDataset] = useState<Map<string, string>>(new Map());
  const activeDataset = activeDatasetBySymbol ?? internalActiveDataset;
  const selectDataset = (symbol: string, layerName: string) => {
    if (onSelectDataset) {
      onSelectDataset(symbol, layerName);
    } else {
      setInternalActiveDataset(prev => new Map(prev).set(symbol, layerName));
    }
  };

  useEffect(() => {
    if (!containerRef.current) return;

    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setWidth(propWidth || entry.contentRect.width);
      }
    });

    resizeObserver.observe(containerRef.current);
    return () => resizeObserver.disconnect();
  }, [propWidth]);

  const reasons = useMemo(() => new Map<string, MissingReason>([
    ...nodataLayerIds.map(id => [id, 'no-data'] as const),
    ...unavailableLayerIds.map(id => [id, 'unavailable'] as const),
    ...unreadLayerIds.map(id => [id, 'unread'] as const),
  ]), [nodataLayerIds, unavailableLayerIds, unreadLayerIds]);

  // The scanned maps of each symbol, in an order that depends neither on the
  // values nor on the cursor. Symbols with a value come first.
  const mapsBySymbol = useMemo(() => {
    const groups = new Map<string, ScannedMap[]>();

    new Set([...Object.keys(values), ...reasons.keys()]).forEach(layerName => {
      const layerConfig = layersConfig.layers[layerName];
      if (!layerConfig || layerConfig.units === 'count_rate') return;

      const symbol = resolveSymbol(layerName, layerConfig);
      const maps = groups.get(symbol) ?? [];
      maps.push({ layerName, layerConfig, value: values[layerName], reason: reasons.get(layerName) ?? 'no-data' });
      groups.set(symbol, maps);
    });

    groups.forEach(sortMaps);
    return groups;
  }, [values, reasons]);

  // One bar per symbol. It reads the map picked, even without a value here, or
  // the first map with a value. A pick is ignored while its map is not scanned.
  const { resourceData, nodataData } = useMemo(() => {
    const resourceData: ResourceData[] = [];
    const nodataData: NodataResourceData[] = [];

    mapsBySymbol.forEach((maps, symbol) => {
      const { layerName, layerConfig, value, reason } =
        maps.find(map => map.layerName === activeDataset.get(symbol))
        ?? maps.find(map => map.value !== undefined)
        ?? maps[0];
      const bar = {
        layerName,
        symbol,
        elementName: elementNameOf(layerConfig),
        units: unitsOf(layerConfig),
        category: barCategoryOf(layerConfig),
      };

      if (value === undefined) {
        nodataData.push({ ...bar, reason });
        return;
      }
      const abundanceScore = calculateAbundanceScore(layerName, value);
      const continuousPosition = abundanceScore / 100;
      resourceData.push({ ...bar, value, abundanceScore, continuousPosition });
    });

    return { resourceData, nodataData };
  }, [mapsBySymbol, activeDataset]);

  const countRateData = useMemo((): CountRateData[] => {
    return Object.entries(values).flatMap(([layerName, value]) => {
      const layerEntry = Object.entries(layersConfig.layers).find(([layerId]) => layerId === layerName);
      const layerConfig = layerEntry?.[1];
      if (layerConfig?.units !== 'count_rate') return [];
      const elementName = layerConfig.element ?? '';
      const symbol = elementName ? getElementSymbol(elementName) : layerName.substring(0, 2).toUpperCase();
      return [{ layerName, value, symbol, displayName: layerConfig.displayName ?? layerName }];
    });
  }, [values]);

  const elementWtData = useMemo(() => resourceData.filter(d => d.units === 'wt%' && d.category === 'chemical'), [resourceData]);
  const elementPpmData = useMemo(() => resourceData.filter(d => d.units === 'ppm' && d.category === 'chemical'), [resourceData]);
  const compoundResourceData = useMemo(() => resourceData.filter(d => d.category === 'compound'), [resourceData]);
  const mineralResourceData = useMemo(() => resourceData.filter(d => d.category === 'mineral'), [resourceData]);

  const nodataElementWtData = useMemo(() => nodataData.filter(d => d.units === 'wt%' && d.category === 'chemical'), [nodataData]);
  const nodataElementPpmData = useMemo(() => nodataData.filter(d => d.units === 'ppm' && d.category === 'chemical'), [nodataData]);
  const nodataCompoundLayerData = useMemo(() => nodataData.filter(d => d.category === 'compound'), [nodataData]);
  const nodataMineralLayerData = useMemo(() => nodataData.filter(d => d.category === 'mineral'), [nodataData]);

  const nodataCountRateData = useMemo((): NodataResourceData[] => {
    return [...reasons].flatMap(([layerName, reason]) => {
      const layerConfig = layersConfig.layers[layerName];
      if (layerConfig?.units !== 'count_rate') return [];
      const elementName = layerConfig.element ?? '';
      const symbol = elementName ? getElementSymbol(elementName) : layerName.substring(0, 2).toUpperCase();
      return [{ layerName, symbol, elementName, units: 'count_rate', category: 'chemical' as const, reason }];
    });
  }, [reasons]);

  const elementWtPanel = useBarsPanel(elementWtData, nodataElementWtData, greens);
  const elementPpmPanel = useBarsPanel(elementPpmData, nodataElementPpmData, blues);
  const compoundPanel = useBarsPanel(compoundResourceData, nodataCompoundLayerData, greens);
  const mineralPanel = useBarsPanel(mineralResourceData, nodataMineralLayerData, purples);

  // A symbol with several scanned maps has a picker, on its bar or on its
  // dashed placeholder.
  const renderPickers = (bars: (ResourceData | NodataResourceData)[], positions: Record<string, Position>) =>
    bars.flatMap(({ symbol, layerName, units }) => {
      const maps = mapsBySymbol.get(symbol)!;
      const position = positions[symbol];
      if (maps.length < 2 || !position) return [];
      const candidates = maps.map(map => ({
        layerName: map.layerName,
        label: map.layerConfig.displayName ?? map.layerName,
        valueLabel: map.value === undefined
          ? MISSING_TEXT[map.reason].list
          : `${formatLayerValue(map.layerName, map.value)} ${units}`,
      }));
      return [
        <ElementDatasetPicker
          key={symbol}
          symbolLabel={symbol}
          candidates={candidates}
          activeLayerName={layerName}
          onSelect={picked => selectDataset(symbol, picked)}
          style={{ left: position.x, top: position.y }}
        />,
      ];
    });

  return (
    <div
      ref={containerRef}
      className={`${styles.resourceBarsVisualizer}${isPaused ? ` ${styles.paused}` : ''}`}
    >

      {(elementWtData.length > 0 || nodataElementWtData.length > 0) && (
        <>
          <div className={styles.panelHeader}>
            <span className={`${styles.panelTitle} ${styles.wt}`}>Major Elements</span>
            <div className={styles.panelRule} />
            <span className={`${styles.unitBadge} ${styles.wt}`}>wt%</span>
          </div>
          <div className={styles.svgWrapper}>
            <svg ref={elementWtPanel.svgRef} width={width} height={PANEL_HEIGHT} />
            {renderPickers([...elementWtData, ...nodataElementWtData], elementWtPanel.symbolPositions)}
          </div>
        </>
      )}

      {(elementPpmData.length > 0 || nodataElementPpmData.length > 0) && (
        <>
          <div className={styles.panelSep} />
          <div className={styles.panelHeader}>
            <span className={`${styles.panelTitle} ${styles.ppm}`}>Trace Elements</span>
            <div className={styles.panelRule} />
            <span className={`${styles.unitBadge} ${styles.ppm}`}>ppm</span>
          </div>
          <div className={styles.svgWrapper}>
            <svg ref={elementPpmPanel.svgRef} width={width} height={PANEL_HEIGHT} />
            {renderPickers([...elementPpmData, ...nodataElementPpmData], elementPpmPanel.symbolPositions)}
          </div>
        </>
      )}

      {(compoundResourceData.length > 0 || nodataCompoundLayerData.length > 0) && (
        <>
          {(elementWtData.length > 0 || nodataElementWtData.length > 0 ||
            elementPpmData.length > 0 || nodataElementPpmData.length > 0) && (
            <div className={styles.panelSep} />
          )}
          <div className={styles.panelHeader}>
            <span className={`${styles.panelTitle} ${styles.wt}`}>Compounds</span>
            <div className={styles.panelRule} />
            <span className={`${styles.unitBadge} ${styles.wt}`}>wt%</span>
          </div>
          <div className={styles.svgWrapper}>
            <svg ref={compoundPanel.svgRef} width={width} height={PANEL_HEIGHT} />
            {renderPickers([...compoundResourceData, ...nodataCompoundLayerData], compoundPanel.symbolPositions)}
          </div>
        </>
      )}

      {(mineralResourceData.length > 0 || nodataMineralLayerData.length > 0) && (
        <>
          {(elementWtData.length > 0 || nodataElementWtData.length > 0 ||
            elementPpmData.length > 0 || nodataElementPpmData.length > 0 ||
            compoundResourceData.length > 0 || nodataCompoundLayerData.length > 0) && (
            <div className={styles.panelSep} />
          )}
          <div className={styles.panelHeader}>
            <span className={`${styles.panelTitle} ${styles.mineral}`}>Minerals</span>
            <div className={styles.panelRule} />
            <span className={`${styles.unitBadge} ${styles.mineral}`}>wt%</span>
          </div>
          <div className={styles.svgWrapper}>
            <svg ref={mineralPanel.svgRef} width={width} height={PANEL_HEIGHT} />
            {renderPickers([...mineralResourceData, ...nodataMineralLayerData], mineralPanel.symbolPositions)}
          </div>
        </>
      )}

      {(countRateData.length > 0 || nodataCountRateData.length > 0) && (
        <>
          <div className={styles.panelSep} />
          <div className={styles.panelHeader}>
            <span className={`${styles.panelTitle} ${styles.countRate}`}>Spatial Signal</span>
            <div className={styles.panelRule} />
            <span className={`${styles.unitBadge} ${styles.countRate}`}>count rate</span>
          </div>
          <div className={styles.countRateRows}>
            {countRateData.map(d => (
              <div key={d.layerName} className={styles.countRateRow}>
                <span className={styles.countRateSymbol}>{d.symbol}</span>
                <span className={styles.countRateLabel}>{d.displayName}</span>
                <span className={styles.countRateValue}>{d.value.toFixed(4)}</span>
              </div>
            ))}
            {nodataCountRateData.map(d => (
              <div key={d.layerName} className={`${styles.countRateRow} ${styles.countRateRowNodata}`}>
                <span className={`${styles.countRateSymbol} ${styles.nodataMuted}`}>{d.symbol}</span>
                <span className={styles.countRateLabel}>{d.elementName}</span>
                <span className={`${styles.countRateValue} ${styles.nodataMuted}`}>
                  {d.reason === 'unread' ? '…' : '—'}
                </span>
              </div>
            ))}
          </div>
        </>
      )}

      {/* terrainClassification display disabled */}
    </div>
  );
};
