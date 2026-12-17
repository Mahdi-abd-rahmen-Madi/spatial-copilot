import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import Map from '@arcgis/core/Map';
import Basemap from '@arcgis/core/Basemap';
import TileLayer from '@arcgis/core/layers/TileLayer';
import OpenStreetMapLayer from '@arcgis/core/layers/OpenStreetMapLayer';
import FeatureLayer from '@arcgis/core/layers/FeatureLayer';
import GraphicsLayer from '@arcgis/core/layers/GraphicsLayer';
import FeatureReductionCluster from '@arcgis/core/layers/support/FeatureReductionCluster';
import LabelClass from '@arcgis/core/layers/support/LabelClass';
import MapView from '@arcgis/core/views/MapView';
import Graphic from '@arcgis/core/Graphic';
import Point from '@arcgis/core/geometry/Point';
import Circle from '@arcgis/core/geometry/Circle';
import * as reactiveUtils from '@arcgis/core/core/reactiveUtils';
import SimpleRenderer from '@arcgis/core/renderers/SimpleRenderer';
import SimpleMarkerSymbol from '@arcgis/core/symbols/SimpleMarkerSymbol';
import SimpleFillSymbol from '@arcgis/core/symbols/SimpleFillSymbol';
import TextSymbol from '@arcgis/core/symbols/TextSymbol';
import { BASEMAP_OPTIONS, DEFAULT_CENTER, DEFAULT_ZOOM, LAYER_CONFIGS } from '../config/layers';
import type {
  BasemapId,
  FieldValueType,
  LayerFieldSchema,
  LayerId,
  LayerRuntimeState,
  QueriedFeature,
  SelectedPoint,
  SpatialBufferResult,
  TargetLayerId,
} from '../types/gis';

export interface ArcGISMapHandle {
  applyLayerFilter: (
    layerId: LayerId,
    whereClause: string,
    zoomToResults?: boolean
  ) => Promise<{ matchedCount: number | null; summary: string }>;
  runSpatialBufferQuery: (
    lat: number,
    lon: number,
    radiusMeters: number,
    targetLayerId?: TargetLayerId
  ) => Promise<SpatialBufferResult>;
  clearSpatialBuffer: () => void;
  focusPoint: (lat: number, lon: number, zoom?: number) => void;
  resetExtent: () => void;
  zoomToLayerExtent: (layerId: LayerId) => Promise<void>;
  inspectFeature: (feature: QueriedFeature) => void;
}

