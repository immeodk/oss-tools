import { readFileSync, existsSync } from 'fs';
import { resolve, join, extname } from 'path';
import YAML from 'yaml';
import { verboseLog } from '../core/logging-utils.js';
import { resolveRepositoryPath } from '../core/repo-paths.js';
import type { ResolvedConfig } from '../../types/index.js';

interface LoadConfigOptions {
  config?: string;
  environment?: string;
  env?: string;
}

type ConfigValue = string | number | boolean | null | undefined | ConfigObject | ConfigValue[];
type ConfigObject = { [key: string]: ConfigValue };

/**
 * Deep merge utility for configurations
 * Merges arrays by identity when possible (name, type, id, parameterName)
 */
function deepMergeConfigurations(target: ConfigValue, source: ConfigValue): ConfigValue {
  const isPlainObject = (val: unknown): val is ConfigObject =>
    !!val && typeof val === 'object' && !Array.isArray(val);

  const pickArrayKey = (arr: ConfigValue[]): string | null => {
    for (const item of arr) {
      if (isPlainObject(item)) {
        if (Object.prototype.hasOwnProperty.call(item, 'name')) return 'name';
        if (Object.prototype.hasOwnProperty.call(item, 'type')) return 'type';
        if (Object.prototype.hasOwnProperty.call(item, 'id')) return 'id';
        if (Object.prototype.hasOwnProperty.call(item, 'parameterName')) return 'parameterName';
      }
    }
    return null;
  };

  if (Array.isArray(target) && Array.isArray(source)) {
    const key = pickArrayKey(target) || pickArrayKey(source);
    if (key) {
      const result = [...target.map((x) => (isPlainObject(x) ? { ...x } : x))];
      const index = new Map<ConfigValue, number>();
      result.forEach((item, i) => {
        if (isPlainObject(item) && item[key] !== undefined) index.set(item[key], i);
      });
      for (const srcItem of source) {
        if (isPlainObject(srcItem) && srcItem[key] !== undefined && index.has(srcItem[key])) {
          const i = index.get(srcItem[key])!;
          result[i] = deepMergeConfigurations(result[i], srcItem);
        } else {
          // append new or primitive
          result.push(isPlainObject(srcItem) ? { ...srcItem } : srcItem);
        }
      }
      return result;
    }
    // Primitive arrays or objects without identity keys → union while preserving order
    const seen = new Set<string>();
    const out: ConfigValue[] = [];
    for (const v of [...target, ...source]) {
      const keyStr = typeof v === 'object' ? JSON.stringify(v) : String(v);
      if (!seen.has(keyStr)) {
        seen.add(keyStr);
        out.push(v);
      }
    }
    return out;
  }
  if (isPlainObject(target) && isPlainObject(source)) {
    const out: ConfigObject = { ...target };
    for (const k of Object.keys(source)) {
      const tv = out[k];
      const sv = source[k];
      if (Array.isArray(tv) && Array.isArray(sv)) {
        out[k] = deepMergeConfigurations(tv, sv);
      } else if (isPlainObject(tv) && isPlainObject(sv)) {
        out[k] = deepMergeConfigurations(tv, sv);
      } else {
        out[k] = sv;
      }
    }
    return out;
  }
  // Fallbacks
  if (source === undefined) return target;
  return source;
}

function isObjectLike(val: unknown): val is Record<string, unknown> {
  return !!val && typeof val === 'object';
}

/**
 * Normalize appSettings arrays by merging entries with the same parameterName
 */
