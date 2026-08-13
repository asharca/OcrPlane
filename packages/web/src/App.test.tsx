import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";

const auth = vi.hoisted(() => ({
  user: {
    id: "user-1",
    email: "user@example.com",
    name: "Regular User",
    role: "user" as const,
  },
  isLoading: false,
  logout: vi.fn(),
}));

vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => auth,
}));

vi.mock("@/components/ui/theme-toggle", () => ({
  ThemeToggle: () => <button type="button">Theme</button>,
}));

vi.mock("./pages/Upload", () => ({ default: () => <div>Upload workspace</div> }));
vi.mock("./pages/History", () => ({ default: () => <div>History workspace</div> }));
vi.mock("./pages/TaskDetail", () => ({ default: () => <div>Task detail workspace</div> }));
vi.mock("./pages/Keys", () => ({ default: () => <div>Key workspace</div> }));
vi.mock("./pages/admin/AdminPage", () => ({ default: () => <div>Admin workspace</div> }));

function renderApp(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );
}

describe("regular user web workspace", () => {
  beforeEach(() => {
    auth.logout.mockReset();
  });

  it("uses upload as home and exposes upload, history, and key navigation", async () => {
    renderApp("/");

    expect(await screen.findByText("Upload workspace")).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Upload" }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("link", { name: "History" }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("link", { name: /API keys|Keys/ }).length).toBeGreaterThan(0);
    expect(screen.queryByRole("link", { name: "Operations" })).not.toBeInTheDocument();
    expect(
      screen.getByRole("link", {
        name: "OcrPlane GitHub repository (opens in a new tab)",
      }),
    ).toHaveAttribute("href", "https://github.com/asharca/OcrPlane.git");
  });

  it.each([
    ["/history", "History workspace"],
    ["/task/11111111-1111-4111-8111-111111111111", "Task detail workspace"],
  ])("allows a regular user to open %s", async (path, content) => {
    renderApp(path);
    expect(await screen.findByText(content)).toBeInTheDocument();
  });
});
