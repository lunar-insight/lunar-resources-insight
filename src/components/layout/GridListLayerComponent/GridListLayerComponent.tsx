import React, { ReactNode, useLayoutEffect, useRef, useState } from 'react';
import {
  GridListItemProps, GridListProps,
  Button, GridList, GridListItem, useDragAndDrop,
  Disclosure, DisclosurePanel, Heading
} from 'react-aria-components';
import styles from './GridListLayerComponent.module.scss';
import RemoveItemButton from '../Button/RemoveItemButton/RemoveItemButton';
import { LayerVisibilityCheckbox } from '../Checkbox/LayerVisibilityCheckbox/LayerVisibilityCheckbox';
import { useLayerContext } from 'utils/context/LayerContext';
import { entryOfLayer } from 'utils/layerEntries';
import { elementToAccentColor, elementToSymbol, compoundToAccentColor, compoundToFormula } from 'utils/colorUtils';

interface GridListLayerProps<T extends { id: string | number }> extends Omit<GridListProps<T>, 'children'> {
  items: T[];
  children: ((item: T) => ReactNode) | ReactNode;
  onReorder?: (newItems: T[]) => void;
  centerText?: React.ReactNode;
}

interface GridListLayerItemProps<T> extends Omit<GridListItemProps, 'children'> {
  children: ReactNode;
  accordionContent?: ReactNode;
  onRemove?: () => void;
  category?: string;
  element?: string;
  compound?: string;
  isFirstOfNewCategory?: boolean;
  /** The row stands for this entry with several maps: its eye shows and hides the entry. */
  entryId?: string;
}

/** The element `step` places from `el` among its siblings that match `selector`. */
function sibling(el: Element, selector: string, step: -1 | 1): HTMLElement | undefined {
  const all = [...el.parentElement!.children].filter(child => child.matches(selector));
  return all[all.indexOf(el) + step] as HTMLElement | undefined;
}

/**
 * Keys inside the rows, read before the rows: a row takes the arrow keys before
 * anything inside it. A slider keeps its arrow keys. Up and Down on the handle of
 * a map move the map; elsewhere on a map they go to the map above or below. Up on
 * the first map goes to the row of its entry, Down on the last to the next row.
 */
export function handleNestedKeys(e: React.KeyboardEvent, moveMap: (layer: string, step: -1 | 1) => void) {
  const target = e.target as HTMLElement;
  if (!e.key.startsWith('Arrow')) return;
  // The browser changes the value of the slider.
  if (target.matches('input[type="range"]')) {
    e.stopPropagation();
    return;
  }
  const step = ({ ArrowUp: -1, ArrowDown: 1 } as Record<string, -1 | 1>)[e.key];
  const line = target.closest<HTMLElement>('[data-map]');
  if (!step || !line) return;
  e.stopPropagation();
  e.preventDefault();
  if (target.hasAttribute('data-map-handle')) {
    moveMap(line.dataset.map!, step);
    // The line has moved, which takes the focus away from its handle.
    requestAnimationFrame(() => target.focus());
    return;
  }
  const row = line.parentElement!.closest<HTMLElement>('[role="row"]');
  const pastEdge = row && step === 1 ? sibling(row, '[role="row"]', 1) : row;
  (sibling(line, '[data-map]', step) ?? pastEdge)?.focus();
}

