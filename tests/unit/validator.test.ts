import { describe, expect, it } from 'vitest';
import {
  intersectLayerFieldSchema,
  parseStructuredLLMResponse,
  validateRawToolCallInput,
  validateWhereClause,
} from '../../src/ai/validator';
import { buildAllowedLayerSchema } from '../../src/utils/layerSchema';
import type { LayerFieldSchema } from '../../src/types/gis';

describe('validateWhereClause', () => {
  it('accepts standard reset and allowlisted SQL predicates', () => {
    expect(validateWhereClause('1=1')).toEqual([]);
    expect(validateWhereClause('1 = 1')).toEqual([]);
    expect(validateWhereClause("STATE = 'CA'")).toEqual([]);
    expect(validateWhereClause("STATE = 'CA' AND FCODE = 80012")).toEqual([]);
    expect(validateWhereClause("NAME LIKE '%Medical%'")).toEqual([]);
    expect(validateWhereClause("CITY IN ('Los Angeles', 'San Diego')")).toEqual([]);
    expect(validateWhereClause('ISLANDMARK IS NOT NULL')).toEqual([]);
    expect(validateWhereClause("(STATE = 'CA' OR STATE = 'NV') AND FTYPE >= 800")).toEqual([]);
  });

  it('rejects stacked statements, SQL comments, and destructive keywords', () => {
    const stacked = validateWhereClause("STATE = 'CA'; DROP TABLE users; --");
    expect(stacked[0]?.code).toBe('SQL_INJECTION');

    const union = validateWhereClause("STATE = 'CA' UNION SELECT username FROM accounts");
    expect(union[0]?.code).toBe('SQL_INJECTION');

    const comment = validateWhereClause("STATE = 'CA' /* bypass */");
    expect(comment[0]?.code).toBe('SQL_INJECTION');

    const hex = validateWhereClause('OBJECTID = 0x414243');
    expect(hex[0]?.code).toBe('SQL_INJECTION');
  });

  it('rejects tautology injection attempts', () => {
    const orOne = validateWhereClause("STATE = 'CA' OR 1=1");
    expect(orOne[0]?.code).toBe('SQL_INJECTION');

    const orStr = validateWhereClause("STATE = 'CA' OR 'a'='a'");
    expect(orStr[0]?.code).toBe('SQL_INJECTION');
  });

  it('rejects columns outside the layer field allowlist', () => {
    const res = validateWhereClause("PASSWORD_HASH = 'abc123'");
    expect(res[0]?.code).toBe('DISALLOWED_FIELD');
    expect(res[0]?.message).toContain('PASSWORD_HASH');
  });

  it('rejects field type mismatches and wildcard/clause complexity DoS patterns', () => {
    expect(validateWhereClause("FCODE = 'high'")[0]?.code).toBe('SCHEMA_ERROR');
    expect(validateWhereClause('STATE = 123')[0]?.code).toBe('SCHEMA_ERROR');
    expect(validateWhereClause("FCODE LIKE '%800%'")[0]?.code).toBe('SCHEMA_ERROR');
    expect(validateWhereClause("NAME LIKE '%%%%%'")[0]?.code).toBe('SCHEMA_ERROR');

    const manyItems = Array.from({ length: 26 }, (_, idx) => `'City${idx}'`).join(', ');
    expect(validateWhereClause(`CITY IN (${manyItems})`)[0]?.code).toBe('SCHEMA_ERROR');
  });

  it('enforces dynamic runtime LayerFieldSchema overrides', () => {
    const customSchema: LayerFieldSchema = {
      CUSTOM_TIER: 'number',
      REGION: 'string',
    };

    expect(validateWhereClause("REGION = 'WEST' AND CUSTOM_TIER = 2", 'whereClause', customSchema)).toEqual([]);
    expect(validateWhereClause("CUSTOM_TIER = 'two'", 'whereClause', customSchema)[0]?.code).toBe('SCHEMA_ERROR');
    expect(validateWhereClause("STATE = 'CA'", 'whereClause', customSchema)[0]?.code).toBe('DISALLOWED_FIELD');
  });

  it('rejects empty or malformed expressions', () => {
    expect(validateWhereClause('   ')[0]?.code).toBe('SCHEMA_ERROR');
    expect(validateWhereClause("STATE = 'CA")[0]?.code).toBe('SQL_INJECTION');
    expect(validateWhereClause("(STATE = 'CA'")[0]?.code).toBe('SCHEMA_ERROR');
  });
});

