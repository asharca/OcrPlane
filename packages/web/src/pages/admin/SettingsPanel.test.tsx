import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageToggle } from "@/components/ui/language-toggle";
import { I18nProvider, i18nStorageKey } from "@/contexts/I18nContext";
import { SettingsPanel } from "./SettingsPanel";

const api = vi.hoisted(() => ({
  getAdminSettings: vi.fn(),
  updateAdminSettings: vi.fn(),
  testAdminSettings: vi.fn(),
}));

vi.mock("@/api", () => api);

const settings = {
  ocr_provider: "mineru" as const,
  backend: "hybrid-auto-engine",
  lang: "ch",
  parse_method: "auto",
  formula_enable: true,
  table_enable: true,
  image_analysis: true,
  server_url: null,
  mineru_url: "http://127.0.0.1:8001",
  unlimited_ocr_url: "http://127.0.0.1:8000/v1",
  unlimited_ocr_model: "baidu/Unlimited-OCR",
  unlimited_ocr_api_key_configured: true,
  max_upload_mb: 50,
  max_keys_per_user: 5,
  registration_enabled: true,
};

const writableSettings = {
  ocr_provider: settings.ocr_provider,
  backend: settings.backend,
  lang: settings.lang,
  parse_method: settings.parse_method,
  formula_enable: settings.formula_enable,
  table_enable: settings.table_enable,
  image_analysis: settings.image_analysis,
  server_url: settings.server_url,
  mineru_url: settings.mineru_url,
  unlimited_ocr_url: settings.unlimited_ocr_url,
  unlimited_ocr_model: settings.unlimited_ocr_model,
  max_upload_mb: settings.max_upload_mb,
  max_keys_per_user: settings.max_keys_per_user,
  registration_enabled: settings.registration_enabled,
};

