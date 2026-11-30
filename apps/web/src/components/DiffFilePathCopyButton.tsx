import { formatFilePathForClipboard } from "@t3tools/client-runtime/media-actions";
import { useGT } from "gt-react";
import { CheckIcon, CopyIcon, SquareArrowOutUpRightIcon } from "lucide-react";
import { useRef } from "react";
import { useCopyToClipboard } from "../hooks/useCopyToClipboard";
import { ANCHORED_COPY_TOAST_TIMEOUT_MS, showAnchoredCopyErrorToast } from "./ui/anchoredCopyToast";
import { Button } from "./ui/button";
import { SharedTooltipTrigger } from "./ui/shared-tooltip";

export function DiffFilePathCopyButton({
  filePath,
  workspaceRoot,
  onOpenInVsCode,
}: {
  filePath: string;
  workspaceRoot: string | undefined;
  onOpenInVsCode?: () => void;
}) {
  const gt = useGT();
  const ref = useRef<HTMLButtonElement>(null);
  const { copyToClipboard, isCopied } = useCopyToClipboard<void>({
    onError: (error) => showAnchoredCopyErrorToast(ref, error),
    timeout: ANCHORED_COPY_TOAST_TIMEOUT_MS,
  });

  return (
    <>
      {onOpenInVsCode ? (
        <SharedTooltipTrigger
          render={
            <Button
              size="icon-micro"
              variant="ghost-muted"
              aria-label={gt("Open file in VS Code")}
              onClick={onOpenInVsCode}
            />
          }
          label={gt("Open in VS Code")}
        >
          <SquareArrowOutUpRightIcon className="size-3" />
        </SharedTooltipTrigger>
      ) : null}
      <SharedTooltipTrigger
        render={
          <Button
            ref={ref}
            size="icon-micro"
            variant="ghost-muted"
            aria-label={gt("Copy file path")}
            onClick={() =>
              copyToClipboard(formatFilePathForClipboard(filePath, workspaceRoot), undefined)
            }
          />
        }
        label={<p>{isCopied ? gt("Copied") : gt("Copy path")}</p>}
      >
        {isCopied ? <CheckIcon className="size-3 text-success" /> : <CopyIcon className="size-3" />}
      </SharedTooltipTrigger>
    </>
  );
}
