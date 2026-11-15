import { parse as parseYaml } from "yaml"

export type Fields = Record<string, unknown>

// Split "---" frontmatter from a Markdown body. Throws on malformed YAML so the
// caller can record the file as an error instead of dropping it silently.
export function splitFrontmatter(src: string): { data: Fields; body: string } {
  const text = src.replace(/^﻿/, "")
  if (!text.startsWith("---\n") && !text.startsWith("---\r\n")) {
    throw new Error("missing frontmatter (file must start with ---)")
  }
  const rest = text.slice(text.indexOf("\n") + 1)
  const end = rest.search(/^---\s*$/m)
  if (end < 0) throw new Error("frontmatter is not closed with ---")
  const yamlText = rest.slice(0, end)
  const body = rest.slice(end).replace(/^---\s*\r?\n?/, "")
  const data = parseMapping(yamlText)
  return { data, body }
}

export function parseYamlFile(src: string): Fields {
  return parseMapping(src)
}

function parseMapping(text: string): Fields {
  const value = parseYaml(text)
  if (value === null || value === undefined) return {}
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new Error("expected a mapping at the top level")
  }
  return value as Fields
}

export function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() !== "" ? v.trim() : null
}

export function strList(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []
}

export function bool(v: unknown): boolean {
  return v === true
}
