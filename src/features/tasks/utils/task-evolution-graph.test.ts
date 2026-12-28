import { describe, expect, it } from "vitest";
import {
  buildEvolutionGraph,
  buildEvolutionGraphRows,
  compactEvolutionRows,
  evolutionLaneLayout,
  evolutionPlaybackTopology,
  projectEvolutionGraph,
  EVOLUTION_ROW_HEIGHT,
} from "./task-evolution-graph";
import { graphFixture, graphCommand } from "../../../../test/fixtures/task-evolution";
import { canvasRowWindow, overviewLabels, overviewPointAt } from "./task-evolution-overview";

describe("evolution canvas reading levels", () => {
  it("picks the closest point on densely packed lanes and ignores empty space", () => {
    const records = buildEvolutionGraph(graphFixture())
      .nodes.slice()
      .reverse()
      .map((node) => ({ node }));
    records.forEach(({ node }, index) => {
      expect(overviewPointAt(records, 2, 18, (node.lane + 0.5) * 18 + 1, (index + 0.5) * 2 + 0.2, 16)).toBe(index);
    });
    expect(overviewPointAt(records, 2, 18, 200, 4, 16)).toBeUndefined();
    expect(overviewPointAt(records, 2, 18, 9, -50, 16)).toBeUndefined();
  });
  it("retains the selected milestone and separates overview links at every magnification", () => {
    const records = buildEvolutionGraph(graphFixture())
      .nodes.slice()
      .reverse()
      .map((node) => ({ node }));
    const picked = records.findIndex(({ node }) => node.event.id === "ra");
    for (const pitch of [2, 15, 28, 60]) {
      const labels = overviewLabels(records, pitch, 32, 64 + records.length * pitch, "ra", "b");
      expect(labels).toContain(picked);
      expect(labels.slice(1).every((index, n) => (index - labels[n]) * pitch >= 48)).toBe(true);
      if (pitch >= 48) expect(labels).toHaveLength(records.length);
    }
    expect(overviewLabels(records, 24, -3000, 640, null, null)).toEqual([]);
  });

  it("covers every visible row when panning through a large history, including both ends", () => {
    const count = 5000;
    for (const pitch of [44, 84, 136]) {
      for (const offset of [-32, 0, 5678, count * pitch - 801, count * pitch + 50]) {
        const { start, length } = canvasRowWindow(count, -offset, pitch, 801);
        expect(start).toBeGreaterThanOrEqual(0);
        expect(start + length).toBeLessThanOrEqual(count);
        expect(length).toBeLessThan(70);
        expect(start * pitch).toBeLessThanOrEqual(Math.max(offset, 0));
        expect((start + length) * pitch).toBeGreaterThanOrEqual(Math.min(offset + 801, count * pitch));
      }
    }
  });
});

