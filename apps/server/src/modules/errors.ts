export class DomainError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly retryAfter?: number,
  ) {
    super(message);
  }
}

export function checkRevision(resource: { revision: number }, revision: number) {
  if (resource.revision !== revision) {
    throw new DomainError(409, "REVISION_CONFLICT", "The resource changed. Reload it and try again.");
  }
}
