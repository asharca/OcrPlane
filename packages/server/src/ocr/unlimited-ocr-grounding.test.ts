import { describe, expect, it } from "bun:test";
import {
  parseUnlimitedOcrGrounding,
  stripUnlimitedOcrGrounding,
} from "./unlimited-ocr-grounding.ts";

describe("Unlimited-OCR grounding parser", () => {
  it("treats official reference values as labels and associates following Markdown", () => {
    const raw = [
      "<|ref|>title<|/ref|><|det|>[[10, 20, 400, 80]]<|/det|># Invoice",
      "",
      "<|ref|>text<|/ref|><|det|>[[20, 100, 350, 150]]<|/det|>Total: ¥12",
    ].join("\n");

    const parsed = parseUnlimitedOcrGrounding(raw, 3);
    expect(parsed.markdown).toBe("# Invoice\n\nTotal: ¥12");
    expect(parsed.contentList).toEqual([
      {
        type: "title",
        bbox: [10, 20, 400, 80],
        page_idx: 3,
        text: "# Invoice",
        text_level: 1,
      },
      {
        type: "text",
        bbox: [20, 100, 350, 150],
        page_idx: 3,
        text: "Total: ¥12",
      },
    ]);
  });

  it("supports label-first detection tokens and table content", () => {
    const raw = [
      "<|det|>title [50, 10, 900, 90]<|/det|># Quarterly report",
      "",
      "<|det|>table [[40, 120, 960, 800]]<|/det|><table><tr><td>A</td></tr></table>",
    ].join("\n");

    const parsed = parseUnlimitedOcrGrounding(raw);
    expect(parsed.markdown).toBe("# Quarterly report\n\n<table><tr><td>A</td></tr></table>");
    expect(parsed.contentList[0]).toMatchObject({
      type: "title",
      bbox: [50, 10, 900, 90],
      text: "# Quarterly report",
    });
    expect(parsed.contentList[1]).toMatchObject({
      type: "table",
      bbox: [40, 120, 960, 800],
      table_body: "<table><tr><td>A</td></tr></table>",
    });
  });

  it("unions multiple boxes without losing their normalized coordinate system", () => {
    const parsed = parseUnlimitedOcrGrounding(
      "<|ref|>text<|/ref|><|det|>[[10,20,50,40],[12,50,80,75]]<|/det|>two lines",
    );
    expect(parsed.contentList[0]?.bbox).toEqual([10, 20, 80, 75]);
    expect(parsed.contentList[0]?.text).toBe("two lines");
  });

  it("rejects malformed, trailing-code, reversed, and out-of-range coordinates", () => {
    const raw = [
      "<|det|>text [0,0,10,10];globalThis.compromised=true<|/det|>safe",
      "<|det|>text [50,50,20,20]<|/det|>reversed",
      "<|det|>text [0,0,1001,1000]<|/det|>outside",
    ].join("\n");

    const parsed = parseUnlimitedOcrGrounding(raw);
    expect(parsed.contentList).toEqual([]);
    expect(parsed.markdown).toBe("safe\nreversed\noutside");
    expect((globalThis as Record<string, unknown>).compromised).toBeUndefined();
  });

  it("removes the model end token and excess blank lines", () => {
    expect(
      stripUnlimitedOcrGrounding(
        "<|ref|>text<|/ref|><|det|>[[0,0,1,1]]<|/det|>hello\n\n\n\nworld<｜end▁of▁sentence｜>",
      ),
    ).toBe("hello\n\nworld");
  });

  it("keeps image grounding as a positioned block without leaking its label into Markdown", () => {
    const parsed = parseUnlimitedOcrGrounding(
      "before\n<|ref|>image<|/ref|><|det|>[[10,20,300,400]]<|/det|>\n<|ref|>text<|/ref|><|det|>[[10,420,300,480]]<|/det|>after",
    );

    expect(parsed.markdown).toBe("before\n\nafter");
    expect(parsed.contentList).toEqual([
      { type: "image", bbox: [10, 20, 300, 400], page_idx: 0 },
      { type: "text", bbox: [10, 420, 300, 480], page_idx: 0, text: "after" },
    ]);
  });
});
