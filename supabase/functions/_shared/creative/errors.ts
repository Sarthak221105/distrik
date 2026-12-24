export class ImageProviderError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly retryable = false,
    /** The service took the job, so it has probably been paid for. */
    readonly charged = false,
  ) {
    super(message);
    this.name = "ImageProviderError";
  }
}
