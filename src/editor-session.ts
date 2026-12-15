import { PieceTable } from "./piece-table";
import type { EditorTabSnapshot, Piece, SearchMatch, SearchOptions } from "./types";

interface HistoryFrame {
  pieces: Piece[];
  cursorOffset: number;
}

function escapeRegexLiteral(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildSearchRegex(query: string, opts: SearchOptions): RegExp | null {
  if (!query) return null;
  let pattern = opts.useRegex ? query : escapeRegexLiteral(query);
  if (opts.wholeWord) {
    pattern = `\\b(?:${pattern})\\b`;
  }
  const flags = opts.caseSensitive ? "g" : "gi";
  return new RegExp(pattern, flags);
}

/**
 * Single document buffer backed by a `PieceTable` with zero-copy piece-array Undo/Redo
 * (storing only lightweight `Piece[]` descriptor arrays rather than full-text clones!).
 */
export class DocumentBuffer {
  public readonly id: string;
  public filename: string;
  public dirty = false;
  private cursorOffset = 0;
  private readonly table: PieceTable;
  private readonly undoStack: HistoryFrame[] = [];
  private readonly redoStack: HistoryFrame[] = [];

  constructor(id: string, filename: string, initialContent = "") {
    this.id = id;
    this.filename = filename;
    this.table = new PieceTable(initialContent);
  }

  private pushUndo(): void {
    this.undoStack.push({
      pieces: this.table.clonePieces(),
      cursorOffset: this.cursorOffset,
    });
    if (this.undoStack.length > 100) {
      this.undoStack.shift();
    }
    this.redoStack.length = 0;
    this.dirty = true;
  }

  public setCursor(offset: number): void {
    this.cursorOffset = Math.max(0, Math.min(this.table.getLength(), Math.floor(offset)));
  }

  public insertAt(offset: number, text: string): void {
    if (!text) return;
    this.pushUndo();
    this.table.insert(offset, text);
    this.setCursor(offset + text.length);
  }

  public deleteRange(offset: number, length: number): string {
    if (length <= 0) return "";
    this.pushUndo();
    const removed = this.table.delete(offset, length);
    this.setCursor(offset);
    return removed;
  }

  /**
   * Synchronizes full textarea value changes into minimal prefix/suffix diff
   * `PieceTable.delete` + `PieceTable.insert` operations!
   */
  public applyTextDiff(newText: string, newCursorOffset?: number): void {
    const oldText = this.table.getText();
    if (newText === oldText) {
      if (newCursorOffset !== undefined) this.setCursor(newCursorOffset);
      return;
    }

    let commonPrefix = 0;
    const minLen = Math.min(oldText.length, newText.length);
    while (commonPrefix < minLen && oldText.charCodeAt(commonPrefix) === newText.charCodeAt(commonPrefix)) {
      commonPrefix += 1;
    }

    let oldEnd = oldText.length;
    let newEnd = newText.length;
    while (
      oldEnd > commonPrefix &&
      newEnd > commonPrefix &&
      oldText.charCodeAt(oldEnd - 1) === newText.charCodeAt(newEnd - 1)
    ) {
      oldEnd -= 1;
      newEnd -= 1;
    }

    this.pushUndo();
    const deleteLen = oldEnd - commonPrefix;
    if (deleteLen > 0) {
      this.table.delete(commonPrefix, deleteLen);
    }
    const insertedSlice = newText.slice(commonPrefix, newEnd);
    if (insertedSlice.length > 0) {
      this.table.insert(commonPrefix, insertedSlice);
    }

    this.setCursor(newCursorOffset ?? commonPrefix + insertedSlice.length);
  }

  public findMatches(query: string, opts: SearchOptions = {}): SearchMatch[] {
    const regex = buildSearchRegex(query, opts);
    if (!regex) return [];

    const text = this.table.getText();
    const matches: SearchMatch[] = [];
    let m: RegExpExecArray | null;

    while ((m = regex.exec(text)) !== null) {
      if (m[0].length === 0) {
        regex.lastIndex += 1;
        continue;
      }
      const pos = this.table.offsetToLineColumn(m.index);
      matches.push({
        offset: m.index,
        length: m[0].length,
        text: m[0],
        line: pos.line,
        column: pos.column,
      });
    }
    return matches;
  }

  public replaceAll(query: string, replacement: string, opts: SearchOptions = {}): number {
    const matches = this.findMatches(query, opts);
    if (matches.length === 0) return 0;

    this.pushUndo();
    // Apply replacements back-to-front so earlier match offsets stay invariant!
    for (let i = matches.length - 1; i >= 0; i--) {
      const m = matches[i]!;
      this.table.delete(m.offset, m.length);
      if (replacement.length > 0) {
        this.table.insert(m.offset, replacement);
      }
    }
    this.setCursor(Math.min(this.cursorOffset, this.table.getLength()));
    return matches.length;
  }

  public undo(): boolean {
    const prev = this.undoStack.pop();
    if (!prev) return false;
    this.redoStack.push({
      pieces: this.table.clonePieces(),
      cursorOffset: this.cursorOffset,
    });
    this.table.restorePieces(prev.pieces);
    this.cursorOffset = prev.cursorOffset;
    return true;
  }

  public redo(): boolean {
    const next = this.redoStack.pop();
    if (!next) return false;
    this.undoStack.push({
      pieces: this.table.clonePieces(),
      cursorOffset: this.cursorOffset,
    });
    this.table.restorePieces(next.pieces);
    this.cursorOffset = next.cursorOffset;
    return true;
  }

  public markSaved(): void {
    this.dirty = false;
  }

  public getSnapshot(): EditorTabSnapshot {
    return {
      id: this.id,
      filename: this.filename,
      dirty: this.dirty,
      cursorOffset: this.cursorOffset,
      cursor: this.table.offsetToLineColumn(this.cursorOffset),
      text: this.table.getText(),
      stats: this.table.getStats(),
      canUndo: this.undoStack.length > 0,
      canRedo: this.redoStack.length > 0,
    };
  }
}

export class MultiTabEditorWorkspace {
  private readonly tabs = new Map<string, DocumentBuffer>();
  private activeId = "";
  private seq = 1;

  public openTab(filename: string, content = ""): EditorTabSnapshot {
    const id = `tab_${this.seq++}`;
    const buf = new DocumentBuffer(id, filename, content);
    this.tabs.set(id, buf);
    this.activeId = id;
    return buf.getSnapshot();
  }

  public closeTab(id: string): boolean {
    if (this.tabs.size <= 1 || !this.tabs.has(id)) return false;
    this.tabs.delete(id);
    if (this.activeId === id) {
      this.activeId = this.tabs.keys().next().value!;
    }
    return true;
  }

  public setActiveTab(id: string): void {
    if (this.tabs.has(id)) {
      this.activeId = id;
    }
  }

  public getActiveBuffer(): DocumentBuffer {
    const buf = this.tabs.get(this.activeId);
    if (!buf) {
      this.openTab("untitled.txt", "");
      return this.tabs.get(this.activeId)!;
    }
    return buf;
  }

  public listTabs(): EditorTabSnapshot[] {
    return Array.from(this.tabs.values()).map((t) => t.getSnapshot());
  }
}
