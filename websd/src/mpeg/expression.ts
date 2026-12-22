// Logical expressions such as "#1&~#2|(#3&#4)" (Table 42 triggersCombinationControl, Table G.23).

export type Expression = (value: (index: number) => boolean) => boolean;

/** Precedence is NOT, then AND, then OR. An empty string is a logical OR of all operands. */
export function compileExpression(src: string, all: number[]): Expression {
  // The numbers are indices of the scene. Some files count within the behavior instead, which shows when a number isn't in its list.
  const used = [...src.matchAll(/#(\d+)/g)].map((m) => Number(m[1]));
  if (used.some((i) => !all.includes(i)) && used.every((i) => i < all.length)) {
    const e = parse(src, all);
    return (v) => e((i) => v(all[i]!));
  }
  return parse(src, all);
}

function parse(src: string, all: number[]): Expression {
  const s = src.replace(/\s+/g, '');
  if (!s) return (v) => all.some((i) => v(i));
  let p = 0;
  const fail = (): never => { throw new Error(`invalid expression "${src}" at character ${p + 1}`); };
  const or = (): Expression => {
    let l = and();
    while (s[p] === '|') { p++; const a = l, b = and(); l = (v) => a(v) || b(v); }
    return l;
  };
  const and = (): Expression => {
    let l = unary();
    while (s[p] === '&') { p++; const a = l, b = unary(); l = (v) => a(v) && b(v); }
    return l;
  };
  const unary = (): Expression => {
    if (s[p] === '~') { p++; const a = unary(); return (v) => !a(v); }
    if (s[p] === '(') { p++; const a = or(); if (s[p++] !== ')') fail(); return a; }
    const m = /^#(\d+)/.exec(s.slice(p));
    if (!m) return fail();
    p += m[0].length;
    const i = Number(m[1]);
    return (v) => v(i);
  };
  const e = or();
  if (p !== s.length) fail();
  return e;
}
