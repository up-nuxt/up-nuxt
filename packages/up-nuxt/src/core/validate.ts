export function isOptions(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function conflicts(
  standalone: unknown,
  overrides: Record<string, unknown>,
  path = '',
): string[] {
  if (!isOptions(standalone)) return []
  return Object.entries(overrides).flatMap(([key, next]) => {
    const previous = standalone[key]
    if (previous === undefined || next === undefined || previous === next) return []
    const field = path ? `${path}.${key}` : key
    return isOptions(previous) && isOptions(next) ? conflicts(previous, next, field) : [field]
  })
}
