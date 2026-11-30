import { readFileSync } from 'fs';
import { resolveRepositoryPath } from '../core/repo-paths.js';
import stripJsonComments from 'strip-json-comments';

/**
 * App setting entry with name-value pair
 */
export interface AppSetting {
  name: string;
  value: string;
}

/**
 * Configuration for app settings
 */
export interface AppSettingsConfig {
  path: string;
  parameterName?: string;
  rootAppSettingsFile?: string;
}

/**
 * Generic object type for nested settings
 */
type SettingsValue =
  string | number | boolean | null | undefined | SettingsObject | SettingsValue[];
interface SettingsObject {
  [key: string]: SettingsValue;
}

/**
 * Flattens a nested object into an array of key-value pairs with double underscore separators
 * @param obj - The object to flatten
 * @param prefix - The prefix to use for nested keys
 * @returns Array of flattened key-value pairs
 */
function flattenObject(obj: SettingsObject, prefix = ''): AppSetting[] {
  return Object.entries(obj).reduce((acc: AppSetting[], [key, value]) => {
    // Skip the $schema property
    if (key === '$schema') {
      return acc;
    }

    const newKey = prefix ? `${prefix}__${key}` : key;

    if (value === null || value === undefined) {
      return acc;
    }

    if (Array.isArray(value)) {
      // Handle arrays by creating indexed entries
      return [
        ...acc,
        ...value
          .map((item, index) => {
            if (typeof item === 'object' && item !== null && !Array.isArray(item)) {
              // If array item is an object, flatten it with the indexed key as prefix
              return flattenObject(item as SettingsObject, `${newKey}__${index}`);
            }
            // For primitive values, create a simple indexed entry
            return {
              name: `${newKey}__${index}`,
              value: String(item),
            };
          })
          .flat(),
      ];
    }

    if (typeof value === 'object' && value !== null) {
      return [...acc, ...flattenObject(value as SettingsObject, newKey)];
    }

    return [
      ...acc,
      {
        name: newKey,
        value: String(value), // Convert all values to strings as required by App Service
      },
    ];
  }, []);
}

/**
 * Deep merges two objects, with the second object's properties overriding the first
 * @param target - The base object
 * @param source - The object to merge into the base
 * @returns The merged object
 */
function deepMerge(target: SettingsObject, source: SettingsObject): SettingsObject {
  const result: SettingsObject = { ...target };

  for (const key in source) {
    if (Object.prototype.hasOwnProperty.call(source, key)) {
      const sourceValue = source[key];
      const targetValue = result[key];

      if (sourceValue === null || sourceValue === undefined) {
        result[key] = sourceValue;
      } else if (Array.isArray(sourceValue)) {
        // Arrays replace the target array completely
        result[key] = [...sourceValue];
      } else if (
        typeof sourceValue === 'object' &&
        typeof targetValue === 'object' &&
        targetValue !== null &&
        !Array.isArray(targetValue) &&
        !Array.isArray(sourceValue)
      ) {
        // Recursively merge objects
        result[key] = deepMerge(targetValue as SettingsObject, sourceValue as SettingsObject);
      } else {
        // Primitive values or mismatched types - override
        result[key] = sourceValue;
      }
    }
  }

  return result;
}

function isErrnoException(error: unknown): error is NodeJS.ErrnoException {
  return typeof error === 'object' && error !== null && 'code' in error;
}

/**
 * Loads a JSON settings file
 * @param filePath - Path to the JSON file
 * @returns Parsed JSON object
 */
function loadSettingsFile(filePath: string): SettingsObject {
  // Must stay inside the repository, also after following symlinks: these
  // values are sent to Azure as deployment parameters.
  const absolutePath = resolveRepositoryPath(filePath, 'App settings file');
  try {
    const fileContent = readFileSync(absolutePath, 'utf8');
    // Strip comments before parsing JSON
    const strippedContent = stripJsonComments(fileContent);
    const parsed = JSON.parse(strippedContent);
    return parsed as SettingsObject;
  } catch (error) {
    if (isErrnoException(error) && error.code === 'ENOENT') {
      throw new Error(`App settings file not found: ${filePath}`, { cause: error });
    }
    // Enhanced error message for JSON parsing errors
    if (error instanceof SyntaxError) {
      // Report only the position: V8's message can quote part of the file,
      // and app settings files are where secrets end up.
      const position = /\(line \d+ column \d+\)|position \d+/.exec(error.message)?.[0];
      throw new Error(
        `Invalid JSON in app settings file ${filePath}${position ? ` at ${position.replace(/[()]/g, '')}` : ''}`,
        { cause: error },
      );
    }
    throw error;
  }
}

/**
 * Loads and processes app settings from a JSON file
 * @param filePath - Path to the app settings JSON file
 * @returns Flattened app settings
 */
export function loadAppSettings(filePath: string): AppSetting[] {
  const settings = loadSettingsFile(filePath);
  return flattenObject(settings);
}

/**
 * Loads and merges app settings from a root base file and environment-specific overrides
 * @param rootFilePath - Path to the root/base app settings JSON file
 * @param environmentFilePath - Path to the environment-specific app settings JSON file
 * @returns Flattened merged app settings
 */
export function loadMergedAppSettings(
  rootFilePath: string,
  environmentFilePath: string,
): AppSetting[] {
  const rootSettings = loadSettingsFile(rootFilePath);
  const environmentSettings = loadSettingsFile(environmentFilePath);

  // Merge the settings with environment overriding root
  const mergedSettings = deepMerge(rootSettings, environmentSettings);

  return flattenObject(mergedSettings);
}
