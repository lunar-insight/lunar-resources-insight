# Maps of an entry

## Scope

How Layer Management holds the several maps of one element, compound or
mineral: the state of an entry, how the globe draws it, the row and its list of
maps, the shared colors, and the order of the maps. Covers the menus, the
Inspector and the scanners where they open or read an entry. Excludes the tile
requests themselves (see `tile-and-point-serving.md`) and the values under the
cursor.

## Words

| Word | Meaning |
|---|---|
| Entry | The maps of one category sharing one `element`, `compound` or `mineral`. Any other layer is an entry of its own. |
| Map | One layer of an entry, such as Kaguya GRS for thorium. |
| Ticked | The checkbox of a map is on. |
| Visible | The eye of an entry is on. |
| Drawn | A ticked map of a visible entry. |

The id of an entry is `<category>:<resource>`, such as `chemical:thorium`,
`compound:feo` or `mineral:olivine`. A layer outside those categories keeps its
own id as the id of its entry.

## Structure

```
 menus, Inspector, Layer Management
            |
            v
 LayerContext (provider)
   stateRef: LayerState      <---- layerState.ts (pure functions)
   apply(next): globe update, opacity listeners
   change(next): apply + React state
            |
            +---------------------------+
            v                           v
 GlobeLayers                       Sidebar: one row per entry
   reads drawingOf(layer)            EntryMaps
   every map of a listed entry         MapList (lines, order, "Hidden")
   is on the globe, shown              MapOpacityButton, MapInfoButton
   when drawn                        EntryColors (unit, ramp, range, filter, lock)
```

## Design rationale

Every map of an entry stays listed, ticked or not, and a line keeps its height
whatever its state, so the next click is always where it was. The colors belong
to the entry, so that one color means one value across its maps, and the range
spans every map of the unit, ticked or not, so that ticking a map never changes
the colors. Each unit has its own range, since a count rate and an abundance
cannot share one scale.

`GlobeLayers` keeps no visibility, opacity or color of its own. It reads them
from the state at each draw, so a change made while a map loads shows when the
load ends.

## Components

### State

`src/utils/layerState.ts` holds `LayerState` and the functions that change it.
Each returns a new state, or the same object when nothing changes.

| Field | Holds |
|---|---|
| `layers` | Every map of the listed entries, the top one on the globe first. The maps of an entry are side by side. |
| `ticked` | Ticked maps. |
| `visibleEntries` | Entries whose eye is on. |
| `opacities` | By map, from 0 to 1. A map absent here is opaque. |
| `styles` | `EntryStyle` by entry: colormap, ranges by unit, filter, lock. |

- `addEntry` puts an entry on top of the list with all its maps, the given ones
  ticked. `removeEntry` takes away its maps, ticks, opacities and colors.
- `tickLayer` ticks or unticks a map. Ticking a map of a hidden entry turns its
  eye on. `tickOnlyLayer` ticks one map and unticks the others of its entry.
- `showEntries` sets the eyes and keeps every tick. Show All and Hide All use it.
- `orderLayers` orders the list and keeps the maps of an entry together. The
  maps of a mineral keep their default order (`hasFixedOrder`).
  `orderMaps` and `moveMap` order the maps of one entry in the places they hold.
- `setRange` and `clearRange` set or drop the range of one unit. `layerStyle`
  gives the range set for the unit of a map, or the shared range, with
  `rangeSet` telling which.
- `mapDisplay` gives what the globe draws: the colors span the shared range when
  the gradient is locked, and the filter keeps the values inside the range.

### Ranges

| Function | Range |
|---|---|
| `sharedRange` | Lowest min to highest max of the maps of the entry with the unit of the layer, ticked or not, from the file each map shows. 0 to 100 while none has statistics. |
| `loadedSharedRange` | The same, or undefined while none has statistics. |
| `tickedRange` | The same over the ticked maps only. "Fit to visible maps" sets it. |

The unit of a map is `mapUnit` in `layerEntries.ts`: "count rate" for a count
rate map, otherwise `displayUnit`, which reads `wt% FeO` and `wt%` as one unit.

### Provider

`src/utils/context/LayerContext.tsx` keeps the state in a ref and in React state.
`apply` updates the ref, redraws the globe and calls the opacity listeners;
`change` also sets the React state.

- An opacity change goes through `apply` alone, so a slider step renders only
  the readers of `useLayerOpacity`, not every reader of the context. The first
  change of an entry the Inspector added goes through `change`, since it ends
  the Inspector's hold on the entry.
- `addEntry(entryId)` opens an entry on `mapsTickedAtOpening` and loads every
  map of the entry on the globe. `addLayer(layer)` ticks one map, and adds its
  entry with that map alone ticked when the entry is not listed.
- `removeEntry(entryId)` removes the maps from the globe and drops their
  versions: the file each map shows, for the statistics and the point values,
  goes back to its default. `removeLayer(layer)` removes the
  layer's entry.
- `orderMaps` and `moveMap` reorder the globe after the state. A reorder takes
  every listed map off the globe and adds it back, which reloads their tiles.

