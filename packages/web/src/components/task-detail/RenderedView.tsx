import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/contexts/I18nContext";
import { sanitizeTableHtml } from "@/lib/sanitize";
import type { ContentBlock } from "../../api.ts";
import {
  blockSupplementalText,
  codeBlockMarkdown,
  createSearchHighlightPlugin,
  isVisualBlock,
} from "./utils.tsx";

interface RenderedViewProps {
  blocks: ContentBlock[];
  resultMd: string | null;
  editing: boolean;
  editMd: string;
  onEditMdChange: (md: string) => void;
  searchQuery?: string;
}

export function RenderedView({
  blocks,
  resultMd,
  editing,
  editMd,
  onEditMdChange,
  searchQuery,
}: RenderedViewProps) {
  const { t } = useI18n();
  if (editing) {
    return (
      <Textarea
        value={editMd}
        onChange={(e) => onEditMdChange(e.target.value)}
        className="min-h-[600px] font-mono text-sm leading-relaxed resize-none"
        placeholder={t("task.editPlaceholder")}
      />
    );
  }

  if (blocks.length === 0 && !resultMd) {
    return <div className="text-center py-12 text-muted-foreground">{t("task.noResult")}</div>;
  }

  if (resultMd) {
    const searchPlugin = searchQuery ? createSearchHighlightPlugin(searchQuery) : null;
    return (
      <article className="rendered-md max-w-none prose-container">
        <Markdown remarkPlugins={searchPlugin ? [remarkGfm, searchPlugin] : [remarkGfm]}>
          {resultMd}
        </Markdown>
      </article>
    );
  }

  return (
    <article className="rendered-md max-w-none prose-container">
      {blocks.map((block, i) => {
        if (isVisualBlock(block)) {
          const supplemental = blockSupplementalText(block);
          if (!block.img_url && supplemental.length === 0) return null;
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: block list is stable for a given task
            <figure key={i} className="my-4">
              {block.img_url && (
                <img
                  src={block.img_url}
                  alt={
                    block.img_path ||
                    (block.type === "image" ? t("task.extractedImage") : `extracted ${block.type}`)
                  }
                  className="h-auto max-w-full rounded-lg"
                />
              )}
              {supplemental.map((text) => (
                <figcaption key={text} className="mt-2 text-sm text-muted-foreground">
                  <Markdown remarkPlugins={[remarkGfm]}>{text}</Markdown>
                </figcaption>
              ))}
            </figure>
          );
        }
        if (block.type === "table" && block.table_body) {
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: block list is stable for a given task
            <div key={i} className="my-4 space-y-2">
              <div
                className="overflow-x-auto"
                // biome-ignore lint/security/noDangerouslySetInnerHtml: server-provided sanitized table HTML
                dangerouslySetInnerHTML={{ __html: sanitizeTableHtml(block.table_body) }}
              />
              {blockSupplementalText(block).map((text) => (
                <Markdown key={text} remarkPlugins={[remarkGfm]}>
                  {text}
                </Markdown>
              ))}
            </div>
          );
        }
        if (block.type === "code" && block.code_body) {
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: block list is stable for a given task
            <div key={i} className="my-3 space-y-2">
              <Markdown remarkPlugins={[remarkGfm]}>{codeBlockMarkdown(block.code_body)}</Markdown>
              {blockSupplementalText(block).map((text) => (
                <Markdown key={text} remarkPlugins={[remarkGfm]}>
                  {text}
                </Markdown>
              ))}
            </div>
          );
        }
        if (block.list_items?.length) {
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: block list is stable for a given task
            <ul key={i} className="list-disc pl-6 space-y-1 my-3">
              {block.list_items.map((item, li) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: list items are stable
                <li key={li}>{item}</li>
              ))}
            </ul>
          );
        }
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: block list is stable for a given task
          <Markdown key={i} remarkPlugins={[remarkGfm]}>
            {block.text || block.code_body || block.content || ""}
          </Markdown>
        );
      })}
    </article>
  );
}
