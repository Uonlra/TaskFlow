// @vitest-environment jsdom
import { fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TaskEvolutionGraph } from "./task-evolution-graph";
import { graphFixture, graphCommand } from "../../../../test/fixtures/task-evolution";

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
});
describe("TaskEvolutionGraph", () => {
  it("shows the step name and historical completion state when jumping from a search result", async () => {
    const user = userEvent.setup();
    const added = graphCommand(graphFixture(), "step-a", { type: "add_step", branchId: "a", title: "校对索引" });
    const done = graphCommand(added, "step-done", {
      type: "set_step_done",
      branchId: "a",
      stepId: "step-a",
      done: true,
    });
    const state = graphCommand(done, "step-undone", {
      type: "set_step_done",
      branchId: "a",
      stepId: "step-a",
      done: false,
    });
    const { container } = render(<TaskEvolutionGraph evolution={state} />);
    await user.click(screen.getByRole("button", { name: "查找演进记录" }));
    const input = screen.getByRole("searchbox");
    fireEvent.change(input, { target: { value: "校对索引" } });
    expect(screen.getByRole("status")).toHaveTextContent("1 / 3");
    expect(container.querySelector("[data-found]")).toHaveTextContent("恢复为待办 · 校对索引");
    await user.keyboard("{Enter}");
    await user.click(screen.getByRole("button", { name: "查看节点详情" }));
    expect(screen.getByRole("region", { name: "节点详情" })).toHaveTextContent("已完成 · 校对索引");
  });

  it("finds folded progress and result points in context, then returns to the inspected adoption", async () => {
    const user = userEvent.setup();
    const state = graphFixture();
    const { container } = render(<TaskEvolutionGraph evolution={state} />);
    const adoption = screen.getByRole("button", { name: /纳入主线 主线.*先确定组织方式/ });
    await user.click(adoption);
    expect(screen.queryByText("准备 80 篇资料")).toBeNull();
    const trigger = screen.getByRole("button", { name: "查找演进记录" });
    await user.click(trigger);
    const input = screen.getByRole("searchbox", { name: "查找演进记录" });
    expect(input).toHaveFocus();
    await user.type(input, "80 篇资料");
    const active = () => container.querySelector(".task-evolution-graph-row[data-found]");
    expect(active()).toHaveTextContent("准备 80 篇资料");
    expect(screen.queryByRole("region", { name: "节点详情" })).toBeNull();
    await user.clear(input);
    await user.type(input, "双向链接");
    expect(screen.getByRole("status")).toHaveTextContent("1 / 3");
    expect(active()?.querySelector("mark")).toHaveTextContent("双向链接");
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    expect(screen.getByRole("status")).toHaveTextContent("1 / 3");
    await user.keyboard("{Enter}");
    expect(screen.getByRole("status")).toHaveTextContent("2 / 3");
    expect(active()?.querySelector("button")).toHaveAccessibleName(/纳入主线/);
    await user.keyboard("{Shift>}{Enter}{/Shift}{ArrowUp}");
    expect(screen.getByRole("status")).toHaveTextContent("3 / 3");
    expect(active()?.querySelector("button")).toHaveAccessibleName(/提交结论/);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.getByRole("button", { name: "查找演进记录" })).toHaveFocus());
    expect(adoption).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("region", { name: "节点详情" })).toHaveTextContent("先确定组织方式");
    expect(screen.queryByText("准备 80 篇资料")).toBeNull();
  });

  it("treats search punctuation literally, supports slash from the graph and opens a hidden match", async () => {
    const state = graphCommand(graphFixture(), "search-extra", { type: "record_progress", note: "[demo].* 搜索" });
    const user = userEvent.setup();
    render(<TaskEvolutionGraph evolution={state} />);
    screen.getByRole("group", { name: "任务演进图与记录" }).focus();
    await user.keyboard("/");
    const input = screen.getByRole("searchbox");
    fireEvent.change(input, { target: { value: "  [DEMO].*  " } });
    expect(screen.getByRole("status")).toHaveTextContent("1 / 1");
    expect(screen.getByText("[demo].*")).toBeInTheDocument();
    fireEvent.change(input, { target: { value: "no-match" } });
    expect(screen.getByRole("status")).toHaveTextContent("无结果");
    expect(screen.getByRole("button", { name: "下一个匹配" })).toBeDisabled();
    fireEvent.change(input, { target: { value: "准备 80" } });
    await user.click(screen.getByRole("button", { name: "查看节点详情" }));
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(screen.getByRole("region", { name: "节点详情" })).toHaveTextContent("准备 80 篇资料");
    expect(screen.getByRole("button", { name: /记录进展.*准备 80/ })).toHaveAttribute("aria-expanded", "true");
  });

  it("restores the inspected record after replay and only marks a withdrawal from its own frame", async () => {
    const user = userEvent.setup();
    const state = graphFixture();
    const { container } = render(<TaskEvolutionGraph evolution={state} />);
    const adopted = screen.getByRole("button", { name: /纳入主线 主线.*补充关联方法/ });
    await user.click(adopted);
    const slider = screen.getByRole("slider", { name: "演进回放进度" });
    fireEvent.change(slider, { target: { value: 1 } });
    expect(container.querySelector('[data-edge-kind="merge"]')).toBeNull();
    expect(screen.queryByRole("region", { name: "节点详情" })).toBeNull();
    await user.click(adopted);
    expect(adopted).toHaveAttribute("aria-current", "step");
    expect(adopted).not.toHaveTextContent("已撤回");
    expect(slider).toHaveValue(String(state.events.find((event) => event.id === "m2")!.revision));
    fireEvent.change(slider, { target: { value: state.revision } });
    expect(adopted).toHaveTextContent("已撤回");
    await user.click(screen.getByRole("button", { name: "退出回放" }));
    expect(screen.getByRole("button", { name: "回放演进" })).toHaveFocus();
    expect(screen.getByRole("region", { name: "节点详情" })).toHaveTextContent("补充关联方法");
    expect(adopted).toHaveAttribute("aria-expanded", "true");
  });

  it("keeps the exact adoption highlighted when tracing back past a newer version and returning", async () => {
    const user = userEvent.setup();
    const { container } = render(<TaskEvolutionGraph evolution={graphFixture()} />);
    const merge = screen.getByRole("button", { name: /纳入主线 主线.*补充关联方法/ });
    await user.click(merge);
    const details = screen.getByRole("region", { name: "节点详情" });
    expect(details).toHaveTextContent("结论 V1 → 主线 · 已撤回");
    await user.click(within(details).getByRole("button", { name: "定位来源结论" }));
    expect(details).toHaveTextContent("采纳理由：补充关联方法");
    expect(container.querySelectorAll("[data-traced]")).toHaveLength(1);
    const path = container.querySelector("[data-traced]");
    expect(path).toHaveAttribute("data-source-event", "ra");
    expect(path).toHaveAttribute("data-target-event", "m2");
    expect(screen.getByRole("button", { name: /继续验证目录层级/ }).closest("li")).toHaveClass("is-dimmed");
    await user.click(within(details).getByRole("button", { name: "返回采纳记录" }));
    expect(merge).toHaveAttribute("aria-expanded", "true");
    await user.click(within(details).getByRole("button", { name: "关闭节点详情" }));
    expect(container.querySelector("[data-traced]")).toBeNull();
  });

  it("keeps reused lanes independently addressable and makes the latest progress visible", async () => {
    const user = userEvent.setup();
    const state = graphCommand(graphFixture(), "latest", { type: "record_progress", note: "开始导入" });
    render(<TaskEvolutionGraph evolution={state} />);
    expect(screen.getByRole("button", { name: /记录进展 主线.*开始导入/ })).toHaveTextContent("最新");
    const shared = screen.getByRole("combobox", { name: "轨道 3 的分支" });
    const focus = screen.getByRole("combobox", { name: "突出分支" });
    await user.selectOptions(shared, "b");
    expect(focus).toHaveValue("b");
    await user.selectOptions(shared, "c");
    expect(focus).toHaveValue("c");
    const first = screen.getByRole("button", { name: "聚焦Markdown 方案" });
    await user.click(first);
    expect(focus).toHaveValue("a");
    await user.click(first);
    expect(focus).toHaveValue("");
  });
  it("leads with the concrete result and keeps its action and source in the metadata", () => {
    render(<TaskEvolutionGraph evolution={graphFixture()} />);
    const row = screen.getByRole("button", { name: /提交结论 Markdown 方案.*继续验证目录层级/ });
    expect(row.querySelector("strong")).toHaveTextContent(/^继续验证目录层级$/);
    expect(row.querySelector(".task-evolution-graph-meta")).toHaveTextContent("提交结论Markdown 方案");
  });

  it("browses neighboring key events in the inspector and restores the current row on close", async () => {
    const user = userEvent.setup();
    render(<TaskEvolutionGraph evolution={graphFixture()} />);
    await user.click(screen.getByRole("button", { name: /撤回采纳 主线/ }));
    const inspector = screen.getByRole("region", { name: "节点详情" });
    expect(within(inspector).getByRole("button", { name: "较新一条记录" })).toBeDisabled();
    const older = within(inspector).getByRole("button", { name: "较早一条记录" });
    await user.click(older);
    expect(inspector).toHaveTextContent("继续验证目录层级");
    await waitFor(() => expect(older).toHaveFocus());
    await user.click(within(inspector).getByRole("button", { name: "较新一条记录" }));
    expect(inspector).toHaveTextContent("已撤回成果：");
    await user.click(within(inspector).getByRole("button", { name: "关闭节点详情" }));
    expect(screen.getByRole("button", { name: /撤回采纳 主线/ })).toHaveFocus();
  });

  it("updates the addressed node when following another history link within the same task", async () => {
    const state = graphFixture();
    const view = render(<TaskEvolutionGraph evolution={state} initialEventId="ra" />);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /提交结论 Markdown 方案.*目录与链接验证有效/ })).toHaveFocus(),
    );
    view.rerender(<TaskEvolutionGraph evolution={state} initialEventId="ra2" />);
    expect(screen.getByRole("region", { name: "节点详情" })).toHaveTextContent("限制目录深度");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /提交结论 Markdown 方案.*继续验证目录层级/ })).toHaveFocus(),
    );
  });

  it("does not steal inspector focus when the initially addressed task receives new history", async () => {
    const user = userEvent.setup();
    const state = graphFixture();
    const view = render(<TaskEvolutionGraph evolution={state} initialEventId="ra" />);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /提交结论 Markdown 方案.*目录与链接验证有效/ })).toHaveFocus(),
    );
    const older = screen.getByRole("button", { name: "较早一条记录" });
    await user.click(older);
    const updated = graphCommand(state, "new-progress", { type: "record_progress", note: "继续验证" });
    view.rerender(<TaskEvolutionGraph evolution={updated} initialEventId="ra" />);
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(older).toHaveFocus();
  });

  it("opens and focuses the historical event addressed by a detail link", async () => {
    render(<TaskEvolutionGraph evolution={graphFixture()} initialEventId="ra" />);
    const row = screen.getByRole("button", { name: /提交结论 Markdown 方案.*目录与链接验证有效/ });
    expect(row).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("region", { name: "节点详情" })).toHaveTextContent("目录组织");
    await waitFor(() => expect(row).toHaveFocus());
  });
  it("traces a withdrawal back to the exact original adoption", async () => {
    const user = userEvent.setup();
    render(<TaskEvolutionGraph evolution={graphFixture()} onWithdraw={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: /撤回采纳 主线/ }));
    const details = screen.getByRole("region", { name: "节点详情" });
    expect(details).toHaveTextContent("已撤回成果：");
    expect(details).toHaveTextContent("双向链接");
    expect(details).not.toHaveTextContent("目录组织");
    await user.click(within(details).getByRole("button", { name: "定位原采纳" }));
    expect(screen.getByRole("button", { name: /纳入主线 主线.*补充关联方法/ })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(screen.queryByRole("button", { name: "撤回此次采纳" })).not.toBeInTheDocument();
  });
  it("opens details with the right arrow and returns focus on Escape", async () => {
    const user = userEvent.setup();
    render(<TaskEvolutionGraph evolution={graphFixture()} />);
    const row = screen.getByRole("button", { name: /撤回采纳 主线/ });
    row.focus();
    await user.keyboard("{ArrowRight}");
    await waitFor(() =>
      expect(within(screen.getByRole("region", { name: "节点详情" })).getByRole("heading")).toHaveFocus(),
    );
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("region", { name: "节点详情" })).not.toBeInTheDocument();
    expect(row).toHaveFocus();
  });

  it("keeps an old selection visible when switching to the full history", async () => {
    const user = userEvent.setup();
    let state = graphFixture();
    for (let index = 0; index < 40; index++)
      state = graphCommand(state, `more-${index}`, { type: "record_progress", note: "继续推进" });
    render(<TaskEvolutionGraph evolution={state} />);
    await user.click(screen.getByRole("button", { name: /建立演进起点 主线/ }));
    await user.click(screen.getByRole("button", { name: /查看全部/ }));
    expect(screen.getByRole("button", { name: /建立演进起点 主线/ })).toHaveAttribute("aria-expanded", "true");
    await user.click(screen.getByRole("button", { name: "关闭节点详情" }));
    expect(screen.getByRole("button", { name: /建立演进起点 主线/ })).toHaveFocus();
  });

  it("resets the inspector and branch emphasis when displaying a different task", async () => {
    const user = userEvent.setup();
    const state = graphFixture();
    const view = render(<TaskEvolutionGraph evolution={state} />);
    await user.selectOptions(screen.getByRole("combobox", { name: "突出分支" }), "a");
    await user.click(screen.getByRole("button", { name: /撤回采纳 主线/ }));
    view.rerender(<TaskEvolutionGraph evolution={{ ...state, taskId: "different-task" }} />);
    expect(screen.queryByRole("region", { name: "节点详情" })).not.toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "突出分支" })).toHaveValue("");
  });
  it("opens a merge inspector, showing immutable adopted points and its source result", async () => {
    const user = userEvent.setup();
    const selectBranch = vi.fn();
    const withdraw = vi.fn();
    const { container } = render(
      <TaskEvolutionGraph evolution={graphFixture()} onSelectBranch={selectBranch} onWithdraw={withdraw} />,
    );
    const merge = screen.getByRole("button", { name: /纳入主线 主线.*先确定组织方式/ });
    await user.click(merge);
    const inspector = screen.getByRole("region", { name: "节点详情" });
    expect(inspector).toHaveTextContent("目录组织");
    expect(inspector).not.toHaveTextContent("双向链接");
    const provenance = within(inspector).getByRole("group", { name: "来源结论" });
    expect(provenance).toHaveTextContent("Markdown 方案");
    expect(provenance).toHaveTextContent("目录与链接验证有效");
    expect(provenance).not.toHaveTextContent("继续验证目录层级");
    await user.click(within(inspector).getByRole("button", { name: "查看来源分支" }));
    expect(selectBranch).toHaveBeenCalledWith("a");
    await user.click(within(inspector).getByRole("button", { name: "撤回此次采纳" }));
    expect(withdraw).toHaveBeenCalledWith("m1");
    const edge = container.querySelector('path[data-edge-kind="merge"][data-target-event="m1"]');
    expect(edge).toHaveAttribute("data-source-event", "ra");
    await user.click(within(provenance).getByRole("button", { name: "定位来源结论" }));
    const source = screen.getByRole("button", { name: /提交结论 Markdown 方案.*目录与链接验证有效/ });
    await waitFor(() => expect(source).toHaveFocus());
    expect(source).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("region", { name: "节点详情" })).toHaveTextContent("目录与链接验证有效");
  });

  it("expands a folded interval without adding fake merge nodes", async () => {
    const user = userEvent.setup();
    const { container } = render(<TaskEvolutionGraph evolution={graphFixture()} />);
    expect(screen.queryByRole("button", { name: /记录进展.*准备 80 篇资料/ })).not.toBeInTheDocument();
    const mergeCount = container.querySelectorAll('path[data-edge-kind="merge"]').length;
    await user.click(screen.getAllByRole("button", { name: /展开 1 条进展与步骤记录/ })[1]);
    expect(screen.getByRole("button", { name: /记录进展.*准备 80 篇资料/ })).toBeInTheDocument();
    expect(container.querySelectorAll('path[data-edge-kind="merge"]')).toHaveLength(mergeCount);
    await waitFor(() => expect(screen.getByRole("button", { name: /记录进展.*准备 80 篇资料/ })).toHaveFocus());
  });

  it("supports keyboard navigation and restores row focus when closing details", async () => {
    const user = userEvent.setup();
    render(<TaskEvolutionGraph evolution={graphFixture()} />);
    const first = screen.getByRole("button", { name: /撤回采纳 主线/ });
    first.focus();
    await user.keyboard("{ArrowDown}");
    const next = screen.getByRole("button", { name: /提交结论 Markdown 方案.*继续验证目录层级/ });
    expect(next).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("region", { name: "节点详情" })).toHaveTextContent("限制目录深度");
    await user.click(screen.getByRole("button", { name: "关闭节点详情" }));
    expect(next).toHaveFocus();
  });

  it("highlights a selected branch without removing other records", async () => {
    const user = userEvent.setup();
    const { container } = render(<TaskEvolutionGraph evolution={graphFixture()} />);
    const count = container.querySelectorAll(".task-evolution-graph-row").length;
    await user.selectOptions(screen.getByRole("combobox", { name: "突出分支" }), "b");
    expect(container.querySelectorAll(".task-evolution-graph-row")).toHaveLength(count);
    expect(container.querySelectorAll(".is-dimmed").length).toBeGreaterThan(0);
    await user.hover(screen.getByRole("button", { name: /提交结论 Markdown 方案.*继续验证目录层级/ }));
    expect(screen.getByRole("button", { name: /提交结论 自动分类方案/ }).closest("li")).not.toHaveClass("is-dimmed");
    expect(screen.getByRole("button", { name: /提交结论 Markdown 方案.*继续验证目录层级/ }).closest("li")).toHaveClass(
      "is-dimmed",
    );
  });

  it("reveals an older branch's latest event without opening details or taking focus from the selector", async () => {
    const user = userEvent.setup();
    let state = graphFixture();
    state = graphCommand(state, "resume-old", {
      type: "set_branch_status",
      branchId: "b",
      status: "exploring",
      reason: "继续验证",
    });
    state = graphCommand(state, "old-branch-progress", {
      type: "record_progress",
      branchId: "b",
      note: "此前的分支进展",
    });
    state = graphCommand(state, "later-main-progress", { type: "record_progress", note: "主线继续推进" });
    for (let index = 0; index < 35; index++)
      state = graphCommand(state, `result-${index}`, {
        type: "submit_result",
        branchId: "a",
        summary: `新的验证 ${index}`,
        points: ["继续探索"],
      });
    render(<TaskEvolutionGraph evolution={state} />);
    expect(screen.queryByRole("button", { name: /记录进展 自动分类方案.*此前的分支进展/ })).not.toBeInTheDocument();
    const selector = screen.getByRole("combobox", { name: "突出分支" });
    await user.selectOptions(selector, "b");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /记录进展 自动分类方案.*此前的分支进展/ })).toBeInTheDocument(),
    );
    expect(selector).toHaveFocus();
    expect(screen.queryByRole("region", { name: "节点详情" })).not.toBeInTheDocument();
  });

  it("pages long histories while keeping the selection and nodes aligned", async () => {
    const user = userEvent.setup();
    let state = graphFixture();
    for (let i = 0; i < 40; i++)
      state = graphCommand(state, `progress-${i}`, { type: "record_progress", note: `主线进展 ${i}` });
    render(<TaskEvolutionGraph evolution={state} />);
    await user.click(screen.getByRole("button", { name: /查看全部/ }));
    expect(screen.queryByRole("button", { name: /建立演进起点 主线/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /加载更早记录/ }));
    expect(screen.getByRole("button", { name: /建立演进起点 主线/ })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /记录进展 主线.*主线进展 39/ }));
    await user.click(screen.getByRole("button", { name: "只看关键记录" }));
    expect(screen.getByRole("button", { name: /记录进展 主线.*主线进展 39/ })).toHaveAttribute("aria-expanded", "true");
  });
});
