// @vitest-environment jsdom

import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AssistantMessageMarkdown } from "./assistant-message-markdown";

describe("assistant reply Markdown", () => {
  it("formats structured replies and keeps verified task citations inline", () => {
    const { container } = render(
      <AssistantMessageMarkdown
        text={[
          "## 一、现状分析",
          "",
          "**两个明显问题： **",
          "",
          "1. **尽快提交**报告[[task:1]]",
          "2. 检查任务范围",
          "",
          "| 分支 | 状态 |",
          "| --- | --- |",
          "| 主线 | 进行中 |",
        ].join("\n")}
        references={[{ id: "report", eventId: "review", title: "报告评审" }]}
      />,
    );

    expect(screen.getByRole("heading", { name: "一、现状分析" })).toBeInTheDocument();
    expect(container.querySelector("strong")).toHaveTextContent("两个明显问题：");
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(screen.getByText("尽快提交", { selector: "strong" })).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "进行中" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "查看记录：报告评审（新标签页）" })).toHaveAttribute(
      "href",
      "/tasks/report?event=review",
    );
  });

  it("keeps numbered citations accessible, hiding invalid references and blocked link destinations", () => {
    render(
      <AssistantMessageMarkdown
        text={"评审[[task:1]] [[task:99]] [查看示例](javascript:alert%281%29)"}
        references={[{ id: "review", title: "评审" }]}
      />,
    );
    expect(screen.getByRole("link")).toHaveAccessibleName("打开任务：评审（新标签页）");
    expect(screen.getByRole("link")).toHaveTextContent("1");
    expect(screen.getByRole("link")).toHaveAttribute("href", "/tasks/review");
    expect(screen.queryByText(/task:99/)).toBeNull();
  });

  it("preserves literal code, hides incomplete citations and skips generated HTML and images", () => {
    const { container } = render(
      <AssistantMessageMarkdown
        text={
          '代码 `[[task:1]]`\n\n<img src="https://example.test/raw" />\n\n![模型图片](https://example.test/img)\n\n末尾 [[tas'
        }
        references={[{ id: "report", title: "报告" }]}
      />,
    );

    expect(container.querySelector("code")).toHaveTextContent("[[task:1]]");
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    expect(screen.getByText("末尾", { exact: true })).toBeInTheDocument();
  });
});
