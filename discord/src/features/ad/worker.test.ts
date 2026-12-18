import { spawn } from "node:child_process";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { createLogger } from "../../shared/logger.js";
import { parseExpression as parse } from "./parser.js";
import { DerivativeWorker } from "./worker.js";

const logger = createLogger({ enabled: false });

describe("SymPy worker", () => {
  it("accepts the command grammar and produces reusable single-line results", async () => {
    const worker = new DerivativeWorker(logger);
    onTestFinished(() => worker.dispose());
    const examples = {
      "0": "0",
      "210": "247",
      "3/2": "-1/4",
      "3.141": "-44931/10000",
      "√2": "sqrt(2)/4",
      "(-8)^(1/3)": "-1",
      "(-8)^((√2+√3)*(√3-√2)/3)": "-1",
      "1+i": "(1 + i)/4",
      "1+√-1": "(1 + i)/4",
      "1+√2": "0",
      "√2+√3": "0",
      "2^√2": "sqrt(2) * 2^(sqrt(2))/2",
      "(2+√2)^√2": "sqrt(2) * (sqrt(2) + 2)^(sqrt(2))/4",
      "2^(2^(1/2))": "sqrt(2) * 2^(sqrt(2))/2",
      "2^(1/3)": "2^(1/3)/6",
      "2√3": "4 * sqrt(3)/3",
      "2i": "i",
      "2(3+4)": "9",
      "(1+i)(1-i)": "1",
      "((1+i)*(1-i))^√2": "sqrt(2) * 2^(sqrt(2))/2",
      "(-(1+i)*(1-i))^(1/3)": "-2^(1/3)/6",
      "17*19": "36",
      "2**-1": "-1/4",
    };
    for (const [input, expected] of Object.entries(examples)) {
      const result = await worker.calculate(parse(input));
      expect(result, input).toMatchObject({ text: expected });
      expect(() => parse(expected)).not.toThrow();
    }

    const quotient = await worker.calculate(parse("2^√2 / 3^√3"));
    expect.assert("text" in quotient);
    expect(quotient.text.match(/ \* /gu)?.length).toBeGreaterThan(1);
    expect(quotient.text.replaceAll(" * ", "")).not.toMatch(/[*`\n]/u);
    expect(await worker.calculate(parse(quotient.text))).toHaveProperty("text");

    // L(2^r) = r/2 repeats the sum of radicals in the answer. Its printed
    // form fits 512 characters but exceeds the 128-node input budget.
    const primes = [
      2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47, 53, 59, 61, 67,
      71, 73, 79,
    ];
    const product = primes.map((prime) => `2^√${prime}`).join("*");
    expect(await worker.calculate(parse(product))).toEqual({ error: "limit" });
  }, 20_000);

  it("returns domain errors without losing the next job", async () => {
    const worker = new DerivativeWorker(logger);
    onTestFinished(() => worker.dispose());
    const results = await Promise.all(
      [
        "1/(√2^2-2)",
        "1/((1+i)(1-i)-2)",
        "0^0",
        "2^2^100",
        "e",
        "1+2^√2",
        "210",
      ].map((input) => worker.calculate(parse(input))),
    );
    expect(results).toMatchObject([
      { error: "divisionByZero" },
      { error: "divisionByZero" },
      { error: "undefined" },
      { error: "limit" },
      { error: "undetermined" },
      { error: "unsupported" },
      { text: "247" },
    ]);
  }, 20_000);
});

// Use a child that fails deterministically, independent of SymPy runtime and CPU speed.
function launchFixture() {
  return spawn(
    process.execPath,
    [
      "-e",
      `
    console.log('{"ready":true}');
    require("node:readline").createInterface({input:process.stdin}).on("line", line => {
      const [, text] = JSON.parse(line);
      if (text === "1") return;
      if (text === "2") process.exit(1);
      if (text === "3") return console.log("malformed");
      console.log(JSON.stringify({text, tex: text}));
    });`,
    ],
    { env: {}, stdio: ["pipe", "pipe", "ignore"] },
  );
}

describe("worker supervision", () => {
  it.each([
    ["1", "timeout"],
    ["2", "unavailable"],
    ["3", "unavailable"],
  ])(
    "restarts after fixture %s and drains the eight queued jobs in order",
    async (first, error) => {
      const launch = vi.fn(launchFixture);
      const worker = new DerivativeWorker(logger, launch, 300);
      onTestFinished(() => worker.dispose());
      worker.start();
      const failed = worker.calculate(parse(first));
      const inputs = Array.from({ length: 8 }, (_, i) => String(10 + i));
      const queued = inputs.map((input) => worker.calculate(parse(input)));
      expect(await worker.calculate(parse("100"))).toEqual({ error: "busy" });
      expect(await failed).toEqual({ error });
      expect(await Promise.all(queued)).toEqual(
        inputs.map((text) => ({ text, tex: text })),
      );
      expect(launch).toHaveBeenCalledTimes(2);
    },
  );

  it("does not spin on startup failure and can retry on demand", async () => {
    const launch = vi.fn(launchFixture).mockImplementationOnce(() =>
      spawn(process.execPath, ["-e", "process.exit(1)"], {
        env: {},
        stdio: ["pipe", "pipe", "ignore"],
      }),
    );
    const worker = new DerivativeWorker(logger, launch);
    onTestFinished(() => worker.dispose());
    expect(await worker.calculate(parse("10"))).toEqual({
      error: "unavailable",
    });
    expect(launch).toHaveBeenCalledTimes(1);
    expect(await worker.calculate(parse("11"))).toMatchObject({ text: "11" });
  });

  it("settles queued requests on shutdown and stays stopped", async () => {
    const launch = vi.fn(launchFixture);
    const worker = new DerivativeWorker(logger, launch);
    const pending = [
      worker.calculate(parse("1")),
      worker.calculate(parse("2")),
    ];
    worker.dispose();
    pending.push(worker.calculate(parse("3")));
    expect(await Promise.all(pending)).toEqual(
      Array(3).fill({ error: "unavailable" }),
    );
    expect(launch).toHaveBeenCalledTimes(1);
  });
});
