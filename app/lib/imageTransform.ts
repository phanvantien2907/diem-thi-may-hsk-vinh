/**
 * Bộ xử lý ảnh phía Client cho luồng eKYC:
 * 1. Ảnh chân dung 3×4 cm: kiểm tra nhanh (JPG/PNG ≤ 5MB), cắt cố định 3:4 (0.75) → 600×800 px.
 * 2. Ảnh CCCD/CMND mặt trước & mặt sau: kiểm tra nhanh (JPG/PNG ≤ 5MB), cắt cố định 1.586 (85.6:53.98)
 *    → 1586×1000 px, hỗ trợ xoay 0°/90°/180°/270° và đánh giá tỉ lệ chuẩn ID-1.
 * 3. Pre-OCR Crop Controller thuần để chặn gọi API upload/OCR cho đến khi người dùng xác nhận (Enter/Click).
 */
import { ensureImageFilename, isAcceptedImageFile } from "./imageFile.ts";

export const PORTRAIT_OUTPUT_WIDTH = 600;
export const PORTRAIT_OUTPUT_HEIGHT = 800;
export const PORTRAIT_ASPECT_RATIO = 3 / 4; // 0.75

/** Chuẩn thẻ căn cước ISO/IEC 7810 ID-1: 85.6mm × 53.98mm ≈ 1.5858:1 (1.586) */
export const ID_CARD_WIDTH_MM = 85.6;
export const ID_CARD_HEIGHT_MM = 53.98;
export const ID_CARD_ASPECT_RATIO = ID_CARD_WIDTH_MM / ID_CARD_HEIGHT_MM; // ~1.58577
export const MAX_CROPPED_LONG_EDGE = 1280;
export const DEFAULT_CROP_JPEG_QUALITY = 0.85;
export const CCCD_OUTPUT_WIDTH = MAX_CROPPED_LONG_EDGE;
export const CCCD_OUTPUT_HEIGHT = Math.round(MAX_CROPPED_LONG_EDGE / ID_CARD_ASPECT_RATIO); // 807

export const MIN_CROP_ZOOM = 1;
export const MAX_CROP_ZOOM = 3;
export const MIN_CROP_BOX_SIZE_PX = 60;
export const MAX_IMAGE_FILE_SIZE_BYTES = 5 * 1024 * 1024; // 5MB

export type CropRotationDeg = 0 | 90 | 180 | 270;
export type CropDialogMode = "portrait" | "cccd_front" | "cccd_back";
export type CropCornerHandle = "nw" | "ne" | "sw" | "se";

export interface CropBoxRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ImageDisplayBounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface StageImageLayoutInput {
  imageWidth: number;
  imageHeight: number;
  stageWidth: number;
  stageHeight: number;
  panX: number;
  panY: number;
  zoom: number;
  rotationDeg?: CropRotationDeg;
}

export interface StageImageLayout {
  clampedZoom: number;
  clampedPanX: number;
  clampedPanY: number;
  effectiveWidth: number;
  effectiveHeight: number;
  totalScale: number;
  renderedWidth: number;
  renderedHeight: number;
  imageLeft: number;
  imageTop: number;
  /** Vùng ảnh thực sự hiển thị trong stage để kẹp khung cắt 4 góc */
  visibleBounds: ImageDisplayBounds;
}

export interface CropViewportInput {
  imageWidth: number;
  imageHeight: number;
  viewportWidth: number;
  viewportHeight: number;
  panX: number;
  panY: number;
  zoom: number;
  rotationDeg?: CropRotationDeg;
}

export type PortraitCropViewportInput = CropViewportInput;

