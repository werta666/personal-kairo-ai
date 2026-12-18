const UNIT_MULTIPLIERS: Record<string, number> = {
  '': 1,
  k: 1_000,
  ki: 1_024,
  m: 1_000_000,
  mi: 1_048_576,
  w: 10_000,
  万: 10_000,
}

const MAX_TOKEN_LIMIT = 1_000_000_000

/**
 * Parses a token count string supporting plain integers and multi-unit suffixes
 * such as "65536", "65,536", "384K", "64Ki", "1M", "1.5M", "20万".
 */
export function parseTokenCount(raw: string): number | null {
  let cleaned = raw.trim().replace(/[,_\s]+/g, '')
  if (!cleaned) return null
  cleaned = cleaned.replace(/(?:tokens?|tok|t)$/i, '')
  const match = /^(\d+(?:\.\d+)?)(ki|mi|k|m|w|万)?$/i.exec(cleaned)
  if (!match) return null

  const num = Number(match[1])
  if (!Number.isFinite(num)) return null
  const unit = (match[2] || '').toLowerCase()
  const mult = UNIT_MULTIPLIERS[unit]
  if (!mult) return null

  const value = Math.round(num * mult)
  if (!Number.isFinite(value) || value < 1 || value > MAX_TOKEN_LIMIT) {
    return null
  }
  return value
}

function trimDecimalZeros(s: string): string {
  return s.replace(/\.0+$/, '').replace(/(\.\d*[1-9])0+$/, '$1')
}

/**
 * Formats a token count for pre-filling custom inputs without losing exactness.
 */
export function formatTokenInput(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) return ''
  const n = Math.round(tokens)
  if (n >= 1_000_000 && n % 100_000 === 0) {
    return `${trimDecimalZeros((n / 1_000_000).toFixed(1))}M`
  }
  if (n >= 1_000 && n % 1_000 === 0) {
    return `${n / 1_000}K`
  }
  return String(n)
}

/**
 * Formats a token count for compact UI badges (e.g., 65.5K, 384K, 1M).
 */
export function formatTokenCompact(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) return '0'
  const n = Math.round(tokens)
  if (n >= 1_000_000) {
    return `${trimDecimalZeros((n / 1_000_000).toFixed(2))}M`
  }
  if (n >= 1_000) {
    return `${trimDecimalZeros((n / 1_000).toFixed(1))}K`
  }
  return String(n)
}
