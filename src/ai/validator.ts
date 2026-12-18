import { z } from 'zod';
import { ALLOWED_FIELD_SET, DEFAULT_FIELD_TYPES, SPATIAL_BOUNDS } from '../config/layers';
import type {
  FieldValueType,
  LayerFieldSchema,
  LayerId,
  TargetLayerId,
  ValidatedToolAction,
  ValidationErrorDetail,
} from '../types/gis';

export const LayerIdSchema = z.enum(['hospitals', 'fire-ems', 'ambulance']);
export const TargetLayerIdSchema = z.enum(['hospitals', 'fire-ems', 'ambulance', 'all']);

export const SQL_COMPLEXITY_LIMITS = {
  maxNestingDepth: 4,
  maxClauses: 8,
  maxInItems: 25,
  maxLikeWildcards: 4,
} as const;

export const FilterFeatureLayerArgsSchema = z
  .object({
    layerId: LayerIdSchema,
    whereClause: z.string().trim().min(1, 'whereClause is required').max(300, 'whereClause exceeds 300 characters'),
    zoomToResults: z.boolean().optional(),
  })
  .strict();

export const RunSpatialBufferQueryArgsSchema = z
  .object({
    lat: z.number().finite(),
    lon: z.number().finite(),
    radiusMeters: z.number().finite(),
    layerId: TargetLayerIdSchema.optional(),
  })
  .strict();

export const GenerateSolutionConfigArgsSchema = z
  .object({
    solutionName: z
      .string()
      .trim()
      .min(2, 'solutionName must be at least 2 characters')
      .max(100, 'solutionName exceeds 100 characters')
      .regex(/^[a-zA-Z0-9\s\-_]+$/, 'solutionName may only contain letters, numbers, spaces, hyphens, and underscores'),
    activeFilters: z
      .array(
        z
          .object({
            layerId: LayerIdSchema,
            whereClause: z.string().trim().min(1).max(300),
          })
          .strict()
      )
      .max(10),
  })
  .strict();

export type FilterFeatureLayerArgs = z.infer<typeof FilterFeatureLayerArgsSchema>;
export type RunSpatialBufferQueryArgs = {
  lat: number;
  lon: number;
  radiusMeters: number;
  layerId?: TargetLayerId;
};
export type GenerateSolutionConfigArgs = z.infer<typeof GenerateSolutionConfigArgsSchema>;

export type ValidatedToolCall = ValidatedToolAction;

export type ValidationResult =
  | { ok: true; toolCall: ValidatedToolCall }
  | { ok: false; toolName: string; rawArgs: unknown; errors: ValidationErrorDetail[] };

