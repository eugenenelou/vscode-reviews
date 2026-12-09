import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as vscode from "vscode";
import {
  commitProgress,
  commitReviewState,
  groupFiles,
  keepFiles,
  latestGuideFor,
  matchGuideCommits,
  noteKey,
  parseGuide,
  type CommitReviewState,
  type GuideEntry,
  type Grouping,
  type Guide,
  type GuideCommit,
  type GuideFile,
  type GuideNote,
  type Tier,
} from "./core/guide";
import { wrapText } from "./core/format";
import { parseLocation } from "./core/location";
import { fileProgress, type FileLines, type FileState } from "./core/marks";
import { diffCache } from "./core/patch";
import type { NewCommentInput } from "./core/store";
import { commitFileLines, type DiffOf } from "./core/storyModel";
import {
  branchHistory,
  commitDiff,
  currentBranch,
  cursorSha,
} from "./cursor";
import { commitDiffSides, diffTitle } from "./diff";
import { isDiffOriginalSide } from "./reviews";

const MARKS_KEY = "vscode-reviews.guide.checked";
const PROMOTED_KEY = "vscode-reviews.guide.promoted";
const DECORATION_SCHEME = "vscode-reviews-guide";
const FILE_DECORATION_SCHEME = "vscode-reviews-guide-file";

export interface GuideSnapshot {
  guide: Guide;
  /** Each guide commit's sha on the branch now; undefined when stale. */
  current: Map<GuideCommit, string | undefined>;
  orderedShas: string[];
  cursor: string | undefined;
}

type GuideLoad =
  | { kind: "message"; text: string; detail?: string }
  | { kind: "ok"; snapshot: GuideSnapshot; invalid: string[] };

/** Loads the current branch's newest guide and owns the per-workspace review marks and promoted notes. */
export class GuideState {
  private load: GuideLoad = { kind: "message", text: "Loading…" };
  private loadSignature = "";
  private readonly emitter = new vscode.EventEmitter<void>();
  readonly onDidChange = this.emitter.event;
  private readonly marksEmitter = new vscode.EventEmitter<void>();
  readonly onDidChangeMarks = this.marksEmitter.event;
  private readonly diffs = diffCache((sha) => commitDiff(this.cwd, sha));

  /** A guide commit's diff, read at its sha on the branch now. */
  readonly diffOf: DiffOf = (commit) =>
    this.diffs(this.snapshot?.current.get(commit) ?? commit.sha);

  constructor(
    readonly guidesDir: string,
    private readonly cwd: string,
    private readonly memento: vscode.Memento,
  ) {
    mkdirSync(guidesDir, { recursive: true });
  }

  get current(): GuideLoad {
    return this.load;
  }

  get snapshot(): GuideSnapshot | undefined {
    return this.load.kind === "ok" ? this.load.snapshot : undefined;
  }

  /**
   * Re-reads the guide, notifying only when it changed: activation and the view
   * becoming visible both reload at startup, and a redundant tree refresh landing
   * while VS Code fetches the expanded commit's groups leaves them stale.
   */
  reload(): void {
    const load = this.compute();
    const signature = JSON.stringify(
      load.kind === "ok"
        ? {
            ...load,
            snapshot: {
              ...load.snapshot,
              current: [...load.snapshot.current.values()],
            },
          }
        : load,
    );
    if (signature === this.loadSignature) {
      return;
    }
    this.load = load;
    this.loadSignature = signature;
    this.emitter.fire();
  }

