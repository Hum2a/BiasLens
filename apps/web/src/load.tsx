/** Loading JSON and saying plainly what went wrong when it fails (PRJ-6031). */
import { useState, type ReactNode } from "react";

export class LoadError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly requestId: string | null = null,
    /** The rest of the server's answer, such as the current version in a conflict. */
    readonly body: Record<string, unknown> = {},
  ) {
    super(message);
  }
  /** What to quote when asking for help. */
  get reference() {
    return [this.code, this.requestId].filter(Boolean).join(" ");
  }
}

const isAbort = (e: unknown) => (e as Error)?.name === "AbortError";

export async function getJson<T = any>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch (e) {
    if (isAbort(e)) throw e;
    throw typeof navigator !== "undefined" && navigator.onLine === false ? new LoadError("You appear to be offline.", "OFFLINE") : new LoadError("BiasLens could not be reached.", "UNREACHABLE");
  }
  const requestId = res.headers.get("X-Request-Id");
  let body: any;
  try {
    body = await res.json();
  } catch (e) {
    if (isAbort(e)) throw e;
    throw new LoadError("The answer could not be read.", `HTTP_${res.status}`, requestId);
  }
  if (res.ok) return body as T;
  const code = typeof body?.code === "string" ? body.code : `HTTP_${res.status}`;
  const wait = Number(res.headers.get("Retry-After"));
  const message =
    res.status === 429
      ? `Too many requests. Try again in ${wait > 0 ? `${wait} ${wait === 1 ? "second" : "seconds"}` : "a minute"}.`
      : res.status >= 500
        ? code === "FREE_TIER_BUDGET"
          ? "BiasLens has used up today's free allowance, so nothing new can be saved until tomorrow."
          : code === "KILL_SWITCH"
            ? "This is switched off for now."
            : "Something went wrong on the BiasLens server."
        : (body?.detail ?? body?.title ?? "The request was refused.");
  throw new LoadError(message, code, requestId, body ?? {});
}

export const asLoadError = (e: unknown) => (e instanceof LoadError ? e : new LoadError("Something went wrong in this page.", "PAGE_ERROR"));

function CopyCode({ reference }: { reference: string }) {
  const [state, setState] = useState<"" | "Copied" | "Select the code to copy it">("");
  const copy = () => navigator.clipboard.writeText(reference).then(() => setState("Copied"), () => setState("Select the code to copy it"));
  return (
    <small className="failure__code">
      Error code: <code>{reference}</code>{" "}
      <button type="button" className="link-btn" onClick={() => void copy()}>
        Copy
      </button>{" "}
      <span role="status">{state}</span>
    </small>
  );
}

/** `what` starts the sentence: "Headlines did not load." */
export function Failure({ what, error, onRetry, children }: { what: string; error: LoadError; onRetry?: () => void; children?: ReactNode }) {
  return (
    <div className="state state--error failure" role="alert">
      <p>
        <strong>{what} did not load.</strong> {error.message}
      </p>
      <div className="card__actions">
        {onRetry && (
          <button type="button" className="btn btn--primary" onClick={onRetry}>
            Try again
          </button>
        )}
        {children}
      </div>
      <CopyCode reference={error.reference} />
    </div>
  );
}
