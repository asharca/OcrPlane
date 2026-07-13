import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AdminKeysPanel } from "./AdminKeysPanel";

const api = vi.hoisted(() => ({
  getAdminApiKeys: vi.fn(),
  revokeAdminApiKey: vi.fn(),
}));

vi.mock("@/api", () => api);

const key = {
  id: "key-1",
  name: "production-worker",
  key_prefix: "mk_product...",
  created_at: "2026-07-12T00:00:00.000Z",
  last_used_at: "2026-07-12T01:00:00.000Z",
  revoked_at: null,
  task_count: 24,
  completed_tasks: 22,
  failed_tasks: 2,
  storage_bytes: 4096,
  last_task_at: "2026-07-12T01:00:00.000Z",
  owner_id: "user-1",
  owner_name: "Operations",
  owner_email: "operations@example.com",
};

describe("AdminKeysPanel", () => {
  beforeEach(() => {
    api.getAdminApiKeys.mockReset().mockResolvedValue({ keys: [key], total: 1 });
    api.revokeAdminApiKey.mockReset().mockResolvedValue(undefined);
  });

  it("shows global ownership and links directly to credential history", async () => {
    render(
      <MemoryRouter>
        <AdminKeysPanel />
      </MemoryRouter>,
    );

    expect((await screen.findAllByText("production-worker")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("operations@example.com").length).toBeGreaterThan(0);
    expect(
      screen.getAllByRole("link", { name: "View tasks for production-worker" })[0],
    ).toHaveAttribute("href", "/history?source=api&user_id=user-1&api_key_id=key-1");
  });

  it("revokes a key only after confirmation", async () => {
    const user = userEvent.setup();
    api.getAdminApiKeys.mockResolvedValueOnce({ keys: [key], total: 1 }).mockResolvedValueOnce({
      keys: [{ ...key, revoked_at: "2026-07-12T02:00:00.000Z" }],
      total: 1,
    });
    render(
      <MemoryRouter>
        <AdminKeysPanel />
      </MemoryRouter>,
    );

    const revokeButtons = await screen.findAllByRole("button", {
      name: "Revoke production-worker",
    });
    await user.click(revokeButtons[0]);
    expect(screen.getByRole("dialog", { name: "Revoke API key" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Revoke key" }));

    await waitFor(() => expect(api.revokeAdminApiKey).toHaveBeenCalledWith("key-1"));
    expect(await screen.findAllByText("Revoked")).not.toHaveLength(0);
  });
});
