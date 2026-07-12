import { describe, expect, it } from "vitest";
import { sanitizeTableHtml } from "./sanitize";

describe("sanitizeTableHtml", () => {
  it("keeps table structure and strips executable markup", () => {
    const clean = sanitizeTableHtml(
      '<table><tr><td colspan="2" onclick="alert(1)">value<script>alert(2)</script></td></tr></table>',
    );
    expect(clean).toContain("<table>");
    expect(clean).toContain('colspan="2"');
    expect(clean).not.toContain("onclick");
    expect(clean).not.toContain("<script");
  });
});
