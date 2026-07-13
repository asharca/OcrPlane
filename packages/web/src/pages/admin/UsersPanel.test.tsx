import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { UsersPanel } from "./UsersPanel";

const api = vi.hoisted(() => ({
  getAdminUsers: vi.fn(),
  updateAdminUser: vi.fn(),
}));

const auth = vi.hoisted(() => ({
  user: { id: "admin-self", email: "admin@example.com", role: "admin" as const },
}));

vi.mock("@/api", () => api);
vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => auth,
}));

const regularUser = {
  id: "user-1",
  name: "Invoice Operator",
  email: "operator@example.com",
  role: "user" as const,
  banned: false,
  created_at: "2026-07-12T00:00:00.000Z",
  active_keys: 2,
  task_count: 18,
  last_task_at: "2026-07-12T01:00:00.000Z",
};

describe("UsersPanel", () => {
  beforeEach(() => {
    auth.user.id = "admin-self";
    api.getAdminUsers.mockReset().mockResolvedValue({ users: [regularUser], total: 1 });
    api.updateAdminUser.mockReset();
  });

  it("does not offer demote or ban actions for the current administrator", async () => {
    const self = {
      ...regularUser,
      id: "admin-self",
      email: "admin@example.com",
      role: "admin" as const,
    };
    api.getAdminUsers.mockResolvedValue({ users: [self], total: 1 });
    render(
      <MemoryRouter>
        <UsersPanel />
      </MemoryRouter>,
    );

    expect((await screen.findAllByText("admin@example.com")).length).toBeGreaterThan(0);
    expect(
      screen.queryByRole("button", { name: "Manage admin@example.com" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getAllByRole("link", { name: "View tasks for admin@example.com" }).length,
    ).toBeGreaterThan(0);
    expect(api.updateAdminUser).not.toHaveBeenCalled();
  });

  it("promotes a user only after confirmation", async () => {
    const user = userEvent.setup();
    api.updateAdminUser.mockResolvedValue({ ...regularUser, role: "admin" });
    render(
      <MemoryRouter>
        <UsersPanel />
      </MemoryRouter>,
    );

    expect((await screen.findAllByText("operator@example.com")).length).toBeGreaterThan(0);
    await user.click(screen.getAllByRole("button", { name: "Manage operator@example.com" })[0]);
    await user.click(await screen.findByText("Make administrator"));
    expect(screen.getByRole("dialog", { name: "Promote user" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Make administrator" }));

    await waitFor(() =>
      expect(api.updateAdminUser).toHaveBeenCalledWith("user-1", { role: "admin" }),
    );
    expect((await screen.findAllByText("Admin")).length).toBeGreaterThan(0);
  });

  it("filters banned accounts independently from role", async () => {
    const user = userEvent.setup();
    api.getAdminUsers.mockResolvedValue({
      users: [
        regularUser,
        { ...regularUser, id: "user-2", email: "banned@example.com", banned: true },
      ],
      total: 2,
    });
    render(
      <MemoryRouter>
        <UsersPanel />
      </MemoryRouter>,
    );

    expect((await screen.findAllByText("banned@example.com")).length).toBeGreaterThan(0);
    await user.click(screen.getByRole("button", { name: "Banned" }));
    expect(screen.queryByText("operator@example.com")).not.toBeInTheDocument();
    expect(screen.getAllByText("banned@example.com").length).toBeGreaterThan(0);
  });
});
