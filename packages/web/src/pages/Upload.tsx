import { FileUp, Loader2, Upload } from "lucide-react";
import { useCallback, useState } from "react";
import { useDropzone } from "react-dropzone";
import { useNavigate } from "react-router-dom";
import { Card, CardContent } from "@/components/ui/card";
import { ErrorState } from "@/components/ui/error-state";
import { uploadFile } from "../api.ts";

export default function UploadPage() {
  const navigate = useNavigate();
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");

  const onDrop = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      setUploading(true);
      setError("");
      try {
        const result = await uploadFile(files[0]);
        navigate(`/task/${result.id}`);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Upload failed");
      } finally {
        setUploading(false);
      }
    },
    [navigate],
  );

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    accept: {
      "application/pdf": [".pdf"],
      "image/*": [".png", ".jpg", ".jpeg", ".tiff", ".bmp", ".gif"],
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [".xlsx"],
      "application/vnd.ms-excel": [".xls"],
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document": [".docx"],
      "application/vnd.openxmlformats-officedocument.presentationml.presentation": [".pptx"],
    },
    multiple: false,
    disabled: uploading,
  });

  return (
    <div className="mx-auto w-full max-w-4xl space-y-6">
      <header className="border-b pb-5">
        <p className="mb-1 text-xs font-semibold uppercase text-muted-foreground">Recognition</p>
        <div className="flex items-center gap-3">
          <div className="flex size-9 items-center justify-center bg-foreground text-background">
            <FileUp className="size-4" />
          </div>
          <div>
            <h1 className="text-2xl font-semibold">Upload document</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Submit a file using the system-wide recognition configuration.
            </p>
          </div>
        </div>
      </header>

      <Card
        className={`
          cursor-pointer transition-all duration-200
          ${isDragActive ? "border-primary bg-primary/5 ring-2 ring-primary/20" : "border-dashed hover:border-primary/50 hover:bg-muted/50"}
          ${uploading ? "opacity-60 cursor-not-allowed" : ""}
        `}
      >
        <CardContent {...getRootProps({ "aria-label": "Upload document" })} className="py-16">
          <input {...getInputProps()} />
          <div className="flex flex-col items-center gap-4">
            {uploading ? (
              <div role="status" aria-live="polite" className="flex flex-col items-center gap-4">
                <div className="flex h-14 w-14 items-center justify-center rounded-full bg-primary/10">
                  <Loader2 className="h-7 w-7 text-primary animate-spin" />
                </div>
                <div className="text-center">
                  <p className="font-medium">Uploading & processing...</p>
                  <p className="text-sm text-muted-foreground mt-1">This may take a moment</p>
                </div>
              </div>
            ) : isDragActive ? (
              <>
                <div className="flex h-14 w-14 items-center justify-center rounded-full bg-primary/10">
                  <Upload className="h-7 w-7 text-primary" />
                </div>
                <p className="text-lg font-medium">Drop file here</p>
              </>
            ) : (
              <>
                <div className="flex h-14 w-14 items-center justify-center rounded-full bg-muted">
                  <Upload className="h-7 w-7 text-muted-foreground" />
                </div>
                <div className="text-center">
                  <p className="font-medium">Drag & drop your file here</p>
                  <p className="text-sm text-muted-foreground mt-1">
                    or click to browse &middot; PDF, PNG, JPG, TIFF, BMP, GIF, DOCX, XLSX, XLS, PPTX
                  </p>
                </div>
              </>
            )}
          </div>
        </CardContent>
      </Card>

      {error && <ErrorState className="mt-4" title="Upload failed" description={error} />}
    </div>
  );
}
