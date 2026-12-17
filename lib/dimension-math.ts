// Sums typed in the cutlists' Height / Width / Depth boxes ("50-16"): what can be typed in one, and the sum worked out —
// as the box is left (the project page), or with = on a phone's bar over the keyboard
// (components/cutlist-mobile/dimension-math-bar.tsx).

function numericDecimalText(value: unknown, maxDecimals?: number): string {
  const raw = String(value ?? "").replace(/[^\d.]/g, "");
  const firstDot = raw.indexOf(".");
  if (firstDot === -1) return raw;
  const integerPart = raw.slice(0, firstDot + 1);
  const decimalPart = raw.slice(firstDot + 1).replace(/[.]/g, "");
  const limitedDecimals = typeof maxDecimals === "number" && maxDecimals >= 0 ? decimalPart.slice(0, maxDecimals) : decimalPart;
  return `${integerPart}${limitedDecimals}`;
}

// What can be typed in a Height / Width / Depth box, or any other size's (a gap, a hinge position): numbers (a decimal place
// each) and, for a sum, + - * x / between them ("50-16") — worked out as the box is left (evaluateDimensionMath).
export function dimensionMathText(value: unknown): string {
  const raw = String(value ?? "")
    .replace(/[×X]/g, "x")
    .replace(/[^\d.+\-*/x]/g, "");
  return raw
    .split(/([+\-*/x])/)
    .map((part, index) => (index % 2 ? part : numericDecimalText(part, 1)))
    .join("");
}
// As dimensionMathText, for a box of whole numbers (a quantity, a shelf count): digits and + - * x /. An
// answer with a decimal place (what a sum came to, put in as the box is left) goes to the nearest whole number.
export function wholeMathText(value: unknown): string {
  const text = String(value ?? "").replace(/[×X]/g, "x");
  if (/^\d*\.\d+$/.test(text)) return String(Math.round(Number.parseFloat(text)));
  return text.replace(/[^\d+\-*/x]/g, "");
}
// A sum typed in one of those boxes, worked out as a calculator does: left to right, each step on the total so far
// ("300-2-2-2/2" is 147, not 295) — * and x multiply, / divides — to 1 decimal place, never below 0. null when it isn't a
// whole sum (just a number, one still being typed, or a divide by 0).
export function evaluateDimensionMath(text: string): string | null {
  const t = String(text ?? "").replace(/\s/g, "").replace(/[×X]/g, "x");
  if (!/^\d*\.?\d+(?:[+\-*/x]\d*\.?\d+)+$/.test(t)) return null;
  const tokens = t.split(/([+\-*/x])/);
  let total = Number.parseFloat(tokens[0]);
  for (let i = 1; i < tokens.length; i += 2) {
    const op = tokens[i];
    const n = Number.parseFloat(tokens[i + 1]);
    if (op === "+") total += n;
    else if (op === "-") total -= n;
    else if (op === "*" || op === "x") total *= n;
    else {
      if (n === 0) return null;
      total /= n;
    }
  }
  if (!Number.isFinite(total)) return null;
  return String(Math.max(0, Math.round(total * 10) / 10));
}

// A row's sums kept by box (CutlistRow.sums): only the ones that are whole sums, in the boxes that take them — its sizes and
// quantity, its shelves, each hinge's position ("hinges_up_0"), each drawer's depth ("drawerDepth_B#2"), and a drawer bank's
// fronts and gaps ("frontHeight_1", "topGap", "betweenGap_0").
export type RowSums = Record<string, string>;
const SUM_FIELD =
  /^(?:height|width|depth|quantity|fixedShelf|adjustableShelf|topGap|betweenGap_\d+|hinges_(?:up|down)_\d+|drawerDepth_[\w.]+#\d+|front(?:Height|Width|Quantity)_\d+)$/;
export const isSumField = (field: string) => SUM_FIELD.test(field);
// A box's sum carried on from — its answer gone back to and worked on again ("500-2/4", then "124.5-10"): each of its sums,
// first to last, kept together as one ("500-2/4;124.5-10"). So many at most, the oldest let go.
const SUM_JOIN = ";";
const SUMS_KEPT = 12;
const sumParts = (sums: string): string[] => sums.split(SUM_JOIN).filter(Boolean);
const lastSumAnswer = (sums: string): string | null => evaluateDimensionMath(sumParts(sums).pop() ?? "");
// The number a sum starts from — what's to have been in its box, if it's carrying on — and one put after those before it.
export const sumStartsFrom = (sum: string): string => /^\d*\.?\d+/.exec(sum)?.[0] ?? "";
export const sumCarriedOn = (before: string | undefined, sum: string): string =>
  [...sumParts(before ?? ""), sum].slice(-SUMS_KEPT).join(SUM_JOIN);
export function normalizeRowSums(raw: unknown): RowSums | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out: RowSums = {};
  for (const [field, value] of Object.entries(raw as Record<string, unknown>)) {
    const sum = sumParts(String(value ?? "").replace(/\s/g, ""));
    if (sum.length && isSumField(field) && sum.every((part) => evaluateDimensionMath(part) !== null)) out[field] = sum.join(SUM_JOIN);
  }
  return Object.keys(out).length ? out : undefined;
}
// The sum that came to what's in a box now — none once the box holds anything else (a quantity's answer to the nearest
// whole number, as its box takes it).
export function sumShownFor(sums: RowSums | undefined, field: string, value: unknown): string | undefined {
  const sum = sums?.[field];
  if (!sum) return undefined;
  const answer = lastSumAnswer(sum);
  const shown = Number.parseFloat(String(value ?? "").trim());
  if (answer === null || !Number.isFinite(shown)) return undefined;
  const worked = Number.parseFloat(answer);
  return Math.abs(worked - shown) < 1e-9 || (Number.isInteger(shown) && Math.round(worked) === shown) ? sum : undefined;
}
// A box's sums laid out to read, first to last: each one's numbers with × ÷ − in place of * / -, each step on the total so
// far (it's worked out left to right, as a calculator does — "720 − 18 = 702", then the next step from 702) — and what they
// came to.
export function dimensionSumSteps(sums: string): { sums: string[][]; answer: string } | null {
  const symbol = (op: string) => (op === "+" ? "+" : op === "-" ? "−" : op === "/" ? "÷" : "×");
  const shown = (n: number) => String(Math.round(n * 10) / 10);
  const worked: string[][] = [];
  for (const sum of sumParts(String(sums ?? ""))) {
    const t = sum.replace(/\s/g, "").replace(/[×X]/g, "x");
    if (evaluateDimensionMath(t) === null) return null;
    const tokens = t.split(/([+\-*/x])/);
    const steps: string[] = [];
    let total = Number.parseFloat(tokens[0]);
    for (let i = 1; i < tokens.length; i += 2) {
      const op = tokens[i];
      const n = Number.parseFloat(tokens[i + 1]);
      const before = total;
      if (op === "+") total += n;
      else if (op === "-") total -= n;
      else if (op === "/") total /= n;
      else total *= n;
      steps.push(`${shown(before)} ${symbol(op)} ${tokens[i + 1]} = ${shown(total)}`);
    }
    worked.push(steps);
  }
  const answer = lastSumAnswer(String(sums ?? ""));
  return worked.length && answer !== null ? { sums: worked, answer } : null;
}