export interface CropComputation {
  clampedZoom: number;
  clampedPanX: number;
  clampedPanY: number;
  effectiveWidth: number;
  effectiveHeight: number;
  totalScale: number;
  renderedWidth: number;
  renderedHeight: number;
  left: number;
  top: number;
  /** Vùng cắt trên ảnh sau xoay (pixel tự nhiên) */
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

export type PortraitCropComputation = CropComputation;

export interface IdCardAspectEvaluation {
  ratio: number;
  isVertical: boolean;
  isOffRatio: boolean;
  warningMessage: string | null;
}

/**
 * Chuẩn hóa góc xoay về một trong 4 mốc 0 | 90 | 180 | 270.
 */
export function normalizeRotationDeg(deg: number): CropRotationDeg {
  const mod = ((Math.round(deg / 90) * 90) % 360 + 360) % 360;
  if (mod === 90 || mod === 180 || mod === 270) return mod;
  return 0;
}

/**
 * Trả về cấu hình tỉ lệ & kích thước xuất chuẩn theo chế độ cắt.
 */
export function getCropModeConfig(mode: CropDialogMode): {
  aspectRatio: number;
  outputWidth: number;
  outputHeight: number;
  fileSuffix: string;
} {
  if (mode === "portrait") {
    return {
      aspectRatio: PORTRAIT_ASPECT_RATIO,
      outputWidth: PORTRAIT_OUTPUT_WIDTH,
      outputHeight: PORTRAIT_OUTPUT_HEIGHT,
      fileSuffix: "_3x4",
    };
  }
  return {
    aspectRatio: ID_CARD_ASPECT_RATIO,
    outputWidth: CCCD_OUTPUT_WIDTH,
    outputHeight: CCCD_OUTPUT_HEIGHT,
    fileSuffix: mode === "cccd_front" ? "_front_cropped" : "_back_cropped",
  };
}

/**
 * Kiểm tra nhanh cho ảnh chân dung 3×4:
 * - Chỉ nhận định dạng JPG / JPEG / PNG
 * - Dung lượng ≤ 5MB
 */
export function validatePortraitQuickCheck(
  file: { name?: string; type?: string; size: number },
  maxBytes: number = MAX_IMAGE_FILE_SIZE_BYTES
): string | null {
  if (!isAcceptedImageFile(file, false)) {
    return "Ảnh chân dung chỉ chấp nhận định dạng JPG, JPEG hoặc PNG.";
  }
  if (file.size > maxBytes) {
    const limitMb = Math.round(maxBytes / (1024 * 1024));
    return `Dung lượng ảnh không được vượt quá ${limitMb}MB.`;
  }
  return null;
}

/**
 * Kiểm tra nhanh cho ảnh CCCD mặt trước/sau: JPG / JPEG / PNG ≤ 5MB.
 */
export function validateIdCardQuickCheck(
  file: { name?: string; type?: string; size: number },
  maxBytes: number = MAX_IMAGE_FILE_SIZE_BYTES
): string | null {
  if (!isAcceptedImageFile(file, false)) {
    return "Chỉ chấp nhận ảnh định dạng JPG, JPEG hoặc PNG.";
  }
  if (file.size > maxBytes) {
    const limitMb = Math.round(maxBytes / (1024 * 1024));
    return `Dung lượng ảnh không được vượt quá ${limitMb}MB.`;
  }
  return null;
}

/**
 * Tính toán vùng hiển thị và vùng cắt (sx, sy, sw, sh) cho cả 3:4 và 1.586:1,
 * hỗ trợ góc xoay 0°/90°/180°/270° và tự động kẹp panX/panY để ảnh phủ kín khung.
 */
export function computeCropRect(input: CropViewportInput): CropComputation {
  const rawW = Math.max(1, input.imageWidth);
  const rawH = Math.max(1, input.imageHeight);
  const rotation = normalizeRotationDeg(input.rotationDeg ?? 0);
  const isQuarterTurn = rotation === 90 || rotation === 270;
  const effW = isQuarterTurn ? rawH : rawW;
  const effH = isQuarterTurn ? rawW : rawH;

  const vpW = Math.max(1, input.viewportWidth);
  const vpH = Math.max(1, input.viewportHeight);

  const clampedZoom = Math.min(
    MAX_CROP_ZOOM,
    Math.max(MIN_CROP_ZOOM, Number.isFinite(input.zoom) ? input.zoom : 1)
  );
  const baseScale = Math.max(vpW / effW, vpH / effH);
  const totalScale = baseScale * clampedZoom;

  const renderedWidth = effW * totalScale;
  const renderedHeight = effH * totalScale;

  const maxPanX = Math.max(0, (renderedWidth - vpW) / 2);
  const maxPanY = Math.max(0, (renderedHeight - vpH) / 2);

  const rawPanX = Number.isFinite(input.panX) ? input.panX : 0;
  const rawPanY = Number.isFinite(input.panY) ? input.panY : 0;

  const clampedPanX = Math.min(maxPanX, Math.max(-maxPanX, rawPanX));
  const clampedPanY = Math.min(maxPanY, Math.max(-maxPanY, rawPanY));

  const left = (vpW - renderedWidth) / 2 + clampedPanX;
  const top = (vpH - renderedHeight) / 2 + clampedPanY;

  const sw = Math.min(effW, vpW / totalScale);
  const sh = Math.min(effH, vpH / totalScale);
  const sx = Math.min(Math.max(0, -left / totalScale), Math.max(0, effW - sw));
  const sy = Math.min(Math.max(0, -top / totalScale), Math.max(0, effH - sh));

  return {
    clampedZoom,
    clampedPanX,
    clampedPanY,
    effectiveWidth: effW,
    effectiveHeight: effH,
    totalScale,
    renderedWidth,
    renderedHeight,
    left,
    top,
    sx,
    sy,
    sw,
    sh,
  };
}

/** Giữ tương thích ngược tên hàm cũ */
export const computePortraitCropRect = computeCropRect;

function clampNumber(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.min(max, Math.max(min, value));
}

/**
 * Tính bố cục hiển thị ảnh trong stage theo chế độ `contain` ở zoom = 1
 * (hiển thị trọn vẹn 4 góc ảnh) và mở khóa kéo 2 chiều (X + Y) khi zoom > 1.
 */
export function computeStageImageLayout(
  input: StageImageLayoutInput
): StageImageLayout {
  const rawW = Math.max(1, input.imageWidth);
  const rawH = Math.max(1, input.imageHeight);
  const rotation = normalizeRotationDeg(input.rotationDeg ?? 0);
  const isQuarterTurn = rotation === 90 || rotation === 270;
  const effW = isQuarterTurn ? rawH : rawW;
  const effH = isQuarterTurn ? rawW : rawH;

  const stageW = Math.max(1, input.stageWidth);
  const stageH = Math.max(1, input.stageHeight);

  const clampedZoom = clampNumber(
    Number.isFinite(input.zoom) ? input.zoom : 1,
    MIN_CROP_ZOOM,
    MAX_CROP_ZOOM
  );
  const baseScale = Math.min(stageW / effW, stageH / effH);
  const totalScale = baseScale * clampedZoom;

  const renderedWidth = effW * totalScale;
  const renderedHeight = effH * totalScale;

  const maxPanX = Math.max(0, (renderedWidth - stageW) / 2);
  const maxPanY = Math.max(0, (renderedHeight - stageH) / 2);

  const clampedPanX = clampNumber(
    Number.isFinite(input.panX) ? input.panX : 0,
    -maxPanX,
    maxPanX
  );
  const clampedPanY = clampNumber(
    Number.isFinite(input.panY) ? input.panY : 0,
    -maxPanY,
    maxPanY
  );

  const imageLeft = (stageW - renderedWidth) / 2 + clampedPanX;
  const imageTop = (stageH - renderedHeight) / 2 + clampedPanY;

  const visibleBounds: ImageDisplayBounds = {
    left: Math.max(0, imageLeft),
    top: Math.max(0, imageTop),
    right: Math.min(stageW, imageLeft + renderedWidth),
    bottom: Math.min(stageH, imageTop + renderedHeight),
  };

  return {
    clampedZoom,
    clampedPanX,
    clampedPanY,
    effectiveWidth: effW,
    effectiveHeight: effH,
    totalScale,
    renderedWidth,
    renderedHeight,
    imageLeft,
    imageTop,
    visibleBounds,
  };
}

/**
 * Tạo khung cắt 4 góc ban đầu nằm giữa vùng ảnh hiển thị theo tỉ lệ gợi ý.
 */
export function createInitialCropBox(
  bounds: ImageDisplayBounds,
  aspectRatio: number,
  insetRatio = 0.86
): CropBoxRect {
  const availW = Math.max(1, bounds.right - bounds.left);
  const availH = Math.max(1, bounds.bottom - bounds.top);
  const ratio = aspectRatio > 0 ? aspectRatio : ID_CARD_ASPECT_RATIO;

  let width = availW * insetRatio;
  let height = width / ratio;
  if (height > availH * insetRatio) {
    height = availH * insetRatio;
    width = height * ratio;
  }

  width = clampNumber(width, Math.min(MIN_CROP_BOX_SIZE_PX, availW), availW);
  height = clampNumber(height, Math.min(MIN_CROP_BOX_SIZE_PX, availH), availH);

  return {
    x: bounds.left + (availW - width) / 2,
    y: bounds.top + (availH - height) / 2,
    width,
    height,
  };
}

/**
 * Kẹp khung cắt nằm gọn trong biên ảnh hiển thị (khi zoom hoặc đổi kích thước stage).
 */
export function clampCropBoxToBounds(
  box: CropBoxRect,
  bounds: ImageDisplayBounds,
  minSize: number = MIN_CROP_BOX_SIZE_PX
): CropBoxRect {
  const availW = Math.max(1, bounds.right - bounds.left);
  const availH = Math.max(1, bounds.bottom - bounds.top);
  const width = clampNumber(box.width, Math.min(minSize, availW), availW);
  const height = clampNumber(box.height, Math.min(minSize, availH), availH);
  const x = clampNumber(box.x, bounds.left, bounds.right - width);
  const y = clampNumber(box.y, bounds.top, bounds.bottom - height);
  return { x, y, width, height };
}

/**
 * Di chuyển khung cắt tự do 2 chiều (trái–phải X và lên–xuống Y) trong biên ảnh hiển thị.
 */
export function moveCropBox2D(params: {
  box: CropBoxRect;
  dx: number;
  dy: number;
  bounds: ImageDisplayBounds;
}): CropBoxRect {
  const { box, dx, dy, bounds } = params;
  const x = clampNumber(box.x + dx, bounds.left, bounds.right - box.width);
  const y = clampNumber(box.y + dy, bounds.top, bounds.bottom - box.height);
  return {
    x,
    y,
    width: box.width,
    height: box.height,
  };
}

/**
 * Co giãn khung cắt bằng cách kéo 1 trong 4 góc chữ L (nw/ne/sw/se).
 * - Giữ cố định góc đối diện.
 * - Kẹp chặt trong biên ảnh hiển thị và đảm bảo minWidth/minHeight >= 60px.
 * - Hỗ trợ chế độ tự do hoặc khóa tỉ lệ (lockedAspectRatio).
 */
export function resizeCropBoxByCorner(params: {
  box: CropBoxRect;
  corner: CropCornerHandle;
  dx: number;
  dy: number;
  bounds: ImageDisplayBounds;
  minSize?: number;
  lockedAspectRatio?: number | null;
}): CropBoxRect {
  const {
    box,
    corner,
    dx,
    dy,
    bounds,
    minSize = MIN_CROP_BOX_SIZE_PX,
    lockedAspectRatio = null,
  } = params;

  const isLeft = corner === "nw" || corner === "sw";
  const isTop = corner === "nw" || corner === "ne";

  // Góc neo (đối diện với góc đang kéo)
  const anchorX = isLeft ? box.x + box.width : box.x;
  const anchorY = isTop ? box.y + box.height : box.y;

  const maxW = Math.max(1, isLeft ? anchorX - bounds.left : bounds.right - anchorX);
  const maxH = Math.max(1, isTop ? anchorY - bounds.top : bounds.bottom - anchorY);
  const minW = Math.min(minSize, maxW);
  const minH = Math.min(minSize, maxH);

  const proposedW = isLeft ? box.width - dx : box.width + dx;
  const proposedH = isTop ? box.height - dy : box.height + dy;

  let width: number;
  let height: number;

  if (lockedAspectRatio && lockedAspectRatio > 0) {
    const ratio = lockedAspectRatio;
    if (Math.abs(dx) >= Math.abs(dy) * ratio) {
      width = clampNumber(proposedW, minW, maxW);
      height = width / ratio;
    } else {
      height = clampNumber(proposedH, minH, maxH);
      width = height * ratio;
    }

    if (width > maxW) {
      width = maxW;
      height = width / ratio;
    }
    if (height > maxH) {
      height = maxH;
      width = height * ratio;
    }
    if (width < minW) {
      width = minW;
      height = Math.min(maxH, width / ratio);
      width = height * ratio;
    }
    if (height < minH) {
      height = minH;
      width = Math.min(maxW, height * ratio);
      height = width / ratio;
    }
  } else {
    width = clampNumber(proposedW, minW, maxW);
    height = clampNumber(proposedH, minH, maxH);
  }

  const x = isLeft ? anchorX - width : anchorX;
  const y = isTop ? anchorY - height : anchorY;

  return { x, y, width, height };
}

/**
 * Ánh xạ tọa độ khung cắt CSS (x, y, width, height) sang tọa độ pixel thực trên ảnh gốc đã xoay.
 */
export function mapCropBoxToImageRect(params: {
  cropBox: CropBoxRect;
  imageLeft: number;
  imageTop: number;
  totalScale: number;
  effectiveWidth: number;
  effectiveHeight: number;
}): Pick<CropComputation, "sx" | "sy" | "sw" | "sh"> {
  const scale = Math.max(1e-6, params.totalScale);
  const effW = Math.max(1, params.effectiveWidth);
  const effH = Math.max(1, params.effectiveHeight);

  const sx = clampNumber((params.cropBox.x - params.imageLeft) / scale, 0, effW - 1);
  const sy = clampNumber((params.cropBox.y - params.imageTop) / scale, 0, effH - 1);
  const sw = clampNumber(params.cropBox.width / scale, 1, effW - sx);
  const sh = clampNumber(params.cropBox.height / scale, 1, effH - sy);

  return { sx, sy, sw, sh };
}

/**
 * Đánh giá tỉ lệ khung ảnh CCCD/CMND so với chuẩn thẻ ngang 85.6 × 53.98 mm (~1.586:1).
 */
export function evaluateIdCardAspectRatio(
  width: number,
  height: number
): IdCardAspectEvaluation {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return {
      ratio: 0,
      isVertical: false,
      isOffRatio: false,
      warningMessage: null,
    };
  }

