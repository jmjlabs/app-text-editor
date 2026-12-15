# app-text-editor

Piece-Table text and source-code editor engine built with strict TypeScript and Bun, featuring an immutable `original` + append-only `add` buffer architecture, $O(1)$ contiguous keystroke coalescing, lightweight `Piece[]` descriptor Undo/Redo snapshots, regex/whole-word Find & Replace, and multi-tab buffer management.

Live Demo: `https://jmjlabs.github.io/app-text-editor/`

---

## System Intention & Functional Specification

The engineering goal of `app-text-editor` is to implement the core **Piece Table** data structure powering modern industrial editors (such as VS Code and AbiWord) and expose its internal mechanics in a clean, multi-buffer browser workbench:

1. **Dual-Buffer Piece Table (`original` + `add`):** Loads initial file contents into an immutable `original` string, appends all subsequent insertions to an append-only `addBuffer`, and represents the live document as an ordered sequence of `Piece { source, start, length }` span descriptors.
2. **$O(1)$ Keystroke Coalescing & Cross-Piece Range Deletion:** Extends the active `add` piece's `length` in place during sequential typing (zero descriptor churn) and slices/trims spanned pieces cleanly across arbitrary multi-piece range deletions.
3. **Zero-Copy Descriptor Undo/Redo Stack:** Captures only the lightweight `Piece[]` descriptor array + cursor offset on each edit (`HistoryFrame`)—never duplicating the underlying text buffers—because `original` is immutable and `addBuffer` is strictly append-only.
4. **Minimal Prefix/Suffix Diff Synchronization & Coordinate Mapping:** Translates native DOM `<textarea>` IME/paste mutations into minimal `(delete, insert)` Piece Table deltas and maps linear character offsets bidirectionally to 1-based `(Line, Column)` coordinates.
5. **Regex / Whole-Word Find & Replace + Multi-Tab File I/O:** Supports case-sensitive, whole-word, and regular-expression pattern matching, offset-safe reverse-order `replaceAll`, multi-file tabs, local disk file loading, and `Ctrl+S` download export.

---

## Architecture & Data Flow

```text
+-------------------------------------------------------------------------+
|       Multi-Tab Editor UI (Line Gutter, Find/Replace, File I/O)         |
+------------------------------------+------------------------------------+
                                     | Minimal Prefix/Suffix Diff
                                     v
+-------------------------------------------------------------------------+
|                    DocumentBuffer (Session & History)                   |
|  - Undo / Redo Stacks storing lightweight Piece[] descriptor snapshots  |
|  - Reverse-order Regex / Whole-Word Replace-All engine                  |
+------------------------------------+------------------------------------+
                                     | insert(off, s) / delete(off, len)
                                     v
+-------------------------------------------------------------------------+
|                        PieceTable (Buffer Core)                         |
|  original (Immutable):  [ "Hello World" ]                               |
|  addBuffer (Append):    [ "!?Modular "  ]                               |
|  pieces (Span Table):   [ orig(0,5) -> add(2,8) -> orig(5,6) -> add(0,2)]|
+-------------------------------------------------------------------------+
```

---

## Module Responsibilities

| Module | Path | Responsibility |
| :--- | :--- | :--- |
| **Types & Contracts** | `src/types.ts` | `Piece` span schema, 1-based `LineColumn`, `SearchMatch`, `DocumentStats`, and `EditorTabSnapshot`. |
| **Piece Table Core** | `src/piece-table.ts` | Append-only `addBuffer` management, contiguous piece coalescing, piece splitting/trimming, slice assembly, and line/column offset indexing. |
| **Document & Tabs** | `src/editor-session.ts` | Minimal string diffing (`applyTextDiff`), `Piece[]` Undo/Redo stack, regex/whole-word Find & Replace, and `MultiTabEditorWorkspace`. |
| **Workbench UI** | `src/main.ts`, `public/*` | Synchronized line-number gutter, live piece-count telemetry bar, multi-tab switcher, and keyboard shortcuts (`Ctrl+S`, `Ctrl+F`, `Ctrl+Z`). |

---

## Design Decisions & Trade-offs

1. **Piece Table vs. Gap Buffer or Full-String Cloning**
   - *Decision:* Store edits in an append-only `addBuffer` referenced by `Piece[]` spans rather than shifting a Gap Buffer cursor or reallocating full strings per edit.
   - *Trade-off:* Random mid-document cursor jumps require no memory copying (unlike moving a Gap Buffer across a 5 MB file), and Undo/Redo frames store only small descriptor arrays (`~24 bytes` per piece) instead of megabytes of cloned document strings.
2. **Contiguous Tail Coalescing on `addBuffer`**
   - *Decision:* When inserting at an offset immediately following a piece whose `source === "add"` and `start + length === addBuffer.length`, increment `piece.length` instead of inserting a new `Piece`.
   - *Trade-off:* Typing a 500-character paragraph produces **1** piece descriptor rather than 500 1-character pieces, preventing piece-list fragmentation.
3. **Back-to-Front Execution in `replaceAll`**
   - *Decision:* Collect all forward regex `SearchMatch` spans first, then iterate from `matches.length - 1` down to `0` applying `delete` + `insert`.
   - *Trade-off:* When `replacement.length !== match.length`, mutating from end-to-start leaves every preceding match offset 100% valid without cumulative delta bookkeeping.

---

## Time & Space Complexity

| Operation | Time Complexity | Space Complexity | Notes |
| :--- | :---: | :---: | :--- |
| Contiguous Typing Append | $O(1)$ | $O(\Delta L)$ | Coalesces into active tail `add` piece. |
| Arbitrary Insert / Delete | $O(P)$ | $O(\Delta L)$ | $P =$ active piece count ($P \ll N$ document chars). |
| Undo / Redo Step | $O(P)$ | $O(P)$ per snapshot | Restores descriptor pointers; zero text buffer copying. |
| UTF-8 Telemetry & Line Map | $O(N)$ | $O(N)$ | Computes UTF-8 byte length, word count, and line breaks. |

---

## Edge Cases Handled

- **Zero-Length Regex Matches (e.g., `^` or `a*`):** `findMatches` explicitly advances `regex.lastIndex += 1` on empty matches (`m[0].length === 0`) so regex queries like `.*` never trigger an infinite loop.
- **Cross-Piece Boundary Deletions:** Deleting a selection that starts mid-way through piece $i$, spans all of piece $i+1$, and ends mid-way through piece $i+2$ cleanly trims the left/right survivors and drops interior pieces.
- **Last Tab Closure Guard:** `MultiTabEditorWorkspace.closeTab` refuses to close the sole remaining open buffer so the editor always maintains a valid active document.

---

## Usage & Verification Commands

```bash
# Install dependencies
bun install

# Typecheck & lint strict TypeScript
make lint

# Run Piece-Table, Undo/Redo, and Regex Replace test suite
make test

# Build production static bundle into ./dist
make build

# Preview editor locally
make serve
```

---

## Key Engineering Learnings

- **Append-Only Buffers Make History Nearly Free:** Because bytes written to `original` and `addBuffer` are never mutated or overwritten in place, any historical `Piece[]` array remains a valid view over those buffers forever—turning Undo/Redo into pointer restoration.
- **Bridging Native `<textarea>` IME Input to Piece Tables:** Extracting the longest common prefix and suffix between the DOM input string and the buffer's current projection translates complex browser IME compositions, spellcheck replacements, and clipboard pastes into a single atomic Piece Table edit.

---

## License

MIT License © 2026 Jinto Josan / jmjlabs
