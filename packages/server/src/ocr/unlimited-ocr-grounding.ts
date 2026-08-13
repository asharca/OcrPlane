import type { ContentBlock } from "../db.ts";

const REFERENCE_DETECTION_TOKEN = /<\|ref\|>[\s\S]*?<\|\/ref\|>\s*<\|det\|>[\s\S]*?<\|\/det\|>/g;
const DETECTION_TOKEN = /<\|det\|>[\s\S]*?<\|\/det\|>/g;
const REFERENCE_TOKEN = /<\|ref\|>[\s\S]*?<\|\/ref\|>/g;
const GROUNDING_PAIR =
  /<\|ref\|>([\s\S]*?)<\|\/ref\|>\s*<\|det\|>([\s\S]*?)<\|\/det\|>|<\|det\|>([\s\S]*?)<\|\/det\|>/g;
const MODEL_END_TOKEN = /<｜end▁of▁sentence｜>|<\|end▁of▁sentence\|>/g;

interface GroundingMatch {
  start: number;
  end: number;
  referenceLabel?: string;
  detectionText: string;
}

interface ParsedDetection {
  typeLabel?: string;
  bbox: [number, number, number, number];
}

export interface ParsedUnlimitedOcrGrounding {
  markdown: string;
  contentList: ContentBlock[];
}

/**
 * Mirror the model's result.md post-processing: reference text is a block
 * label (for example `title` or `text`), not document content, so remove the
 * complete grounding pair and retain the Markdown that follows it.
 */
