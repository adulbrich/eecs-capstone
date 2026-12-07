import { Upload } from "lucide-react";
import { ConfirmDialog } from "#/components/confirm-dialog";
import { Button } from "#/components/ui/button";

/**
 * Opens the rubric file picker, asking first when another file would discard
 * canned comments: their ids are positions in a rubric, so none carry over.
 */
export function RubricFileButton({
  fileName,
  onOpen,
  savedComments,
}: {
  fileName: string | undefined;
  onOpen: () => void;
  savedComments: number;
}) {
  const button = (onClick?: () => void) => (
    <Button onClick={onClick} size="sm" type="button" variant="outline">
      <Upload aria-hidden="true" />
      {fileName ?? "Choose rubric CSV"}
    </Button>
  );
  if (savedComments === 0) {
    return button(onOpen);
  }
  return (
    <ConfirmDialog
      busyLabel="Choosing..."
      confirmLabel="Choose another rubric"
      description={`Another rubric file discards your ${savedComments} canned ${savedComments === 1 ? "comment" : "comments"} once you pick it. Export them as CSV first to keep them.`}
      onConfirm={onOpen}
      title="Choose another rubric?"
    >
      {button()}
    </ConfirmDialog>
  );
}
