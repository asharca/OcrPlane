import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SettingsPanel } from "./SettingsPanel";

const api = vi.hoisted(() => ({
  getAdminSettings: vi.fn(),
  updateAdminSettings: vi.fn(),
  testAdminSettings: vi.fn(),
}));

vi.mock("@/api", () => api);

const settings = {
  backend: "hybrid-auto-engine",
  lang: "ch",
  parse_method: "auto",
  formula_enable: true,
  table_enable: true,
  image_analysis: true,
  server_url: null,
  mineru_url: "http://127.0.0.1:8001",
  max_upload_mb: 50,
  max_keys_per_user: 5,
  registration_enabled: true,
};

describe("SettingsPanel", () => {
  beforeEach(() => {
    api.getAdminSettings.mockReset().mockResolvedValue(settings);
    api.updateAdminSettings.mockReset().mockImplementation(async (value) => value);
    api.testAdminSettings.mockReset();
  });

  it("keeps edits local until the administrator explicitly saves", async () => {
    const user = userEvent.setup();
    render(<SettingsPanel />);

    const endpoint = await screen.findByLabelText("MineRU endpoint");
    await user.clear(endpoint);
    await user.type(endpoint, "http://mineru.internal:8001");

    expect(api.updateAdminSettings).not.toHaveBeenCalled();
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(api.updateAdminSettings).toHaveBeenCalledWith({
        ...settings,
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
        ...httpSettings,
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
    await user.click(await screen.findByText("Hybrid Auto (新一代多语言高精度)"));
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() =>
      expect(api.updateAdminSettings).toHaveBeenCalledWith({
        ...settings,
        backend: "hybrid-auto-engine",
        server_url: null,
      }),
    );
  });
});