interface ArcGISMapViewerProps {
  layers: LayerRuntimeState[];
  selectedPoint: SelectedPoint;
  bufferResult: SpatialBufferResult | null;
  basemapId: BasemapId;
  clusteringEnabled: boolean;
  onSelectPoint: (point: SelectedPoint) => void;
  onUpdateLayerMeta: (
    layerId: LayerId,
    patch: Partial<Pick<LayerRuntimeState, 'featureCount' | 'viewportCount' | 'status' | 'errorMessage'>>
  ) => void;
  onLayerFieldsLoaded?: (layerId: LayerId, schema: LayerFieldSchema) => void;
  onMapReadyChange?: (ready: boolean) => void;
  onClearBuffer: () => void;
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function createBasemap(basemapId: BasemapId): Basemap {
  const option = BASEMAP_OPTIONS.find((b) => b.id === basemapId) ?? BASEMAP_OPTIONS[0];
  if (option.baseUrl) {
    return new Basemap({
      title: option.snapshotName,
      baseLayers: [new TileLayer({ url: option.baseUrl })],
      referenceLayers: option.referenceUrl ? [new TileLayer({ url: option.referenceUrl })] : [],
    });
  }
  return new Basemap({
    title: 'OpenStreetMap',
    baseLayers: [new OpenStreetMapLayer()],
  });
}

function createClusterReduction(color: string, title: string): FeatureReductionCluster {
  return new FeatureReductionCluster({
    clusterRadius: '54px',
    clusterMinSize: '22px',
    clusterMaxSize: '36px',
    maxScale: 36000,
    symbol: new SimpleMarkerSymbol({
      style: 'circle',
      color,
      outline: { color: '#ffffff', width: 1.5 },
    }),
    labelingInfo: [
      new LabelClass({
        deconflictionStrategy: 'none',
        labelExpressionInfo: {
          expression: "Text($feature.cluster_count, '#,###')",
        },
        symbol: new TextSymbol({
          color: '#ffffff',
          font: {
            weight: 'bold',
            family: 'sans-serif',
            size: '10px',
          },
        }),
        labelPlacement: 'center-center',
      }),
    ],
    popupTemplate: {
      title: `${title} Cluster`,
      content: 'This cluster summarizes <b>{cluster_count}</b> facilities. Zoom in to inspect individual locations.',
    },
  });
}

function mapEsriFieldType(esriType: string): FieldValueType {
  if (esriType === 'oid') return 'oid';
  if (esriType === 'string') return 'string';
  if (esriType === 'date') return 'date';
  if (esriType === 'integer' || esriType === 'small-integer' || esriType === 'double' || esriType === 'single') {
    return 'number';
  }
  return 'other';
}

export const ArcGISMapViewer = forwardRef<ArcGISMapHandle, ArcGISMapViewerProps>(function ArcGISMapViewer(
  {
    layers,
    selectedPoint,
    bufferResult,
    basemapId,
    clusteringEnabled,
    onSelectPoint,
    onUpdateLayerMeta,
    onLayerFieldsLoaded,
    onMapReadyChange,
    onClearBuffer,
  },
  ref
) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<Map | null>(null);
  const viewRef = useRef<MapView | null>(null);
  const featureLayersRef = useRef<Record<LayerId, FeatureLayer> | null>(null);
  const graphicsLayerRef = useRef<GraphicsLayer | null>(null);
  const clusterConfigsRef = useRef<Record<LayerId, FeatureReductionCluster> | null>(null);

  const onSelectPointRef = useRef(onSelectPoint);
  const onLayerFieldsLoadedRef = useRef(onLayerFieldsLoaded);
  const layersRef = useRef(layers);

  useEffect(() => {
    onSelectPointRef.current = onSelectPoint;
    onLayerFieldsLoadedRef.current = onLayerFieldsLoaded;
    layersRef.current = layers;
  }, [onSelectPoint, onLayerFieldsLoaded, layers]);

  const [mapReady, setMapReady] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(true);
  const [pointerCoords, setPointerCoords] = useState<{ lat: number; lon: number } | null>(null);
  const [mapScale, setMapScale] = useState<number | null>(null);

  const renderAnchorGraphic = useCallback((point: SelectedPoint) => {
    const gLayer = graphicsLayerRef.current;
    if (!gLayer) return;

    const existing = gLayer.graphics.filter((g) => g.attributes?.kind === 'anchor').toArray();
    gLayer.removeMany(existing);

    const geom = new Point({ longitude: point.lon, latitude: point.lat });

    gLayer.addMany([
      new Graphic({
        geometry: geom,
        symbol: new SimpleMarkerSymbol({
          style: 'circle',
          size: 22,
          color: [0, 94, 149, 0.14],
          outline: { color: '#005e95', width: 2 },
        }),
        attributes: { kind: 'anchor', label: point.label },
      }),
      new Graphic({
        geometry: geom,
        symbol: new SimpleMarkerSymbol({
          style: 'circle',
          size: 7,
          color: '#005e95',
          outline: { color: '#ffffff', width: 2 },
        }),
        attributes: { kind: 'anchor', label: point.label },
      }),
    ]);
  }, []);

  const refreshLayerCount = useCallback(
    async (layerId: LayerId, layer: FeatureLayer, whereClause?: string) => {
      onUpdateLayerMeta(layerId, { status: 'loading', errorMessage: undefined });
      try {
        const expr = whereClause ?? (layer.definitionExpression || '1=1');
        const count = await withTimeout(
          layer.queryFeatureCount({ where: expr }),
          10_000,
          `Feature count for ${layerId}`
        );
        const view = viewRef.current;
        let viewportCount: number | null = null;
        if (view?.extent) {
          try {
            viewportCount = await withTimeout(
              layer.queryFeatureCount({ where: expr, geometry: view.extent }),
              8_000,
              `Viewport count for ${layerId}`
            );
          } catch {
            viewportCount = null;
          }
        }
        onUpdateLayerMeta(layerId, { featureCount: count, viewportCount, status: 'ready' });
        return count;
      } catch (err) {
        onUpdateLayerMeta(layerId, {
          status: 'error',
          errorMessage: err instanceof Error ? err.message : 'Unable to query feature count',
        });
        return null;
      }
    },
    [onUpdateLayerMeta]
  );

  const refreshViewportCounts = useCallback(async () => {
    const view = viewRef.current;
    const flMap = featureLayersRef.current;
    if (!view?.extent || !flMap) return;

    for (const layerState of layersRef.current) {
      if (!layerState.visible) continue;
      const fl = flMap[layerState.id];
      if (!fl) continue;
      try {
        const vpCount = await withTimeout(
          fl.queryFeatureCount({
            where: fl.definitionExpression || '1=1',
            geometry: view.extent,
          }),
          8_000,
          `Viewport count for ${layerState.id}`
        );
        onUpdateLayerMeta(layerState.id, { viewportCount: vpCount });
      } catch {
        // Keep previous viewport count on transient failure.
      }
    }
  }, [onUpdateLayerMeta]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let destroyed = false;
    let viewportDebounce: ReturnType<typeof setTimeout> | null = null;
    let lastPointerMove = 0;

    const basemap = createBasemap(basemapId);

    const layerMap = {} as Record<LayerId, FeatureLayer>;
    const clustersMap = {} as Record<LayerId, FeatureReductionCluster>;

    const featureLayers: FeatureLayer[] = LAYER_CONFIGS.map((cfg) => {
      const clusterCfg = createClusterReduction(cfg.color, cfg.shortTitle);
      clustersMap[cfg.id] = clusterCfg;

      const fl = new FeatureLayer({
        id: cfg.id,
        title: cfg.title,
        url: cfg.url,
        visible: cfg.defaultVisible,
        definitionExpression: '1=1',
        outFields: ['OBJECTID', 'NAME', 'ADDRESS', 'CITY', 'STATE', 'ZIPCODE', 'FCODE'],
        featureReduction: clusteringEnabled ? clusterCfg : undefined,
        renderer: new SimpleRenderer({
          symbol: new SimpleMarkerSymbol({
            style: cfg.markerStyle,
            size: 8.5,
            color: cfg.color,
            outline: {
              color: '#ffffff',
              width: 1.4,
            },
          }),
        }),
        popupTemplate: {
          title: `{NAME}`,
          content: [
            {
              type: 'fields',
              fieldInfos: [
                { fieldName: 'ADDRESS', label: 'Address' },
                { fieldName: 'CITY', label: 'City' },
                { fieldName: 'STATE', label: 'State' },
                { fieldName: 'ZIPCODE', label: 'ZIP' },
                { fieldName: 'FCODE', label: 'Feature Code' },
              ],
            },
          ],
        },
      });

      fl.when()
        .then(() => {
          if (destroyed || !fl.fields) return;
          const schema: LayerFieldSchema = {};
          for (const field of fl.fields) {
            schema[field.name.toUpperCase()] = mapEsriFieldType(field.type);
          }
          onLayerFieldsLoadedRef.current?.(cfg.id, schema);
        })
        .catch(() => {
          // Fallback schema in config/layers.ts remains active.
        });

      layerMap[cfg.id] = fl;
      return fl;
    });

    const graphicsLayer = new GraphicsLayer({
      id: 'buffer-graphics',
      title: 'Spatial Buffer & Selected Anchor',
    });

    const map = new Map({
      basemap,
      layers: [...featureLayers, graphicsLayer],
    });

    const view = new MapView({
      container,
      map,
      center: [DEFAULT_CENTER.lon, DEFAULT_CENTER.lat],
      zoom: DEFAULT_ZOOM,
      popupEnabled: true,
      constraints: {
        snapToZoom: false,
      },
    });

    mapRef.current = map;
    viewRef.current = view;
    featureLayersRef.current = layerMap;
    graphicsLayerRef.current = graphicsLayer;
    clusterConfigsRef.current = clustersMap;

    const clickHandle = view.on('click', (event) => {
      const mapPt = event.mapPoint;
      if (!mapPt || mapPt.latitude == null || mapPt.longitude == null) return;
      const lat = Number(mapPt.latitude.toFixed(5));
      const lon = Number(mapPt.longitude.toFixed(5));
      const nextPoint: SelectedPoint = {
        lat,
        lon,
        label: `Map Point (${lat.toFixed(4)}, ${lon.toFixed(4)})`,
      };
      onSelectPointRef.current(nextPoint);
      renderAnchorGraphic(nextPoint);
    });

    const pointerHandle = view.on('pointer-move', (event) => {
      const now = Date.now();
      if (now - lastPointerMove < 80) return;
      lastPointerMove = now;
      const pt = view.toMap({ x: event.x, y: event.y });
      if (pt && pt.latitude != null && pt.longitude != null) {
        setPointerCoords({ lat: pt.latitude, lon: pt.longitude });
      }
    });

    const stationaryHandle = reactiveUtils.watch(
      () => view.stationary,
      (isStationary) => {
        if (!isStationary || destroyed) return;
        setMapScale(Math.round(view.scale));
        if (viewportDebounce) clearTimeout(viewportDebounce);
        viewportDebounce = setTimeout(() => {
          if (!destroyed) void refreshViewportCounts();
        }, 350);
      }
    );

    view
      .when()
      .then(() => {
        if (destroyed) return;
        setMapReady(true);
        setMapScale(Math.round(view.scale));
        onMapReadyChange?.(true);
        renderAnchorGraphic(DEFAULT_CENTER);
        for (const cfg of LAYER_CONFIGS) {
          if (cfg.defaultVisible) {
            void refreshLayerCount(cfg.id, layerMap[cfg.id], '1=1');
          }
        }
      })
      .catch(() => {
        if (destroyed) return;
        setMapReady(true);
        onMapReadyChange?.(true);
      });

    return () => {
      destroyed = true;
      if (viewportDebounce) clearTimeout(viewportDebounce);
      clickHandle.remove();
      pointerHandle.remove();
      stationaryHandle.remove();
      view.destroy();
      mapRef.current = null;
      viewRef.current = null;
      featureLayersRef.current = null;
      graphicsLayerRef.current = null;
      clusterConfigsRef.current = null;
      setMapReady(false);
      onMapReadyChange?.(false);
    };
    // Initial MapView setup only; basemapId and clusteringEnabled sync via dedicated effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onMapReadyChange, refreshLayerCount, refreshViewportCounts, renderAnchorGraphic]);

  // Swap basemap without tearing down MapView.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.basemap = createBasemap(basemapId);
  }, [basemapId]);

