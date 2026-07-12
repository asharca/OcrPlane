import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import KeysPage from "./Keys";

const api = vi.hoisted(() => ({
  listApiKeys: vi.fn(),
  createApiKey: vi.fn(),
  revokeApiKey: vi.fn(),
}));

vi.mock("@/api", () => api);

describe("KeysPage", () => {
  beforeEach(() => {
    api.listApiKeys.mockReset().mockResolvedValue([]);
    api.createApiKey.mockReset().mockResolvedValue({ key: "mk_secret_value", prefix: "mk_secret" });
    api.revokeApiKey.mockReset();
  });

  it("creates a key, reveals it once, and uses the public parse endpoint", async () => {
    const user = userEvent.setup();
    render(<KeysPage />);

    expect(await screen.findByText("No API keys")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Key name"), "worker");
    await user.click(screen.getByRole("button", { name: "Create key" }));

    await waitFor(() => expect(api.createApiKey).toHaveBeenCalledWith("worker"));
    expect(await screen.findByLabelText("New API key")).toHaveValue("mk_secret_value");
    const snippets = screen.getAllByText((content) => content.includes("/api/parse"));
    expect(snippets.length).toBeGreaterThan(0);
    expect(snippets[0]).toHaveTextContent("Authorization: Bearer mk_secret_value");
    expect(snippets[0]).not.toHaveTextContent("+  -H");
  });
});
