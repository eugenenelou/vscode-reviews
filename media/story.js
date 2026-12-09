// @ts-check
(function () {
  const vscode = acquireVsCodeApi();

  /** @param {HTMLInputElement} box @param {string} state */
  function show(box, state) {
    box.checked = state === "full";
    box.indeterminate = state === "partial";
    box.disabled = state === "";
  }

  /** @param {string} layout */
  function setLayout(layout) {
    document.body.classList.toggle("unified", layout === "unified");
    document.querySelectorAll("button[data-layout]").forEach((b) => {
      b.classList.toggle("active", /** @type {HTMLElement} */ (b).dataset.layout === layout);
    });
    vscode.setState({ ...vscode.getState(), layout });
  }
  setLayout(vscode.getState()?.layout ?? "split");
  document.querySelectorAll("button[data-layout]").forEach((b) => {
    b.addEventListener("click", () => setLayout(/** @type {HTMLElement} */ (b).dataset.layout || "split"));
  });

  document.querySelectorAll("input[data-stop]").forEach((box) => {
    const input = /** @type {HTMLInputElement} */ (box);
    show(input, input.dataset.state || "");
    input.addEventListener("change", () => {
      vscode.postMessage({ type: "markStop", stop: Number(input.dataset.stop), on: input.checked });
    });
  });

  window.addEventListener("message", (event) => {
    const message = event.data;
    if (message.type !== "marks") {
      return;
    }
    document.querySelectorAll("input[data-stop]").forEach((box) => {
      const input = /** @type {HTMLInputElement} */ (box);
      const state = message.states[Number(input.dataset.stop)];
      show(input, state || "");
    });
  });

  document.addEventListener("click", (event) => {
    const target = /** @type {HTMLElement} */ (event.target);
    const lineEl = /** @type {HTMLElement | null} */ (target.closest("[data-line]"));
    const fileEl = /** @type {HTMLElement | null} */ (target.closest("[data-path]"));
    if (!lineEl || !fileEl) {
      return;
    }
    event.preventDefault();
    const line = Number(lineEl.dataset.line);
    const path = fileEl.dataset.path;
    if (fileEl.hasAttribute("data-base")) {
      vscode.postMessage({ type: "openBase", path, line });
    } else {
      vscode.postMessage({ type: "open", sha: fileEl.dataset.sha, path, line });
    }
  });

  // ---- Syntax highlighting -------------------------------------------------

  const hljs = /** @type {any} */ (window).hljs;
  /** @type {Record<string, string>} */
  const EXT_LANG = {
    tsx: "typescript", mts: "typescript", cts: "typescript",
    jsx: "javascript", mjs: "javascript", cjs: "javascript",
    vue: "xml", svelte: "xml", html: "xml", htm: "xml",
    h: "c", hpp: "cpp", cc: "cpp", zsh: "bash", sh: "bash",
  };

  /** @param {string} path */
  function languageOf(path) {
    const name = path.split("/").pop() || "";
    if (/^Dockerfile/.test(name)) return "dockerfile";
    if (name === "Makefile") return "makefile";
    const ext = name.includes(".") ? (name.split(".").pop() || "").toLowerCase() : "";
    const lang = EXT_LANG[ext] || ext;
    return lang && hljs.getLanguage(lang) ? lang : undefined;
  }

  /** Splits highlighted HTML into lines, closing and reopening the spans a line break cuts. @param {string} html */
  function htmlLines(html) {
    /** @type {string[]} */
    const lines = [];
    /** @type {string[]} */
    const open = [];
    let current = "";
    for (const token of html.match(/<span[^>]*>|<\/span>|\n|[^<\n]+/g) || []) {
      if (token === "\n") {
        lines.push(current + "</span>".repeat(open.length));
        current = open.join("");
      } else if (token === "</span>") {
        open.pop();
        current += token;
      } else {
        if (token.startsWith("<span")) open.push(token);
        current += token;
      }
    }
    lines.push(current + "</span>".repeat(open.length));
    return lines;
  }

  /**
   * Highlights one side of a block: runs of consecutive lines (null breaks a
   * run) are highlighted together so multi-line strings and comments color
   * right; only entries with write set are rewritten.
   * @param {({ el: Element, write: boolean } | null)[]} entries @param {string} lang
   */
  function highlightSide(entries, lang) {
    /** @type {{ el: Element, write: boolean }[]} */
    let run = [];
    const flush = () => {
      if (!run.length) return;
      const text = run.map((e) => e.el.textContent || "").join("\n");
      const lines = htmlLines(hljs.highlight(text, { language: lang, ignoreIllegals: true }).value);
      run.forEach((e, i) => {
        if (e.write && lines[i] !== undefined) e.el.innerHTML = lines[i];
      });
      run = [];
    };
    for (const entry of entries) {
      if (entry) run.push(entry);
      else flush();
    }
    flush();
  }

  /** @param {HTMLTableElement} table @param {string} lang */
  function highlightTable(table, lang) {
    /** @type {({ el: Element, write: boolean } | null)[]} */
    const oldSide = [];
    /** @type {({ el: Element, write: boolean } | null)[]} */
    const newSide = [];
    for (const tr of Array.from(table.rows)) {
      if (tr.classList.contains("gap")) {
        oldSide.push(null);
        newSide.push(null);
        continue;
      }
      if (table.classList.contains("split")) {
        const left = tr.cells[1]?.querySelector(".src");
        const right = tr.cells[3]?.querySelector(".src");
        if (left) oldSide.push({ el: left, write: true });
        if (right) newSide.push({ el: right, write: true });
        continue;
      }
      const src = tr.querySelector(".src");
      if (!src) continue;
      if (!tr.classList.contains("add")) oldSide.push({ el: src, write: tr.classList.contains("del") });
      if (!tr.classList.contains("del")) newSide.push({ el: src, write: true });
    }
    highlightSide(oldSide, lang);
    highlightSide(newSide, lang);
  }

  if (hljs) {
    document.querySelectorAll(".diff[data-path]").forEach((diff) => {
      const lang = languageOf(/** @type {HTMLElement} */ (diff).dataset.path || "");
      if (!lang) return;
      diff.querySelectorAll("table").forEach((table) => {
        try {
          highlightTable(table, lang);
        } catch {
          // Leave the block plain.
        }
      });
    });
  }

  // ---- Line comments ------------------------------------------------------
  // Comments anchor to new-side lines, as in VS Code's diff editor: the right
  // half of a split table, the added and context rows of a unified one.

  /** @param {Element} table */
  const isSplit = (table) => table.classList.contains("split");

  /** @param {HTMLTableRowElement} tr */
  const isCodeRow = (tr) => !tr.matches(".ccomment, .cform, .gap");

  /** The elements carrying a commentable line, in order. @param {Element} table */
  function commentEls(table) {
    const rows = Array.from(/** @type {HTMLTableElement} */ (table).rows).filter(isCodeRow);
    const els = isSplit(table)
      ? rows.map((tr) => tr.cells[3])
      : rows.filter((tr) => !tr.classList.contains("del"));
    return /** @type {HTMLElement[]} */ (els.filter((el) => el && el.matches("[data-line]")));
  }

  /** @param {Element} table @param {number} start @param {number} end */
  function lineEls(table, start, end) {
    return commentEls(table).filter((el) => {
      const n = Number(el.dataset.line);
      return n >= start && n <= end;
    });
  }

  /** The commentable line element under the pointer. @param {HTMLElement} target */
  function commentTarget(target) {
    const td = /** @type {HTMLTableCellElement | null} */ (target.closest("td"));
    const tr = /** @type {HTMLTableRowElement | null} */ (td?.parentElement ?? null);
    const table = td?.closest("table");
    if (!td || !tr || !table || !table.closest(".diff") || !isCodeRow(tr)) return null;
    if (isSplit(table)) {
      const right = td.cellIndex >= 2 ? tr.cells[3] : undefined;
      return right && right.matches("[data-line]") ? right : null;
    }
    return tr.matches("[data-line]:not(.del)") ? tr : null;
  }

  /** A row under a line: in a split table it spans the right half only. @param {Element} table @param {string} className */
  function sideRow(table, className) {
    const tr = document.createElement("tr");
    tr.className = className;
    if (isSplit(table)) {
      const pad = document.createElement("td");
      pad.colSpan = 2;
      pad.className = "cpad";
      tr.appendChild(pad);
    }
    const cell = document.createElement("td");
    cell.colSpan = isSplit(table) ? 2 : 3;
    tr.appendChild(cell);
    return { tr, cell };
  }

  /** @param {number} start @param {number} end */
  const rangeLabel = (start, end) => (start === end ? "Line " + start : "Lines " + start + "–" + end);

  const plus = document.createElement("button");
  plus.type = "button";
  plus.className = "addcomment";
  plus.textContent = "+";
  plus.title = "Comment on this line — drag over lines, or select them first, for a range";
  /** @type {HTMLElement | null} */
  let hovered = null;
  /** @type {{ table: Element, anchor: number, line: number } | null} */
  let drag = null;

  function clearPicked() {
    document.querySelectorAll(".picked").forEach((el) => el.classList.remove("picked"));
  }

  /** @param {Element} table @param {number} start @param {number} end */
  function pick(table, start, end) {
    clearPicked();
    const els = lineEls(table, start, end);
    els.forEach((el) => el.classList.add("picked"));
    return els;
  }

  document.addEventListener("mouseover", (event) => {
    const lineEl = commentTarget(/** @type {HTMLElement} */ (event.target));
    if (!lineEl) return;
    const table = /** @type {Element} */ (lineEl.closest("table"));
    if (drag) {
      if (table !== drag.table) return;
      drag.line = Number(lineEl.dataset.line);
      pick(table, Math.min(drag.anchor, drag.line), Math.max(drag.anchor, drag.line));
    }
    const cell = lineEl.tagName === "TR" ? lineEl.querySelector("td.no") : lineEl.previousElementSibling;
    if (!cell) return;
    hovered = lineEl;
    if (plus.parentElement !== cell) cell.appendChild(plus);
  });

  const formBox = document.createElement("div");
  formBox.className = "cbox";
  formBox.innerHTML =
    '<div class="crange"></div><textarea placeholder="Comment — Ctrl+Enter to add, Esc to cancel"></textarea>' +
    '<div class="cactions"><button type="button" class="secondary" data-act="cancel">Cancel</button><button type="button" data-act="add">Add comment</button></div>';
  const textarea = /** @type {HTMLTextAreaElement} */ (formBox.querySelector("textarea"));
  const label = /** @type {HTMLElement} */ (formBox.querySelector(".crange"));
  /** @type {{ table: Element, row: HTMLElement, anchor: number, start: number, end: number } | null} */
  let form = null;

  /** @param {Element} table @param {number} anchor @param {number} line */
  function openForm(table, anchor, line) {
    const start = Math.min(anchor, line);
    const end = Math.max(anchor, line);
    const els = pick(table, start, end);
    if (!els.length) return;
    if (form && form.table !== table) textarea.value = "";
    form?.row.remove();
    const { tr, cell } = sideRow(table, "cform");
    cell.appendChild(formBox);
    /** @type {HTMLElement} */ (els[els.length - 1].closest("tr")).after(tr);
    label.textContent = rangeLabel(start, end);
    form = { table, row: tr, anchor, start, end };
    textarea.focus();
  }

  function closeForm() {
    form?.row.remove();
    clearPicked();
    textarea.value = "";
    form = null;
  }

  function submit() {
    const text = textarea.value.trim();
    const diff = /** @type {HTMLElement | null} */ (form?.table.closest(".diff"));
    if (!form || !text || !diff) return;
    vscode.postMessage({
      type: "comment",
      base: diff.hasAttribute("data-base"),
      sha: diff.dataset.sha,
      path: diff.dataset.path,
      startLine: form.start,
      endLine: form.end,
      text,
    });
    closeForm();
  }

  /** The lines a text selection covers in the table, when it spans several and includes the line. @param {Element} table @param {number} line */
  function selectedRange(table, line) {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed) return undefined;
    const lines = commentEls(table)
      .filter((el) => selection.containsNode(el, true))
      .map((el) => Number(el.dataset.line));
    if (lines.length < 2) return undefined;
    const start = Math.min(...lines);
    const end = Math.max(...lines);
    return line >= start && line <= end ? { start, end } : undefined;
  }

  plus.addEventListener("mousedown", (event) => {
    if (event.button !== 0 || !hovered) return;
    event.preventDefault();
    event.stopPropagation();
    const table = /** @type {Element} */ (hovered.closest("table"));
    const line = Number(hovered.dataset.line);
    if (event.shiftKey && form && form.table === table) {
      openForm(table, form.anchor, line);
      return;
    }
    const selected = selectedRange(table, line);
    if (selected) {
      window.getSelection()?.removeAllRanges();
      openForm(table, selected.start, selected.end);
      return;
    }
    drag = { table, anchor: line, line };
    pick(table, line, line);
  });
  document.addEventListener("mouseup", () => {
    if (!drag) return;
    const { table, anchor, line } = drag;
    drag = null;
    openForm(table, anchor, line);
  });
  // The press already acted; keep the click from opening the diff.
  plus.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
  });
  formBox.addEventListener("click", (event) => {
    event.stopPropagation();
    const act = /** @type {HTMLElement} */ (event.target).closest("button")?.dataset.act;
    if (act === "cancel") closeForm();
    else if (act === "add") submit();
  });
  textarea.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      closeForm();
    } else if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      submit();
    }
  });

  /** @param {{ sha: string | null, path: string, startLine: number, endLine: number, text: string }[]} comments */
  function showComments(comments) {
    document.querySelectorAll("tr.ccomment").forEach((r) => r.remove());
    document.querySelectorAll(".diff[data-path]").forEach((d) => {
      const diff = /** @type {HTMLElement} */ (d);
      const base = diff.hasAttribute("data-base");
      const mine = comments.filter(
        (c) => c.path === diff.dataset.path && (base ? c.sha === null : c.sha === diff.dataset.sha),
      );
      diff.querySelectorAll("table").forEach((table) => {
        for (const c of mine) {
          const els = lineEls(table, c.startLine, c.endLine);
          if (!els.length) continue;
          let anchor = /** @type {Element} */ (els[els.length - 1].closest("tr"));
          while (anchor.nextElementSibling?.classList.contains("ccomment")) {
            anchor = anchor.nextElementSibling;
          }
          const { tr, cell } = sideRow(table, "ccomment");
          tr.dataset.line = String(c.startLine);
          tr.title = "Open in the diff to edit or delete";
          const card = document.createElement("div");
          card.className = "ccard";
          const head = document.createElement("div");
          head.className = "chead";
          head.textContent = rangeLabel(c.startLine, c.endLine);
          const body = document.createElement("div");
          body.className = "ctext";
          body.textContent = c.text;
          card.append(head, body);
          cell.appendChild(card);
          anchor.after(tr);
        }
      });
    });
  }

  /** @type {string[]} */
  let tokenVars = [];
  window.addEventListener("message", (event) => {
    if (event.data.type === "comments") {
      showComments(event.data.comments);
    } else if (event.data.type === "tokenColors") {
      // Inline on body, so they win over the theme-kind palettes in story.css.
      tokenVars.forEach((name) => document.body.style.removeProperty(name));
      tokenVars = Object.keys(event.data.vars);
      for (const [name, value] of Object.entries(event.data.vars)) {
        document.body.style.setProperty(name, /** @type {string} */ (value));
      }
    }
  });
  vscode.postMessage({ type: "ready" });

  const mermaid = /** @type {any} */ (window).mermaid;
  if (mermaid) {
    const dark = document.body.classList.contains("vscode-dark") || document.body.classList.contains("vscode-high-contrast");
    mermaid.initialize({ startOnLoad: false, securityLevel: "strict", theme: dark ? "dark" : "default" });
    mermaid.run({ querySelector: "pre.mermaid" });
  }
})();
