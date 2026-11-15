// Typed failure for feature code. index.ts turns it into the RPC error the contract declares.
export class FeatureError extends Error {
  readonly type: string
  readonly data: Record<string, unknown>

  constructor(type: string, message: string, data: Record<string, unknown> = {}) {
    super(message)
    this.type = type
    this.data = data
  }
}
