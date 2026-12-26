// The answers at the two reviews drive the run (issue 65): these tests run the
// flow of cinatra/oas.json step by step and record which model-bridge steps
// start, for every answer in tests/fixtures/gate-answer-scenarios.json.
//
// The step trace below follows the pinned runtime's rules for the node kinds
// this flow uses, as listed here. It refuses another node kind, and its template
// reader refuses most constructs it does not read (the reader's contract below
// lists what it reads, refuses and ignores), so that a change it cannot follow
// fails here instead of passing:
//   - an ApiNode is recorded with its inputs and returns fixed outputs; no
//     request is sent;
//   - an InputMessageNode takes the next answer as its `userResponse`, and the
//     run pauses there when no answer is left;
//   - a PluginExtractNode (the runtime's ExtractValueFromJsonStep) parses its
//     text and runs a jq program per output; the trace follows only the programs
//     this flow pins (EXPECTED_PROGRAM and effective below) through JavaScript
//     twins, and only for a text that the runtime's extractor reads whole: one
//     strict JSON text without a code fence, as the wrap step writes it (see
//     parseLikeTheStep). A program that gives null leaves its output to the
//     output's default, as the runtime's extractor does;
//   - a PluginTemplateNode renders its template with the template reader below
//     (not Jinja; its contract lists what it reads) and writes it
//     as its one output, `output` or the name that its output_mapping gives;
//     the trace follows only a node that declares exactly that output, as a
//     string (see renderLikeTheStep);
//   - a BranchingNode follows the branch that its mapping names for the value,
//     else "default";
//   - every step but the end records what it writes when it completes (an input
//     message step that pauses for an answer returns before it records), a
//     branching or output message step an empty set, and a step whose written
//     outputs differ from the ones it declares throws (for a StartNode that
//     declares no outputs, the declared ones are its inputs);
//   - an input of a step other than the start takes the newest value of a data
//     edge into it from a step that has run, else its default, and the trace
//     throws when it has neither; a start input takes the run's input
//     (START_INPUTS below), else its default (undefined when it has none);
//   - when a step runs, a data edge into it that names an input it does not
//     declare throws, and so does a data edge into it from a step that has run
//     that reads an output that step did not write; the start checks the edges
//     into it after it records, so an edge from the start into the start is
//     checked too. The output that an edge reads from a step that has not run
//     yet is not checked (the edge gives no value), and no edge into a step
//     that does not run is checked;
//   - a name that the flow gives (a step, an output, an input, a start input,
//     a parse step, a template variable or filter) is looked up only among an
//     object's own properties, never among the ones every JavaScript object
//     inherits (toString, constructor).
//
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const packageRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const oas = JSON.parse(readFileSync(path.join(packageRoot, "cinatra", "oas.json"), "utf8"));
const scenarios = JSON.parse(
  readFileSync(path.join(packageRoot, "tests", "fixtures", "gate-answer-scenarios.json"), "utf8"),
);

// ---------------------------------------------------------------------------
// The template reader of this trace. It reads the decision steps' templates and
// the closing message; it is not Jinja. This comment lists what it reads and
// what it refuses. After each claim in the lists below it names, in quotes, a
// test of this file that runs that code, or says "not driven by a test" where
// no test of this file runs it. A test named in quotes is in "the template
// reader of the step trace" unless another block is named; "applies whitespace control, ..." is
// "applies whitespace control, set, if, elif, else and filters", "reads a
// loop over a list, ..." is "reads a loop over a list, a block set, the none
// and mapping tests and a dict entry", and "reads a name of letters, ..." is
// "reads a name of letters, digits and underscores, bound and printed".
// Tags
// - It splits text from {{ }} print tags and {% %} statement tags ("applies
//   whitespace control, ...").
// - A tag ends at its first closer, also when that closer is inside a string
//   literal (not driven by a test).
// - A {% tag closed by }} or a {{ tag closed by %} throws ("refuses a tag whose
//   opener and closer do not pair"); the same with "-" on the tag (not driven
//   by a test).
// - "-" on a statement tag trims the whitespace next to it ("applies whitespace
//   control, ..."); "-" on a print tag does the same (not driven by a test).
// - {# #} writes nothing and ends at the first #}, also when it holds a print
//   tag ("writes nothing for a comment, also one that holds a print tag").
// - A comment with "-" throws ("refuses a construct it does not follow").
// - {# or #} inside a print or statement tag throws ("refuses comment-looking
//   text inside a print or statement tag").
// - {{, {% or {# left in the text after the scan throws (not driven by a test).
// Statements
// - set NAME = expr assigns the value ("applies whitespace control, ...").
// - if, elif, else and endif run the first arm whose test is true, else the
//   else body ("applies whitespace control, ...").
// - set NAME ... endset assigns the text its body writes ("reads a loop over a
//   list, ..."), and a set inside it does not reach past endset ("keeps a set
//   inside a block set to that block").
// - for NAME in expr ... endfor runs its body once for each item of a list,
//   then gives NAME its earlier value back ("reads a loop over a list, ..."),
//   or unbinds NAME when it had no value ("binds a name in its own map,
//   __proto__ and constructor too").
// - for throws for an else, a target of two names, an if filter after the
//   list, a set inside the loop and a value that is not a list ("refuses a
//   construct it does not follow"); for the target loop and the word recursive
//   it throws too (not driven by a test).
// - true, false, none, True, False and None throw as the target of set, a block
//   set or for ("refuses a constant name as an assignment target").
// - endset, endfor, endif and else throw when the tag holds more than the word,
//   and elif throws without a test ("refuses a malformed closing tag").
// - A block closed by the closing word of another block throws ("refuses a
//   block whose closing statement belongs to another block").
// - Another statement word, a set that is neither form and a block without its
//   closing tag throw (not driven by a test).
// Names
// - A name of ASCII letters, digits and "_" that does not start with a digit
//   is read ("reads a name of letters, digits and underscores, bound and
//   printed"); a name with another letter, or one that starts with a digit,
//   throws (not driven by a test).
// - Names are bound in a Map, so a name such as __proto__ or constructor is
//   its own entry ("binds a name in its own map, __proto__ and constructor
//   too": __proto__ as an input, a for target and a set target, constructor as
//   a block-set name).
// - A name that is not bound throws ("keeps a set inside a block set to that
//   block"; "binds a name in its own map, __proto__ and constructor too";
//   "refuses a variable that the template is not given, also when its name is
//   inherited", in the block on own properties).
// Expressions
// - String literals in single quotes ("applies whitespace control, ...") and
//   in double quotes (not driven by a test).
// - The escapes \\ ("writes a string with tojson as the runtime's Jinja does",
//   through the wrap step's template) and \uXXXX ("applies whitespace control,
//   ..."); \', \", \n, \r, \t and \xXX (not driven by a test). Another escape,
//   and \u or \x without its hex digits, throw (not driven by a test).
// - Whole numbers ("applies whitespace control, ..."); a "." throws (not driven
//   by a test).
// - true ("applies whitespace control, ..."); True, false and False (not driven
//   by a test).
// - Parentheses, x if t else y, and, ==, > and in ("applies whitespace control,
//   ...").
// - not and != ("says that the list was not created and that records made while
//   collecting stay, when no list came back", in "the closing message tells what
//   happened after create").
// - List literals [a, b], or, <, <=, >=, not in, and an if without else, which
//   throws (not driven by a test).
// - in finds a key of a dict ("reads a loop over a list, ...") and a substring
//   of a string ("applies whitespace control, ..."); an item of a list (not
//   driven by a test); in of another pair of values throws (not driven by a
//   test).
// - is none, is not none and is mapping ("reads a loop over a list, ..."); is
//   not mapping (not driven by a test); another test throws ("refuses a
//   construct it does not follow").
// - x[key] reads a string key that a dict holds ("reads a loop over a list,
//   ..."); a key that the dict does not hold, and an index into a list, throw
//   ("refuses a construct it does not follow"); a key that is not a string, on
//   a dict, throws (not driven by a test).
// - == or != with a list, and <, >, <= or >= with a value that is not a number,
//   throw (not driven by a test).
// - Other text that the expression reader cannot parse throws, for example an
//   unterminated string, a missing ) or a character it does not read (not
//   driven by a test).
// Filters and printing
// - string, lower, replace, truncate(length, true, end, leeway), unique(true),
//   list and length ("applies whitespace control, ..."); first (not driven by a
//   test).
// - tojson of a string ("writes a string with tojson as the runtime's Jinja
//   does"); of a list, a dict, a number, true, false and null ("writes a list
//   and a dict with tojson as the runtime's Jinja does"; a dict's keys in their
//   own order; a number as JavaScript writes it, which reads as the same value); of
//   an undefined value it throws ("refuses a construct it does not follow").
// - A filter's function gets the arguments the template gives and ignores ones
//   it does not take, for example length(1) (not driven by a test). A filter
//   given a value or arguments it does not take throws, for example lower of a
//   number or truncate without true (not driven by a test).
// - Another filter name throws ("refuses a filter that the trace does not
//   follow, also when its name is inherited", in the block on own properties).
// - A print writes a string as it is and a number in decimal ("applies
//   whitespace control, ..."), and null as None (not driven by a test; the
//   string filter writes null as None in "applies whitespace control, ...");
//   a print of a boolean, list or dict throws (not driven by a test).
// Where a template outside the flow uses Jinja the reader does not follow, the
// reader can read it differently from the runtime. For the flow's own closing
// message, the PR compares the runtime's renders with these tests.

function decodeLiteral(body) {
  // Jinja decodes a string literal with Python's unicode-escape codec.
  let out = "";
  for (let i = 0; i < body.length; i += 1) {
    const c = body[i];
    if (c !== "\\") {
      out += c;
      continue;
    }
    const n = body[i + 1];
    i += 1;
    if (n === "\\" || n === "'" || n === '"') out += n;
    else if (n === "n") out += "\n";
    else if (n === "r") out += "\r";
    else if (n === "t") out += "\t";
    else if (n === "u" || n === "x") {
      const width = n === "u" ? 4 : 2;
      const hex = body.slice(i + 1, i + 1 + width);
      if (!/^[0-9a-fA-F]+$/.test(hex) || hex.length !== width) throw new Error(`bad escape \\${n}${hex}`);
      out += String.fromCharCode(parseInt(hex, 16));
      i += width;
    } else throw new Error(`escape \\${n} is not followed`);
  }
  return out;
}

function tokenizeExpression(src) {
  const tokens = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) {
      i += 1;
    } else if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < src.length && src[j] !== c) j += src[j] === "\\" ? 2 : 1;
      if (j >= src.length) throw new Error("unterminated string");
      tokens.push({ t: "str", v: decodeLiteral(src.slice(i + 1, j)) });
      i = j + 1;
    } else if (/[0-9]/.test(c)) {
      let j = i;
      while (j < src.length && /[0-9]/.test(src[j])) j += 1;
      tokens.push({ t: "num", v: Number(src.slice(i, j)) });
      i = j;
    } else if (/[A-Za-z_]/.test(c)) {
      let j = i;
      while (j < src.length && /[A-Za-z0-9_]/.test(src[j])) j += 1;
      tokens.push({ t: "name", v: src.slice(i, j) });
      i = j;
    } else {
      const two = src.slice(i, i + 2);
      if (["==", "!=", ">=", "<="].includes(two)) {
        tokens.push({ t: "op", v: two });
        i += 2;
      } else if ("|(),[]<>".includes(c)) {
        tokens.push({ t: "op", v: c });
        i += 1;
      } else throw new Error(`character ${c} is not followed`);
    }
  }
  return tokens;
}

function parseExpression(src) {
  const tokens = tokenizeExpression(src);
  let p = 0;
  const peek = () => tokens[p];
  const isName = (v) => peek()?.t === "name" && peek().v === v;
  const isOp = (v) => peek()?.t === "op" && peek().v === v;
  const take = () => tokens[p++];
  const expectOp = (v) => {
    if (!isOp(v)) throw new Error(`expected ${v} in ${src}`);
    take();
  };

  function conditional() {
    const left = orExpr();
    if (isName("if")) {
      take();
      const test = orExpr();
      if (!isName("else")) throw new Error("conditional without else");
      take();
      const right = conditional();
      return { k: "cond", test, left, right };
    }
    return left;
  }
  function orExpr() {
    let left = andExpr();
    while (isName("or")) {
      take();
      left = { k: "or", left, right: andExpr() };
    }
    return left;
  }
  function andExpr() {
    let left = notExpr();
    while (isName("and")) {
      take();
      left = { k: "and", left, right: notExpr() };
    }
    return left;
  }
  function notExpr() {
    if (isName("not")) {
      take();
      return { k: "not", value: notExpr() };
    }
    return compare();
  }
  function compare() {
    let left = filtered();
    if (isName("is")) {
      take();
      let negate = false;
      if (isName("not")) {
        take();
        negate = true;
      }
      const name = take();
      if (name?.t !== "name" || !["none", "mapping"].includes(name.v)) throw new Error(`the test ${name?.v} is not followed`);
      left = { k: "test", name: name.v, value: left };
      if (negate) left = { k: "not", value: left };
    }
    for (;;) {
      if (peek()?.t === "op" && ["==", "!=", ">", "<", ">=", "<="].includes(peek().v)) {
        const op = take().v;
        left = { k: "cmp", op, left, right: filtered() };
      } else if (isName("in")) {
        take();
        left = { k: "in", left, right: filtered() };
      } else if (isName("not") && tokens[p + 1]?.t === "name" && tokens[p + 1].v === "in") {
        take();
        take();
        left = { k: "not", value: { k: "in", left, right: filtered() } };
      } else return left;
    }
  }
  function filtered() {
    let value = primary();
    while (isOp("[")) {
      take();
      const index = conditional();
      expectOp("]");
      value = { k: "item", value, index };
    }
    while (isOp("|")) {
      take();
      const name = take();
      if (name?.t !== "name") throw new Error("filter name expected");
      const args = [];
      if (isOp("(")) {
        take();
        while (!isOp(")")) {
          args.push(conditional());
          if (isOp(",")) take();
          else if (!isOp(")")) throw new Error("expected , or )");
        }
        take();
      }
      value = { k: "filter", name: name.v, value, args };
    }
    return value;
  }
  function primary() {
    const tok = take();
    if (!tok) throw new Error(`unexpected end of ${src}`);
    if (tok.t === "str" || tok.t === "num") return { k: "lit", v: tok.v };
    if (tok.t === "name") {
      if (tok.v === "true" || tok.v === "True") return { k: "lit", v: true };
      if (tok.v === "false" || tok.v === "False") return { k: "lit", v: false };
      if (["if", "else", "or", "and", "not", "in"].includes(tok.v)) throw new Error(`unexpected ${tok.v}`);
      return { k: "var", name: tok.v };
    }
    if (tok.t === "op" && tok.v === "(") {
      const inner = conditional();
      expectOp(")");
      return inner;
    }
    if (tok.t === "op" && tok.v === "[") {
      const items = [];
      while (!isOp("]")) {
        items.push(conditional());
        if (isOp(",")) take();
        else if (!isOp("]")) throw new Error("expected , or ]");
      }
      take();
      return { k: "list", items };
    }
    throw new Error(`unexpected ${tok.v}`);
  }
  const tree = conditional();
  if (p !== tokens.length) throw new Error(`trailing tokens in ${src}`);
  return tree;
}

function pyStr(v) {
  if (v === undefined || v === null) return "None";
  if (typeof v === "string") return v;
  if (typeof v === "number") return String(v);
  throw new Error(`the string filter of a ${typeof v} is not followed`);
}

