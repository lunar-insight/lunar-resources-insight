import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import path from 'path'
import fs from 'node:fs'

const cesiumSource = 'node_modules/cesium/Build/Cesium'
const cesiumBaseUrl = 'cesiumStatic'

export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    {
      name: 'cesium-static-dev',
      apply: 'serve',
      configureServer(server) {
        const mimeTypes: Record<string, string> = {
          '.js': 'application/javascript',
          '.json': 'application/json',
          '.css': 'text/css',
          '.png': 'image/png',
          '.jpg': 'image/jpeg',
          '.svg': 'image/svg+xml',
          '.woff': 'font/woff',
          '.woff2': 'font/woff2',
          '.glb': 'model/gltf-binary',
          '.gltf': 'model/gltf+json',
        }
        server.middlewares.use(`/${cesiumBaseUrl}`, (req, res, next) => {
          const filePath = path.resolve(__dirname, cesiumSource, (req.url ?? '/').replace(/^\//, ''))
          fs.stat(filePath, (err, stat) => {
            if (err || !stat.isFile()) return next()
            const ext = path.extname(filePath).toLowerCase()
            res.setHeader('Content-Type', mimeTypes[ext] ?? 'application/octet-stream')
            res.setHeader('Cache-Control', 'public, max-age=86400')
            res.setHeader('Content-Length', stat.size)
            fs.createReadStream(filePath).pipe(res)
          })
        })
      },
    },
    {
      name: 'cesium-build-copy',
      apply: 'build',
      closeBundle() {
        for (const dir of ['ThirdParty', 'Workers', 'Assets', 'Widgets']) {
          fs.cpSync(
            path.resolve(__dirname, cesiumSource, dir),
            path.resolve(__dirname, 'dist', cesiumBaseUrl, dir),
            { recursive: true }
          )
        }
      },
    },
  ],
  define: {
    CESIUM_BASE_URL: JSON.stringify(`/${cesiumBaseUrl}`),
  },
  resolve: {
    alias: {
      '@':                 path.resolve(__dirname, 'src'),
      'assets':            path.resolve(__dirname, 'src/assets'),
      'components':        path.resolve(__dirname, 'src/components'),
      'utils':             path.resolve(__dirname, 'src/utils'),
      'types':             path.resolve(__dirname, 'src/types'),
      'hooks':             path.resolve(__dirname, 'src/hooks'),
      'services':          path.resolve(__dirname, 'src/services'),
      'pages':             path.resolve(__dirname, 'src/pages'),
      'fonts':             path.resolve(__dirname, 'src/fonts'),
      'geoConfigExporter': path.resolve(__dirname, 'src/geoConfigExporter.ts'),
      'constants':         path.resolve(__dirname, 'src/constants'),
    },
  },
  optimizeDeps: {
    include: ['cesium', 'react', 'react-dom', 'react-dom/client', 'd3'],
  },
  build: {
    sourcemap: true,
  },
  css: {
    modules: {
      generateScopedName: mode === 'production'
        ? '[hash:base64:5]'
        : '[name]__[local]--[hash:base64:5]',
    },
  },
  server: {
    host: '127.0.0.1',
    open: true,
    // Polling detects saved files on the Windows bind mounts. At the default
    // intervals (100 ms, 300 ms for binary files) it delays Vite's own file reads,
    // and large images such as the skybox take over a minute to load.
    watch: {
      usePolling: true,
      interval: 1000,
      binaryInterval: 3000,
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    // App tests only; scripts/tests runs with node --test.
    include: ['src/**/*.{test,spec}.?(c|m)[jt]s?(x)'],
    setupFiles: ['./src/setupTests.ts'],
    // Each run starts in a new container, so a module cache on disk is never reused.
    fsModuleCache: false,
    // Runs with --coverage. The test container is read-only apart from /tmp, so
    // the report prints to the terminal.
    coverage: {
      provider: 'v8',
      reportsDirectory: '/tmp/coverage',
      reporter: ['text'],
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/**/*.{test,spec}.?(c|m)[jt]s?(x)', 'src/**/*TestUtils.{ts,tsx}', 'src/setupTests.ts', 'src/scratch/**', 'src/**/*.d.ts'],
      // These files stay fully covered, file by file.
      thresholds: {
        'src/services/inspector/featureGeometry.ts': { 100: true },
        'src/services/inspector/inspectorRequests.ts': { 100: true },
        'src/services/inspector/inspectorStatistics.ts': { 100: true },
        'src/services/inspector/InspectorStore.ts': { 100: true },
        'src/services/inspector/inspectorCsv.ts': { 100: true },
        'src/services/inspector/showOnMap.ts': { 100: true },
        'src/services/inspector/pictureGeometry.ts': { 100: true },
        'src/services/inspector/pictureValues.ts': { 100: true },
        'src/services/inspector/PictureStore.ts': { 100: true },
        'src/services/inspector/RequestQueue.ts': { 100: true },
        'src/components/inspector/ShowOnMap/**': { 100: true },
        'src/components/inspector/MiniViewer/**': { 100: true },
        'src/components/inspector/InspectorWindow/**': { 100: true },
        'src/components/inspector/ComparisonView/**': { 100: true },
        'src/components/inspector/OutdatedMark/**': { 100: true },
        'src/utils/layerEntries.ts': { 100: true },
        'src/utils/layerState.ts': { 100: true },
        'src/utils/context/LayerContext.tsx': { 100: true },
        'src/services/GlobeLayers.ts': { 100: true },
        'src/components/viewer/CompassWidget/CompassWidget.tsx': { 100: true },
        'src/components/viewer/CesiumComponent/skyBox.ts': { 100: true },
        'src/utils/requestRenders.ts': { 100: true },
        'src/services/pointGrids.ts': { 100: true },
        'src/services/PointValueService.ts': { 100: true },
        'src/services/TerrainService.ts': { 100: true },
        'src/utils/layerSymbols.ts': { 100: true },
        'src/components/navigation/ChemistrySection/ChemistrySection.tsx': { 100: true },
        'src/components/viewer/ResourceBarsVisualizer/ResourceBarsVisualizer.tsx': { 100: true },
        'src/components/viewer/DerivedIndexVisualizer/DerivedIndexVisualizer.tsx': { 100: true },
        'src/components/layout/Slider/**': { 100: true },
        'src/components/layout/Checkbox/RangeFilterCheckbox/**': { 100: true },
        'src/components/layout/Checkbox/GradientLockCheckbox/**': { 100: true },
        'src/components/layout/EntryMaps/**': { 100: true },
        'src/components/layout/Sidebar/Sidebar.tsx': { 100: true },
        'src/components/ui/VariantSelector/VariantSelector.tsx': { 100: true },
        'src/components/ui/ElementDatasetPicker/**': { 100: true },
        'src/components/navigation/submenu/Compound/Compound.tsx': { 100: true },
        'src/components/navigation/MineralsSection/MineralsSection.tsx': { 100: true },
        'src/components/navigation/MineralsSection/MineralGrid.tsx': { 100: true },
        'src/components/navigation/MineralsSection/RockGrid.tsx': { 100: true },
        'src/components/navigation/submenu/DerivedIndices/DerivedIndices.tsx': { 100: true },
        'src/utils/mapLines.ts': { 100: true },
        'src/hooks/useStacItems.ts': { 100: true },
        'src/services/VertexEditingService.ts': { 100: true },
        'src/services/ShapeMoveService.ts': { 100: true },
        'src/services/CircleRadiusService.ts': { 100: true },
        'src/services/drawing/screenPlaces.ts': { 100: true },
        'src/services/drawing/shapeMarkers.ts': { 100: true },
        'src/utils/globeCircle.ts': { 100: true },
        'src/services/drawing/shapeVertices.ts': { 100: true },
        'src/services/drawing/labelPosition.ts': { 100: true },
        'src/utils/greatCircleArc.ts': { 100: true },
        'src/utils/edgeCrossing.ts': { 100: true },
        'src/utils/globeHorizon.ts': { 100: true },
        'src/services/drawing/GroundLine.ts': { 100: true },
        'src/services/drawing/PointDrawingService.ts': { 100: true },
        'src/services/drawing/PathDrawingService.ts': { 100: true },
        'src/services/drawing/LineDrawingService.ts': { 100: true },
        'src/services/drawing/PolygonDrawingService.ts': { 100: true },
        'src/services/drawing/LineMaterial.ts': { 100: true },
        'src/services/drawing/showUntilBuilt.ts': { 100: true },
        'src/services/drawing/keepDrawingShadersCompiled.ts': { 100: true },
        'src/components/viewer/groundDisc.ts': { 100: true },
        'src/utils/lunarTerrainBounds.ts': { 100: true },
        'src/utils/globeRotation.ts': { 100: true },
        'src/utils/featureUtils.ts': { 100: true },
        'src/services/drawing/DrawingUtils.ts': { 100: true },
        'src/utils/context/ToastContext.tsx': { 100: true },
        'src/components/navigation/FeaturesSection/FeaturesSection.tsx': { 100: true },
        'src/components/navigation/FeaturesSection/components/FeatureEditButton.tsx': { 100: true },
        'src/components/navigation/FeaturesSection/components/FeaturesList.tsx': { 100: true },
        'src/components/navigation/FeaturesSection/components/CircleDiameterField.tsx': { 100: true },
      },
    },
    // The Inspector window tests take about 2 s alone and over 5 s (the default)
    // in a full parallel run on a loaded machine; the prod build runs the suite.
    testTimeout: 20000,
    // Test values, independent of .env.
    env: {
      VITE_SERVER_URL: '',
      VITE_WORKSPACE_PATH: '/data',
      VITE_TERRAIN_URL: '/terrain',
    },
  },
}))