import { randomBytes } from "node:crypto";
import * as vscode from "vscode";
import type { FileLines } from "./core/marks";
import { excerptLines, storyBody } from "./core/storyHtml";
import {
  stopLines,
  stopState,
  stopViews,
  supportFiles,
  type StopView,
} from "./core/storyModel";
import { fileAtRevision } from "./cursor";
import type { GuideState } from "./guideView";

/** What the page's script posts. */
type PageMessage =
  | { type: "markStop"; stop: number; on: boolean }
  | { type: "open"; sha: string; path: string; line: number }
  | { type: "openBase"; path: string; line: number };

export interface StoryActions {
  /** Marks or unmarks the given lines of each file. */
  mark(changes: { file: FileLines; keys: string[]; on: boolean }[]): Promise<void>;
  /** Opens a guide commit's file diff at a line of its version. */
  open(sha: string, path: string, line: number): Promise<void>;
  /** Opens a file at the guide's base at a line. */
  openBase(path: string, line: number): Promise<void>;
}

/** The guide's story as a webview page; one panel, re-rendered when the guide changes and updated in place when marks change. */
export class StoryPanel {
  private static current: StoryPanel | undefined;
  private stops: StopView[] = [];
  private readonly disposables: vscode.Disposable[] = [];

  static show(
    state: GuideState,
    cwd: string,
    extensionUri: vscode.Uri,
    actions: StoryActions,
  ): void {
    if (StoryPanel.current) {
      StoryPanel.current.panel.reveal();
      return;
    }
    StoryPanel.current = new StoryPanel(state, cwd, extensionUri, actions);
  }

  private readonly panel: vscode.WebviewPanel;

  private constructor(
    private readonly state: GuideState,
    private readonly cwd: string,
    private readonly extensionUri: vscode.Uri,
    private readonly actions: StoryActions,
  ) {
    this.panel = vscode.window.createWebviewPanel(
      "vscode-reviews.story",
      "Story",
      vscode.ViewColumn.Active,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [
          vscode.Uri.joinPath(extensionUri, "media"),
          vscode.Uri.joinPath(extensionUri, "dist", "media"),
        ],
      },
    );
    this.disposables.push(
      this.panel.onDidDispose(() => this.dispose()),
      this.panel.webview.onDidReceiveMessage((m: PageMessage) =>
        this.receive(m),
      ),
      state.onDidChange(() => this.render()),
      state.onDidChangeMarks(() => this.postMarks()),
    );
    this.render();
  }

  private dispose(): void {
    StoryPanel.current = undefined;
    this.disposables.forEach((d) => d.dispose());
  }

  private states() {
    const marks = this.state.marks();
    return this.stops.map((s) => stopState(marks, stopLines(s.refs)));
  }

  private postMarks(): void {
    void this.panel.webview.postMessage({ type: "marks", states: this.states() });
  }

  private async receive(message: PageMessage): Promise<void> {
    if (message.type === "markStop") {
      const stop = this.stops[message.stop];
      if (stop) {
        await this.actions.mark(
          stopLines(stop.refs).map((g) => ({ ...g, on: message.on })),
        );
      }
    } else if (message.type === "open") {
      await this.actions.open(message.sha, message.path, message.line);
    } else {
      await this.actions.openBase(message.path, message.line);
    }
  }

  private render(): void {
    const snapshot = this.state.snapshot;
    const guide = snapshot?.guide;
    const webview = this.panel.webview;
    const nonce = randomBytes(16).toString("base64");
    const media = (...path: string[]) =>
      webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, ...path));
    let body: string;
    if (!guide?.story) {
      this.stops = [];
      body = "<main><p>This guide has no story.</p></main>";
    } else {
      this.stops = stopViews(guide, this.state.diffOf);
      const last = guide.commits[guide.commits.length - 1];
      const head = last ? (snapshot?.current.get(last) ?? last.sha) : guide.base;
      body = storyBody({
        guide,
        stops: this.stops,
        support: supportFiles(
          guide,
          this.stops.flatMap((s) => s.refs),
        ),
        excerpt: (item) => {
          const text = item.path
            ? fileAtRevision(this.cwd, guide.base, item.path)
            : undefined;
          return text === undefined
            ? undefined
            : excerptLines(text, item.line, item.endLine);
        },
        head: head.slice(0, 7),
        stopStates: this.states(),
      });
    }
    this.panel.title = guide?.story?.title ?? "Story";
    const mermaid = guide?.story?.map
      ? `<script nonce="${nonce}" src="${media("dist", "media", "mermaid.min.js")}"></script>`
      : "";
    webview.html = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; img-src ${webview.cspSource} data:; font-src ${webview.cspSource}; script-src 'nonce-${nonce}';"><link rel="stylesheet" href="${media("media", "story.css")}"></head><body>${body}${mermaid}<script nonce="${nonce}" src="${media("media", "story.js")}"></script></body></html>`;
  }
}
