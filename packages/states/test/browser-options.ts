import { browserExecutable } from '../../../tooling/test/browser'

const executablePath = await browserExecutable()

export const browserOptions = {
  type: 'chromium' as const,
  launch: executablePath ? { executablePath } : {},
}
