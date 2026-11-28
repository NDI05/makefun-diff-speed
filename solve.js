// solve.js: makefun-diff/1's exact patch, computed without a string per line and without a path object per
// Myers state. A text is cut after every "\n" (a last bare line is a line too); a line's start is kept in an
// Int32Array and its end is the next start (or the text's end). Distinct lines get integer ids from an open
// addressing hash table that compares code units on a hash match. Myers's greedy search keeps, for each row
// d, the furthest old position on every diagonal k = -d, -d+2, ..., d in one triangular Int32Array; the edit
// runs are recovered afterwards by walking those rows backwards with the same tie-break. No imports, no Node
// APIs.

const FORMAT = 'makefun-diff/1';
const CONTEXT = 3;

const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/** The number of lines: one per "\n", plus a last line when the text does not end in one. */
function countLines(text) {
  let n = 0;
  let i = -1;
  while ((i = text.indexOf('\n', i + 1)) !== -1) n++;
  if (text.length > 0 && text.charCodeAt(text.length - 1) !== 10) n++;
  return n;
}

/** The start offset of every line; line i ends at starts[i + 1], or at the text's length for the last. */
function lineStarts(text, n) {
  const starts = new Int32Array(n);
  let at = 0;
  let k = 0;
  let i = -1;
  while ((i = text.indexOf('\n', at)) !== -1) {
    starts[k++] = at;
    at = i + 1;
  }
  if (at < text.length) starts[k++] = at;
  return starts;
}

/** Whether two line ranges are the same code units. */
function lineEq(t1, s1, e1, t2, s2, e2) {
  const len = e1 - s1;
  if (len !== e2 - s2) return false;
  for (let q = 0; q < len; q++) {
    if (t1.charCodeAt(s1 + q) !== t2.charCodeAt(s2 + q)) return false;
  }
  return true;
}

/** djb2 over the line's code units (a shift/add per unit is much cheaper than a multiply). */
function hashLine(text, s, e) {
  let h = 5381;
  for (let i = s; i < e; i++) h = ((h << 5) - h + text.charCodeAt(i)) | 0;
  return h >>> 0;
}

/**
 * Integer ids for the lines of both texts' middle sections, one id per distinct line. The table is open
 * addressing; on a hash match the stored line's code units are compared with the candidate's.
 */
function buildIds(oldText, oldStarts, oldN, oldFrom, oldTo, newText, newStarts, newN, newFrom, newTo) {
  const oldCount = oldTo - oldFrom;
  const newCount = newTo - newFrom;
  const total = oldCount + newCount;
  let cap = 8;
  while (cap < total * 2) cap <<= 1;
  const mask = cap - 1;
  const slotId = new Int32Array(cap).fill(-1);
  const slotHash = new Uint32Array(cap);
  const slotText = new Uint8Array(cap);
  const slotStart = new Int32Array(cap);
  const slotEnd = new Int32Array(cap);
  let nextId = 0;

  const intern = (text, starts, n, from, to, out) => {
    const isOld = text === oldText ? 0 : 1;
    for (let idx = 0, count = to - from; idx < count; idx++) {
      const i = from + idx;
      const s = starts[i];
      const e = i + 1 < n ? starts[i + 1] : text.length;
      const h = hashLine(text, s, e);
      let slot = h & mask;
      for (;;) {
        const id = slotId[slot];
        if (id === -1) {
          slotId[slot] = nextId;
          slotHash[slot] = h;
          slotText[slot] = isOld;
          slotStart[slot] = s;
          slotEnd[slot] = e;
          out[idx] = nextId++;
          break;
        }
        if (slotHash[slot] === h) {
          const ss = slotStart[slot];
          const ee = slotEnd[slot];
          let same = ee - ss === e - s;
          if (same) {
            const stored = slotText[slot] === 0 ? oldText : newText;
            for (let q = 0, len = e - s; q < len; q++) {
              if (stored.charCodeAt(ss + q) !== text.charCodeAt(s + q)) {
                same = false;
                break;
              }
            }
          }
          if (same) {
            out[idx] = id;
            break;
          }
        }
        slot = (slot + 1) & mask;
      }
    }
  };

  const oldIds = new Int32Array(oldCount + 1);
  const newIds = new Int32Array(newCount + 1);
  intern(oldText, oldStarts, oldN, oldFrom, oldTo, oldIds);
  intern(newText, newStarts, newN, newFrom, newTo, newIds);
  // Sentinel ids: a comparison at either end fails, so the common-run loop needs no bounds checks.
  oldIds[oldCount] = -1;
  newIds[newCount] = -2;
  return { oldIds, newIds };
}