export function GridListLayer<T extends { id: string | number }>({
  children,
  items,
  onReorder,
  centerText,
  ...props
}: GridListLayerProps<T>) {
  const { moveMap } = useLayerContext();

  const dragAndDropHooks = useDragAndDrop({

    getItems: (keys) =>
      Array.from(keys).map((key) => {
        const item = items.find(item => item.id === key);
        return { 'text/plain': JSON.stringify(item)};
      }),

    onReorder(e) {
      if (!onReorder) return;

      const targetKey = e.target.key;

      // Get items being moved
      const movedItems = Array.from(e.keys).map(key => {
        return items.find(item => item.id === key);
      }).filter(Boolean) as T[];

      // Set for for fast lookup when filtering items 0(n) linear time
      const movedItemIds = new Set(movedItems.map(item => item.id));

      // Filter: keep only items that are not moving
      const itemsToKeep = items.filter(item => !movedItemIds.has(item.id));

      // Find: position of target in filtered list
      const targetPosition = itemsToKeep.findIndex(item => item.id === targetKey);

      // Special case: target is one of the moved items, do nothing
      if (targetPosition === -1) {
        return;
      }

      // Rebuild: assemble the new array
      let newItems: T[];

      if (e.target.dropPosition === 'before') {
        // Insert before the target
        newItems = [
          ...itemsToKeep.slice(0, targetPosition),  // Items before target
          ...movedItems,                             // Moved items
          ...itemsToKeep.slice(targetPosition)       // Target + items after
        ];
      } else if (e.target.dropPosition === 'after') {
        // Insert AFTER the target
        newItems = [
          ...itemsToKeep.slice(0, targetPosition + 1),  // Items up to and including target
          ...movedItems,                                 // Moved items
          ...itemsToKeep.slice(targetPosition + 1)       // Items after target
        ];
      } else {
        return; // Unknown position
      }

      // Check if the order actually changed
      const orderUnchanged = newItems.length === items.length &&
                             newItems.every((item, index) => item.id === items[index].id);

      if (!orderUnchanged) {
        onReorder(newItems);
      }
    }
  });

  return (
    <div className={styles.gridListLayerComponent} onKeyDownCapture={e => handleNestedKeys(e, moveMap)}>

      <GridList
        {...props}
        items={items}
        {...dragAndDropHooks}
      >
        {(item) => (
            typeof children === 'function' ? children(item) : children
        )}
      </GridList>
      {items.length === 0 && centerText && <div className={styles.centerText}>{centerText}</div>}
    </div>
  );
}

/** Builds its content only while open, and keeps it until the panel has closed, so the two shrink together. */
function AccordionPanel({ isExpanded, children }: { isExpanded: boolean; children: ReactNode }) {
  const [isBuilt, setBuilt] = useState(isExpanded);
  if (isExpanded && !isBuilt) setBuilt(true);

  // A closing panel shrinks from its height on screen: from the max-height of an open panel,
  // it would stay still until the max-height passes below that height.
  const ref = useRef<HTMLDivElement>(null);
  const wasExpanded = useRef(isExpanded);
  useLayoutEffect(() => {
    const panel = ref.current!;
    if (wasExpanded.current && !isExpanded) {
      const height = panel.getBoundingClientRect().height;
      panel.style.transitionProperty = 'opacity';
      panel.style.maxHeight = `${height}px`;
      getComputedStyle(panel).maxHeight;
      panel.style.transitionProperty = '';
      panel.style.maxHeight = '';
    }
    wasExpanded.current = isExpanded;
  }, [isExpanded]);

  // React gives propertyName to transitionend only: both read it from the native event.
  const isClosingEvent = (e: React.SyntheticEvent) =>
    !isExpanded && e.target === e.currentTarget && (e.nativeEvent as TransitionEvent).propertyName === 'max-height';
  const onTransitionEnd = (e: React.SyntheticEvent) => {
    if (isClosingEvent(e)) setBuilt(false);
  };
  // A cancelled transition sends no transitionend: a panel with no height left drops its content.
  const onTransitionCancel = (e: React.SyntheticEvent<HTMLDivElement>) => {
    if (isClosingEvent(e) && e.currentTarget.offsetHeight === 0) setBuilt(false);
  };

  return (
    <DisclosurePanel
      ref={ref}
      className={`${styles.gridListItemAccordionContentWrapper} ${isExpanded ? styles.expanded : ''}`}
      onTransitionEnd={onTransitionEnd}
      onTransitionCancel={onTransitionCancel}
    >
      <div className={styles.gridListItemAccordionContentWrapperMain}>
        {isBuilt && children}
      </div>
    </DisclosurePanel>
  );
}

