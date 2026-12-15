// A small Excel formula calculator for the Brigade tracker import.
//
// The tracker's amount cells are formulas (No. of x 1200, IF(T2="yes",3000,0), a nested IF on the
// BHK for Deep Cleaning). A file saved without Excel recalculating keeps only the formula, not its
// value, so reading it gives a blank amount. This works the formula out the way Excel would.
//
// Supported: numbers, "text", TRUE/FALSE, cell references on the same sheet (A1, $A$1), + - * / &,
// = <> < > <= >=, brackets, IF / AND / OR / NOT / UPPER / LOWER / TRIM. Text compares ignore case
// (as in Excel); a blank cell is 0 in sums and "" in compares. Anything else (other sheets, ranges,
// other functions) gives null, and the caller falls back to the price list.

class Unsupported extends Error {}

function tokenize(src) {
  const tokens = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (ch === '"') {
      let s = "";
      i++;
      while (i < src.length) {
        if (src[i] === '"' && src[i + 1] === '"') { s += '"'; i += 2; continue; }
        if (src[i] === '"') break;
        s += src[i++];
      }
      if (src[i] !== '"') throw new Unsupported("unclosed text");
      i++;
      tokens.push({ t: "str", v: s });
      continue;
    }
    const num = /^\d+(\.\d+)?([eE][+-]?\d+)?/.exec(src.slice(i));
    if (num) { tokens.push({ t: "num", v: Number(num[0]) }); i += num[0].length; continue; }
    const word = /^\$?[A-Za-z_][A-Za-z0-9_.]*\$?\d*/.exec(src.slice(i));
    if (word) { tokens.push({ t: "word", v: word[0] }); i += word[0].length; continue; }
    const op = /^(<>|<=|>=|[-+*/&=<>(),])/.exec(src.slice(i));
    if (op) { tokens.push({ t: "op", v: op[0] }); i += op[0].length; continue; }
    throw new Unsupported(`character ${ch}`);
  }
  return tokens;
}

const isBlank = (v) => v === null || v === undefined || v === "";
const toNum = (v) => {
  if (isBlank(v)) return 0;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (typeof v === "number") return v;
  const n = Number(String(v).replace(/[,₹\s]/g, ""));
  if (!Number.isFinite(n)) throw new Unsupported("text used as a number");
  return n;
};
const toText = (v) => (isBlank(v) ? "" : typeof v === "boolean" ? (v ? "TRUE" : "FALSE") : String(v));
const toBool = (v) => (typeof v === "boolean" ? v : typeof v === "number" ? v !== 0 : String(v).toUpperCase() === "TRUE");

function compare(a, b, op) {
  let x;
  let y;
  if ((typeof a === "number" || isBlank(a)) && (typeof b === "number" || isBlank(b))) {
    x = toNum(a);
    y = toNum(b);
  } else {
    x = toText(a).toLowerCase();
    y = toText(b).toLowerCase();
  }
  switch (op) {
    case "=": return x === y;
    case "<>": return x !== y;
    case "<": return x < y;
    case ">": return x > y;
    case "<=": return x <= y;
    case ">=": return x >= y;
    default: throw new Unsupported(op);
  }
}

/**
 * Works out `formula` (without the leading "="). `cell(address)` gives the value of another cell on
 * the same sheet (already worked out). Returns a number, text or boolean, or null when the formula
 * uses something not supported.
 */
function evaluateFormula(formula, cell) {
  let tokens;
  try {
    tokens = tokenize(String(formula || "").replace(/^=/, ""));
  } catch {
    return null;
  }
  let pos = 0;
  const peek = () => tokens[pos];
  const isOp = (v) => peek()?.t === "op" && peek().v === v;
  const expect = (v) => {
    if (!isOp(v)) throw new Unsupported(`expected ${v}`);
    pos++;
  };

  function args() {
    expect("(");
    const list = [];
    if (isOp(")")) { pos++; return list; }
    for (;;) {
      list.push(isOp(",") || isOp(")") ? () => "" : lazy());
      if (isOp(",")) { pos++; continue; }
      expect(")");
      return list;
    }
  }
  // An argument kept as a function, so IF only works out the branch it takes.
  function lazy() {
    const start = pos;
    comparison(); // parse once to find where the argument ends
    const end = pos;
    return () => {
      const saved = pos;
      pos = start;
      const v = comparison();
      if (pos !== end) throw new Unsupported("argument");
      pos = saved;
      return v;
    };
  }

  function primary() {
    const tok = peek();
    if (!tok) throw new Unsupported("end of formula");
    if (tok.t === "num") { pos++; return tok.v; }
    if (tok.t === "str") { pos++; return tok.v; }
    if (tok.t === "op" && tok.v === "(") {
      pos++;
      const v = comparison();
      expect(")");
      return v;
    }
    if (tok.t === "word") {
      pos++;
      const name = tok.v.toUpperCase();
      if (isOp("(")) {
        const a = args();
        switch (name) {
          case "IF": {
            if (a.length < 2 || a.length > 3) throw new Unsupported("IF");
            return toBool(a[0]()) ? a[1]() : a.length === 3 ? a[2]() : false;
          }
          case "AND": return a.every((f) => toBool(f()));
          case "OR": return a.some((f) => toBool(f()));
          case "NOT": return !toBool(a[0]());
          case "UPPER": return toText(a[0]()).toUpperCase();
          case "LOWER": return toText(a[0]()).toLowerCase();
          case "TRIM": return toText(a[0]()).replace(/\s+/g, " ").trim();
          default: throw new Unsupported(name);
        }
      }
      if (name === "TRUE") return true;
      if (name === "FALSE") return false;
      if (/^\$?[A-Z]{1,3}\$?\d+$/.test(name)) {
        if (isOp(":")) throw new Unsupported("range");
        return cell(name.replace(/\$/g, ""));
      }
      throw new Unsupported(name);
    }
    throw new Unsupported(String(tok.v));
  }

  function unary() {
    if (isOp("-")) { pos++; return -toNum(unary()); }
    if (isOp("+")) { pos++; return toNum(unary()); }
    return primary();
  }
  function term() {
    let v = unary();
    while (isOp("*") || isOp("/")) {
      const op = tokens[pos++].v;
      const r = unary();
      if (op === "*") v = toNum(v) * toNum(r);
      else {
        if (toNum(r) === 0) throw new Unsupported("divide by 0");
        v = toNum(v) / toNum(r);
      }
    }
    return v;
  }
  function additive() {
    let v = term();
    while (isOp("+") || isOp("-") || isOp("&")) {
      const op = tokens[pos++].v;
      const r = term();
      v = op === "&" ? toText(v) + toText(r) : op === "+" ? toNum(v) + toNum(r) : toNum(v) - toNum(r);
    }
    return v;
  }
  function comparison() {
    const v = additive();
    if (["=", "<>", "<", ">", "<=", ">="].some(isOp)) {
      const op = tokens[pos++].v;
      return compare(v, additive(), op);
    }
    return v;
  }

  try {
    const value = comparison();
    if (pos !== tokens.length) return null;
    return value;
  } catch (err) {
    if (err instanceof Unsupported) return null;
    throw err;
  }
}

module.exports = { evaluateFormula };