  const ratio = width / height;
  const isVertical = width < height;
  const isOffRatio = isVertical || ratio < 1.15 || ratio > 2.25;

  if (isVertical) {
    return {
      ratio,
      isVertical: true,
      isOffRatio: true,
      warningMessage:
        'Ảnh có vẻ không phải ảnh thẻ nằm ngang (ảnh đang xoay dọc). Bạn có thể bấm "Xoay 90°" để xoay ngang thẻ.',
    };
  }

  if (isOffRatio) {
    return {
      ratio,
      isVertical: false,
      isOffRatio: true,
      warningMessage:
        "Ảnh có vẻ không phải ảnh thẻ nằm ngang (tỉ lệ khá lệch so với thẻ ~1.586:1). Hãy kiểm tra thẻ nằm trọn trong khung dẫn.",
    };
  }

  return {
    ratio,
    isVertical: false,
    isOffRatio: false,
    warningMessage: null,
  };
}

/**
 * Bộ điều phối trạng thái thuần Pre-OCR Crop Flow:
 * Đảm bảo chọn/thả ảnh chỉ mở Dialog cắt và KHÔNG phát bất kỳ lệnh mạng nào
 * cho đến khi người dùng xác nhận (Enter hoặc bấm nút "Cắt & Xác nhận").
 */