describe("evolution graph topology", () => {
  it("fits ten tracks on a desktop and keeps the mainline fixed when browsing a narrow window", () => {
    const desktop = evolutionLaneLayout(915, 10, true);
    expect(desktop.panWidth).toBeUndefined();
    expect(desktop.laneWidth).toBeGreaterThanOrEqual(42);
    const narrow = evolutionLaneLayout(356, 10, true);
    expect(narrow.panWidth).toBe(narrow.laneWidth * 3);

    const graph = buildEvolutionGraph(graphFixture());
    const rows = buildEvolutionGraphRows(graph, true, new Set());
    const view = projectEvolutionGraph(graph, rows, 30, 60, 56, -12, 0, { left: 60, width: 120 });
    expect(view.x(0)).toBe(90);
    expect(view.outside(0)).toBe(0);
    expect(view.outside(1)).toBe(-1);
    expect(view.outside(2)).toBe(0);
    expect(view.paths.every((path) => path.edge.lane !== 1)).toBe(true);
    expect(view.paths.find((path) => path.edge.id === "branch:rb")?.d).toMatch(/^M90,/);
    expect(view.paths.find((path) => path.edge.kind === "main")?.d).toMatch(/^M90,/);
  });
  it("compresses ordinary labels in previews while retaining every hidden joint and exact merge source", () => {
    const state = graphCommand(graphFixture(), "last-note", {
      type: "record_progress",
      branchId: "a",
      note: "继续推进",
    });
    const topology = buildEvolutionGraph(state);
    const rows = compactEvolutionRows(buildEvolutionGraphRows(topology, false, new Set()));
    expect(rows.every((row) => row.type === "event")).toBe(true);
    const hidden = rows.flatMap((row) => (row.type === "event" ? (row.hiddenBefore ?? []) : []));
    expect(hidden).toEqual(expect.arrayContaining(["last-note", "main-note", "note-a"]));
    const projected = projectEvolutionGraph(topology, rows, 100);
    expect(projected.paths.filter((path) => path.edge.kind === "merge").map((path) => path.edge.from)).toEqual([
      "ra",
      "ra",
    ]);
    expect(projected.paths.some((path) => path.edge.from === "last-note" && path.continuation)).toBe(true);
  });
  it("plays only paths already reached without moving lanes or anticipating later withdrawals", () => {
    const state = graphFixture();
    const graph = buildEvolutionGraph(state);
    const at = (id: string) =>
      evolutionPlaybackTopology(graph, state.events.find((event) => event.id === id)!.revision, state.baselineStatus);
    expect(at("a").lanes).toBe(graph.lanes);
    expect(at("a").edges).toContainEqual(expect.objectContaining({ id: "head:a", kind: "fork", from: "a" }));
    expect(at("a").edges.some((edge) => edge.branchId === "b")).toBe(false);
    expect(at("rb").edges.some((edge) => edge.kind === "merge")).toBe(false);
    expect(at("m2").edges.find((edge) => edge.id === "merge:m2")).toMatchObject({ from: "ra", withdrawn: false });
    expect(at("m2").edges.some((edge) => edge.id === "head:b")).toBe(true);
    expect(at("pause-b").edges.some((edge) => edge.id === "head:b")).toBe(false);
    expect(at("c").edges.some((edge) => edge.id === "head:c")).toBe(true);
    expect(at("w2")).toBe(graph);
    expect(at("w2").edges.find((edge) => edge.id === "merge:m2")?.withdrawn).toBe(true);
  });

  it("removes the open mainline tip while a task was complete", () => {
    const stopped = graphCommand(graphFixture(), "stop-a", {
      type: "set_branch_status",
      branchId: "a",
      status: "ended",
      reason: "验证结束",
    });
    const completed = graphCommand(stopped, "finish", { type: "complete", note: "可以检索文档" });
    const state = graphCommand(completed, "again", { type: "reopen", reason: "改进检索速度" });
    const graph = buildEvolutionGraph(state);
    expect(
      evolutionPlaybackTopology(graph, completed.revision, state.baselineStatus).edges.some(
        (edge) => edge.id === "main:head",
      ),
    ).toBe(false);
    expect(graph.edges.find((edge) => edge.id === "main:head")?.from).toBe("again");
  });

  it("keeps main events on lane zero and parallel explorations on distinct lanes", () => {
    const graph = buildEvolutionGraph(graphFixture());
    expect(graph.nodes.filter((node) => node.main).every((node) => node.lane === 0)).toBe(true);
    expect(graph.lanes.get("a")).not.toBe(graph.lanes.get("b"));
    expect(graph.nodes.find((node) => node.event.id === "a")?.marker).toBe("fork");
    expect(graph.edges.find((edge) => edge.to === "ra")?.from).toBe("note-a");
  });

  it("merges from the exact result version twice without ending that branch", () => {
    const graph = buildEvolutionGraph(graphFixture());
    const merges = graph.edges.filter((edge) => edge.kind === "merge");
    expect(merges.map((edge) => [edge.from, edge.to])).toEqual([
      ["ra", "m1"],
      ["ra", "m2"],
    ]);
    expect(graph.edges.find((edge) => edge.id === "head:a")?.from).toBe("ra2");
    expect(graph.nodes.find((node) => node.event.id === "ra2")?.lane).toBe(graph.lanes.get("a"));
  });

  it("keeps pause and end nodes without inventing a merge, and reuses safe lanes", () => {
    const graph = buildEvolutionGraph(graphFixture());
    expect(graph.nodes.find((node) => node.event.id === "pause-b")?.marker).toBe("paused");
    expect(graph.nodes.find((node) => node.event.id === "end-c")?.marker).toBe("ended");
    expect(graph.edges.some((edge) => edge.kind === "merge" && ["b", "c"].includes(edge.branchId!))).toBe(false);
    expect(graph.edges.some((edge) => edge.id === "head:b" || edge.id === "head:c")).toBe(false);
    expect(graph.lanes.get("b")).toBe(graph.lanes.get("c"));
  });

  it("preserves the original merge after withdrawal and keeps the withdrawal on main", () => {
    const graph = buildEvolutionGraph(graphFixture());
    expect(graph.edges.find((edge) => edge.to === "m2" && edge.kind === "merge")).toMatchObject({
      from: "ra",
      withdrawn: true,
    });
    expect(graph.nodes.find((node) => node.event.id === "w2")).toMatchObject({ lane: 0, marker: "withdrawn" });
  });

  it("does not recycle an ended branch lane before a later adoption uses its result", () => {
    let state = graphFixture();
    state = graphCommand(state, "d", { type: "create_branch", title: "另一方案", question: "能否复用通道？" });
    state = graphCommand(state, "m-c", {
      type: "adopt_result",
      branchId: "c",
      resultId: "rc",
      pointIds: ["rc:0"],
      reason: "后续采纳",
      goal: state.goal,
    });
    const graph = buildEvolutionGraph(state);
    expect(graph.lanes.get("d")).not.toBe(graph.lanes.get("c"));
    const merge = graph.edges.find((edge) => edge.id === "merge:m-c");
    expect(merge).toMatchObject({ from: "rc", to: "m-c", lane: graph.lanes.get("c") });
  });

  it("reallocates overlapping lanes when an older paused branch is resumed", () => {
    let state = graphFixture();
    state = graphCommand(state, "resume-b", {
      type: "set_branch_status",
      branchId: "b",
      status: "exploring",
      reason: "继续验证",
    });
    const graph = buildEvolutionGraph(state);
    expect(graph.lanes.get("b")).not.toBe(graph.lanes.get("c"));
    expect(graph.edges.find((edge) => edge.id === "head:b")?.from).toBe("resume-b");
    expect(graph.edges.filter((edge) => edge.kind === "merge" && edge.branchId === "b")).toHaveLength(0);
    expect(graph.edges.find((edge) => edge.to === "resume-b")?.from).toBe("pause-b");
  });

  it("uses revision order for events with identical timestamps", () => {
    const state = graphFixture();
    state.events.reverse();
    const graph = buildEvolutionGraph(state);
    expect(graph.nodes.map((node) => node.event.revision)).toEqual([...graph.nodes.keys()]);
  });
});