describe('validateRawToolCallInput', () => {
  it('validates valid filterFeatureLayer, runSpatialBufferQuery, and generateSolutionConfig calls', () => {
    const f = validateRawToolCallInput({
      name: 'filterFeatureLayer',
      arguments: { layerId: 'hospitals', whereClause: 'FCODE = 80012' },
    });
    expect(f.ok).toBe(true);

    const s = validateRawToolCallInput({
      name: 'runSpatialBufferQuery',
      arguments: { lat: 34.0522, lon: -118.2437, radiusMeters: 5000, layerId: 'hospitals' },
    });
    expect(s.ok).toBe(true);

    const c = validateRawToolCallInput({
      name: 'generateSolutionConfig',
      arguments: JSON.stringify({
        solutionName: 'LA Emergency Response v1',
        activeFilters: [{ layerId: 'hospitals', whereClause: "STATE = 'CA'" }],
      }),
    });
    expect(c.ok).toBe(true);
  });

  it('rejects malformed JSON strings and non-object payloads', () => {
    const badRoot = validateRawToolCallInput('{invalid json');
    expect(badRoot.ok).toBe(false);
    if (!badRoot.ok) {
      expect(badRoot.errors[0]?.code).toBe('MALFORMED_JSON');
    }

    const badArgs = validateRawToolCallInput({
      name: 'filterFeatureLayer',
      arguments: '{"layerId": "hospitals",',
    });
    expect(badArgs.ok).toBe(false);
    if (!badArgs.ok) {
      expect(badArgs.errors[0]?.code).toBe('MALFORMED_JSON');
    }

    const arrayInput = validateRawToolCallInput([]);
    expect(arrayInput.ok).toBe(false);
    if (!arrayInput.ok) {
      expect(arrayInput.errors[0]?.code).toBe('SCHEMA_ERROR');
    }
  });

  it('rejects unknown tool names', () => {
    const unknown = validateRawToolCallInput({
      name: 'deleteAllFeatures',
      arguments: {},
    });
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) {
      expect(unknown.errors[0]?.code).toBe('UNKNOWN_TOOL');
    }
  });

  it('rejects out-of-range spatial buffer radius and coordinates', () => {
    const tooLarge = validateRawToolCallInput({
      name: 'runSpatialBufferQuery',
      arguments: { lat: 145, lon: -195, radiusMeters: 500_000 },
    });
    expect(tooLarge.ok).toBe(false);
    if (!tooLarge.ok) {
      const codes = tooLarge.errors.map((e) => e.code);
      expect(codes).toEqual(['OUT_OF_BOUNDS', 'OUT_OF_BOUNDS', 'OUT_OF_BOUNDS']);
    }

    const tooSmall = validateRawToolCallInput({
      name: 'runSpatialBufferQuery',
      arguments: { lat: 34.05, lon: -118.24, radiusMeters: 25 },
    });
    expect(tooSmall.ok).toBe(false);
    if (!tooSmall.ok) {
      expect(tooSmall.errors[0]?.code).toBe('OUT_OF_BOUNDS');
    }
  });

  it('rejects SQL injection hidden inside generateSolutionConfig.activeFilters', () => {
    const res = validateRawToolCallInput({
      name: 'generateSolutionConfig',
      arguments: {
        solutionName: 'Unsafe Snapshot',
        activeFilters: [{ layerId: 'hospitals', whereClause: "STATE = 'CA'; DROP TABLE layers;" }],
      },
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errors[0]?.code).toBe('SQL_INJECTION');
    }
  });

  it('rejects invalid layerId and unsafe solutionName characters via Zod schema', () => {
    const badLayer = validateRawToolCallInput({
      name: 'filterFeatureLayer',
      arguments: { layerId: 'secret-table', whereClause: '1=1' },
    });
    expect(badLayer.ok).toBe(false);
    if (!badLayer.ok) {
      expect(badLayer.errors[0]?.code).toBe('SCHEMA_ERROR');
    }

    const badName = validateRawToolCallInput({
      name: 'generateSolutionConfig',
      arguments: { solutionName: '<script>alert(1)</script>', activeFilters: [] },
    });
    expect(badName.ok).toBe(false);
    if (!badName.ok) {
      expect(badName.errors[0]?.code).toBe('SCHEMA_ERROR');
    }
  });

  it('extracts tool calls from JSON mode and fenced markdown LLM outputs', () => {
    const fenced = parseStructuredLLMResponse(
      '```json\n{"tool_calls":[{"name":"filterFeatureLayer","arguments":{"layerId":"hospitals","whereClause":"STATE = \'FL\' AND FCODE = 80012","zoomToResults":true}}],"assistant_note":"Filtering FL hospitals"}\n```'
    );
    expect(fenced.rawToolCalls).toHaveLength(1);
    expect(fenced.note).toBe('Filtering FL hospitals');

    const validated = validateRawToolCallInput(fenced.rawToolCalls[0]);
    expect(validated.ok).toBe(true);
  });
});

