import type { UpDiagnostic } from '../contracts/index.js'

export type DiagnosticInput = Omit<UpDiagnostic, 'module' | 'severity'>

export function diagnostic(
  module: string,
  severity: UpDiagnostic['severity'],
  input: DiagnosticInput,
): UpDiagnostic {
  return Object.freeze({
    ...input,
    module,
    severity,
    ...(input.paths && { paths: Object.freeze([...input.paths]) }),
  })
}

export function formatDiagnostic(item: UpDiagnostic): string {
  const paths = item.paths?.map((path) => `\n  ${path}`).join('') ?? ''
  return `[${item.code}] ${item.message}${paths}`
}

export class UpNuxtError extends Error {
  readonly diagnostic: UpDiagnostic

  constructor(module: string, input: DiagnosticInput) {
    const item = diagnostic(module, 'error', input)
    super(`[${module}] ${formatDiagnostic(item)}`)
    this.name = 'UpNuxtError'
    this.diagnostic = item
  }
}
