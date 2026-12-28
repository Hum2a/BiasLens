import { readFileSync } from "node:fs";

export interface CliDeps {
  env?: Record<string, string | undefined>;
  fetchImpl?: (input: string, init?: RequestInit) => Promise<Response>;
  stdout?: (line: string) => void;
  stderr?: (line: string) => void;
  sleep?: (ms: number) => Promise<void>;
  /** Override for tests to keep retry tests fast. */
  retryBaseMs?: number;
}

export const CLI_VERSION = "1.0.0";
export const DEFAULT_BASE_URL = "https://biaslens.humza.website";

class CliError extends Error {
  status?: number;
  code?: string;
  hint?: string;
  constructor(message: string, opts: { status?: number; code?: string; hint?: string } = {}) {
    super(message);
    this.name = "CliError";
    this.status = opts.status;
    this.code = opts.code;
    this.hint = opts.hint;
  }
}

interface Parsed {
  positionals: string[];
  options: Record<string, string | boolean>;
}

const BOOL_FLAGS = new Set(["json", "allow-risky", "all", "help", "version", "include-expired", "no-retry", "explain"]);

function parseArgs(args: string[]): Parsed {
  const positionals: string[] = [];
  const options: Record<string, string | boolean> = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--") {
      positionals.push(...args.slice(i + 1));
      break;
    }
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      const rawName = eq >= 0 ? a.slice(2, eq) : a.slice(2);
      const name = rawName.toLowerCase();
      if (!/^[a-z][a-z0-9-]*$/.test(name)) throw new CliError(`Invalid option --${rawName}`);
      if (eq >= 0) {
        options[name] = a.slice(eq + 1);
      } else if (BOOL_FLAGS.has(name)) {
        options[name] = true;
      } else {
        const next = args[i + 1];
        if (next === undefined || next.startsWith("--")) throw new CliError(`Option --${name} requires a value`);
        options[name] = next;
        i++;
      }
    } else if (a === "-h") {
      options.help = true;
    } else if (a === "-V") {
      options.version = true;
    } else if (a.startsWith("-")) {
      throw new CliError(`Unknown option ${a}`);
    } else {
      positionals.push(a);
    }
  }
  return { positionals, options };
}

function usage(): string {
  return `biaslens ${CLI_VERSION} — headline engine CLI for agents and operators

Usage: biaslens <command> [args] [options]

Environment:
  BIASLENS_BASE_URL   API base URL (default: ${DEFAULT_BASE_URL})
  BIASLENS_API_KEY    Agent API key for write commands (never pass keys as args)

Read commands (no key needed):
  search [query]                 Search stories (--preset --topic --source --limit --mode --cursor)
  pick                           One-call best story + meme brief (--preset --allow-risky --exclude id,id --mode)
  rank                           Ranked list with explanations (--preset --limit --mode)
  get <story|cluster id>         Dossier (--mode compact|full)
  brief <story|cluster id>       MemeBrief v1 (--preset --mode)
  health                         Service health/freshness/kill switches

Account / claim commands (need BIASLENS_API_KEY):
  claim <id>                     Claim a story (--intent meme|research|other --ttl seconds --idempotency-key)
  release <claimId>              Release your claim
  heartbeat <claimId>            Extend your claim (--ttl seconds)
  claims                         List your claims (--all --status active|released|expired|converted)
  feedback <storyId>             Submit feedback (--reason dud|stale|risky|duplicate|great|unsafe|wrong_facts|other
                                 --outcome posted|draft|rejected --url <postedUrl> --claim <claimId> --note)
  report <storyId>               Report an issue (--issue wrong_facts|stale|unsafe|duplicate|other --note)
  handoff <storyId>              Create meme handoff (--claim <claimId> --preset --format)

Utility:
  caption validate <text>        Validate caption guardrails (or --file path)
  completions bash|zsh|powershell  Print shell completion script
  version | help

Global options:
  --base <url>     Override API base URL (prefer BIASLENS_BASE_URL)
  --json           Machine-readable JSON output
  --no-retry       Disable automatic retry on 429/5xx/network errors

Examples:
  biaslens pick --preset meme-hunt --json
  export BIASLENS_API_KEY=...   # from secure vault, never commit it
  biaslens claim st_abc123 --intent meme --ttl 1800
  biaslens brief st_abc123
  biaslens handoff st_abc123 --claim clm_abc123 --format headline-remix
  biaslens feedback st_abc123 --reason great --outcome posted --url https://example.com/p/1
  biaslens caption validate "The news cycle has outdone itself again today. #news"

Exit codes: 0 ok, 1 error/usage, 2 API error, 3 network error.
`;
}