export interface PreOcrCropSessionState<TFile = File> {
  isOpen: boolean;
  mode: CropDialogMode | null;
  pendingFile: TFile | null;
  committedFiles: Partial<Record<CropDialogMode, TFile>>;
  originalFiles: Partial<Record<CropDialogMode, TFile>>;
}

export function createInitialPreOcrCropState<TFile = File>(): PreOcrCropSessionState<TFile> {
  return {
    isOpen: false,
    mode: null,
    pendingFile: null,
    committedFiles: {},
    originalFiles: {},
  };
}

/**
 * Chặn file được chọn để mở Dialog cắt; không phát network request.
 */
export function interceptFileForCrop<TFile = File>(
  state: PreOcrCropSessionState<TFile>,
  mode: CropDialogMode,
  file: TFile
): PreOcrCropSessionState<TFile> {
  return {
    ...state,
    isOpen: true,
    mode,
    pendingFile: file,
    originalFiles: {
      ...state.originalFiles,
      [mode]: file,
    },
  };
}

/**
 * Hủy bỏ (Esc / nút Hủy): đóng dialog mà không làm thay đổi ảnh đã commit trên form.
 */
export function cancelPendingCrop<TFile = File>(
  state: PreOcrCropSessionState<TFile>
): PreOcrCropSessionState<TFile> {
  return {
    ...state,
    isOpen: false,
    mode: null,
    pendingFile: null,
  };
}