export const TOOL_DEFINITIONS = [
  {
    type: 'function' as const,
    function: {
      name: 'filterFeatureLayer',
      description: 'Apply a safe SQL definitionExpression attribute filter to an ArcGIS FeatureLayer.',
      parameters: {
        type: 'object',
        properties: {
          layerId: {
            type: 'string',
            enum: ['hospitals', 'fire-ems', 'ambulance'] satisfies LayerId[],
            description: 'Target ArcGIS layer identifier.',
          },
          whereClause: {
            type: 'string',
            description: `Safe SQL WHERE expression using allowed fields (${Object.keys(DEFAULT_FIELD_TYPES).join(', ')}), e.g. "STATE = 'CA'" or "FCODE = 80012" or "1=1".`,
          },
          zoomToResults: {
            type: 'boolean',
            description: 'Set true when the user filters by a specific state, city, or region so the map zooms to matching features.',
          },
        },
        required: ['layerId', 'whereClause'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'runSpatialBufferQuery',
      description: 'Create a geodesic buffer circle around coordinates and query intersecting ArcGIS features.',
      parameters: {
        type: 'object',
        properties: {
          lat: {
            type: 'number',
            description: 'Latitude in decimal degrees (-90 to 90).',
          },
          lon: {
            type: 'number',
            description: 'Longitude in decimal degrees (-180 to 180).',
          },
          radiusMeters: {
            type: 'number',
            description: 'Buffer radius in meters (100 to 50000).',
          },
          layerId: {
            type: 'string',
            enum: ['hospitals', 'fire-ems', 'ambulance', 'all'],
            description: 'Optional target layer or "all" visible layers.',
          },
        },
        required: ['lat', 'lon', 'radiusMeters'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'generateSolutionConfig',
      description: 'Generate and export an ArcGIS Solutions deployment JSON snapshot with active filters.',
      parameters: {
        type: 'object',
        properties: {
          solutionName: {
            type: 'string',
            description: 'Human-readable ArcGIS Solution configuration name.',
          },
          activeFilters: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                layerId: { type: 'string', enum: ['hospitals', 'fire-ems', 'ambulance'] },
                whereClause: { type: 'string' },
              },
              required: ['layerId', 'whereClause'],
              additionalProperties: false,
            },
          },
        },
        required: ['solutionName', 'activeFilters'],
        additionalProperties: false,
      },
    },
  },
];

const FORBIDDEN_SQL_KEYWORDS = new Set([
  'DROP',
  'DELETE',
  'UPDATE',
  'INSERT',
  'ALTER',
  'TRUNCATE',
  'EXEC',
  'EXECUTE',
  'UNION',
  'SELECT',
  'INTO',
  'CREATE',
  'GRANT',
  'REVOKE',
  'WAITFOR',
  'BENCHMARK',
  'SLEEP',
  'CHAR',
  'CAST',
  'CONVERT',
  'DECLARE',
  'MERGE',
  'REPLACE',
  'SHUTDOWN',
  'XP_CMDSHELL',
]);

type TokenType = 'IDENT' | 'STRING' | 'NUMBER' | 'OP' | 'LPAREN' | 'RPAREN' | 'COMMA';

interface Token {
  type: TokenType;
  value: string;
}

function tokenizeWhereClause(input: string): { tokens: Token[]; error?: ValidationErrorDetail } {
  const tokens: Token[] = [];
  let i = 0;

  while (i < input.length) {
    const ch = input[i];

    if (ch === ' ' || ch === '\t') {
      i++;
      continue;
    }

    if (ch === '(') {
      tokens.push({ type: 'LPAREN', value: '(' });
      i++;
      continue;
    }

    if (ch === ')') {
      tokens.push({ type: 'RPAREN', value: ')' });
      i++;
      continue;
    }

    if (ch === ',') {
      tokens.push({ type: 'COMMA', value: ',' });
      i++;
      continue;
    }

    if (ch === "'") {
      let str = '';
      i++;
      let closed = false;
      while (i < input.length) {
        if (input[i] === "'") {
          if (input[i + 1] === "'") {
            str += "'";
            i += 2;
            continue;
          }
          closed = true;
          i++;
          break;
        }
        str += input[i];
        i++;
      }
      if (!closed) {
        return {
          tokens: [],
          error: {
            code: 'SQL_INJECTION',
            field: 'whereClause',
            message: 'Unterminated string literal detected in whereClause.',
          },
        };
      }
      tokens.push({ type: 'STRING', value: str });
      continue;
    }

    const twoChar = input.slice(i, i + 2);
    if (twoChar === '<>' || twoChar === '!=' || twoChar === '<=' || twoChar === '>=') {
      tokens.push({ type: 'OP', value: twoChar });
      i += 2;
      continue;
    }

    if (ch === '=' || ch === '<' || ch === '>') {
      tokens.push({ type: 'OP', value: ch });
      i++;
      continue;
    }

    if (/[0-9]/.test(ch) || (ch === '-' && /[0-9]/.test(input[i + 1] ?? ''))) {
      const match = /^-?\d+(?:\.\d+)?/.exec(input.slice(i));
      if (!match) {
        return {
          tokens: [],
          error: {
            code: 'SCHEMA_ERROR',
            field: 'whereClause',
            message: `Invalid numeric token near "${input.slice(i, i + 12)}".`,
          },
        };
      }
      tokens.push({ type: 'NUMBER', value: match[0] });
      i += match[0].length;
      continue;
    }

    if (/[A-Za-z_]/.test(ch)) {
      const match = /^[A-Za-z_][A-Za-z0-9_]*/.exec(input.slice(i));
      if (!match) {
        return {
          tokens: [],
          error: {
            code: 'SCHEMA_ERROR',
            field: 'whereClause',
            message: `Invalid identifier near "${input.slice(i, i + 12)}".`,
          },
        };
      }
      tokens.push({ type: 'IDENT', value: match[0] });
      i += match[0].length;
      continue;
    }

    return {
      tokens: [],
      error: {
        code: 'SQL_INJECTION',
        field: 'whereClause',
        message: `Disallowed character "${ch}" in whereClause.`,
      },
    };
  }

  return { tokens };
}

const VALID_FIELD_VALUE_TYPES: ReadonlySet<FieldValueType> = new Set([
  'string',
  'number',
  'date',
  'oid',
  'other',
]);

/**
 * Intersects a caller- or service-provided LayerFieldSchema with the static
 * ALLOWED_FIELD_SET so untrusted schemas can never widen the SQL column allowlist.
 * Falls back to DEFAULT_FIELD_TYPES when undefined or when the intersection is empty.
 */
export function intersectLayerFieldSchema(schema?: LayerFieldSchema): LayerFieldSchema {
  if (!schema) {
    return { ...DEFAULT_FIELD_TYPES };
  }
  const intersected: LayerFieldSchema = {};
  for (const key of Object.keys(schema)) {
    const upper = key.toUpperCase();
    const fieldType = schema[key];
    if (ALLOWED_FIELD_SET.has(upper) && VALID_FIELD_VALUE_TYPES.has(fieldType)) {
      intersected[upper] = fieldType;
    }
  }
  return Object.keys(intersected).length > 0 ? intersected : { ...DEFAULT_FIELD_TYPES };
}

const ISO_DATE_LITERAL_RE =
  /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(?:Z|([+-])(\d{2}):(\d{2}))?)?$/;

