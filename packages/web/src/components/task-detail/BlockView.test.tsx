import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { I18nProvider, i18nStorageKey } from "@/contexts/I18nContext";
import type { ContentBlock } from "../../api.ts";
import { BlockView } from "./BlockView";

const blocks: ContentBlock[] = [
  { type: "text", text: "first", bbox: [0, 0, 1, 1], page_idx: 0 },
  { type: "text", text: "second", bbox: [0, 0, 1, 1], page_idx: 0 },
];

function noop() {}

function refs() {
  return { current: new Map<number, HTMLDivElement>() };
}

describe("BlockView", () => {
  it("rings exactly the active block", () => {
    const { container } = render(
      <BlockView
        blocks={blocks}
        activeBlock={0}
        blockRefs={refs()}
        onBlockHover={noop}
        editing={false}
        editBlocks={[]}
        onEditBlock={noop}
      />,
    );
    expect(container.querySelectorAll(".ring-2").length).toBe(1);
  });

  it("rings no block when none is active", () => {
    const { container } = render(
      <BlockView
        blocks={blocks}
        activeBlock={null}
        blockRefs={refs()}
        onBlockHover={noop}
        editing={false}
        editBlocks={[]}
        onEditBlock={noop}
      />,
    );
    expect(container.querySelectorAll(".ring-2").length).toBe(0);
  });

  it("shows an empty message when there are no blocks", () => {
    const { getByText } = render(
      <BlockView
        blocks={[]}
        activeBlock={null}
        blockRefs={refs()}
        onBlockHover={noop}
        editing={false}
        editBlocks={[]}
        onEditBlock={noop}
      />,
    );
    expect(getByText("No regions detected")).toBeInTheDocument();
  });

  it("renders MineRU image-analysis content for chart blocks", () => {
    const { getByText, getByRole } = render(
      <BlockView
        blocks={[
          {
            type: "chart",
            bbox: [0, 0, 1, 1],
            page_idx: 0,
            img_path: "images/chart.png",
            img_url: "/files/img/chart.png",
            content: "Revenue increased by 20%.",
            chart_caption: ["Quarterly revenue"],
          },
        ]}
        activeBlock={null}
        blockRefs={refs()}
        onBlockHover={noop}
        editing={false}
        editBlocks={[]}
        onEditBlock={noop}
      />,
    );

    expect(getByRole("img", { name: "images/chart.png" })).toBeInTheDocument();
    expect(getByText("Revenue increased by 20%.")).toBeInTheDocument();
    expect(getByText("Quarterly revenue")).toBeInTheDocument();
  });

  it("renders Office index items and code annotations", () => {
    const { getByText } = render(
      <BlockView
        blocks={[
          { type: "index", list_items: ["Chapter one", "Chapter two"] },
          {
            type: "code",
            code_body: "```js\nconsole.log('hello')\n```",
            code_caption: ["Example code"],
            code_footnote: ["Runs in JavaScript"],
          },
        ]}
        activeBlock={null}
        blockRefs={refs()}
        onBlockHover={noop}
        editing={false}
        editBlocks={[]}
        onEditBlock={noop}
      />,
    );

    expect(getByText("Chapter one")).toBeInTheDocument();
    expect(getByText("Chapter two")).toBeInTheDocument();
    expect(getByText("Example code")).toBeInTheDocument();
    expect(getByText("Runs in JavaScript")).toBeInTheDocument();
  });

  it("allows equation blocks to be edited", () => {
    const { getByRole } = render(
      <BlockView
        blocks={[]}
        activeBlock={null}
        blockRefs={refs()}
        onBlockHover={noop}
        editing={true}
        editBlocks={[{ type: "equation", text: "x^2" }]}
        onEditBlock={noop}
      />,
    );

    expect(getByRole("textbox")).toHaveValue("x^2");
  });

  it("localizes block types and the default copy action", () => {
    localStorage.setItem(i18nStorageKey, "zh-CN");
    render(
      <I18nProvider>
        <BlockView
          blocks={blocks.slice(0, 1)}
          activeBlock={null}
          blockRefs={refs()}
          onBlockHover={noop}
          editing={false}
          editBlocks={[]}
          onEditBlock={noop}
        />
      </I18nProvider>,
    );

    expect(screen.getByText("文本")).toBeVisible();
    expect(screen.getByRole("button", { name: "复制" })).toBeVisible();
  });
});
