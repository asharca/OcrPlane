import { useEffect, useState } from "react";
import type { ContentBlock } from "../../api.ts";

export function useDebounce<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(t);
  }, [value, delay]);
  return debounced;
}

export function HighlightText({ text, query }: { text: string; query: string }) {
  if (!query || !text) return <>{text}</>;
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const parts = text.split(new RegExp(`(${escaped})`, "gi"));
  return (
    <>
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          <mark
            // biome-ignore lint/suspicious/noArrayIndexKey: parts are derived from a stable regex split
            key={i}
            className="search-highlight"
          >
            {part}
          </mark>
        ) : (
          part
        ),
      )}
    </>
  );
}

interface MarkdownNode {
  type: string;
  value?: string;
  children?: MarkdownNode[];
  data?: {
    hName?: string;
    hProperties?: Record<string, string>;
  };
}

const SEARCH_SKIP_NODES = new Set(["code", "inlineCode", "html"]);

export function createSearchHighlightPlugin(query: string) {
  const escaped = query.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const expression = escaped ? new RegExp(escaped, "gi") : null;

  return function searchHighlightPlugin() {
    return (tree: MarkdownNode) => {
      if (!expression) return;

      const visit = (node: MarkdownNode) => {
        if (!node.children || SEARCH_SKIP_NODES.has(node.type)) return;
        node.children = node.children.flatMap((child) => {
          if (child.type !== "text" || !child.value) {
            visit(child);
            return child;
          }

          const replacements: MarkdownNode[] = [];
          let cursor = 0;
          for (const match of child.value.matchAll(expression)) {
            const index = match.index;
            if (index > cursor) {
              replacements.push({ type: "text", value: child.value.slice(cursor, index) });
            }
            replacements.push({
              type: "strong",
              data: {
                hName: "mark",
                hProperties: { className: "search-highlight" },
              },
              children: [{ type: "text", value: match[0] }],
            });
            cursor = index + match[0].length;
          }
          if (cursor === 0) return child;
          if (cursor < child.value.length) {
            replacements.push({ type: "text", value: child.value.slice(cursor) });
          }
          return replacements;
        });
      };

      visit(tree);
    };
  };
}

export const TYPE_COLORS: Record<string, string> = {
  text: "#3b82f6",
  title: "#ef4444",
  table: "#22c55e",
  figure: "#a855f7",
  image: "#a855f7",
  chart: "#8b5cf6",
  code: "#64748b",
  equation: "#f59e0b",
  formula: "#f59e0b",
  interline_equation: "#f59e0b",
  list: "#0ea5e9",
  page_number: "#6b7280",
};

export function typeColor(type: string): string {
  return TYPE_COLORS[type] || "#6b7280";
}

export function isVisualBlock(block: ContentBlock): boolean {
  return block.type === "image" || block.type === "chart";
}

export function codeBlockMarkdown(codeBody: string): string {
  const trimmed = codeBody.trim();
  if (/^(?:```|~~~)/.test(trimmed)) return trimmed;
  const fence = trimmed.includes("```") ? "````" : "```";
  return `${fence}\n${trimmed}\n${fence}`;
}

export function blockSupplementalText(block: ContentBlock): string[] {
  return [
    ...new Set(
      [
        block.content,
        ...(block.image_caption ?? []),
        ...(block.image_footnote ?? []),
        ...(block.table_caption ?? []),
        ...(block.table_footnote ?? []),
        ...(block.chart_caption ?? []),
        ...(block.chart_footnote ?? []),
        ...(block.code_caption ?? []),
        ...(block.code_footnote ?? []),
      ].filter((value): value is string => Boolean(value?.trim())),
    ),
  ];
}
