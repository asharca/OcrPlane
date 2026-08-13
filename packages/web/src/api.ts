import type { AdminSettings, AdminSettingsUpdate, OcrProvider } from "./settings.ts";

export interface ContentBlock {
  type: string;
  bbox?: [number, number, number, number];
  text?: string;
  text_level?: number;
  text_format?: string;
  sub_type?: string;
  content?: string;
  page_idx?: number;
  img_path?: string;
  img_url?: string;
  table_body?: string;
  list_items?: string[];
  image_caption?: string[];
  image_footnote?: string[];
  table_caption?: string[];
  table_footnote?: string[];
  chart_caption?: string[];
  chart_footnote?: string[];
  code_body?: string;
  code_caption?: string[];
  code_footnote?: string[];
  anchor?: string;
}

export interface PageSize {
  width: number;
  height: number;
}

export interface OcrTask {
  id: string;
  filename: string;
  original_name: string;
  status: "pending" | "processing" | "completed" | "failed";
  source: "web" | "api";
  ocr_provider?: string;
  ocr_model?: string | null;
  backend: string;
  lang: string;
  result_md: string | null;
  content_list: ContentBlock[] | null;
  pages: PageSize[] | null;
  progress: string | null; // JSON: { state, percent?, message? }
  error: string | null;
  created_at: string;
  completed_at: string | null;
  file_size: number;
  snippet?: string | null;
  owner_email?: string | null;
  api_key: {
    id: string;
    name: string | null;
    key_prefix: string;
    revoked_at: string | null;
  } | null;
}

export interface TaskListResponse {
  tasks: OcrTask[];
  pagination: { page: number; limit: number; total: number; pages: number };
}

export function fileUrl(filename: string): string {
  return `/files/${filename}`;
}

async function apiFetch(url: string, options: RequestInit = {}): Promise<Response> {
  const res = await fetch(url, {
    ...options,
    credentials: "include",
  });
  if (res.status === 401) {
    window.location.href = "/login";
    throw new Error("Unauthorized");
  }
  return res;
}

async function errorMessage(res: Response): Promise<string> {
  const fallback = `${res.status} ${res.statusText}`.trim();
  const text = await res.text();
  if (!text) return fallback || "Request failed";
  try {
    const body = JSON.parse(text) as { error?: string; message?: string };
    return body.message || body.error || fallback || "Request failed";
  } catch {
    return text;
  }
}

async function expectJson<T>(res: Response): Promise<T> {
  if (!res.ok) throw new Error(await errorMessage(res));
  return res.json() as Promise<T>;
}

export interface OcrRequestOptions {
  ocr_provider?: string;
  ocr_model?: string;
}

export interface OcrProviderOption {
  id: string;
  label: string;
  default_model: string;
  models: string[];
  allow_custom_model: boolean;
}

export interface OcrOptions {
  default_provider: string;
  default_model: string;
  providers: OcrProviderOption[];
}

export async function getOcrOptions(): Promise<OcrOptions> {
  const res = await apiFetch("/api/ocr-options");
  return expectJson(res);
}

export async function uploadFile(
  file: File,
  options: OcrRequestOptions = {},
): Promise<{ id: string }> {
  const form = new FormData();
  form.append("file", file);
  if (options.ocr_provider) form.append("ocr_provider", options.ocr_provider);
  if (options.ocr_model) form.append("ocr_model", options.ocr_model);

  const res = await apiFetch("/upload", { method: "POST", body: form });
  return expectJson(res);
}

export interface TaskFilters {
  source?: "web" | "api";
  status?: OcrTask["status"];
  api_key_id?: string;
  user_id?: string;
  search?: string;
}