/**
 * Mở lại hộp thoại cắt từ file gốc đã lưu cache ("Chỉnh sửa khung hình").
 */
export function reopenRecropFromCache<TFile = File>(
  state: PreOcrCropSessionState<TFile>,
  mode: CropDialogMode
): PreOcrCropSessionState<TFile> {
  const cachedOriginal = state.originalFiles[mode];
  if (!cachedOriginal) return state;
  return {
    ...state,
    isOpen: true,
    mode,
    pendingFile: cachedOriginal,
  };
}

/**
 * Xác nhận cắt (Enter / click): lưu ảnh đã cắt vào form và kích hoạt callback gọi API OCR / AI.
 */
export function commitCroppedFileAndDispatch<TFile = File>(
  state: PreOcrCropSessionState<TFile>,
  croppedFile: TFile,
  onDispatchPipeline: (mode: CropDialogMode, croppedFile: TFile) => void
): PreOcrCropSessionState<TFile> {
  if (!state.isOpen || !state.mode) {
    return state;
  }
  const activeMode = state.mode;
  onDispatchPipeline(activeMode, croppedFile);
  return {
    ...state,
    isOpen: false,
    mode: null,
    pendingFile: null,
    committedFiles: {
      ...state.committedFiles,
      [activeMode]: croppedFile,
    },
  };
}

