import { describe, expect, it } from "vitest";

import {
  createTaskExportPayload,
  parseTaskImportPayload,
  parseTaskRestorePayload,
} from "@/features/tasks/utils/task-transfer";
import type { Task } from "@/features/tasks/types/task.types";
import { executeTaskEvolution, restoreTaskEvolution } from "@/features/tasks/domain/task-evolution-storage";

const tasks: Task[] = [
  {
    id: "task-1",
    title: "整理任务备份",
    description: "导出后重新导入",
    status: "in_progress",
    priority: "high",
    tags: ["工作", "重要"],
    dueDate: "2026-08-20",
    createdAt: "2026-08-17T08:00:00.000Z",
    updatedAt: "2026-08-17T09:00:00.000Z",
  },
];

describe("task transfer", () => {
  it("还原保留演进记录的任务标识，导入副本可重绑定到新任务", () => {
    const task = executeTaskEvolution(
      tasks[0],
      { operationId: "b", expectedRevision: 0, action: { type: "create_branch", title: "A", question: "有效吗？" } },
      "2026-11-10T00:00:00.000Z",
    );
    const payload = createTaskExportPayload([task]);
    const [restored] = parseTaskRestorePayload(payload);
    const [copy] = parseTaskImportPayload(payload);
    expect(restored.evolution).toEqual(task.evolution);
    expect(restoreTaskEvolution(copy.evolution, "new").events[1]).toEqual(task.evolution!.events[1]);
    const corrupt = structuredClone(payload);
    corrupt.tasks[0].evolution!.goal.objective = "伪造目标";
    expect(() => parseTaskRestorePayload(corrupt)).toThrow("不一致");
  });
  it("序列化备份保留原 ID、创建和完成时间，导入副本只提取表单字段", () => {
    const done: Task = { ...tasks[0], status: "done", completedAt: "2026-08-18T09:00:00.123+08:00" };
    const payload = JSON.parse(JSON.stringify(createTaskExportPayload([done])));
    expect(payload).toMatchObject({ format: "taskflow-task-export", version: 3 });
    const { updatedAt, ...original } = done;
    expect(parseTaskRestorePayload(payload)).toEqual([original]);
    expect(parseTaskImportPayload(payload)).toEqual([
      {
        title: done.title,
        description: done.description,
        status: done.status,
        priority: done.priority,
        tags: "工作, 重要",
        dueDate: done.dueDate,
      },
    ]);
    expect(() => parseTaskRestorePayload({ ...payload, tasks: [payload.tasks[0], payload.tasks[0]] })).toThrow(
      "重复的任务 ID",
    );
    expect(() =>
      parseTaskRestorePayload({ ...payload, tasks: [{ ...payload.tasks[0], createdAt: "broken" }] }),
    ).toThrow("时间");
  });

  it("仍能导入旧版列表页生成的任务备份", () => {
    const legacy = JSON.parse(
      JSON.stringify({
        source: "U's Task",
        version: 1,
        exportedAt: "2026-08-17T10:00:00.000Z",
        tasks,
      }),
    );
    expect(parseTaskImportPayload(legacy)).toEqual(parseTaskImportPayload(createTaskExportPayload(tasks)));
    expect(() => parseTaskRestorePayload(legacy)).toThrow("导入副本");
    for (const version of [1, 2]) {
      const payload = { ...createTaskExportPayload(tasks), version, tasks: parseTaskImportPayload(legacy) };
      expect(parseTaskImportPayload(payload)).toEqual(parseTaskImportPayload(legacy));
      expect(() => parseTaskRestorePayload(payload)).toThrow("导入副本");
    }
  });

  it("旧版手机设置导出的原始任务可恢复标签、计划日期和演进历史", () => {
    const task = executeTaskEvolution(
      { ...tasks[0], plannedDate: "2026-08-19" },
      {
        operationId: "branch",
        expectedRevision: 0,
        action: { type: "create_branch", title: "方案", question: "下一步？" },
      },
      "2026-11-10T00:00:00.000Z",
    );
    const backup = { exportedAt: "2026-11-11T00:00:00.000Z", tasks: [task] };
    expect(parseTaskImportPayload(JSON.parse(JSON.stringify(backup)))).toEqual(
      parseTaskImportPayload(createTaskExportPayload([task])),
    );
    expect(parseTaskRestorePayload(backup)[0]).toMatchObject({
      id: task.id,
      createdAt: task.createdAt,
      evolution: task.evolution,
    });
    expect(parseTaskRestorePayload(backup)[0].completedAt).toBeUndefined();
    expect(() => parseTaskImportPayload({ ...backup, version: 99 })).toThrow("TaskFlow");
    expect(() => parseTaskImportPayload({ ...backup, tasks: [{ ...task, id: "another-task" }] })).toThrow("不匹配");
  });

  it("拒绝非 TaskFlow 文件和不完整任务", () => {
    expect(() => parseTaskImportPayload({ tasks: [] })).toThrow("TaskFlow");
    expect(() =>
      parseTaskImportPayload({
        format: "taskflow-task-export",
        version: 1,
        exportedAt: "2026-08-17T08:00:00.000Z",
        tasks: [{ title: "" }],
      }),
    ).toThrow("任务字段");
    expect(() =>
      parseTaskImportPayload({
        source: "U's Task",
        version: 1,
        exportedAt: "2026-08-17T10:00:00.000Z",
        tasks: [null],
      }),
    ).toThrow("任务字段");
    expect(() =>
      parseTaskImportPayload({
        source: "U's Task",
        version: 1,
        exportedAt: "2026-08-17T10:00:00.000Z",
        tasks: [{ ...tasks[0], tags: [23] }],
      }),
    ).toThrow("任务字段");
  });
});