export async function getTasks(
  page = 1,
  limit = 20,
  filters: TaskFilters = {},
): Promise<TaskListResponse> {
  const params = new URLSearchParams({ page: String(page), limit: String(limit) });
  for (const [key, value] of Object.entries(filters)) {
    if (value) params.set(key, value);
  }
  const res = await apiFetch(`/tasks?${params}`);
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function getTask(id: string): Promise<OcrTask> {
  const res = await apiFetch(`/tasks/${id}`);
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function deleteTask(id: string): Promise<void> {
  const res = await apiFetch(`/tasks/${id}`, { method: "DELETE" });
  if (!res.ok) throw new Error(await res.text());
}

export async function batchDeleteTasks(ids: string[]): Promise<{ deleted: number }> {
  const res = await apiFetch("/tasks/batch-delete", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ids }),
  });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export async function updateTaskContent(
  id: string,
  updates: { result_md?: string; content_list?: ContentBlock[] },
): Promise<OcrTask> {
  const res = await apiFetch(`/tasks/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(updates),
  });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export interface ReprocessOptions extends OcrRequestOptions {
  rotate?: number;
  rotate_pages?: number[];
  rotations?: Record<string, number>;
  page_indices?: number[];
}

export async function reprocessTask(
  id: string,
  options: ReprocessOptions = {},
): Promise<{ id: string; status: string; message: string }> {
  const res = await apiFetch(`/tasks/${id}/reprocess`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(options),
  });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

// API Key management
export interface ApiKey {
  id: string;
  key_prefix: string;
  name: string | null;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
  task_count: number;
  completed_tasks: number;
  failed_tasks: number;
  storage_bytes: number;
  last_task_at: string | null;
}

export async function listApiKeys(includeRevoked = false): Promise<ApiKey[]> {
  const res = await apiFetch(`/api/api-keys${includeRevoked ? "?status=all" : ""}`);
  return expectJson(res);
}

export async function createApiKey(name?: string): Promise<{ key: string; prefix: string }> {
  const res = await apiFetch("/api/api-keys", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
  return expectJson(res);
}

export async function revokeApiKey(id: string): Promise<void> {
  const res = await apiFetch(`/api/api-keys/${id}`, { method: "DELETE" });
  if (!res.ok) throw new Error(await errorMessage(res));
}

export interface AdminSettingsTestResult {
  ok: boolean;
  status: number;
  latency_ms: number;
  message: string;
}

export interface AdminOverview {
  users: number;
  active_keys: number;
  tasks: {
    total: number;
    pending: number;
    processing: number;
    completed: number;
    failed: number;
  };
  storage_bytes: number;
}

export interface AdminUser {
  id: string;
  name: string | null;
  email: string;
  role: "user" | "admin";
  banned: boolean;
  created_at: string;
  active_keys: number;
  task_count: number;
  last_task_at: string | null;
}

export interface AdminApiKey extends ApiKey {
  owner_id: string;
  owner_name: string | null;
  owner_email: string;
}

export interface AdminApiKeysResponse {
  keys: AdminApiKey[];
  total: number;
}

export interface AdminUsersResponse {
  users: AdminUser[];
  total: number;
}

export async function getAdminSettings(): Promise<AdminSettings> {
  const res = await apiFetch("/api/admin/settings");
  return expectJson(res);
}

export async function updateAdminSettings(settings: AdminSettingsUpdate): Promise<AdminSettings> {
  const res = await apiFetch("/api/admin/settings", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(settings),
  });
  return expectJson(res);
}

export async function testAdminSettings(
  ocrProvider?: OcrProvider,
): Promise<AdminSettingsTestResult> {
  const res = await apiFetch("/api/admin/settings/test", {
    method: "POST",
    ...(ocrProvider
      ? {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ocr_provider: ocrProvider }),
        }
      : {}),
  });
  return expectJson(res);
}

export async function getAdminOverview(): Promise<AdminOverview> {
  const res = await apiFetch("/api/admin/overview");
  return expectJson(res);
}

export async function getAdminUsers(): Promise<AdminUsersResponse> {
  const res = await apiFetch("/api/admin/users");
  return expectJson(res);
}

export async function updateAdminUser(
  id: string,
  updates: { role?: "user" | "admin"; banned?: boolean },
): Promise<AdminUser> {
  const res = await apiFetch(`/api/admin/users/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(updates),
  });
  const result = await expectJson<{ user: AdminUser }>(res);
  return result.user;
}

export async function resetAdminUserPassword(id: string, newPassword: string): Promise<void> {
  const res = await apiFetch(`/api/admin/users/${id}/reset-password`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ new_password: newPassword }),
  });
  await expectJson<{ message: string }>(res);
}

export async function getAdminApiKeys(): Promise<AdminApiKeysResponse> {
  const res = await apiFetch("/api/admin/api-keys");
  return expectJson(res);
}

export async function revokeAdminApiKey(id: string): Promise<void> {
  const res = await apiFetch(`/api/admin/api-keys/${id}`, { method: "DELETE" });
  if (!res.ok) throw new Error(await errorMessage(res));
}
