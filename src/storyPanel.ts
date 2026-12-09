import { randomBytes } from "node:crypto";
import * as vscode from "vscode";
import type { FileLines } from "./core/marks";
import type { NewCommentInput } from "./core/store";
import type { ReviewComment } from "./core/types";
import { excerptLines, storyBody } from "./core/storyHtml";
import {
  placeComments,
  stopLines,
  stopState,
  stopViews,
  supportFiles,
  type CommentTarget,
  type StopView,
} from "./core/storyModel";
import { tokenColorVars } from "./core/tokenColors";
import { commitShaOf, fileAtRevision } from "./cursor";
import type { GuideState } from "./guideView";

/** What the page's script posts. */
type PageMessage =
  | { type: "markStop"; stop: number; on: boolean }
  | { type: "open"; sha: string; path: string; line: number }
  | { type: "openBase"; path: string; line: number }
  | { type: "ready" }
  | {
      type: "comment";
      /** True on a "before" excerpt at the base; sha is then absent. */
      base: boolean;
      sha?: string;
      path: string;
      startLine: number;
      endLine: number;
      text: string;
    };

export interface StoryActions {
  /** Marks or unmarks the given lines of each file. */
  mark(changes: { file: FileLines; keys: string[]; on: boolean }[]): Promise<void>;
  /** Opens a guide commit's file diff at a line of its version. */
  open(sha: string, path: string, line: number): Promise<void>;
  /** Opens a file at the guide's base at a line. */
  openBase(path: string, line: number): Promise<void>;
  /** Adds a comment to the active review. */
  comment(input: NewCommentInput): Promise<void>;
}

/** The active review's comments, which the page shows under the lines they're on. */
export interface StoryReviews {
  comments(): readonly ReviewComment[];
  readonly onDidChange: vscode.Event<void>;
}

/** The guide's story as a webview page; one panel, re-rendered when the guide changes and updated in place when marks change. */
export class StoryPanel {
  private static current: StoryPanel | undefined;
  private stops: StopView[] = [];
  /** The guide base's full sha, resolved at each render. */
  private baseRevision: string | undefined;
  private readonly disposables: vscode.Disposable[] = [];

  static show(
    state: GuideState,
    cwd: string,
    extensionUri: vscode.Uri,
    actions: StoryActions,
    reviews: StoryReviews,
  ): void {
    if (StoryPanel.current) {
      StoryPanel.current.panel.reveal();
      return;
    }
    StoryPanel.current = new StoryPanel(
      state,
      cwd,
      extensionUri,
      actions,
      reviews,
    );
  }

  private readonly panel: vscode.WebviewPanel;

  private constructor(
    private readonly state: GuideState,
    private readonly cwd: string,
    private readonly extensionUri: vscode.Uri,
    private readonly actions: StoryActions,
    private readonly reviews: StoryReviews,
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
      reviews.onDidChange(() => this.postComments()),
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (
          event.affectsConfiguration("editor.tokenColorCustomizations") ||
          event.affectsConfiguration("workbench.colorTheme")
        ) {
          this.postTokenColors();
        }
      }),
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

  /** Every code block of the page with the revision its lines are on. */
  private targets(): CommentTarget[] {
    const snapshot = this.state.snapshot;
    const story = snapshot?.guide.story;
    if (!snapshot || !story) {
      return [];
    }
    const refs = this.stops.flatMap((s) =>
      s.refs.map((v) => ({
        sha: v.commit.sha,
        path: v.path,
        revision: snapshot.current.get(v.commit) ?? v.commit.sha,
      })),
    );
    const base = this.baseRevision;
    const before = base
      ? story.before.flatMap((b) =>
          b.path ? [{ sha: undefined, path: b.path, revision: base }] : [],
        )
      : [];
    return [...refs, ...before];
  }

  private postComments(): void {
    void this.panel.webview.postMessage({
      type: "comments",
      comments: placeComments(this.targets(), this.reviews.comments()),
    });
  }

  /** The user's token color customizations, as the page's color variables. */
  private postTokenColors(): void {
    void this.panel.webview.postMessage({
      type: "tokenColors",
      vars: tokenColorVars(
        vscode.workspace.getConfiguration("editor").get("tokenColorCustomizations"),
        vscode.workspace.getConfiguration("workbench").get<string>("colorTheme"),
      ),
    });
  }

  /** The full sha a block's lines are on: the base, or a guide commit's current sha. */
  private revisionOf(message: { base: boolean; sha?: string }): string | undefined {
    const snapshot = this.state.snapshot;
    if (message.base) {
      return this.baseRevision;
    }
    const commit = snapshot?.guide.commits.find((c) => c.sha === message.sha);
    return commit && (snapshot?.current.get(commit) ?? commit.sha);
  }

  private async receive(message: PageMessage): Promise<void> {
    if (message.type === "ready") {
      this.postComments();
      this.postTokenColors();
    } else if (message.type === "comment") {
      const revision = this.revisionOf(message);
      if (!revision) {
        void vscode.window.showWarningMessage(
          "Reviews: couldn't find the revision of these lines; comment not added.",
        );
        return;
      }
      await this.actions.comment({
        path: message.path,
        startLine: message.startLine,
        endLine: message.endLine,
        shortSha: revision.slice(0, 7),
        text: message.text,
      });
    } else if (message.type === "markStop") {
      const stop = this.stops[message.stop];
      if (stop) {
        await this.actions.mark(
          stopLines(stop.refs).map((g) => ({ ...g, on: message.on })),
        );
      }
    } else if (message.type === "open") {
      await this.actions.open(message.sha, message.path, message.line);
    } else if (message.type === "openBase") {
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
    this.baseRevision = guide ? commitShaOf(this.cwd, guide.base) : undefined;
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
    const highlight = `<script nonce="${nonce}" src="${media("dist", "media", "highlight.min.js")}"></script>`;
    webview.html = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; img-src ${webview.cspSource} data:; font-src ${webview.cspSource}; script-src 'nonce-${nonce}';"><link rel="stylesheet" href="${media("media", "story.css")}"></head><body>${body}${mermaid}${highlight}<script nonce="${nonce}" src="${media("media", "story.js")}"></script></body></html>`;
  }
}
