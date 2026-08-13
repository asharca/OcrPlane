import { z } from "@hono/zod-openapi";
import { OcrModelSchema, OcrProviderSchema } from "../settings.ts";

export const ErrorSchema = z
  .object({
    error: z.string(),
  })
  .openapi("Error");

export const TaskStatusSchema = z
  .enum(["pending", "processing", "completed", "failed"])
  .openapi("TaskStatus");

export const ContentBlockSchema = z
  .object({
    type: z.string(),
    bbox: z.tuple([z.number(), z.number(), z.number(), z.number()]).optional(),
    text: z.string().optional(),
    text_level: z.number().optional(),
    text_format: z.string().optional(),
    sub_type: z.string().optional(),
    content: z.string().optional(),
    page_idx: z.number().optional(),
    img_path: z.string().optional(),
    img_url: z.string().optional(),
    table_body: z.string().optional(),
    list_items: z.array(z.string()).optional(),
    image_caption: z.array(z.string()).optional(),
    image_footnote: z.array(z.string()).optional(),
    table_caption: z.array(z.string()).optional(),
    table_footnote: z.array(z.string()).optional(),
    chart_caption: z.array(z.string()).optional(),
    chart_footnote: z.array(z.string()).optional(),
    code_body: z.string().optional(),
    code_caption: z.array(z.string()).optional(),
    code_footnote: z.array(z.string()).optional(),
    anchor: z.string().optional(),
  })
  .passthrough()
  .openapi("ContentBlock");

export const PageSizeSchema = z
  .object({
    width: z.number(),
    height: z.number(),
  })
  .openapi("PageSize");

export const TaskApiKeySchema = z
  .object({
    id: z.string(),
    name: z.string().nullable(),
    key_prefix: z.string(),
    revoked_at: z.string().nullable(),
  })
  .openapi("TaskApiKey");

export const TaskSchema = z
  .object({
    id: z.string().uuid(),
    filename: z.string(),
    original_name: z.string(),
    status: TaskStatusSchema,
    source: z.enum(["web", "api"]),
    ocr_provider: z.string(),
    ocr_model: z.string().nullable(),
    backend: z.string(),
    lang: z.string(),
    result_md: z.string().nullable(),
    content_list: z.array(ContentBlockSchema).nullable(),
    pages: z.array(PageSizeSchema).nullable(),
    progress: z.string().nullable().optional(),
    error: z.string().nullable(),
    created_at: z.string(),
    completed_at: z.string().nullable(),
    file_size: z.number(),
    owner_email: z.string().email().nullable().optional(),
    api_key: TaskApiKeySchema.nullable(),
  })
  .openapi("Task");

export const TaskSummarySchema = z
  .object({
    id: z.string().uuid(),
    filename: z.string(),
    original_name: z.string(),
    status: TaskStatusSchema,
    source: z.enum(["web", "api"]),
    ocr_provider: z.string(),
    ocr_model: z.string().nullable(),
    backend: z.string(),
    lang: z.string(),
    progress: z.string().nullable().optional(),
    error: z.string().nullable(),
    created_at: z.string(),
    completed_at: z.string().nullable(),
    file_size: z.number(),
    snippet: z.string().nullable().optional(),
    owner_email: z.string().email().nullable().optional(),
    api_key: TaskApiKeySchema.nullable(),
  })
  .openapi("TaskSummary");

export const PaginationSchema = z
  .object({
    page: z.number(),
    limit: z.number(),
    total: z.number(),
    pages: z.number(),
  })
  .openapi("Pagination");

export const TaskListSchema = z
  .object({
    tasks: z.array(TaskSummarySchema),
    pagination: PaginationSchema,
  })
  .openapi("TaskList");

export const TaskCreatedSchema = z
  .object({
    id: z.string().uuid(),
    status: z.enum(["pending", "completed"]),
    message: z.string(),
  })
  .openapi("TaskCreated");

export const SyncResultSchema = z
  .object({
    id: z.string().uuid(),
    status: z.literal("completed"),
    markdown: z.string(),
    content_list: z.array(ContentBlockSchema),
    pages: z.array(PageSizeSchema),
  })
  .openapi("SyncResult");

export const UploadRequestSchema = z
  .object({
    file: z.any(),
    ocr_provider: OcrProviderSchema.optional(),
    ocr_model: OcrModelSchema.optional(),
  })
  .openapi("UploadRequest", {
    description: "Upload a PDF, image (PNG/JPG/JP2/WebP/TIFF/BMP/GIF), DOCX, XLSX, or PPTX file.",
  });

export const ApiParseRequestSchema = z
  .object({
    file: z.any(),
    start_page_id: z.string().optional(),
    end_page_id: z.string().optional(),
    ocr_provider: OcrProviderSchema.optional(),
    ocr_model: OcrModelSchema.optional(),
  })
  .openapi("ApiParseRequest");

export const OcrOptionsSchema = z
  .object({
    providers: z.array(
      z.object({
        id: OcrProviderSchema,
        label: z.string(),
        models: z.array(z.string()),
        default_model: z.string(),
        allow_custom_model: z.boolean(),
      }),
    ),
    default_provider: OcrProviderSchema,
    default_model: z.string(),
  })
  .openapi("OcrOptions");

export const UpdateTaskRequestSchema = z
  .object({
    result_md: z.string().optional(),
    content_list: z.array(ContentBlockSchema).optional(),
  })
  .openapi("UpdateTaskRequest");

export const ReprocessRequestSchema = z
  .object({
    rotate: z.number().optional(),
    rotate_pages: z.array(z.number().int().nonnegative()).optional(),
    rotations: z.record(z.string(), z.number()).optional(),
    page_indices: z.array(z.number().int().nonnegative()).optional(),
    ocr_provider: OcrProviderSchema.optional(),
    ocr_model: OcrModelSchema.optional(),
  })
  .strict()
  .openapi("ReprocessRequest");

export const BatchDeleteRequestSchema = z.object({ ids: z.array(z.string().uuid()) });
export const ApiKeyCreateRequestSchema = z.object({
  name: z.string().trim().min(1).max(64).optional(),
});