### Globe

`src/services/GlobeLayers.ts` puts each map on the globe once, with `show` false
while it is not drawn. `update` applies the state to every map, and only a map
whose colors changed gets new tiles. A change of version keeps the old file on
the globe until the statistics of the new one are loaded, since the shared range
depends on them.

### Row and list

`Sidebar.tsx` builds one row per entry, each with the panel `EntryMaps`. The
second line of a row with several maps reads "2 of 4 maps · Kaguya GRS, LP GRS".
A row with one map has the name of its entry alone (`entryName`: "Titanium",
"Radon"); the map is named on its line, with its role icon.

An entry with one map shows it as a single line, with no checkbox, handle,
"Only", header or "Fit to visible maps". The eye of the row shows and hides it,
and ticks it when the Inspector unticked it. A second map in the configuration
adds these controls and moves nothing else. A layer that is not an element,
compound or mineral (derived index, geographical layer) is an entry of one map.
The basemap is never listed: `CesiumComponent` draws it under every layer.

| Component (`src/components/layout/EntryMaps/`) | Holds |
|---|---|
| `EntryMaps` | Panel of an entry: `MapList`, the low and high meaning of a derived index (`DERIVED_INDEX_BY_LAYER_ID`), then `EntryColors`. |
| `MapList` | Header, "Reset order" while the order differs from `mapsOfEntry`, and an inner `GridList` of lines. A line has `data-map` (layer id) and `data-ticked`. With one map: the line alone. |
| `MapOpacityButton` | % button of a ticked map. Its popover holds the opacity slider and, for a map with several versions, the version buttons. |
| `MapInfoButton` | Facts of the STAC record, its quality note and a link to it. |
| `EntryColors` | Unit buttons when the entry has several units, ramp, range, "Fit to visible maps" (several maps only), "Full range", filter and lock. Inert while no map is ticked. |

The name of a map is `mapName`: `mapLabel`, `datasetLabel` or `displayName`,
with the region added for minerals, whose polar maps share a label. The details
under it come from `mapDetails` in `src/utils/mapLines.ts`: the resolution
(`lri:resolution_km`), then the region and the mission.

### "Hidden"

`hiddenUnder` in `mapLines.ts` marks a drawn map hidden under a map above it in
its entry. The map above hides it when it is drawn at full opacity, has a value
over at least 99.9% of its bounds (`validPercent` of the tiler's statistics),
and its bounds contain those of the map under it. With the range filter on,
nothing is hidden, since the filter makes holes.

### Order and keyboard

A map moves with its handle, by mouse or keyboard, inside its list only. Touch
is not supported. Minerals have no handle: each of their maps covers its own
region. The row of an
entry moves the whole entry. While a row is dragged, the inner lists take no
pointer events, so a row can be dropped over an open list
(`GridListLayerComponent.module.scss`).

The outer list takes the arrow keys before the controls inside a row.
`handleNestedKeys` in `GridListLayerComponent.tsx`, a capture handler around the
outer list, runs first:

| Focus | Up and Down |
|---|---|
| Range slider | Change the slider. |
| Handle of a map | Move the map, then focus the handle again. |
| Elsewhere on a line | Focus the line above or below. Up on the first line focuses the row of the entry, Down on the last the next row. |

### Menus, Inspector and scanners

- The periodic table, the compound menu and the mineral menu call `addEntry` and
  `removeEntry` with `entryOfLayer`. Rocks and derived indices call `addLayer`.
- The Inspector's "Show on the map" calls `toggleLayerVisibility`, then
  `reorderLayers` with the map first: the map is ticked and goes to the top of
  its entry, except in a mineral, and the entry to the top of the list. An entry it added is removed
  by a second press until the user changes it.
- The scanner windows read the ticked maps of each entry, whether its eye is on
  or off.
- A scanner bar reads the dataset picked in its list, or the first map with a
  value at the cursor. The list keeps the order of `mapsOfEntry`, whatever the
  order in Layer Management. A pick is ignored while its map is not ticked, and
  applies again once it is. Each bar keeps its place in the order of Layer
  Management, with or without a value.
- The symbol of a bar with several ticked maps is the button that opens the list.
  The chart gives the place of every symbol, so a button appears or leaves
  without a redraw.
- A change of the ticked maps applies to a scanner at once, also while the scan is
  paused. A map ticked since the last reading shows "…" until the next one. A
  window whose maps are all unticked says so.

## Configuration reference

Fields of a layer in `src/layersConfig.ts` used by entries:

| Field | Use |
|---|---|
| `element`, `compound`, `mineral` | Entry of the layer, with `category`. |
| `mapLabel` | Name in the list of maps, when `datasetLabel` is too long or does not say what the map shows. |
| `region` | Part of the Moon the map covers, when it is not the whole Moon. |
| `tickedAtOpening` | Ticked when the entry opens. An entry with no such map opens on its first map in the config. |

The config lists the map at the bottom of the globe first. `mapsOfEntry` gives
the default order, the top map first, which is the config order reversed.
