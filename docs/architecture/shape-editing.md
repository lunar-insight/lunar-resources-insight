# Shape editing

## Scope

How a saved line, polygon or circle is changed with the mouse on the globe, or a circle from its row in the Features list: the edit mode, what a press does in it and outside it, and how a change is saved. Excludes the drawing of new shapes, saved points, which move with a drag at any time (see `globe-menu-and-point-drop.md`), and the statistics computed again after a change (see `feature-inspector.md`).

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
   +--> VertexEditingService: the vertices of a line or a polygon
   +--> CircleRadiusService: the radius of a circle
   +--> ShapeMoveService: a polygon or a circle, as a whole
          |  GroundLine replaces the shape during a drag
          v
        saved on release --> FeaturesContext --> Inspector, once edit mode ends
```

## Design rationale

A zoomed-in shape can fill the view, and there is no undo. A press on a shape therefore belongs to the camera unless that shape is in edit mode. In this mode, only the edited feature reacts, and a press anywhere else still turns the globe.

A filled shape on the ground takes seconds to build at each change of geometry, so a drag moves an outline draped on the terrain, which is quick to build, and the shape is rebuilt once, on release. The previews of a line or a polygon being drawn use the same draped line.

## Components

### Edit mode

`FeaturesContext` holds the edited feature. Editing excludes drawing and measuring, which need the same clicks: starting one ends the other. Closing the Features window ends it too, since only the window shows which shape is edited. An Escape that closes a popup or a menu, or that belongs to a text field, keeps the mode on. When editing stops during a drag, the drag is undone.

Each release saves the shape, and its statistics are computed again once, when the mode ends. Until then the Inspector keeps the old values, marked as out of date (see `feature-inspector.md`).

### Presses and drags

A drag starts once the cursor has moved past Cesium's click tolerance, and a press that stays below it saves nothing. The camera's inputs are off from the press to the release.

A press on a polygon goes to `VertexEditingService` first. When no vertex or edge is within reach, it goes to `ShapeMoveService`, so a drag from the inside moves the polygon. The vertex markers follow it. From the inside, an edge is caught only when the opposite one is over 3 times further, and the reach of the vertices shrinks inside a tiny or thin polygon, so there is always a middle to move it from.

A press on a circle goes to `CircleRadiusService` first, which takes the ones on the rim, then to `ShapeMoveService`.

`ShapeMoveService` finds from the geometry of the edited shape whether the cursor is on it. The label moves it too. A circle covered by a polygon can still be moved, and so can a new shape whose fill Cesium has not built yet. The stand-in for that fill (see `src/services/drawing/showUntilBuilt.ts`) is hidden during a drag and drawn again at the new place.

A shape moves with the shortest rotation around the globe's center that takes the grabbed point to the cursor. Its edges and angles stay the same at any distance and near the poles. Its orientation follows the great circle of the move, not north: a long move away from the equator turns it relative to north, and a move across a pole turns its north side to the south. The rotation is computed from the start of the drag, so the path between the start and the end does not count.

`VertexEditingService` shows a marker on each vertex of the edited line or polygon. A drag from a marker moves the vertex, a drag from an edge adds one, and a right click on a marker deletes it. The globe menu leaves that right click to the service.

A line keeps at least 2 vertices and a polygon 3. A change that leaves a polygon without an area is not saved, since Cesium stops rendering the globe on such a polygon.

The distance from the cursor to a vertex or an edge is measured on screen, in pixels. The shapes are drawn on the terrain, and their vertices are not all stored at its height, so the service takes the height of the ground under the cursor for all of them. The result is exact where the cursor is on the shape, which is where it counts, and costs one terrain lookup for each move of the mouse. What is behind the globe is left out, although its markers show through. A marker just past the horizon can still be used, since it is seen. The rim of a circle is found in the same way.

### Radius and center of a circle

A drag from any point of the rim changes the radius: the rim follows the cursor, and the center stays. `CircleRadiusService` shows a handle on the rim under the cursor, and the diameter above it during the drag. `ShapeMoveService` shows a marker on the center, which moves the circle as its inside does.

The middle of a small circle stays free for the move. From the inside, the rim is caught only when the opposite one is over 3 times further, and the center marker goes before the rim of a circle that it covers. From the outside, the rim is caught at any size.

The row of the circle in the Features list has a field for an exact diameter while the circle is edited. It saves on Enter or when it loses the focus. A text that is not a diameter is dropped.

A saved radius is from 1 mm to 1,000 km, in the drag and in the field. Cesium stops rendering the globe on a radius of 0. It renders any large one, but fills it with triangles too wide to follow the ground: holes appear from 1,400 km over the highlands, and grow with the radius until nothing is filled. Three-point circles have the same limit when drawn. The other two types have none, and get it at the first change of their radius.

An edited circle is a center and a radius. The points that a two-point or a three-point circle was drawn from are removed at its first change, a move included, since a new radius leaves them off the rim.

## Configuration reference

| Concern | File |
|---|---|
| Edit mode state | `src/utils/context/FeaturesContext.tsx` |
| Movement that starts a drag | `src/services/drawing/DrawingUtils.ts` |
| Distance that catches a vertex | `src/services/drawing/shapeMarkers.ts` |
| Distance that catches an edge or a rim, and free middle of a shape | `src/services/drawing/screenPlaces.ts` |
| Limits of the radius of a circle | `src/services/drawing/DrawingUtils.ts` |
| Rotation that moves a shape | `src/utils/globeRotation.ts` |
| Look of the outline | `src/services/drawing/GroundLine.ts` |
