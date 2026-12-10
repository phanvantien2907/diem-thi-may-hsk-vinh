import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  ID_CARD_ASPECT_RATIO,
  MAX_IMAGE_FILE_SIZE_BYTES,
  PORTRAIT_ASPECT_RATIO,
  PORTRAIT_OUTPUT_HEIGHT,
  PORTRAIT_OUTPUT_WIDTH,
  computePortraitCropRect,
  evaluateIdCardAspectRatio,
  validateIdCardQuickCheck,
  validatePortraitQuickCheck,
} from "../imageTransform.ts";

describe("imageTransform helpers (Portrait 3x4 & CCCD 1.58:1 streams)", () => {
  it("validates 3x4 portrait format strictly (JPG/PNG only, <= 5MB)", () => {
    assert.equal(PORTRAIT_OUTPUT_WIDTH, 600);
    assert.equal(PORTRAIT_OUTPUT_HEIGHT, 800);
    assert.equal(PORTRAIT_OUTPUT_WIDTH / PORTRAIT_OUTPUT_HEIGHT, PORTRAIT_ASPECT_RATIO);

    assert.equal(
      validatePortraitQuickCheck({
        name: "avatar.jpg",
        type: "image/jpeg",
        size: 1024 * 500,
      }),
      null
    );
    assert.equal(
      validatePortraitQuickCheck({
        name: "avatar.PNG",
        type: "image/png",
        size: MAX_IMAGE_FILE_SIZE_BYTES,
      }),
      null
    );

    // Reject WebP for 3x4 portraits per specification (format: jpg/png)
    assert.notEqual(
      validatePortraitQuickCheck({
        name: "avatar.webp",
        type: "image/webp",
        size: 1024 * 100,
      }),
      null
    );

    // Reject oversized files (> 5MB)
    assert.notEqual(
      validatePortraitQuickCheck({
        name: "huge.jpg",
        type: "image/jpeg",
        size: MAX_IMAGE_FILE_SIZE_BYTES + 1,
      }),
      null
    );
  });

  it("computes 3:4 portrait crop rectangles bounded strictly within source pixels", () => {
    // 1200x1200 square source cropped into 270x360 (3:4) viewport at zoom 1
    const base = computePortraitCropRect({
      imageWidth: 1200,
      imageHeight: 1200,
      viewportWidth: 270,
      viewportHeight: 360,
      panX: 0,
      panY: 0,
      zoom: 1,
    });

    assert.ok(Math.abs(base.sw / base.sh - 0.75) < 1e-6);
    assert.equal(Math.round(base.sh), 1200);
    assert.equal(Math.round(base.sw), 900);
    assert.equal(Math.round(base.sx), 150);
    assert.equal(Math.round(base.sy), 0);

    // Extreme pan attempts must clamp inside [0, imageWidth - sw] and [0, imageHeight - sh]
    const extremePan = computePortraitCropRect({
      imageWidth: 1600,
      imageHeight: 2000,
      viewportWidth: 270,
      viewportHeight: 360,
      panX: 99999,
      panY: -99999,
      zoom: 2.2,
    });

    assert.ok(extremePan.sx >= 0);
    assert.ok(extremePan.sy >= 0);
    assert.ok(extremePan.sx + extremePan.sw <= 1600.0001);
    assert.ok(extremePan.sy + extremePan.sh <= 2000.0001);
    assert.ok(Math.abs(extremePan.sw / extremePan.sh - 0.75) < 1e-6);
  });

  it("evaluates CCCD aspect ratio (~1.58:1) with non-blocking soft warnings for vertical or off-ratio photos", () => {
    assert.ok(Math.abs(ID_CARD_ASPECT_RATIO - 85.6 / 53.98) < 1e-6);

    // Standard horizontal ID card photo (~1.585:1) -> no warning
    const horizontalCard = evaluateIdCardAspectRatio(1585, 1000);
    assert.equal(horizontalCard.isVertical, false);
    assert.equal(horizontalCard.isOffRatio, false);
    assert.equal(horizontalCard.warningMessage, null);

    // Vertical phone capture (e.g. 900x1600) -> soft warning suggesting 90° rotation
    const verticalCapture = evaluateIdCardAspectRatio(900, 1600);
    assert.equal(verticalCapture.isVertical, true);
    assert.equal(verticalCapture.isOffRatio, true);
    assert.ok(verticalCapture.warningMessage?.includes("90°"));

    // After 90° clockwise rotation (1600x900 = 1.77:1) -> warning clears!
    const afterRotate = evaluateIdCardAspectRatio(1600, 900);
    assert.equal(afterRotate.isVertical, false);
    assert.equal(afterRotate.isOffRatio, false);
    assert.equal(afterRotate.warningMessage, null);

    // Extremely wide panoramic strip (3200x800 = 4:1) -> off-ratio soft warning
    const panoramic = evaluateIdCardAspectRatio(3200, 800);
    assert.equal(panoramic.isVertical, false);
    assert.equal(panoramic.isOffRatio, true);
    assert.ok(panoramic.warningMessage);

    // Quick format check for CCCD
    assert.equal(
      validateIdCardQuickCheck({
        name: "cccd.jpg",
        type: "image/jpeg",
        size: 1024 * 800,
      }),
      null
    );
  });
});
