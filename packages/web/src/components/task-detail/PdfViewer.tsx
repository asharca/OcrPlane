import { CheckCircle, ChevronLeft, ChevronRight, Download, Loader2, RotateCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Document, Page } from "react-pdf";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useI18n } from "@/contexts/I18nContext";
import type { ContentBlock } from "../../api.ts";
import { typeColor } from "./utils.tsx";

interface PdfViewerProps {
  src: string;
  blocks: ContentBlock[];
  activeIndex: number | null;
  onHover: (i: number | null) => void;
  onClick: (i: number) => void;
  pageWidths?: number[];
  pageHeights?: number[];
  currentPage: number;
  onPageChange: (page: number) => void;
  pageRotation: number;
  totalRotatedPages: number;
  onRotate: () => void;
  onConfirmRotate: () => void;
  rotating: boolean;
  rotatingPageNums?: number[];
}

export function PdfViewer({
  src,
  blocks,
  activeIndex,
  onHover,
  onClick,
  pageWidths,
  pageHeights,
  currentPage,
  onPageChange,
  pageRotation,
  totalRotatedPages,
  onRotate,
  onConfirmRotate,
  rotating,
  rotatingPageNums,
}: PdfViewerProps) {
  const { t } = useI18n();
  const [numPages, setNumPages] = useState(0);
  const [pageSize, setPageSize] = useState<{ w: number; h: number } | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const onDocumentLoadSuccess = ({ numPages: n }: { numPages: number }) => {
    setNumPages(n);
  };

  const onPageLoadSuccess = (page: { width: number; height: number }) => {
    setPageSize({ w: page.width, h: page.height });
  };

  const pageBlocks = blocks.filter((b) => (b.page_idx ?? 0) === currentPage - 1);

  const pw = pageWidths?.[currentPage - 1];
  const ph = pageHeights?.[currentPage - 1];
  const overlayW = pw || pageSize?.w || 1;
  const overlayH = ph || pageSize?.h || 1;

  const [containerWidth, setContainerWidth] = useState(600);
  useEffect(() => {
    if (!containerRef.current) return;
    const obs = new ResizeObserver((entries) => {
      for (const e of entries) setContainerWidth(e.contentRect.width);
    });
    obs.observe(containerRef.current);
    return () => obs.disconnect();
  }, []);

  return (
    <div className="flex flex-col h-full" ref={containerRef}>
      {numPages > 0 && (
        <div className="flex items-center justify-center gap-1.5 py-1.5 px-3 bg-muted/50 border-b shrink-0 flex-wrap">
          {numPages > 1 && (
            <>
              <Button
                variant="ghost"
                size="icon"
                className="size-9 md:size-7"
                disabled={currentPage <= 1}
                aria-label={t("task.previousPdfPage")}
                onClick={() => onPageChange(currentPage - 1)}
              >
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <span className="text-xs text-muted-foreground tabular-nums min-w-[60px] text-center">
                {currentPage} / {numPages}
              </span>
              <Button
                variant="ghost"
                size="icon"
                className="size-9 md:size-7"
                disabled={currentPage >= numPages}
                aria-label={t("task.nextPdfPage")}
                onClick={() => onPageChange(currentPage + 1)}
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
              <Separator orientation="vertical" className="h-4 mx-1" />
            </>
          )}

          <Tooltip>
            <TooltipTrigger render={<span />}>
              <Button
                variant="ghost"
                size="icon"
                className="size-9 text-muted-foreground md:size-7"
                onClick={onRotate}
                disabled={rotating}
                aria-label={t("task.rotatePdf")}
              >
                <RotateCw className="h-4 w-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{t("task.rotatePreview")}</TooltipContent>
          </Tooltip>

          {pageRotation > 0 && (
            <Badge variant="outline" className="text-[11px] h-6 gap-1">
              {pageRotation}°
            </Badge>
          )}
          {totalRotatedPages > 0 && (
            <Tooltip>
              <TooltipTrigger render={<span />}>
                <Button
                  variant="default"
                  size="sm"
                  className="h-9 gap-1 px-2.5 text-xs md:h-7"
                  onClick={onConfirmRotate}
                  disabled={rotating}
                >
                  {rotating ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <CheckCircle className="h-3.5 w-3.5" />
                  )}
                  {t("task.reOcrPages", { count: totalRotatedPages })}
                </Button>
              </TooltipTrigger>
              <TooltipContent>{t("task.rotatePagesHint")}</TooltipContent>
            </Tooltip>
          )}

          <Separator orientation="vertical" className="h-4 mx-1" />

          <Tooltip>
            <TooltipTrigger render={<span />}>
              <a
                href={src}
                target="_blank"
                rel="noreferrer"
                aria-label={t("task.downloadSourcePdf")}
                className={`${buttonVariants({ variant: "ghost", size: "icon" })} size-9 text-muted-foreground md:size-7`}
              >
                <Download className="h-4 w-4" />
              </a>
            </TooltipTrigger>
            <TooltipContent>{t("task.downloadPdf")}</TooltipContent>
          </Tooltip>
        </div>
      )}

      <div className="flex-1 overflow-auto bg-white">
        <Document
          file={src}
          onLoadSuccess={onDocumentLoadSuccess}
          loading={
            <div className="flex items-center justify-center h-full text-muted-foreground">
              <Loader2 className="h-5 w-5 animate-spin mr-2" /> {t("task.loadingPdf")}
            </div>
          }
        >
          <div
            className="relative inline-block"
            style={{
              transform: `rotate(${pageRotation}deg)`,
              transition: "transform 0.3s ease",
              transformOrigin: "center center",
            }}
          >
            <Page
              pageNumber={currentPage}
              width={containerWidth}
              onLoadSuccess={onPageLoadSuccess}
              renderTextLayer={false}
              renderAnnotationLayer={false}
            />
            {rotatingPageNums?.includes(currentPage) && (
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-background/75 z-10 gap-2 rounded">
                <Loader2 className="h-7 w-7 animate-spin text-warning" />
                <span className="text-sm font-medium text-muted-foreground">
                  {t("task.recognizing")}
                </span>
              </div>
            )}
            {pageRotation === 0 && pageBlocks.length > 0 && pageSize && (
              // biome-ignore lint/a11y/noSvgWithoutTitle: decorative overlay rendered above the PDF page
              <svg
                className="absolute top-0 left-0"
                width={containerWidth}
                height={containerWidth * (overlayH / overlayW)}
                viewBox={`0 0 ${overlayW} ${overlayH}`}
                style={{ pointerEvents: "none" }}
              >
                {pageBlocks.map((block) => {
                  if (!block.bbox) return null;
                  const globalIdx = blocks.indexOf(block);
                  const [bx0, by0, bx1, by1] = block.bbox;
                  const sx = overlayW / 1000;
                  const sy = overlayH / 1000;
                  const x0 = bx0 * sx,
                    y0 = by0 * sy,
                    x1 = bx1 * sx,
                    y1 = by1 * sy;
                  const isActive = activeIndex === globalIdx;
                  const c = typeColor(block.type);
                  const labelW = Math.round(overlayW * 0.02);
                  const labelH = Math.round(overlayH * 0.02);
                  const fs = Math.round(Math.min(overlayW, overlayH) * 0.012);
                  return (
                    // biome-ignore lint/a11y/useSemanticElements: SVG regions cannot use HTML button elements.
                    <g
                      key={globalIdx}
                      style={{ cursor: "pointer", pointerEvents: "all" }}
                      role="button"
                      tabIndex={0}
                      aria-label={t("task.regionLabel", {
                        number: globalIdx + 1,
                        type: block.type,
                      })}
                      onMouseEnter={() => onHover(globalIdx)}
                      onMouseLeave={() => onHover(null)}
                      onFocus={() => onHover(globalIdx)}
                      onBlur={() => onHover(null)}
                      onClick={() => onClick(globalIdx)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          onClick(globalIdx);
                        }
                      }}
                    >
                      <rect
                        x={x0}
                        y={y0}
                        width={x1 - x0}
                        height={y1 - y0}
                        fill={isActive ? `${c}33` : "transparent"}
                        stroke={c}
                        strokeWidth={isActive ? 3 : 1.5}
                        strokeOpacity={isActive ? 1 : 0.5}
                        rx={2}
                      />
                      <rect
                        x={x0}
                        y={Math.max(0, y0 - labelH)}
                        width={labelW}
                        height={labelH}
                        fill={c}
                        rx={3}
                      />
                      <text
                        x={x0 + labelW / 2}
                        y={Math.max(0, y0 - labelH) + labelH / 2}
                        fill="white"
                        fontSize={fs}
                        fontWeight="bold"
                        textAnchor="middle"
                        dominantBaseline="central"
                      >
                        {globalIdx + 1}
                      </text>
                    </g>
                  );
                })}
              </svg>
            )}
          </div>
        </Document>
      </div>
    </div>
  );
}
