const canvasBlob = (canvas, type, quality) => new Promise((resolve, reject) => {
  canvas.toBlob(blob => {
    if (blob?.size && blob.type === type) resolve(blob);
    else reject(new Error("This browser cannot encode the requested image. Try JPEG or smaller dimensions."));
  }, type, quality / 100);
});

// Canvas PNG ignores quality. Reduce RGB precision in narrow strips, preserving alpha.
function reduceColors(context, width, height, quality) {
  const bits = Math.round((100 - quality) / 20);
  if (!bits) return;
  const step = 255 / ((1 << (8 - bits)) - 1);
  const levels = Uint8ClampedArray.from({ length: 256 }, (_, i) => Math.round(i / step) * step);
  for (let y = 0; y < height; y += 128) {
    const strip = context.getImageData(0, y, width, Math.min(128, height - y));
    const pixels = strip.data;
    for (let i = 0; i < pixels.length; i += 4) {
      pixels[i] = levels[pixels[i]];
      pixels[i + 1] = levels[pixels[i + 1]];
      pixels[i + 2] = levels[pixels[i + 2]];
    }
    context.putImageData(strip, 0, y);
  }
}

async function encode(canvas, context, type, settings) {
  const target = Number(settings.targetSizeKB) * 1024;
  if (type === "image/png") {
    reduceColors(context, canvas.width, canvas.height, settings.quality);
    return canvasBlob(canvas, type, 100);
  }
  if (!(target > 0)) return canvasBlob(canvas, type, settings.quality);

  let low = 1, high = 100, best, smallest;
  while (low <= high) {
    const quality = (low + high) >> 1;
    const blob = await canvasBlob(canvas, type, quality);
    if (!smallest || blob.size < smallest.size) smallest = blob;
    if (blob.size <= target) {
      best = blob;
      low = quality + 1;
    } else high = quality - 1;
  }
  return best || smallest;
}

export async function compressLocal(file, settings) {
  const type = settings.outputFormat === "original" ? file.type : "image/" + settings.outputFormat;
  if (type === "image/gif") {
    throw new Error("Choose WebP, JPEG or PNG to save a still frame. Browser GIF encoding is unavailable.");
  }
  const canvas = document.createElement("canvas");
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1,
      settings.resizeWidth > 0 ? settings.resizeWidth / bitmap.width : 1,
      settings.resizeHeight > 0 ? settings.resizeHeight / bitmap.height : 1);
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d", { willReadFrequently: type === "image/png" });
    if (!context) throw new Error("Image too large for this browser. Try smaller dimensions.");
    if (type === "image/jpeg") {
      context.fillStyle = "white";
      context.fillRect(0, 0, canvas.width, canvas.height);
    }
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    let blob = await encode(canvas, context, type, settings);
    if (scale === 1 && file.type === type && file.size <= blob.size) blob = file;

    // List previews should never decode an entire batch at full resolution.
    const preview = document.createElement("canvas");
    const ratio = Math.min(1, 360 / Math.max(canvas.width, canvas.height));
    preview.width = Math.max(1, Math.round(canvas.width * ratio));
    preview.height = Math.max(1, Math.round(canvas.height * ratio));
    preview.getContext("2d").drawImage(canvas, 0, 0, preview.width, preview.height);
    return { blob, preview: preview.toDataURL("image/png") };
  } finally {
    bitmap.close();
    canvas.width = canvas.height = 0;
  }
}
