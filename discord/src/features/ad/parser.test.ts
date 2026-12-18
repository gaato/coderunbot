import { describe, expect, it } from "vitest";
import { ExpressionError, parseExpression as parse } from "./parser.js";

describe("arithmetic derivative syntax", () => {
  it("preserves decimal strings and strips only a matching pair of fences", () => {
    expect(parse(" `9007199254740993.01` ")).toEqual([
      "number",
      "9007199254740993.01",
    ]);
    expect(parse("```\n.5\n```")).toEqual(["number", ".5"]);
  });

  it("uses right-associative powers above unary signs, products and sums", () => {
    expect(parse("-2**3^2 + 4/2 * 5")).toEqual(parse("-(2^(3^2)) + ((4/2)*5)"));
    expect(parse("2^-3")).toEqual([
      "^",
      ["number", "2"],
      ["neg", ["number", "3"]],
    ]);
    expect(parse("(-2)^2")).not.toEqual(parse("-2^2"));
  });

  it("supports explicit and implicit products, grouped roots and both forms of i", () => {
    for (const op of ["*", "×", "⋅", "·", ""]) {
      expect(parse(`2${op}√3`)).toEqual(parse("2 * sqrt(3)"));
    }
    expect(parse("2I(3+4)√(2+3)")).toEqual(parse("2 * i * (3+4) * sqrt(2+3)"));
    expect(parse("2^√2")).toEqual([
      "^",
      ["number", "2"],
      ["sqrt", ["number", "2"]],
    ]);
  });

  it.each([
    "",
    "()",
    "(1",
    "1)",
    "1+",
    "1 2",
    ".",
    "1..2",
    "3.4.5",
    "2***3",
    "2//3",
    "sqrt 2",
    "x",
    "sin(0)",
    "i.real",
    "1;2",
    "2+`3`",
    "`23",
    "2\n3",
    "1e3",
    "__import__('os')",
  ])("rejects %j", (invalid) =>
    expect(() => parse(invalid)).toThrow(ExpressionError),
  );

  it("enforces the length and node budgets at their exact boundaries", () => {
    expect(parse("1".repeat(512))).toEqual(["number", "1".repeat(512)]);
    expect(() => parse("1".repeat(513))).toThrow("limit");
    const sum = Array(64).fill("1").join("+");
    expect(() => parse(`-${sum}`)).not.toThrow();
    expect(() => parse(`${sum}+1`)).toThrow("limit");
  });
});
