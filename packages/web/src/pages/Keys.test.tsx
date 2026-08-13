import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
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

  function renderKeys() {
    return render(
      <MemoryRouter>
        <KeysPage />
      </MemoryRouter>,
    );
  }

  it("creates a key, reveals it once, and uses the public parse endpoint", async () => {
    const user = userEvent.setup();
    renderKeys();

    expect(await screen.findByText("No API keys")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Key name"), "worker");
    await user.click(screen.getByRole("button", { name: "Create key" }));

    await waitFor(() => expect(api.createApiKey).toHaveBeenCalledWith("worker"));
    expect(await screen.findByLabelText("New API key")).toHaveValue("mk_secret_value");
    const snippets = screen.getAllByText((content) => content.includes("/api/parse"));
    expect(snippets.length).toBeGreaterThan(0);
    expect(snippets[0]).toHaveTextContent("Authorization: Bearer mk_secret_value");
    expect(snippets[0]).toHaveTextContent("ocr_provider=mineru");
    expect(snippets[0]).toHaveTextContent("ocr_model=pipeline");
    expect(snippets[0]).not.toHaveTextContent("+  -H");
  });

  it("limits key names to the API maximum of 64 characters", async () => {
    const user = userEvent.setup();
    renderKeys();

    await screen.findByText("No API keys");
    const input = screen.getByLabelText("Key name");
    expect(input).toHaveAttribute("maxlength", "64");
    await user.type(input, "a".repeat(65));
    expect(input).toHaveValue("a".repeat(64));
    await user.click(screen.getByRole("button", { name: "Create key" }));

    await waitFor(() => expect(api.createApiKey).toHaveBeenCalledWith("a".repeat(64)));
  });

  it("shows per-key usage and keeps revoked credentials linked to their history", async () => {
    api.listApiKeys.mockResolvedValue([
      {
        id: "key-1",
        name: "invoice-worker",
        key_prefix: "mk_invoice...",
        created_at: "2026-07-12T00:00:00.000Z",
        last_used_at: "2026-07-12T01:00:00.000Z",
        revoked_at: "2026-07-12T02:00:00.000Z",
        task_count: 12,
        completed_tasks: 10,
        failed_tasks: 2,
        storage_bytes: 4096,
        last_task_at: "2026-07-12T01:00:00.000Z",
      },
    ]);

    renderKeys();

    expect(await screen.findByText("invoice-worker")).toBeInTheDocument();
    expect(screen.getByText("Revoked")).toBeInTheDocument();
    expect(screen.getByText("10 completed · 2 failed")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "View history for invoice-worker" })).toHaveAttribute(
      "href",
      "/history?source=api&api_key_id=key-1",
    );
    expect(screen.queryByRole("button", { name: "Revoke invoice-worker" })).not.toBeInTheDocument();
    expect(api.listApiKeys).toHaveBeenCalledWith(true);
  });
});
