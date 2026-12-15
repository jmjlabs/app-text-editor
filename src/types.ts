export type BufferKind = "original" | "add";

export interface Piece {
  source: BufferKind;
  start: number;
  length: number;
}

export interface LineColumn {
  line: number; // 1-based
  column: number; // 1-based
}

export interface SearchMatch {
  offset: number;
  length: number;
  text: string;
  line: number;
  column: number;
}

export interface SearchOptions {
  caseSensitive?: boolean;
  useRegex?: boolean;
  wholeWord?: boolean;
}

export interface DocumentStats {
  charCount: number;
  byteCount: number;
  lineCount: number;
  wordCount: number;
  pieceCount: number;
}

export interface EditorTabSnapshot {
  id: string;
  filename: string;
  dirty: boolean;
  cursorOffset: number;
  cursor: LineColumn;
  text: string;
  stats: DocumentStats;
  canUndo: boolean;
  canRedo: boolean;
}
