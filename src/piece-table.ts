import type { DocumentStats, LineColumn, Piece } from "./types";

/**
 * Canonical Piece Table text buffer (as used in VS Code / AbiWord):
 * - `original`: immutable initial file buffer.
 * - `add`: append-only edit log buffer.
 * - `pieces`: ordered descriptors referencing `[start, start + length)` spans.
 * Consecutive typed characters at the tail of `add` coalesce into the active piece
 * in O(1) without allocating new Piece descriptors!
 */
export class PieceTable {
  private readonly original: string;
  private addBuffer = "";
  private pieces: Piece[] = [];
  private totalLength = 0;

  constructor(initialText = "") {
    this.original = initialText;
    if (initialText.length > 0) {
      this.pieces.push({
        source: "original",
        start: 0,
        length: initialText.length,
      });
      this.totalLength = initialText.length;
    }
  }

  public getLength(): number {
    return this.totalLength;
  }

  public getPieceCount(): number {
    return this.pieces.length;
  }

  public clonePieces(): Piece[] {
    return this.pieces.map((p) => ({ ...p }));
  }

  public restorePieces(snapshotPieces: ReadonlyArray<Piece>): void {
    this.pieces = snapshotPieces.map((p) => ({ ...p }));
    this.totalLength = this.pieces.reduce((acc, p) => acc + p.length, 0);
  }

  public insert(offset: number, text: string): void {
    if (text.length === 0) return;
    const clampedOffset = Math.max(0, Math.min(this.totalLength, Math.floor(offset)));
    const addStart = this.addBuffer.length;
    this.addBuffer += text;

    const newPiece: Piece = {
      source: "add",
      start: addStart,
      length: text.length,
    };

    if (this.pieces.length === 0) {
      this.pieces.push(newPiece);
      this.totalLength += text.length;
      return;
    }

    // Fast path: appending at end of document
    if (clampedOffset === this.totalLength) {
      const last = this.pieces[this.pieces.length - 1]!;
      if (last.source === "add" && last.start + last.length === addStart) {
        last.length += text.length;
      } else {
        this.pieces.push(newPiece);
      }
      this.totalLength += text.length;
      return;
    }

    // Locate target piece containing `clampedOffset`
    let running = 0;
    for (let i = 0; i < this.pieces.length; i++) {
      const p = this.pieces[i]!;
      if (clampedOffset === running) {
        // Coalesce if previous piece ends right at `addStart`
        const prev = i > 0 ? this.pieces[i - 1] : undefined;
        if (prev && prev.source === "add" && prev.start + prev.length === addStart) {
          prev.length += text.length;
        } else {
          this.pieces.splice(i, 0, newPiece);
        }
        this.totalLength += text.length;
        return;
      }

      if (clampedOffset < running + p.length) {
        const leftLen = clampedOffset - running;
        const rightLen = p.length - leftLen;
        const leftPiece: Piece = { source: p.source, start: p.start, length: leftLen };
        const rightPiece: Piece = {
          source: p.source,
          start: p.start + leftLen,
          length: rightLen,
        };
        this.pieces.splice(i, 1, leftPiece, newPiece, rightPiece);
        this.totalLength += text.length;
        return;
      }

      running += p.length;
    }
  }

  public delete(offset: number, deleteLength: number): string {
    if (deleteLength <= 0 || this.totalLength === 0) return "";
    const startOff = Math.max(0, Math.min(this.totalLength, Math.floor(offset)));
    const endOff = Math.max(startOff, Math.min(this.totalLength, startOff + Math.floor(deleteLength)));
    if (endOff <= startOff) return "";

    const deletedText = this.getSlice(startOff, endOff);
    const updated: Piece[] = [];
    let running = 0;

    for (const p of this.pieces) {
      const pStart = running;
      const pEnd = running + p.length;
      running = pEnd;

      // Completely outside deletion range
      if (pEnd <= startOff || pStart >= endOff) {
        updated.push(p);
        continue;
      }

      // Left surviving prefix
      if (pStart < startOff) {
        updated.push({
          source: p.source,
          start: p.start,
          length: startOff - pStart,
        });
      }

      // Right surviving suffix
      if (pEnd > endOff) {
        const consumed = endOff - pStart;
        updated.push({
          source: p.source,
          start: p.start + consumed,
          length: pEnd - endOff,
        });
      }
    }

    this.pieces = updated;
    this.totalLength -= endOff - startOff;
    return deletedText;
  }

  public getText(): string {
    if (this.pieces.length === 0) return "";
    const chunks: string[] = new Array(this.pieces.length);
    for (let i = 0; i < this.pieces.length; i++) {
      const p = this.pieces[i]!;
      const buf = p.source === "original" ? this.original : this.addBuffer;
      chunks[i] = buf.slice(p.start, p.start + p.length);
    }
    return chunks.join("");
  }

  public getSlice(startOffset: number, endOffset: number): string {
    const s = Math.max(0, Math.min(this.totalLength, startOffset));
    const e = Math.max(s, Math.min(this.totalLength, endOffset));
    if (s === e) return "";

    const parts: string[] = [];
    let running = 0;
    for (const p of this.pieces) {
      const pStart = running;
      const pEnd = running + p.length;
      running = pEnd;

      if (pEnd <= s) continue;
      if (pStart >= e) break;

      const localStart = Math.max(0, s - pStart);
      const localEnd = Math.min(p.length, e - pStart);
      const buf = p.source === "original" ? this.original : this.addBuffer;
      parts.push(buf.slice(p.start + localStart, p.start + localEnd));
    }
    return parts.join("");
  }

  public offsetToLineColumn(offset: number): LineColumn {
    const clamped = Math.max(0, Math.min(this.totalLength, offset));
    const prefix = this.getSlice(0, clamped);
    let line = 1;
    let lastNewlineIdx = -1;
    for (let i = 0; i < prefix.length; i++) {
      if (prefix.charCodeAt(i) === 10) {
        line += 1;
        lastNewlineIdx = i;
      }
    }
    return {
      line,
      column: clamped - lastNewlineIdx,
    };
  }

  public lineColumnToOffset(pos: LineColumn): number {
    const full = this.getText();
    const targetLine = Math.max(1, Math.floor(pos.line));
    const targetCol = Math.max(1, Math.floor(pos.column));

    let currentLine = 1;
    let lineStartOffset = 0;
    for (let i = 0; i < full.length && currentLine < targetLine; i++) {
      if (full.charCodeAt(i) === 10) {
        currentLine += 1;
        lineStartOffset = i + 1;
      }
    }

    let lineEndOffset = full.indexOf("\n", lineStartOffset);
    if (lineEndOffset === -1) lineEndOffset = full.length;

    return Math.min(lineEndOffset, lineStartOffset + targetCol - 1);
  }

  public getStats(): DocumentStats {
    const text = this.getText();
    const byteCount = new TextEncoder().encode(text).byteLength;
    let lineCount = 1;
    for (let i = 0; i < text.length; i++) {
      if (text.charCodeAt(i) === 10) lineCount += 1;
    }
    const trimmed = text.trim();
    const wordCount = trimmed.length === 0 ? 0 : trimmed.split(/\s+/).length;

    return {
      charCount: text.length,
      byteCount,
      lineCount,
      wordCount,
      pieceCount: this.pieces.length,
    };
  }
}