  // Toggle native ArcGIS clustering on feature layers.
  useEffect(() => {
    const flMap = featureLayersRef.current;
    const clustersMap = clusterConfigsRef.current;
    if (!flMap || !clustersMap) return;
    for (const cfg of LAYER_CONFIGS) {
      const fl = flMap[cfg.id];
      if (!fl) continue;
      fl.featureReduction = clusteringEnabled ? clustersMap[cfg.id] : null;
    }
  }, [clusteringEnabled]);

  // Synchronize React layer state with ArcGIS FeatureLayer properties.
  useEffect(() => {
    const flMap = featureLayersRef.current;
    if (!flMap) return;
    for (const layerState of layers) {
      const fl = flMap[layerState.id];
      if (!fl) continue;
      if (fl.visible !== layerState.visible) {
        fl.visible = layerState.visible;
        if (layerState.visible && layerState.featureCount === null && mapReady) {
          void refreshLayerCount(layerState.id, fl, layerState.definitionExpression);
        }
      }
      const expr = layerState.definitionExpression || '1=1';
      if (fl.definitionExpression !== expr) {
        fl.definitionExpression = expr;
      }
    }
  }, [layers, mapReady, refreshLayerCount]);

  useEffect(() => {
    if (mapReady) {
      renderAnchorGraphic(selectedPoint);
    }
  }, [mapReady, renderAnchorGraphic, selectedPoint]);

