import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AdminRoute, homePathFor, ProtectedRoute } from "./RouteGuards";

const auth = vi.hoisted(() => ({
  user: null as null | { id: string; email: string; role?: "user" | "admin"; banned?: boolean },
  isLoading: false,
  logout: vi.fn(),
}));

vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => auth,
}));

describe("route guards", () => {
  beforeEach(() => {
    auth.user = null;
    auth.isLoading = false;
    auth.logout.mockReset();
  });

  it("selects a role-specific home", () => {
    expect(homePathFor({ role: "admin" })).toBe("/admin");
    expect(homePathFor({ role: "user" })).toBe("/upload");
    expect(homePathFor({})).toBe("/upload");
  });

  it("redirects regular users away from admin routes", async () => {
    auth.user = { id: "user-1", email: "user@example.com", role: "user" };
    render(
      <MemoryRouter initialEntries={["/admin"]}>
        <Routes>
          <Route
            path="/admin"
            element={
              <AdminRoute>
                <div>Admin controls</div>
              </AdminRoute>
            }
          />
          <Route path="/upload" element={<div>Upload workspace</div>} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findByText("Upload workspace")).toBeInTheDocument();
    expect(screen.queryByText("Admin controls")).not.toBeInTheDocument();
  });

  it("allows administrators through the admin guard", () => {
    auth.user = { id: "admin-1", email: "admin@example.com", role: "admin" };
    render(
      <MemoryRouter initialEntries={["/admin"]}>
        <AdminRoute>
          <div>Admin controls</div>
        </AdminRoute>
      </MemoryRouter>,
    );
    expect(screen.getByText("Admin controls")).toBeInTheDocument();
  });

  it("allows regular users through protected routes", () => {
    auth.user = { id: "user-1", email: "user@example.com", role: "user" };
    render(
      <MemoryRouter initialEntries={["/upload"]}>
        <ProtectedRoute>
          <div>Upload workspace</div>
        </ProtectedRoute>
      </MemoryRouter>,
    );
    expect(screen.getByText("Upload workspace")).toBeInTheDocument();
  });

  it("preserves the requested location when authentication is required", async () => {
    render(
      <MemoryRouter initialEntries={["/keys"]}>
        <Routes>
          <Route
            path="/keys"
            element={
              <ProtectedRoute>
                <div>Protected</div>
              </ProtectedRoute>
            }
          />
          <Route path="/login" element={<div>Login</div>} />
        </Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByText("Login")).toBeInTheDocument();
  });
});