function isValidIsoDateLiteral(value: string): boolean {
  const match = ISO_DATE_LITERAL_RE.exec(value);
  if (!match) return false;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }

  const checkDate = new Date(Date.UTC(year, month - 1, day));
  if (
    checkDate.getUTCFullYear() !== year ||
    checkDate.getUTCMonth() !== month - 1 ||
    checkDate.getUTCDate() !== day
  ) {
    return false;
  }

  if (match[4] !== undefined) {
    const hour = Number(match[4]);
    const minute = Number(match[5]);
    const second = Number(match[6]);
    if (hour > 23 || minute > 59 || second > 59) {
      return false;
    }
  }

  if (match[8] !== undefined && match[9] !== undefined) {
    const tzHour = Number(match[8]);
    const tzMinute = Number(match[9]);
    if (tzHour > 23 || tzMinute > 59) {
      return false;
    }
  }

  return true;
}

function checkLiteralTypeCompatibility(
  fieldName: string,
  fieldType: LayerFieldSchema[string] | undefined,
  literal: Token,
  fieldPath: string
): ValidationErrorDetail | null {
  if (!fieldType || fieldType === 'other') return null;

  if ((fieldType === 'number' || fieldType === 'oid') && literal.type !== 'NUMBER') {
    return {
      code: 'SCHEMA_ERROR',
      field: fieldPath,
      message: `Type mismatch: numeric field "${fieldName}" cannot be compared to a string literal.`,
    };
  }

  if (fieldType === 'string' && literal.type !== 'STRING') {
    return {
      code: 'SCHEMA_ERROR',
      field: fieldPath,
      message: `Type mismatch: text field "${fieldName}" requires a single-quoted string literal.`,
    };
  }

  if (fieldType === 'date') {
    if (literal.type !== 'STRING') {
      return {
        code: 'SCHEMA_ERROR',
        field: fieldPath,
        message: `Type mismatch: date field "${fieldName}" requires a single-quoted ISO-8601 date string literal.`,
      };
    }
    if (!isValidIsoDateLiteral(literal.value)) {
      return {
        code: 'SCHEMA_ERROR',
        field: fieldPath,
        message: `Type mismatch: date field "${fieldName}" received invalid ISO-8601 date literal "${literal.value}".`,
      };
    }
  }

  return null;
}

