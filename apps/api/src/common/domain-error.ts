/** A business-rule failure with a stable machine code (TRD 8.1 and Appendix B). Framework-free so domain code can throw it. */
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