/**
 * Myers's greedy search over integer line ids, exactly as makefun-diff 1.0.0 runs it: common prefix and
 * suffix already removed, d = 0, 1, ... and k = -d .. d step 2, the furthest old position per diagonal,
 * deletion winning a tie, no edge pruning, every equal run extended fully. The rows are kept so the script
 * can be recovered by backtracking. Returns flat [kind, count, ...] runs.
 */
function search(oldIds, newIds) {
  const oldLen = oldIds.length - 1;
  const newLen = newIds.length - 1;

  // Positions are "next line to consume": 0 at the start, oldLen/newLen at the ends. NONE is past every
  // real position and past every k's reach, so `pos < oldLen` and `pos - k <= newLen` reject it alone.
  // The generator's texts are 20k-40k lines, so a 16-bit row buffer halves the
  // memory; a text at or past the sentinel falls back to 32-bit rows.
  const use32 = oldLen >= 0xffff || newLen >= 0xffff;
  const Buf = use32 ? Int32Array : Uint16Array;
  const NONE = use32 ? 2 * (oldLen + newLen) + 1 : 0xffff;

  // Every row is kept in one triangular row buffer (Uint16 normally, Int32 for
  // texts at or past the 16-bit sentinel): row d (d + 1 states) starts at
  // d * (d + 1) / 2. The initial capacity follows the input size (a large case
  // needs millions of states); growth covers the rest.
  let cap = 1 << 10;
  const need = (oldLen + newLen) * 128;
  while (cap < need && cap < (1 << 23)) cap <<= 1;
  let buf = new Buf(cap);
  let x = 0;
  let y = 0;
  while (oldIds[x] === newIds[y]) {
    x++;
    y++;
  }
  buf[0] = x;
  if (x === oldLen && y === newLen) return backtrack(buf, 0, 0, 0, oldLen, newLen);

  const maxEdit = oldLen + newLen;
  let off = 0; // row d - 1's offset; row d starts at off + d
  for (let d = 1; d <= maxEdit; d++) {
    const prevOff = off;
    off += d;
    if (off + d + 1 > cap) {
      let next = cap;
      while (next < off + d + 1) next *= 2;
      const grown = new Buf(next);
      grown.set(buf.subarray(0, off));
      buf = grown;
      cap = next;
    }

    // i = 0 (k = -d): only an insertion can reach it.
    {
      const add = buf[prevOff];
      const k = -d;
      if (add - k <= newLen) {
        let ox = add;
        let ny = add - k;
        while (oldIds[ox] === newIds[ny]) {
          ox++;
          ny++;
        }
        buf[off] = ox;
        if (ox === oldLen && ny === newLen) return backtrack(buf, d, 0, off, oldLen, newLen);
      } else buf[off] = NONE;
    }

    // 1 <= i < d (k = 2i - d): both slots exist, though either may be NONE or at an end.
    let remove = buf[prevOff];
    for (let i = 1, k = 2 - d; i < d; i++, k += 2) {
      const add = buf[prevOff + i];
      const canRemove = remove < oldLen;
      const canAdd = add - k <= newLen;
      if (canRemove && (!canAdd || remove + 1 >= add)) {
        const base = remove + 1;
        let ox = base;
        let ny = base - k;
        while (oldIds[ox] === newIds[ny]) {
          ox++;
          ny++;
        }
        buf[off + i] = ox;
        if (ox === oldLen && ny === newLen) return backtrack(buf, d, i, off, oldLen, newLen);
      } else if (canAdd) {
        let ox = add;
        let ny = add - k;
        while (oldIds[ox] === newIds[ny]) {
          ox++;
          ny++;
        }
        buf[off + i] = ox;
        if (ox === oldLen && ny === newLen) return backtrack(buf, d, i, off, oldLen, newLen);
      } else {
        buf[off + i] = NONE;
      }
      remove = add;
    }

    // i = d (k = d): only a deletion can reach it.
    {
      const removeEnd = buf[prevOff + d - 1];
      const k = d;
      if (removeEnd < oldLen) {
        const base = removeEnd + 1;
        let ox = base;
        let ny = base - k;
        while (oldIds[ox] === newIds[ny]) {
          ox++;
          ny++;
        }
        buf[off + d] = ox;
        if (ox === oldLen && ny === newLen) return backtrack(buf, d, d, off, oldLen, newLen);
      } else buf[off + d] = NONE;
    }
  }
  throw new Error('makefun-diff: the search ended without reaching both ends');
}

