"use client";

import { useEffect, useRef } from "react";
import * as echarts from "echarts";
import type { EChartsOption, EChartsType } from "echarts";

export type ResolveChartColor = (color: string) => string;

type EChartsClientProps = {
  getOption: (resolveColor: ResolveChartColor) => EChartsOption;
  ariaLabel: string;
  className?: string;
  getClickHref?: (params: unknown) => string | undefined;
};

export function EChartsClient({ getOption, ariaLabel, className, getClickHref }: EChartsClientProps) {
  const chartRef = useRef<HTMLDivElement | null>(null);
  const instanceRef = useRef<EChartsType | null>(null);
  const getOptionRef = useRef(getOption);
  const getClickHrefRef = useRef(getClickHref);

  useEffect(() => {
    getClickHrefRef.current = getClickHref;
  }, [getClickHref]);

  useEffect(() => {
    const container = chartRef.current;

    if (!container) {
      return;
    }

    let chart: EChartsType | null = null;
    let disposed = false;

    const syncTheme = () => {
      chart?.setOption(buildChartOption(container, getOptionRef.current));
    };

    const initialize = () => {
      if (disposed || chart || container.clientWidth === 0 || container.clientHeight === 0) {
        return;
      }

      chart = echarts.init(container, undefined, { renderer: "canvas" });
      instanceRef.current = chart;
      chart.setOption(buildChartOption(container, getOptionRef.current), true);
      chart.on("click", (params) => {
        const href = getClickHrefRef.current?.(params);

        if (href) {
          window.location.href = href;
        }
      });
    };

    const handleResize = () => {
      if (!chart) {
        initialize();
        return;
      }

      if (container.clientWidth > 0 && container.clientHeight > 0) {
        chart.resize();
      }
    };

    const resizeObserver =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
            handleResize();
          })
        : null;

    resizeObserver?.observe(container);
    window.addEventListener("resize", handleResize);

    const themeObserver = new MutationObserver(syncTheme);
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

    initialize();

    return () => {
      disposed = true;
      window.removeEventListener("resize", handleResize);
      resizeObserver?.disconnect();
      themeObserver.disconnect();
      chart?.dispose();
      instanceRef.current = null;
    };
  }, []);

  useEffect(() => {
    getOptionRef.current = getOption;
    const chart = instanceRef.current;
    const container = chartRef.current;

    if (chart && container) {
      chart.setOption(buildChartOption(container, getOption), true);
    }
  }, [getOption]);

  return <div ref={chartRef} className={className} role="img" aria-label={ariaLabel} />;
}

function buildChartOption(container: HTMLDivElement, getOption: EChartsClientProps["getOption"]): EChartsOption {
  const styles = getComputedStyle(container);
  const readToken = (name: string) => styles.getPropertyValue(name).trim();
  // The canvas renderer needs concrete colors. The DOM legend can use the same CSS variables directly.
  const option = getOption((color) => {
    const token = /^var\((--[\w-]+)\)$/.exec(color)?.[1];
    return token ? readToken(token) : color;
  });
  const muted = readToken("--muted");
  const border = readToken("--border-strong");
  const fontFamily = styles.fontFamily;
  const axisStyle = { axisLabel: { color: muted }, axisLine: { lineStyle: { color: border } } };
  const prefersReducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

  const theme: EChartsOption = {
    ...(prefersReducedMotion && { animation: false, animationDuration: 0, animationDurationUpdate: 0 }),
    textStyle: { color: muted, fontFamily },
    ...(option.legend && { legend: { textStyle: { color: muted }, itemHeight: 8, itemWidth: 12 } }),
    tooltip: {
      confine: true,
      padding: [8, 10],
      backgroundColor: readToken("--surface-strong"),
      borderColor: readToken("--border"),
      borderWidth: 1,
      borderRadius: Number.parseFloat(readToken("--visual-panel-radius")),
      textStyle: { color: readToken("--foreground"), fontFamily, fontSize: 12 },
      extraCssText: "box-shadow: none;",
      axisPointer: {
        lineStyle: { color: muted },
        crossStyle: { color: muted },
      },
    },
    ...(option.xAxis && { xAxis: axisStyle }),
    ...(option.yAxis && {
      yAxis: {
        ...axisStyle,
        nameTextStyle: { color: muted },
        splitLine: { lineStyle: { color: readToken("--border") } },
      },
    }),
  };

  return echarts.util.merge(option, theme, true);
}