const RETRY_STATUSES = new Set([429, 500, 502, 503, 504]);
const MAX_ATTEMPTS = 3;

function newIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return `cli-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function buildQuery(params: Record<string, string | number | boolean | undefined>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === "" || v === false) continue;
    q.set(k, String(v));
  }
  const s = q.toString();
  return s ? `?${s}` : "";
}

function requirePositional(p: Parsed, name: string, min = 1): string[] {
  if (p.positionals.length < min) throw new CliError(`Missing required argument: ${name}`);
  return p.positionals;
}

function opt(p: Parsed, name: string): string | undefined {
  const v = p.options[name];
  return typeof v === "string" ? v : undefined;
}

function bool(p: Parsed, name: string): boolean {
  return p.options[name] === true;
}

function pickString(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v : fallback;
}

function fmtScore(n: unknown): string {
  return typeof n === "number" ? String(n) : "?";
}

function formatSearch(data: any): string {
  const items = Array.isArray(data.items) ? data.items : [];
  if (items.length === 0) return "No stories found.";
  return [
    ...items.map((it: any) => {
      const st = it.story ?? {};
      const sc = st.scores ?? {};
      return `${st.id}  [${st.sourceName ?? st.sourceId ?? "?"}]  ${st.title ?? ""}\n   memo ${fmtScore(sc.memeability)}  fresh ${fmtScore(sc.freshness)}  buzz ${fmtScore(sc.virality)}  risk ${fmtScore(sc.risk)}  lean ${fmtScore(sc.bias)}${it.claim ? `  claimed=${it.claim.agent}` : ""}`;
    }),
    data.nextCursor ? `\nNext cursor: ${data.nextCursor}` : "",
    `Total: ${data.total ?? items.length}`,
  ]
    .filter(Boolean)
    .join("\n");
}

function formatRank(data: any): string {
  const items = Array.isArray(data.items) ? data.items : [];
  return [
    `Preset: ${data.preset} (${data.presetVersion ?? "?"}) — ranked ${items.length}${data.excludedCount ? `, ${data.excludedCount} excluded` : ""}`,
    ...items.map((it: any) => `#${it.rank} ${it.storyId}  ${it.composite}  ${it.headline}\n   ${it.explanation ?? ""}`),
  ].join("\n");
}

function formatBrief(brief: any): string {
  if (!brief) return "(no brief)";
  return [
    `Headline: ${brief.headline}`,
    `Source: ${brief.source?.name ?? "?"} — ${brief.source?.url ?? ""}`,
    `Attribution: ${brief.attributionLine}`,
    `Risk: ${brief.risk?.level}${brief.risk?.flags?.length ? ` (${brief.risk.flags.join(", ")})` : ""}`,
    `Rights: excerptMax=${brief.rights?.excerptMaxChars}, imageRights=${brief.rights?.imageRights}, assets=${(brief.rights?.allowedAssetSources ?? []).join("/")}`,
    `Angles: ${(brief.angles ?? []).map((a: any) => `${a.id} [${a.safety}]`).join(", ")}`,
    `Formats: ${(brief.suggestedFormats ?? []).join(", ")}`,
    `Captions:\n${(brief.captionDrafts ?? []).map((c: any) => `  - (${c.style}) ${c.text}`).join("\n")}`,
    brief.deepLink ? `Deep link: ${brief.deepLink}` : "",
    `Brief: ${brief.briefId} expires ${brief.expiresAt}`,
  ]
    .filter(Boolean)
    .join("\n");
}

