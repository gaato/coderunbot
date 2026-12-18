import unittest

from sympy import E, I, Rational, S, simplify, sqrt
from worker import CalculationError, calculate, derivative, evaluate, norm_and_degree


def number(value):
    if isinstance(value, int) and value < 0:
        return ["neg", number(-value)]
    return ["number", str(value)]


def d(x):
    return derivative(x)[1]


class ExactArithmeticTests(unittest.TestCase):
    def test_prime_normalization_sign_and_zero(self):
        for n, expected in [
            (0, 0),
            (1, 0),
            (2, 1),
            (587, 1),
            (-17, -1),
            (210, 247),
            (3628796, 3628800),
        ]:
            with self.subTest(n=n):
                self.assertEqual(d(S(n)), expected)

    def test_exact_rationals(self):
        self.assertEqual(
            evaluate(number("9007199254740993.01")), Rational(900719925474099301, 100)
        )
        self.assertEqual(evaluate(number(".5")), S.Half)
        self.assertEqual(calculate(number("3.141"))["text"], "-44931/10000")
        for a, b in [(3, 2), (9, 6), (21, 14), (150, 100)]:
            self.assertEqual(calculate(["/", number(a), number(b)])["text"], "-1/4")

    def test_roots(self):
        for p, q, expected in [(1, 3, -2), (2, 6, -2), (2, 3, 4), (-1, 3, -S.Half)]:
            tree = ["^", ["neg", number(8)], ["/", number(p), number(q)]]
            self.assertEqual(evaluate(tree), expected)
        self.assertEqual(evaluate(["sqrt", ["neg", number(1)]]), I)

    def test_normalized_field_norm(self):
        self.assertEqual(norm_and_degree(sqrt(2) / 3), (-Rational(2, 9), 2))
        self.assertEqual(norm_and_degree(1 + I), (2, 2))
        self.assertEqual(norm_and_degree(sqrt(2) + sqrt(3)), (1, 4))
        for x, expected in [
            (sqrt(2), sqrt(2) / 4),
            (sqrt(2) / 3, -sqrt(2) / 36),
            (1 + I, (1 + I) / 4),
            (1 + sqrt(2), 0),
            (sqrt(2) + sqrt(3), 0),
            (2 + sqrt(2), (2 + sqrt(2)) / 4),
        ]:
            with self.subTest(x=x):
                self.assertEqual(simplify(d(x) - expected), 0)

    def test_products_and_quotients_of_algebraic_powers(self):
        a, b = S(2) ** sqrt(2), (2 + sqrt(2)) ** sqrt(2)
        self.assertEqual(d(a), a * sqrt(2) / 2)
        self.assertEqual(d(b), b * sqrt(2) / 4)
        self.assertEqual(simplify(d(a / b) - a / b * sqrt(2) / 4), 0)
        self.assertEqual(simplify(d(S(4) ** (sqrt(2) / 2)) - d(a)), 0)

    def test_product_rule_across_domains(self):
        for a, b in [
            (S.Zero, S(17)),
            (S(-77), Rational(9, 8)),
            (1 + I, 1 - I),
            (1 + sqrt(2), sqrt(3)),
            (S(2) ** sqrt(2), S(3) ** sqrt(3)),
        ]:
            with self.subTest(a=a, b=b):
                self.assertEqual(simplify(d(a * b) - a * d(b) - b * d(a)), 0)

    def test_error_categories(self):
        for x in [E, 2 * E, 1 / E, E ** sqrt(2)]:
            with (
                self.subTest(x=x),
                self.assertRaisesRegex(CalculationError, "undetermined"),
            ):
                d(x)
        for x in [1 + S(2) ** sqrt(2), E * (1 + S(2) ** sqrt(2))]:
            with (
                self.subTest(x=x),
                self.assertRaisesRegex(CalculationError, "unsupported"),
            ):
                d(x)
        for tree, code in [
            (["/", number(1), number(0)], "divisionByZero"),
            (["^", number(0), ["neg", number(1)]], "divisionByZero"),
            (["^", number(0), number(0)], "undefined"),
            (["^", number(2), number(10**100)], "limit"),
            (["number", "1+1"], "syntax"),
            (["unknown", number(1)], "syntax"),
        ]:
            with (
                self.subTest(tree=tree),
                self.assertRaisesRegex(CalculationError, code),
            ):
                calculate(tree)

    def test_explanations(self):
        integer = calculate(number(210))
        self.assertIn(r"210&=2\cdot 3\cdot 5\cdot 7", integer["tex"])
        self.assertIn(r"\left(210\right)'&=247", integer["tex"])
        algebraic = calculate(["+", number(1), ["i"]])
        self.assertIn(r"N\left(1 + i\right)&=2,\quad d=2", algebraic["tex"])
        self.assertEqual(algebraic["text"], "(1 + i)/4")
        power = calculate(["^", number(2), ["sqrt", number(2)]])
        self.assertIn(r"L\left(2^{\sqrt{2}}\right)&=", power["tex"])
        self.assertIn(r"\sqrt{2} \cdot L", power["tex"])
        self.assertEqual(power["text"], "sqrt(2) * 2^(sqrt(2))/2")


if __name__ == "__main__":
    unittest.main()
