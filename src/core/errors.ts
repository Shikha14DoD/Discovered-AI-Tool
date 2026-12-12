// The one error the screen shows to the office manager as written.

/**
 * The file cannot be processed at all: it is empty, it is not a CSV or
 * Excel file, or it has no Status column. The message is shown to the
 * office manager as written.
 */
export class ExportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExportError';
  }
}
