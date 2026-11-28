// Faster drop-in for makefun-diff 1.0.0: run(input) returns exactly the
// same patch string as the house reference for every input { old, new }.
//
// The rule (makefun-diff/1):
//   Lines: a text is cut after every "\n" (the only separator; "\r" is
//   part of its line); a last line with no "\n" is a line too. Lines are
//   equal only when identical code units, newline included.
//   Script: longest common prefix kept, then longest common suffix of
//   what is left; between them Myers's greedy furthest-reaching search
//   (d = 0,1,2,...; diagonals k = x - y from -d to d step 2), preferring
//   the deletion when both moves reach the same point, never moving past
//   either end, following every snake of equal lines; first path to
//   reach both ends wins.
//   Patch: header "makefun-diff/1 old=N new=M hunks=H deleted=D
//   inserted=I", then per hunk "@ os ol ns nl" and one line per covered
//   line (= kept, - deleted, + inserted); each change run lists its
//   deletions before its insertions; up to 3 context lines around a run;
//   runs at most 6 kept lines apart share a hunk; a line without a
//   trailing newline is written with one and followed by a "%" line;
//   identical texts are the header alone.
//
// Speed: lines are interned to small integers (Map), so every comparison
// in the search is an integer compare; the search's paths live in flat
// typed-array node pools instead of linked objects, so the hot loop
// allocates nothing per step. The search order, tie-breaks and snake
// handling are the reference's, so the script — and the patch — match
// byte for byte.

const KEEP = 0;
const DELETE = 1;
const INSERT = 2;
const OP = ['=', '-', '+'];
const CONTEXT = 3;

/** A text's lines, each with its "\n" (the last without, when the text
 *  does not end in one). The empty text has no lines. */
function tokenize(text) {
  const parts = text.split('\n');
  const lines = [];
  const last = parts.length - 1;
  for (let i = 0; i < last; i++) lines.push(parts[i] + '\n');
  if (parts[last] !== '') lines.push(parts[last]);
  return lines;
}

/** Intern both token arrays into one id space. Returns [aIds, bIds]. */
function intern(a, b) {
  const ids = new Map();
  const aIds = new Int32Array(a.length);
  const bIds = new Int32Array(b.length);
  for (let i = 0; i < a.length; i++) {
    let id = ids.get(a[i]);
    if (id === undefined) {
      id = ids.size;
      ids.set(a[i], id);
    }
    aIds[i] = id;
  }
  for (let i = 0; i < b.length; i++) {
    let id = ids.get(b[i]);
    if (id === undefined) {
      id = ids.size;
      ids.set(b[i], id);
    }
    bIds[i] = id;
  }
  return [aIds, bIds];
}

/** Runs [{kind, count}] of the edit script of aIds into bIds.
 *
 *  Furthest-reaching Myers search in consumed-count coordinates:
 *  V[k] is the furthest x (old lines consumed) reached on diagonal
 *  k = x - y. A deletion comes from diagonal k-1 (x+1), an insertion
 *  from diagonal k+1 (x unchanged); the larger x wins, the deletion
 *  on a tie; moves past either end are no candidates; then the snake
 *  of equal lines is followed as far as it goes. Every level's V is
 *  kept in a compact trace (level d stores d+1 ints), and the script
 *  is recovered by backtracking from (N, M) with the same comparisons
 *  the forward pass made, so the recovered path is the forward
 *  pass's first path to both ends. */
