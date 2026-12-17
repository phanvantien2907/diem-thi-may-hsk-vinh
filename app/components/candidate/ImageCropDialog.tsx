"use client";

import * as React from "react";
import {
  ZoomIn,
  ZoomOut,
  RotateCw,
  RotateCcw,
  Lock,
  Unlock,
  Check,
  Loader2,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "~/components/ui/dialog";
import { Button } from "~/components/ui/button";
import {
  clampCropBoxToBounds,
  computeStageImageLayout,
  createInitialCropBox,
  cropRotatedImageToFile,
  ID_CARD_ASPECT_RATIO,
  loadBrowserImage,
  mapCropBoxToImageRect,
  MAX_CROP_ZOOM,
  MIN_CROP_BOX_SIZE_PX,
  MIN_CROP_ZOOM,
  moveCropBox2D,
  normalizeRotationDeg,
  PORTRAIT_ASPECT_RATIO,
  resizeCropBoxByCorner,
  type CropBoxRect,
  type CropCornerHandle,
  type CropDialogMode,
  type CropRotationDeg,
} from "~/lib/imageTransform";

export interface ImageCropDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Chế độ cắt: portrait (3:4 = 0.75) | cccd_front / cccd_back (85.6:53.98 = 1.586) */
  mode: CropDialogMode;
  /** File ảnh gốc đang được căn chỉnh */
  sourceFile: File | null;
  /** Callback nhận File JPEG (quality 0.92) sau khi người dùng nhấn Enter hoặc Xác nhận */
  onConfirm: (croppedFile: File) => void;
}

const DIALOG_COPY: Record<
  CropDialogMode,
  { title: string; description: string; ratioLabel: string }
> = {
  portrait: {
    title: "Căn chỉnh ảnh chân dung 3×4",
    description:
      "Kéo 4 góc để thu nhỏ/phóng to khung hoặc kéo bên trong để di chuyển tự do 2 chiều (600×800 px).",
    ratioLabel: "3:4",
  },
  cccd_front: {
    title: "Căn chỉnh ảnh mặt trước CCCD / Căn cước",
    description:
      "Kéo 4 góc trắng ôm sát cạnh thẻ, kéo bên trong để di chuyển tự do 2 chiều (trái–phải, lên–xuống) rồi nhấn Enter.",
    ratioLabel: "1.586:1",
  },
  cccd_back: {
    title: "Căn chỉnh ảnh mặt sau CCCD / Căn cước",
    description:
      "Kéo 4 góc trắng ôm sát cạnh thẻ, kéo bên trong để di chuyển tự do 2 chiều (trái–phải, lên–xuống) rồi nhấn Enter.",
    ratioLabel: "1.586:1",
  },
};

type DragInteraction =
  | {
      kind: "corner";
      corner: CropCornerHandle;
      pointerX: number;
      pointerY: number;
      startBox: CropBoxRect;
    }
  | {
      kind: "move_box";
      pointerX: number;
      pointerY: number;
      startBox: CropBoxRect;
    }
  | {
      kind: "pan_image";
      pointerX: number;
      pointerY: number;
      startPanX: number;
      startPanY: number;
    };

const CORNER_HANDLES: Array<{
  corner: CropCornerHandle;
  positionClass: string;
  cursorClass: string;
  bracketClass: string;
  label: string;
}> = [
  {
    corner: "nw",
    positionClass: "-top-2 -left-2",
    cursorClass: "cursor-nwse-resize",
    bracketClass: "top-2 left-2 border-t-[3px] border-l-[3px] rounded-tl-md",
    label: "Thu phóng góc trên trái",
  },
  {
    corner: "ne",
    positionClass: "-top-2 -right-2",
    cursorClass: "cursor-nesw-resize",
    bracketClass: "top-2 right-2 border-t-[3px] border-r-[3px] rounded-tr-md",
    label: "Thu phóng góc trên phải",
  },
  {
    corner: "sw",
    positionClass: "-bottom-2 -left-2",
    cursorClass: "cursor-nesw-resize",
    bracketClass: "bottom-2 left-2 border-b-[3px] border-l-[3px] rounded-bl-md",
    label: "Thu phóng góc dưới trái",
  },
  {
    corner: "se",
    positionClass: "-bottom-2 -right-2",
    cursorClass: "cursor-nwse-resize",
    bracketClass: "bottom-2 right-2 border-b-[3px] border-r-[3px] rounded-br-md",
    label: "Thu phóng góc dưới phải",
  },
];

