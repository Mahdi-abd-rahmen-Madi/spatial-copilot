import { ALLOWED_FIELD_SET } from '../config/layers';
import type { FieldValueType, LayerFieldSchema } from '../types/gis';

export interface EsriFieldDescriptor {
  name: string;
  type: string;
}

export function mapEsriFieldType(esriType: string): FieldValueType {
  if (esriType === 'oid') return 'oid';
  if (esriType === 'string') return 'string';
  if (esriType === 'date') return 'date';
  if (
    esriType === 'integer' ||
    esriType === 'small-integer' ||
    esriType === 'double' ||
    esriType === 'single'
  ) {
    return 'number';
  }
  return 'other';
}

/**
 * Intersects runtime ArcGIS FeatureLayer.fields metadata with the static
 * ALLOWED_FIELD_SET so remote service metadata can never widen the SQL allowlist.
 */
export function buildAllowedLayerSchema(
  fields: ReadonlyArray<EsriFieldDescriptor>
): LayerFieldSchema {
  const schema: LayerFieldSchema = {};
  for (const field of fields) {
    const upper = field.name.toUpperCase();
    if (ALLOWED_FIELD_SET.has(upper)) {
      schema[upper] = mapEsriFieldType(field.type);
    }
  }
  return schema;
}
