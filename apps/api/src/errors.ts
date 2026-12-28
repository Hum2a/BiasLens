export class ApiError extends Error {
  status: number;
  code: string;
  hint?: string;
  retryable?: boolean;
  extra?: Record<string, unknown>;
  retryAfter?: number;

  constructor(status: number, code: string, detail: string, opts: { hint?: string; retryable?: boolean; extra?: Record<string, unknown>; retryAfter?: number } = {}) {
    super(detail);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.hint = opts.hint;
    this.retryable = opts.retryable;
    this.extra = opts.extra;
    this.retryAfter = opts.retryAfter;
  }

  toProblem() {
    return {
      type: `https://biaslens.humza.website/problems/${this.code.toLowerCase()}`,
      title: this.code.replace(/_/g, " ").toLowerCase(),
      status: this.status,
      detail: this.message,
      code: this.code,
      ...(this.hint ? { hint: this.hint } : {}),
      ...(this.retryable !== undefined ? { retryable: this.retryable } : {}),
      ...(this.extra ?? {}),
    };
  }
}

export function validationError(issues: unknown): ApiError {
  return new ApiError(400, "VALIDATION_ERROR", "Request validation failed", {
    hint: "Check the field types and required values against the OpenAPI spec or tool schema.",
    extra: { issues },
  });
}