function normalizeAppSettingsArrays(node: unknown): void {
  if (!node || typeof node !== 'object') return;
  const container = node as Record<string, unknown>;
  for (const key of Object.keys(container)) {
    const value = container[key];
    if (key === 'appSettings' && Array.isArray(value)) {
      const items: unknown[] = value;
      // Merge items by parameterName and fold orphan entries
      const withParam = items.filter(
        (v): v is Record<string, unknown> => isObjectLike(v) && !!v.parameterName,
      );
      const withoutParam = items.filter(
        (v): v is Record<string, unknown> => isObjectLike(v) && !v.parameterName,
      );
      if (withParam.length === 1 && withoutParam.length >= 1) {
        const base = { ...withParam[0] };
        for (const extra of withoutParam) {
          for (const [k, v] of Object.entries(extra)) {
            if (k !== 'parameterName' && base[k] === undefined && v !== undefined) {
              base[k] = v;
            }
          }
        }
        container[key] = [base];
      } else if (withParam.length > 1) {
        // Merge duplicates by parameterName
        const mergedByParam = new Map<unknown, Record<string, unknown>>();
        for (const item of withParam) {
          const existing = mergedByParam.get(item.parameterName) || {};
          mergedByParam.set(item.parameterName, { ...existing, ...item });
        }
        // Append orphan entries that have parameterName now merged
        container[key] = Array.from(mergedByParam.values());
      }
    } else if (typeof value === 'object') {
      normalizeAppSettingsArrays(value);
    }
  }
}

/**
 * Interpolate string references like ${@path.to.value}
 */
