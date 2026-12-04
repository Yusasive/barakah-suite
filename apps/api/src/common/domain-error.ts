export class DomainError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    message: string,
    readonly errors?: Array<{ path: string; message: string; code: string }>,
  ) {
    super(message);
  }
}
