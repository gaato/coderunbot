export const MAX_INPUT_LENGTH = 512;
const MAX_NODES = 128;

// Only these tuples cross the process boundary. In particular, numbers stay
// decimal strings so large integers and finite decimals never pass through JS Number.
export type Expression =
  | ["number", string]
  | ["i" | "e"]
  | ["neg" | "sqrt", Expression]
  | ["+" | "-" | "*" | "/" | "^", Expression, Expression];

export class ExpressionError extends Error {
  constructor(readonly code: "syntax" | "limit") {
    super(code);
  }
}

export function parseExpression(input: string): Expression {
  if (input.length > MAX_INPUT_LENGTH) {
    throw new ExpressionError("limit");
  }
  const source = input.trim().replace(/^(\x60{1,3})([^\x60]*)\1$/u, "$2");
  const tokens = source.match(/\d+(?:\.\d*)?|\.\d+|\*\*|sqrt|\S/gu) ?? [];
  let cursor = 0;
  let nodes = 0;

  function node(value: Expression): Expression {
    if (++nodes > MAX_NODES) {
      throw new ExpressionError("limit");
    }
    return value;
  }

  function group(): Expression {
    if (tokens[cursor++] !== "(") {
      throw new ExpressionError("syntax");
    }
    const value = sum();
    if (tokens[cursor++] !== ")") {
      throw new ExpressionError("syntax");
    }
    return value;
  }

  function atom(): Expression {
    const token = tokens[cursor];
    if (token === "(") {
      return group();
    }
    cursor++;
    switch (token) {
      case "sqrt":
        return node(["sqrt", group()]);
      case "√":
        return node(["sqrt", atom()]);
      case "-":
        return node(["neg", atom()]);
      case "+":
        return atom();
      case "i":
      case "I":
        return node(["i"]);
      case "e":
        return node(["e"]);
      default:
        if (token && /\d/u.test(token)) {
          return node(["number", token]);
        }
        throw new ExpressionError("syntax");
    }
  }

  function unary(): Expression {
    const sign = tokens[cursor];
    if (sign === "+" || sign === "-") {
      cursor++;
      const value = unary();
      return sign === "-" ? node(["neg", value]) : value;
    }
    const base = atom();
    // Right-associated powers bind more tightly than a leading minus.
    if (tokens[cursor] === "^" || tokens[cursor] === "**") {
      cursor++;
      return node(["^", base, unary()]);
    }
    return base;
  }

  function product(): Expression {
    let value = unary();
    for (;;) {
      const token = tokens[cursor];
      if (
        token === "/" ||
        token === "*" ||
        token === "×" ||
        token === "⋅" ||
        token === "·"
      ) {
        cursor++;
      } else if (!["(", "sqrt", "√", "i", "I", "e"].includes(token ?? "")) {
        return value;
      }
      value = node([token === "/" ? "/" : "*", value, unary()]);
    }
  }

  function sum(): Expression {
    let value = product();
    while (tokens[cursor] === "+" || tokens[cursor] === "-") {
      const operator = tokens[cursor++];
      value = node([operator === "+" ? "+" : "-", value, product()]);
    }
    return value;
  }

  const value = sum();
  if (cursor !== tokens.length) {
    throw new ExpressionError("syntax");
  }
  return value;
}
