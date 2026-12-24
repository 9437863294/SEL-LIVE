"use client";

/**
 * The signed order kept with the order: opens it, and takes a new scan of it from whoever may change
 * or issue orders. Everybody who can see the order can open it.
 */

import { useRef, useState } from "react";
import { FileUp, Loader2, Paperclip } from "lucide-react";
import { FieldError } from "@/components/indent/form-field";
import { PoSection } from "@/components/po/po-section";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { uploadSignedPo, type PoTarget } from "@/lib/project-management-po-actions";
import { SIGNED_COPY_ACCEPT, SIGNED_COPY_LIMIT_MB, signedCopyProblem } from "@/lib/project-management-po-record";
import { failureMessage } from "@/lib/project-management-supply-messages";

export function PoSignedCopy({
  target,
  canUpload,
  onStored,
  className,
}: {
  target: PoTarget;
  canUpload: boolean;
  onStored: () => void;
  className?: string;
}) {
  const { po } = target;
  const { toast } = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [problem, setProblem] = useState("");
  /** A file chosen in place of the copy already on file, until that is confirmed. */
  const [replacement, setReplacement] = useState<File | null>(null);

  const upload = async (file: File) => {
    setProblem("");
    setIsUploading(true);
    try {
      await uploadSignedPo(target, file);
      toast({ title: "Signed copy saved", description: `${file.name} is kept with ${po.poNumber}.` });
      onStored();
    } catch (error) {
      console.error("Failed to upload the signed purchase order:", error);
      setProblem(`${file.name} was not saved. ${failureMessage(error, "Check the internet and choose the file again.")}`);
    } finally {
      setIsUploading(false);
    }
  };

  const choose = (file: File | undefined) => {
    if (!file) return;
    const reason = signedCopyProblem(file);
    setProblem(reason);
    if (reason) return;
    if (po.approvedDocumentUrl) setReplacement(file);
    else void upload(file);
  };

  return (
    <PoSection
      id="po-signed-title"
      title="Signed copy"
      info={`Print the order, have it signed, then keep a scan of it here. A PDF, PNG or JPG of up to ${SIGNED_COPY_LIMIT_MB} MB. Uploading or replacing it takes the right Purchase Orders › Edit or Issue.`}
      className={className}
    >
      <div className="space-y-3">
        {po.approvedDocumentUrl ? (
          <a
            href={po.approvedDocumentUrl}
            target="_blank"
            rel="noreferrer"
            className="flex min-h-10 min-w-0 items-center gap-2 rounded-lg border border-border/60 bg-muted/40 px-3 py-2 text-sm font-medium text-violet-700 underline-offset-4 hover:underline"
          >
            <Paperclip className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0 truncate" title={po.approvedDocumentName || undefined}>
              {po.approvedDocumentName || "Open the signed copy"}
            </span>
            <span className="sr-only">(opens in a new tab)</span>
          </a>
        ) : (
          <p className="text-sm text-muted-foreground">No signed copy yet.</p>
        )}
        {canUpload ? (
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isUploading}
              aria-describedby={problem ? "po-signed-problem" : undefined}
              onClick={() => input.current?.click()}
            >
              {isUploading ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <FileUp className="mr-2 h-4 w-4" aria-hidden="true" />
              )}
              {isUploading ? "Uploading…" : po.approvedDocumentUrl ? "Replace it" : "Upload it"}
            </Button>
            {/* Out of the tab order: the button above opens it. */}
            <input
              ref={input}
              type="file"
              accept={SIGNED_COPY_ACCEPT}
              tabIndex={-1}
              aria-hidden="true"
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                // Cleared, so choosing the same file again after a failure is noticed.
                event.target.value = "";
                choose(file);
              }}
            />
          </>
        ) : null}
        <div role="alert">{problem ? <FieldError id="po-signed-problem">{problem}</FieldError> : null}</div>
      </div>

      <ConfirmDialog
        open={Boolean(replacement)}
        onOpenChange={(open) => (open ? undefined : setReplacement(null))}
        title="Replace the signed copy?"
        description={`${replacement?.name ?? "The new file"} takes the place of ${po.approvedDocumentName || "the copy on file"}, which can then no longer be opened from here.`}
        confirmLabel="Replace"
        onConfirm={() => {
          if (replacement) void upload(replacement);
        }}
      />
    </PoSection>
  );
}