function completions(shell: string): string {
  const commands = "search pick rank get brief health claim release heartbeat claims feedback report handoff caption completions version help";
  if (shell === "bash") {
    return `# BiasLens bash completions — add to ~/.bashrc: eval "$(biaslens completions bash)"
_biaslens_completions() {
  local cur="\${COMP_WORDS[COMP_CWORD]}"
  if [ "$COMP_CWORD" -eq 1 ]; then
    COMPREPLY=( $(compgen -W "${commands}" -- "$cur") )
  fi
}
complete -F _biaslens_completions biaslens
`;
  }
  if (shell === "zsh") {
    return `# BiasLens zsh completions — add to ~/.zshrc: eval "$(biaslens completions zsh)"
_biaslens() {
  local -a cmds
  cmds=(${commands})
  _describe 'command' cmds
}
compdef _biaslens biaslens
`;
  }
  if (shell === "powershell") {
    return `# BiasLens PowerShell completions — add to $PROFILE: biaslens completions powershell | Out-String | Invoke-Expression
Register-ArgumentCompleter -Native -CommandName biaslens -ScriptBlock {
  param($wordToComplete, $commandAst, $cursorPosition)
  $cmds = @(${commands.split(" ").map((c) => `'${c}'`).join(",")})
  $cmds | Where-Object { $_ -like "$wordToComplete*" } | ForEach-Object { [System.Management.Automation.CompletionResult]::new($_, $_, 'ParameterValue', $_) }
}
`;
  }
  throw new CliError(`Unsupported shell '${shell}'. Use bash, zsh or powershell.`);
}

