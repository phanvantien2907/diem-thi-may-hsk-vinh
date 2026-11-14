import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  IMAGE_ACCEPT_JPG_PNG,
  IMAGE_ACCEPT_JPG_PNG_WEBP,
  ensureImageFilename,
  isAcceptedImageFile,
} from "../imageFile.ts";

describe("imageFile helpers (.jpg / .JPG full-stack support)", () => {
  it("accept strings explicitly include .jpg alongside .jpeg and .png", () => {
    assert.ok(IMAGE_ACCEPT_JPG_PNG.includes(".jpg"));
    assert.ok(IMAGE_ACCEPT_JPG_PNG.includes(".jpeg"));
    assert.ok(IMAGE_ACCEPT_JPG_PNG.includes(".png"));
    assert.ok(IMAGE_ACCEPT_JPG_PNG.includes("image/jpeg"));

    assert.ok(IMAGE_ACCEPT_JPG_PNG_WEBP.includes(".jpg"));
    assert.ok(IMAGE_ACCEPT_JPG_PNG_WEBP.includes(".webp"));
  });

  it("accepts standard image/jpeg, image/png, non-standard image/jpg, and image/pjpeg", () => {
    assert.equal(isAcceptedImageFile({ name: "front.jpg", type: "image/jpeg" }), true);
    assert.equal(isAcceptedImageFile({ name: "FRONT.JPG", type: "image/jpeg" }), true);
    assert.equal(isAcceptedImageFile({ name: "front.jpg", type: "image/jpg" }), true);
    assert.equal(isAcceptedImageFile({ name: "front.jpeg", type: "image/pjpeg" }), true);
    assert.equal(isAcceptedImageFile({ name: "back.PNG", type: "image/png" }), true);
  });

  it("accepts .jpg/.JPG/.jpeg/.png when OS/browser reports empty MIME or application/octet-stream", () => {
    assert.equal(isAcceptedImageFile({ name: "scan.jpg", type: "" }), true);
    assert.equal(isAcceptedImageFile({ name: "SCAN.JPG", type: "" }), true);
    assert.equal(
      isAcceptedImageFile({ name: "camera.JpG", type: "application/octet-stream" }),
      true
    );
    assert.equal(
      isAcceptedImageFile({ name: "portrait.jpeg", type: "application/octet-stream" }),
      true
    );
    assert.equal(isAcceptedImageFile({ name: "back.png", type: "" }), true);
  });

  it("handles WebP gating properly based on allowWebp flag", () => {
    assert.equal(isAcceptedImageFile({ name: "photo.webp", type: "image/webp" }), false);
    assert.equal(
      isAcceptedImageFile({ name: "photo.webp", type: "image/webp" }, true),
      true
    );
    assert.equal(isAcceptedImageFile({ name: "photo.WEBP", type: "" }, true), true);
  });

  it("rejects spoofed extensions and unsupported document/MIME types", () => {
    assert.equal(isAcceptedImageFile({ name: "fake.pdf", type: "image/jpeg" }), false);
    assert.equal(isAcceptedImageFile({ name: "script.exe", type: "image/png" }), false);
    assert.equal(isAcceptedImageFile({ name: "doc.pdf", type: "application/pdf" }), false);
    assert.equal(isAcceptedImageFile({ name: "unknown.bin", type: "" }), false);
    assert.equal(
      isAcceptedImageFile({ name: "unknown", type: "application/octet-stream" }),
      false
    );
  });

  it("ensureImageFilename guarantees valid .jpg/.png/.gif filename for Blob or extensionless File", () => {
    assert.equal(ensureImageFilename(new File([new Uint8Array([1])], "CCCD_FRONT.JPG", { type: "image/jpeg" })), "CCCD_FRONT.JPG");
    assert.equal(ensureImageFilename(new File([new Uint8Array([1])], "front.jpg", { type: "image/jpeg" })), "front.jpg");
    assert.equal(ensureImageFilename(new File([new Uint8Array([1])], "back.PNG", { type: "image/png" })), "back.PNG");
    assert.equal(ensureImageFilename(new Blob([new Uint8Array([1])], { type: "image/jpeg" })), "upload.jpg");
    assert.equal(ensureImageFilename(new Blob([new Uint8Array([1])], { type: "image/png" })), "upload.png");
    assert.equal(ensureImageFilename(new Blob([new Uint8Array([1])], { type: "image/gif" })), "upload.gif");
    assert.equal(
      ensureImageFilename(new File([new Uint8Array([1])], "camera_capture", { type: "image/jpeg" })),
      "camera_capture.jpg"
    );
  });
});