/**
 * Validates an ArcGIS SQL definitionExpression using strict injection checks,
 * field allowlisting, field type compatibility, complexity limits, and a
 * recursive-descent predicate grammar.
 */
export function validateWhereClause(
  rawWhere: string,
  fieldPath = 'whereClause',
  fieldSchema: LayerFieldSchema = DEFAULT_FIELD_TYPES
): ValidationErrorDetail[] {
  const trimmed = rawWhere.trim();
  if (!trimmed) {
    return [{ code: 'SCHEMA_ERROR', field: fieldPath, message: 'whereClause cannot be empty.' }];
  }

  if (trimmed === '1=1' || trimmed === '1 = 1') {
    return [];
  }

  if (/[;\0\r\n]|--|\/\*|\*\//.test(trimmed)) {
    return [
      {
        code: 'SQL_INJECTION',
        field: fieldPath,
        message: 'Potentially unsafe SQL characters (semicolon, comment, or control characters) rejected.',
      },
    ];
  }

  if (/\b0x[0-9a-f]+\b/i.test(trimmed)) {
    return [
      {
        code: 'SQL_INJECTION',
        field: fieldPath,
        message: 'Hexadecimal SQL literals are not permitted in whereClause.',
      },
    ];
  }

  if (
    /\b(?:OR|AND)\s+(?:1\s*=\s*1|0\s*=\s*0|TRUE|FALSE)\b/i.test(trimmed) ||
    /\bOR\s+'([^']*)'\s*=\s*'\1'/i.test(trimmed)
  ) {
    return [
      {
        code: 'SQL_INJECTION',
        field: fieldPath,
        message: 'SQL tautology pattern (e.g. OR 1=1) rejected by injection guardrail.',
      },
    ];
  }

  const { tokens, error } = tokenizeWhereClause(trimmed);
  if (error) {
    return [{ ...error, field: fieldPath }];
  }
  if (tokens.length === 0) {
    return [{ code: 'SCHEMA_ERROR', field: fieldPath, message: 'whereClause produced no valid SQL tokens.' }];
  }

  for (const tok of tokens) {
    if (tok.type === 'IDENT') {
      const upper = tok.value.toUpperCase();
      if (FORBIDDEN_SQL_KEYWORDS.has(upper) || upper.startsWith('XP_')) {
        return [
          {
            code: 'SQL_INJECTION',
            field: fieldPath,
            message: `Forbidden SQL keyword "${tok.value}" rejected by injection guardrail.`,
          },
        ];
      }
    }
  }

  const normalizedSchema: LayerFieldSchema = Object.create(null) as LayerFieldSchema;
  for (const key of Object.keys(fieldSchema)) {
    normalizedSchema[key.toUpperCase()] = fieldSchema[key];
  }
  const allowedNames = Object.keys(normalizedSchema);
  let cursor = 0;
  let clauseCount = 0;
  const errors: ValidationErrorDetail[] = [];

  const peek = (): Token | undefined => tokens[cursor];
  const consume = (): Token | undefined => tokens[cursor++];

  const matchIdentKeyword = (kw: string): boolean => {
    const tok = peek();
    if (tok?.type === 'IDENT' && tok.value.toUpperCase() === kw) {
      consume();
      return true;
    }
    return false;
  };

  function parseExpr(depth: number): boolean {
    if (depth > SQL_COMPLEXITY_LIMITS.maxNestingDepth) {
      errors.push({
        code: 'SCHEMA_ERROR',
        field: fieldPath,
        message: `whereClause nesting exceeds maximum depth of ${SQL_COMPLEXITY_LIMITS.maxNestingDepth}.`,
      });
      return false;
    }

    if (!parseTerm(depth)) return false;
    while (true) {
      const tok = peek();
      if (tok?.type === 'IDENT' && (tok.value.toUpperCase() === 'AND' || tok.value.toUpperCase() === 'OR')) {
        consume();
        if (!parseTerm(depth)) return false;
      } else {
        break;
      }
    }
    return true;
  }

  function parseTerm(depth: number): boolean {
    const tok = peek();
    if (!tok) {
      errors.push({ code: 'SCHEMA_ERROR', field: fieldPath, message: 'Unexpected end of whereClause expression.' });
      return false;
    }

    if (tok.type === 'LPAREN') {
      consume();
      if (!parseExpr(depth + 1)) return false;
      const close = consume();
      if (!close || close.type !== 'RPAREN') {
        errors.push({ code: 'SCHEMA_ERROR', field: fieldPath, message: 'Unbalanced parentheses in whereClause.' });
        return false;
      }
      return true;
    }

    return parseComparison();
  }

  function parseComparison(): boolean {
    clauseCount++;
    if (clauseCount > SQL_COMPLEXITY_LIMITS.maxClauses) {
      errors.push({
        code: 'SCHEMA_ERROR',
        field: fieldPath,
        message: `whereClause exceeds maximum of ${SQL_COMPLEXITY_LIMITS.maxClauses} predicate clauses.`,
      });
      return false;
    }

    const identTok = consume();
    if (!identTok || identTok.type !== 'IDENT') {
      errors.push({
        code: 'SQL_INJECTION',
        field: fieldPath,
        message: `Expected an allowed field name, got "${identTok?.value ?? 'EOF'}".`,
      });
      return false;
    }

    const upperField = identTok.value.toUpperCase();
    if (!Object.hasOwn(normalizedSchema, upperField)) {
      errors.push({
        code: 'DISALLOWED_FIELD',
        field: fieldPath,
        message: `Field "${identTok.value}" is not in the layer allowlist (${allowedNames.join(', ')}).`,
      });
      return false;
    }

    const fieldType = normalizedSchema[upperField];

    if (matchIdentKeyword('IS')) {
      matchIdentKeyword('NOT');
      if (!matchIdentKeyword('NULL')) {
        errors.push({ code: 'SCHEMA_ERROR', field: fieldPath, message: 'Expected NULL after IS [NOT].' });
        return false;
      }
      return true;
    }

    const isNot = matchIdentKeyword('NOT');
    if (matchIdentKeyword('LIKE')) {
      const pattern = consume();
      if (!pattern || pattern.type !== 'STRING') {
        errors.push({ code: 'SCHEMA_ERROR', field: fieldPath, message: 'LIKE requires a single-quoted string pattern.' });
        return false;
      }
      if (fieldType !== 'string' && fieldType !== 'other') {
        errors.push({
          code: 'SCHEMA_ERROR',
          field: fieldPath,
          message: `Type mismatch: operator LIKE is only supported on text fields, not "${identTok.value}" (${fieldType}).`,
        });
        return false;
      }
      const wildcardCount = (pattern.value.match(/%/g) ?? []).length;
      if (/%%/.test(pattern.value) || wildcardCount > SQL_COMPLEXITY_LIMITS.maxLikeWildcards) {
        errors.push({
          code: 'SCHEMA_ERROR',
          field: fieldPath,
          message: `LIKE pattern "${pattern.value}" contains excessive or consecutive wildcards (max ${SQL_COMPLEXITY_LIMITS.maxLikeWildcards}).`,
        });
        return false;
      }
      return true;
    }

    if (matchIdentKeyword('IN')) {
      const open = consume();
      if (!open || open.type !== 'LPAREN') {
        errors.push({ code: 'SCHEMA_ERROR', field: fieldPath, message: 'IN requires a parenthesized literal list.' });
        return false;
      }
      let count = 0;
      while (true) {
        const val = consume();
        if (!val || (val.type !== 'STRING' && val.type !== 'NUMBER')) {
          errors.push({ code: 'SCHEMA_ERROR', field: fieldPath, message: 'IN list must contain string or numeric literals.' });
          return false;
        }
        const typeErr = checkLiteralTypeCompatibility(identTok.value, fieldType, val, fieldPath);
        if (typeErr) {
          errors.push(typeErr);
          return false;
        }
        count++;
        if (count > SQL_COMPLEXITY_LIMITS.maxInItems) {
          errors.push({
            code: 'SCHEMA_ERROR',
            field: fieldPath,
            message: `IN (...) list exceeds maximum of ${SQL_COMPLEXITY_LIMITS.maxInItems} items.`,
          });
          return false;
        }
        const next = peek();
        if (next?.type === 'COMMA') {
          consume();
          continue;
        }
        if (next?.type === 'RPAREN') {
          consume();
          break;
        }
        errors.push({ code: 'SCHEMA_ERROR', field: fieldPath, message: 'Malformed IN (...) literal list.' });
        return false;
      }
      return count > 0;
    }

    if (isNot) {
      errors.push({ code: 'SCHEMA_ERROR', field: fieldPath, message: 'NOT is only permitted before LIKE, IN, or NULL.' });
      return false;
    }

    const op = consume();
    if (!op || op.type !== 'OP') {
      errors.push({
        code: 'SCHEMA_ERROR',
        field: fieldPath,
        message: `Expected comparison operator after field "${identTok.value}".`,
      });
      return false;
    }

    const literal = consume();
    if (!literal || (literal.type !== 'STRING' && literal.type !== 'NUMBER')) {
      errors.push({
        code: 'SCHEMA_ERROR',
        field: fieldPath,
        message: `Expected string or number literal after "${identTok.value} ${op.value}".`,
      });
      return false;
    }

    const typeErr = checkLiteralTypeCompatibility(identTok.value, fieldType, literal, fieldPath);
    if (typeErr) {
      errors.push(typeErr);
      return false;
    }

    return true;
  }

  const parsed = parseExpr(1);
  if (parsed && cursor < tokens.length) {
    errors.push({
      code: 'SQL_INJECTION',
      field: fieldPath,
      message: `Unexpected trailing token "${tokens[cursor].value}" in whereClause.`,
    });
  }

  return errors;
}