/**
 * Tải một File hoặc URL thành HTMLImageElement trên trình duyệt.
 */
export function loadBrowserImage(source: File | Blob | string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const isString = typeof source === "string";
    const objectUrl = isString ? source : URL.createObjectURL(source);
    const img = new Image();
    if (isString && /^https?:\/\//i.test(source)) {
      img.crossOrigin = "anonymous";
    }

    img.onload = () => {
      if (!isString) {
        URL.revokeObjectURL(objectUrl);
      }
      resolve(img);
    };

    img.onerror = () => {
      if (!isString) {
        URL.revokeObjectURL(objectUrl);
      }
      reject(new Error("Không thể đọc dữ liệu hình ảnh. Vui lòng chọn tệp ảnh hợp lệ."));
    };

    img.src = objectUrl;
  });
}

/**
 * Đọc kích thước gốc (naturalWidth, naturalHeight) của ảnh.
 */
export async function readImageDimensions(
  source: File | Blob | string
): Promise<{ width: number; height: number }> {
  const img = await loadBrowserImage(source);
  return { width: img.naturalWidth, height: img.naturalHeight };
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality?: number
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error("Không thể kết xuất tệp ảnh sau khi xử lý."));
          return;
        }
        resolve(blob);
      },
      mimeType,
      quality
    );
  });
}

/**
 * Cắt chính xác vùng ảnh (hỗ trợ xoay 0°/90°/180°/270°) và xuất File JPEG chất lượng 0.92.
 */
