import * as vscode from "vscode";
import { seenLines } from "./core/marks";
import { guideFileAt, guideFileBefore, type GuideState } from "./guideView";

/** Marks the reviewed changed lines of guide files shown in editors: added lines on a commit's side, deleted lines on its parent's. */
export class SeenLineDecorations {
  private readonly type: vscode.TextEditorDecorationType;

  constructor(
    private readonly state: GuideState,
    private readonly workspaceRoot: string,
    extensionUri: vscode.Uri,
  ) {
    this.type = vscode.window.createTextEditorDecorationType({
      gutterIconPath: vscode.Uri.joinPath(extensionUri, "media", "seen-line.svg"),
      gutterIconSize: "contain",
      overviewRulerColor: new vscode.ThemeColor("charts.green"),
      overviewRulerLane: vscode.OverviewRulerLane.Left,
    });
  }

  dispose(): void {
    this.type.dispose();
  }

  update(): void {
    for (const editor of vscode.window.visibleTextEditors) {
      editor.setDecorations(this.type, this.rangesFor(editor.document.uri));
    }
  }

  private rangesFor(uri: vscode.Uri): vscode.Range[] {
    const snapshot = this.state.snapshot;
    if (!snapshot) {
      return [];
    }
    const after = guideFileAt(snapshot, uri, this.workspaceRoot);
    const before = after
      ? undefined
      : guideFileBefore(this.state, uri, this.workspaceRoot);
    const found = after ?? before;
    if (!found || this.state.reviewState(found.sha) !== "unreviewed") {
      return [];
    }
    return seenLines(
      this.state.marks(),
      this.state.linesOf(found.commit, found.file),
      after ? "+" : "-",
    ).map((line) => new vscode.Range(line - 1, 0, line - 1, 0));
  }
}
