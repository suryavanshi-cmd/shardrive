export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "AppError";
  }
}

export const notFound = (what: string) => new AppError(404, "not_found", `${what} was not found`);
export const badRequest = (message: string) => new AppError(400, "bad_request", message);
export const conflict = (code: string, message: string, details?: unknown) =>
  new AppError(409, code, message, details);
