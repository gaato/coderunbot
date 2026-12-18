import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import type { AppLogger } from "../../shared/logger.js";
import { type Expression, ExpressionError, parseExpression } from "./parser.js";

const MAX_WAITING = 8;
const WORKER_ERRORS = [
  "syntax",
  "limit",
  "divisionByZero",
  "undefined",
  "undetermined",
  "unsupported",
] as const;

type WorkerError = (typeof WORKER_ERRORS)[number];
type Result =
  | { text: string; tex: string }
  | { error: WorkerError | "busy" | "timeout" | "unavailable" };

interface Job {
  expression: Expression;
  resolve: (result: Result) => void;
}

function spawnPython() {
  const root = new URL("../../../", import.meta.url);
  return spawn(
    fileURLToPath(new URL(".venv/bin/python", root)),
    ["-I", "-B", "-u", "ad/worker.py"],
    {
      cwd: root,
      // Do not pass Discord tokens, storage credentials or Python settings.
      env: {},
      stdio: ["pipe", "pipe", "ignore"],
    },
  );
}

type WorkerProcess = ReturnType<typeof spawnPython>;

function reusableResult(text: string, tex: string): Result {
  // A derivative can have more nodes than its input even below 512 characters.
  // Use the same grammar and limits as the next command will.
  try {
    parseExpression(text);
    return { text, tex };
  } catch (error) {
    if (error instanceof ExpressionError) {
      return { error: error.code === "limit" ? "limit" : "unsupported" };
    }
    throw error;
  }
}

/** One JSON line in flight. A replacement process can never finish an old job. */
export class DerivativeWorker {
  readonly #queue: Job[] = [];
  #child?: WorkerProcess;
  #timer?: NodeJS.Timeout;
  #ready = false;
  #active?: Job;
  #disposed = false;

  constructor(
    private readonly logger: Pick<AppLogger, "warn">,
    private readonly launch = spawnPython,
    private readonly timeoutMs = 5_000,
  ) {}

  start(): void {
    if (this.#disposed || this.#child) {
      return;
    }
    const child = this.launch();
    this.#child = child;
    const failed = () => this.#fail(child, "unavailable");
    child.on("error", failed);
    child.once("exit", failed);
    child.stdin.on("error", failed);
    const lines = createInterface({ input: child.stdout });
    lines.on("error", failed);
    lines.on("line", (line) => {
      if (child === this.#child) {
        this.#receive(line, child);
      }
    });
    // SymPy imports only once. Cold startup does not consume a job's budget.
    this.#timer = setTimeout(failed, 15_000);
  }

  calculate(expression: Expression): Promise<Result> {
    if (this.#disposed) {
      return Promise.resolve({ error: "unavailable" });
    }
    if (this.#queue.length + (this.#active ? 1 : 0) >= MAX_WAITING + 1) {
      return Promise.resolve({ error: "busy" });
    }
    return new Promise((resolve) => {
      this.#queue.push({ expression, resolve });
      this.start();
      this.#next();
    });
  }

  dispose(): void {
    this.#disposed = true;
    this.#stop();
    this.#rejectAll();
  }

  #next(): void {
    const child = this.#child;
    if (!child || !this.#ready || this.#active) {
      return;
    }
    this.#active = this.#queue.shift();
    if (this.#active) {
      this.#timer = setTimeout(
        () => this.#fail(child, "timeout"),
        this.timeoutMs,
      );
      child.stdin.write(`${JSON.stringify(this.#active.expression)}\n`);
    }
  }

  #receive(line: string, child: WorkerProcess): void {
    let data: unknown;
    try {
      data = JSON.parse(line);
    } catch {
      this.#fail(child, "unavailable");
      return;
    }
    clearTimeout(this.#timer);
    if (!data || typeof data !== "object") {
      this.#fail(child, "unavailable");
      return;
    }
    if (!this.#ready && "ready" in data && data.ready === true) {
      this.#ready = true;
    } else if (
      this.#active &&
      "text" in data &&
      "tex" in data &&
      typeof data.text === "string" &&
      typeof data.tex === "string"
    ) {
      this.#active.resolve(reusableResult(data.text, data.tex));
    } else if (
      this.#active &&
      "error" in data &&
      WORKER_ERRORS.includes(data.error as WorkerError)
    ) {
      this.#active.resolve({ error: data.error as WorkerError });
    } else {
      this.#fail(child, "unavailable");
      return;
    }
    this.#active = undefined;
    this.#next();
  }

  #fail(child: WorkerProcess, reason: "timeout" | "unavailable"): void {
    if (this.#child !== child) {
      return;
    }
    const ready = this.#ready;
    this.logger.warn({ reason, ready }, "Arithmetic derivative worker stopped");
    this.#stop();
    this.#active?.resolve({ error: reason });
    this.#active = undefined;
    if (ready) {
      this.start();
    } else {
      // Missing Python or a broken install must not cause a restart loop.
      // A new request can retry startup.
      this.#rejectAll();
    }
  }

  #stop(): void {
    clearTimeout(this.#timer);
    this.#ready = false;
    const child = this.#child;
    this.#child = undefined;
    child?.kill("SIGKILL");
  }

  #rejectAll(): void {
    this.#active?.resolve({ error: "unavailable" });
    this.#active = undefined;
    for (const job of this.#queue.splice(0)) {
      job.resolve({ error: "unavailable" });
    }
  }
}
