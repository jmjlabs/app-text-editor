import { describe, expect, test } from "bun:test";
import { DocumentBuffer, MultiTabEditorWorkspace } from "../src/editor-session";
import { PieceTable } from "../src/piece-table";

describe("PieceTable Data Structure Invariants", () => {
  test("coalesces consecutive append inserts into a single add-buffer piece and splits cleanly on mid-insert", () => {
    const pt = new PieceTable("Hello World");
    expect(pt.getPieceCount()).toBe(1);

    // Consecutive tail typing "!" then "?" coalesces into 1 add piece (total = 2 pieces: original + add)
    pt.insert(pt.getLength(), "!");
    pt.insert(pt.getLength(), "?");
    expect(pt.getText()).toBe("Hello World!?");
    expect(pt.getPieceCount()).toBe(2);

    // Mid-piece insertion at offset 5 ("Hello" | " World!?") splits original piece into 2 + new piece
    pt.insert(5, ", Modular");
    expect(pt.getText()).toBe("Hello, Modular World!?");

    // Cross-piece deletion spanning original + inserted + original
    const deleted = pt.delete(5, 9);
    expect(deleted).toBe(", Modular");
    expect(pt.getText()).toBe("Hello World!?");
  });

  test("maps character offsets bidirectionally to 1-based (line, column) coordinates", () => {
    const pt = new PieceTable("alpha\nbeta\ngamma");
    expect(pt.offsetToLineColumn(0)).toEqual({ line: 1, column: 1 });
    expect(pt.offsetToLineColumn(6)).toEqual({ line: 2, column: 1 });
    expect(pt.offsetToLineColumn(9)).toEqual({ line: 2, column: 4 });
    expect(pt.lineColumnToOffset({ line: 3, column: 2 })).toBe(12); // 'a' in gamma
  });
});

describe("DocumentBuffer Piece-Snapshot Undo/Redo & Regex Find/Replace", () => {
  test("executes back-to-front Regex Replace All and restores exact state via zero-copy piece Undo/Redo", () => {
    const doc = new DocumentBuffer("t1", "main.ts", "const foo = 1;\nconst FOO = 2;\nconst bar = foo;");

    // Case-insensitive search finds all 3 'foo' occurrences
    expect(doc.findMatches("foo", { caseSensitive: false })).toHaveLength(3);
    // Case-sensitive whole-word search finds 2 lowercase 'foo'
    expect(doc.findMatches("foo", { caseSensitive: true, wholeWord: true })).toHaveLength(2);

    const count = doc.replaceAll("foo", "counterValue", {
      caseSensitive: true,
      wholeWord: true,
    });
    expect(count).toBe(2);
    expect(doc.getSnapshot().text).toBe(
      "const counterValue = 1;\nconst FOO = 2;\nconst bar = counterValue;"
    );

    // Undo restores exact prior piece descriptors immediately!
    expect(doc.undo()).toBe(true);
    expect(doc.getSnapshot().text).toBe("const foo = 1;\nconst FOO = 2;\nconst bar = foo;");

    // Redo re-applies replacement
    expect(doc.redo()).toBe(true);
    expect(doc.getSnapshot().text).toContain("counterValue");
  });

  test("manages multi-tab lifecycle without allowing the final buffer tab to close", () => {
    const ws = new MultiTabEditorWorkspace();
    const a = ws.openTab("a.txt", "AAA");
    const b = ws.openTab("b.txt", "BBB");
    expect(ws.listTabs()).toHaveLength(2);
    expect(ws.getActiveBuffer().id).toBe(b.id);

    expect(ws.closeTab(b.id)).toBe(true);
    expect(ws.getActiveBuffer().id).toBe(a.id);
    // Closing the sole remaining tab returns false to preserve active workspace invariant
    expect(ws.closeTab(a.id)).toBe(false);
  });
});
