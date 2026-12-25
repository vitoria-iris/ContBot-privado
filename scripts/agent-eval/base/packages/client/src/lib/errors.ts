export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** The refusals people read in words of their own; any other code reads the plain line. */
const KNOWN: Record<string, string> = {
  "board.not_found": "errors.boards.notFound",
  "board.full": "errors.boards.full",
};

export const hasWordsFor = (code: string) => Object.hasOwn(KNOWN, code);

export const errorText = (t: (key: string) => string, error: unknown) =>
  t((error instanceof ApiError && KNOWN[error.code]) || "errors.generic");