function mapZodIssues(issues: z.core.$ZodIssue[]): ValidationErrorDetail[] {
  return issues.map((issue) => ({
    code: 'SCHEMA_ERROR',
    field: issue.path.length > 0 ? issue.path.join('.') : undefined,
    message: issue.message,
  }));
}

export interface ValidateToolCallOptions {
  allowUnlistedSchemaFields?: boolean;
}

/**
 * Validates and parses a raw AI tool call (object or JSON string) through Zod schema
 * validation, spatial parameter bounds checking, and type-aware SQL allowlist verification.
 */
export function validateRawToolCallInput(
  raw: unknown,
  layerSchemas?: Partial<Record<LayerId, LayerFieldSchema>>,
  options?: ValidateToolCallOptions
): ValidationResult {
  const resolveFieldSchema = (layerId: LayerId): LayerFieldSchema => {
    const supplied = layerSchemas?.[layerId];
    if (options?.allowUnlistedSchemaFields) {
      return supplied ?? DEFAULT_FIELD_TYPES;
    }
    return intersectLayerFieldSchema(supplied);
  };
  let payload: unknown = raw;

  if (typeof raw === 'string') {
    try {
      payload = JSON.parse(raw);
    } catch (err) {
      return {
        ok: false,
        toolName: 'unknown',
        rawArgs: raw,
        errors: [
          {
            code: 'MALFORMED_JSON',
            message: err instanceof Error ? `Invalid tool-call JSON: ${err.message}` : 'Invalid tool-call JSON.',
          },
        ],
      };
    }
  }

  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    return {
      ok: false,
      toolName: 'unknown',
      rawArgs: payload,
      errors: [{ code: 'SCHEMA_ERROR', message: 'Tool call payload must be a JSON object.' }],
    };
  }

  const obj = payload as Record<string, unknown>;
  const toolName = typeof obj.name === 'string' ? obj.name : '';
  let rawArgs: unknown = obj.arguments;

  if (!toolName) {
    return {
      ok: false,
      toolName: 'unknown',
      rawArgs,
      errors: [{ code: 'SCHEMA_ERROR', field: 'name', message: 'Tool call must include a non-empty "name" string.' }],
    };
  }

  if (typeof rawArgs === 'string') {
    try {
      rawArgs = JSON.parse(rawArgs);
    } catch (err) {
      return {
        ok: false,
        toolName,
        rawArgs: obj.arguments,
        errors: [
          {
            code: 'MALFORMED_JSON',
            field: 'arguments',
            message: err instanceof Error ? `Malformed tool arguments JSON: ${err.message}` : 'Malformed tool arguments JSON.',
          },
        ],
      };
    }
  }

  switch (toolName) {
    case 'filterFeatureLayer': {
      const parsed = FilterFeatureLayerArgsSchema.safeParse(rawArgs);
      if (!parsed.success) {
        return {
          ok: false,
          toolName,
          rawArgs,
          errors: mapZodIssues(parsed.error.issues),
        };
      }
      const fieldSchema = resolveFieldSchema(parsed.data.layerId);
      const sqlErrors = validateWhereClause(parsed.data.whereClause, 'arguments.whereClause', fieldSchema);
      if (sqlErrors.length > 0) {
        return {
          ok: false,
          toolName,
          rawArgs,
          errors: sqlErrors,
        };
      }
      return {
        ok: true,
        toolCall: { name: 'filterFeatureLayer', arguments: parsed.data },
      };
    }

    case 'runSpatialBufferQuery': {
      const parsed = RunSpatialBufferQueryArgsSchema.safeParse(rawArgs);
      if (!parsed.success) {
        return {
          ok: false,
          toolName,
          rawArgs,
          errors: mapZodIssues(parsed.error.issues),
        };
      }

      const boundsErrors: ValidationErrorDetail[] = [];
      const { lat, lon, radiusMeters } = parsed.data;

      if (lat < SPATIAL_BOUNDS.minLat || lat > SPATIAL_BOUNDS.maxLat) {
        boundsErrors.push({
          code: 'OUT_OF_BOUNDS',
          field: 'arguments.lat',
          message: `Latitude ${lat} is out of bounds [${SPATIAL_BOUNDS.minLat}, ${SPATIAL_BOUNDS.maxLat}].`,
        });
      }
      if (lon < SPATIAL_BOUNDS.minLon || lon > SPATIAL_BOUNDS.maxLon) {
        boundsErrors.push({
          code: 'OUT_OF_BOUNDS',
          field: 'arguments.lon',
          message: `Longitude ${lon} is out of bounds [${SPATIAL_BOUNDS.minLon}, ${SPATIAL_BOUNDS.maxLon}].`,
        });
      }
      if (radiusMeters < SPATIAL_BOUNDS.minRadiusMeters || radiusMeters > SPATIAL_BOUNDS.maxRadiusMeters) {
        boundsErrors.push({
          code: 'OUT_OF_BOUNDS',
          field: 'arguments.radiusMeters',
          message: `radiusMeters (${radiusMeters} m) must be between ${SPATIAL_BOUNDS.minRadiusMeters} m and ${SPATIAL_BOUNDS.maxRadiusMeters} m (50 km).`,
        });
      }

      if (boundsErrors.length > 0) {
        return {
          ok: false,
          toolName,
          rawArgs,
          errors: boundsErrors,
        };
      }

      return {
        ok: true,
        toolCall: { name: 'runSpatialBufferQuery', arguments: parsed.data },
      };
    }

    case 'generateSolutionConfig': {
      const parsed = GenerateSolutionConfigArgsSchema.safeParse(rawArgs);
      if (!parsed.success) {
        return {
          ok: false,
          toolName,
          rawArgs,
          errors: mapZodIssues(parsed.error.issues),
        };
      }

      const filterErrors: ValidationErrorDetail[] = [];
      parsed.data.activeFilters.forEach((f, idx) => {
        const fieldSchema = resolveFieldSchema(f.layerId);
        const errs = validateWhereClause(f.whereClause, `arguments.activeFilters[${idx}].whereClause`, fieldSchema);
        filterErrors.push(...errs);
      });

      if (filterErrors.length > 0) {
        return {
          ok: false,
          toolName,
          rawArgs,
          errors: filterErrors,
        };
      }

      return {
        ok: true,
        toolCall: { name: 'generateSolutionConfig', arguments: parsed.data },
      };
    }

    default:
      return {
        ok: false,
        toolName,
        rawArgs,
        errors: [
          {
            code: 'UNKNOWN_TOOL',
            field: 'name',
            message: `Tool "${toolName}" is not registered in the ArcGIS Solutions tool catalog.`,
          },
        ],
      };
  }
}