export function stripUnlimitedOcrGrounding(text: string): string {
  return text
    .replace(REFERENCE_DETECTION_TOKEN, "")
    .replace(DETECTION_TOKEN, "")
    .replace(REFERENCE_TOKEN, "")
    .replace(MODEL_END_TOKEN, "")
    .replaceAll("\\coloneqq", ":=")
    .replaceAll("\\eqqcolon", "=:")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Parse the model's normalized 0..1000 boxes using JSON only (never eval). */
function parseDetection(text: string): ParsedDetection | null {
  const trimmed = text.trim();
  const jsonStart = trimmed.indexOf("[");
  if (jsonStart < 0) return null;

  const typeLabel = normalizeTypeLabel(trimmed.slice(0, jsonStart));
  let parsed: unknown;
  try {
    // Requiring JSON.parse to consume the complete suffix also rejects model
    // output with trailing expressions or executable-looking text.
    parsed = JSON.parse(trimmed.slice(jsonStart));
  } catch {
    return null;
  }

  const boxes: [number, number, number, number][] = [];
  const pending: unknown[] = [parsed];
  let inspected = 0;

  while (pending.length > 0 && inspected < 256) {
    inspected += 1;
    const value = pending.pop();
    if (!Array.isArray(value)) continue;
    if (isNormalizedBox(value)) {
      boxes.push(value);
      continue;
    }
    for (let index = value.length - 1; index >= 0; index -= 1) {
      pending.push(value[index]);
    }
  }

  if (boxes.length === 0) return null;
  return {
    ...(typeLabel ? { typeLabel } : {}),
    bbox: unionBoxes(boxes),
  };
}

function isNormalizedBox(value: unknown[]): value is [number, number, number, number] {
  if (value.length !== 4) return false;
  if (!value.every((coordinate) => typeof coordinate === "number" && Number.isFinite(coordinate))) {
    return false;
  }
  const [x0, y0, x1, y1] = value as [number, number, number, number];
  return x0 >= 0 && y0 >= 0 && x1 <= 1000 && y1 <= 1000 && x0 <= x1 && y0 <= y1;
}

function unionBoxes(boxes: [number, number, number, number][]): [number, number, number, number] {
  const first = boxes[0];
  if (!first) throw new TypeError("At least one box is required");
  return boxes.reduce<[number, number, number, number]>(
    (union, box) => [
      Math.min(union[0], box[0]),
      Math.min(union[1], box[1]),
      Math.max(union[2], box[2]),
      Math.max(union[3], box[3]),
    ],
    [...first],
  );
}

function normalizeTypeLabel(label: string): string | undefined {
  const normalized = label
    .trim()
    .replace(/[:：]+$/, "")
    .toLowerCase()
    .replace(/[\s-]+/g, "_")
    .replace(/[^a-z0-9_]/g, "")
    .slice(0, 64);
  return normalized || undefined;
}

const TYPE_ALIASES: Record<string, string> = {
  body: "text",
  paragraph: "text",
  plain_text: "text",
  heading: "title",
  header: "title",
  document_title: "title",
  page_header: "title",
  figure: "image",
  picture: "image",
  non_text: "image",
  equation: "formula",
  interline_equation: "formula",
  list_item: "list",
};

function inferBlockType(label: string | undefined, content: string): string {
  if (label) return TYPE_ALIASES[label] ?? label;
  if (/^#{1,6}\s/.test(content)) return "title";
  if (/<table(?:\s|>)/i.test(content)) return "table";
  if (/^\s*(?:[-*+]\s+|\d+[.)]\s+)/m.test(content)) return "list";
  if (/^\s*(?:\$\$[\s\S]*\$\$|\\\[[\s\S]*\\\])\s*$/.test(content)) return "formula";
  if (/^\s*(?:\[Non-Text\]|image|figure)\s*$/i.test(content)) return "image";
  return "text";
}

function contentBlock(parsed: ParsedDetection, content: string, pageIndex: number): ContentBlock {
  const type = inferBlockType(parsed.typeLabel, content);
  const block: ContentBlock = { type, bbox: parsed.bbox, page_idx: pageIndex };

  // The image label describes the detected region. The official postprocessor
  // crops it into a separate asset; OcrPlane instead keeps the positioned
  // image block so its existing page renderer can use the source document.
  if (type === "image") return block;
  if (type === "table" && content) block.table_body = content;
  if (type === "list" && content) {
    const items = content
      .split(/\r?\n/)
      .map((line) => line.replace(/^\s*(?:[-*+]\s+|\d+[.)]\s+)/, "").trim())
      .filter(Boolean);
    if (items.length > 0) block.list_items = items;
  }
  if (content) block.text = content;

  const heading = content.match(/^\s*(#{1,6})\s/);
  const headingMarks = heading?.[1];
  if (type === "title" && headingMarks) block.text_level = headingMarks.length;
  return block;
}

/**
 * Produce clean Markdown and OcrPlane ContentBlocks from the official
 * `<ref>type</ref><det>[[box]]</det>content` output and the alternate
 * `<det>type [box]</det>content` form accepted by the model helper.
 */
export function parseUnlimitedOcrGrounding(
  rawText: string,
  pageIndex = 0,
): ParsedUnlimitedOcrGrounding {
  const matches: GroundingMatch[] = [];
  for (const match of rawText.matchAll(GROUNDING_PAIR)) {
    matches.push({
      start: match.index,
      end: match.index + match[0].length,
      ...(match[1] !== undefined ? { referenceLabel: match[1] } : {}),
      detectionText: match[2] ?? match[3] ?? "",
    });
  }

  const contentList: ContentBlock[] = [];
  for (const [index, match] of matches.entries()) {
    const detection = parseDetection(match.detectionText);
    if (!detection) continue;
    const referenceType = normalizeTypeLabel(match.referenceLabel ?? "");
    const parsed = referenceType ? { ...detection, typeLabel: referenceType } : detection;

    const followingEnd = matches[index + 1]?.start ?? rawText.length;
    const sourceContent = rawText.slice(match.end, followingEnd);
    const content = stripUnlimitedOcrGrounding(sourceContent);
    contentList.push(contentBlock(parsed, content, pageIndex));
  }

  return {
    markdown: stripUnlimitedOcrGrounding(rawText),
    contentList,
  };
}