/** Walk the stored rows back from the winning state, undoing each common run and edit. */
function backtrack(buf, d, i, off, oldLen, newLen) {
  // Segments are collected last first, as flat (kind, count) pairs, then reversed and merged.
  const NONE = oldLen >= 0xffff || newLen >= 0xffff ? 2 * (oldLen + newLen) + 1 : 0xffff;
  const segs = [];
  let x = buf[off + i];
  while (d > 0) {
    const k = 2 * i - d;
    const prevOff = off - d;
    const remove = i > 0 ? buf[prevOff + i - 1] : NONE;
    const add = i < d ? buf[prevOff + i] : NONE;
    const canRemove = remove < oldLen;
    const canAdd = add - k <= newLen;
    let base;
    let del;
    if (canRemove && (!canAdd || remove + 1 >= add)) {
      base = remove + 1;
      del = true;
    } else {
      base = add;
      del = false;
    }
    const common = x - base;
    if (common > 0) {
      segs.push(KEEP);
      segs.push(common);
    }
    segs.push(del ? DELETE : INSERT);
    segs.push(1);
    x = del ? remove : add;
    off = prevOff;
    d--;
    if (del) i--;
  }
  if (x > 0) {
    segs.push(KEEP);
    segs.push(x);
  }
  const runs = [];
  for (let q = segs.length - 2; q >= 0; q -= 2) {
    const kind = segs[q];
    const count = segs[q + 1];
    const rl = runs.length;
    if (rl > 0 && runs[rl - 2] === kind) runs[rl - 1] += count;
    else {
      runs.push(kind);
      runs.push(count);
    }
  }
  return runs;
}

/** Append one patch line: the op and the line, and a "%" line when the line had no newline. */
function pushLine(out, op, text, start, end) {
  if (text.charCodeAt(end - 1) === 10) out.push(op + text.slice(start, end));
  else out.push(op + text.slice(start, end) + '\n%\n');
}

