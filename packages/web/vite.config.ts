/// <reference types="vitest/config" />

import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("react-pdf") || id.includes("pdfjs-dist")) return "pdf-viewer";
          if (
            id.includes("react-markdown") ||
            id.includes("remark-gfm") ||
            id.includes("dompurify")
          ) {
            return "document-rendering";
          }
        },
      },
    },
  },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test-setup.ts"],
  },
  server: {
    port: 5173,
    proxy: {
      "/upload": "http://localhost:3001",
      "/api": "http://localhost:3001",
      "/tasks": "http://localhost:3001",
      "/files": "http://localhost:3001",
      "/docs": "http://localhost:3001",
      "/swagger": "http://localhost:3001",
    },
  },
});