export async function cropRotatedImageToFile(
  source: File | Blob | string,
  options: {
    mode: CropDialogMode;
    crop: Pick<CropComputation, "sx" | "sy" | "sw" | "sh">;
    rotationDeg?: CropRotationDeg;
    originalFileName?: string;
    quality?: number;
    preserveSelectionAspect?: boolean;
  }
): Promise<File> {
  const img = await loadBrowserImage(source);
  const rotation = normalizeRotationDeg(options.rotationDeg ?? 0);
  const modeCfg = getCropModeConfig(options.mode);

  let outputWidth = modeCfg.outputWidth;
  let outputHeight = modeCfg.outputHeight;

  if (options.preserveSelectionAspect && options.crop.sw > 0 && options.crop.sh > 0) {
    const selRatio = options.crop.sw / options.crop.sh;
    if (options.mode === "portrait") {
      // Nếu tỉ lệ xấp xỉ 3:4 giữ đúng 600×800; nếu cắt tự do giữ tỉ lệ thực ở cạnh dài 800px
      if (Math.abs(selRatio - PORTRAIT_ASPECT_RATIO) > 0.03) {
        if (selRatio >= 1) {
          outputWidth = 800;
          outputHeight = Math.max(1, Math.round(800 / selRatio));
        } else {
          outputHeight = 800;
          outputWidth = Math.max(1, Math.round(800 * selRatio));
        }
      }
    } else {
      const maxEdge = Math.min(
        MAX_CROPPED_LONG_EDGE,
        Math.max(800, Math.round(Math.max(options.crop.sw, options.crop.sh)))
      );
      if (selRatio >= 1) {
        outputWidth = maxEdge;
        outputHeight = Math.max(1, Math.round(maxEdge / selRatio));
      } else {
        outputHeight = maxEdge;
        outputWidth = Math.max(1, Math.round(maxEdge * selRatio));
      }
    }
  }

  const fileSuffix = modeCfg.fileSuffix;

  let drawableSource: CanvasImageSource = img;

  if (rotation !== 0) {
    const isQuarterTurn = rotation === 90 || rotation === 270;
    const rotatedCanvas = document.createElement("canvas");
    rotatedCanvas.width = isQuarterTurn ? img.naturalHeight : img.naturalWidth;
    rotatedCanvas.height = isQuarterTurn ? img.naturalWidth : img.naturalHeight;

    const rCtx = rotatedCanvas.getContext("2d");
    if (!rCtx) {
      throw new Error("Trình duyệt không hỗ trợ xử lý ảnh Canvas 2D.");
    }
    rCtx.imageSmoothingEnabled = true;
    rCtx.imageSmoothingQuality = "high";
    rCtx.translate(rotatedCanvas.width / 2, rotatedCanvas.height / 2);
    rCtx.rotate((rotation * Math.PI) / 180);
    rCtx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
    drawableSource = rotatedCanvas;
  }

  const outCanvas = document.createElement("canvas");
  outCanvas.width = outputWidth;
  outCanvas.height = outputHeight;

  const ctx = outCanvas.getContext("2d");
  if (!ctx) {
    throw new Error("Trình duyệt không hỗ trợ xử lý ảnh Canvas 2D.");
  }

  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, outputWidth, outputHeight);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";

  ctx.drawImage(
    drawableSource,
    options.crop.sx,
    options.crop.sy,
    options.crop.sw,
    options.crop.sh,
    0,
    0,
    outputWidth,
    outputHeight
  );

  const blob = await canvasToBlob(
    outCanvas,
    "image/jpeg",
    options.quality ?? DEFAULT_CROP_JPEG_QUALITY
  );
  const rawName = options.originalFileName || "upload.jpg";
  const baseName = rawName.replace(/\.[^/.]+$/, "") || "upload";
  return new File([blob], `${baseName}${fileSuffix}.jpg`, {
    type: "image/jpeg",
    lastModified: Date.now(),
  });
}

/**
 * Giữ tương thích ngược: cắt ảnh chân dung 3:4 chuẩn 600×800 px.
 */
export async function cropPortraitToFile(
  source: File | Blob | string,
  crop: Pick<PortraitCropComputation, "sx" | "sy" | "sw" | "sh">,
  originalFileName = "portrait_3x4.jpg",
  rotationDeg: CropRotationDeg = 0
): Promise<File> {
  return cropRotatedImageToFile(source, {
    mode: "portrait",
    crop,
    rotationDeg,
    originalFileName,
    quality: 0.92,
  });
}

/**
 * Xoay ảnh CCCD/CMND 90° thuận chiều kim đồng hồ mà KHÔNG cắt xén bất kỳ pixel nào.
 */
export async function rotateImageFile90Deg(
  source: File | string,
  fallbackName = "cccd_rotated.jpg"
): Promise<{ file: File; width: number; height: number }> {
  const img = await loadBrowserImage(source);
  const srcW = img.naturalWidth;
  const srcH = img.naturalHeight;

  const canvas = document.createElement("canvas");
  canvas.width = srcH;
  canvas.height = srcW;

  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Trình duyệt không hỗ trợ xoay ảnh Canvas 2D.");
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate(Math.PI / 2);
  ctx.drawImage(img, -srcW / 2, -srcH / 2);

  const isPng =
    typeof source !== "string" &&
    (source.type || "").toLowerCase() === "image/png";
  const outputMime = isPng ? "image/png" : "image/jpeg";
  const blob = await canvasToBlob(canvas, outputMime, isPng ? undefined : 0.92);

  const rawFileName =
    typeof source !== "string" ? ensureImageFilename(source) : fallbackName;
  const ext = isPng ? ".png" : ".jpg";
  const cleanBase = rawFileName.replace(/\.[^/.]+$/, "") || "cccd";
  const rotatedFile = new File([blob], `${cleanBase}${ext}`, {
    type: outputMime,
    lastModified: Date.now(),
  });

  return {
    file: rotatedFile,
    width: canvas.width,
    height: canvas.height,
  };
}
