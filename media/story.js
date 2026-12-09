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

  const mermaid = /** @type {any} */ (window).mermaid;
  if (mermaid) {
    const dark = document.body.classList.contains("vscode-dark") || document.body.classList.contains("vscode-high-contrast");
    mermaid.initialize({ startOnLoad: false, securityLevel: "strict", theme: dark ? "dark" : "default" });
    mermaid.run({ querySelector: "pre.mermaid" });
  }
})();
