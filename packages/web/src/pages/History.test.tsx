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
};

function renderHistory() {
  return render(
    <MemoryRouter>
      <HistoryPage />
    </MemoryRouter>,
  );
}

describe("HistoryPage role-aware task list", () => {
  beforeEach(() => {
    auth.user.role = "user";
    api.getTasks.mockReset();
    api.getTasks.mockResolvedValue({
      tasks: [task],
      pagination: { page: 1, limit: 20, total: 1, pages: 1 },
    });
  });

  it("describes and displays a regular user's own history", async () => {
    renderHistory();

    expect(await screen.findByText("invoice.pdf")).toBeInTheDocument();
    expect(screen.getByText("Review your web uploads and API recognition history.")).toBeVisible();
    expect(screen.queryByRole("columnheader", { name: "User" })).not.toBeInTheDocument();
    expect(screen.queryByText("owner@example.com")).not.toBeInTheDocument();
  });

  it("shows ownership information to administrators", async () => {
    auth.user.role = "admin";
    renderHistory();

    expect(await screen.findByText("invoice.pdf")).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "User" })).toBeInTheDocument();
    expect(screen.getByText("owner@example.com")).toBeInTheDocument();
  });
});