export async function runCli(argv: string[], deps: CliDeps = {}): Promise<number> {
  const env = deps.env ?? {};
  const out = deps.stdout ?? ((s: string) => console.log(s));
  const err = deps.stderr ?? ((s: string) => console.error(s));
  const fetchImpl = deps.fetchImpl ?? ((input, init) => fetch(input, init));
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const retryBaseMs = deps.retryBaseMs ?? 300;

  let parsed: Parsed;
  try {
    parsed = parseArgs(argv.slice(2));
  } catch (e) {
    err((e as Error).message);
    err("Run `biaslens help` for usage.");
    return 1;
  }
  if (bool(parsed, "version")) {
    out(`biaslens-cli ${CLI_VERSION}`);
    return 0;
  }
  const command = parsed.positionals[0];
  if (!command || command === "help" || bool(parsed, "help")) {
    out(usage());
    return 0;
  }
  const base = (opt(parsed, "base") ?? env.BIASLENS_BASE_URL ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(base)) {
    err("--base/BIASLENS_BASE_URL must be an http(s) URL");
    return 1;
  }
  const jsonOut = bool(parsed, "json");
  const retry = !bool(parsed, "no-retry");
  const apiKey = env.BIASLENS_API_KEY;

  async function request(method: "GET" | "POST", path: string, opts: { body?: unknown; idempotencyKey?: string; auth?: boolean } = {}): Promise<any> {
    const url = `${base}${path}`;
    const headers: Record<string, string> = { Accept: "application/json" };
    if (opts.body !== undefined) headers["Content-Type"] = "application/json";
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    const idem = opts.idempotencyKey ?? (method === "POST" ? newIdempotencyKey() : undefined);
    if (idem) headers["Idempotency-Key"] = idem;
    const attempts = retry ? MAX_ATTEMPTS : 1;
    let lastNetworkError: unknown;
    for (let attempt = 1; attempt <= attempts; attempt++) {
      let res: Response;
      try {
        res = await fetchImpl(url, { method, headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined });
      } catch (e) {
        lastNetworkError = e;
        if (attempt < attempts) {
          await sleep(retryBaseMs * Math.pow(2, attempt - 1));
          continue;
        }
        throw new CliError(`Network error contacting ${base}: ${(e as Error)?.message ?? "request failed"}`, { code: "NETWORK_ERROR" });
      }
      const text = await res.text();
      let data: any = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = text;
      }
      if (res.ok) return data;
      if (RETRY_STATUSES.has(res.status) && attempt < attempts) {
        let delay = retryBaseMs * Math.pow(2, attempt - 1);
        const ra = res.headers.get("retry-after");
        if (ra) {
          const secs = Number(ra);
          if (Number.isFinite(secs)) delay = Math.min(secs * 1000, 5000);
        }
        await sleep(delay);
        continue;
      }
      const detail = typeof data === "object" && data ? data.detail ?? data.title ?? data.error ?? JSON.stringify(data) : text || `HTTP ${res.status}`;
      const code = typeof data === "object" && data ? data.code : undefined;
      const hint = typeof data === "object" && data ? data.hint : undefined;
      if (res.status === 401 && opts.auth !== false) {
        throw new CliError(`${detail}`, { status: res.status, code, hint: hint ?? "Set BIASLENS_API_KEY in the environment (never pass keys as arguments)." });
      }
      throw new CliError(String(detail), { status: res.status, code, hint });
    }
    throw new CliError(`Network error contacting ${base}: ${(lastNetworkError as Error)?.message ?? "request failed"}`, { code: "NETWORK_ERROR" });
  }

  try {
    switch (command) {
      case "health": {
        const data = await request("GET", "/api/v1/health");
        if (jsonOut) out(JSON.stringify(data, null, 2));
        else out(`status=${data.status} stories=${data.counts?.stories} clusters=${data.counts?.clusters} stale=${data.freshness?.stale} lagMin=${data.freshness?.lagMinutes} writes=${data.mcpWritesEnabled}`);
        return 0;
      }
      case "search": {
        const query = parsed.positionals.slice(1).join(" ");
        const qs = buildQuery({
          q: query || undefined,
          preset: opt(parsed, "preset"),
          topic: opt(parsed, "topic"),
          sourceId: opt(parsed, "source"),
          limit: opt(parsed, "limit"),
          mode: opt(parsed, "mode"),
          cursor: opt(parsed, "cursor"),
        });
        const data = await request("GET", `/api/v1/stories${qs}`);
        if (jsonOut) out(JSON.stringify(data, null, 2));
        else out(formatSearch(data));
        return 0;
      }
      case "get": {
        const [id] = requirePositional({ ...parsed, positionals: parsed.positionals.slice(1) }, "id");
        const data = await request("GET", `/api/v1/stories/${encodeURIComponent(id)}${buildQuery({ mode: opt(parsed, "mode") })}`);
        if (jsonOut) out(JSON.stringify(data, null, 2));
        else {
          const st = data.story ?? {};
          out(`${st.title ?? data.cluster?.representativeHeadline ?? id}\n${st.sourceName ?? ""} — ${st.url ?? ""}\n${data.cluster?.summary ?? ""}\nMembers (${data.members?.length ?? 0}):\n${(data.members ?? []).map((m: any) => `  - [${m.sourceName}] ${m.title}`).join("\n")}`);
        }
        return 0;
      }
      case "rank": {
        const body: Record<string, unknown> = {};
        if (opt(parsed, "preset")) body.preset = opt(parsed, "preset");
        if (opt(parsed, "limit")) body.limit = Number(opt(parsed, "limit"));
        if (opt(parsed, "mode")) body.mode = opt(parsed, "mode");
        if (bool(parsed, "explain")) body.explain = true;
        const data = await request("POST", "/api/v1/rank", { body });
        if (jsonOut) out(JSON.stringify(data, null, 2));
        else out(formatRank(data));
        return 0;
      }
      case "pick": {
        const body: Record<string, unknown> = {};
        if (opt(parsed, "preset")) body.preset = opt(parsed, "preset");
        if (opt(parsed, "mode")) body.mode = opt(parsed, "mode");
        if (bool(parsed, "allow-risky")) body.allowRisky = true;
        if (opt(parsed, "exclude")) body.excludeStoryIds = opt(parsed, "exclude")!.split(",").map((s) => s.trim()).filter(Boolean);
        const data = await request("POST", "/api/v1/pick", { body });
        if (jsonOut) out(JSON.stringify(data, null, 2));
        else {
          out(`Story: ${data.story?.id} — ${data.story?.title}\nSource: ${data.story?.sourceName} — ${data.story?.url}\nRanking: #${data.ranking?.rank} composite ${data.ranking?.composite} (${data.ranking?.preset})\nWhy: ${data.ranking?.explanation}\n\n${formatBrief(data.brief)}\n\nNext: ${data.claimHint?.tool} ${JSON.stringify(data.claimHint?.args)}`);
        }
        return 0;
      }
      case "brief": {
        const [id] = requirePositional({ ...parsed, positionals: parsed.positionals.slice(1) }, "id");
        const data = await request("GET", `/api/v1/stories/${encodeURIComponent(id)}/brief${buildQuery({ preset: opt(parsed, "preset"), mode: opt(parsed, "mode") })}`);
        if (jsonOut) out(JSON.stringify(data, null, 2));
        else out(formatBrief(data.brief ?? data));
        return 0;
      }
      case "claim": {
        const [id] = requirePositional({ ...parsed, positionals: parsed.positionals.slice(1) }, "id");
        const body: Record<string, unknown> = {};
        if (opt(parsed, "intent")) body.intent = opt(parsed, "intent");
        if (opt(parsed, "ttl")) body.ttlSeconds = Number(opt(parsed, "ttl"));
        const data = await request("POST", `/api/v1/stories/${encodeURIComponent(id)}/claim`, { body, idempotencyKey: opt(parsed, "idempotency-key") });
        if (jsonOut) out(JSON.stringify(data, null, 2));
        else out(`Claimed ${data.claimId} for ${data.storyId} (${data.status}, expires ${data.expiresAt})${data.reused ? " [reused]" : ""}`);
        return 0;
      }
      case "release": {
        const [claimId] = requirePositional({ ...parsed, positionals: parsed.positionals.slice(1) }, "claimId");
        const data = await request("POST", `/api/v1/claims/${encodeURIComponent(claimId)}/release`, { body: {} });
        if (jsonOut) out(JSON.stringify(data, null, 2));
        else out(`Claim ${data.claimId}: ${data.status}`);
        return 0;
      }
      case "heartbeat": {
        const [claimId] = requirePositional({ ...parsed, positionals: parsed.positionals.slice(1) }, "claimId");
        const body: Record<string, unknown> = {};
        if (opt(parsed, "ttl")) body.ttlSeconds = Number(opt(parsed, "ttl"));
        const data = await request("POST", `/api/v1/claims/${encodeURIComponent(claimId)}/heartbeat`, { body });
        if (jsonOut) out(JSON.stringify(data, null, 2));
        else out(`Claim ${data.claimId}: ${data.status}, expires ${data.expiresAt}`);
        return 0;
      }
      case "claims": {
        const qs = buildQuery({ includeExpired: bool(parsed, "all") ? "true" : undefined, status: opt(parsed, "status") });
        const data = await request("GET", `/api/v1/claims/mine${qs}`);
        if (jsonOut) out(JSON.stringify(data, null, 2));
        else out((data.items ?? []).length === 0 ? "No claims." : (data.items ?? []).map((c: any) => `${c.claimId}  ${c.status}  story=${c.storyId}  expires=${c.expiresAt}`).join("\n"));
        return 0;
      }
      case "feedback": {
        const [storyId] = requirePositional({ ...parsed, positionals: parsed.positionals.slice(1) }, "storyId");
        const reason = opt(parsed, "reason");
        if (!reason) throw new CliError("Missing required option: --reason", { hint: "reason must be dud|stale|risky|duplicate|great|unsafe|wrong_facts|other" });
        const outcome = opt(parsed, "outcome");
        if (outcome === "posted" && !opt(parsed, "url")) throw new CliError("--url is required when --outcome posted");
        const body: Record<string, unknown> = { storyId, reasonCode: reason };
        if (outcome) body.outcome = outcome;
        if (opt(parsed, "url")) body.postedUrl = opt(parsed, "url");
        if (opt(parsed, "claim")) body.claimId = opt(parsed, "claim");
        if (opt(parsed, "note")) body.note = opt(parsed, "note");
        const data = await request("POST", "/api/v1/feedback", { body, idempotencyKey: opt(parsed, "idempotency-key") });
        if (jsonOut) out(JSON.stringify(data, null, 2));
        else out(`Feedback ${data.feedbackId} recorded${data.claimStatus ? ` (claim ${data.claimStatus})` : ""}`);
        return 0;
      }
      case "report": {
        const [storyId] = requirePositional({ ...parsed, positionals: parsed.positionals.slice(1) }, "storyId");
        const issue = opt(parsed, "issue");
        if (!issue) throw new CliError("Missing required option: --issue", { hint: "issue must be wrong_facts|stale|unsafe|duplicate|other" });
        const body: Record<string, unknown> = { issue };
        if (opt(parsed, "note")) body.note = opt(parsed, "note");
        const data = await request("POST", `/api/v1/stories/${encodeURIComponent(storyId)}/report`, { body, idempotencyKey: opt(parsed, "idempotency-key") });
        if (jsonOut) out(JSON.stringify(data, null, 2));
        else out(`Report recorded: ${data.feedbackId}`);
        return 0;
      }
      case "handoff": {
        const [storyId] = requirePositional({ ...parsed, positionals: parsed.positionals.slice(1) }, "storyId");
        const body: Record<string, unknown> = { storyId };
        if (opt(parsed, "claim")) body.claimId = opt(parsed, "claim");
        if (opt(parsed, "preset")) body.preset = opt(parsed, "preset");
        if (opt(parsed, "format")) body.format = opt(parsed, "format");
        const data = await request("POST", "/api/v1/handoff", { body, idempotencyKey: opt(parsed, "idempotency-key") });
        if (jsonOut) out(JSON.stringify(data, null, 2));
        else out(`Handoff ${data.handoffId} created\nDeep link: ${data.deepLink}\nExpires: ${data.expiresAt}\nAttribution: ${data.payload?.attributionLine ?? ""}`);
        return 0;
      }
      case "caption": {
        const rest = parsed.positionals.slice(1);
        if (rest[0] !== "validate") throw new CliError("Usage: biaslens caption validate <text> | --file <path>");
        let text = rest.slice(1).join(" ");
        if (opt(parsed, "file")) {
          try {
            text = readFileSync(opt(parsed, "file")!, "utf8");
          } catch {
            throw new CliError(`Could not read file: ${opt(parsed, "file")}`);
          }
        }
        if (!text.trim()) throw new CliError("Caption text is required (positional text or --file)");
        const body: Record<string, unknown> = { text };
        if (opt(parsed, "source-url")) body.sourceUrl = opt(parsed, "source-url");
        const data = await request("POST", "/api/v1/captions/validate", { body });
        if (jsonOut) out(JSON.stringify(data, null, 2));
        else if (data.ok) out(`Caption OK (neutral voice: ${data.voice?.ok ? "ok" : "warnings"})`);
        else out(`Caption blocked:\n${(data.violations ?? []).map((v: any) => `  - ${v.code}: ${v.message}`).join("\n")}`);
        return data.ok ? 0 : 2;
      }
      case "completions": {
        const shell = parsed.positionals[1];
        if (!shell) throw new CliError("Usage: biaslens completions bash|zsh|powershell");
        out(completions(shell));
        return 0;
      }
      default:
        throw new CliError(`Unknown command '${command}'. Run \`biaslens help\` for usage.`);
    }
  } catch (e) {
    if (e instanceof CliError) {
      err(`Error${e.status ? ` (HTTP ${e.status}${e.code ? ` ${e.code}` : ""})` : ""}: ${e.message}`);
      if (e.hint) err(`Hint: ${e.hint}`);
      return e.code === "NETWORK_ERROR" ? 3 : e.status ? 2 : 1;
    }
    err(`Unexpected error: ${(e as Error)?.message ?? String(e)}`);
    return 1;
  }
}