function isMapping(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function truthy(v) {
  if (Array.isArray(v)) return v.length > 0;
  return Boolean(v);
}

const FILTERS = {
  string: (v) => pyStr(v),
  lower: (v) => {
    if (typeof v !== "string") throw new Error("lower of a non-string");
    return v.toLowerCase();
  },
  replace: (v, from, to) => {
    if (typeof v !== "string") throw new Error("replace of a non-string");
    return v.split(from).join(to);
  },
  truncate: (v, length, killwords, end, leeway) => {
    if (typeof v !== "string" || killwords !== true || typeof end !== "string" || typeof leeway !== "number") {
      throw new Error("only truncate(length, true, end, leeway) is followed");
    }
    const chars = Array.from(v);
    if (chars.length <= length + leeway) return v;
    return chars.slice(0, length - Array.from(end).length).join("") + end;
  },
  unique: (v, caseSensitive) => {
    if (!Array.isArray(v) || caseSensitive !== true) throw new Error("only unique(true) of a list is followed");
    return [...new Set(v)];
  },
  list: (v) => {
    if (!Array.isArray(v)) throw new Error("list of a non-list");
    return [...v];
  },
  length: (v) => {
    if (typeof v === "string") return Array.from(v).length;
    if (Array.isArray(v)) return v.length;
    throw new Error("length of a non-sequence");
  },
  first: (v) => {
    if (!Array.isArray(v)) throw new Error("first of a non-list");
    return v[0];
  },
  tojson: (v) => pyHtmlSafeJsonString(v),
};

/**
 * Jinja's tojson of a string: Python's json.dumps (ensure_ascii: every
 * character outside space..tilde as \uXXXX in lower-case hex, a character
 * above U+FFFF as its surrogate pair), then <, >, & and ' as <, >,
 * & and ' (jinja2 utils.htmlsafe_json_dumps; the runtime's template environment
 * keeps a dict's keys in their own order). A value that JSON does not hold throws.
 */
function pyHtmlSafeJsonString(v) {
  const hex = (n) => `\\u${n.toString(16).padStart(4, "0")}`;
  const SHORT = { '"': '\\"', "\\": "\\\\", "\n": "\\n", "\r": "\\r", "\t": "\\t", "\b": "\\b", "\f": "\\f" };
  const dumps = (x) => {
    if (x === null) return "null";
    if (typeof x === "number" || typeof x === "boolean") return String(x);
    if (Array.isArray(x)) return `[${x.map(dumps).join(", ")}]`;
    if (isMapping(x)) {
      return `{${Object.keys(x)
        .map((k) => `${dumps(k)}: ${dumps(x[k])}`)
        .join(", ")}}`;
    }
    if (typeof x !== "string") throw new Error(`tojson of a ${typeof x} is not followed`);
    let out = '"';
    for (const ch of x) {
      const c = ch.codePointAt(0);
      if (SHORT[ch]) out += SHORT[ch];
      else if (c >= 0x20 && c <= 0x7e) out += ch;
      else if (c > 0xffff) out += hex(0xd800 + ((c - 0x10000) >> 10)) + hex(0xdc00 + ((c - 0x10000) & 0x3ff));
      else out += hex(c);
    }
    return `${out}"`;
  };
  return dumps(v).replaceAll("<", "\\u003c").replaceAll(">", "\\u003e").replaceAll("&", "\\u0026").replaceAll("'", "\\u0027");
}

function evaluate(node, scope) {
  switch (node.k) {
    case "lit":
      return node.v;
    case "var":
      if (!scope.has(node.name)) throw new Error(`${node.name} is not defined`);
      return scope.get(node.name);
    case "list":
      return node.items.map((item) => evaluate(item, scope));
    case "cond":
      return truthy(evaluate(node.test, scope)) ? evaluate(node.left, scope) : evaluate(node.right, scope);
    case "or": {
      const left = evaluate(node.left, scope);
      return truthy(left) ? left : evaluate(node.right, scope);
    }
    case "and": {
      const left = evaluate(node.left, scope);
      return truthy(left) ? evaluate(node.right, scope) : left;
    }
    case "not":
      return !truthy(evaluate(node.value, scope));
    case "in": {
      const left = evaluate(node.left, scope);
      const right = evaluate(node.right, scope);
      if (isMapping(right) && typeof left === "string") return Object.hasOwn(right, left);
      if (typeof right === "string" && typeof left === "string") return right.includes(left);
      if (Array.isArray(right)) return right.includes(left);
      throw new Error("in of this pair is not followed");
    }
    case "cmp": {
      const l = evaluate(node.left, scope);
      const r = evaluate(node.right, scope);
      if (node.op === "==" || node.op === "!=") {
        if (Array.isArray(l) || Array.isArray(r)) throw new Error("list comparison is not followed");
        return node.op === "==" ? l === r : l !== r;
      }
      if (typeof l !== "number" || typeof r !== "number") throw new Error("order comparison of non-numbers");
      return { ">": l > r, "<": l < r, ">=": l >= r, "<=": l <= r }[node.op];
    }
    case "test": {
      const v = evaluate(node.value, scope);
      return node.name === "none" ? v === null || v === undefined : isMapping(v);
    }
    case "item": {
      // A string key that the dict holds; anything else throws.
      const v = evaluate(node.value, scope);
      const key = evaluate(node.index, scope);
      if (!isMapping(v) || typeof key !== "string") throw new Error("only a string key of a dict is followed");
      if (!Object.hasOwn(v, key)) throw new Error(`the key ${key} is not in the dict`);
      return v[key];
    }
    case "filter": {
      const fn = Object.hasOwn(FILTERS, node.name) ? FILTERS[node.name] : undefined;
      if (!fn) throw new Error(`filter ${node.name} is not followed`);
      return fn(evaluate(node.value, scope), ...node.args.map((a) => evaluate(a, scope)));
    }
    default:
      throw new Error(`node ${node.k} is not followed`);
  }
}

function renderTemplate(template, variables) {
  // Split into text and tags, applying the "-" whitespace control. The scan
  // takes the earliest opener: a comment writes nothing and ends at the first
  // "#}", also when it holds a print tag, as the closing message's input hint
  // does. A comment with the "-" whitespace control throws, and so does a print
  // or statement tag that holds comment-looking text or whose closer is of the
  // other kind.
  const parts = [];
  const re = /\{#([\s\S]*?)#\}|(\{%-?|\{\{-?)([\s\S]*?)(-?%\}|-?\}\})/g;
  let last = 0;
  let m;
  while ((m = re.exec(template)) !== null) {
    parts.push({ kind: "text", value: template.slice(last, m.index) });
    last = re.lastIndex;
    if (m[2] === undefined) {
      if (m[1].startsWith("-") || m[1].endsWith("-")) throw new Error("a comment with whitespace control is not followed");
      continue;
    }
    if (m[3].includes("{#") || m[3].includes("#}")) throw new Error("comment-looking text inside a tag is not followed");
    if (m[2].startsWith("{%") !== m[4].endsWith("%}")) throw new Error("a tag whose opener and closer do not pair is not followed");
    parts.push({
      kind: m[2].startsWith("{%") ? "stmt" : "print",
      body: m[3].trim(),
      trimBefore: m[2].endsWith("-"),
      trimAfter: m[4].startsWith("-"),
    });
  }
  parts.push({ kind: "text", value: template.slice(last) });
  if (/\{#|\{%|\{\{/.test(parts.filter((x) => x.kind === "text").map((x) => x.value).join(""))) {
    throw new Error("a tag this subset does not read");
  }
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i];
    if (part.kind === "text") continue;
    if (part.trimBefore && parts[i - 1]?.kind === "text") parts[i - 1].value = parts[i - 1].value.replace(/\s+$/, "");
    if (part.trimAfter && parts[i + 1]?.kind === "text") parts[i + 1].value = parts[i + 1].value.replace(/^\s+/, "");
  }

  // Build the statement tree.
  // These names are constants; as a set or for target they throw.
  const assignable = (name) => {
    if (["true", "false", "none", "True", "False", "None"].includes(name)) throw new Error(`can't assign to the constant ${name}`);
  };
  let pos = 0;
  let loopDepth = 0;
  function block(stops) {
    const body = [];
    while (pos < parts.length) {
      const part = parts[pos];
      if (part.kind === "text") {
        if (part.value) body.push({ k: "text", v: part.value });
        pos += 1;
        continue;
      }
      if (part.kind === "print") {
        body.push({ k: "print", expr: parseExpression(part.body) });
        pos += 1;
        continue;
      }
      const word = part.body.split(/\s+/)[0];
      if (stops.includes(word)) {
        // A closing tag holds its word alone ("endfor garbage" throws); elif
        // carries a test.
        if (word !== "elif" && part.body !== word) throw new Error(`a malformed closing tag is not followed: ${part.body}`);
        return body;
      }
      pos += 1;
      if (word === "set") {
        // A set inside a loop throws: the trace does not follow its scope.
        if (loopDepth > 0) throw new Error("a set inside a loop is not followed");
        const bm = /^set\s+([A-Za-z_][A-Za-z0-9_]*)$/.exec(part.body);
        if (bm) {
          assignable(bm[1]);
          // The block form: the name takes the text the body writes.
          const inner = block(["endset"]);
          pos += 1;
          body.push({ k: "blockset", name: bm[1], body: inner });
          continue;
        }
        const sm = /^set\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*([\s\S]+)$/.exec(part.body);
        if (!sm) throw new Error(`set not followed: ${part.body}`);
        assignable(sm[1]);
        body.push({ k: "set", name: sm[1], expr: parseExpression(sm[2]) });
      } else if (word === "for") {
        // One loop name over a list; an else, a filter, recursive or the name loop throws.
        const fm = /^for\s+([A-Za-z_][A-Za-z0-9_]*)\s+in\s+([\s\S]+)$/.exec(part.body);
        if (!fm || /\s(if|recursive)\s|\s(if|recursive)$/.test(fm[2]) || fm[1] === "loop") throw new Error(`for not followed: ${part.body}`);
        assignable(fm[1]);
        loopDepth += 1;
        const inner = block(["endfor", "else"]);
        loopDepth -= 1;
        if (parts[pos].body.split(/\s+/)[0] !== "endfor") throw new Error("for with else is not followed");
        pos += 1;
        body.push({ k: "for", name: fm[1], iter: parseExpression(fm[2]), body: inner });
      } else if (word === "if") {
        const arms = [{ test: parseExpression(part.body.slice(2)), body: block(["elif", "else", "endif"]) }];
        let otherwise = [];
        for (;;) {
          const stop = parts[pos];
          if (!stop) throw new Error("if without endif");
          const stopWord = stop.body.split(/\s+/)[0];
          pos += 1;
          if (stopWord === "elif") arms.push({ test: parseExpression(stop.body.slice(4)), body: block(["elif", "else", "endif"]) });
          else if (stopWord === "else") otherwise = block(["endif"]);
          else if (stopWord === "endif") break;
        }
        body.push({ k: "if", arms, otherwise });
      } else throw new Error(`statement ${word} is not followed`);
    }
    if (stops.length > 0) throw new Error(`missing ${stops.join("/")}`);
    return body;
  }
  const tree = block([]);
  if (pos !== parts.length) throw new Error("unbalanced statements");

  // A Map binds a name as its own entry; a plain object would hide or reach
  // inherited names such as __proto__.
  const scope = new Map(Object.entries(variables));
  let out = "";
  function run(body) {
    for (const st of body) {
      if (st.k === "text") out += st.v;
      else if (st.k === "print") out += pyStr(evaluate(st.expr, scope));
      else if (st.k === "set") scope.set(st.name, evaluate(st.expr, scope));
      else if (st.k === "blockset") {
        // The block runs in its own scope: a set inside it does not reach past
        // endset, and the name gets the captured text.
        const outer = out;
        const kept = new Map(scope);
        out = "";
        run(st.body);
        const text = out;
        out = outer;
        scope.clear();
        for (const [name, value] of kept) scope.set(name, value);
        scope.set(st.name, text);
      } else if (st.k === "for") {
        const items = evaluate(st.iter, scope);
        if (!Array.isArray(items)) throw new Error("a for over anything but a list is not followed");
        const had = scope.has(st.name);
        const saved = scope.get(st.name);
        for (const item of items) {
          scope.set(st.name, item);
          run(st.body);
        }
        if (had) scope.set(st.name, saved);
        else scope.delete(st.name);
      }
      else if (st.k === "if") {
        const arm = st.arms.find((a) => truthy(evaluate(a.test, scope)));
        run(arm ? arm.body : st.otherwise);
      }
    }
  }
  run(tree);
  return out;
}

// ---------------------------------------------------------------------------
// The parse step. Its jq program is pinned: the same text as the flow's, built
// from the review's snapshot (core hitl-gate-submit.ts:352-389).
//
// The wrap step hands the parse step {"answer": <the answer as a JSON string>,
// "shown": <the values that the review showed>}
// with every backtick escaped, so the runtime's extractor, which splits its
// text on three backticks and repairs each part (json_repair), gets one strict
// JSON text and parses it whole. The program reads the answer by its parsed
// value: strict JSON only (each token as RFC 8259 writes it, no key twice in
// an object, nothing after the value), compared by value, never by its bytes.

const SNAPSHOTS = {
  schema_decision_parse: {
    type: "scrape-schema", keys: ["type", "instructions", "outputSchema", "seedUrls", "snapshotAt"],
  },
  list_decision_parse: {
    type: "final-list", keys: ["type", "listName", "memberRefs", "memberCount", "snapshotAt"],
  },
};

/** One strict JSON token; the same regular expression runs in jq (Oniguruma) and here. */
const TOKEN = String.raw`"(?:[^"\\\x00-\x1f]|\\["\\/bfnrt]|\\u[0-9a-fA-F]{4})*"|-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?(?![0-9.eE+-])|true|false|null|[{}\[\]:,]|[ \t\n\r]+`;
const SPACE = String.raw`^[ \t\n\r]`;

const STRICT_DEF =
    "def strict: . as $raw " +
    `| [scan(${JSON.stringify(TOKEN)})] as $tok ` +
    '| if ($tok | add // "") != $raw then [] ' +
    `elif (reduce ($tok[] | select(test(${JSON.stringify(SPACE)}) | not)) as $t ` +
    "({s: [], k: null, ok: true}; " +
    "if .ok | not then . " +
    'elif $t == "{" then .s += [[]] | .k = null ' +
    'elif $t == "[" then .s += [null] | .k = null ' +
    'elif $t == "}" or $t == "]" then .s |= .[:-1] | .k = null ' +
    'elif $t == ":" then (if .k == null or (.s | length) == 0 or (.s[-1] | type) != "array" then .ok = false ' +
    "else (.k | fromjson) as $key | (.s | length - 1) as $n " +
    "| if any(.s[$n][]; . == $key) then .ok = false else .s[$n] += [$key] | .k = null end end) " +
    'elif ($t | startswith("\\"")) then .k = $t ' +
    "else .k = null end) | .ok) | not then [] " +
    "else [try fromjson] end; ";

function EXPECTED_PROGRAM(snapshot) {
  const program = BASE_PROGRAM(snapshot);
  const tail = 'if type == "object" and keys_unsorted == ["answer", "shown"] ';
  const at = program.indexOf(tail);
  const prefix = program.slice(0, at) + WS_DEF + NONBLANK_DEF;
  const verdict = `def effective: (${program.slice(at)}) as $v | `;
  const finish = ' | .verdict = (if $v == "approve" and .problem != "" then "invalid" else $v end); effective | .';
  if (snapshot.type === "scrape-schema") {
    return prefix + CHECKS_DEF.slice(TEXT_DEF.length) + verdict +
      '.shown | {seedUrls: (.seedUrls | if seedlist then . else [] end), outputSchema: (.outputSchema | if type == "object" then . else {} end), ' +
      'instructions: (.instructions | if type == "string" then . else "" end), problem: problem}' + finish;
  }
  return prefix + MEMBERLIST_DEF + CLEAN_DEF + UNITS_DEF +
    'def parsed: if type == "string" then (strict | .[0]) else null end; ' + verdict +
    '(.answer | parsed) as $outer | ' +
    '($outer | type == "object" and keys_unsorted == ["text", "attachments"]) as $envelope | ' +
    '(if $envelope then ($outer.text | parsed) else $outer end | if type == "object" then . else {} end) as $given | ' +
    '($given.listName | single | if type == "string" then . else "" end) as $name | ' +
    '($given.note | if type == "string" then . else "" end) as $note | ' +
    '($name | nonblank and units <= 2000) as $valid | .shown | ' +
    '{listName: (if $valid then $name else "" end), ' +
    'keptName: (if $valid then $name elif (.listName | type == "string") then .listName else "" end), ' +
    'previousMembers: (.candidateMembers | if memberlist then . else [] end), ' +
    'note: (if $envelope and ($outer.attachments | type == "array" and length > 0) ' +
    'then {text: $note, attachments: $outer.attachments} | tojson else $note end), problem: ' +
    listProblemProgram('.cut == "yes"') + "}" + finish;
}

function BASE_PROGRAM(snapshot) {
  return (
    'def known: if . == "approve" or . == "revise" or . == "reject" then . else "unknown" end; ' +
    STRICT_DEF +
    "def textverdict(f): " +
    'if type != "string" then "unknown" ' +
    'elif . == "[Approved by operator]" then "approve" ' +
    'elif . == "[Rejected by operator]" then "reject" ' +
    'else (strict as $p | if ($p | length) == 1 then ($p[0] | f) else "unknown" end) end; ' +
    "def verdict: " +
    'if type != "object" then "unknown" ' +
    'elif has("decision") then ((.decision | known) as $d ' +
    '| if has("approved") and (if .approved == true then "approve" elif .approved == false then "reject" else "unknown" end) != $d then "unknown" ' +
    'elif has("text") and (.text | textverdict(verdict)) != $d then "unknown" ' +
    "else $d end) " +
    'elif . == {"approved": false} then "reject" ' +
    'elif . == {"approved": true} then "approve" ' +
    `elif keys_unsorted == ${JSON.stringify(snapshot.keys).replaceAll(",", ", ")} and .type == "${snapshot.type}" then "approve" ` +
    'else "unknown" end; ' +
    'if type == "object" and keys_unsorted == ["answer", "shown"] ' +
    'then (.answer | textverdict(if type == "object" and keys_unsorted == ["text", "attachments"] ' +
    "then (.text | textverdict(verdict)) else verdict end)) " +
    'else "unknown" end'
  );
}

// ---------------------------------------------------------------------------
// The shared checks (cinatra#5851): ONE per kind of value, the same jq text in every program that reads that kind,
// each with its JavaScript twin.
//   - a text is blank when it holds only whitespace, every Unicode whitespace counted (WS_DEF, NONBLANK_DEF);
//   - seed pages are a list with at least one address that is not blank (SEEDLIST_DEF);
//   - a scrape schema is one JSON object;
//   - members are a list of records (MEMBERLIST_DEF).
// Written with jq's own \u escapes, so the program text holds no invisible character.
const BACKSLASH = "\\";
const jqEscape = (hex) => `${BACKSLASH}u${hex}`;
const WS_CLASS =
  `[${BACKSLASH}${BACKSLASH}t${BACKSLASH}${BACKSLASH}n${jqEscape("000b")}${BACKSLASH}${BACKSLASH}f${BACKSLASH}${BACKSLASH}r ` +
  `${["0085", "00a0", "1680", "2000"].map(jqEscape).join("")}-${["200a", "2028", "2029", "202f", "205f", "3000", "feff"].map(jqEscape).join("")}]`;
const WS_DEF = `def ws: "${WS_CLASS}"; `;
const NONBLANK_DEF = String.raw`def nonblank: type == "string" and (test("\\A" + ws + "*\\z") | not); `;
const SEEDLIST_DEF = 'def seedlist: type == "array" and length > 0 and all(.[]; nonblank); ';
const CLEAN_DEF = String.raw`def clean: if type == "string" then gsub("\r\n|[\\p{Zl}\\p{Zp}]"; "\n") | gsub("(?![\n\t])[\\p{Cc}\\p{Cf}\\p{Default_Ignorable_Code_Point}]"; "") else . end; def single: clean | if type == "string" then gsub("[\n\t]"; " ") else . end; `;
const SCHEMA_DEF = String.raw`def schema: walk(if type == "object" then with_entries(.key |= clean) else clean end); `;
const SEEDS_DEF = String.raw`def seeds: if type == "array" then map(single) else . end; `;
const PROPOSAL_DEF = String.raw`def proposal: .plan |= clean | .instructions |= clean | .seedUrls |= seeds | .outputSchema |= schema; `;
const TEXT_DEF = String.raw`def nonblank: type == "string" and test("\\S"); `;
const UNITS_DEF = String.raw`def units: length + ([explode[] | select(. > 65535)] | length); `;
const LIMITED_DEF = String.raw`def limited: if units > 2000 then (reduce (.[:1999] | explode[]) as $c ({n:0, out:[]}; .n += ([$c] | implode | units) | if .n <= 1999 then .out += [$c] else . end) | .out | implode) + "…" else . end; `;
const SEED_CAP_DEF = String.raw`def capped: . as $lines | (reduce range(0; $lines | length) as $i ({out: [], n: -1, more: 0}; if .more == 0 and (.n + ($lines[$i] | units) + 1) <= 1900 then .out += [$lines[$i]] | .n += (($lines[$i] | units) + 1) else .more += 1 end)) | (.out | join("\n")) + (if .more > 0 then "\n… and \(.more) more" else "" end); `;
const PLAN_CUT_DEF = String.raw`def cut: (.plan | type == "string" and units > 2000) or (.seedUrls | seedlist and (join("\n") | units > 1900)) or (.outputSchema | type == "object" and (tojson | units > 2000)) or (.instructions | type == "string" and units > 2000); `;
const DISPLAY_DEF = String.raw`def displayname: (.proposedName | single | select(nonblank)) // (.listName | single | select(nonblank)) // ""; `;
const MEMBERLIST_DEF = 'def memberlist: type == "array" and all(.[]; type == "object"); ';

// The twins of the shared checks.
const WS_CHARS = "\t\n\u000b\f\r \u0085   -     　﻿";
const isNonBlank = (v) => typeof v === "string" && !new RegExp(`^[${WS_CHARS}]*$`).test(v);
const isSeedList = (v) => Array.isArray(v) && v.length > 0 && v.every(isNonBlank);
const isMemberList = (v) => Array.isArray(v) && v.every(isObject);
const MEMBERS_SENTENCE = "The members could not be read, so this list cannot be created. Send it back for revision with a note, or reject the run.";
const MEMBERS_CUT_SENTENCE = "The members are too many to show here in full, so this list cannot be created. Send it back for revision with a note asking for a smaller list, or reject the run.";
const NO_NAME_SENTENCE = "Type a list name before approving.";
const LONG_NAME_SENTENCE = "The list name is too long. Type a shorter name before approving.";
const listProblemProgram = (cut) =>
  `[if (.candidateMembers | memberlist) then empty else "${MEMBERS_SENTENCE}" end, ` +
  `if ($name | units) > 2000 then "${LONG_NAME_SENTENCE}" elif ($name | nonblank) then empty else "${NO_NAME_SENTENCE}" end, ` +
  `if ${cut} then "${MEMBERS_CUT_SENTENCE}" else empty end] | join(" ")`;
const listProblem = (name, members, cut) => [
  isMemberList(members) ? "" : MEMBERS_SENTENCE,
  name.length > 2000 ? LONG_NAME_SENTENCE : isNonBlank(name) ? "" : NO_NAME_SENTENCE,
  cut ? MEMBERS_CUT_SENTENCE : "",
].filter(Boolean).join(" ");

const DEFAULTS = {
  schema_decision_parse: { verdict: "", seedUrls: [], outputSchema: {}, instructions: "", problem: "" },
  list_decision_parse: { verdict: "", listName: "", keptName: "", previousMembers: [], note: "", problem: "" },
};

function effective(wrapped, snapshot) {
  const shown = wrapped.shown ?? {};
  const decision = jqVerdict(wrapped, snapshot);
  const verdict = (problem) => decision === "approve" && problem ? "invalid" : decision;
  if (snapshot.type === "scrape-schema") {
    const problem = planProblem(shown);
    return {
      verdict: verdict(problem), problem,
      seedUrls: isSeedList(shown.seedUrls) ? shown.seedUrls : [],
      outputSchema: isObject(shown.outputSchema) ? shown.outputSchema : {},
      instructions: typeof shown.instructions === "string" ? shown.instructions : "",
    };
  }
  const parsed = (text) => typeof text === "string" ? strictParse(text)[0] : null;
  const outer = parsed(wrapped.answer);
  const envelope = isObject(outer) && sameList(Object.keys(outer), ["text", "attachments"]);
  const answer = envelope ? parsed(outer.text) : outer;
  const given = isObject(answer) ? answer : {};
  const cleaned = single(given.listName);
  const name = typeof cleaned === "string" ? cleaned : "";
  const note = typeof given.note === "string" ? given.note : "";
  const problem = listProblem(name, shown.candidateMembers, shown.cut === "yes");
  const valid = isNonBlank(name) && name.length <= 2000;
  return {
    verdict: verdict(problem), problem,
    listName: valid ? name : "",
    keptName: valid ? name : typeof shown.listName === "string" ? shown.listName : "",
    previousMembers: isMemberList(shown.candidateMembers) ? shown.candidateMembers : [],
    note: envelope && Array.isArray(outer.attachments) && outer.attachments.length
      ? JSON.stringify({ text: note, attachments: outer.attachments }) : note,
  };
}

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const sameList = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * The strings as the pinned jq (jq 1.13.0 for Python) decodes them: a lone low surrogate (U+DC00 to U+DFFF)
 * becomes U+FFFD; a lone high surrogate (U+D800 to U+DBFF) makes jq raise an error, so the runtime's result
 * is not followed here and this throws.
 */
function jqStrings(v) {
  if (typeof v === "string") {
    if (/[\ud800-\udbff](?![\udc00-\udfff])/.test(v)) throw new Error("a lone high surrogate is not followed");
    return v.replace(/(?<![\ud800-\udbff])[\udc00-\udfff]/g, "\ufffd");
  }
  if (Array.isArray(v)) return v.map(jqStrings);
  if (isObject(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [jqStrings(k), jqStrings(x)]));
  return v;
}

/** The twin of `strict`: [value] for a strict JSON text without a duplicate key, else []. */
function strictParse(text) {
  const raw = jqStrings(text);
  const tokens = raw.match(new RegExp(TOKEN, "g")) ?? [];
  if (tokens.join("") !== raw) return [];
  const stack = [];
  let key = null;
  for (const t of tokens) {
    if (new RegExp(SPACE).test(t)) continue;
    if (t === "{") {
      stack.push([]);
      key = null;
    } else if (t === "[") {
      stack.push(null);
      key = null;
    } else if (t === "}" || t === "]") {
      stack.pop();
      key = null;
    } else if (t === ":") {
      if (key === null || stack.length === 0 || !Array.isArray(stack.at(-1))) return [];
      const k = jqStrings(JSON.parse(key));
      if (stack.at(-1).includes(k)) return [];
      stack.at(-1).push(k);
      key = null;
    } else if (t.startsWith('"')) key = t;
    else key = null;
  }
  let value;
  try {
    value = JSON.parse(raw);
  } catch {
    return [];
  }
  return [jqStrings(value)];
}

/** Read the decision before checking the effective values. */
function jqVerdict(wrapped, snapshot) {
  const known = (d) => (d === "approve" || d === "revise" || d === "reject" ? d : "unknown");
  const has = (x, k) => Object.prototype.hasOwnProperty.call(x, k);
  const approvedVerdict = (a) => (a === true ? "approve" : a === false ? "reject" : "unknown");
  const textVerdict = (t, read) => {
    if (typeof t !== "string") return "unknown";
    if (t === "[Approved by operator]") return "approve";
    if (t === "[Rejected by operator]") return "reject";
    const parsed = strictParse(t);
    return parsed.length === 1 ? read(parsed[0]) : "unknown";
  };
  // A decision field counts only when an `approved` or `text` field beside it reads the same verdict.
  const verdict = (x) => {
    if (!isObject(x)) return "unknown";
    if (has(x, "decision")) {
      const d = known(x.decision);
      if (has(x, "approved") && approvedVerdict(x.approved) !== d) return "unknown";
      if (has(x, "text") && textVerdict(x.text, verdict) !== d) return "unknown";
      return d;
    }
    if (sameList(Object.keys(x), ["approved"]) && x.approved === false) return "reject";
    if (sameList(Object.keys(x), ["approved"]) && x.approved === true) return "approve";
    if (sameList(Object.keys(x), snapshot.keys) && x.type === snapshot.type) return "approve";
    return "unknown";
  };
  const top = (v) => (isObject(v) && sameList(Object.keys(v), ["text", "attachments"]) ? textVerdict(v.text, verdict) : verdict(v));
  if (!isObject(wrapped) || !sameList(Object.keys(wrapped), ["answer", "shown"])) return "unknown";
  return textVerdict(wrapped.answer, top);
}

/**
 * What the parse step outputs for its text. The runtime's extractor splits the
 * text on three backticks, strips a leading "json" label and repairs each part
 * (json_repair, which tries json.loads first). The trace follows only a text
 * that it reads whole: no code fence, no label, strict JSON. The wrap step
 * writes every text so; any other text throws.
 */
function parseLikeTheStep(node, text) {
  const snapshot = Object.hasOwn(SNAPSHOTS, node.id) ? SNAPSHOTS[node.id] : undefined;
  if (!snapshot) throw new Error(`no snapshot for parse step ${node.id}`);
  const ov = node.output_values ?? {};
  const defaults = DEFAULTS[node.id];
  const names = Object.keys(defaults);
  const program = EXPECTED_PROGRAM(snapshot);
  if (!sameList(Object.keys(ov), names) || names.some((n) => ov[n] !== program + n)) {
    throw new Error(`${node.id}: a jq program this trace does not follow`);
  }
  if (node.llm_config !== null || node.retry !== false) throw new Error(`${node.id}: only a parse without a model and without retry is followed`);
  const declared = (node.outputs ?? []).map((o) => JSON.stringify([o.title, o.default]));
  const expected = Object.entries(defaults).map((o) => JSON.stringify(o));
  if (!sameList(declared, expected)) {
    throw new Error(`${node.id}: only the outputs verdict and its values, each with its default, are followed`);
  }
  if (text.includes("```")) throw new Error(`${node.id}: the extractor would split this text on a code fence`);
  if (/^\s*\[?\s*(?:json|JSON)/.test(text)) throw new Error(`${node.id}: the extractor would strip a label from this text`);
  if (strictParse(text).length !== 1) throw new Error(`${node.id}: the extractor would repair this text`);
  const wrapped = jqStrings(JSON.parse(text));
  return effective(wrapped, snapshot);
}

/**
 * What a template step outputs. The runtime's template step writes one string
 * output, `output`, under the name that the node's output_mapping gives it. The
 * pinned loader refuses a node that declares another output, a second output
 * or none, and the step fails when the declared output is an integer. The
 * trace follows only a node that declares exactly that one output, as a
 * string; any other declaration, and an output_mapping of any key other than
 * `output`, throws.
 */
function renderLikeTheStep(node, variables) {
  const mapping = node.output_mapping ?? {};
  if (Object.keys(mapping).some((k) => k !== "output")) throw new Error(`${node.id}: an output_mapping this trace does not follow`);
  const name = mapping.output ?? "output";
  const declared = (node.outputs ?? []).map((o) => `${o.title}:${o.type}`);
  if (!sameList(declared, [`${name}:string`])) {
    throw new Error(`${node.id} declares the outputs [${declared.join(", ")}]; the runtime's template step writes only ${name}:string`);
  }
  return { [name]: renderTemplate(node.template, variables) };
}

// ---------------------------------------------------------------------------
// The steps that write a review's form texts (cinatra#5851): schema_texts and
// list_texts. Each reads the one JSON object its wrap step writes; the trace
// follows only the jq programs pinned here, through their JavaScript twins.

const CNTRL = /[\u0000-\u001f\u007f-\u009f]/g;
const codePoints = (s) => Array.from(s);
const mapCodes = (s, keep) => codePoints(s).map((c) => (keep(c.codePointAt(0)) ? c : " ")).join("");
const shownInField = (s) => mapCodes(s, (n) => !((n < 32 && n !== 9 && n !== 10) || (n >= 127 && n <= 159)));
const capped = (lines, seeds = false) => {
  const out = [];
  let n = seeds ? -1 : 0;
  let more = 0;
  for (const line of lines) {
    const len = line.length;
    if (more === 0 && n + len + 1 <= 1900) {
      out.push(line);
      n += len + 1;
    } else more += 1;
  }
  return out.join("\n") + (more > 0 ? `\n… and ${more} more` : "");
};
const MEMBER_NAMES = ["name", "fullname", "displayname", "companyname", "accountname", "contactname", "organizationname", "organisationname", "personname", "membername"];

const CAPPED_DEF = UNITS_DEF + String.raw`def capped: . as $lines | (reduce range(0; $lines | length) as $i ({out: [], n: 0, more: 0}; if .more == 0 and (.n + ($lines[$i] | units) + 1) <= 1900 then .out += [$lines[$i]] | .n += (($lines[$i] | units) + 1) else .more += 1 end)) | (.out | join("\n")) + (if .more > 0 then "\n… and \(.more) more" else "" end); `;
// One value per line: every Unicode line break (U+2028 and U+2029 among them) and every other control character
// inside a value becomes a space, so one value can never show as two lines.
const ONELINE_DEF = "def oneline: explode | map(if . < 32 or (. >= 127 and . <= 159) or . == 8232 or . == 8233 then 32 else . end) | implode; ";
const NAMES_DEF = `def names: ${JSON.stringify(MEMBER_NAMES).replaceAll(",", ", ")}; `;
const SEEDS_SENTENCE = "The proposed seed pages could not be read, so the plan cannot be approved. Send it back for revision with a note, or reject the run.";
const SCHEMA_SENTENCE = "The proposed scrape schema could not be read, so the plan cannot be approved. Send it back for revision with a note, or reject the run.";
const oneLine = (s) => mapCodes(s, (n) => !(n < 32 || (n >= 127 && n <= 159) || n === 0x2028 || n === 0x2029));
const clean = (s) => typeof s === "string"
  ? s.replace(/\r\n|[\p{Zl}\p{Zp}]/gu, "\n").replace(/(?![\n\t])[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/gu, "")
  : s;
const single = (s) => typeof s === "string" ? clean(s).replace(/[\n\t]/g, " ") : s;
const cleanSeeds = (v) => Array.isArray(v) ? v.map(single) : v;
function cleanSchema(v) {
  if (Array.isArray(v)) return v.map(cleanSchema);
  if (isObject(v)) return Object.fromEntries(Object.entries(v).map(([key, value]) => [clean(key), cleanSchema(value)]));
  return clean(v);
}
const proposal = (x) => ({
  plan: clean(x.plan), seedUrls: cleanSeeds(x.seedUrls), outputSchema: cleanSchema(x.outputSchema), instructions: clean(x.instructions),
});
const displayName = (x) => [x.proposedName, x.listName].map(single).find(isNonBlank) ?? "";
const limited = (s) => s.length > 2000 ? s.slice(0, 1999).replace(/[\ud800-\udbff]$/, "") + "…" : s;
const FITS_DEF = UNITS_DEF + "def fits: (map(units + 1) | add // 0) <= 1900; ";
const MEMBERLABEL_DEF = String.raw`def memberlabel($i): . as $r | ([names[] as $n | ($r | to_entries[] | select((.key | ascii_downcase | gsub("[ _-]"; "")) == $n and (.value | nonblank)) | .value)] | .[0]) // "Member \($i + 1)"; `;
const LIST_CUT_DEF = "def cut: .candidateMembers | memberlist and ([range(0; length) as $i | .[$i] | memberlabel($i) | oneline] | fits | not); ";
const PLAN_SENTENCE = "The plan could not be read, so it cannot be approved. Send it back for revision with a note, or reject the run.";
const INSTRUCTIONS_SENTENCE = "The proposed instructions could not be read, so the plan cannot be approved. Send it back for revision with a note, or reject the run.";
const PLAN_CUT_SENTENCE =
  "The proposal is too long to show here in full, so the plan cannot be approved. Send it back for revision with a note asking for a shorter plan text, fewer seed pages, a shorter scrape schema or shorter instructions, or reject the run.";
const LIMITS_DEF = TEXT_DEF + SEEDLIST_DEF + UNITS_DEF + PLAN_CUT_DEF;
const CHECKS_DEF = LIMITS_DEF +
  `def problem: [if (.plan | nonblank) then empty else "${PLAN_SENTENCE}" end, ` +
  `if (.seedUrls | seedlist) then empty else "${SEEDS_SENTENCE}" end, ` +
  `if (.outputSchema | type == "object") then empty else "${SCHEMA_SENTENCE}" end, ` +
  `if (.instructions | type == "string") then empty else "${INSTRUCTIONS_SENTENCE}" end, ` +
  `if .cut == "yes" or cut then "${PLAN_CUT_SENTENCE}" else empty end] | join(" "); `;
const fits = (lines) => lines.reduce((n, line) => n + line.length + 1, 0) <= 1900;
const planCut = (x) =>
  (typeof x.plan === "string" && x.plan.length > 2000) ||
  (isSeedList(x.seedUrls) && x.seedUrls.join("\n").length > 1900) ||
  (isObject(x.outputSchema) && JSON.stringify(x.outputSchema).length > 2000) ||
  (typeof x.instructions === "string" && x.instructions.length > 2000);
const planProblem = (x) => [
  !isNonBlank(x.plan) && PLAN_SENTENCE,
  !isSeedList(x.seedUrls) && SEEDS_SENTENCE,
  !isObject(x.outputSchema) && SCHEMA_SENTENCE,
  typeof x.instructions !== "string" && INSTRUCTIONS_SENTENCE,
  (x.cut === "yes" || planCut(x)) && PLAN_CUT_SENTENCE,
].filter(Boolean).join(" ");
const memberLabel = (r, i) => {
  for (const name of MEMBER_NAMES) {
    for (const [k, v] of Object.entries(r)) {
      if (k.toLowerCase().replace(/[ _-]/g, "") === name && isNonBlank(v)) return v;
    }
  }
  return `Member ${i + 1}`;
};
const listCut = (x) => isMemberList(x.candidateMembers) && !fits(x.candidateMembers.map((r, i) => oneLine(memberLabel(r, i))));

const TEXT_STEPS = {
  schema_texts: {
    plan: {
      default: "",
      program: CLEAN_DEF + TEXT_DEF + UNITS_DEF + LIMITED_DEF +
        '.plan | clean | if nonblank then limited else "The plan could not be read." end',
      twin: (x) => isNonBlank(x.plan) ? limited(x.plan) : "The plan could not be read.",
    },
    seedUrlsText: {
      default: "",
      program: CLEAN_DEF + SEEDS_DEF + TEXT_DEF + SEEDLIST_DEF + UNITS_DEF + SEED_CAP_DEF +
        '.seedUrls | seeds | if seedlist then capped else "" end',
      twin: (x) => isSeedList(x.seedUrls) ? capped(x.seedUrls, true) : "",
    },
    outputSchemaText: {
      default: "",
      program: CLEAN_DEF + SCHEMA_DEF + UNITS_DEF + LIMITED_DEF +
        '.outputSchema | schema | if type == "object" then tojson | limited else "" end',
      twin: (x) => isObject(x.outputSchema) ? limited(JSON.stringify(x.outputSchema)) : "",
    },
    instructionsText: {
      default: "",
      program: CLEAN_DEF + UNITS_DEF + LIMITED_DEF +
        '.instructions | clean | if type == "string" then limited else "" end',
      twin: (x) => typeof x.instructions === "string" ? limited(x.instructions) : "",
    },
    problem: {
      default: "",
      program: CLEAN_DEF + SCHEMA_DEF + SEEDS_DEF + PROPOSAL_DEF + CHECKS_DEF + "proposal | problem",
      twin: planProblem,
    },
    shown: {
      default: {},
      program: CLEAN_DEF + SCHEMA_DEF + SEEDS_DEF + PROPOSAL_DEF + LIMITS_DEF + 'proposal | .cut = (if cut then "yes" else "" end)',
      twin: (x) => ({ ...x, cut: planCut(x) ? "yes" : "" }),
    },
  },
  list_texts: {
    listName: {
      default: "",
      program: WS_DEF + NONBLANK_DEF + CLEAN_DEF + UNITS_DEF + DISPLAY_DEF + 'displayname | if units > 2000 then "" else . end',
      twin: (x) => displayName(x).length > 2000 ? "" : displayName(x),
    },
    // Why the list cannot be created: the same checks as the parse step's, of the list it would create.
    problem: {
      default: "",
      program:
        WS_DEF + NONBLANK_DEF + MEMBERLIST_DEF + ONELINE_DEF + NAMES_DEF + MEMBERLABEL_DEF + FITS_DEF + LIST_CUT_DEF + CLEAN_DEF + DISPLAY_DEF +
        "displayname as $name | " + listProblemProgram("cut"),
      twin: (x) => listProblem(displayName(x), x.candidateMembers, listCut(x)),
    },
    // "yes" when not every member fits on the review: an approve would add a member the person did not see.
    cut: {
      default: "",
      program: WS_DEF + NONBLANK_DEF + MEMBERLIST_DEF + ONELINE_DEF + NAMES_DEF + MEMBERLABEL_DEF + FITS_DEF + LIST_CUT_DEF + 'if cut then "yes" else "" end',
      twin: (x) => (listCut(x) ? "yes" : ""),
    },
    membersText: {
      default: "The members could not be read.",
      program:
        WS_DEF + NONBLANK_DEF + MEMBERLIST_DEF + ONELINE_DEF + CAPPED_DEF + NAMES_DEF +
        String.raw`def memberlabel($i): . as $r | ([names[] as $n | ($r | to_entries[] | select((.key | ascii_downcase | gsub("[ _-]"; "")) == $n and (.value | nonblank)) | .value)] | .[0]) // "Member \($i + 1)"; .candidateMembers as $m | if ($m | memberlist | not) then "The members could not be read." elif ($m | length) == 0 then "No member was collected." else [range(0; $m | length) as $i | $m[$i] | memberlabel($i) | oneline] | capped end`,
      twin: (x) => {
        const m = x.candidateMembers;
        if (!isMemberList(m)) return "The members could not be read.";
        if (m.length === 0) return "No member was collected.";
        const label = (r, i) => {
          for (const name of MEMBER_NAMES) {
            for (const [k, v] of Object.entries(r)) {
              if (k.toLowerCase().replace(/[ _-]/g, "") === name && isNonBlank(v)) return v;
            }
          }
          return `Member ${i + 1}`;
        };
        return capped(m.map((r, i) => oneLine(label(r, i))));
      },
    },
    failuresText: {
      default: "",
      program:
        WS_DEF + NONBLANK_DEF + MEMBERLIST_DEF + ONELINE_DEF + CAPPED_DEF +
        String.raw`.failures | if memberlist then [.[] | ("Row " + (if (.rowIndex | type) == "number" then (.rowIndex + 1 | tostring) else "?" end) + ": " + ([.stage, .error] | map(select(nonblank)) | join(" — "))) | oneline] | capped else "What could not be collected could not be read." end`,
      twin: (x) =>
        isMemberList(x.failures)
          ? capped(x.failures.map((f) => oneLine(`Row ${typeof f.rowIndex === "number" ? String(f.rowIndex + 1) : "?"}: ${[f.stage, f.error].filter(isNonBlank).join(" — ")}`)))
          : "What could not be collected could not be read.",
    },
    // Each run with its agent, status and run id, so it can be opened; a run with none of them is Run N, never left out.
    dispatchedRunsText: {
      default: "",
      program:
        WS_DEF + NONBLANK_DEF + MEMBERLIST_DEF + ONELINE_DEF + CAPPED_DEF +
        String.raw`.dispatchedRuns | if memberlist then [range(0; length) as $i | .[$i] | ([.agent, .status, (if (.runId | nonblank) then "run " + .runId else empty end)] | map(select(nonblank)) | join(" — ")) as $l | (if $l == "" then "Run \($i + 1)" else $l end) | oneline] | capped else "The runs this curation dispatched could not be read." end`,
      twin: (x) =>
        isMemberList(x.dispatchedRuns)
          ? capped(
              x.dispatchedRuns.map((r, i) => {
                const line = [r.agent, r.status, isNonBlank(r.runId) ? `run ${r.runId}` : null].filter(isNonBlank).join(" — ");
                return oneLine(line === "" ? `Run ${i + 1}` : line);
              }),
            )
          : "The runs this curation dispatched could not be read.",
    },
  },
};

/** What a text step outputs for its text: the twins of its pinned programs, over the one JSON object its wrap writes. */
function textsLikeTheStep(node, text) {
  const outputs = TEXT_STEPS[node.id];
  const names = Object.keys(outputs);
  const ov = node.output_values ?? {};
  const differs = names.find((n) => ov[n] !== outputs[n].program);
  if (!sameList(Object.keys(ov).sort(), [...names].sort()) || differs !== undefined) {
    const at = differs === undefined ? -1 : [...String(ov[differs])].findIndex((c, i) => c !== outputs[differs].program[i]);
    throw new Error(`${node.id}: a jq program this trace does not follow${differs === undefined ? "" : ` (${differs}, from ${JSON.stringify(String(ov[differs]).slice(at, at + 40))})`}`);
  }
  if (node.llm_config !== null || node.retry !== false) throw new Error(`${node.id}: only a step without a model and without retry is followed`);
  const declared = (node.outputs ?? []).map((o) => JSON.stringify([o.title, o.default])).sort();
  const expected = names.map((n) => JSON.stringify([n, outputs[n].default])).sort();
  if (!sameList(declared, expected)) throw new Error(`${node.id}: only its outputs, each with its default, are followed`);
  if (text.includes("```")) throw new Error(`${node.id}: the extractor would split this text on a code fence`);
  if (strictParse(text).length !== 1) throw new Error(`${node.id}: the extractor would repair this text`);
  const raw = jqStrings(JSON.parse(text));
  const x = node.id === "schema_texts" ? proposal(raw) : raw;
  return Object.fromEntries(names.map((n) => [n, outputs[n].twin(x)]));
}

// ---------------------------------------------------------------------------
// The step trace.

const refs = oas.$referenced_components;
const control = oas.control_flow_connections ?? [];
const data = oas.data_flow_connections ?? [];

const START_INPUTS = {
  intent: "find CTOs",
  seedUrls: [],
  targetMemberType: "contact",
  listName: "CTOs",
  cinatra_run_id: "run-1",
};

// A step's fixed outputs, or a function of its inputs and of how many times it ran before (0 for its first run).
const COLLECTED = { candidateMembers: [{ name: "A" }], dispatchedRuns: [], failures: [], listName: "CTOs" };
function collectFromInputs({ proposedName, previousMembers, note, intent }) {
  const text = note.startsWith('{"text":') ? JSON.parse(note).text : note;
  const listName = /^Name it (.+)$/.exec(text)?.[1] || (isNonBlank(proposedName) ? proposedName : intent);
  return { ...COLLECTED, listName, candidateMembers: previousMembers.length ? previousMembers : COLLECTED.candidateMembers };
}
const CANNED = {
  propose: { seedUrls: ["https://example.test/a"], outputSchema: { type: "object" }, plan: "p", listName: "CTOs", instructions: "" },
  collect: collectFromInputs,
  create: { listId: "L1", memberCount: 1, accountsCreated: 0, contactsCreated: 1, failures: [], summary: "s" },
};

function nextOf(nodeId, branch, controlEdges = control) {
  const edges = controlEdges.filter(
    (e) => e.from_node.$component_ref === nodeId && (branch === undefined ? !e.from_branch || e.from_branch === "next" : e.from_branch === branch),
  );
  if (edges.length !== 1) throw new Error(`${nodeId} has ${edges.length} edges for ${branch ?? "next"}`);
  return edges[0].to_node.$component_ref;
}

function runFlow(answers, flow = oas, canned = CANNED, startInputs = START_INPUTS) {
  const flowRefs = flow.$referenced_components;
  const flowControl = flow.control_flow_connections ?? [];
  const flowData = flow.data_flow_connections ?? [];
  const next = (nodeId, branch) => nextOf(nodeId, branch, flowControl);
  const queue = [...answers];
  const produced = new Map(); // nodeId -> { values, at }
  let clock = 0;
  const calls = [];
  const messages = [];
  const pauses = []; // what each review showed: its inputs when the run reached it

  // The data edges into a step, by name: an edge into an input that the step
  // does not declare throws, and so does an edge from a step that has run that
  // reads an output that step did not write. The output that an edge reads from
  // a step that has not run yet is not checked, nor are the types of an edge's
  // two ends; the pinned loader checks both when it loads the flow.
  function checkEdgesInto(node) {
    const declaredInputs = (node.inputs ?? []).map((i) => i.title);
    for (const e of flowData) {
      if (e.destination_node.$component_ref === node.id && !declaredInputs.includes(e.destination_input)) {
        throw new Error(`${node.id}: the edge ${e.name} writes into ${e.destination_input}, which ${node.id} does not declare as an input`);
      }
    }
    for (const input of node.inputs ?? []) {
      for (const e of flowData) {
        if (e.destination_node.$component_ref !== node.id || e.destination_input !== input.title) continue;
        const source = produced.get(e.source_node.$component_ref);
        if (source && !Object.hasOwn(source.values, e.source_output)) {
          throw new Error(`${node.id}.${input.title}: the edge ${e.name} reads ${e.source_output}, which ${e.source_node.$component_ref} does not write`);
        }
      }
    }
  }

  function inputsOf(node) {
    checkEdgesInto(node);
    const values = {};
    for (const input of node.inputs ?? []) {
      let best = null;
      for (const e of flowData) {
        if (e.destination_node.$component_ref !== node.id || e.destination_input !== input.title) continue;
        const source = produced.get(e.source_node.$component_ref);
        if (source && (!best || source.at > best.at)) {
          best = { at: source.at, value: source.values[e.source_output] };
        }
      }
      if (best) values[input.title] = best.value;
      else if (Object.hasOwn(input, "default")) values[input.title] = input.default;
      else throw new Error(`${node.id}.${input.title} has no value and no default`);
    }
    return values;
  }

  let current = flow.start_node.$component_ref;
  for (let steps = 0; steps < 200; steps += 1) {
    const node = Object.hasOwn(flowRefs, current) ? flowRefs[current] : undefined;
    if (!node) throw new Error(`unknown node ${current}`);
    const record = (values) => {
      const declaredOutputs = node.component_type === "StartNode" && !node.outputs?.length ? node.inputs ?? [] : node.outputs ?? [];
      const declared = declaredOutputs.map((o) => o.title).sort();
      const written = Object.keys(values).sort();
      if (!sameList(written, declared)) {
        throw new Error(`${node.id} writes the outputs [${written.join(", ")}] but declares [${declared.join(", ")}]`);
      }
      produced.set(node.id, { values, at: (clock += 1) });
    };
    switch (node.component_type) {
      case "StartNode": {
        const values = {};
        for (const input of node.inputs) values[input.title] = Object.hasOwn(startInputs, input.title) ? startInputs[input.title] : input.default;
        record(values);
        // After the record, so that an edge from the start into the start is
        // checked against what the start wrote.
        checkEdgesInto(node);
        current = next(node.id);
        break;
      }
      case "ApiNode": {
        const inputs = inputsOf(node);
        calls.push({ step: node.id, inputs });
        if (!Object.hasOwn(canned, node.id)) throw new Error(`no fixed outputs for ${node.id}`);
        const out = canned[node.id];
        record(typeof out === "function" ? out(inputs, calls.filter((c) => c.step === node.id).length - 1) : out);
        current = next(node.id);
        break;
      }
      case "InputMessageNode": {
        pauses.push({ step: node.id, inputs: inputsOf(node) });
        if (queue.length === 0) return { finished: false, pausedAt: node.id, calls, messages, pauses };
        record({ userResponse: queue.shift() });
        current = next(node.id);
        break;
      }
      case "PluginExtractNode": {
        const { text } = inputsOf(node);
        record(Object.hasOwn(TEXT_STEPS, node.id) ? textsLikeTheStep(node, String(text)) : parseLikeTheStep(node, String(text)));
        current = next(node.id);
        break;
      }
      case "PluginTemplateNode": {
        record(renderLikeTheStep(node, inputsOf(node)));
        current = next(node.id);
        break;
      }
      case "BranchingNode": {
        const inputs = inputsOf(node);
        const keys = Object.keys(inputs);
        if (keys.length !== 1) throw new Error(`${node.id} reads ${keys.length} inputs`);
        const value = String(inputs[keys[0]]);
        const branch = Object.hasOwn(node.mapping ?? {}, value) ? node.mapping[value] : "default";
        record({});
        current = next(node.id, branch);
        break;
      }
      case "OutputMessageNode":
        messages.push({ id: node.id, message: node.message, inputs: inputsOf(node) });
        record({});
        current = next(node.id);
        break;
      case "EndNode":
        inputsOf(node);
        return { finished: queue.length === 0, leftOver: queue.length, calls, messages, pauses };
      default:
        throw new Error(`node kind ${node.component_type} is not followed by this trace`);
    }
  }
  throw new Error("the run did not end in 200 steps");
}

// ---------------------------------------------------------------------------

describe("the answers at the reviews drive the run", () => {
  it("has the scenarios", () => {
    expect(scenarios.length).toBeGreaterThan(20);
  });

  for (const scenario of scenarios) {
    it(scenario.name, () => {
      const result = runFlow(scenario.answers);
      expect(result.pauses).toHaveLength(scenario.answers.length);
      expect(result.finished, "the run ends after the given answers").toBe(true);
      const steps = result.calls.map((c) => c.step);
      expect(steps, "the steps that ran").toEqual(scenario.runs);
      expect(result.messages.map((m) => m.id), "the closing step").toEqual([scenario.ends]);
      if (scenario.ends !== "curation_summary") {
        expect(steps, "no CRM list is created").not.toContain("create");
        // The closing text itself, not only the step: the fixture holds the words.
        expect(result.messages[0].message, "the closing text").toBe(scenario.message);
      }
      if (scenario.note) {
        const call = result.calls.filter((c) => c.step === scenario.note.step)[scenario.note.call];
        expect(call, `${scenario.note.step} runs again`).toBeTruthy();
        expect(String(call.inputs[scenario.note.input])).toContain(scenario.note.contains);
      }
      if (scenario.receives) {
        const received = scenario.receives.map((want) => {
          const inputs = result.calls.filter((c) => c.step === want.step)[want.call]?.inputs ?? {};
          return { ...want, inputs: Object.fromEntries(Object.keys(want.inputs).map((name) => [name, inputs[name]])) };
        });
        expect(received, "the values that the steps receive").toEqual(scenario.receives);
      }
    });
  }
});

const approveList = (listName) => JSON.stringify({ decision: "approve", listName });

describe("list approval", () => {
  const plan = '{"decision":"approve"}';
  const forms = [
    ["direct", (text) => text],
    ["enveloped", (text) => JSON.stringify({ text, attachments: [{ listName: "Ignored" }] })],
  ];
  for (const [form, wrap] of forms) {
    for (const [label, listName, problem] of [
      ["missing", undefined, NO_NAME_SENTENCE],
      ["empty", "", NO_NAME_SENTENCE],
      ["invisible only", "\u200d\ufe0f", NO_NAME_SENTENCE],
      ["wrong type", 7, NO_NAME_SENTENCE],
      ["too long", "😀".repeat(1000) + "x", LONG_NAME_SENTENCE],
      ["equal", "CTOs", ""],
      ["different", "Founders", ""],
    ]) {
      it(`${form} approval with ${label} listName`, () => {
        const answer = JSON.stringify({ decision: "approve", listName, candidateMembers: [{ name: "Ignored" }] });
        const result = runFlow([plan, wrap(answer)], oas, CANNED, { ...START_INPUTS, listName: "Original" });
        expect(result.pauses[1].inputs.listName).toBe("CTOs");
        const creates = result.calls.filter((c) => c.step === "create");
        if (problem) {
          expect(result.pausedAt).toBe("list_gate");
          expect(result.pauses[2].inputs).toMatchObject({ listName: "CTOs", problem });
          expect(creates).toHaveLength(0);
        } else {
          expect(result.finished).toBe(true);
          expect(creates).toHaveLength(1);
          expect(creates[0].inputs).toMatchObject({ listName, candidateMembers: COLLECTED.candidateMembers });
        }
      });
    }

    it(`ignores the name inside a ${form} decision's text with or without a displayed name`, () => {
      for (const shown of ["", "Shown"]) {
        const answer = JSON.stringify({ decision: "approve", text: approveList("Nested") });
        const result = runFlow([plan, wrap(answer)], oas, {
          ...CANNED, collect: { ...COLLECTED, listName: shown },
        }, { ...START_INPUTS, listName: "" });
        expect(result.pauses[1].inputs.listName).toBe(shown);
        expect(result.pausedAt).toBe("list_gate");
        expect(result.pauses[2].inputs.problem).toBe(NO_NAME_SENTENCE);
        expect(result.calls.map((c) => c.step)).toEqual(["propose", "collect"]);
      }
    });
  }
});

describe("list revisions", () => {
  const approve = '{"decision":"approve"}';
  const revise = (fields) => JSON.stringify({ decision: "revise", ...fields });

  for (const [label, name] of [["blank", " "], ["missing", undefined], ["too long", "x".repeat(2001)]]) {
    it(`keeps the last name through a refused approval (${label}) and a blank revision`, () => {
      const shown = { listName: "Founders", candidateMembers: COLLECTED.candidateMembers };
      const parse = (answer) => parseLikeTheStep(refs.list_decision_parse, JSON.stringify({ answer, shown }));
      const revision = revise({ listName: " ", note: "Keep one" });
      expect(parse(approveList(name))).toMatchObject({ verdict: "invalid", listName: "", keptName: "Founders" });
      expect(parse(revision)).toMatchObject({ verdict: "revise", listName: "", keptName: "Founders" });
      const result = runFlow([approve, approveList(name), revision], oas, {
        ...CANNED, collect: { ...COLLECTED, listName: "Founders" },
      });
      expect(result.pauses[2].inputs.listName).toBe("Founders");
      expect(result.calls.map((c) => c.step)).toEqual(["propose", "collect", "collect"]);
      expect(result.calls[2].inputs).toMatchObject({ proposedName: "Founders", note: "Keep one" });
    });
  }

  it("carries the latest name, rows and note across three revisions and creates the last review", () => {
    const rows = ["Ada", "B\u200dob", "Cam", "Dan"].map((name, id) => ({ name, id }));
    const attachments = [{ artifactId: "a", listName: "Ignored" }];
    const notes = ["  Add Bob\n", "Add\u200d Cam", ""];
    const result = runFlow([
      approve,
      revise({ listName: "New\tLi\u200dst", note: notes[0], candidateMembers: [{ name: "Ignored" }] }),
      JSON.stringify({ text: revise({ listName: " ", note: notes[1] }), attachments }),
      revise({ note: "" }),
      approveList("New List"),
    ], oas, {
      ...CANNED,
      collect: (inputs) => {
        const collection = collectFromInputs(inputs);
        const previous = inputs.previousMembers;
        return { ...collection, candidateMembers: [...previous, rows[previous.length]] };
      },
    });
    expect(result.finished).toBe(true);
    expect(result.calls.map((c) => c.step)).toEqual(["propose", "collect", "collect", "collect", "collect", "create"]);
    const first = result.calls[1].inputs;
    expect(first).toMatchObject({ proposedName: "CTOs", previousMembers: [], note: "" });
    expect(first).not.toHaveProperty("reviewAnswer");
    expect(result.pauses[1].inputs).toMatchObject({ listName: "CTOs", membersText: "Ada" });
    for (let round = 1; round <= 3; round++) {
      expect(result.calls[round + 1].inputs).toEqual({
        ...first,
        proposedName: "New List",
        previousMembers: rows.slice(0, round),
        note: round === 2 ? JSON.stringify({ text: notes[1], attachments }) : notes[round - 1],
      });
      expect(result.pauses[round + 1].inputs).toMatchObject({
        listName: "New List", membersText: rows.slice(0, round + 1).map((row) => row.name).join("\n"), problem: "",
      });
    }
    expect(result.calls[5].inputs).toMatchObject({ listName: "New List", candidateMembers: rows });
  });

  it("shows a rename requested in a note even with a run name and keeps it if collect then returns blank", () => {
    const result = runFlow([approve, revise({ listName: "Typed", note: "Name it EU CTOs" }), revise({}), approveList("EU CTOs")], oas, {
      ...CANNED,
      collect: (inputs, round) => round === 2 ? { ...COLLECTED, listName: " " } : collectFromInputs(inputs),
    });
    expect(result.calls[2].inputs).toMatchObject({ proposedName: "Typed", note: "Name it EU CTOs" });
    expect(result.pauses.slice(1).map((p) => p.inputs.listName)).toEqual(["CTOs", "EU CTOs", "EU CTOs"]);
    expect(result.calls[4].inputs.listName).toBe("EU CTOs");
  });

  it("keeps a typed name on a refused approval and carries it on the next revision", () => {
    const many = Array.from({ length: 300 }, (_, i) => ({ name: "Member " + i }));
    const result = runFlow([approve, '{"decision":"approve","listName":"Edited"}', revise({ note: "Keep one" }), approveList("Edited")], oas, {
      ...CANNED,
      collect: (inputs) => ({
        ...collectFromInputs(inputs),
        candidateMembers: inputs.note === "Keep one" ? inputs.previousMembers.slice(0, 1) : many,
      }),
    });
    expect(result.pauses[2].inputs).toMatchObject({ listName: "Edited", problem: MEMBERS_CUT_SENTENCE });
    expect(result.calls[2].inputs).toMatchObject({ proposedName: "Edited", previousMembers: many, note: "Keep one" });
    expect(result.pauses[3].inputs).toMatchObject({ listName: "Edited", membersText: "Member 0", problem: "" });
    expect(result.calls[3].inputs).toMatchObject({ listName: "Edited", candidateMembers: many.slice(0, 1) });
  });

  it("leaves an oversized proposal empty and refuses an oversized edit until a valid name is submitted", () => {
    const fits = "😀".repeat(1000);
    const long = fits + "x";
    const empty = runFlow([approve, approve, approveList(fits)], oas, { ...CANNED, collect: { ...COLLECTED, listName: long } });
    expect(empty.pauses[1].inputs).toMatchObject({ listName: "", problem: LONG_NAME_SENTENCE });
    expect(empty.pauses[2].inputs).toMatchObject({ listName: "", problem: NO_NAME_SENTENCE });
    expect(empty.calls[2].inputs.listName).toBe(fits);
    const kept = runFlow([approve, approveList(long), approveList(fits)], oas, { ...CANNED, collect: { ...COLLECTED, listName: fits } });
    expect(kept.pauses[1].inputs).toMatchObject({ listName: fits, problem: "" });
    expect(kept.pauses[2].inputs).toMatchObject({ listName: fits, problem: LONG_NAME_SENTENCE });
    expect(kept.calls[2].inputs.listName).toBe(fits);
  });
});

describe("the reviews show the proposal and the collection (cinatra#5851)", () => {
  const approve = '{"decision":"approve","note":""}';

  // Put a supplementary character at the boundary. One more unit still fits
  // a code-point count, but exceeds the form's UTF-16 limit.
  const fill = (n) => "x".repeat(n - 2) + "😀";
  for (const [field, valueAt, limit] of [
    ["instructions", fill, 2000],
    ["seedUrls", (n) => ["a", fill(n - 2)], 1900],
    ["outputSchema", (n) => ({ title: fill(n - JSON.stringify({ title: "" }).length) }), 2000],
  ]) {
    const sentence = PLAN_CUT_SENTENCE;
    const step = "collect";
    const gate = "schema_gate";
    const first = 0;
    it(`${gate} checks the shown ${field} at ${limit} units and one above`, () => {
      function run(n) {
        const shown = { [field]: valueAt(n) };
        return runFlow([approve], oas,
          { ...CANNED, propose: { ...CANNED.propose, ...shown } }, { ...START_INPUTS, ...shown });
      }
      const fitting = run(limit);
      expect(fitting.pauses[first].inputs.problem).toBe("");
      expect(fitting.calls.find((c) => c.step === step)?.inputs[field]).toEqual(valueAt(limit));

      const refused = run(limit + 1);
      expect(refused.calls.map((c) => c.step)).toEqual(["propose"]);
      expect(refused.pausedAt).toBe(gate);
      expect(refused.pauses[first].inputs.problem).toBe(sentence);
      expect(refused.pauses[first + 1].inputs.problem).toBe(sentence);
    });

    const shown = field === "instructions" ? "Read the page" : CANNED.propose[field];
    const canned = { ...CANNED, propose: { ...CANNED.propose, instructions: "Read the page" } };
    const other = field === "seedUrls" ? ["https://example.test/other"] : field === "outputSchema" ? { title: "Other" } : "Other";
    const text = JSON.stringify({ decision: "approve", [field]: other });
    for (const [label, answer] of [
      ["the outer object", text],
      ["the attachment envelope", JSON.stringify({ text, attachments: [] })],
      ["a decision's text", JSON.stringify({ decision: "approve", text })],
    ]) {
      it(`${gate} approves with the shown ${field} when ${label} supplies another value`, () => {
        const result = runFlow([answer], oas, canned);
        expect(result.calls.find((c) => c.step === step)?.inputs[field]).toEqual(shown);
      });
    }
  }

  for (const [label, raw, multiline, single] of [
    ["control", "\u0001", "", ""],
    ["format", "\u202e", "", ""],
    ["joiner", "\u200d", "", ""],
    ["joiner on its own line", "Valid\n\u200d\n", "Valid\n\n", "Valid  "],
    ["variation selector", "\ufe0f", "", ""],
    ["tag", "\u{E0041}", "", ""],
    ["filler", "\u3164", "", ""],
    ["joined emoji", "👩\u200d💻", "👩💻", "👩💻"],
    ["line breaks and tab", "a\r\nb\u2028c\u2029d\te\rf", "a\nb\nc\nd\tef", "a b c d ef"],
  ]) {
    it("shows the cleaned proposal and collects the values shown: " + label, () => {
      const schema = (text) => ({ nested: [{ [text]: text }, false, 3, null] });
      const propose = {
        ...CANNED.propose, plan: "Plan " + raw, seedUrls: ["a", "b" + raw],
        instructions: raw, outputSchema: schema(raw),
      };
      const result = runFlow([approve], oas, { ...CANNED, propose });
      const shown = result.pauses[0].inputs;
      expect(shown).toEqual({
        plan: "Plan " + multiline, seedUrlsText: "a\nb" + single,
        instructionsText: multiline, outputSchemaText: JSON.stringify(schema(multiline)), problem: "",
      });
      expect(result.calls[1].step).toBe("collect");
      const expected = {
        seedUrls: shown.seedUrlsText.split("\n"), outputSchema: JSON.parse(shown.outputSchemaText), instructions: shown.instructionsText,
      };
      expect(result.calls[1].inputs).toMatchObject(expected);
      expect(result.calls[1].inputs).not.toHaveProperty("plan");

      const { seedUrls, outputSchema, instructions } = propose;
      const answer = JSON.stringify({ decision: "approve", seedUrls, outputSchema, instructions });
      expect(runFlow([answer], oas, { ...CANNED, propose }).calls[1].inputs).toMatchObject(expected);
    });

    it("uses the cleaned list name from collection or run input: " + label, () => {
      const name = "A" + raw + "B";
      const expected = "A" + single + "B";
      for (const [listName, collected] of [["", name], [name, " "]]) {
        const canned = { ...CANNED, collect: { ...COLLECTED, listName: collected } };
        const result = runFlow([approve, approveList(name)], oas, canned, { ...START_INPUTS, listName });
        const shown = result.pauses[1].inputs.listName;
        expect(shown).toBe(expected);
        expect(result.calls[2].inputs.listName).toBe(shown);
      }
      const answer = JSON.stringify({ decision: "approve", listName: name });
      const result = runFlow([approve, answer], oas, CANNED, { ...START_INPUTS, listName: expected });
      expect(result.calls[2].inputs.listName).toBe(expected);
    });

    if (!single) {
      it("refuses required values left empty after cleaning: " + label, () => {
        for (const [fields, problem] of [[{ plan: raw }, PLAN_SENTENCE], [{ seedUrls: ["a", raw] }, SEEDS_SENTENCE]]) {
          const result = runFlow([approve], oas, { ...CANNED, propose: { ...CANNED.propose, ...fields } });
          expect(result.pauses[0].inputs.problem).toBe(problem);
          expect(result.pausedAt).toBe("schema_gate");
          expect(result.calls.map((c) => c.step)).toEqual(["propose"]);
        }
        const canned = { ...CANNED, collect: { ...COLLECTED, listName: raw } };
        const blank = runFlow([approve, approve], oas, canned, { ...START_INPUTS, listName: "" });
        expect(blank.pauses[1].inputs).toMatchObject({ listName: "", problem: NO_NAME_SENTENCE });
        expect(blank.pausedAt).toBe("list_gate");
        const answer = JSON.stringify({ decision: "approve", listName: raw });
        const result = runFlow([approve, answer]);
        expect(result.pausedAt).toBe("list_gate");
      });
    }
  }

  it("shows the proposal as the plan review's facts, with no sentence when it can be read", () => {
    const proposal = {
      seedUrls: ["https://example.test/z", "https://example.test/y"],
      outputSchema: { type: "object", title: "z" },
      plan: "first line\r\nsecond third\u0007end",
      listName: "",
      instructions: "Wait for the page\r\nto render",
    };
    const result = runFlow([], oas, { ...CANNED, propose: proposal });
    expect(result.pausedAt).toBe("schema_gate");
    expect(result.pauses[0].inputs).toEqual({
      seedUrlsText: "https://example.test/z\nhttps://example.test/y",
      outputSchemaText: '{"type":"object","title":"z"}',
      instructionsText: "Wait for the page\nto render",
      plan: "first line\nsecond\nthirdend",
      problem: "",
    });
  });

  it("takes the proposal exactly as shown on an approve; a text in the answer edits nothing", () => {
    // What a person could write in the replaced form: seed pages and a schema as texts. The form no longer asks for
    // them, and an answer that still carries them changes nothing.
    const written = JSON.stringify({ seedUrlsText: "https://example.test/other", outputSchemaText: '{"x":1}', decision: "approve" });
    const result = runFlow([written, approveList("CTOs")], oas);
    const collect = result.calls.find((c) => c.step === "collect");
    expect(collect.inputs).toMatchObject({ seedUrls: ["https://example.test/a"], outputSchema: { type: "object" }, instructions: "" });
    expect(result.calls.find((c) => c.step === "create").inputs.listName).toBe("CTOs");
  });

  it("hands the note back to propose on a revise, and shows the new proposal", () => {
    const result = runFlow(['{"decision":"revise","note":"Only European companies"}'], oas);
    expect(result.calls.map((c) => c.step)).toEqual(["propose", "propose"]);
    expect(String(result.calls[1].inputs.reviewAnswer)).toContain("Only European companies");
    expect(result.pauses.map((p) => p.step)).toEqual(["schema_gate", "schema_gate"]);
  });

  it("refuses an approve of a proposal it cannot read, says why on every ask, and takes a revise or a reject", () => {
    const unreadable = { seedUrls: [" ", 5], outputSchema: "not an object", plan: 7, listName: "", instructions: 3 };
    const first = runFlow([approve], oas, { ...CANNED, propose: unreadable });
    expect(first.pauses[0].inputs).toEqual({
      seedUrlsText: "",
      outputSchemaText: "",
      instructionsText: "",
      plan: "The plan could not be read.",
      problem: `${PLAN_SENTENCE} ${SEEDS_SENTENCE} ${SCHEMA_SENTENCE} ${INSTRUCTIONS_SENTENCE}`,
    });
    // The approve is refused and the same review is asked again, with the same facts and the sentence.
    expect(first.pauses.map((p) => p.step)).toEqual(["schema_gate", "schema_gate"]);
    expect(first.pauses[1].inputs).toEqual(first.pauses[0].inputs);
    expect(first.calls.map((c) => c.step)).toEqual(["propose"]);
    expect(runFlow(["[Approved by operator]"], oas, { ...CANNED, propose: unreadable }).calls.map((c) => c.step)).toEqual(["propose"]);
    expect(runFlow(['{"decision":"reject"}'], oas, { ...CANNED, propose: unreadable }).messages.map((m) => m.id)).toEqual(["schema_declined"]);
  });

  it("accepts a typed name when none was shown", () => {
    const result = runFlow([approve, approveList("Founders")], oas,
      { ...CANNED, collect: { ...COLLECTED, listName: "" } }, { ...START_INPUTS, listName: "" });
    expect(result.pauses[1].inputs.listName).toBe("");
    expect(result.calls[2].inputs.listName).toBe("Founders");
  });

  it("refuses an approve of a list with no name, says why, and takes a revise or a reject", () => {
    const noName = { ...CANNED, propose: { ...CANNED.propose, listName: " " }, collect: { ...COLLECTED, listName: " " } };
    const start = { ...START_INPUTS, listName: "" };
    const result = runFlow([approve, approve], oas, noName, start);
    expect(result.pauses.map((p) => p.step)).toEqual(["schema_gate", "list_gate", "list_gate"]);
    expect(result.pauses[1].inputs).toMatchObject({ listName: "", problem: NO_NAME_SENTENCE });
    expect(result.calls.map((c) => c.step)).toEqual(["propose", "collect"]);
    expect(runFlow([approve, '{"decision":"reject"}'], oas, noName, start).messages.map((m) => m.id)).toEqual(["list_declined"]);
  });

  it("repairs a missing name: a revise asking for a name reaches collect, which proposes it, and the list is created with it", () => {
    const start = { ...START_INPUTS, listName: "" };
    const canned = {
      ...CANNED,
      propose: { ...CANNED.propose, listName: "" },
      // Simulate a collector that could not derive a name on its first pass.
      collect: (inputs, round) => round ? collectFromInputs(inputs) : { ...COLLECTED, listName: "" },
    };
    const result = runFlow([approve, approve, '{"decision":"revise","note":"Name it EU CTOs"}', approveList("EU CTOs")], oas, canned, start);
    expect(result.finished).toBe(true);
    expect(result.calls.map((c) => c.step)).toEqual(["propose", "collect", "collect", "create"]);
    expect(result.calls[1].inputs.proposedName).toBe("");
    expect(result.calls[2].inputs.note).toContain("Name it EU CTOs");
    expect(result.pauses.map((p) => p.step)).toEqual(["schema_gate", "list_gate", "list_gate", "list_gate"]);
    expect(result.pauses[1].inputs).toMatchObject({ listName: "", problem: NO_NAME_SENTENCE });
    expect(result.pauses[3].inputs).toMatchObject({ listName: "EU CTOs", problem: "" });
    expect(result.calls[3].inputs.listName).toBe("EU CTOs");
  });

  it("hands the instructions a revise note changes to collect: propose gives them, the plan review shows them, an approve passes exactly them", () => {
    const canned = {
      ...CANNED,
      propose: (inputs) => ({
        ...CANNED.propose,
        instructions: /client-side rendering/.test(String(inputs.reviewAnswer)) ? "Wait for client-side rendering before reading a page." : "",
      }),
    };
    const result = runFlow(['{"decision":"revise","note":"Wait for client-side rendering"}', approve], oas, canned);
    expect(result.calls.map((c) => c.step)).toEqual(["propose", "propose", "collect"]);
    expect(result.pauses[0].inputs.instructionsText).toBe("");
    expect(result.pauses[1].inputs.instructionsText).toBe("Wait for client-side rendering before reading a page.");
    expect(result.calls[2].inputs.instructions).toBe("Wait for client-side rendering before reading a page.");
  });

  it("never approves a value the plan review could not show in full: it says so and asks again", () => {
    const longSeeds = Array.from({ length: 120 }, (_, i) => `https://example.test/page-${String(i).padStart(3, "0")}`);
    const longSchema = { type: "object", properties: Object.fromEntries(Array.from({ length: 120 }, (_, i) => [`field_${i}`, { type: "string" }])) };
    const longInstructions = "Read each page slowly. ".repeat(100);
    const wide = "😀".repeat(1001);
    for (const proposal of [
      { plan: wide }, { seedUrls: ["😀".repeat(951)] }, { instructions: wide }, { outputSchema: { title: wide } },
      { seedUrls: longSeeds }, { outputSchema: longSchema }, { instructions: longInstructions },
    ]) {
      const canned = { ...CANNED, propose: { ...CANNED.propose, ...proposal } };
      const result = runFlow([approve, approve], oas, canned);
      expect(result.pauses.map((p) => p.step), JSON.stringify(Object.keys(proposal))).toEqual(["schema_gate", "schema_gate", "schema_gate"]);
      expect(result.pauses[0].inputs.problem).toBe(PLAN_CUT_SENTENCE);
      for (const fact of Object.values(result.pauses[0].inputs)) expect(fact.length).toBeLessThanOrEqual(2000);
      expect(result.calls.map((c) => c.step)).toEqual(["propose"]);
      expect(runFlow(['{"decision":"reject"}'], oas, canned).messages.map((m) => m.id)).toEqual(["schema_declined"]);
    }
    // What fits is approved as before.
    const fitting = runFlow([approve], oas, { ...CANNED, propose: { ...CANNED.propose, seedUrls: longSeeds.slice(0, 10), instructions: "Read each page." } });
    expect(fitting.calls.map((c) => c.step)).toEqual(["propose", "collect"]);
    expect(fitting.calls[1].inputs).toMatchObject({ seedUrls: longSeeds.slice(0, 10), instructions: "Read each page." });
  });

  it("refuses an approve of the list while the members cannot be read, and says so on every ask", () => {
    for (const candidateMembers of ["not a list", [{ name: "A" }, "x"], null]) {
      const collected = { ...COLLECTED, candidateMembers };
      const result = runFlow([approve, approveList("CTOs")], oas, { ...CANNED, collect: collected });
      expect(result.pauses.map((p) => p.step)).toEqual(["schema_gate", "list_gate", "list_gate"]);
      expect(result.pauses[1].inputs).toMatchObject({ membersText: "The members could not be read.", problem: MEMBERS_SENTENCE });
      expect(result.pauses[2].inputs).toEqual(result.pauses[1].inputs);
      expect(result.calls.map((c) => c.step)).toEqual(["propose", "collect"]);
    }
    const rejected = runFlow([approve, '{"decision":"reject"}'], oas, { ...CANNED, collect: { ...COLLECTED, candidateMembers: "x" } });
    expect(rejected.messages.map((m) => m.id)).toEqual(["list_declined"]);
  });

  describe("review retries and displayed values", () => {
    it("a retry cannot restore an original value: an asked-again review shows the same facts, and a written schema is not taken", () => {
      const unreadable = { ...CANNED.propose, outputSchema: "x" };
      const result = runFlow([approve, JSON.stringify({ outputSchemaText: '{"type":"object"}', decision: "approve" })], oas, { ...CANNED, propose: unreadable });
      expect(result.pauses.map((p) => p.step)).toEqual(["schema_gate", "schema_gate", "schema_gate"]);
      expect(result.calls.map((c) => c.step)).toEqual(["propose"]);
    });

    it("no dispatched run is dropped, and each shows its run id", () => {
      const collected = { ...COLLECTED, dispatchedRuns: [{ runId: "r-1" }, { runId: "r-2", agent: "web-scrape", status: "completed" }, {}] };
      const result = runFlow([approve], oas, { ...CANNED, collect: collected });
      expect(result.pauses[1].inputs.dispatchedRunsText).toBe("run r-1\nweb-scrape — completed — run r-2\nRun 3");
    });

    it("no seed page or list entry shows as two lines", () => {
      const breaks = [0x2028, 0x2029, 0x85, 0x0d, 0x0b, 0x0c].map((n) => String.fromCodePoint(n));
      const collected = {
        candidateMembers: breaks.map((b) => ({ name: `A${b}B` })),
        dispatchedRuns: [{ runId: `r${breaks.join("")}1` }],
        failures: [{ rowIndex: 0, error: `x${breaks.join("")}y` }],
        listName: "Proposed list",
      };
      const proposal = { ...CANNED.propose, seedUrls: [`https://example.test/a${breaks.join("")}b`] };
      const result = runFlow([approve], oas, { ...CANNED, propose: proposal, collect: collected });
      expect(result.pauses[0].inputs.seedUrlsText.split("\n")).toHaveLength(1);
      expect(result.pauses[1].inputs.membersText.split("\n")).toEqual(breaks.map(() => "A B"));
      expect(result.pauses[1].inputs.dispatchedRunsText.split("\n")).toHaveLength(1);
      expect(result.pauses[1].inputs.failuresText.split("\n")).toHaveLength(1);
      for (const fact of [result.pauses[0].inputs.seedUrlsText, ...Object.values(result.pauses[1].inputs)]) {
        expect(breaks.some((b) => fact.includes(b))).toBe(false);
      }
    });
  });

  it("shows the members, the failures and the dispatched runs as the list review's facts", () => {
    const collected = {
      candidateMembers: [{ full_name: "Ada Lovelace", email: "a@example.test" }, { "Company Name": "Acme\tInc" }, { id: 3 }, { name: " " }],
      dispatchedRuns: [{ runId: "r1", agent: "web-scrape", status: "completed" }, { runId: "r2" }],
      failures: [{ rowIndex: 2, stage: "company-discovery", error: "no match", accountId: null }, { stage: " " }],
      listName: "Proposed list",
    };
    const result = runFlow(['{"decision":"approve"}'], oas, { ...CANNED, collect: collected });
    expect(result.pausedAt).toBe("list_gate");
    expect(result.pauses[1].inputs).toEqual({
      membersText: "Ada Lovelace\nAcme Inc\nMember 3\nMember 4",
      listName: "Proposed list",
      dispatchedRunsText: "web-scrape — completed — run r1\nrun r2",
      failuresText: "Row 3: company-discovery — no match\nRow ?: ",
      problem: "",
    });
  });

  it("never adds a member the review could not show: a list too long to show in full is not created, and a smaller one is", () => {
    const many = Array.from({ length: 300 }, (_, i) => ({ name: `Member name ${String(i).padStart(3, "0")}` }));
    const canned = {
      ...CANNED,
      // A revise asking for a smaller list collects fewer members.
      collect: (inputs) => ({ ...COLLECTED, candidateMembers: /smaller/.test(inputs.note) ? many.slice(0, 20) : many }),
    };
    const result = runFlow([approve, approveList("CTOs"), approveList("CTOs"), '{"decision":"revise","note":"A smaller list, please"}', approveList("CTOs")], oas, canned);
    const text = result.pauses[1].inputs.membersText;
    expect(text.length).toBeLessThanOrEqual(2000);
    expect(text).toMatch(/\n… and \d+ more$/);
    const shown = text.split("\n").length - 1;
    expect(text.endsWith(`… and ${300 - shown} more`)).toBe(true);
    expect(result.pauses[1].inputs).toMatchObject({ failuresText: "", dispatchedRunsText: "", problem: MEMBERS_CUT_SENTENCE });
    // Both approves of the cut list are refused and the review is asked again; the revise collects a smaller list,
    // which is shown in full and created with exactly its members.
    expect(result.pauses.map((p) => p.step)).toEqual(["schema_gate", "list_gate", "list_gate", "list_gate", "list_gate"]);
    expect(result.calls.map((c) => c.step)).toEqual(["propose", "collect", "collect", "create"]);
    expect(result.pauses[4].inputs.membersText.split("\n")).toHaveLength(20);
    expect(result.pauses[4].inputs.problem).toBe("");
    expect(result.calls[3].inputs.candidateMembers).toEqual(many.slice(0, 20));
  });

  // The list review budgets one line break per entry, including the last.
  for (const [field, shown, prefix, entry] of [
    ["candidateMembers", "membersText", "", (name) => ({ name })],
    ["failures", "failuresText", "Row 1: ", (error) => ({ rowIndex: 0, error })],
    ["dispatchedRuns", "dispatchedRunsText", "run ", (runId) => ({ runId })],
  ]) {
    it(`checks ${shown} at 1900 UTF-16 units and one above`, () => {
      const first = "😀";
      const last = fill(1900 - first.length - 2 * (prefix.length + 1));
      function run(tail) {
        const collect = { ...COLLECTED, [field]: [entry(first), entry(tail)] };
        return runFlow([approve, approveList("CTOs")], oas, { ...CANNED, collect });
      }

      const fitting = run(last);
      expect(fitting.pauses[1].inputs).toMatchObject({ [shown]: `${prefix}${first}\n${prefix}${last}`, problem: "" });
      expect(fitting.calls.map((c) => c.step)).toEqual(["propose", "collect", "create"]);

      const over = run(last + "x");
      expect(over.pauses[1].inputs[shown]).toBe(`${prefix}${first}\n… and 1 more`);
      if (field === "candidateMembers") {
        expect(over.pauses[1].inputs.problem).toBe(MEMBERS_CUT_SENTENCE);
        expect(over.calls.map((c) => c.step)).toEqual(["propose", "collect"]);
        expect(over.pausedAt).toBe("list_gate");
        expect(over.pauses[2].inputs.problem).toBe(MEMBERS_CUT_SENTENCE);
      } else {
        expect(over.pauses[1].inputs.problem).toBe("");
        expect(over.calls.map((c) => c.step)).toEqual(["propose", "collect", "create"]);
      }
    });
  }

  it("shows every member, one line each, when the whole list fits, and creates it", () => {
    // Exactly at the bound: the lines and their line breaks take 1900 UTF-16 units.
    const fitting = Array.from({ length: 100 }, (_, i) => ({ name: `Member ${String(i).padStart(11, "0")}` }));
    const result = runFlow([approve, approveList("CTOs")], oas, { ...CANNED, collect: { ...COLLECTED, candidateMembers: fitting } });
    expect(result.pauses[1].inputs.membersText.split("\n")).toEqual(fitting.map((m) => m.name));
    expect(result.calls.map((c) => c.step)).toEqual(["propose", "collect", "create"]);
    const oneMore = [...fitting, { name: "X" }];
    expect(runFlow([approve, approveList("CTOs")], oas, { ...CANNED, collect: { ...COLLECTED, candidateMembers: oneMore } }).calls.map((c) => c.step)).toEqual([
      "propose",
      "collect",
    ]);
  });

  it("follows only the pinned programs of the text steps", () => {
    const node = refs.list_texts;
    const text = JSON.stringify({ candidateMembers: [], dispatchedRuns: [], failures: [], listName: "", proposedName: "Proposed" });
    expect(textsLikeTheStep(node, text)).toEqual({
      membersText: "No member was collected.",
      failuresText: "",
      dispatchedRunsText: "",
      listName: "Proposed",
      cut: "",
      problem: "",
    });
    expect(() => textsLikeTheStep({ ...node, output_values: { ...node.output_values, membersText: ".candidateMembers" } }, text)).toThrow();
    expect(() => textsLikeTheStep({ ...node, outputs: node.outputs.slice(1) }, text)).toThrow();
    expect(() => textsLikeTheStep({ ...node, retry: true }, text)).toThrow();
    expect(() => textsLikeTheStep(node, "```")).toThrow();
  });
});

describe("the values that a review showed come from the step that proposed them", () => {
  it("runs collect with this run's proposal when the approve carries no edit", () => {
    const proposal = { seedUrls: ["https://example.test/z"], outputSchema: { type: "object", title: "z" }, plan: "p", listName: "", instructions: "" };
    const result = runFlow(['{"decision":"approve"}', approveList("CTOs")], oas, { ...CANNED, propose: proposal });
    const collect = result.calls.find((c) => c.step === "collect");
    expect(collect.inputs.seedUrls).toEqual(proposal.seedUrls);
    expect(collect.inputs.outputSchema).toEqual(proposal.outputSchema);
    expect(collect.inputs.instructions).toBe("");
  });
});

describe("the template reader of the step trace", () => {
  it("applies whitespace control, set, if, elif, else and filters", () => {
    const t = "{%- set a = x | string | lower | replace(' ', '') -%} {%- if 'ab' in a and n | length > 1 -%} yes {%- elif a == '' -%}empty{%- else -%}no{%- endif -%}";
    expect(renderTemplate(t, { x: "A B", n: ["1", "2"] })).toBe("yes");
    expect(renderTemplate(t, { x: "", n: [] })).toBe("empty");
    expect(renderTemplate(t, { x: "c", n: [] })).toBe("no");
    expect(renderTemplate("{{ (l if 'q' == 'q' else m) | unique(true) | list | length }}", { l: ["a", "a", "b"], m: [] })).toBe("2");
    expect(renderTemplate("{{ s | truncate(3, true, '', 0) }}", { s: "abcdef" })).toBe("abc");
    expect(renderTemplate("{{ x | string }}", { x: null })).toBe("None");
    expect(renderTemplate("{{ '\\u00a0' | length }}", {})).toBe("1");
  });

  it("reads a name of letters, digits and underscores, bound and printed", () => {
    // a_1 and x2_y are inputs; b_2 is a set target, c_4 a block-set target and
    // i_3 a for target; each is printed or read back, so a name that held a
    // digit or "_" and was cut short or refused would change the text or throw.
    expect(renderTemplate("{{ a_1 }}-{{ x2_y | length }}", { a_1: "p", x2_y: ["q", "r"] })).toBe("p-2");
    expect(renderTemplate("{% set b_2 = a_1 %}{% for i_3 in x2_y %}{{ i_3 }}{% endfor %}-{{ b_2 }}", { a_1: "p", x2_y: ["q", "r"] })).toBe("qr-p");
    expect(renderTemplate("{{ x2_y }}", { x2_y: "s" })).toBe("s");
    expect(renderTemplate("{% set c_4 %}<{{ a_1 }}>{% endset %}{{ c_4 }}", { a_1: "p" })).toBe("<p>");
  });

  it("writes a string with tojson as the runtime's Jinja does", () => {
    // The text that the runtime's jinja2 writes for this input.
    expect(renderTemplate("{{ s | tojson }}", { s: 'a"b\\<>&\'`\u007fé\u{1F600}\n\u0001' })).toBe(
      '"a\\"b\\\\\\u003c\\u003e\\u0026\\u0027`\\u007f\\u00e9\\ud83d\\ude00\\n\\u0001"',
    );
    expect(renderTemplate(refs.list_answer_wrap.template, { answer: "x```y", listName: "a`b", candidateMembers: [{ name: "c`d" }], cut: "" })).toBe(
      '{"answer": "x\\u0060\\u0060\\u0060y", "shown": {"listName": "a\\u0060b", "candidateMembers": [{"name": "c\\u0060d"}], "cut": "" } }',
    );
  });

  it("writes a list and a dict with tojson as the runtime's Jinja does", () => {
    // The text that the runtime's jinja2 writes for this input: the keys in their own order.
    expect(renderTemplate("{{ v | tojson }}", { v: { b: ["x<", 1, true, false, null], a: { d: "`é", c: {} } } })).toBe(
      '{"b": ["x\\u003c", 1, true, false, null], "a": {"d": "`\\u00e9", "c": {}}}',
    );
    expect(
      renderTemplate(refs.schema_answer_wrap.template, { answer: "{}", shown: { seedUrls: ["u`"], outputSchema: { title: "`" }, instructions: "i`", cut: "yes" } }),
    ).toBe('{"answer": "{}", "shown": {"seedUrls": ["u\\u0060"], "outputSchema": {"title": "\\u0060"}, "instructions": "i\\u0060", "cut": "yes"} }');
  });

  it("refuses a constant name as an assignment target", () => {
    for (const name of ["true", "false", "none", "True", "False", "None"]) {
      expect(() => renderTemplate(`{% for ${name} in y %}x{% endfor %}`, { y: [1] })).toThrow();
      expect(() => renderTemplate(`{% set ${name} %}x{% endset %}ok`, {})).toThrow();
      expect(() => renderTemplate(`{% set ${name} = 1 %}ok`, {})).toThrow();
    }
  });

  it("keeps a set inside a block set to that block", () => {
    // The pinned runtime gives "1-a", "1-2" and "12", and refuses d outside its
    // block (checked outside this suite).
    expect(renderTemplate("{% set x = 1 %}{% set c %}{% set x = 2 %}a{% endset %}{{ x | string }}-{{ c | string }}", {})).toBe("1-a");
    expect(renderTemplate("{% set x = 1 %}{% set c %}{% set x = 2 %}{{ x | string }}{% endset %}{{ x | string }}-{{ c | string }}", {})).toBe("1-2");
    expect(renderTemplate("{% set c %}{% for f in y %}{{ f | string }}{% endfor %}{% endset %}{{ c | string }}", { y: [1, 2] })).toBe("12");
    expect(() => renderTemplate("{% set c %}{% set d %}b{% endset %}{{ d | string }}a{% endset %}{{ c | string }}-{{ d | string }}", {})).toThrow();
  });

  it("binds a name in its own map, __proto__ and constructor too", () => {
    // The pinned runtime gives "1-a", "1", "2" and "k", and refuses the last
    // (checked outside this suite).
    expect(renderTemplate("{% set c %}a{% endset %}{{ __proto__ | string }}-{{ c | string }}", JSON.parse('{"__proto__": 1}'))).toBe("1-a");
    expect(renderTemplate("{% for __proto__ in y %}{{ __proto__ | string }}{% endfor %}", { y: [1] })).toBe("1");
    expect(renderTemplate("{% set __proto__ = 2 %}{{ __proto__ | string }}", {})).toBe("2");
    expect(renderTemplate("{% set constructor %}k{% endset %}{{ constructor | string }}", {})).toBe("k");
    expect(() => renderTemplate("{{ constructor | string }}", {})).toThrow();
  });

  it("refuses a tag whose opener and closer do not pair", () => {
    expect(() => renderTemplate("{% for x in y }}{{ x }}{% endfor %}", { y: ["a"] })).toThrow();
    expect(() => renderTemplate("{% if a }}x{% endif %}", { a: true })).toThrow();
    expect(() => renderTemplate("{% set x }}a{% endset %}{{ x | string }}", {})).toThrow();
    expect(() => renderTemplate("{{ a %}", { a: "v" })).toThrow();
    expect(() => renderTemplate("{% if a %}x{% endif }}", { a: true })).toThrow();
  });

  it("refuses a block whose closing statement belongs to another block", () => {
    expect(() => renderTemplate("{% for x in y %}x{% endif %}", { y: [1] })).toThrow();
    expect(() => renderTemplate("{% for x in y %}x{% endset %}", { y: [1] })).toThrow();
    expect(() => renderTemplate("{% if a %}x{% endfor %}", { a: true })).toThrow();
    expect(() => renderTemplate("{% if a %}x{% endset %}", { a: true })).toThrow();
    expect(() => renderTemplate("{% set x %}a{% endif %}{{ x | string }}", {})).toThrow();
    expect(() => renderTemplate("{% set x %}a{% endfor %}{{ x | string }}", {})).toThrow();
  });

  it("refuses a malformed closing tag", () => {
    expect(() => renderTemplate("{% for x in y %}x{% endfor garbage %}", { y: [] })).toThrow();
    expect(() => renderTemplate("{% set x %}a{% endset garbage %}{{ x }}", {})).toThrow();
    expect(() => renderTemplate("{% if a %}x{% endif garbage %}", { a: true })).toThrow();
    expect(() => renderTemplate("{% if a %}x{% else garbage %}y{% endif %}", { a: true })).toThrow();
    expect(() => renderTemplate("{% if a %}x{% elif %}y{% endif %}", { a: true })).toThrow();
    expect(() => renderTemplate("{% for x in y %}x{% endset %}", { y: [] })).toThrow();
    expect(() => renderTemplate("{% set x %}a{% endfor %}{{ x }}", {})).toThrow();
    // The well-formed tags, also with whitespace control, stay followed.
    expect(renderTemplate("{%- for x in y -%}{{ x }}{%- endfor -%}{% set z %}b{%- endset %}{% if a %}{{ z }}{% else %}c{% endif %}", { y: ["a"], a: true })).toBe("ab");
  });

  it("refuses a construct it does not follow", () => {
    expect(() => renderTemplate("{%- for x in y -%}{%- else -%}{%- endfor -%}", { y: [] })).toThrow();
    expect(() => renderTemplate("{% for a, b in y %}{% endfor %}", { y: [] })).toThrow();
    expect(() => renderTemplate("{% for x in y if x %}{% endfor %}", { y: [] })).toThrow();
    expect(() => renderTemplate("{% for x in y %}{% set z = 1 %}{% endfor %}", { y: [1] })).toThrow();
    expect(() => renderTemplate("{% for x in y %}{% endfor %}", { y: null })).toThrow();
    expect(() => renderTemplate("{{ d['k'] }}", { d: {} })).toThrow();
    expect(() => renderTemplate("{{ d[0] }}", { d: ["a"] })).toThrow();
    expect(() => renderTemplate("{% if x is string %}{% endif %}", { x: "a" })).toThrow();
    expect(() => renderTemplate("{{ x | tojson }}", { x: undefined })).toThrow();
    expect(() => renderTemplate("a {#- x #}b", {})).toThrow();
    expect(() => renderTemplate("a {# x -#} b", {})).toThrow();
  });

  it("writes nothing for a comment, also one that holds a print tag", () => {
    expect(renderTemplate("{# hint: {{ x }} #}a {# b #}c", {})).toBe("a c");
  });

  it("refuses comment-looking text inside a print or statement tag", () => {
    // The pinned runtime writes {# x #} for the first (checked outside this suite);
    // the trace does not follow a comment opener inside a tag.
    expect(() => renderTemplate('{{ "{# x #}" }}', {})).toThrow();
    expect(() => renderTemplate("{% if x == '#}' %}a{% endif %}", { x: "" })).toThrow();
  });

  it("reads a loop over a list, a block set, the none and mapping tests and a dict entry", () => {
    const t = "{% set c %}{% for f in xs %}{% if f is mapping and 'k' in f and f['k'] == 'v' %}x{% endif %}{% endfor %}{% endset %}{{ c | length }}";
    expect(renderTemplate(t, { xs: [{ k: "v" }, { k: "w" }, { j: "v" }, "v", 1, { k: "v" }] })).toBe("2");
    expect(renderTemplate("{% if x is none %}N{% elif x is not none %}V{% endif %}", { x: null })).toBe("N");
    expect(renderTemplate("{% if x is none %}N{% elif x is not none %}V{% endif %}", { x: 0 })).toBe("V");
    expect(renderTemplate("{% set f = 1 %}{% for f in xs %}{{ f | string }}{% endfor %}{{ f | string }}", { xs: [2, 3] })).toBe("231");
  });
});

// ---------------------------------------------------------------------------
// The closing message after create (issue 68). Both reviews approve, create
// returns the given outputs, and the text is the closing step's message
// rendered with the inputs that its data edges give it.

describe("the closing message tells what happened after create", () => {
  const closing = (createOutputs) => {
    const result = runFlow(["[Approved by operator]", approveList("CTOs")], oas, {
      ...CANNED,
      create: { ...CANNED.create, ...createOutputs },
    });
    expect(result.finished, "the run ends after the two approvals").toBe(true);
    expect(result.calls.map((c) => c.step), "the steps that ran").toEqual(["propose", "collect", "create"]);
    expect(result.messages.map((m) => m.id), "the closing step").toEqual(["curation_summary"]);
    return renderTemplate(result.messages[0].message, result.messages[0].inputs);
  };
  const failure = (rowIndex) => ({ rowIndex, stage: "add", error: "The CRM refused the member." });

  it("says that the list was not created and that records made while collecting stay, when no list came back", () => {
    const text = closing({ listId: "", memberCount: 0, failures: [], summary: "The CRM refused the list name." });
    expect(text).toBe(
      "The list was not created. Any accounts and contacts that were created while collecting the candidates stay in your CRM. The CRM refused the list name.",
    );
    expect(text).not.toMatch(/nothing was saved/i);
  });

  const STAY = "The list was not created. Any accounts and contacts that were created while collecting the candidates stay in your CRM.";
  const ONE = "1 entry could not be collected or added; it is listed with the run.";
  const TWO = "2 entries could not be collected or added; they are listed with the run.";

  it("also names the failed entries when no list came back, in the singular for one", () => {
    expect(closing({ listId: "", memberCount: 0, failures: [failure(0)], summary: "s" })).toBe(`${STAY} s ${ONE}`);
    expect(closing({ listId: "", memberCount: 0, failures: [failure(0), failure(1)], summary: "s" })).toBe(`${STAY} s ${TWO}`);
  });

  it("says that nothing came back when the list was created and no entry was added or failed", () => {
    const text = closing({ listId: "L1", memberCount: 0, failures: [], summary: "s" });
    expect(text).toBe("The list was created but no members were added to it - nothing came back from the pages that were searched.");
  });

  it("tells a run whose every entry failed apart from one that found nothing", () => {
    const text = closing({ listId: "L1", memberCount: 0, failures: [failure(0), failure(1)], summary: "s" });
    expect(text).toBe(`The list was created, but no members were added to it: ${TWO}`);
    expect(text).not.toMatch(/nothing came back/i);
  });

  it("names a single failed entry in the singular when the list was created with no member", () => {
    const text = closing({ listId: "L1", memberCount: 0, failures: [failure(0)], summary: "s" });
    expect(text).toBe(`The list was created, but no members were added to it: ${ONE}`);
  });

  it("counts the members added and the entries that failed, in the singular for one", () => {
    expect(closing({ listId: "L1", memberCount: 3, failures: [], summary: "s" })).toBe("3 members were added to the list. s");
    expect(closing({ listId: "L1", memberCount: 3, failures: [failure(3)], summary: "s" })).toBe(`3 members were added to the list. s ${ONE}`);
    expect(closing({ listId: "L1", memberCount: 3, failures: [failure(3), failure(4)], summary: "s" })).toBe(
      `3 members were added to the list. s ${TWO}`,
    );
  });

  // A list that could not be created is no entry: the create step reports it as one failure with the
  // stage crm-list-create and no row (README.md, and the failures declaration of create).
  const listError = { stage: "crm-list-create", error: "CRM rejected list" };
  const NOT_CREATED = "The list could not be created in the CRM; what went wrong is listed with the run.";
  const STAY_ONLY = "Any accounts and contacts that were created while collecting the candidates stay in your CRM.";
  const ALSO = "The run also reported an error while creating the list; it is listed with the run.";

  it("names a list that could not be created as such, and counts no entry for it", () => {
    const text = closing({ listId: "", memberCount: 0, failures: [listError], summary: "Failed to create CRM list — no members were added." });
    expect(text).toBe(`${NOT_CREATED} ${STAY_ONLY} Failed to create CRM list — no members were added.`);
    expect(text).not.toMatch(/entr(y|ies) could not/);
    expect(closing({ listId: "", memberCount: 0, failures: [listError, failure(0)], summary: "s" })).toBe(`${NOT_CREATED} ${STAY_ONLY} s ${ONE}`);
  });

  it("counts the row failures and not the list error when the list came back, and names the list error apart", () => {
    expect(closing({ listId: "L1", memberCount: 0, failures: [listError], summary: "s" })).toBe(
      `The list was created, but no members were added to it. ${ALSO}`,
    );
    expect(closing({ listId: "L1", memberCount: 3, failures: [listError, failure(3)], summary: "s" })).toBe(
      `3 members were added to the list. s ${ONE} ${ALSO}`,
    );
    // An entry without a stage, or one that is not an object, is a row failure.
    expect(closing({ listId: "L1", memberCount: 3, failures: [{ error: "no stage" }, "a string"], summary: "s" })).toBe(
      `3 members were added to the list. s ${TWO}`,
    );
  });

  // A null output is read as unknown, not as a zero or an empty list, and a null summary is not printed.
  const UNKNOWN = "It is not known whether any entry failed.";
  const COUNT_UNKNOWN = "The list was created, but the run did not say how many members were added to it.";

  it("reads a null member count as unknown, not as no members", () => {
    for (const [failures, after] of [[[], ""], [[failure(0)], ` ${ONE}`], [null, ` ${UNKNOWN}`]]) {
      const text = closing({ listId: "L1", memberCount: null, failures, summary: "s" });
      expect(text).toBe(`${COUNT_UNKNOWN} s${after}`);
      expect(text).not.toMatch(/no members|nothing came back/);
    }
  });

  it("reads a null failures list as unknown, not as no failure", () => {
    expect(closing({ listId: "", memberCount: 0, failures: null, summary: "s" })).toBe(`${STAY} s ${UNKNOWN}`);
    const none = closing({ listId: "L1", memberCount: 0, failures: null, summary: "s" });
    expect(none).toBe(`The list was created, but no members were added to it. ${UNKNOWN}`);
    expect(none).not.toMatch(/nothing came back/);
    expect(closing({ listId: "L1", memberCount: 3, failures: null, summary: "s" })).toBe(`3 members were added to the list. s ${UNKNOWN}`);
  });

  it("prints no None for a null summary", () => {
    expect(closing({ listId: "", memberCount: 0, failures: [], summary: null })).toBe(STAY);
    expect(closing({ listId: "L1", memberCount: 3, failures: [], summary: null })).toBe("3 members were added to the list.");
    const text = closing({ listId: "L1", memberCount: null, failures: null, summary: null });
    expect(text).toBe(`${COUNT_UNKNOWN} ${UNKNOWN}`);
    expect(text).not.toMatch(/None/);
  });

  // No list id, and a memberCount that is not null or zero: the message does not
  // say that the list was not created, and says that this is not known. The
  // cases pass null or an empty string; a listId that the response leaves out
  // reaches the template as null through the API step's extraction (read in the
  // runtime, not driven by a test).
  const NO_ID = "No list came back from the run, although it reported that members were added; it is not known whether the list was created.";
  const SUMMARY = "The run searched 4 pages.";

  it("makes no claim about the list's creation when no list id came back and the member count is not null or zero", () => {
    for (const listId of [null, ""]) {
      const text = closing({ listId, memberCount: 3, failures: [], summary: SUMMARY });
      expect(text).toBe(`${NO_ID} ${STAY_ONLY} ${SUMMARY}`);
      expect(text).not.toMatch(/was not created|could not be created|members were added to the list/);
    }
    expect(closing({ listId: null, memberCount: 3, failures: [failure(0)], summary: SUMMARY })).toBe(`${NO_ID} ${STAY_ONLY} ${SUMMARY} ${ONE}`);
    expect(closing({ listId: "", memberCount: 2, failures: [listError], summary: SUMMARY })).toBe(`${NO_ID} ${STAY_ONLY} ${SUMMARY} ${ALSO}`);
    expect(closing({ listId: null, memberCount: 1, failures: null, summary: null })).toBe(`${NO_ID} ${STAY_ONLY} ${UNKNOWN}`);
  });

  it("names a reported list error after a null member count, and counts no entry for it", () => {
    const text = closing({ listId: "L1", memberCount: null, failures: [listError], summary: "s" });
    expect(text).toBe(`${COUNT_UNKNOWN} s ${ALSO}`);
    expect(text).not.toMatch(/entr(y|ies) could not|no members|nothing came back/);
  });

  it("counts the row failures and names a reported list error apart when the list came back with no member", () => {
    const text = closing({ listId: "L1", memberCount: 0, failures: [failure(0), listError, failure(1)], summary: "s" });
    expect(text).toBe(`The list was created, but no members were added to it: ${TWO} ${ALSO}`);
    expect(text).not.toMatch(/nothing came back/);
  });

  it("names a reported list error after the members added, with no row failure", () => {
    const text = closing({ listId: "L1", memberCount: 3, failures: [listError], summary: "s" });
    expect(text).toBe(`3 members were added to the list. s ${ALSO}`);
    expect(text).not.toMatch(/entr(y|ies) could not/);
  });
});

describe("the step trace reads the parse step the way the runtime does", () => {
  const node = refs.list_decision_parse;
  const snap = SNAPSHOTS.list_decision_parse;
  // Read the decision before approval validation.
  const read = (answer) => jqVerdict({ answer, shown: { listName: "n", candidateMembers: [] } }, snap);
  const j = (v) => JSON.stringify(v);
  const envelope = (text) => j({ text, attachments: [] });

  it("follows only the pinned jq program", () => {
    const text = '{"answer": "{}", "shown": {"listName": "n"} }';
    expect(() => parseLikeTheStep({ ...node, output_values: { ...node.output_values, verdict: ".decision" } }, text)).toThrow();
    expect(() => parseLikeTheStep({ ...node, output_values: { ...node.output_values, listName: ".answer" } }, text)).toThrow();
    expect(() => parseLikeTheStep({ ...node, outputs: node.outputs.slice(0, 1) }, text)).toThrow();
    expect(() => parseLikeTheStep({ ...node, output_values: { ...node.output_values, canonical: "tojson" } }, text)).toThrow();
    expect(() => parseLikeTheStep({ ...node, retry: true }, text)).toThrow();
    expect(() => parseLikeTheStep({ ...node, id: "other_parse" }, text)).toThrow();
    expect(parseLikeTheStep(node, text)).toEqual({
      verdict: "unknown", listName: "", keptName: "n", previousMembers: [], note: "", problem: MEMBERS_SENTENCE + " " + NO_NAME_SENTENCE,
    });
  });

  it("leaves an output that its program does not give to the output's default", () => {
    const text = '{"answer": "{}", "shown": {} }';
    expect(parseLikeTheStep(node, text)).toEqual({
      verdict: "unknown", listName: "", keptName: "", previousMembers: [], note: "", problem: MEMBERS_SENTENCE + " " + NO_NAME_SENTENCE,
    });
    expect(parseLikeTheStep(refs.schema_decision_parse, text)).toEqual({ verdict: "unknown", seedUrls: [], outputSchema: {}, instructions: "", problem: planProblem({}) });
  });

  it("does not read the verdict from a text without the values shown", () => {
    expect(parseLikeTheStep(node, JSON.stringify({ answer: '{"decision":"approve"}' })).verdict).toBe("unknown");
    expect(parseLikeTheStep(node, JSON.stringify({ answer: approveList("n"), shown: { listName: "n", candidateMembers: [] } })).verdict).toBe("approve");
    // Members that are not a list of records refuse the approve.
    expect(parseLikeTheStep(node, JSON.stringify({ answer: approveList("n"), shown: { listName: "n", candidateMembers: "x" } })).verdict).toBe("invalid");
  });

  it("reads an approve as invalid when no nonblank list name is submitted", () => {
    const at = (answer, shown) => parseLikeTheStep(node, JSON.stringify({ answer, shown: { candidateMembers: [], ...shown } })).verdict;
    expect(at('{"decision":"approve"}', {})).toBe("invalid");
    expect(at('{"decision":"approve"}', { listName: " " })).toBe("invalid");
    expect(at('{"decision":"approve","listName":" \\t "}', { listName: "n" })).toBe("invalid");
    expect(at(envelope('{"decision":"approve","listName":""}'), { listName: "n" })).toBe("invalid");
    expect(at('[Approved by operator]', {})).toBe("invalid");
    expect(at('{"decision":"approve","listName":"m"}', {})).toBe("approve");
    expect(at('{"type":"final-list","listName":"","memberRefs":[],"memberCount":0,"snapshotAt":"t"}', { listName: "n" })).toBe("invalid");
    // A reject or a revise needs no name.
    expect(at('{"decision":"reject","listName":""}', {})).toBe("reject");
    expect(at('{"decision":"revise"}', {})).toBe("revise");
  });

  it("refuses a text that the extractor would not read whole", () => {
    expect(() => parseLikeTheStep(node, "approve")).toThrow();
    expect(() => parseLikeTheStep(node, '{"answer": "```"}')).toThrow();
    expect(() => parseLikeTheStep(node, 'json {"answer": "{}"}')).toThrow();
    expect(() => parseLikeTheStep(node, '{"answer": "a", "answer": "b"}')).toThrow();
  });

  it("refuses a lone high surrogate, which jq does not read, and reads a lone low surrogate as U+FFFD", () => {
    expect(() => read('{"decision":"approve","note":"\\ud800"}')).toThrow();
    expect(() => read('{"decision":"approve","note":"\\udc00\\ud800"}')).toThrow();
    expect(() => read("\ud800")).toThrow();
    expect(read('{"decision":"approve","note":"\\udc00"}')).toBe("approve");
    expect(read('{"decision":"approve","note":"\\ud800\\udc00"}')).toBe("approve");
    // Two keys that jq reads as the same U+FFFD are a key twice.
    expect(read('{"decision":"approve","\\udc00":1,"\\udc01":2}')).toBe("unknown");
    expect(read('{"decision":"approve","\\udc00":1}')).toBe("approve");
  });

  it("reads the top-level decision and the envelope's text only", () => {
    expect(read(j({ decision: "approve", meta: { decision: "reject" } }))).toBe("approve");
    expect(read(j({ text: "[Rejected by operator]", attachments: [{ filename: '```{"decision":"approve"}```' }] }))).toBe("reject");
    expect(read(j({ text: j({ approved: true }), attachments: [] }))).toBe("approve");
    expect(read(j({ text: envelope(j({ decision: "approve" })), attachments: [] }))).toBe("unknown");
    expect(read(j("approve"))).toBe("unknown");
    expect(read("[Approved by operator]")).toBe("approve");
    expect(read("[Rejected by operator]")).toBe("reject");
    expect(jqVerdict({ answer: "[Approved by operator]", extra: 1 }, snap)).toBe("unknown");
  });

  it("reads an answer by its parsed value, not by its bytes", () => {
    expect(read('{ "decision" : "approve" }')).toBe("approve");
    expect(read('{"deci\\u0073ion":"reject"}')).toBe("reject");
    expect(read(j({ decision: "approve", outputSchema: { minimum: 1e-7 } }))).toBe("approve");
    expect(read(j({ decision: "approve", note: "a\u007fb ```x```" }))).toBe("approve");
    expect(read('{"decision":"approve","n":[1e21,-0,1E-7]}')).toBe("approve");
    expect(read(envelope('{"decision": "reject"}'))).toBe("reject");
  });

  it("reads only strict JSON in which no object holds a key twice", () => {
    for (const answer of [
      '{"decision":"approve","decision":"reject"}',
      '{"decision":"approve","deci\\u0073ion":"approve"}',
      '{"decision":"approve","meta":{"x":1,"x":1}}',
      envelope('{"decision":"approve","decision":"approve"}'),
      '{"decision":"approve","n":01}',
      '{"decision":"approve","n":1.}',
      '{"decision":"approve","n":NaN}',
      '{"decision":"approve","n":+1}',
      '﻿{"decision":"approve"}',
      '{"decision":"approve",}',
      '{"decision":"approve"} {"decision":"approve"}',
      '{"decision":"approve"} but no',
      '```json\n{"decision":"approve"}\n```',
      "{'decision':'approve'}",
      "",
    ]) {
      expect(read(answer), answer).toBe("unknown");
    }
    expect(read('{"a":{"x":1},"b":{"x":2},"decision":"approve"}')).toBe("approve");
  });

  it("reads an answer whose decision field and approved or text field disagree as unknown", () => {
    expect(read(j({ text: '{"decision":"approve"}', decision: "reject" }))).toBe("unknown");
    expect(read(j({ text: "[Rejected by operator]", attachments: [], decision: "approve" }))).toBe("unknown");
    expect(read(j({ text: "[Approved by operator]", attachments: [], decision: "approve" }))).toBe("approve");
    expect(read(j({ approved: false, decision: "approve" }))).toBe("unknown");
    expect(read(j({ approved: true, decision: "reject" }))).toBe("unknown");
    expect(read(j({ approved: true, decision: "approve" }))).toBe("approve");
    expect(read(j({ approved: false, decision: "reject" }))).toBe("reject");
    // All three signals: the approved field agrees and the text does not.
    expect(read(j({ decision: "approve", approved: true, text: "[Rejected by operator]" }))).toBe("unknown");
    expect(read(envelope(j({ decision: "approve", approved: true, text: "[Rejected by operator]" })))).toBe("unknown");
    expect(read(j({ decision: "approve", approved: true, text: "[Approved by operator]" }))).toBe("approve");
  });
});

describe("the step trace follows the declared outputs of a template step the way the runtime does", () => {
  // The pinned runtime's template step writes one string output, `output`
  // (renamed by the node's output_mapping, if it has one). The loader refuses
  // a node that declares any other output, or none; the step fails when the
  // declared output is not a string; and a data edge that reads an output its
  // source does not write is refused when the flow is loaded.
  const approveBoth = ['{"decision":"approve"}', approveList("CTOs")];
  const withWrap = (change) => {
    const flow = structuredClone(oas);
    const node = flow.$referenced_components.schema_answer_wrap;
    const edge = flow.data_flow_connections.find(
      (e) => e.source_node.$component_ref === "schema_answer_wrap" && e.destination_node.$component_ref === "schema_decision_parse",
    );
    change(node, edge);
    return flow;
  };

  it("follows each template step's one declared string output, also when the node renames it", () => {
    for (const id of ["schema_answer_wrap", "schema_decision", "list_answer_wrap", "list_decision"]) {
      expect(refs[id].outputs, id).toEqual([{ title: "output", type: "string" }]);
    }
    expect(runFlow(approveBoth).calls.map((c) => c.step)).toEqual(["propose", "collect", "create"]);
    const renamed = withWrap((node, edge) => {
      node.output_mapping = { output: "wrapped" };
      node.outputs[0].title = "wrapped";
      edge.source_output = "wrapped";
    });
    expect(runFlow(approveBoth, renamed).calls.map((c) => c.step)).toEqual(["propose", "collect", "create"]);
  });

  it("refuses a template step whose declared outputs are not the one string output the runtime writes", () => {
    const broken = {
      "renamed declaration, edge unchanged": (node) => {
        node.outputs[0].title = "wrapped";
      },
      "a second output": (node) => {
        node.outputs.push({ title: "extra", type: "string" });
      },
      "no output": (node) => {
        node.outputs = [];
      },
      "not a string": (node) => {
        node.outputs[0].type = "integer";
      },
    };
    for (const [name, change] of Object.entries(broken)) {
      expect(() => runFlow(approveBoth, withWrap(change)), name).toThrow(/declares the outputs/);
    }
  });

  it("refuses an output_mapping that renames anything but the step's one output", () => {
    const flow = withWrap((node) => {
      node.output_mapping = { other: "x" };
    });
    expect(() => runFlow(approveBoth, flow)).toThrow(/an output_mapping this trace does not follow/);
  });

  it("refuses a data edge that reads an output its source does not write", () => {
    const flow = withWrap((node, edge) => {
      edge.source_output = "wrapped";
    });
    expect(() => runFlow(approveBoth, flow)).toThrow(/does not write/);
  });

  it("refuses a data edge into the end that reads an output its source does not write", () => {
    const flow = structuredClone(oas);
    const edge = flow.data_flow_connections.find(
      (e) => e.source_node.$component_ref === "collect" && e.destination_node.$component_ref === "end" && e.source_output === "dispatchedRuns",
    );
    edge.source_output = "missingOutput";
    expect(() => runFlow(approveBoth, flow)).toThrow(/does not write/);
  });
});

describe("the step trace tells a step that ran and wrote nothing from one that has not run, and reads only own properties", () => {
  // The pinned loader refuses a data edge that names an output its source does
  // not declare, or an input its destination does not declare. A branching
  // step and an output message step declare no output, so an edge that reads
  // one of them is refused. A name that every JavaScript object inherits, such
  // as toString or constructor, is not an output, an input, a variable, a
  // filter, a step or a parse step of the flow.
  const rejectFirst = ['{"decision":"reject"}'];
  const approveBoth = ['{"decision":"approve"}', approveList("CTOs")];
  const withEdgeToEnd = (source, output) => {
    const flow = structuredClone(oas);
    flow.data_flow_connections.push({
      component_type: "DataFlowEdge",
      name: `${source}_${output}_to_end_dispatchedRuns`,
      source_node: { $component_ref: source },
      source_output: output,
      destination_node: { $component_ref: "end" },
      destination_input: "dispatchedRuns",
    });
    return flow;
  };
  const withEdgeIntoStart = (output, input) => {
    const flow = structuredClone(oas);
    flow.data_flow_connections.push({
      component_type: "DataFlowEdge",
      name: `start_${output}_to_start_${input}`,
      source_node: { $component_ref: "start" },
      source_output: output,
      destination_node: { $component_ref: "start" },
      destination_input: input,
    });
    return flow;
  };
  const renamed = (from, to) => {
    const flow = structuredClone(oas);
    const node = flow.$referenced_components[from];
    delete flow.$referenced_components[from];
    flow.$referenced_components[to] = { ...node, id: to };
    for (const e of flow.control_flow_connections) {
      if (e.from_node.$component_ref === from) e.from_node.$component_ref = to;
      if (e.to_node.$component_ref === from) e.to_node.$component_ref = to;
    }
    for (const e of flow.data_flow_connections) {
      if (e.source_node.$component_ref === from) e.source_node.$component_ref = to;
      if (e.destination_node.$component_ref === from) e.destination_node.$component_ref = to;
    }
    return flow;
  };

  it("runs the flow to the end on a first answer that rejects", () => {
    const result = runFlow(rejectFirst);
    expect(result.finished).toBe(true);
    expect(result.messages.map((m) => m.id)).toEqual(["schema_declined"]);
  });

  it("refuses an edge that reads a name every object inherits from a step that has run", () => {
    expect(() => runFlow(rejectFirst, withEdgeToEnd("schema_answer_wrap", "toString"))).toThrow(
      /reads toString, which schema_answer_wrap does not write/,
    );
  });

  it("refuses an edge from a branching step that has run, which writes nothing", () => {
    expect(() => runFlow(rejectFirst, withEdgeToEnd("schema_branch", "missingOutput"))).toThrow(
      /reads missingOutput, which schema_branch does not write/,
    );
  });

  it("refuses an edge from an output message step that has run, which writes nothing", () => {
    expect(() => runFlow(rejectFirst, withEdgeToEnd("schema_declined", "missingOutput"))).toThrow(
      /reads missingOutput, which schema_declined does not write/,
    );
  });

  it("refuses an edge into an input that its destination does not declare", () => {
    const flow = structuredClone(oas);
    const edge = flow.data_flow_connections.find(
      (e) => e.source_node.$component_ref === "collect" && e.destination_node.$component_ref === "end" && e.source_output === "dispatchedRuns",
    );
    edge.destination_input = "missingInput";
    expect(() => runFlow(approveBoth, flow)).toThrow(/writes into missingInput, which end does not declare as an input/);
  });

  it("refuses a step that writes an output it does not declare", () => {
    const flow = structuredClone(oas);
    const node = flow.$referenced_components.collect;
    node.outputs = node.outputs.filter((o) => o.title !== "failures");
    expect(() => runFlow(approveBoth, flow)).toThrow(/collect writes the outputs \[.*failures.*\] but declares \[/);
  });

  it("takes a start input named like an inherited property from its default", () => {
    const flow = structuredClone(oas);
    flow.$referenced_components.start.inputs.push({ title: "constructor", type: "string", default: "from the default" });
    const edge = flow.data_flow_connections.find((e) => e.source_node.$component_ref === "start" && e.destination_input === "intent");
    edge.source_output = "constructor";
    expect(runFlow(rejectFirst, flow).calls[0].inputs.intent).toBe("from the default");
  });

  it("refuses a control edge to a step that the flow does not have, also when its name is inherited", () => {
    const flow = structuredClone(oas);
    flow.control_flow_connections.find((e) => e.from_node.$component_ref === "start").to_node.$component_ref = "toString";
    expect(() => runFlow(rejectFirst, flow)).toThrow(/unknown node toString/);
  });

  it("refuses an API step without fixed outputs, also when its name is inherited", () => {
    expect(() => runFlow(approveBoth, renamed("create", "constructor"))).toThrow(/no fixed outputs for constructor/);
  });

  it("refuses a parse step without a snapshot, also when its name is inherited", () => {
    expect(() => parseLikeTheStep({ ...refs.schema_decision_parse, id: "constructor" }, "{}")).toThrow(/no snapshot for parse step constructor/);
  });

  it("refuses a filter that the trace does not follow, also when its name is inherited", () => {
    expect(() => renderTemplate("{%- if x | constructor -%}a{%- else -%}b{%- endif -%}", { x: "a" })).toThrow(/filter constructor is not followed/);
  });

  it("refuses a variable that the template is not given, also when its name is inherited", () => {
    expect(() => renderTemplate("{%- if toString -%}a{%- else -%}b{%- endif -%}", {})).toThrow(/toString is not defined/);
  });

  it("refuses a data edge into the start that names an input the start does not declare", () => {
    expect(() => runFlow(rejectFirst, withEdgeIntoStart("listName", "nope"))).toThrow(
      /writes into nope, which start does not declare as an input/,
    );
  });

  it("refuses a data edge into the start that reads an output the start does not write", () => {
    expect(() => runFlow(rejectFirst, withEdgeIntoStart("nope", "listName"))).toThrow(
      /reads nope, which start does not write/,
    );
  });
});