  private compute(): GuideLoad {
    let branch: string | undefined;
    try {
      branch = currentBranch(this.cwd);
    } catch {
      return { kind: "message", text: "Not a git repository" };
    }
    if (!branch) {
      return { kind: "message", text: "HEAD is detached" };
    }
    const guides: Guide[] = [];
    const invalid: string[] = [];
    const names = existsSync(this.guidesDir)
      ? readdirSync(this.guidesDir).filter((n) => n.endsWith(".json"))
      : [];
    for (const name of names) {
      try {
        const json: unknown = JSON.parse(
          readFileSync(join(this.guidesDir, name), "utf8"),
        );
        guides.push(parseGuide(name.replace(/\.json$/, ""), json));
      } catch (error) {
        invalid.push(
          `${name} — ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    const guide = latestGuideFor(guides, branch);
    if (!guide) {
      return {
        kind: "message",
        text: `No guide for ${branch}`,
        detail: invalid.length
          ? `invalid guide files: ${invalid.join("; ")}`
          : "run /prepare-review",
      };
    }
    try {
      const history = branchHistory(this.cwd, guide.base);
      return {
        kind: "ok",
        invalid,
        snapshot: {
          guide,
          current: matchGuideCommits(guide.commits, history),
          orderedShas: history.map((c) => c.sha),
          cursor: cursorSha(this.cwd, branch),
        },
      };
    } catch (error) {
      return {
        kind: "message",
        text: "Could not read the branch history",
        detail: error instanceof Error ? error.message : String(error),
      };
    }
  }

  reviewState(sha: string): CommitReviewState {
    const snapshot = this.snapshot;
    return snapshot
      ? commitReviewState(sha, snapshot.orderedShas, snapshot.cursor)
      : "unreviewed";
  }

  linesOf(commit: GuideCommit, file: Pick<GuideFile, "path">): FileLines {
    return commitFileLines(commit, file.path, this.diffOf(commit));
  }

  marks(): Set<string> {
    return new Set(this.memento.get<string[]>(MARKS_KEY, []));
  }

  async setMarks(marks: ReadonlySet<string>): Promise<void> {
    await this.memento.update(MARKS_KEY, [...marks]);
    this.marksEmitter.fire();
  }

  isPromoted(key: string): boolean {
    return this.memento.get<string[]>(PROMOTED_KEY, []).includes(key);
  }

  async markPromoted(key: string): Promise<void> {
    await this.memento.update(PROMOTED_KEY, [
      ...this.memento.get<string[]>(PROMOTED_KEY, []),
      key,
    ]);
  }
}

/** The guide file a document shows: that file at a guide commit's revision, never a diff's original side. */
export function guideFileAt(
  snapshot: GuideSnapshot,
  uri: vscode.Uri,
  workspaceRoot: string,
): GuideFileNode | undefined {
  if (
    (uri.scheme !== "git" && uri.scheme !== "gitlens") ||
    isDiffOriginalSide(uri)
  ) {
    return undefined;
  }
  const { relPath, shortSha } = parseLocation(uri.toString(), workspaceRoot);
  if (!shortSha) {
    return undefined;
  }
  for (const commit of snapshot.guide.commits) {
    const sha = snapshot.current.get(commit);
    const file = commit.files.find((f) => f.path === relPath);
    if (sha?.startsWith(shortSha) && file) {
      return { kind: "file", commit, sha, file };
    }
  }
  return undefined;
}

/** The guide file a diff's original side shows: that file at a guide commit's parent. */
export function guideFileBefore(
  state: GuideState,
  uri: vscode.Uri,
  workspaceRoot: string,
): GuideFileNode | undefined {
  const snapshot = state.snapshot;
  if (
    !snapshot ||
    (uri.scheme !== "git" && uri.scheme !== "gitlens") ||
    !isDiffOriginalSide(uri)
  ) {
    return undefined;
  }
  const { relPath, shortSha } = parseLocation(uri.toString(), workspaceRoot);
  if (!shortSha) {
    return undefined;
  }
  for (const commit of snapshot.guide.commits) {
    const sha = snapshot.current.get(commit);
    const diff = state.diffOf(commit);
    const fileDiff = diff?.files.get(relPath);
    if (
      !sha ||
      !diff?.parents[0]?.startsWith(shortSha) ||
      fileDiff?.oldPath !== relPath
    ) {
      continue;
    }
    const file = commit.files.find((f) => diff.files.get(f.path) === fileDiff);
    if (file) {
      return { kind: "file", commit, sha, file };
    }
  }
  return undefined;
}

export interface GuideFileNode {
  kind: "file";
  commit: GuideCommit;
  sha: string;
  file: GuideFile;
}

export type GuideTreeNode =
  | { kind: "message"; text: string; detail?: string }
  | { kind: "commit"; commit: GuideCommit; sha: string | undefined }
  | {
      kind: "group";
      commit: GuideCommit;
      sha: string;
      group: Extract<GuideEntry, { kind: "group" }>;
    }
  | GuideFileNode
  /** One wrapped line of a file's reason, shown as a sibling row under it so it can't be collapsed. */
  | { kind: "reason"; text: string; of: GuideFileNode };

const TIER_STYLE: Record<Tier, { label: string; icon: string; color: string }> =
  {
    critical: { label: "Critical", icon: "circle-filled", color: "charts.red" },
    review: { label: "Review", icon: "circle-filled", color: "charts.yellow" },
    skim: { label: "Skim", icon: "circle-filled", color: "disabledForeground" },
    skip: { label: "Skip", icon: "circle-slash", color: "disabledForeground" },
  };

export function guideGrouping(): Grouping {
  return vscode.workspace
    .getConfiguration("vscode-reviews")
    .get<Grouping>("guideGrouping", "tierThenTopic");
}

export function guideNotesInline(): boolean {
  return vscode.workspace
    .getConfiguration("vscode-reviews")
    .get<boolean>("guideNotesInline", true);
}

export function guideHideReviewedFiles(): boolean {
  return vscode.workspace
    .getConfiguration("vscode-reviews")
    .get<boolean>("guideHideReviewedFiles", false);
}

/** Whether the file's reason shows as rows under it rather than after its path. */
function reasonOnSecondLine(file: GuideFile): boolean {
  return (
    file.reason !== "" &&
    vscode.workspace
      .getConfiguration("vscode-reviews")
      .get<string>("guideFileReason", "secondLine") === "secondLine"
  );
}

function reasonWrapWidth(): number {
  return vscode.workspace
    .getConfiguration("vscode-reviews")
    .get<number>("guideFileReasonWrap", 50);
}

function groupItem(
  group: Extract<GuideEntry, { kind: "group" }>,
): vscode.TreeItem {
  const allSkipped = group.files.every((f) => f.tier === "skip");
  const item = new vscode.TreeItem(
    group.dimension === "tier"
      ? TIER_STYLE[group.key as Tier].label
      : group.key || "Other",
    allSkipped
      ? vscode.TreeItemCollapsibleState.Collapsed
      : vscode.TreeItemCollapsibleState.Expanded,
  );
  const count = group.files.length;
  const files = `${count} file${count === 1 ? "" : "s"}`;
  item.description = group.description || files;
  item.tooltip = group.description ? `${group.description} · ${files}` : files;
  if (group.dimension === "tier") {
    const style = TIER_STYLE[group.key as Tier];
    item.iconPath = new vscode.ThemeIcon(
      style.icon,
      new vscode.ThemeColor(style.color),
    );
  } else {
    item.iconPath = new vscode.ThemeIcon("tag");
  }
  item.contextValue = "guideGroup";
  return item;
}

function commitDecorationUri(
  sha: string,
  state: CommitReviewState,
): vscode.Uri {
  return vscode.Uri.from({
    scheme: DECORATION_SCHEME,
    path: `/${sha}`,
    query: state,
  });
}

/** Its query carries the state, so a state change is a new URI and needs no change event. */
function fileDecorationUri(path: string, state: FileState): vscode.Uri {
  return vscode.Uri.from({
    scheme: FILE_DECORATION_SCHEME,
    path: `/${path}`,
    query: state,
  });
}

const FILE_BADGES: Record<FileState, vscode.FileDecoration> = {
  none: new vscode.FileDecoration("○", "not reviewed"),
  partial: new vscode.FileDecoration("◐", "partly reviewed"),
  full: new vscode.FileDecoration("✓", "reviewed"),
};

/** Dims reviewed commits, colors the cursor commit, badges files by review state; ThemeIcon colors can't reach the label. */
export const guideDecorations: vscode.FileDecorationProvider = {
  provideFileDecoration(uri) {
    if (uri.scheme === FILE_DECORATION_SCHEME) {
      return FILE_BADGES[uri.query as FileState];
    }
    if (uri.scheme !== DECORATION_SCHEME) {
      return undefined;
    }
    if (uri.query === "reviewed") {
      return new vscode.FileDecoration(
        undefined,
        "reviewed",
        new vscode.ThemeColor("disabledForeground"),
      );
    }
    if (uri.query === "cursor") {
      return new vscode.FileDecoration(
        "rv",
        "review cursor",
        new vscode.ThemeColor("charts.green"),
      );
    }
    return undefined;
  },
};

export class GuideTreeProvider implements vscode.TreeDataProvider<GuideTreeNode> {
  private readonly emitter = new vscode.EventEmitter<
    GuideTreeNode | undefined
  >();
  readonly onDidChangeTreeData = this.emitter.event;

  constructor(
    private readonly state: GuideState,
    private readonly rootUri: vscode.Uri,
  ) {
    state.onDidChange(() => this.refresh());
    state.onDidChangeMarks(() => this.refresh());
  }

  refresh(): void {
    this.emitter.fire(undefined);
  }

  /** A commit's entries as shown: without reviewed files when they're hidden — all of a reviewed commit's, or fully seen ones. */
  private visibleEntries(commit: GuideCommit, sha: string): GuideEntry[] {
    const entries = groupFiles(commit, guideGrouping());
    if (!guideHideReviewedFiles()) {
      return entries;
    }
    if (this.state.reviewState(sha) !== "unreviewed") {
      return [];
    }
    const marks = this.state.marks();
    return keepFiles(
      entries,
      (f) => fileProgress(marks, this.state.linesOf(commit, f)).state !== "full",
    );
  }

  private entryNodes(
    commit: GuideCommit,
    sha: string,
    entries: GuideEntry[],
  ): GuideTreeNode[] {
    const width = reasonWrapWidth();
    return entries.flatMap((entry): GuideTreeNode[] => {
      if (entry.kind === "group") {
        return [{ kind: "group", commit, sha, group: entry }];
      }
      const node: GuideFileNode = {
        kind: "file",
        commit,
        sha,
        file: entry.file,
      };
      if (!reasonOnSecondLine(entry.file)) {
        return [node];
      }
      return [
        node,
        ...wrapText(entry.file.reason, width).map(
          (text): GuideTreeNode => ({ kind: "reason", text, of: node }),
        ),
      ];
    });
  }

  getChildren(element?: GuideTreeNode): GuideTreeNode[] {
    if (!element) {
      const load = this.state.current;
      if (load.kind === "message") {
        return [load];
      }
      const { snapshot, invalid } = load;
      return [
        ...[...snapshot.guide.commits].reverse().map(
          (commit) =>
            ({
              kind: "commit",
              commit,
              sha: snapshot.current.get(commit),
            }) as const,
        ),
        ...invalid.map(
          (text) =>
            ({
              kind: "message",
              text: "Invalid guide file",
              detail: text,
            }) as const,
        ),
      ];
    }
    if (element.kind === "commit" && element.sha) {
      return this.entryNodes(
        element.commit,
        element.sha,
        this.visibleEntries(element.commit, element.sha),
      );
    }
    if (element.kind === "group") {
      return this.entryNodes(
        element.commit,
        element.sha,
        element.group.children,
      );
    }
    return [];
  }

  /** The first commit not yet reviewed, which opens expanded. */
  private nextToReview(): GuideCommit | undefined {
    const snapshot = this.state.snapshot;
    return snapshot?.guide.commits.find((c) => {
      const sha = snapshot.current.get(c);
      return sha && this.state.reviewState(sha) === "unreviewed";
    });
  }

  getTreeItem(element: GuideTreeNode): vscode.TreeItem {
    switch (element.kind) {
      case "message": {
        const item = new vscode.TreeItem(element.text);
        item.description = element.detail;
        item.tooltip = element.detail;
        return item;
      }
      case "commit":
        return this.commitItem(element.commit, element.sha);
      case "group":
        return groupItem(element.group);
      case "file":
        return this.fileItem(element.commit, element.sha, element.file);
      case "reason": {
        const item = new vscode.TreeItem("");
        item.description = element.text;
        item.iconPath = new vscode.ThemeIcon("blank");
        item.tooltip = element.of.file.reason;
        item.command = openFileCommand(element.of);
        return item;
      }
    }
  }

  private commitItem(
    commit: GuideCommit,
    sha: string | undefined,
  ): vscode.TreeItem {
    const item = new vscode.TreeItem(commit.subject);
    const tooltip = new vscode.MarkdownString(
      `**${commit.subject}**\n\n${commit.summary}`,
    );
    for (const flag of commit.flags) {
      tooltip.appendMarkdown(`\n\n⚑ ${flag}`);
    }
    item.tooltip = tooltip;
    const flags = commit.flags.length ? ` · ⚑ ${commit.flags.length}` : "";
    if (!sha) {
      item.description = "stale — re-run /prepare-review";
      item.iconPath = new vscode.ThemeIcon(
        "warning",
        new vscode.ThemeColor("list.warningForeground"),
      );
      item.contextValue = "guideCommitStale";
      return item;
    }
    const state = this.state.reviewState(sha);
    const short = sha.slice(0, 7);
    item.resourceUri = commitDecorationUri(sha, state);
    item.contextValue = "guideCommit";
    item.collapsibleState =
      guideHideReviewedFiles() && !this.visibleEntries(commit, sha).length
        ? vscode.TreeItemCollapsibleState.None
        : commit === this.nextToReview()
          ? vscode.TreeItemCollapsibleState.Expanded
          : vscode.TreeItemCollapsibleState.Collapsed;
    if (state === "unreviewed") {
      const { done, total } = commitProgress(
        commit,
        this.state.marks(),
        (f) => this.state.linesOf(commit, f),
      );
      item.description = `${short} · ${done}/${total}${flags}`;
      item.iconPath = new vscode.ThemeIcon("git-commit");
    } else if (state === "cursor") {
      item.description = `${short} · review cursor${flags}`;
      item.iconPath = new vscode.ThemeIcon(
        "bookmark",
        new vscode.ThemeColor("charts.green"),
      );
    } else {
      item.description = `${short} · reviewed${flags}`;
      item.iconPath = new vscode.ThemeIcon(
        "check",
        new vscode.ThemeColor("disabledForeground"),
      );
    }
    return item;
  }

  private fileItem(
    commit: GuideCommit,
    sha: string,
    file: GuideFile,
  ): vscode.TreeItem {
    const item = new vscode.TreeItem(file.path);
    item.resourceUri = vscode.Uri.joinPath(this.rootUri, file.path);
    item.iconPath = vscode.ThemeIcon.File;
    const notes = file.notes.length
      ? `${file.notes.length} note${file.notes.length === 1 ? "" : "s"}`
      : "";
    const secondLine = reasonOnSecondLine(file);
    const progress =
      this.state.reviewState(sha) === "unreviewed"
        ? fileProgress(this.state.marks(), this.state.linesOf(commit, file))
        : undefined;
    item.description = [
      commit.files[0] === file ? "★ start here" : "",
      progress?.state === "partial"
        ? `${progress.seen}/${progress.total} lines`
        : "",
      secondLine ? "" : file.reason,
      notes,
    ]
      .filter(Boolean)
      .join(" · ");
    item.tooltip = file.reason;
    item.contextValue = "guideFile";
    if (progress) {
      item.resourceUri = fileDecorationUri(file.path, progress.state);
      item.checkboxState =
        progress.state === "full"
          ? vscode.TreeItemCheckboxState.Checked
          : vscode.TreeItemCheckboxState.Unchecked;
    }
    item.command = openFileCommand({ kind: "file", commit, sha, file });
    return item;
  }
}

function openFileCommand(node: GuideFileNode): vscode.Command {
  return {
    command: "vscode-reviews.guide.openFile",
    title: "Open diff",
    arguments: [node],
  };
}

/** Opens one file's diff in the commit, cursor on a 1-indexed line of the commit's version. */
export async function openCommitDiff(
  root: vscode.WorkspaceFolder,
  sha: string,
  path: string,
  line: number,
): Promise<void> {
  const sides = await commitDiffSides(root, sha, path);
  if (!sides) {
    vscode.window.showErrorMessage(
      "Reviews: no Git repository for this workspace.",
    );
    return;
  }
  const at = Math.max(line - 1, 0);
  await vscode.commands.executeCommand(
    "vscode.diff",
    sides.left,
    sides.right,
    diffTitle(path, sha),
    {
      selection: new vscode.Range(at, 0, at, 0),
    },
  );
}

/** Opens one file's diff in the commit, on its first note's line. */
export async function openGuideFile(
  root: vscode.WorkspaceFolder,
  sha: string,
  file: GuideFile,
): Promise<void> {
  await openCommitDiff(root, sha, file.path, file.notes[0]?.startLine ?? 1);
}

/** Opens files of the commit as one multi-diff editor, in the given order. */
export async function openMultiDiff(
  root: vscode.WorkspaceFolder,
  sha: string,
  title: string,
  files: GuideFile[],
): Promise<void> {
  const resources: [vscode.Uri, vscode.Uri, vscode.Uri][] = [];
  for (const file of files) {
    const sides = await commitDiffSides(root, sha, file.path);
    if (sides) {
      resources.push([
        vscode.Uri.joinPath(root.uri, file.path),
        sides.left,
        sides.right,
      ]);
    }
  }
  await vscode.commands.executeCommand("vscode.changes", title, resources);
}

/** A read-only guide note; carries what promoting it to a review comment needs. */
export class GuideNoteComment implements vscode.Comment {
  readonly author: vscode.CommentAuthorInformation = { name: "Guide" };
  readonly mode = vscode.CommentMode.Preview;
  readonly contextValue = "guideNote";
  readonly body: vscode.MarkdownString;
  readonly timestamp: Date;

  constructor(
    readonly key: string,
    readonly input: NewCommentInput,
    guideCreatedAt: number,
  ) {
    this.body = new vscode.MarkdownString(input.text);
    this.timestamp = new Date(guideCreatedAt);
  }
}

/** Renders the guide's focus notes as read-only comment threads on the commit's version of each file. */
export class GuideNotes {
  readonly controller = vscode.comments.createCommentController(
    "vscode-reviews-guide",
    "Review guide",
  );
  private threads: vscode.CommentThread[] = [];
  private readonly renderedDocs = new Set<string>();

  constructor(
    private readonly state: GuideState,
    private readonly workspaceRoot: string,
  ) {}

  dispose(): void {
    this.controller.dispose();
  }

  rerender(): void {
    for (const thread of this.threads) {
      thread.dispose();
    }
    this.threads = [];
    this.renderedDocs.clear();
    for (const editor of vscode.window.visibleTextEditors) {
      this.renderDocument(editor.document);
    }
  }

  renderDocument(document: vscode.TextDocument): void {
    if (!guideNotesInline()) {
      return;
    }
    const snapshot = this.state.snapshot;
    const key = document.uri.toString();
    if (!snapshot || this.renderedDocs.has(key)) {
      return;
    }
    const found = guideFileAt(snapshot, document.uri, this.workspaceRoot);
    if (!found) {
      return;
    }
    this.renderedDocs.add(key);
    for (const note of found.file.notes) {
      this.renderNote(
        document.uri,
        found.commit,
        found.file,
        note,
        found.sha.slice(0, 7),
        snapshot.guide.createdAt,
      );
    }
  }

  private renderNote(
    uri: vscode.Uri,
    commit: GuideCommit,
    file: GuideFile,
    note: GuideNote,
    shortSha: string,
    guideCreatedAt: number,
  ): void {
    const key = noteKey(commit, file, note);
    if (this.state.isPromoted(key)) {
      return;
    }
    const thread = this.controller.createCommentThread(
      uri,
      new vscode.Range(note.startLine - 1, 0, note.endLine - 1, 0),
      [],
    );
    thread.canReply = false;
    thread.label = "Guide";
    thread.collapsibleState = vscode.CommentThreadCollapsibleState.Expanded;
    thread.comments = [
      new GuideNoteComment(
        key,
        {
          path: file.path,
          startLine: note.startLine,
          endLine: note.endLine,
          shortSha,
          text: note.text,
        },
        guideCreatedAt,
      ),
    ];
    this.threads.push(thread);
  }
}
