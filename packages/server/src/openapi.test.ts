import { beforeAll, describe, expect, it } from "bun:test";
import type { Hono } from "hono";

type JsonObject = Record<string, unknown>;

describe("Public OpenAPI contract", () => {
  let app: Hono;
  let document: JsonObject;

  beforeAll(async () => {
    const mod = await import("../index.ts");
    app = mod.app;
    const response = await app.request("/api/openapi");
    expect(response.status).toBe(200);
    document = (await response.json()) as JsonObject;
  });

  function asObject(value: unknown): JsonObject {
    expect(value).toBeTruthy();
    expect(typeof value).toBe("object");
    return value as JsonObject;
  }

  function resolveSchema(value: unknown): JsonObject {
    const schema = asObject(value);
    const reference = schema.$ref;
    if (typeof reference !== "string") return schema;

    let resolved: unknown = document;
    for (const segment of reference.replace(/^#\//, "").split("/")) {
      resolved = asObject(resolved)[segment.replaceAll("~1", "/").replaceAll("~0", "~")];
    }
    return asObject(resolved);
  }

  function operation(path: string, method: string): JsonObject {
    const paths = asObject(document.paths);
    return asObject(asObject(paths[path])[method]);
  }

  function requestProperties(path: string, contentType: string): JsonObject {
    const requestBody = asObject(operation(path, "post").requestBody);
    const content = asObject(requestBody.content);
    const mediaType = asObject(content[contentType]);
    return asObject(resolveSchema(mediaType.schema).properties);
  }

  it("does not publish administrator routes", () => {
    const paths = Object.keys(asObject(document.paths));
    expect(paths.some((path) => path.startsWith("/api/admin"))).toBe(false);
  });

  it("defines and applies Bearer authentication", () => {
    const components = asObject(document.components);
    const securitySchemes = asObject(components.securitySchemes);
    expect(asObject(securitySchemes.BearerAuth)).toMatchObject({
      type: "http",
      scheme: "bearer",
    });

    const rootSecurity = document.security;
    for (const [path, method] of [
      ["/api/parse", "post"],
      ["/api/parse/sync", "post"],
      ["/api/ocr-options", "get"],
      ["/tasks/{id}", "get"],
    ] as const) {
      const security = operation(path, method).security ?? rootSecurity;
      expect(JSON.stringify(security)).toContain("BearerAuth");
    }
  });

  it("allows provider/model selection without exposing endpoint overrides", () => {
    const forbidden = [
      "backend",
      "lang",
      "lang_list",
      "parse_method",
      "formula_enable",
      "table_enable",
      "image_analysis",
      "server_url",
      "mineru_url",
      "unlimited_ocr_url",
      "unlimited_ocr_model",
      "endpoint",
      "api_key",
    ];

    for (const path of ["/upload", "/api/parse", "/api/parse/sync"]) {
      const properties = requestProperties(path, "multipart/form-data");
      expect(properties).toHaveProperty("ocr_provider");
      expect(properties).toHaveProperty("ocr_model");
      for (const field of forbidden) expect(properties).not.toHaveProperty(field);
    }

    const reprocessProperties = requestProperties("/tasks/{id}/reprocess", "application/json");
    expect(reprocessProperties).toHaveProperty("ocr_provider");
    expect(reprocessProperties).toHaveProperty("ocr_model");
    for (const field of forbidden) expect(reprocessProperties).not.toHaveProperty(field);
  });

  it("publishes only non-sensitive OCR options", () => {
    const response = asObject(operation("/api/ocr-options", "get").responses);
    const ok = asObject(response["200"]);
    const content = asObject(ok.content);
    const schema = resolveSchema(asObject(content["application/json"]).schema);
    const serialized = JSON.stringify(schema);
    expect(serialized).toContain("default_provider");
    expect(serialized).toContain("allow_custom_model");
    expect(serialized).not.toContain("mineru_url");
    expect(serialized).not.toContain("unlimited_ocr_url");
    expect(serialized).not.toContain("api_key");
  });
});
