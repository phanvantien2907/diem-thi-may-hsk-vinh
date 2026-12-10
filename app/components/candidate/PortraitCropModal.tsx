"use client";

import { ImageCropDialog } from "~/components/candidate/ImageCropDialog";

interface PortraitCropModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sourceFile: File | null;
  onConfirm: (croppedFile: File) => void;
}

/**
 * Wrapper tương thích ngược cho ImageCropDialog ở chế độ chân dung 3×4.
 */
export function PortraitCropModal(props: PortraitCropModalProps) {
  return <ImageCropDialog {...props} mode="portrait" />;
}