function interpolateReferences(node: unknown, root: unknown): unknown {
  const resolvePath = (root: unknown, pathStr: string): unknown => {
    // Supports dot notation and [index] array access
    const parts: (string | number)[] = [];
    let token = '';
    for (let i = 0; i < pathStr.length; i++) {
      const ch = pathStr[i];
      if (ch === '.') {
        if (token) {
          parts.push(token);
          token = '';
        }
      } else if (ch === '[') {
        if (token) {
          parts.push(token);
          token = '';
        }
        let j = i + 1;
        let idx = '';
        while (j < pathStr.length && pathStr[j] !== ']') {
          idx += pathStr[j++];
        }
        i = j;
        const n = Number(idx.trim());
        parts.push(Number.isFinite(n) ? n : idx.trim().replace(/^['"]|['"]$/g, ''));
      } else {
        token += ch;
      }
    }
    if (token) parts.push(token);
    let cur = root;
    for (const p of parts) {
      if (cur == null) return undefined;
      cur = (cur as Record<string | number, unknown>)[p];
    }
    return cur;
  };

  if (typeof node === 'string') {
    return node.replace(/\$\{@([^}]+)\}/g, (_, expr: string) => {
      const val = resolvePath(root, expr.trim());
      if (val === undefined || val === null) return '';
      if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean')
        return String(val);
      try {
        return JSON.stringify(val);
      } catch {
        return String(val);
      }
    });
  }
  if (Array.isArray(node)) return node.map((v) => interpolateReferences(v, root));
  if (node && typeof node === 'object') {
    const out: Record<string, unknown> = { ...(node as Record<string, unknown>) };
    for (const k of Object.keys(out)) out[k] = interpolateReferences(out[k], root);
    return out;
  }
  return node;
}

/**
 * Load and merge dotpipeline configuration with environment overrides
 */
/**
 * YAML anchors can produce self-referencing structures (`a: &x [*x]`), which
 * would make the recursive merge/interpolation below overflow the stack.
 * Reject them up front with a clear message.
 */
export function assertAcyclic(value: unknown, ancestors: Set<object> = new Set()): void {
  if (value === null || typeof value !== 'object') return;
  if (ancestors.has(value)) {
    throw new Error(
      'Configuration contains a circular YAML alias (an anchor that references itself)',
    );
  }
  ancestors.add(value);
  for (const child of Object.values(value)) {
    assertAcyclic(child, ancestors);
  }
  ancestors.delete(value);
}

export function loadSharedConfiguration(
  options?: LoadConfigOptions,
  isVerbose = false,
): ResolvedConfig {
  const configPathOpt = options?.config;
  let configPath = configPathOpt ? resolve(process.cwd(), configPathOpt) : undefined;

  if (!configPath) {
    // Discover default config file in CWD
    const cwd = process.cwd();
    const yaml = join(cwd, 'dotpipeline.yaml');
    const yml = join(cwd, 'dotpipeline.yml');
    configPath = existsSync(yaml) ? yaml : yml;
    // The discovered config comes from the checkout: don't follow a symlink
    // to a file outside the repository (its content could end up in errors).
    // An explicit --config path is the operator's own choice.
    if (existsSync(configPath)) {
      configPath = resolveRepositoryPath(configPath, 'Configuration file');
    }
  }
  verboseLog({ message: `Loading shared configuration from: ${configPath}`, isVerbose });

  try {
    const content = readFileSync(configPath, 'utf8');
    const ext = extname(configPath).toLowerCase();
    if (ext !== '.yml' && ext !== '.yaml') {
      throw new Error(
        `Invalid shared configuration extension: ${ext}. Only dotpipeline.yaml or dotpipeline.yml are supported.`,
      );
    }
    let parsed: unknown;
    try {
      parsed = YAML.parse(content, { maxAliasCount: 100 });
    } catch (parseError) {
      // The yaml library's message quotes the offending source lines; report
      // only the position so file content never reaches logs.
      const linePos =
        isObjectLike(parseError) && Array.isArray(parseError.linePos)
          ? (parseError.linePos[0] as { line?: number; col?: number } | undefined)
          : undefined;
      const where = linePos?.line ? ` at line ${linePos.line}, column ${linePos.col ?? 1}` : '';
      throw new Error(`Invalid YAML${where}`, { cause: parseError });
    }
    assertAcyclic(parsed);
    const shared = (parsed || {}) as ConfigObject;
    // `-e ""` (e.g. an unset CI variable) must not count as "no environment":
    // that would silently skip the environment's release/main-branch gates.
    const rawEnvName = options?.environment ?? options?.env;
    const envName = rawEnvName === undefined ? undefined : String(rawEnvName).trim();
    if (envName === '') {
      throw new Error('Environment name must not be empty');
    }

    // Enforce that release/feature-branch flags are ONLY set within environments
    if (
      Object.prototype.hasOwnProperty.call(shared, 'requiresRelease') ||
      Object.prototype.hasOwnProperty.call(shared, 'allowFeatureBranchDeployment')
    ) {
      throw new Error(
        'Invalid configuration: requiresRelease and allowFeatureBranchDeployment must be defined inside environments.<env>, not at the root.',
      );
    }

    // If environments is present and environment specified, deep merge overrides
    let merged: ConfigObject = { ...shared };
    const envContainer = shared.environments || shared.environmentOverrides;
    if (envName && envContainer) {
      const envLookup = envName.toLowerCase();
      const matches = Object.keys(envContainer).filter((k) => k.toLowerCase() === envLookup);
      if (matches.length > 1) {
        throw new Error(
          `Environment '${envName}' is ambiguous: ${matches.join(', ')} differ only by case`,
        );
      }
      const matchedKey = matches[0];
      // An unknown name must fail: falling back to the root config would also
      // drop that environment's release/main-branch gates (e.g. `-e prd`
      // instead of `-e prod`).
      if (!matchedKey) {
        throw new Error(
          `Environment '${envName}' is not defined in this configuration. Defined environments: ${Object.keys(envContainer).join(', ') || '(none)'}`,
        );
      }
      if (matchedKey) {
        const overrides = (envContainer as ConfigObject)[matchedKey];
        merged = deepMergeConfigurations(shared, overrides) as ConfigObject;
        // Expose resolved env for downstream logging (non-enumerable)
        Object.defineProperty(merged, '_resolvedEnvName', { value: matchedKey, enumerable: false });

        // Ensure the environment explicitly defines these flags (for both the
        // `environments` and the legacy `environmentOverrides` container)
        {
          if (
            !Object.prototype.hasOwnProperty.call(overrides, 'requiresRelease') ||
            !Object.prototype.hasOwnProperty.call(overrides, 'allowFeatureBranchDeployment')
          ) {
            throw new Error(
              `Invalid configuration: environments.${matchedKey} must define both requiresRelease and allowFeatureBranchDeployment.`,
            );
          }
        }
      }
    }

    // Normalize appSettings arrays
    normalizeAppSettingsArrays(merged);

    // Interpolate string references
    const interpolated = interpolateReferences(merged, merged);
    return interpolated as ResolvedConfig;
  } catch (error) {
    if (isObjectLike(error) && error.code === 'ENOENT') {
      throw new Error(
        `Shared configuration file not found. Expected dotpipeline.yaml or dotpipeline.yml${configPathOpt ? ` at ${configPath}` : ''}.`,
        { cause: error },
      );
    }
    const message = isObjectLike(error) ? error.message : undefined;
    throw new Error(`Failed to load shared configuration from ${configPath}: ${String(message)}`, {
      cause: error,
    });
  }
}