/**
 * Extracts raw tool calls and optional assistant notes from structured JSON
 * responses returned by WebLLM / Ollama JSON mode (handling markdown fences
 * and both `{name, arguments}` and `{function: {name, arguments}}` shapes).
 */
export function parseStructuredLLMResponse(content: string): { rawToolCalls: unknown[]; note?: string } {
  const trimmed = content.trim();
  if (!trimmed) {
    return { rawToolCalls: [], note: 'Empty model response.' };
  }

  const fenceMatch = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;

  let parsed: unknown;
  try {
    parsed = JSON.parse(candidate);
  } catch {
    const startIdx = candidate.indexOf('{');
    const endIdx = candidate.lastIndexOf('}');
    if (startIdx >= 0 && endIdx > startIdx) {
      try {
        parsed = JSON.parse(candidate.slice(startIdx, endIdx + 1));
      } catch {
        return { rawToolCalls: [], note: trimmed };
      }
    } else {
      return { rawToolCalls: [], note: trimmed };
    }
  }

  const normalizeCall = (entry: unknown): unknown => {
    if (typeof entry === 'object' && entry !== null && 'function' in entry) {
      const fn = (entry as { function?: { name?: unknown; arguments?: unknown } }).function;
      return { name: fn?.name, arguments: fn?.arguments };
    }
    return entry;
  };

  if (Array.isArray(parsed)) {
    return { rawToolCalls: parsed.map(normalizeCall) };
  }

  if (typeof parsed === 'object' && parsed !== null) {
    const obj = parsed as {
      tool_calls?: unknown;
      toolCalls?: unknown;
      assistant_note?: unknown;
      note?: unknown;
      name?: unknown;
      arguments?: unknown;
    };
    const note =
      typeof obj.assistant_note === 'string'
        ? obj.assistant_note
        : typeof obj.note === 'string'
          ? obj.note
          : undefined;

    const list = Array.isArray(obj.tool_calls)
      ? obj.tool_calls
      : Array.isArray(obj.toolCalls)
        ? obj.toolCalls
        : null;

    if (list) {
      return { rawToolCalls: list.map(normalizeCall), note };
    }

    if (typeof obj.name === 'string') {
      return { rawToolCalls: [{ name: obj.name, arguments: obj.arguments }], note };
    }

    return { rawToolCalls: [], note };
  }

  return { rawToolCalls: [], note: trimmed };
}