/** makefun-diff/1's patch of input.old into input.new. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const oldText = input.old;
  const newText = input.new;
  const n = countLines(oldText);
  const m = countLines(newText);
  const oldStarts = lineStarts(oldText, n);
  const newStarts = lineStarts(newText, m);

  // The longest common prefix, then the longest common suffix of the lines left.
  let prefix = 0;
  while (prefix < n && prefix < m) {
    const oi = prefix;
    const ni = prefix;
    const os = oldStarts[oi];
    const oe = oi + 1 < n ? oldStarts[oi + 1] : oldText.length;
    const ns = newStarts[ni];
    const ne = ni + 1 < m ? newStarts[ni + 1] : newText.length;
    if (!lineEq(oldText, os, oe, newText, ns, ne)) break;
    prefix++;
  }
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix) {
    const oi = n - 1 - suffix;
    const ni = m - 1 - suffix;
    const os = oldStarts[oi];
    const oe = oi + 1 < n ? oldStarts[oi + 1] : oldText.length;
    const ns = newStarts[ni];
    const ne = ni + 1 < m ? newStarts[ni + 1] : newText.length;
    if (!lineEq(oldText, os, oe, newText, ns, ne)) break;
    suffix++;
  }

  const oldTo = n - suffix;
  const newTo = m - suffix;
  const ids = buildIds(oldText, oldStarts, n, prefix, oldTo, newText, newStarts, m, prefix, newTo);
  const mid = search(ids.oldIds, ids.newIds);

  // The whole script's runs, as flat (kind, count) pairs.
  const runs = [];
  const pushRun = (kind, count) => {
    if (count === 0) return;
    const rl = runs.length;
    if (rl > 0 && runs[rl - 2] === kind) runs[rl - 1] += count;
    else {
      runs.push(kind);
      runs.push(count);
    }
  };
  if (prefix > 0) pushRun(KEEP, prefix);
  for (let q = 0; q < mid.length; q += 2) pushRun(mid[q], mid[q + 1]);
  if (suffix > 0) pushRun(KEEP, suffix);

  // The change runs: maximal stretches of deletions and insertions between kept lines.
  const changesO = [];
  const changesP = [];
  const changesDels = [];
  const changesIns = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (let q = 0; q < runs.length; q += 2) {
    const kind = runs[q];
    const count = runs[q + 1];
    if (kind === KEEP) {
      o += count;
      p += count;
      continue;
    }
    let ci = changesO.length - 1;
    if (ci < 0 || changesO[ci] + changesDels[ci] !== o || changesP[ci] + changesIns[ci] !== p) {
      changesO.push(o);
      changesP.push(p);
      changesDels.push(0);
      changesIns.push(0);
      ci++;
    }
    if (kind === DELETE) {
      changesDels[ci] += count;
      o += count;
      deleted += count;
    } else {
      changesIns[ci] += count;
      p += count;
      inserted += count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const changeCount = changesO.length;
  const hunkStarts = [];
  for (let ci = 0; ci < changeCount; ci++) {
    if (ci === 0 || changesO[ci] - (changesO[ci - 1] + changesDels[ci - 1]) > 2 * CONTEXT) hunkStarts.push(ci);
  }

  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunkStarts.length} deleted=${deleted} inserted=${inserted}\n`];
  for (let h = 0; h < hunkStarts.length; h++) {
    const from = hunkStarts[h];
    const to = h + 1 < hunkStarts.length ? hunkStarts[h + 1] : changeCount;
    const firstO = changesO[from];
    const firstP = changesP[from];
    const last = to - 1;
    const lastO = changesO[last];
    const lastD = changesDels[last];
    const lastP = changesP[last];
    const lastI = changesIns[last];
    const oldStart = firstO > CONTEXT ? firstO - CONTEXT : 0;
    const newStart = firstP - (firstO - oldStart);
    const after = Math.min(CONTEXT, n - (lastO + lastD));
    const oldEnd = lastO + lastD + after;
    const newEnd = lastP + lastI + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (let ci = from; ci < to; ci++) {
      const co = changesO[ci];
      const cd = changesDels[ci];
      const cp = changesP[ci];
      const cins = changesIns[ci];
      for (; at < co; at++) {
        pushLine(out, '=', oldText, oldStarts[at], at + 1 < n ? oldStarts[at + 1] : oldText.length);
      }
      for (let q = 0; q < cd; q++) {
        const i = co + q;
        pushLine(out, '-', oldText, oldStarts[i], i + 1 < n ? oldStarts[i + 1] : oldText.length);
      }
      for (let q = 0; q < cins; q++) {
        const i = cp + q;
        pushLine(out, '+', newText, newStarts[i], i + 1 < m ? newStarts[i + 1] : newText.length);
      }
      at = co + cd;
    }
    for (; at < oldEnd; at++) {
      pushLine(out, '=', oldText, oldStarts[at], at + 1 < n ? oldStarts[at + 1] : oldText.length);
    }
  }
  return out.join('');
}
