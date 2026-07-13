import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import HistoryPage from "./History";

const auth = vi.hoisted(() => ({
  user: { id: "user-1", email: "user@example.com", role: "user" as "user" | "admin" },
}));

const api = vi.hoisted(() => ({
  getTasks: vi.fn(),
  deleteTask: vi.fn(),
  batchDeleteTasks: vi.fn(),
  listApiKeys: vi.fn(),
  getAdminUsers: vi.fn(),
  getAdminApiKeys: vi.fn(),
}));

vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => auth,
}));

vi.mock("../api.ts", () => api);

const task = {
  id: "11111111-1111-4111-8111-111111111111",
  filename: "stored.pdf",
  original_name: "invoice.pdf",
  status: "completed",
  source: "web",
  backend: "hybrid-auto-engine",
  lang: "ch",
  result_md: "result",
  content_list: null,
  pages: null,
  progress: null,
  error: null,
  created_at: "2026-07-12T00:00:00.000Z",
  completed_at: "2026-07-12T00:01:00.000Z",
  file_size: 1024,
  owner_email: "owner@example.com",
  api_key: null,
};

function renderHistory(path = "/history") {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <HistoryPage />
    </MemoryRouter>,
  );
}

describe("HistoryPage role-aware task list", () => {
  beforeEach(() => {
    auth.user.role = "user";
    api.getTasks.mockReset();
    api.listApiKeys.mockReset().mockResolvedValue([]);
    api.getAdminUsers.mockReset().mockResolvedValue({ users: [], total: 0 });
    api.getAdminApiKeys.mockReset().mockResolvedValue({ keys: [], total: 0 });
    api.getTasks.mockResolvedValue({
      tasks: [task],
      pagination: { page: 1, limit: 20, total: 1, pages: 1 },
    });
  });

  it("describes and displays a regular user's own history", async () => {
    renderHistory();

    expect(await screen.findByText("invoice.pdf")).toBeInTheDocument();
    expect(screen.getByText("Review your web uploads and per-key API activity.")).toBeVisible();
    expect(screen.queryByRole("columnheader", { name: "User" })).not.toBeInTheDocument();
    expect(screen.queryByText("owner@example.com")).not.toBeInTheDocument();
  });

  it("shows ownership information to administrators", async () => {
    auth.user.role = "admin";
    renderHistory();

    expect(await screen.findByText("invoice.pdf")).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "User" })).toBeInTheDocument();
    expect(screen.getAllByText("owner@example.com")).not.toHaveLength(0);
  });

  it("loads URL-backed API key and status filters and identifies the credential", async () => {
    const apiTask = {
      ...task,
      source: "api",
      status: "failed",
      api_key: {
        id: "key-1",
        name: "invoice-worker",
        key_prefix: "mk_invoice...",
        revoked_at: null,
      },
    };
    api.listApiKeys.mockResolvedValue([
      {
        ...apiTask.api_key,
        created_at: "2026-07-12T00:00:00.000Z",
        last_used_at: null,
        task_count: 1,
        completed_tasks: 0,
        failed_tasks: 1,
        storage_bytes: 1024,
        last_task_at: "2026-07-12T00:00:00.000Z",
      },
    ]);
    api.getTasks.mockResolvedValue({
      tasks: [apiTask],
      pagination: { page: 1, limit: 20, total: 1, pages: 1 },
    });

    renderHistory("/history?source=api&api_key_id=key-1&status=failed");

    expect((await screen.findAllByText("invoice-worker")).length).toBeGreaterThan(0);
    expect(api.getTasks).toHaveBeenCalledWith(1, 20, {
      source: "api",
      status: "failed",
      api_key_id: "key-1",
      user_id: undefined,
      search: undefined,
    });
  });
});
