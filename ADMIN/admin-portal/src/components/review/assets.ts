/**
 * Resolves a stored asset reference to an http(s) URL.
 * Absolute URLs are kept; relative paths (e.g. /uploads/verification/...) are served by the main server,
 * whose base URL comes from the API (`assetBase`). Anything that is not http(s) (javascript:, data:, ...) is dropped.
 */
export function resolveAssetUrl(value: string | null | undefined, assetBase: string): string | null {
  const raw = String(value ?? '').trim()
  if (!raw) return null
  try {
    const url = new URL(raw, `${assetBase.replace(/\/+$/, '')}/`)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : null
  } catch {
    return null
  }
}

/** Parses a posts.tags value (JSON array or comma list) into the comma-separated text shown in the editor. */
export function tagsToText(raw: string | null | undefined): string {
  const text = String(raw ?? '').trim()
  if (!text) return ''
  if (text.startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(text)
      if (Array.isArray(parsed)) {
        return parsed
          .map((item) => String(item ?? '').trim())
          .filter(Boolean)
          .join(', ')
      }
    } catch {
      return text
    }
  }
  return text
}