  const handleInspectFeature = useCallback((feature: QueriedFeature) => {
    const view = viewRef.current;
    if (!view || feature.lat == null || feature.lon == null) return;
    const pt = new Point({ latitude: feature.lat, longitude: feature.lon });
    void view
      .goTo({ center: pt, zoom: Math.max(view.zoom, 14) }, { duration: 350 })
      .then(() => {
        view.openPopup({
          title: feature.name,
          content: `${feature.address ? `${feature.address}<br/>` : ''}${feature.city}, ${feature.state}<br/>Layer: ${feature.layerId} • FCODE: ${feature.fcode ?? 'N/A'}`,
          location: pt,
        });
      })
      .catch(() => {});
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      async applyLayerFilter(layerId: LayerId, whereClause: string, zoomToResults = false) {
        const fl = featureLayersRef.current?.[layerId];
        if (!fl) {
          return {
            matchedCount: null,
            summary: `Updated filter "${whereClause}" on ${layerId}.`,
          };
        }

        fl.visible = true;
        fl.definitionExpression = whereClause;
        const count = await refreshLayerCount(layerId, fl, whereClause);

        if (zoomToResults && whereClause !== '1=1' && viewRef.current) {
          try {
            const extentRes = await withTimeout(
              fl.queryExtent({ where: whereClause }),
              10_000,
              `Query filtered extent for ${layerId}`
            );
            if (extentRes.extent) {
              await viewRef.current.goTo(extentRes.extent.expand(1.2), { duration: 450 });
            }
          } catch {
            // Keep current map view if extent query fails.
          }
        }

        return {
          matchedCount: count,
          summary:
            count !== null
              ? `Applied filter (${whereClause}) on ${fl.title}: ${count.toLocaleString()} matching feature(s).`
              : `Applied filter (${whereClause}) on ${fl.title}.`,
        };
      },

      async runSpatialBufferQuery(
        lat: number,
        lon: number,
        radiusMeters: number,
        targetLayerId: TargetLayerId = 'all'
      ): Promise<SpatialBufferResult> {
        const gLayer = graphicsLayerRef.current;
        const flMap = featureLayersRef.current;
        const view = viewRef.current;

        const centerPoint = new Point({ longitude: lon, latitude: lat });
        const bufferCircle = new Circle({
          center: centerPoint,
          geodesic: true,
          radius: radiusMeters,
          radiusUnit: 'meters',
        });

        if (gLayer) {
          gLayer.removeAll();
          gLayer.add(
            new Graphic({
              geometry: bufferCircle,
              symbol: new SimpleFillSymbol({
                color: [0, 94, 149, 0.14],
                outline: {
                  color: [0, 94, 149, 0.92],
                  width: 2,
                  style: 'dash',
                },
              }),
              attributes: { kind: 'buffer' },
            })
          );
          renderAnchorGraphic({ lat, lon, label: `Buffer Center (${lat.toFixed(4)}, ${lon.toFixed(4)})` });
        }

        if (view && bufferCircle.extent) {
          try {
            await view.goTo(bufferCircle.extent.expand(1.45), { duration: 450 });
          } catch {
            // Ignore interrupted camera animations.
          }
        }

        const targetIds: LayerId[] =
          targetLayerId === 'all'
            ? layers.filter((l) => l.visible).map((l) => l.id)
            : [targetLayerId];

        const effectiveIds: LayerId[] = targetIds.length > 0 ? targetIds : ['hospitals'];
        const collected: QueriedFeature[] = [];
        let source: 'arcgis-rest' | 'fallback' = 'arcgis-rest';

        if (flMap) {
          for (const lid of effectiveIds) {
            const fl = flMap[lid];
            if (!fl) continue;
            try {
              const featureSet = await withTimeout(
                fl.queryFeatures({
                  geometry: bufferCircle,
                  spatialRelationship: 'intersects',
                  where: fl.definitionExpression || '1=1',
                  outFields: ['OBJECTID', 'NAME', 'ADDRESS', 'CITY', 'STATE', 'FCODE'],
                  returnGeometry: true,
                  num: 200,
                }),
                12_000,
                `Spatial query on ${lid}`
              );

              for (const feat of featureSet.features) {
                const attrs = feat.attributes as Record<string, unknown>;
                const geom = feat.geometry as Point | null;
                collected.push({
                  objectId: Number(attrs.OBJECTID ?? 0),
                  layerId: lid,
                  name: String(attrs.NAME ?? 'Unnamed Facility'),
                  address: String(attrs.ADDRESS ?? ''),
                  city: String(attrs.CITY ?? ''),
                  state: String(attrs.STATE ?? ''),
                  fcode: attrs.FCODE != null ? Number(attrs.FCODE) : null,
                  lat: geom?.latitude ?? undefined,
                  lon: geom?.longitude ?? undefined,
                });

                if (gLayer && geom) {
                  gLayer.add(
                    new Graphic({
                      geometry: geom,
                      symbol: new SimpleMarkerSymbol({
                        style: 'circle',
                        size: 10,
                        color: '#059669',
                        outline: { color: '#ffffff', width: 1.75 },
                      }),
                      attributes: { kind: 'match', name: attrs.NAME },
                    })
                  );
                }
              }
            } catch {
              source = 'fallback';
            }
          }
        } else {
          source = 'fallback';
        }

        setDrawerOpen(true);

        return {
          center: {
            lat,
            lon,
            label: `Buffer Center (${lat.toFixed(4)}, ${lon.toFixed(4)})`,
          },
          radiusMeters,
          targetLayerId,
          features: collected,
          count: collected.length,
          queriedAt: new Date().toISOString(),
          source,
        };
      },

      clearSpatialBuffer() {
        const gLayer = graphicsLayerRef.current;
        if (!gLayer) return;
        gLayer.removeAll();
        renderAnchorGraphic(selectedPoint);
      },

      focusPoint(lat: number, lon: number, zoom = DEFAULT_ZOOM) {
        const view = viewRef.current;
        if (!view) return;
        void view.goTo({ center: [lon, lat], zoom }, { duration: 400 }).catch(() => {});
      },

      resetExtent() {
        const view = viewRef.current;
        if (!view) return;
        void view.goTo({ center: [DEFAULT_CENTER.lon, DEFAULT_CENTER.lat], zoom: DEFAULT_ZOOM }, { duration: 450 }).catch(() => {});
      },

      async zoomToLayerExtent(layerId: LayerId) {
        const view = viewRef.current;
        const fl = featureLayersRef.current?.[layerId];
        if (!view || !fl) return;
        try {
          const result = await withTimeout(
            fl.queryExtent({ where: fl.definitionExpression || '1=1' }),
            10_000,
            `Query extent for ${layerId}`
          );
          if (result.extent) {
            await view.goTo(result.extent.expand(1.15), { duration: 450 });
          }
        } catch {
          // Ignore extent query failure.
        }
      },

      inspectFeature(feature: QueriedFeature) {
        handleInspectFeature(feature);
      },
    }),
    [handleInspectFeature, layers, refreshLayerCount, renderAnchorGraphic, selectedPoint]
  );

  return (
    <section
      className="map-stage"
      aria-label="Interactive ArcGIS 2D Map"
      data-testid="arcgis-map-container"
      data-map-ready={String(mapReady)}
      data-basemap={basemapId}
      data-clustering={String(clusteringEnabled)}
    >
      <div ref={containerRef} className="arcgis-map-canvas" />

      <div className="map-hud-top">
        <div className="hud-card" aria-live="polite">
          <span>
            <strong>Anchor:</strong>{' '}
            <code className="mono-code">
              {selectedPoint.lat.toFixed(4)}, {selectedPoint.lon.toFixed(4)}
            </code>
          </span>
          <span className="hud-hint">Click map to move anchor</span>
          {bufferResult && (
            <>
              <span className="badge badge-info" data-testid="buffer-hud-badge">
                Buffer: {(bufferResult.radiusMeters / 1000).toFixed(2)} km • {bufferResult.count} match(es)
              </span>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={onClearBuffer}
                aria-label="Clear spatial buffer graphics"
              >
                Clear Buffer
              </button>
            </>
          )}
        </div>
      </div>

      <div className="map-scale-bar" aria-label="Map scale and cursor coordinates">
        {mapScale !== null && <span>1 : {mapScale.toLocaleString()}</span>}
        {pointerCoords && (
          <code className="mono-code">
            {pointerCoords.lat.toFixed(4)}, {pointerCoords.lon.toFixed(4)}
          </code>
        )}
      </div>

      {bufferResult && (
        <div className="map-results-drawer" data-testid="spatial-results-drawer">
          <div className="map-results-header">
            <span>
              Spatial Query Results ({bufferResult.count} feature{bufferResult.count === 1 ? '' : 's'} within{' '}
              {(bufferResult.radiusMeters / 1000).toFixed(2)} km) — click a facility to inspect
            </span>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setDrawerOpen((prev) => !prev)}
            >
              {drawerOpen ? 'Collapse' : 'Expand'}
            </button>
          </div>
          {drawerOpen && (
            <div className="map-results-list">
              {bufferResult.features.length === 0 ? (
                <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)', padding: '6px 0' }}>
                  No matching features found inside this buffer radius under the current layer filters.
                </div>
              ) : (
                bufferResult.features.slice(0, 24).map((feat) => (
                  <button
                    key={`${feat.layerId}-${feat.objectId}`}
                    type="button"
                    className="feature-pill feature-pill-btn"
                    onClick={() => handleInspectFeature(feat)}
                  >
                    <div className="feature-pill-name">{feat.name}</div>
                    <div className="feature-pill-meta">
                      {feat.address ? `${feat.address}, ` : ''}
                      {feat.city} {feat.state} ({feat.layerId})
                    </div>
                  </button>
                ))
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
});