export function GridListLayerItem<T extends { id: string | number }>({
  children,
  accordionContent,
  onRemove,
  layerId,
  textValue,
  category,
  element,
  compound,
  isFirstOfNewCategory,
  entryId,
  ...props
}: GridListLayerItemProps<T> & { textValue: string; layerId: string }) {
  const { visibleLayers, visibleEntries, toggleEntryVisibility, setLayerTicked } = useLayerContext();
  const isVisible = entryId ? visibleEntries.has(entryId) : visibleLayers.has(layerId);
  // The eye of a single map draws it, ticking it if needed, and hides its entry without unticking it.
  const toggleVisible = () => {
    if (entryId) toggleEntryVisibility(entryId);
    else if (isVisible) toggleEntryVisibility(entryOfLayer(layerId));
    else setLayerTicked(layerId, true);
  };

  const effectiveTextValue = textValue || (typeof children === 'string' ? children : String(layerId));

  const accentColor = element
    ? elementToAccentColor(element)
    : compound
      ? compoundToAccentColor(compound)
      : undefined;

  const badge = element ? (
    <span className={styles.elBadge} aria-label={element}>
      {elementToSymbol(element)}
    </span>
  ) : compound ? (
    <span className={styles.elBadge} aria-label={compound}>
      {compoundToFormula(compound)}
    </span>
  ) : null;

  const titleText = typeof children === 'string' ? children : effectiveTextValue;
  const dotIndex = titleText.indexOf('·');
  const quantityLine = dotIndex === -1 ? titleText : titleText.slice(0, dotIndex).trim();
  const instrumentLine = dotIndex === -1 ? undefined : titleText.slice(dotIndex + 1).trim();

  const titleBlock = (
    <div
      className={styles.gridListItemHeaderItemText}
      title={typeof children === 'string' ? children : undefined}
    >
      <span className={styles.titleLine1}>{quantityLine}</span>
      {instrumentLine && <span className={styles.titleLine2}>{instrumentLine}</span>}
    </div>
  );

  return (
    <GridListItem
      textValue={effectiveTextValue}
      className={styles.gridListItem}
      data-category={category}
      data-element={element ?? undefined}
      data-compound={compound ?? undefined}
      data-first-of-category={isFirstOfNewCategory ? "true" : "false"}
      style={accentColor ? { '--el-accent-color': accentColor } as React.CSSProperties : undefined}
      {...props}
    >
      {() => (
        <>
          <Button slot="drag" className={styles.gridListItemHeaderDrag}>
            <i className="material-symbols-outlined">reorder</i>
          </Button>

          {accordionContent ? (
            <Disclosure className={styles.disclosure}>
              {({ isExpanded }) => (
                <>
                  <div className={styles.gridListItemHeader}>
                    <LayerVisibilityCheckbox isSelected={isVisible} onChange={toggleVisible} />

                    {badge}

                    {titleBlock}

                    <Heading>
                      <Button
                        slot="trigger"
                        className={styles.gridListItemHeaderAccordionHeader}
                      >
                        <i className={`${styles.gridListItemHeaderAccordionHeaderIcon} material-symbols-outlined`}>
                          {isExpanded ? 'arrow_drop_up' : 'arrow_drop_down'}
                        </i>
                        <span className={styles.gridListItemHeaderAccordionHeaderText}>
                          {isExpanded ? 'Hide' : 'Show'}
                        </span>
                      </Button>
                    </Heading>

                    <div className={styles.gridListItemHeaderRemoveLayerWrapper}>
                      <RemoveItemButton onPress={onRemove} />
                    </div>
                  </div>

                  <AccordionPanel isExpanded={isExpanded}>{accordionContent}</AccordionPanel>
                </>
              )}
            </Disclosure>
          ) : (
            <div className={styles.gridListItemHeader}>
              <LayerVisibilityCheckbox isSelected={isVisible} onChange={toggleVisible} />

              {badge}

              {titleBlock}

              <div className={styles.gridListItemHeaderRemoveLayerWrapper}>
                <RemoveItemButton onPress={onRemove} />
              </div>
            </div>
          )}
        </>
      )}
    </GridListItem>
  );
}