import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { type MessageKey, useI18n } from "@/contexts/I18nContext";
import { sanitizeTableHtml } from "@/lib/sanitize";
import { cn } from "@/lib/utils";
import type { ContentBlock } from "../../api.ts";
import { CopyButton } from "./CopyButton.tsx";
import {
  blockSupplementalText,
  codeBlockMarkdown,
  HighlightText,
  isVisualBlock,
  typeColor,
} from "./utils.tsx";

const BLOCK_TYPE_KEYS: Partial<Record<string, MessageKey>> = {
  text: "task.blockType.text",
  title: "task.blockType.title",
  formula: "task.blockType.formula",
  interline_equation: "task.blockType.interlineEquation",
  image: "task.blockType.image",
  table: "task.blockType.table",
  list: "task.blockType.list",
};

interface BlockViewProps {
  blocks: ContentBlock[];
  activeBlock: number | null;
  blockRefs: React.RefObject<Map<number, HTMLDivElement>>;
  onBlockHover: (i: number | null) => void;
  editing: boolean;
  editBlocks: ContentBlock[];
  onEditBlock: (index: number, text: string) => void;
  searchQuery?: string;
}

export function BlockView({
  blocks,
  activeBlock,
  blockRefs,
  onBlockHover,
  editing,
  editBlocks,
  onEditBlock,
  searchQuery,
}: BlockViewProps) {
  const { t } = useI18n();
  const displayBlocks = editing ? editBlocks : blocks;

  if (displayBlocks.length === 0) {
    return <div className="text-center py-12 text-muted-foreground">{t("task.noRegions")}</div>;
  }

  return (
    <div className="flex flex-col gap-1">
      {displayBlocks.map((block, i) => {
        const blockTypeKey = BLOCK_TYPE_KEYS[block.type];
        return (
          // biome-ignore lint/a11y/noStaticElementInteractions: highlight-on-hover for visual sync with PDF overlay
          <div
            // biome-ignore lint/suspicious/noArrayIndexKey: block list is stable for a given task
            key={i}
            ref={(el) => {
              if (el) blockRefs.current?.set(i, el);
              else blockRefs.current?.delete(i);
            }}
            className={cn(
              "px-4 py-3 rounded-lg border transition-all",
              activeBlock === i
                ? "bg-primary/5 ring-2 ring-primary/60 border-transparent"
                : "border-transparent hover:bg-muted/50",
            )}
            onMouseEnter={() => onBlockHover(i)}
            onMouseLeave={() => onBlockHover(null)}
          >
            <div className="flex items-center gap-2 mb-1">
              <span
                className="inline-flex items-center justify-center w-5 h-5 rounded text-[10px] font-bold text-white shrink-0"
                style={{ background: typeColor(block.type) }}
              >
                {i + 1}
              </span>
              <Badge
                variant="secondary"
                className={cn(
                  "text-[10px] font-semibold uppercase px-1.5 py-0",
                  `block-type-${block.type}`,
                )}
              >
                {blockTypeKey ? t(blockTypeKey) : block.type}
                {block.text_level ? ` h${block.text_level}` : ""}
                {block.sub_type ? ` / ${block.sub_type}` : ""}
              </Badge>
              {!editing && (block.text || block.code_body || block.content || block.list_items) && (
                <span className="ml-auto">
                  <CopyButton
                    text={
                      block.text ||
                      block.code_body ||
                      block.content ||
                      (block.list_items ?? []).join("\n")
                    }
                  />
                </span>
              )}
            </div>

            <div className="text-sm leading-relaxed pl-7">
              {editing &&
              (block.type === "text" ||
                block.type === "title" ||
                block.type === "formula" ||
                block.type === "equation" ||
                block.type === "interline_equation" ||
                block.type === "code") ? (
                <Textarea
                  value={block.type === "code" ? block.code_body || "" : block.text || ""}
                  onChange={(e) => onEditBlock(i, e.target.value)}
                  className="min-h-[40px] text-sm resize-none"
                  rows={Math.max(
                    1,
                    (block.type === "code" ? block.code_body || "" : block.text || "").split("\n")
                      .length,
                  )}
                />
              ) : editing && block.list_items !== undefined ? (
                <Textarea
                  value={block.list_items.join("\n")}
                  onChange={(e) => onEditBlock(i, e.target.value)}
                  className="min-h-[40px] text-sm resize-none"
                  rows={Math.max(1, block.list_items.length)}
                />
              ) : (
                <div className="rendered-md">
                  {isVisualBlock(block) ? (
                    <div className="space-y-2">
                      {block.img_url ? (
                        <img
                          src={block.img_url}
                          alt={
                            block.img_path ||
                            (block.type === "image"
                              ? t("task.extractedImage")
                              : `extracted ${block.type}`)
                          }
                          className="h-auto max-w-full rounded"
                        />
                      ) : (
                        <em className="text-muted-foreground">{t("task.imageRegion")}</em>
                      )}
                      {blockSupplementalText(block).map((text) => (
                        <Markdown key={text} remarkPlugins={[remarkGfm]}>
                          {text}
                        </Markdown>
                      ))}
                    </div>
                  ) : block.type === "table" && block.table_body ? (
                    <div className="space-y-2">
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
                  ) : block.type === "code" && block.code_body ? (
                    <div className="space-y-2">
                      <Markdown remarkPlugins={[remarkGfm]}>
                        {codeBlockMarkdown(block.code_body)}
                      </Markdown>
                      {blockSupplementalText(block).map((text) => (
                        <Markdown key={text} remarkPlugins={[remarkGfm]}>
                          {text}
                        </Markdown>
                      ))}
                    </div>
                  ) : block.list_items?.length ? (
                    <ul className="list-disc pl-5 space-y-1">
                      {block.list_items.map((item, li) => (
                        // biome-ignore lint/suspicious/noArrayIndexKey: list items are stable
                        <li key={li}>
                          {searchQuery ? <HighlightText text={item} query={searchQuery} /> : item}
                        </li>
                      ))}
                    </ul>
                  ) : searchQuery && block.text ? (
                    <p className="whitespace-pre-wrap text-sm leading-relaxed">
                      <HighlightText text={block.text} query={searchQuery} />
                    </p>
                  ) : (
                    <Markdown remarkPlugins={[remarkGfm]}>
                      {block.text || block.code_body || block.content || ""}
                    </Markdown>
                  )}
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
