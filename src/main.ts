import { MultiTabEditorWorkspace } from "./editor-session";

const STARTER_DOC = `# Piece-Table Buffer Architecture

Unlike naive gap buffers or full-string reallocation on every keystroke, a Piece Table maintains:
1. An immutable \`original\` buffer containing the loaded file bytes.
2. An append-only \`add\` buffer capturing every inserted character sequence.
3. A lightweight descriptor list of \`Piece { source, start, length }\` spans.

Try editing this buffer, running Regex Find & Replace (Ctrl+F), and stepping Undo/Redo — watch the live Piece Descriptor Count in the bottom telemetry bar!
`;

function bootstrap(): void {
  const workspace = new MultiTabEditorWorkspace();
  workspace.openTab("architecture.md", STARTER_DOC);
  workspace.openTab("notes.ts", "export const VERSION = '1.0.0';\n");
  workspace.setActiveTab(workspace.listTabs()[0]!.id);

  const tabsBar = document.getElementById("tabs-bar");
  const textarea = document.getElementById("editor-textarea") as HTMLTextAreaElement | null;
  const gutter = document.getElementById("line-gutter");
  const statusCursor = document.getElementById("status-cursor");
  const statusStats = document.getElementById("status-stats");

  const newTabBtn = document.getElementById("new-tab-btn");
  const openFileInput = document.getElementById("open-file-input") as HTMLInputElement | null;
  const undoBtn = document.getElementById("undo-btn") as HTMLButtonElement | null;
  const redoBtn = document.getElementById("redo-btn") as HTMLButtonElement | null;
  const findToggleBtn = document.getElementById("find-toggle-btn");
  const saveBtn = document.getElementById("save-btn");

  const findPanel = document.getElementById("find-panel");
  const findInput = document.getElementById("find-input") as HTMLInputElement | null;
  const replaceInput = document.getElementById("replace-input") as HTMLInputElement | null;
  const caseChk = document.getElementById("case-chk") as HTMLInputElement | null;
  const regexChk = document.getElementById("regex-chk") as HTMLInputElement | null;
  const findNextBtn = document.getElementById("find-next-btn");
  const replaceAllBtn = document.getElementById("replace-all-btn");
  const findCountEl = document.getElementById("find-count");

  if (!textarea) throw new Error("Missing #editor-textarea");

  let matchIndex = 0;

  const syncEditorView = (preserveSelection = false): void => {
    const active = workspace.getActiveBuffer();
    const snap = active.getSnapshot();

    if (tabsBar) {
      const all = workspace.listTabs();
      tabsBar.innerHTML = all
        .map(
          (t) => `<div class="tab-pill ${t.id === snap.id ? "active" : ""}" data-tab="${t.id}">
            <span>${t.filename.replace(/</g, "&lt;")}${t.dirty ? " *" : ""}</span>
            ${all.length > 1 ? `<button type="button" class="tab-close" data-close="${t.id}">&times;</button>` : ""}
          </div>`
        )
        .join("");
    }

    if (textarea.value !== snap.text) {
      textarea.value = snap.text;
    }
    if (!preserveSelection) {
      textarea.selectionStart = textarea.selectionEnd = snap.cursorOffset;
    }

    if (gutter) {
      const nums: string[] = [];
      for (let i = 1; i <= snap.stats.lineCount; i++) nums.push(String(i));
      gutter.textContent = nums.join("\n");
    }

    if (undoBtn) undoBtn.disabled = !snap.canUndo;
    if (redoBtn) redoBtn.disabled = !snap.canRedo;
    if (statusCursor) {
      statusCursor.textContent = `${snap.filename} | Ln ${snap.cursor.line}, Col ${snap.cursor.column}`;
    }
    if (statusStats) {
      const s = snap.stats;
      statusStats.textContent = `${s.charCount} chars · ${s.byteCount} B · ${s.wordCount} words · ${s.lineCount} lines · ${s.pieceCount} pieces`;
    }
  };

  const updateFindCounter = (): void => {
    if (!findInput || !findCountEl) return;
    try {
      const matches = workspace.getActiveBuffer().findMatches(findInput.value, {
        caseSensitive: caseChk?.checked,
        useRegex: regexChk?.checked,
      });
      findCountEl.textContent = `${matches.length} matches`;
    } catch {
      findCountEl.textContent = "Invalid Regex";
    }
  };

  textarea.addEventListener("input", () => {
    workspace.getActiveBuffer().applyTextDiff(textarea.value, textarea.selectionStart);
    syncEditorView(true);
    updateFindCounter();
  });

  const syncCaretOnly = (): void => {
    const buf = workspace.getActiveBuffer();
    buf.setCursor(textarea.selectionStart);
    const snap = buf.getSnapshot();
    if (statusCursor) {
      statusCursor.textContent = `${snap.filename} | Ln ${snap.cursor.line}, Col ${snap.cursor.column}`;
    }
  };

  textarea.addEventListener("click", syncCaretOnly);
  textarea.addEventListener("keyup", syncCaretOnly);
  textarea.addEventListener("scroll", () => {
    if (gutter) gutter.scrollTop = textarea.scrollTop;
  });

  tabsBar?.addEventListener("click", (e) => {
    const target = e.target as HTMLElement;
    const close = target.closest<HTMLButtonElement>("[data-close]");
    if (close?.dataset.close) {
      e.stopPropagation();
      workspace.closeTab(close.dataset.close);
      syncEditorView();
      return;
    }
    const pill = target.closest<HTMLElement>("[data-tab]");
    if (pill?.dataset.tab) {
      workspace.setActiveTab(pill.dataset.tab);
      syncEditorView();
    }
  });

  newTabBtn?.addEventListener("click", () => {
    const count = workspace.listTabs().length + 1;
    workspace.openTab(`buffer-${count}.txt`, "");
    syncEditorView();
    textarea.focus();
  });

  openFileInput?.addEventListener("change", async () => {
    const f = openFileInput.files?.[0];
    if (!f) return;
    const content = await f.text();
    workspace.openTab(f.name, content);
    syncEditorView();
    openFileInput.value = "";
  });

  undoBtn?.addEventListener("click", () => {
    workspace.getActiveBuffer().undo();
    syncEditorView();
  });

  redoBtn?.addEventListener("click", () => {
    workspace.getActiveBuffer().redo();
    syncEditorView();
  });

  findToggleBtn?.addEventListener("click", () => {
    if (!findPanel) return;
    const hidden = findPanel.style.display === "none";
    findPanel.style.display = hidden ? "flex" : "none";
    if (hidden) findInput?.focus();
  });

  findInput?.addEventListener("input", () => {
    matchIndex = 0;
    updateFindCounter();
  });
  caseChk?.addEventListener("change", updateFindCounter);
  regexChk?.addEventListener("change", updateFindCounter);

  findNextBtn?.addEventListener("click", () => {
    if (!findInput) return;
    const matches = workspace.getActiveBuffer().findMatches(findInput.value, {
      caseSensitive: caseChk?.checked,
      useRegex: regexChk?.checked,
    });
    if (matches.length === 0) return;
    const m = matches[matchIndex % matches.length]!;
    matchIndex += 1;
    textarea.focus();
    textarea.setSelectionRange(m.offset, m.offset + m.length);
    syncCaretOnly();
  });

  replaceAllBtn?.addEventListener("click", () => {
    if (!findInput || !replaceInput) return;
    workspace.getActiveBuffer().replaceAll(findInput.value, replaceInput.value, {
      caseSensitive: caseChk?.checked,
      useRegex: regexChk?.checked,
    });
    syncEditorView();
    updateFindCounter();
  });

  const downloadCurrent = (): void => {
    const buf = workspace.getActiveBuffer();
    buf.markSaved();
    const snap = buf.getSnapshot();
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([snap.text], { type: "text/plain;charset=utf-8" }));
    a.download = snap.filename;
    a.click();
    syncEditorView(true);
  };

  saveBtn?.addEventListener("click", downloadCurrent);

  window.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.code === "KeyS") {
      e.preventDefault();
      downloadCurrent();
    } else if ((e.ctrlKey || e.metaKey) && e.code === "KeyF") {
      e.preventDefault();
      if (findPanel) {
        findPanel.style.display = "flex";
        findInput?.focus();
      }
    } else if ((e.ctrlKey || e.metaKey) && e.code === "KeyZ") {
      e.preventDefault();
      if (e.shiftKey) workspace.getActiveBuffer().redo();
      else workspace.getActiveBuffer().undo();
      syncEditorView();
    }
  });

  syncEditorView();
}

if (typeof window !== "undefined" && typeof document !== "undefined") {
  bootstrap();
}