function editRuns(aIds, bIds) {
  const N = aIds.length;
  const M = bIds.length;
  if (N === 0 && M === 0) return [];
  const maxEdit = N + M;
  const trace = []; // trace[d] = Int32Array(d+1): V for k=-d..d step 2 at index (k+d)/2
  let foundD = -1;

  // Level 0: x=0 on diagonal 0, then the snake.
  {
    let x = 0;
    let y = 0;
    while (x < N && y < M && aIds[x] === bIds[y]) {
      x++;
      y++;
    }
    trace.push(Int32Array.of(x));
    if (x >= N && y >= M) foundD = 0;
  }

  for (let d = 1; d <= maxEdit && foundD < 0; d++) {
    const prev = trace[d - 1];
    const cur = new Int32Array(d + 1).fill(-1);
    for (let k = -d; k <= d; k += 2) {
      const idx = (k + d) / 2;
      // Predecessors at level d-1: deletion from k-1 (index (k-1+d-1)/2),
      // insertion from k+1 (index (k+1+d-1)/2); out of range = absent.
      const delIdx = (k - 1 + d - 1) / 2;
      const insIdx = (k + 1 + d - 1) / 2;
      const xDelPrev = delIdx >= 0 && delIdx < prev.length ? prev[delIdx] : -1;
      const xInsPrev = insIdx >= 0 && insIdx < prev.length ? prev[insIdx] : -1;
      const canDelete = xDelPrev >= 0 && xDelPrev < N;
      // Insertion predecessor sits on diagonal k+1: its y is x-(k+1).
      const canInsert = xInsPrev >= 0 && xInsPrev - (k + 1) < M;
      if (!canDelete && !canInsert) continue;
      const byDeletion = canDelete ? xDelPrev + 1 : -2;
      const byInsertion = canInsert ? xInsPrev : -2;
      let x = byDeletion >= byInsertion ? byDeletion : byInsertion;
      let y = x - k;
      while (x < N && y < M && aIds[x] === bIds[y]) {
        x++;
        y++;
      }
      cur[idx] = x;
      if (x >= N && y >= M) {
        foundD = d;
        break;
      }
    }
    trace.push(cur);
  }
  if (foundD < 0) throw new Error('diff: the search ended without reaching both ends');

  // Backtrack from (N, M) at level foundD, emitting runs in reverse.
  const reversed = [];
  const emit = (kind, count) => {
    if (count <= 0) return;
    const last = reversed[reversed.length - 1];
    if (last !== undefined && last.kind === kind) last.count += count;
    else reversed.push({ kind, count });
  };
  let x = N;
  let y = M;
  for (let d = foundD; d > 0; d--) {
    const k = x - y;
    const prev = trace[d - 1];
    const delIdx = (k - 1 + d - 1) / 2;
    const insIdx = (k + 1 + d - 1) / 2;
    const xDelPrev = delIdx >= 0 && delIdx < prev.length ? prev[delIdx] : -1;
    const xInsPrev = insIdx >= 0 && insIdx < prev.length ? prev[insIdx] : -1;
    const canDelete = xDelPrev >= 0 && xDelPrev < N;
    const canInsert = xInsPrev >= 0 && xInsPrev - (k + 1) < M;
    const byDeletion = canDelete ? xDelPrev + 1 : -2;
    const byInsertion = canInsert ? xInsPrev : -2;
    if (byDeletion >= byInsertion) {
      // The snake at this level ran from x=byDeletion to x; before it,
      // one deletion consumed old line byDeletion-1.
      emit(KEEP, x - byDeletion);
      emit(DELETE, 1);
      x = xDelPrev;
      y = x - (k - 1);
    } else {
      emit(KEEP, x - byInsertion);
      emit(INSERT, 1);
      x = xInsPrev;
      y = x - (k + 1);
    }
  }
  emit(KEEP, x); // the level-0 snake
  return reversed.reverse();
}

function written(op, line) {
  return line.endsWith('\n') ? op + line : op + line + '\n%\n';
}

/** makefun-diff 1.0.0's answer for one case's input { old, new }. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('diff: the input is { old, new }, two strings');
  }
  const a = tokenize(input.old);
  const b = tokenize(input.new);
  const n = a.length;
  const m = b.length;
  const [aIds, bIds] = intern(a, b);

  let prefix = 0;
  while (prefix < n && prefix < m && aIds[prefix] === bIds[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && aIds[n - 1 - suffix] === bIds[m - 1 - suffix]) suffix++;

  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  const mid = editRuns(aIds.subarray(prefix, n - suffix), bIds.subarray(prefix, m - suffix));
  for (const r of mid) runs.push(r);
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

  // Change runs between kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes.length > 0 ? changes[changes.length - 1] : undefined;
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }

  // Hunks: change runs at most 2*CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks.length > 0 ? hunks[hunks.length - 1] : undefined;
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }

  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written(OP[KEEP], a[at]));
      for (let i = 0; i < c.dels; i++) out.push(written(OP[DELETE], a[c.o + i]));
      for (let i = 0; i < c.ins; i++) out.push(written(OP[INSERT], b[c.p + i]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written(OP[KEEP], a[at]));
  }
  return out.join('');
}
