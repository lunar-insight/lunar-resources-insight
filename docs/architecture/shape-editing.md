# Shape editing

## Scope

How a saved line, polygon or circle is changed with the mouse on the globe: the edit mode, what a press does in it and outside it, and how a change is saved. Excludes the drawing of new shapes, saved points, which move with a drag at any time (see `globe-menu-and-point-drop.md`), and the statistics computed again after a change (see `feature-inspector.md`).

## Structure

```
 "Edit shape" in a Features list row
   v
 FeaturesContext: editedFeatureId, one feature at a time
   |  cleared by Escape, another tool, the window closing,
   |  or the feature being hidden or removed
   v
 FeaturesSection --> FeatureDrawingService.editFeature
   |                   presses and moves on the globe
   +--> LineVertexEditingService: a line's vertices
   +--> ShapeMoveService: a polygon or a circle
          |  GroundLine replaces the shape during a drag
          v
        saved on release --> FeaturesContext --> Inspector
```

## Design rationale

A zoomed-in shape can fill the view, and there is no undo. A press on a shape therefore belongs to the camera unless that shape is in edit mode. In this mode, only the edited feature reacts, and a press anywhere else still turns the globe.

A filled shape on the ground takes seconds to build at each change of geometry, so a drag moves an outline draped on the terrain, which is quick to build, and the shape is rebuilt once, on release. The previews of a line or a polygon being drawn use the same draped line.

## Components

### Edit mode

`FeaturesContext` holds the edited feature. Editing excludes drawing and measuring, which need the same clicks: starting one ends the other. Closing the Features window ends it too, since only the window shows which shape is edited. An Escape that closes a popup or a menu, or that belongs to a text field, keeps the mode on. When editing stops during a drag, the drag is undone.

### Presses and drags

A drag starts once the cursor has moved past Cesium's click tolerance, and a press that stays below it saves nothing. The camera's inputs are off from the press to the release.

`ShapeMoveService` looks for the edited shape among everything under the cursor, so a circle covered by a polygon can still be moved.

A shape moves with the shortest rotation around the globe's center that takes the grabbed point to the cursor. Its edges and angles stay the same at any distance and near the poles. Its orientation follows the great circle of the move, not north: a long move away from the equator turns it relative to north, and a move across a pole turns its north side to the south. The rotation is computed from the start of the drag, so the path between the start and the end does not count.

`LineVertexEditingService` shows a marker on each vertex of the edited line. A drag from a marker moves the vertex, a drag from a segment adds one, and a right click on a marker deletes it. The globe menu leaves that right click to the service.

## Configuration reference

| Concern | File |
|---|---|
| Edit mode state | `src/utils/context/FeaturesContext.tsx` |
| Movement that starts a drag | `src/services/drawing/DrawingUtils.ts` |
| Distances that catch a vertex or a segment | `src/services/LineVertexEditingService.ts` |
| Rotation that moves a shape | `src/utils/globeRotation.ts` |
| Pace of the cursor's shape check | `src/services/FeatureDrawingService.ts` |
| Look of the outline | `src/services/drawing/GroundLine.ts` |