describe("SettingsPanel", () => {
  beforeEach(() => {
    localStorage.clear();
    api.getAdminSettings.mockReset().mockResolvedValue(settings);
    api.updateAdminSettings.mockReset().mockImplementation(async (value) => value);
    api.testAdminSettings.mockReset();
  });

  it("keeps edits local until the administrator explicitly saves", async () => {
    const user = userEvent.setup();
    render(<SettingsPanel />);

    const endpoint = await screen.findByLabelText("MineRU endpoint");
    expect(screen.getByLabelText("Unlimited-OCR endpoint")).toBeInTheDocument();
    await user.clear(endpoint);
    await user.type(endpoint, "http://mineru.internal:8001");

    expect(api.updateAdminSettings).not.toHaveBeenCalled();
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(api.updateAdminSettings).toHaveBeenCalledWith({
        ...writableSettings,
        mineru_url: "http://mineru.internal:8001",
      }),
    );
  });

  it("saves image analysis and the HTTP model endpoint", async () => {
    const user = userEvent.setup();
    const httpSettings = {
      ...settings,
      backend: "hybrid-http-client",
      server_url: null,
    };
    api.getAdminSettings.mockResolvedValueOnce(httpSettings);
    render(<SettingsPanel />);

    const endpoint = await screen.findByLabelText("Model server endpoint");
    await user.type(endpoint, "http://model.internal:30000/v1");
    await user.click(screen.getByRole("switch", { name: "Image and chart analysis" }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() =>
      expect(api.updateAdminSettings).toHaveBeenCalledWith({
        ...writableSettings,
        backend: "hybrid-http-client",
        image_analysis: false,
        server_url: "http://model.internal:30000/v1",
      }),
    );
  });

  it("clears a hidden model endpoint after switching away from an HTTP backend", async () => {
    const user = userEvent.setup();
    api.getAdminSettings.mockResolvedValueOnce({
      ...settings,
      backend: "hybrid-http-client",
      server_url: "invalid model URL",
    });
    render(<SettingsPanel />);

    await user.click(await screen.findByLabelText("Backend"));
    await user.click(
      await screen.findByRole("option", {
        name: "Hybrid Auto (next-generation multilingual accuracy)",
      }),
    );
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() =>
      expect(api.updateAdminSettings).toHaveBeenCalledWith({
        ...writableSettings,
        backend: "hybrid-auto-engine",
        server_url: null,
      }),
    );
  });

  it("switches to the local Unlimited-OCR provider and saves its configuration", async () => {
    const user = userEvent.setup();
    render(<SettingsPanel />);

    await user.click(await screen.findByLabelText("Default OCR provider"));
    await user.click(
      await screen.findByRole("option", { name: "Unlimited-OCR (OpenAI-compatible)" }),
    );

    expect(screen.getByLabelText("MineRU endpoint")).toBeInTheDocument();
    expect(screen.getByLabelText("Backend")).toBeInTheDocument();
    expect(screen.getByLabelText("Language")).toBeInTheDocument();
    expect(screen.getByText(/Unlimited-OCR directly generates Markdown/)).toBeInTheDocument();

    const endpoint = screen.getByLabelText("Unlimited-OCR endpoint");
    await user.clear(endpoint);
    await user.type(endpoint, "http://ocr-gpu.internal:8000/v1");
    const model = screen.getByLabelText("Unlimited-OCR model");
    await user.clear(model);
    await user.type(model, "Unlimited-OCR");

    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(api.updateAdminSettings).toHaveBeenCalledWith({
        ...writableSettings,
        ocr_provider: "unlimited-ocr-vllm",
        unlimited_ocr_url: "http://ocr-gpu.internal:8000/v1",
        unlimited_ocr_model: "Unlimited-OCR",
      }),
    );
  });

  it("saves a new Unlimited-OCR API key without ever filling it from the server", async () => {
    const user = userEvent.setup();
    api.getAdminSettings.mockResolvedValueOnce({
      ...settings,
      unlimited_ocr_api_key: "saved-secret",
    });
    render(<SettingsPanel />);

    const apiKey = await screen.findByLabelText("Unlimited-OCR API key");
    expect(apiKey).toHaveAttribute("type", "password");
    expect(apiKey).toHaveValue("");
    expect(screen.getByText("Configured")).toBeVisible();
    expect(screen.queryByDisplayValue("saved-secret")).not.toBeInTheDocument();

    await user.type(apiKey, "new-secret");
    expect(screen.getAllByRole("button", { name: "Test" })[1]).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() =>
      expect(api.updateAdminSettings).toHaveBeenCalledWith({
        ...writableSettings,
        unlimited_ocr_api_key: "new-secret",
      }),
    );
    expect(apiKey).toHaveValue("");
    expect(screen.queryByDisplayValue("new-secret")).not.toBeInTheDocument();

    api.testAdminSettings.mockResolvedValueOnce({
      ok: true,
      status: 200,
      latency_ms: 12,
      message: "reachable",
    });
    await user.click(screen.getAllByRole("button", { name: "Test" })[1]);
    await waitFor(() => expect(api.testAdminSettings).toHaveBeenCalledWith("unlimited-ocr-vllm"));
  });

  it("preserves the saved API key when its empty password field is submitted", async () => {
    const user = userEvent.setup();
    render(<SettingsPanel />);

    expect(await screen.findByLabelText("Unlimited-OCR API key")).toHaveValue("");
    const endpoint = screen.getByLabelText("MineRU endpoint");
    await user.clear(endpoint);
    await user.type(endpoint, "http://mineru-new.internal:8001");
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(api.updateAdminSettings).toHaveBeenCalled());
    const payload = api.updateAdminSettings.mock.calls[0][0];
    expect(payload).not.toHaveProperty("unlimited_ocr_api_key");
    expect(payload).not.toHaveProperty("clear_unlimited_ocr_api_key");
    expect(payload).not.toHaveProperty("unlimited_ocr_api_key_configured");
  });

  it("clears the saved API key only after the administrator saves the explicit action", async () => {
    const user = userEvent.setup();
    api.updateAdminSettings.mockResolvedValueOnce({
      ...settings,
      unlimited_ocr_api_key_configured: false,
    });
    render(<SettingsPanel />);

    await user.click(await screen.findByRole("button", { name: "Clear saved key" }));
    expect(screen.getByText(/will be cleared when changes are saved/)).toBeVisible();
    expect(api.updateAdminSettings).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(api.updateAdminSettings).toHaveBeenCalledWith({
        ...writableSettings,
        clear_unlimited_ocr_api_key: true,
      }),
    );
    expect(screen.getByText("Not configured")).toBeVisible();
  });

  it("validates the selected provider URL before saving", async () => {
    const user = userEvent.setup();
    render(<SettingsPanel />);

    await user.click(await screen.findByLabelText("Default OCR provider"));
    await user.click(
      await screen.findByRole("option", { name: "Unlimited-OCR (OpenAI-compatible)" }),
    );
    const endpoint = screen.getByLabelText("Unlimited-OCR endpoint");
    await user.clear(endpoint);
    await user.type(endpoint, "ftp://ocr-gpu.internal");
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    expect(
      await screen.findByText("Unlimited-OCR URL must use HTTP or HTTPS."),
    ).toBeInTheDocument();
    expect(api.updateAdminSettings).not.toHaveBeenCalled();
  });

  it("validates every configured provider URL regardless of the default", async () => {
    const user = userEvent.setup();
    render(<SettingsPanel />);

    const mineRuEndpoint = await screen.findByLabelText("MineRU endpoint");
    await user.clear(mineRuEndpoint);
    await user.type(mineRuEndpoint, "not-a-url");
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    expect(await screen.findByText("MineRU URL is not valid.")).toBeInTheDocument();
    expect(api.updateAdminSettings).not.toHaveBeenCalled();
  });

  it("tests each configured endpoint independently", async () => {
    const user = userEvent.setup();
    api.testAdminSettings.mockResolvedValue({
      ok: true,
      status: 200,
      latency_ms: 12,
      message: "reachable",
    });
    render(<SettingsPanel />);

    const testButtons = await screen.findAllByRole("button", { name: "Test" });
    expect(testButtons).toHaveLength(2);
    await user.click(testButtons[0]);
    await waitFor(() => expect(api.testAdminSettings).toHaveBeenCalledWith("mineru"));
    await user.click(testButtons[1]);
    await waitFor(() => expect(api.testAdminSettings).toHaveBeenCalledWith("unlimited-ocr-vllm"));
  });

  it("keeps an unsaved draft when the language changes", async () => {
    const user = userEvent.setup();
    render(
      <I18nProvider>
        <LanguageToggle />
        <SettingsPanel />
      </I18nProvider>,
    );

    const endpoint = await screen.findByLabelText("MineRU endpoint");
    await user.clear(endpoint);
    await user.type(endpoint, "http://unsaved.internal:8001");
    await user.click(screen.getByRole("button", { name: "Switch language to 中文" }));

    expect(screen.getByLabelText("MineRU 地址")).toHaveValue("http://unsaved.internal:8001");
    expect(screen.getByLabelText("后端")).toHaveTextContent("Hybrid Auto（新一代多语言高精度）");
    expect(screen.getByText("有未保存的更改")).toBeVisible();
    expect(api.getAdminSettings).toHaveBeenCalledTimes(1);
  });

  it("localizes connection status instead of displaying the server's English message", async () => {
    localStorage.setItem(i18nStorageKey, "zh-CN");
    const user = userEvent.setup();
    api.testAdminSettings.mockResolvedValue({
      ok: true,
      status: 200,
      latency_ms: 12,
      message: "MineRU is reachable (HTTP 200)",
    });
    render(
      <I18nProvider>
        <SettingsPanel />
      </I18nProvider>,
    );

    const testButtons = await screen.findAllByRole("button", { name: "测试" });
    await user.click(testButtons[0]);

    expect(await screen.findByText(/连接成功 · HTTP 200 · 12 ms/)).toBeVisible();
    expect(screen.queryByText(/is reachable/)).not.toBeInTheDocument();
  });
});
