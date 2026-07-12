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
});
