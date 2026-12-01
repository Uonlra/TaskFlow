import type { EChartsOption, TooltipComponentFormatterCallbackParams, TooltipComponentOption } from "echarts";

import type {
  DashboardDistributionItem,
  DashboardTagTopItem,
  DashboardTrendPoint,
} from "@/features/tasks/utils/task-analytics";
import type { TaskPriority, TaskStatus } from "@/features/tasks/types/task.types";
import { taskStatusColors } from "@/features/tasks/utils/task-analytics";

export function buildTaskTrendOption(trend: DashboardTrendPoint[], options: { sparse?: boolean } = {}): EChartsOption {
  const maxValue = Math.max(0, ...trend.flatMap((point) => [point.completed, point.created]));

  return {
    color: ["#3e6ae1", "#aeb8c8"],
    grid: {
      top: 18,
      right: 18,
      bottom: 28,
      left: 34,
    },
    tooltip: {
      trigger: "axis",
      ...tooltipBase,
      axisPointer: {
        type: "line",
        lineStyle: { color: "#94a3b8", type: "dashed" },
      },
      formatter: formatAxisTooltip,
    },
    legend: {
      top: 0,
      right: 0,
      itemWidth: 12,
      itemHeight: 8,
      textStyle: {
        color: "#64748b",
        fontSize: 12,
      },
    },
    xAxis: {
      type: "category",
      boundaryGap: false,
      data: trend.map((point) => point.label),
      axisLine: {
        lineStyle: {
          color: "#e5e7eb",
        },
      },
      axisTick: {
        show: false,
      },
      axisLabel: {
        color: "#64748b",
        fontSize: 12,
      },
    },
    yAxis: {
      type: "value",
      minInterval: 1,
      max: maxValue <= 1 ? 2 : undefined,
      splitLine: {
        lineStyle: {
          color: "rgba(226,232,240,0.72)",
        },
      },
      axisLabel: {
        color: "#64748b",
        fontSize: 12,
      },
    },
    series: [
      {
        name: "完成任务",
        type: "line",
        smooth: options.sparse ? false : 0.28,
        symbol: "circle",
        symbolSize: options.sparse ? 8 : 7,
        lineStyle: {
          width: 2.5,
        },
        areaStyle: options.sparse ? undefined : { color: "rgba(62,106,225,0.1)" },
        data: trend.map((point) => point.completed),
      },
      {
        name: "新增任务",
        type: "line",
        smooth: options.sparse ? false : 0.28,
        symbol: "circle",
        symbolSize: options.sparse ? 7 : 6,
        lineStyle: {
          width: 2,
        },
        data: trend.map((point) => point.created),
      },
    ],
  };
}

export function buildTaskComparisonOption(
  points: DashboardTrendPoint[],
  totals: { created: number; completed: number },
): EChartsOption {
  return {
    color: ["#738297", taskStatusColors.done],
    grid: { top: 40, right: 12, bottom: 26, left: 36 },
    legend: {
      top: 0,
      right: 0,
      itemGap: 16,
      itemWidth: 10,
      itemHeight: 8,
      formatter: (name) => `${name}  ${name === "新增" ? totals.created : totals.completed} 项`,
    },
    tooltip: { trigger: "axis", ...tooltipBase, axisPointer: { type: "shadow" }, formatter: formatAxisTooltip },
    xAxis: {
      type: "category",
      data: points.map((point) => point.label),
      axisTick: { show: false },
      axisLabel: { hideOverlap: true, fontSize: 11 },
    },
    yAxis: { type: "value", name: "项", minInterval: 1, splitNumber: 3, axisLabel: { fontSize: 11 } },
    series: [
      { name: "新增", type: "bar", barMaxWidth: 16, data: points.map((point) => point.created) },
      { name: "完成", type: "bar", barMaxWidth: 16, data: points.map((point) => point.completed) },
    ],
  };
}

export function buildTaskStatusOption(items: Array<DashboardDistributionItem<TaskStatus>>): EChartsOption {
  return {
    color: items.map((item) => item.color),
    tooltip: {
      trigger: "item",
      ...tooltipBase,
      formatter: formatItemTooltip,
    },
    series: [
      {
        name: "任务状态",
        type: "pie",
        radius: ["67%", "85%"],
        center: ["50%", "50%"],
        avoidLabelOverlap: true,
        label: {
          show: false,
        },
        emphasis: {
          scaleSize: 4,
        },
        data: items.map((item) => ({
          name: item.label,
          value: item.count,
        })),
      },
    ],
  };
}

export function buildTaskPriorityOption(items: Array<DashboardDistributionItem<TaskPriority>>): EChartsOption {
  return buildTaskCountBars(items);
}

export function buildTaskTagTopOption(items: DashboardTagTopItem[]): EChartsOption {
  return buildTaskCountBars(items.map((item) => ({ ...item, label: item.tag })));
}

function buildTaskCountBars(items: Array<{ label: string; count: number; color: string }>): EChartsOption {
  const maxCount = Math.max(1, ...items.map((item) => item.count));

  return {
    tooltip: {
      trigger: "item",
      ...tooltipBase,
      formatter: formatItemTooltip,
    },
    grid: {
      top: 8,
      right: 12 + String(maxCount).length * 8,
      bottom: 8,
      left: 72,
    },
    xAxis: {
      type: "value",
      show: false,
      max: maxCount,
    },
    yAxis: {
      type: "category",
      inverse: true,
      data: items.map((item) => item.label),
      axisTick: {
        show: false,
      },
      axisLine: {
        show: false,
      },
      axisLabel: {
        color: "#334155",
        fontSize: 12,
        width: 64,
        overflow: "truncate",
      },
    },
    series: [
      {
        name: "任务数",
        type: "bar",
        barWidth: 9,
        label: {
          show: true,
          position: "right",
          color: "#758296",
          fontSize: 12,
        },
        itemStyle: {
          borderRadius: 999,
        },
        data: items.map((item) => ({
          name: item.label,
          value: item.count,
          itemStyle: {
            color: item.color,
          },
        })),
      },
    ],
  };
}

const tooltipBase: Pick<TooltipComponentOption, "confine" | "padding" | "borderWidth"> = {
  confine: true,
  padding: [8, 10],
  borderWidth: 1,
};

type ChartTooltipParams = TooltipComponentFormatterCallbackParams;

function formatAxisTooltip(params: ChartTooltipParams) {
  const items = Array.isArray(params) ? params : [params];
  const title = escapeTooltipText(items[0]?.name ?? "");
  const rows = items
    .map(
      (item) => `${item.marker ?? ""}${escapeTooltipText(item.seriesName ?? "数据")} ${formatTooltipValue(item.value)}`,
    )
    .join("<br />");

  return `${title}<br />${rows}`;
}

function formatItemTooltip(params: ChartTooltipParams) {
  const item = Array.isArray(params) ? params[0] : params;

  if (!item) {
    return "";
  }

  const percentage = typeof item.percent === "number" ? ` (${item.percent}%)` : "";

  return `${item.marker ?? ""}${escapeTooltipText(item.name)} ${formatTooltipValue(item.value)}${percentage}`;
}

function formatTooltipValue(value: unknown) {
  if (Array.isArray(value)) {
    return value.map((part) => escapeTooltipText(String(part))).join(" / ");
  }

  return escapeTooltipText(String(value ?? 0));
}

function escapeTooltipText(value: string) {
  return value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };

    return entities[character];
  });
}
