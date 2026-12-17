import type {
  BasemapId,
  LayerConfig,
  LayerFieldSchema,
  LayerRuntimeState,
  SelectedPoint,
} from '../types/gis';

export interface BasemapOption {
  id: BasemapId;
  label: string;
  snapshotName: string;
  baseUrl?: string;
  referenceUrl?: string;
}

export const BASEMAP_OPTIONS: BasemapOption[] = [
  {
    id: 'light-gray',
    label: 'Light Canvas',
    snapshotName: 'Esri Light Gray Canvas',
    baseUrl:
      'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer',
    referenceUrl:
      'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer',
  },
  {
    id: 'dark-gray',
    label: 'Dark Canvas',
    snapshotName: 'Esri Dark Gray Canvas',
    baseUrl:
      'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer',
    referenceUrl:
      'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer',
  },
  {
    id: 'osm',
    label: 'OSM Streets',
    snapshotName: 'OpenStreetMap',
  },
];

export interface WebLLMModelOption {
  id: string;
  label: string;
  approxSize: string;
}

export const WEBLLM_MODELS: WebLLMModelOption[] = [
  {
    id: 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC',
    label: 'Qwen2.5 1.5B Instruct (Recommended)',
    approxSize: '~1.0 GB',
  },
  {
    id: 'Qwen2.5-3B-Instruct-q4f16_1-MLC',
    label: 'Qwen2.5 3B Instruct (Higher Accuracy)',
    approxSize: '~1.9 GB',
  },
  {
    id: 'Llama-3.2-1B-Instruct-q4f16_1-MLC',
    label: 'Llama 3.2 1B Instruct (Ultra-Light)',
    approxSize: '~750 MB',
  },
];

export const US_STATE_MAP: Record<string, string> = {
  alabama: 'AL',
  alaska: 'AK',
  arizona: 'AZ',
  arkansas: 'AR',
  california: 'CA',
  colorado: 'CO',
  connecticut: 'CT',
  delaware: 'DE',
  'district of columbia': 'DC',
  florida: 'FL',
  georgia: 'GA',
  hawaii: 'HI',
  idaho: 'ID',
  illinois: 'IL',
  indiana: 'IN',
  iowa: 'IA',
  kansas: 'KS',
  kentucky: 'KY',
  louisiana: 'LA',
  maine: 'ME',
  maryland: 'MD',
  massachusetts: 'MA',
  michigan: 'MI',
  minnesota: 'MN',
  mississippi: 'MS',
  missouri: 'MO',
  montana: 'MT',
  nebraska: 'NE',
  nevada: 'NV',
  'new hampshire': 'NH',
  'new jersey': 'NJ',
  'new mexico': 'NM',
  'new york': 'NY',
  'north carolina': 'NC',
  'north dakota': 'ND',
  ohio: 'OH',
  oklahoma: 'OK',
  oregon: 'OR',
  pennsylvania: 'PA',
  'rhode island': 'RI',
  'south carolina': 'SC',
  'south dakota': 'SD',
  tennessee: 'TN',
  texas: 'TX',
  utah: 'UT',
  vermont: 'VT',
  virginia: 'VA',
  washington: 'WA',
  'west virginia': 'WV',
  wisconsin: 'WI',
  wyoming: 'WY',
};

export const LAYER_CONFIGS: LayerConfig[] = [
  {
    id: 'hospitals',
    title: 'Hospitals & Medical Centers',
    shortTitle: 'Hospitals',
    url: 'https://services2.arcgis.com/FiaPA4ga0iQKduv3/arcgis/rest/services/Structures_Medical_Emergency_Response_v1/FeatureServer/0',
    defaultVisible: true,
    color: '#be123c',
    markerStyle: 'square',
    description: 'USGS National Map medical centers and acute-care hospital facilities.',
  },
  {
    id: 'fire-ems',
    title: 'Fire Stations & EMS Stations',
    shortTitle: 'Fire & EMS',
    url: 'https://services2.arcgis.com/FiaPA4ga0iQKduv3/arcgis/rest/services/Structures_Medical_Emergency_Response_v1/FeatureServer/2',
    defaultVisible: true,
    color: '#c2410c',
    markerStyle: 'triangle',
    description: 'Public fire suppression and emergency medical response stations.',
  },
  {
    id: 'ambulance',
    title: 'Ambulance Services',
    shortTitle: 'Ambulance',
    url: 'https://services2.arcgis.com/FiaPA4ga0iQKduv3/arcgis/rest/services/Structures_Medical_Emergency_Response_v1/FeatureServer/1',
    defaultVisible: false,
    color: '#0369a1',
    markerStyle: 'diamond',
    description: 'Emergency ambulance dispatch and ground transport bases.',
  },
];

export const DEFAULT_FIELD_TYPES: LayerFieldSchema = {
  OBJECTID: 'oid',
  NAME: 'string',
  ADDRESS: 'string',
  CITY: 'string',
  STATE: 'string',
  ZIPCODE: 'string',
  FTYPE: 'number',
  FCODE: 'number',
  ISLANDMARK: 'number',
  ADMINTYPE: 'number',
  POINTLOCATIONTYPE: 'number',
};

export const ALLOWED_FIELDS = Object.keys(DEFAULT_FIELD_TYPES) as Array<keyof typeof DEFAULT_FIELD_TYPES>;

export const ALLOWED_FIELD_SET: ReadonlySet<string> = new Set(ALLOWED_FIELDS);

export const DEFAULT_CENTER: SelectedPoint = {
  lat: 34.0522,
  lon: -118.2437,
  label: 'Downtown Los Angeles, CA',
};

export const DEFAULT_ZOOM = 11;

export const SPATIAL_BOUNDS = {
  minRadiusMeters: 100,
  maxRadiusMeters: 50_000,
  minLat: -90,
  maxLat: 90,
  minLon: -180,
  maxLon: 180,
} as const;

export interface FilterPreset {
  id: string;
  label: string;
  whereClause: string;
}

export const FILTER_PRESETS: FilterPreset[] = [
  { id: 'all', label: 'All (1=1)', whereClause: '1=1' },
  { id: 'ca', label: 'CA Only', whereClause: "STATE = 'CA'" },
  { id: 'high-priority', label: 'High-Priority (FCODE=80012)', whereClause: 'FCODE = 80012' },
  { id: 'la', label: 'Los Angeles', whereClause: "CITY = 'Los Angeles'" },
  { id: 'medical', label: 'Medical Centers', whereClause: "NAME LIKE '%Medical%'" },
];

export function createInitialLayerStates(): LayerRuntimeState[] {
  return LAYER_CONFIGS.map((cfg) => ({
    id: cfg.id,
    title: cfg.title,
    url: cfg.url,
    visible: cfg.defaultVisible,
    definitionExpression: '1=1',
    featureCount: null,
    viewportCount: null,
    color: cfg.color,
    markerStyle: cfg.markerStyle,
    status: 'idle',
  }));
}
