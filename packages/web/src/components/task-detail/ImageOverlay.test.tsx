import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { I18nProvider, i18nStorageKey } from "@/contexts/I18nContext";
import { ImageOverlay } from "./ImageOverlay";

describe("ImageOverlay", () => {
  beforeEach(() => localStorage.clear());

  it("localizes the image loading state", () => {
    localStorage.setItem(i18nStorageKey, "zh-CN");
    render(
      <I18nProvider>
        <ImageOverlay
          src="/pending-image.png"
          blocks={[]}
          activeIndex={null}
          onHover={() => undefined}
          onClick={() => undefined}
          rotation={0}
        />
      </I18nProvider>,
    );

    expect(screen.getByText("正在加载图片…")).toBeVisible();
    expect(screen.queryByText("Loading image...")).not.toBeInTheDocument();
  });
});
