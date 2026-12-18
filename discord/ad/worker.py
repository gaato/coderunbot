"""Exact arithmetic derivatives. The bot sends one parsed expression per line."""

import json
import re
import resource
import sys

from sympy import (
    E,
    Function,
    I,
    Rational,
    S,
    exp,
    factor_terms,
    factorint,
    latex,
    minimal_polynomial,
    powsimp,
    simplify,
)

# Reject towers before SymPy tries to construct enormous exact integers. The
# supervising process also bounds wall time, including factorization and minpoly.
MAX_EXPONENT = 4096
MAX_BITS = 4096
L = Function("L")


class CalculationError(Exception):
    """A short, translatable error code, without echoing user input."""


def norm_and_degree(x):
    if x.is_Rational:
        return x, 1

    # The primitive minimal polynomial need not be monic. Normalizing by
    # its degree gives the same slope in any containing number field.
    poly = minimal_polynomial(x, polys=True)
    degree = poly.degree()
    norm = (-1) ** degree * poly.TC() / poly.LC()
    return norm, degree


def is_zero(x):
    # SymPy can leave even (1+i)(1-i)-2 undecided. In a number field the
    # norm vanishes precisely at zero.
    if x.is_zero is None and x.is_algebraic:
        return norm_and_degree(x)[0] == 0
    return x.is_zero is True


def power(base, exponent):
    # Products of complex conjugates can still look non-real to SymPy.
    if exponent.has(I):
        exponent = simplify(exponent)
    if not exponent.is_Integer and base.has(I):
        base = simplify(base)
    if base == 1:
        return S.One
    if exponent.is_real is not True or exponent.is_algebraic is not True:
        raise CalculationError("unsupported")
    if is_zero(base):
        if exponent.is_negative:
            raise CalculationError("divisionByZero")
        if exponent.is_positive:
            return S.Zero
        raise CalculationError("undefined")

    # An expression involving radicals can represent a rational exponent.
    # Its reduced denominator determines the branch on negative real bases.
    if (
        base.is_negative
        and not exponent.is_Rational
        and exponent.is_rational is not False
    ):
        norm, degree = norm_and_degree(exponent)
        if degree == 1:
            exponent = norm
    if exponent.is_Rational:
        p, q = exponent.as_numer_denom()
        if abs(p) > MAX_EXPONENT or q > MAX_EXPONENT:
            raise CalculationError("limit")
        if q % 2 and base.is_negative:
            return (-1 if p % 2 else 1) * (-base) ** exponent
    elif base.is_positive is not True:
        raise CalculationError("unsupported")
    return base**exponent


def evaluate(tree):
    """Construct values from the closed tuple grammar, never from Python source."""
    match tree:
        case ["number", str(digits)] if re.fullmatch(r"\d+\.?\d*|\.\d+", digits):
            whole, _, frac = digits.partition(".")
            value = Rational(int(whole + frac), 10 ** len(frac))
        case ["i"]:
            return I
        case ["e"]:
            return E
        case ["neg", arg]:
            return -evaluate(arg)
        case ["sqrt", arg]:
            value = power(evaluate(arg), S.Half)
        case [op, left, right]:
            a, b = evaluate(left), evaluate(right)
            match op:
                case "+":
                    value = a + b
                case "-":
                    value = a - b
                case "*":
                    value = a * b
                case "/":
                    if is_zero(b):
                        raise CalculationError("divisionByZero")
                    value = a / b
                case "^":
                    value = power(a, b)
                case _:
                    raise CalculationError("syntax")
        case _:
            raise CalculationError("syntax")

    if (
        value.is_Rational
        and max(abs(int(value.p)), int(value.q)).bit_length() > MAX_BITS
    ):
        raise CalculationError("limit")
    if value.is_finite is False or value is S.NaN:
        raise CalculationError("undefined")
    return value


def integer_data(n):
    """Return L(n) = sum(v_p(n)/p) and the same factors for the first row."""
    if n <= 1:
        return S.Zero, str(n)
    slope = S.Zero
    factors = []
    for prime, count in sorted(factorint(n).items()):
        slope += Rational(count, prime)
        factors.append(str(prime) if count == 1 else rf"{prime}^{{{count}}}")
    return slope, r"\cdot ".join(factors)


def rational_data(x):
    top, numerator = integer_data(abs(x.p))
    bottom, denominator = integer_data(x.q)
    factors = numerator if x.q == 1 else rf"\frac{{{numerator}}}{{{denominator}}}"
    return top - bottom, ("-" if x < 0 else "") + factors


def tex(x):
    return latex(x, mul_symbol="dot")


def product_data(x):
    """Return L(x) and its expansion by the product and power rules."""
    # Keep L(e) symbolic until all factors have been checked. An unsupported
    # expression multiplied by e need not itself have a free derivative.
    if x == E:
        return L(E), L(E)
    if x.func == exp and x.args[0].is_algebraic and x.args[0].is_real:
        term = x.args[0] * L(E)
        return term, term
    if x.is_algebraic is True:
        norm, degree = norm_and_degree(x)
        slope, _ = rational_data(norm)
        return slope / degree, L(x)
    if x.is_Mul:
        parts = [product_data(factor) for factor in x.args]
        return sum(s for s, _ in parts), sum(term for _, term in parts)
    if x.is_Pow and x.base.is_positive and x.exp.is_real and x.exp.is_algebraic:
        slope, term = product_data(x.base)
        return x.exp * slope, x.exp * term
    raise CalculationError("unsupported")


def derivative(x):
    if x.is_Mul and x.is_algebraic is not True:
        x = powsimp(x, combine="exp")
    if x.is_algebraic is True:
        norm, degree = norm_and_degree(x)
        slope, factors = rational_data(norm)
        slope /= degree
        if degree == 1:
            # Products such as (1+i)(1-i) can stay unevaluated in SymPy.
            x = norm
            first = rf"{tex(x)}&={factors}"
        else:
            first = rf"N\left({tex(x)}\right)&={tex(norm)},\quad d={degree}"
    else:
        slope, expansion = product_data(x)
        if slope.has(L(E)):
            if slope.expand().coeff(L(E)).is_zero is False:
                raise CalculationError("undetermined")
            raise CalculationError("unsupported")
        first = rf"L\left({tex(x)}\right)&={tex(expansion)}={tex(slope)}"

    return x, factor_terms(x * slope), first


def calculate(tree):
    x, result, first = derivative(evaluate(tree))
    text = str(result).replace("**", "^").replace("*", " * ").replace("I", "i")
    second = rf"\left({tex(x)}\right)'&={tex(result)}"
    image = rf"\begin{{aligned}}{first}\\{second}\end{{aligned}}"
    if len(image) > 4096:
        raise CalculationError("limit")
    return {"text": text, "tex": image}


def main():
    # A pathological symbolic expression must not exhaust the bot's memory.
    limit = 256 * 1024 * 1024
    resource.setrlimit(resource.RLIMIT_AS, (limit, limit))
    print('{"ready":true}', flush=True)
    for line in sys.stdin:
        try:
            result = calculate(json.loads(line))
        except CalculationError as error:
            result = {"error": str(error)}
        except (OverflowError, RecursionError):
            result = {"error": "limit"}
        except (ValueError, NotImplementedError):
            result = {"error": "unsupported"}
        print(json.dumps(result), flush=True)


if __name__ == "__main__":
    main()
