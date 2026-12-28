import { ExternalLink } from "lucide-react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

import { buildTaskEvolutionHref } from "@/features/tasks/utils/task-evolution-navigation";
import styles from "./assistant-chat.module.css";
import { taskReferencePattern, type AssistantTaskReference } from "./task-references";

type MarkdownNode = {
  type: string;
  value?: string;
  url?: string;
  children?: MarkdownNode[];
  data?: { hProperties: Record<string, string | boolean> };
};

function renderTaskReferences(references?: readonly AssistantTaskReference[]) {
  return () => (root: MarkdownNode) => {
    function visit(node: MarkdownNode) {
      if (!node.children || node.type === "link" || node.type === "linkReference") return;

      // Some replies leave a space before a closing bold marker on its own line.
      const paragraphText = node.type === "paragraph" && node.children.length === 1 ? node.children[0] : undefined;
      const boldLabel = paragraphText?.type === "text" && paragraphText.value?.match(/^\*\*(\S[^*\n]*?)[ \t]+\*\*$/);
      if (boldLabel) node.children = [{ type: "strong", children: [{ type: "text", value: boldLabel[1] }] }];

      node.children = node.children.flatMap((child): MarkdownNode[] => {
        if (child.type !== "text" || !child.value) {
          visit(child);
          return [child];
        }
        return child.value.split(taskReferencePattern).flatMap((part, index): MarkdownNode[] => {
          if (index % 2 === 0) return part ? [{ type: "text", value: part }] : [];
          const reference = references?.[Number(part) - 1];
          if (!reference) return [];
          const label = reference.eventId ? "查看记录" : "打开任务";
          return [
            {
              type: "link",
              url: buildTaskEvolutionHref(reference.id, { eventId: reference.eventId }),
              children: [{ type: "text", value: label }],
              data: {
                hProperties: { ariaLabel: `${label}：${reference.title}（新标签页）`, dataAssistantReference: true },
              },
            },
          ];
        });
      });
    }

    visit(root);
  };
}

const components: Components = {
  h1: ({ children }) => <h2>{children}</h2>,
  a: ({ node, href, children }) => (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={node?.properties.dataAssistantReference ? styles.taskLink : undefined}
      aria-label={typeof node?.properties.ariaLabel === "string" ? node.properties.ariaLabel : undefined}
    >
      {children}
      {node?.properties.dataAssistantReference && <ExternalLink aria-hidden size={12} />}
    </a>
  ),
  table: ({ children }) => (
    <div className={styles.markdownTable} tabIndex={0} aria-label="回复表格">
      <table>{children}</table>
    </div>
  ),
};

export function AssistantMessageMarkdown({
  text,
  references,
}: {
  text: string;
  references?: readonly AssistantTaskReference[];
}) {
  // A streamed update can end in the middle of a source reference.
  const visibleText = text.replace(/\[\[(?:t|ta|tas|task|task:\d*\]?)?$/, "");
  return (
    <div className={styles.markdown}>
      <Markdown
        remarkPlugins={[remarkGfm, renderTaskReferences(references)]}
        components={components}
        skipHtml
        disallowedElements={["img"]}
      >
        {visibleText}
      </Markdown>
    </div>
  );
}
