/**
 * Minimal, comment-preserving edits to JSONC editor settings files
 * (VS Code / Cursor `settings.json`).
 *
 * Internal module: not exported from the package entry points.
 */

import { createRequire } from 'module';
import type { FormattingOptions, ParseError } from 'jsonc-parser';

type JsoncParser = typeof import('jsonc-parser');

let jsoncParser: JsoncParser | undefined;

/**
 * jsonc-parser's `main` is a UMD bundle whose named exports Node's ESM loader
 * cannot always detect, so load it through `require` for reliable interop.
 * Loaded on first use so importing this package never fails because of it.
 */
function jsonc(): JsoncParser {
  jsoncParser ??= createRequire(import.meta.url)('jsonc-parser') as JsoncParser;
  return jsoncParser;
}

export type SettingsEdit =
  { ok: true; text: string; changed: boolean } | { ok: false; reason: string };

type ParsedSettings =
  { ok: true; text: string; settings: Record<string, unknown> } | { ok: false; reason: string };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Parse settings text as JSONC (comments and trailing commas allowed).
 * Empty or whitespace-only text is treated as `{}`. Any parse error, or a
 * top-level value that is not an object, is reported as a failure.
 */
function parseSettings(text: string): ParsedSettings {
  const source = text.trim() === '' ? '{}\n' : text;
  const errors: ParseError[] = [];
  const value: unknown = jsonc().parse(source, errors, {
    allowTrailingComma: true,
    disallowComments: false,
    allowEmptyContent: false,
  });

  if (errors.length > 0) {
    const first = errors[0];
    return {
      ok: false,
      reason: `settings file is not valid JSONC (${jsonc().printParseErrorCode(first.error)} at offset ${first.offset})`,
    };
  }
  if (!isPlainObject(value)) {
    return { ok: false, reason: 'settings file does not contain a top-level JSON object' };
  }
  return { ok: true, text: source, settings: value };
}

/**
 * Infer indentation and line endings from the existing file so inserted
 * properties match it.
 */
function detectFormatting(text: string): FormattingOptions {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const indent = /^([ \t]+)\S/m.exec(text)?.[1];
  if (indent?.startsWith('\t')) {
    return { insertSpaces: false, tabSize: 1, eol };
  }
  const tabSize = indent ? Math.min(Math.max(indent.length, 1), 8) : 2;
  return { insertSpaces: true, tabSize, eol };
}

function readSchemaMap(
  settings: Record<string, unknown>,
  settingsKey: string,
): { ok: true; map: Record<string, unknown> | undefined } | { ok: false; reason: string } {
  const current = settings[settingsKey];
  if (current === undefined) {
    return { ok: true, map: undefined };
  }
  if (!isPlainObject(current)) {
    return { ok: false, reason: `"${settingsKey}" is not a JSON object` };
  }
  return { ok: true, map: current };
}

/**
 * Set `settings[settingsKey][mappingKey] = patterns`, changing nothing else in the text.
 */
export function setSchemaMapping(
  text: string,
  settingsKey: string,
  mappingKey: string,
  patterns: string[],
): SettingsEdit {
  const parsed = parseSettings(text);
  if (!parsed.ok) {
    return parsed;
  }
  const existing = readSchemaMap(parsed.settings, settingsKey);
  if (!existing.ok) {
    return existing;
  }

  const current = existing.map?.[mappingKey];
  if (
    Array.isArray(current) &&
    current.length === patterns.length &&
    current.every((value, index) => value === patterns[index])
  ) {
    return { ok: true, text, changed: false };
  }

  const edits = jsonc().modify(parsed.text, [settingsKey, mappingKey], patterns, {
    formattingOptions: detectFormatting(parsed.text),
  });
  return { ok: true, text: jsonc().applyEdits(parsed.text, edits), changed: true };
}

/**
 * Remove every key in `mappingKeys` from `settings[settingsKey]`, and remove
 * `settingsKey` itself if it ends up empty. Comments and formatting elsewhere
 * are preserved. Missing keys are not an error.
 */
export function removeSchemaMappings(
  text: string,
  settingsKey: string,
  mappingKeys: string[],
): SettingsEdit {
  const parsed = parseSettings(text);
  if (!parsed.ok) {
    return parsed;
  }
  const existing = readSchemaMap(parsed.settings, settingsKey);
  if (!existing.ok) {
    return existing;
  }
  const map = existing.map;
  const present = mappingKeys.filter((key) => map !== undefined && Object.hasOwn(map, key));
  if (map === undefined || present.length === 0) {
    return { ok: true, text, changed: false };
  }

  const formattingOptions = detectFormatting(parsed.text);
  let updated = parsed.text;
  for (const key of present) {
    updated = jsonc().applyEdits(
      updated,
      jsonc().modify(updated, [settingsKey, key], undefined, { formattingOptions }),
    );
  }

  const remaining = Object.keys(map).filter((key) => !present.includes(key));
  if (remaining.length === 0) {
    updated = jsonc().applyEdits(
      updated,
      jsonc().modify(updated, [settingsKey], undefined, { formattingOptions }),
    );
  }
  return { ok: true, text: updated, changed: true };
}
