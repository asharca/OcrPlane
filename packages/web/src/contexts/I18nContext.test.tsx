import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { I18nProvider, i18nStorageKey, useI18n } from "./I18nContext";

function Consumer() {
  const { locale, setLocale, t } = useI18n();
  return (
    <div>
      <span data-testid="locale">{locale}</span>
      <span>{t("upload.title")}</span>
      <button type="button" onClick={() => setLocale(locale === "en" ? "zh-CN" : "en")}>
        switch
      </button>
    </div>
  );
}

function setBrowserLanguages(languages: string[]) {
  Object.defineProperty(navigator, "languages", { configurable: true, value: languages });
  Object.defineProperty(navigator, "language", {
    configurable: true,
    value: languages[0] || "en",
  });
}

describe("I18nProvider", () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.lang = "en";
    setBrowserLanguages(["en-US"]);
  });

  it("defaults to Chinese for a Chinese browser and updates the document language", () => {
    setBrowserLanguages(["zh-CN", "en"]);
    render(
      <I18nProvider>
        <Consumer />
      </I18nProvider>,
    );

    expect(screen.getByTestId("locale")).toHaveTextContent("zh-CN");
    expect(screen.getByText("上传文档")).toBeVisible();
    expect(document.documentElement.lang).toBe("zh-CN");
  });

  it("uses the first supported browser language in preference order", () => {
    setBrowserLanguages(["en-US", "zh-CN"]);
    render(
      <I18nProvider>
        <Consumer />
      </I18nProvider>,
    );

    expect(screen.getByTestId("locale")).toHaveTextContent("en");
    expect(screen.getByText("Upload document")).toBeVisible();
    expect(document.documentElement.lang).toBe("en");
  });

  it("persists a language switch and gives stored preference priority", async () => {
    localStorage.setItem(i18nStorageKey, "zh-CN");
    const user = userEvent.setup();
    render(
      <I18nProvider>
        <Consumer />
      </I18nProvider>,
    );

    expect(screen.getByText("上传文档")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "switch" }));
    expect(screen.getByText("Upload document")).toBeVisible();
    expect(localStorage.getItem(i18nStorageKey)).toBe("en");
    expect(document.documentElement.lang).toBe("en");
  });
});