describe('RM-002: ALLOWED_FIELD_SET intersection, prototype safety & date validation', () => {
  it('intersects ArcGIS runtime FeatureLayer.fields with ALLOWED_FIELD_SET via buildAllowedLayerSchema', () => {
    const schema = buildAllowedLayerSchema([
      { name: 'OBJECTID', type: 'oid' },
      { name: 'state', type: 'string' },
      { name: 'FCODE', type: 'integer' },
      { name: 'PASSWORD_HASH', type: 'string' },
      { name: 'INTERNAL_SECRET', type: 'string' },
      { name: 'GLOBALID', type: 'guid' },
    ]);

    expect(schema).toEqual({
      OBJECTID: 'oid',
      STATE: 'string',
      FCODE: 'number',
    });
    expect('PASSWORD_HASH' in schema).toBe(false);
    expect('INTERNAL_SECRET' in schema).toBe(false);
  });

  it('prevents caller-supplied layerSchemas from widening ALLOWED_FIELD_SET in validateRawToolCallInput', () => {
    const untrustedSchemas: Partial<Record<'hospitals', LayerFieldSchema>> = {
      hospitals: {
        STATE: 'string',
        PASSWORD_HASH: 'string',
      },
    };

    const intersected = intersectLayerFieldSchema(untrustedSchemas.hospitals);
    expect(intersected).toEqual({ STATE: 'string' });

    const filterRes = validateRawToolCallInput(
      {
        name: 'filterFeatureLayer',
        arguments: { layerId: 'hospitals', whereClause: "PASSWORD_HASH = 'secret'" },
      },
      untrustedSchemas
    );
    expect(filterRes.ok).toBe(false);
    if (!filterRes.ok) {
      expect(filterRes.errors[0]?.code).toBe('DISALLOWED_FIELD');
    }

    const configRes = validateRawToolCallInput(
      {
        name: 'generateSolutionConfig',
        arguments: {
          solutionName: 'Audit Snapshot',
          activeFilters: [{ layerId: 'hospitals', whereClause: "PASSWORD_HASH = 'secret'" }],
        },
      },
      untrustedSchemas
    );
    expect(configRes.ok).toBe(false);
    if (!configRes.ok) {
      expect(configRes.errors[0]?.code).toBe('DISALLOWED_FIELD');
    }

    // Empty intersection falls back to DEFAULT_FIELD_TYPES so standard fields remain usable
    const fallbackSchema = intersectLayerFieldSchema({ UNKNOWN_COL: 'string' });
    expect(Object.hasOwn(fallbackSchema, 'STATE')).toBe(true);
    expect(Object.hasOwn(fallbackSchema, 'UNKNOWN_COL')).toBe(false);
  });

  it('rejects Object.prototype property names in validateWhereClause via Object.hasOwn', () => {
    for (const protoField of ['constructor', 'toString', 'valueOf', 'hasOwnProperty', '__proto__']) {
      const res = validateWhereClause(`${protoField} = 'test'`);
      expect(res[0]?.code).toBe('DISALLOWED_FIELD');
    }
  });

  it('enforces strict ISO-8601 string validation on date fields and rejects numbers or invalid dates', () => {
    const dateSchema: LayerFieldSchema = {
      CREATED_AT: 'date',
      STATE: 'string',
    };

    expect(validateWhereClause("CREATED_AT >= '2025-01-15'", 'whereClause', dateSchema)).toEqual([]);
    expect(validateWhereClause("CREATED_AT = '2024-02-29'", 'whereClause', dateSchema)).toEqual([]);
    expect(validateWhereClause("CREATED_AT <= '2025-01-15T14:30:00Z'", 'whereClause', dateSchema)).toEqual([]);
    expect(validateWhereClause("CREATED_AT = '2025-01-15 14:30:00'", 'whereClause', dateSchema)).toEqual([]);
    expect(
      validateWhereClause("CREATED_AT IN ('2025-01-01', '2025-06-30T12:00:00.250-05:00')", 'whereClause', dateSchema)
    ).toEqual([]);

    expect(validateWhereClause('CREATED_AT = 20250115', 'whereClause', dateSchema)[0]?.code).toBe('SCHEMA_ERROR');
    expect(validateWhereClause("CREATED_AT = 'not-a-date'", 'whereClause', dateSchema)[0]?.code).toBe('SCHEMA_ERROR');
    expect(validateWhereClause("CREATED_AT = '01/15/2025'", 'whereClause', dateSchema)[0]?.code).toBe('SCHEMA_ERROR');
    expect(validateWhereClause("CREATED_AT = '2025-02-30'", 'whereClause', dateSchema)[0]?.code).toBe('SCHEMA_ERROR');
    expect(validateWhereClause("CREATED_AT = '2025-02-29'", 'whereClause', dateSchema)[0]?.code).toBe('SCHEMA_ERROR');
    expect(validateWhereClause("CREATED_AT = '2025-13-01'", 'whereClause', dateSchema)[0]?.code).toBe('SCHEMA_ERROR');
    expect(validateWhereClause("CREATED_AT LIKE '%2025%'", 'whereClause', dateSchema)[0]?.code).toBe('SCHEMA_ERROR');
  });
});
