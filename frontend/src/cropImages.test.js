import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { CROP_FALLBACK_IMAGE, cropImageByName, getCropImageSrc } from "./cropImages.js";

test("all supported recommendation crops have local illustrations", () => {
  const expectedCrops = [
    "apple", "banana", "blackgram", "chickpea", "coconut", "coffee",
    "cotton", "grapes", "jute", "kidneybeans", "lentil", "maize",
    "mango", "mothbeans", "mungbean", "muskmelon", "orange", "papaya",
    "pigeonpeas", "pomegranate", "rice", "watermelon",
  ];

  assert.deepEqual(Object.keys(cropImageByName).sort(), expectedCrops.sort());
  for (const crop of expectedCrops) {
    const imagePath = getCropImageSrc(crop);
    assert.ok(existsSync(join(process.cwd(), "frontend", "public", imagePath.slice(1))));
  }
});

test("unknown crops use the shared fallback illustration", () => {
  assert.equal(getCropImageSrc("Pearl millet"), CROP_FALLBACK_IMAGE);
});
