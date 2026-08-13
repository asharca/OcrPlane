import { afterEach, describe, expect, it } from "bun:test";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import sharp from "sharp";
import { type PdfCommandResult, PdfRasterizationError, rasterizePdf } from "./pdf-rasterizer.ts";

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("PDF rasterizer", () => {
  it("preflights the range and rasterizes each page without upscaling", async () => {
    const root = await tempRoot();
    const commands: string[][] = [];
    const png = await smallPng();
    const rasterized = await rasterizePdf("/documents/sample.pdf", {
      dpi: 200,
      startPage: 1,
      endPage: 2,
      tempRoot: root,
      commandRunner: async (command) => {
        commands.push(command);
        if (command[0] === "pdfinfo") {
          return pdfInfo(11, [
            [2, 612, 792],
            [3, 612, 792],
          ]);
        }
        const prefix = command.at(-1);
        if (!prefix) throw new Error("missing output prefix");
        await Bun.write(`${prefix}.png`, png);
        return { exitCode: 0, stderr: "" };
      },
    });

    expect(commands[0]).toEqual(["pdfinfo", "-f", "2", "-l", "3", "/documents/sample.pdf"]);
    expect(commands.slice(1)).toEqual([
      [
        "pdftoppm",
        "-png",
        "-r",
        "200",
        "-f",
        "2",
        "-l",
        "2",
        "-singlefile",
        "/documents/sample.pdf",
        join(rasterized.directory, "page-2"),
      ],
      [
        "pdftoppm",
        "-png",
        "-r",
        "200",
        "-f",
        "3",
        "-l",
        "3",
        "-singlefile",
        "/documents/sample.pdf",
        join(rasterized.directory, "page-3"),
      ],
    ]);
    expect(commands.flat()).not.toContain("-scale-to");
    expect(rasterized.pages.map((page) => page.pageIndex)).toEqual([1, 2]);

    await rasterized.cleanup();
    await rasterized.cleanup();
    await expect(stat(rasterized.directory)).rejects.toThrow();
  });

  it("rejects too many pages during pdfinfo preflight without starting pdftoppm", async () => {
    const commands: string[][] = [];
    await expect(
      rasterizePdf("/documents/long.pdf", {
        maxPages: 2,
        commandRunner: async (command) => {
          commands.push(command);
          return pdfInfo(3, [
            [1, 612, 792],
            [2, 612, 792],
            [3, 612, 792],
          ]);
        },
      }),
    ).rejects.toThrow("2-page rasterization limit");

    expect(commands).toHaveLength(1);
    expect(commands[0]).toEqual(["pdfinfo", "-f", "1", "-l", "3", "/documents/long.pdf"]);
  });

  it("rejects page dimensions and pixels during preflight", async () => {
    for (const options of [
      { maxPageDimension: 1_000 },
      { maxPagePixels: 1_000_000 },
      { maxTotalPixels: 1_000_000 },
    ]) {
      await expect(
        rasterizePdf("/documents/huge.pdf", {
          ...options,
          commandRunner: async () => pdfInfo(1, [[1, 612, 792]]),
        }),
      ).rejects.toThrow(/would exceed/);
    }
  });

  it("cleans partial raster output when a later page or byte limit fails", async () => {
    for (const failSecondPage of [true, false]) {
      const root = await tempRoot();
      const png = await smallPng();
      let generatedDirectory = "";
      let rasterCalls = 0;
      await expect(
        rasterizePdf("/documents/broken.pdf", {
          tempRoot: root,
          maxTotalOutputBytes: failSecondPage ? 10_000 : png.byteLength - 1,
          commandRunner: async (command) => {
            if (command[0] === "pdfinfo") {
              return pdfInfo(2, [
                [1, 10, 10],
                [2, 10, 10],
              ]);
            }
            rasterCalls += 1;
            const prefix = command.at(-1);
            if (!prefix) throw new Error("missing output prefix");
            generatedDirectory = dirname(prefix);
            if (failSecondPage && rasterCalls === 2) {
              return { exitCode: 1, stderr: "Syntax Error" };
            }
            await Bun.write(`${prefix}.png`, png);
            return { exitCode: 0, stderr: "" };
          },
        }),
      ).rejects.toBeInstanceOf(PdfRasterizationError);
      await expect(stat(generatedDirectory)).rejects.toThrow();
    }
  });

  it("reports clear errors when either Poppler command cannot start", async () => {
    await expect(
      rasterizePdf("/documents/sample.pdf", {
        commandRunner: async () => {
          throw new Error("ENOENT");
        },
      }),
    ).rejects.toThrow("pdfinfo");

    await expect(
      rasterizePdf("/documents/sample.pdf", {
        commandRunner: async (command) => {
          if (command[0] === "pdfinfo") return pdfInfo(1, [[1, 10, 10]]);
          throw new Error("ENOENT");
        },
      }),
    ).rejects.toThrow("pdftoppm");
  });

  it("rejects an explicitly oversized range before running pdfinfo", async () => {
    let commandStarted = false;
    await expect(
      rasterizePdf("/documents/long.pdf", {
        endPage: 2,
        maxPages: 2,
        commandRunner: async () => {
          commandStarted = true;
          return { exitCode: 0, stderr: "" };
        },
      }),
    ).rejects.toThrow("Selected PDF range exceeds the 2-page limit");
    expect(commandStarted).toBe(false);
  });
});

async function tempRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "ocrplane-raster-test-"));
  roots.push(root);
  return root;
}

function pdfInfo(totalPages: number, pages: Array<[number, number, number]>): PdfCommandResult {
  return {
    exitCode: 0,
    stderr: "",
    stdout: [
      `Pages:           ${totalPages}`,
      ...pages.map(([page, width, height]) => `Page    ${page} size:  ${width} x ${height} pts`),
    ].join("\n"),
  };
}

async function smallPng(width = 1, height = 1): Promise<Buffer> {
  return await sharp({
    create: { width, height, channels: 3, background: { r: 255, g: 255, b: 255 } },
  })
    .png()
    .toBuffer();
}
