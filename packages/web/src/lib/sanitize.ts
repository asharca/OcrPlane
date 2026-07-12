import DOMPurify from "dompurify";

const TABLE_TAGS = [
  "table",
  "caption",
  "colgroup",
  "col",
  "thead",
  "tbody",
  "tfoot",
  "tr",
  "th",
  "td",
  "p",
  "br",
  "strong",
  "em",
  "sup",
  "sub",
] as const;

const TABLE_ATTRIBUTES = ["colspan", "rowspan", "scope", "abbr"] as const;

export function sanitizeTableHtml(html: string): string {
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS: [...TABLE_TAGS],
    ALLOWED_ATTR: [...TABLE_ATTRIBUTES],
  });
}