describe("collapsed and paged graph projection", () => {
  it("uses separate tracks for overlapping adoptions while keeping each route inside the source lane", () => {
    const graph = buildEvolutionGraph(graphFixture());
    const rows = buildEvolutionGraphRows(graph, false, new Set());
    const view = projectEvolutionGraph(graph, rows, 30, 60);
    const paths = view.paths.filter(({ edge }) => edge.kind === "merge");
    const starts = paths.map(({ d }) => d.split("C").slice(0, 2).join("C"));
    expect(new Set(starts).size).toBe(2);
    expect(graph.nodes.find((node) => node.event.id === "ra")?.marker).toBe("result");
    expect(view.width).toBe(graph.laneCount * 60);
  });
  it("keeps an offscreen fork bend outside the visible page", () => {
    let state = graphCommand(graphFixture(), "new-branch", {
      type: "create_branch",
      title: "新方案",
      question: "是否适用？",
    });
    for (let index = 0; index < 10; index++)
      state = graphCommand(state, `main-${index}`, { type: "record_progress", note: "主线继续推进" });
    const graph = buildEvolutionGraph(state);
    const view = projectEvolutionGraph(graph, buildEvolutionGraphRows(graph, true, new Set()), 3);
    const fork = view.paths.find((path) => path.edge.id === "head:new-branch")!;
    expect(fork.continuation).toBe(true);
    const firstSegment = fork.d.split("C").slice(0, 2).join("C");
    const coords = firstSegment.match(/-?\d+(?:\.\d+)?/g)!.map(Number);
    const ys = coords.filter((_value, index) => index % 2 === 1);
    // Every control point of the actual bend is below the viewport; only its
    // already-separated branch rail may continue into the visible rows.
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(view.height);
  });
  it("preserves lane assignments and edges when ordinary events are folded", () => {
    const graph = buildEvolutionGraph(graphFixture());
    const rows = buildEvolutionGraphRows(graph, false, new Set());
    expect(rows.filter((row) => row.type === "gap").flatMap((row) => (row.type === "gap" ? row.eventIds : []))).toEqual(
      ["main-note", "note-a"],
    );
    const view = projectEvolutionGraph(graph, rows, 30);
    expect(view.paths.some((path) => path.continuation)).toBe(true);
    expect(view.paths.filter((path) => path.edge.kind === "merge")).toHaveLength(2);
    expect(view.paths.every((path) => path.d && !/NaN|Infinity/.test(path.d))).toBe(true);
    const expanded = buildEvolutionGraphRows(graph, false, new Set(["note-a"]));
    expect(expanded.find((row) => row.id === "note-a")?.type).toBe("event");
    expect(projectEvolutionGraph(graph, expanded, 30).width).toBe(view.width);
  });

  it("checks gaps in the original row range after scrolling the graph", () => {
    const graph = buildEvolutionGraph(graphFixture());
    const rows = buildEvolutionGraphRows(graph, false, new Set());
    const first = rows.findIndex((row) => row.id === "m2");
    const view = projectEvolutionGraph(graph, rows, 10, 60, EVOLUTION_ROW_HEIGHT, -12, first);
    // Both merges start at ra. Only the second one crosses the collapsed mainline note.
    expect(view.paths.find(({ edge }) => edge.id === "merge:m1")?.continuation).toBe(false);
    expect(view.paths.find(({ edge }) => edge.id === "merge:m2")?.continuation).toBe(true);
  });

  it("clips old endpoints with a continuation rather than fabricating visible origins", () => {
    const graph = buildEvolutionGraph(graphFixture());
    const rows = buildEvolutionGraphRows(graph, true, new Set());
    const view = projectEvolutionGraph(graph, rows, 5);
    expect(view.height).toBe(5 * EVOLUTION_ROW_HEIGHT);
    expect(view.remaining).toBe(rows.length - 5);
    expect(view.rows.some((row) => row.id === "a")).toBe(false);
    expect(view.paths.some((path) => path.edge.branchId === "a" && path.continuation)).toBe(true);
    expect(view.paths.every((path) => !/NaN|Infinity/.test(path.d))).toBe(true);
  });
});