export function ImageCropDialog({
  open,
  onOpenChange,
  mode,
  sourceFile,
  onConfirm,
}: ImageCropDialogProps) {
  const isPortrait = mode === "portrait";
  const targetRatio = isPortrait ? PORTRAIT_ASPECT_RATIO : ID_CARD_ASPECT_RATIO;
  const fallbackStageSize = isPortrait
    ? { width: 320, height: 360 }
    : { width: 440, height: 300 };

  const [imageUrl, setImageUrl] = React.useState<string | null>(null);
  const [naturalSize, setNaturalSize] = React.useState<{
    width: number;
    height: number;
  } | null>(null);
  const [stageSize, setStageSize] = React.useState(fallbackStageSize);
  const [zoom, setZoom] = React.useState<number>(1);
  const [rotationDeg, setRotationDeg] = React.useState<CropRotationDeg>(0);
  const [pan, setPan] = React.useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [lockRatio, setLockRatio] = React.useState<boolean>(isPortrait);
  const [cropBox, setCropBox] = React.useState<CropBoxRect | null>(null);
  const [isExporting, setIsExporting] = React.useState(false);
  const [cropError, setCropError] = React.useState<string | null>(null);

  const stageRef = React.useRef<HTMLDivElement | null>(null);
  const interactionRef = React.useRef<DragInteraction | null>(null);

  // Đo kích thước thực của stage (responsive từ mobile 320px đến desktop)
  React.useEffect(() => {
    if (!open) return;
    const el = stageRef.current;
    if (!el) return;

    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 40 && rect.height > 40) {
        setStageSize({ width: rect.width, height: rect.height });
      }
    };

    updateSize();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(updateSize);
    observer.observe(el);
    return () => observer.disconnect();
  }, [open]);

  // Nạp ảnh gốc và đặt lại trạng thái mỗi khi mở dialog
  React.useEffect(() => {
    if (!open || !sourceFile) return;

    let isCancelled = false;
    setCropError(null);
    setZoom(1);
    setRotationDeg(0);
    setPan({ x: 0, y: 0 });
    setLockRatio(isPortrait);
    setCropBox(null);

    const objectUrl = URL.createObjectURL(sourceFile);
    setImageUrl(objectUrl);

    loadBrowserImage(sourceFile)
      .then((img) => {
        if (isCancelled) return;
        setNaturalSize({
          width: img.naturalWidth,
          height: img.naturalHeight,
        });
      })
      .catch((err) => {
        if (isCancelled) return;
        setCropError(
          err instanceof Error ? err.message : "Không thể đọc ảnh để căn chỉnh."
        );
      });

    return () => {
      isCancelled = true;
      URL.revokeObjectURL(objectUrl);
    };
  }, [open, sourceFile, isPortrait]);

  const layout = React.useMemo(() => {
    if (!naturalSize) return null;
    return computeStageImageLayout({
      imageWidth: naturalSize.width,
      imageHeight: naturalSize.height,
      stageWidth: stageSize.width,
      stageHeight: stageSize.height,
      panX: pan.x,
      panY: pan.y,
      zoom,
      rotationDeg,
    });
  }, [naturalSize, stageSize.width, stageSize.height, pan.x, pan.y, zoom, rotationDeg]);

  // Khởi tạo hoặc kẹp lại cropBox khi ảnh/stage/rotation sẵn sàng
  React.useEffect(() => {
    if (!layout) return;
    setCropBox((prev) => {
      if (!prev) {
        return createInitialCropBox(layout.visibleBounds, targetRatio, 0.86);
      }
      return clampCropBoxToBounds(prev, layout.visibleBounds, MIN_CROP_BOX_SIZE_PX);
    });
  }, [layout, targetRatio]);

  const handleZoomChange = React.useCallback(
    (nextZoomRaw: number) => {
      const nextZoom = Math.min(MAX_CROP_ZOOM, Math.max(MIN_CROP_ZOOM, nextZoomRaw));
      if (!naturalSize) {
        setZoom(nextZoom);
        return;
      }
      const nextLayout = computeStageImageLayout({
        imageWidth: naturalSize.width,
        imageHeight: naturalSize.height,
        stageWidth: stageSize.width,
        stageHeight: stageSize.height,
        panX: pan.x,
        panY: pan.y,
        zoom: nextZoom,
        rotationDeg,
      });
      setZoom(nextLayout.clampedZoom);
      setPan({ x: nextLayout.clampedPanX, y: nextLayout.clampedPanY });
    },
    [naturalSize, pan.x, pan.y, rotationDeg, stageSize.height, stageSize.width]
  );

  const handleRotate90 = React.useCallback(() => {
    if (isExporting) return;
    setRotationDeg((prev) => normalizeRotationDeg(prev + 90));
    setPan({ x: 0, y: 0 });
    setCropBox(null);
  }, [isExporting]);

  const handleReset = React.useCallback(() => {
    if (isExporting) return;
    setZoom(1);
    setRotationDeg(0);
    setPan({ x: 0, y: 0 });
    setCropBox(null);
  }, [isExporting]);

  const handleConfirmCrop = React.useCallback(async () => {
    if (!sourceFile || !naturalSize || !layout || !cropBox || isExporting) return;
    setIsExporting(true);
    setCropError(null);
    try {
      const imageRect = mapCropBoxToImageRect({
        cropBox,
        imageLeft: layout.imageLeft,
        imageTop: layout.imageTop,
        totalScale: layout.totalScale,
        effectiveWidth: layout.effectiveWidth,
        effectiveHeight: layout.effectiveHeight,
      });

      const croppedFile = await cropRotatedImageToFile(sourceFile, {
        mode,
        crop: imageRect,
        rotationDeg,
        originalFileName: sourceFile.name,
        quality: 0.85,
        preserveSelectionAspect: !lockRatio || !isPortrait,
      });
      onConfirm(croppedFile);
      onOpenChange(false);
    } catch (err) {
      setCropError(
        err instanceof Error ? err.message : "Không thể cắt ảnh. Vui lòng thử lại."
      );
    } finally {
      setIsExporting(false);
    }
  }, [
    cropBox,
    isExporting,
    isPortrait,
    layout,
    lockRatio,
    mode,
    naturalSize,
    onConfirm,
    onOpenChange,
    rotationDeg,
    sourceFile,
  ]);

  // Phím tắt: Enter = Cắt & Xác nhận, Escape = Hủy bỏ
  React.useEffect(() => {
    if (!open) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Enter" && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        e.stopPropagation();
        void handleConfirmCrop();
      } else if (e.key === "Escape") {
        e.preventDefault();
        if (!isExporting) {
          onOpenChange(false);
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [open, handleConfirmCrop, isExporting, onOpenChange]);

  // ── Pointer Events: 4 góc resize, kéo di chuyển 2D khung cắt, hoặc pan ảnh khi zoom ──
  function startCornerResize(
    corner: CropCornerHandle,
    e: React.PointerEvent<HTMLDivElement>
  ) {
    if (!cropBox || isExporting) return;
    e.preventDefault();
    e.stopPropagation();
    stageRef.current?.setPointerCapture(e.pointerId);
    interactionRef.current = {
      kind: "corner",
      corner,
      pointerX: e.clientX,
      pointerY: e.clientY,
      startBox: cropBox,
    };
  }

  function startMoveCropBox(e: React.PointerEvent<HTMLDivElement>) {
    if (!cropBox || isExporting) return;
    e.preventDefault();
    e.stopPropagation();
    stageRef.current?.setPointerCapture(e.pointerId);
    interactionRef.current = {
      kind: "move_box",
      pointerX: e.clientX,
      pointerY: e.clientY,
      startBox: cropBox,
    };
  }

  function startPanImage(e: React.PointerEvent<HTMLDivElement>) {
    if (!layout || isExporting || zoom <= 1) return;
    e.preventDefault();
    stageRef.current?.setPointerCapture(e.pointerId);
    interactionRef.current = {
      kind: "pan_image",
      pointerX: e.clientX,
      pointerY: e.clientY,
      startPanX: layout.clampedPanX,
      startPanY: layout.clampedPanY,
    };
  }

  function handleStagePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const active = interactionRef.current;
    if (!active || !layout || !naturalSize) return;

    const dx = e.clientX - active.pointerX;
    const dy = e.clientY - active.pointerY;

    if (active.kind === "corner") {
      // Giữ Shift sẽ đảo tạm chế độ khóa tỉ lệ khi đang kéo góc
      const shouldLockRatio = e.shiftKey ? !lockRatio : lockRatio;
      const nextBox = resizeCropBoxByCorner({
        box: active.startBox,
        corner: active.corner,
        dx,
        dy,
        bounds: layout.visibleBounds,
        minSize: MIN_CROP_BOX_SIZE_PX,
        lockedAspectRatio: shouldLockRatio ? targetRatio : null,
      });
      setCropBox(nextBox);
      return;
    }

    if (active.kind === "move_box") {
      const nextBox = moveCropBox2D({
        box: active.startBox,
        dx,
        dy,
        bounds: layout.visibleBounds,
      });
      setCropBox(nextBox);
      return;
    }

    if (active.kind === "pan_image") {
      const nextLayout = computeStageImageLayout({
        imageWidth: naturalSize.width,
        imageHeight: naturalSize.height,
        stageWidth: stageSize.width,
        stageHeight: stageSize.height,
        panX: active.startPanX + dx,
        panY: active.startPanY + dy,
        zoom,
        rotationDeg,
      });
      setPan({ x: nextLayout.clampedPanX, y: nextLayout.clampedPanY });
    }
  }

  function handleStagePointerUp(e: React.PointerEvent<HTMLDivElement>) {
    if (!interactionRef.current) return;
    interactionRef.current = null;
    if (stageRef.current?.hasPointerCapture(e.pointerId)) {
      stageRef.current.releasePointerCapture(e.pointerId);
    }
  }

  function handleWheel(e: React.WheelEvent<HTMLDivElement>) {
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.1 : -0.1;
    handleZoomChange(zoom + delta);
  }

  const copy = DIALOG_COPY[mode];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={isPortrait ? "sm:max-w-md p-0" : "sm:max-w-lg p-0"}>
        <DialogHeader className="px-5 pt-5 pb-2">
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription>{copy.description}</DialogDescription>
        </DialogHeader>

        <div className="flex flex-col items-center gap-3.5 px-5 py-2 overflow-y-auto">
          {/* Stage chứa toàn bộ ảnh (contain ở 1x, 2D pan khi zoom) + khung cắt 4 góc tương tác */}
          <div
            ref={stageRef}
            onPointerDown={startPanImage}
            onPointerMove={handleStagePointerMove}
            onPointerUp={handleStagePointerUp}
            onPointerCancel={handleStagePointerUp}
            onWheel={handleWheel}
            style={{
              width: isPortrait ? "min(100%, 320px)" : "min(100%, 440px)",
              height: isPortrait ? "350px" : "290px",
            }}
            className="relative overflow-hidden rounded-xl border border-border bg-black/90 shadow-inner touch-none select-none"
            aria-label={copy.title}
          >
            {imageUrl && layout && naturalSize ? (
              <div
                style={{
                  width: `${layout.renderedWidth}px`,
                  height: `${layout.renderedHeight}px`,
                  transform: `translate3d(${layout.imageLeft}px, ${layout.imageTop}px, 0)`,
                }}
                className="pointer-events-none absolute top-0 left-0 will-change-transform"
              >
                <img
                  src={imageUrl}
                  alt={copy.title}
                  draggable={false}
                  style={{
                    width: `${naturalSize.width * layout.totalScale}px`,
                    height: `${naturalSize.height * layout.totalScale}px`,
                    transform: `translate(-50%, -50%) rotate(${rotationDeg}deg)`,
                  }}
                  className="pointer-events-none absolute top-1/2 left-1/2 max-w-none"
                />
              </div>
            ) : (
              <div className="flex h-full w-full items-center justify-center text-xs text-muted-foreground">
                <Loader2 className="size-5 animate-spin text-primary" />
              </div>
            )}

            {/* Khung cắt tương tác: kéo bên trong để di chuyển tự do X+Y, kéo 4 góc để thu nhỏ/phóng to */}
            {cropBox && layout && (
              <div
                data-testid="interactive-crop-box"
                onPointerDown={startMoveCropBox}
                style={{
                  left: `${cropBox.x}px`,
                  top: `${cropBox.y}px`,
                  width: `${cropBox.width}px`,
                  height: `${cropBox.height}px`,
                  boxShadow: "0 0 0 9999px rgba(0, 0, 0, 0.55)",
                }}
                className="absolute z-10 rounded-md border border-dashed border-white/85 cursor-move touch-none"
              >
                {/* Lưới định hướng bên trong khung cắt */}
                {isPortrait ? (
                  <svg
                    viewBox="0 0 300 400"
                    preserveAspectRatio="none"
                    className="pointer-events-none absolute inset-0 h-full w-full"
                    aria-hidden="true"
                  >
                    <line
                      x1="150"
                      y1="14"
                      x2="150"
                      y2="386"
                      stroke="white"
                      strokeOpacity="0.4"
                      strokeWidth="1"
                      strokeDasharray="4 4"
                    />
                    <ellipse
                      cx="150"
                      cy="152"
                      rx="66"
                      ry="88"
                      fill="none"
                      stroke="white"
                      strokeOpacity="0.85"
                      strokeWidth="2"
                      strokeDasharray="6 4"
                    />
                    <path
                      d="M 24 392 C 38 314, 88 282, 150 282 C 212 282, 262 314, 276 392"
                      fill="none"
                      stroke="white"
                      strokeOpacity="0.85"
                      strokeWidth="2"
                      strokeDasharray="7 4"
                    />
                  </svg>
                ) : (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3"
                  >
                    <div className="border-r border-b border-white/20" />
                    <div className="border-r border-b border-white/20" />
                    <div className="border-b border-white/20" />
                    <div className="border-r border-b border-white/20" />
                    <div className="border-r border-b border-white/20" />
                    <div className="border-b border-white/20" />
                    <div className="border-r border-white/20" />
                    <div className="border-r border-white/20" />
                    <div />
                  </div>
                )}

                {/* 4 tay nắm góc chữ L kéo thả được (Pointer Events cho chuột & cảm ứng) */}
                {CORNER_HANDLES.map((h) => (
                  <div
                    key={h.corner}
                    role="slider"
                    aria-label={h.label}
                    data-corner={h.corner}
                    onPointerDown={(e) => startCornerResize(h.corner, e)}
                    className={`absolute z-20 size-9 touch-none ${h.positionClass} ${h.cursorClass}`}
                  >
                    <span
                      className={`pointer-events-none absolute size-5 border-white shadow-xs ${h.bracketClass}`}
                    />
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Thanh điều khiển Zoom (1x–3x), Khóa tỉ lệ, Xoay 90° & Đặt lại */}
          <div className="flex w-full max-w-[440px] flex-wrap items-center justify-center gap-2">
            <div className="flex flex-1 min-w-[180px] items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                className="rounded-full cursor-pointer shrink-0"
                onClick={() => handleZoomChange(zoom - 0.15)}
                disabled={zoom <= MIN_CROP_ZOOM || isExporting}
                aria-label="Thu nhỏ"
              >
                <ZoomOut className="size-3.5" />
              </Button>

              <input
                type="range"
                min={MIN_CROP_ZOOM}
                max={MAX_CROP_ZOOM}
                step={0.02}
                value={zoom}
                onChange={(e) => handleZoomChange(Number(e.target.value))}
                disabled={isExporting}
                aria-label="Mức thu phóng ảnh"
                className="h-1.5 flex-1 cursor-pointer accent-primary"
              />

              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                className="rounded-full cursor-pointer shrink-0"
                onClick={() => handleZoomChange(zoom + 0.15)}
                disabled={zoom >= MAX_CROP_ZOOM || isExporting}
                aria-label="Phóng to"
              >
                <ZoomIn className="size-3.5" />
              </Button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                type="button"
                variant={lockRatio ? "secondary" : "outline"}
                size="sm"
                className="rounded-full cursor-pointer text-xs px-2.5"
                onClick={() => setLockRatio((prev) => !prev)}
                disabled={isExporting}
                title="Bật/tắt khóa tỉ lệ khung (hoặc giữ Shift khi kéo góc)"
              >
                {lockRatio ? (
                  <Lock className="size-3 mr-1" />
                ) : (
                  <Unlock className="size-3 mr-1" />
                )}
                {lockRatio ? `Khóa ${copy.ratioLabel}` : "Tự do"}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="rounded-full cursor-pointer text-xs px-2.5"
                onClick={handleRotate90}
                disabled={isExporting}
              >
                <RotateCw className="size-3.5 mr-1" />
                Xoay 90°
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="rounded-full cursor-pointer text-xs px-2.5"
                onClick={handleReset}
                disabled={isExporting}
              >
                <RotateCcw className="size-3.5 mr-1" />
                Đặt lại
              </Button>
            </div>
          </div>

          {cropError && (
            <p role="alert" className="text-xs text-destructive text-center">
              {cropError}
            </p>
          )}
        </div>

        <DialogFooter className="mt-2">
          <Button
            type="button"
            variant="outline"
            className="rounded-full cursor-pointer"
            onClick={() => onOpenChange(false)}
            disabled={isExporting}
          >
            Hủy
          </Button>
          <Button
            type="button"
            className="rounded-full cursor-pointer hover:bg-primary/90"
            onClick={() => void handleConfirmCrop()}
            disabled={!naturalSize || !cropBox || isExporting}
          >
            {isExporting ? (
              <>
                <Loader2 className="size-4 mr-1.5 animate-spin" />
                Đang cắt ảnh...
              </>
            ) : (
              <>
                <Check className="size-4 mr-1.5" />
                Xác nhận
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
