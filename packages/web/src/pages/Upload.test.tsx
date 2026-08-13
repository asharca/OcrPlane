import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageToggle } from "@/components/ui/language-toggle";
import { I18nProvider, i18nStorageKey } from "@/contexts/I18nContext";
import UploadPage from "./Upload";

const api = vi.hoisted(() => ({
  getOcrOptions: vi.fn(),
  uploadFile: vi.fn(),
}));

vi.mock("../api.ts", () => api);

describe("UploadPage OCR selection", () => {
  beforeEach(() => {
    localStorage.clear();
    api.getOcrOptions.mockReset().mockResolvedValue({
      default_provider: "mineru",
      default_model: "pipeline",
      providers: [
        {
          id: "mineru",
          label: "MineRU",
          models: ["pipeline", "hybrid-auto-engine"],
          default_model: "pipeline",
          allow_custom_model: false,
        },
        {
          id: "unlimited-ocr-vllm",
          label: "Unlimited-OCR (OpenAI-compatible)",
          models: ["baidu/Unlimited-OCR"],
          default_model: "baidu/Unlimited-OCR",
          allow_custom_model: true,
        },
      ],
    });
    api.uploadFile.mockReset().mockResolvedValue({ id: "task-1" });
  });

  it("uploads with the catalog's selected provider and model", async () => {
    const { container } = render(
      <MemoryRouter>
        <UploadPage />
      </MemoryRouter>,
    );

    await waitFor(() => expect(api.getOcrOptions).toHaveBeenCalledOnce());
    expect(screen.getByRole("link", { name: /github.com\/opendatalab\/MinerU/ })).toHaveAttribute(
      "href",
      "https://github.com/opendatalab/MinerU",
    );
    const input = container.querySelector<HTMLInputElement>('input[type="file"]');
    if (!input) throw new Error("Expected the file picker");
    const file = new File(["document"], "invoice.pdf", { type: "application/pdf" });
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() =>
      expect(api.uploadFile).toHaveBeenCalledWith(file, {
        ocr_provider: "mineru",
        ocr_model: "pipeline",
      }),
    );
  });

  it("renders the upload workflow in Chinese when Chinese is selected", async () => {
    localStorage.setItem(i18nStorageKey, "zh-CN");
    render(
      <I18nProvider>
        <MemoryRouter>
          <UploadPage />
        </MemoryRouter>
      </I18nProvider>,
    );

    expect(await screen.findByRole("heading", { name: "上传文档" })).toBeVisible();
    expect(screen.getByText("OCR 服务")).toBeVisible();
    expect(screen.getByText("此选择仅用于下一次上传。")).toBeVisible();
  });

  it("preserves a custom provider and model when the language changes", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <I18nProvider>
        <MemoryRouter>
          <LanguageToggle />
          <UploadPage />
        </MemoryRouter>
      </I18nProvider>,
    );

    await user.click(await screen.findByLabelText("OCR provider"));
    await user.click(
      await screen.findByRole("option", { name: "Unlimited-OCR (OpenAI-compatible)" }),
    );
    expect(screen.getByRole("link", { name: /github.com\/baidu\/Unlimited-OCR/ })).toHaveAttribute(
      "href",
      "https://github.com/baidu/Unlimited-OCR",
    );
    expect(
      screen.getByRole("link", { name: /huggingface.co\/baidu\/Unlimited-OCR/ }),
    ).toHaveAttribute("href", "https://huggingface.co/baidu/Unlimited-OCR");
    const model = screen.getByLabelText("OCR model");
    await user.clear(model);
    await user.type(model, "custom/ocr-model");
    expect(
      screen.queryByRole("link", { name: /huggingface.co\/baidu\/Unlimited-OCR/ }),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Switch language to 中文" }));
    expect(screen.getByLabelText("OCR 模型")).toHaveValue("custom/ocr-model");
    expect(screen.getByLabelText("OCR 服务")).toHaveTextContent("Unlimited-OCR（OpenAI 兼容）");
    expect(api.getOcrOptions).toHaveBeenCalledTimes(1);

    const input = container.querySelector<HTMLInputElement>('input[type="file"]');
    if (!input) throw new Error("Expected the file picker");
    const file = new File(["document"], "invoice.pdf", { type: "application/pdf" });
    fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() =>
      expect(api.uploadFile).toHaveBeenCalledWith(file, {
        ocr_provider: "unlimited-ocr-vllm",
        ocr_model: "custom/ocr-model",
      }),
    );
  });
});
