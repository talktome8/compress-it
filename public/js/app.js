/**
 * Compress-It - Main Application JavaScript
 * Handles file uploads, compression, previews, and downloads
 */

// =============================================================================
// State Management
// =============================================================================

const state = {
  files: [], // Uploaded files info
  results: [], // Compression results
  isCompressing: false,
  estimateTimer: null,
  estimateController: null,
  estimateCache: new Map(),
  estimateRevision: 0,
};

// Vercel payload budget, not an input size limit.
const needsLocal = file => file.size > 4 * 1024 * 1024;
const ESTIMATE_DELAY_MS = 700;

// =============================================================================
// DOM Elements
// =============================================================================

const elements = {
  // Upload
  uploadArea: document.getElementById("uploadArea"),
  fileInput: document.getElementById("fileInput"),

  // Settings
  settingsSection: document.getElementById("settingsSection"),
  qualitySlider: document.getElementById("qualitySlider"),
    qualityValue: document.getElementById("qualityValue"),
    sizeEstimate: document.getElementById("sizeEstimate"),
    outputFormat: document.getElementById("outputFormat"),
    targetSizeKB: document.getElementById("targetSizeKB"),
    resizeWidth: document.getElementById("resizeWidth"),
  resizeHeight: document.getElementById("resizeHeight"),
  compressBtn: document.getElementById("compressBtn"),

  // Files
  filesSection: document.getElementById("filesSection"),
  filesList: document.getElementById("filesList"),
  fileCount: document.getElementById("fileCount"),
  clearFilesBtn: document.getElementById("clearFilesBtn"),

  // Progress
  progressSection: document.getElementById("progressSection"),
  progressFill: document.getElementById("progressFill"),
  progressCount: document.getElementById("progressCount"),

  // Results
  resultsSection: document.getElementById("resultsSection"),
  resultsGrid: document.getElementById("resultsGrid"),
  totalOriginal: document.getElementById("totalOriginal"),
  totalCompressed: document.getElementById("totalCompressed"),
  totalSaved: document.getElementById("totalSaved"),
  downloadAllBtn: document.getElementById("downloadAllBtn"),
  resetBtn: document.getElementById("resetBtn"),

  // Modal
  previewModal: document.getElementById("previewModal"),
  modalOverlay: document.getElementById("modalOverlay"),
  modalClose: document.getElementById("modalClose"),
  previewOriginal: document.getElementById("previewOriginal"),
  previewCompressed: document.getElementById("previewCompressed"),
  previewOriginalSize: document.getElementById("previewOriginalSize"),
  previewCompressedSize: document.getElementById("previewCompressedSize"),

  // Toast
  toastContainer: document.getElementById("toastContainer"),
};

// =============================================================================
// Utility Functions
// =============================================================================

/**
 * Format file size in human-readable format
 */
function formatFileSize(bytes) {
  if (bytes === 0) return "0 Bytes";
  const k = 1024;
  const sizes = ["Bytes", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + " " + sizes[i];
}

function formatSavingsBadge(savingsPercent) {
  const value = Number(savingsPercent);
  if (!Number.isFinite(value)) return "0%";
  if (value < 0) return `+${Math.abs(value).toFixed(1)}%`;
  return `-${value.toFixed(1)}%`;
}

function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, (char) => {
    const entities = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return entities[char];
  });
}

/**
 * Show toast notification
 */
function showToast(message, type = "info") {
  const toast = document.createElement("div");
  toast.className = `toast ${type}`;
  const span = document.createElement("span");
  span.textContent = message;
  toast.appendChild(span);
  elements.toastContainer.appendChild(toast);

  setTimeout(() => {
    toast.style.animation = "slideIn 0.3s ease reverse";
    setTimeout(() => toast.remove(), 300);
  }, 3000);
}

/**
 * Create a thumbnail URL from file
 */
function createThumbnail(file) {
  return URL.createObjectURL(file);
}

/**
 * Validate file type
 */
function isValidImageType(file) {
  const validTypes = ["image/jpeg", "image/png", "image/gif", "image/webp"];
  return validTypes.includes(file.type);
}

function getPreviewSource(result) {
  return result.url;
}

function discardResults() {
  for (const result of state.results) {
    if (result.url) URL.revokeObjectURL(result.url);
  }
  state.results = [];
  elements.resultsGrid.replaceChildren();
  elements.resultsSection.style.display = "none";
}

function getCompressionSettings() {
  return {
    quality: parseInt(elements.qualitySlider.value, 10) || 80,
    outputFormat: elements.outputFormat.value,
    resizeWidth: elements.resizeWidth.value || "",
    resizeHeight: elements.resizeHeight.value || "",
    targetSizeKB: elements.targetSizeKB.value || "",
  };
}

function setEstimateMessage(message, stateName = "idle") {
  elements.sizeEstimate.replaceChildren();
  elements.sizeEstimate.dataset.state = stateName;
  const text = document.createElement("span");
  text.textContent = message;
  elements.sizeEstimate.appendChild(text);
}

function renderMeasuredEstimate(results) {
  const successful = results.filter((result) => result?.success);
  if (successful.length === 0) {
    setEstimateMessage("A measured preview could not be generated. Try compression again.", "error");
    return;
  }

  const originalTotal = successful.reduce(
    (sum, result) => sum + result.originalSize,
    0,
  );
  const compressedTotal = successful.reduce(
    (sum, result) => sum + result.compressedSize,
    0,
  );
  const savings = ((originalTotal - compressedTotal) / originalTotal) * 100;

  elements.sizeEstimate.replaceChildren();
  elements.sizeEstimate.dataset.state = "ready";

  const summary = document.createElement("p");
  summary.append("Measured output: ");
  const size = document.createElement("strong");
  size.textContent = formatFileSize(compressedTotal);
  summary.append(size, ` total (${Math.abs(savings).toFixed(1)}% ${savings >= 0 ? "smaller" : "larger"}).`);
  elements.sizeEstimate.appendChild(summary);

  const note = document.createElement("p");
  note.className = "estimate-note";
  note.textContent = elements.targetSizeKB.value
    ? "The target is a maximum per image. The result can be smaller when re-encoding already reduces the file further."
    : "Measured with the same compression engine and settings used for the final result.";
  elements.sizeEstimate.appendChild(note);

  const list = document.createElement("ul");
  list.className = "estimate-files";
  successful.forEach((result) => {
    const item = document.createElement("li");
    const name = document.createElement("span");
    name.textContent = result.originalName;
    const resultSize = document.createElement("strong");
    resultSize.textContent = formatFileSize(result.compressedSize);
    item.append(name, resultSize);
    list.appendChild(item);
  });
  elements.sizeEstimate.appendChild(list);
}

async function measureFiles(revision) {
  if (state.estimateController) state.estimateController.abort();
  state.estimateController = new AbortController();
  const { signal } = state.estimateController;
  const settings = getCompressionSettings();
  const settingsKey = JSON.stringify(settings);
  const results = [];

  try {
    for (let index = 0; index < state.files.length; index++) {
      if (revision !== state.estimateRevision) return;
      const fileInfo = state.files[index];
      const cacheKey = `${fileInfo.name}:${fileInfo.size}:${fileInfo.file.lastModified}:${settingsKey}`;
      let result = state.estimateCache.get(cacheKey);

      if (!result) {
        setEstimateMessage(
          `Running a real test compression (${index + 1} of ${state.files.length})...`,
          "loading",
        );
        const formData = new FormData();
        formData.append("images", fileInfo.file);
        Object.entries(settings).forEach(([key, value]) => {
          if (value !== "") formData.append(key, value);
        });

        const response = await fetch("/api/estimate", {
          method: "POST",
          body: formData,
          signal,
        });
        if (!response.ok) {
          const error = await response.json().catch(() => ({}));
          throw new Error(error.error || "Preview compression failed");
        }

        const payload = await response.json();
        result = payload.results[0];
        state.estimateCache.set(cacheKey, result);
        if (state.estimateCache.size > 100) {
          state.estimateCache.delete(state.estimateCache.keys().next().value);
        }
      }
      results.push(result);
    }

    if (revision === state.estimateRevision) renderMeasuredEstimate(results);
  } catch (error) {
    if (error.name !== "AbortError" && revision === state.estimateRevision) {
      console.error("Measured preview error:", error);
      setEstimateMessage(
        "Measured preview is temporarily unavailable. The final result will still use these settings.",
        "error",
      );
    }
  }
}

function updateSizeEstimate() {
  if (!elements.sizeEstimate) return;
  clearTimeout(state.estimateTimer);
  state.estimateRevision += 1;
  if (state.estimateController) state.estimateController.abort();

  if (state.files.length === 0) {
    setEstimateMessage("Add images to measure the output size.");
    return;
  }
  if (state.files.some(needsLocal)) {
    setEstimateMessage("Images over 4 MB stay on this device. Use JPEG or WebP for a target size. Animated images export as still frames.");
    return;
  }
  if (state.files.length > 5 || state.isCompressing) {
    setEstimateMessage("Output sizes will be shown after compression.");
    return;
  }
  setEstimateMessage("Waiting to measure with the compression engine...", "loading");
  const revision = state.estimateRevision;
  state.estimateTimer = setTimeout(
    () => measureFiles(revision),
    ESTIMATE_DELAY_MS,
  );
}

// =============================================================================
// File Upload Handling
// =============================================================================

/**
 * Handle file selection
 */
function handleFiles(fileList) {
  if (state.isCompressing) return showToast("Wait for compression to finish", "warning");
  const files = Array.from(fileList);
  const validFiles = files.filter(file =>
    isValidImageType(file) && file.size > 0);
  const skipped = files.length - validFiles.length;
  if (skipped) showToast(`${skipped} skipped (unsupported or empty)`, "warning");
  if (!validFiles.length) return;

  discardResults();
  for (const file of validFiles) {
    state.files.push({ file, thumbnail: createThumbnail(file), name: file.name, size: file.size });
  }

  updateFilesUI();
  updateSizeEstimate();
  showToast(`${validFiles.length} file(s) added`, "success");
}

/**
 * Remove a file from the list
 */
function removeFile(index) {
  if (state.isCompressing) return;
  discardResults();
  URL.revokeObjectURL(state.files[index].thumbnail);
  state.files.splice(index, 1);
  updateFilesUI();
  updateSizeEstimate();
}

/**
 * Clear all files
 */
function clearAllFiles() {
  if (state.isCompressing) return;
  clearTimeout(state.estimateTimer);
  if (state.estimateController) state.estimateController.abort();
  state.files.forEach((f) => URL.revokeObjectURL(f.thumbnail));
  state.files = [];
  discardResults();
  state.estimateCache.clear();
  updateFilesUI();
  elements.resultsSection.style.display = "none";
  updateSizeEstimate();
}

/**
 * Update the files list UI
 */
function updateFilesUI() {
  if (state.files.length === 0) {
    elements.filesSection.style.display = "none";
    elements.settingsSection.style.display = "none";
    return;
  }

  elements.filesSection.style.display = "block";
  elements.settingsSection.style.display = "block";
  elements.fileCount.textContent = state.files.length;

  elements.filesList.innerHTML = state.files
    .map(
      (file, index) => `
        <div class="file-item">
            <div class="file-thumb">
                ${needsLocal(file) ? '<img src="/favicon.svg" alt="Local processing">' :
                  `<img loading="lazy" decoding="async" src="${file.thumbnail}" alt="${escapeHTML(file.name)}">`}
            </div>
            <div class="file-info">
                <div class="file-name">${escapeHTML(file.name)}</div>
                <div class="file-size">${formatFileSize(file.size)}</div>
            </div>
            <button class="file-remove" onclick="removeFile(${index})" title="Remove file">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <line x1="18" y1="6" x2="6" y2="18"></line>
                    <line x1="6" y1="6" x2="18" y2="18"></line>
                </svg>
            </button>
        </div>
    `,
    )
    .join("");
}

// =============================================================================
// Compression
// =============================================================================

function imageResult(file, blob) {
  return {
    success: true, blob, url: URL.createObjectURL(blob),
    outputFormat: blob.type.split("/")[1], compressedSize: blob.size,
    savingsPercent: Number(((1 - blob.size / file.size) * 100).toFixed(1)),
  };
}

async function processLocal(file, settings) {
  try {
    const { compressLocal } = await import("./local-image.js");
    const { blob, preview } = await compressLocal(file, settings);
    return { ...imageResult(file, blob), preview };
  } catch (error) {
    return { success: false, error: error.message };
  }
}

// Keep the upload and its output in one request on the same serverless instance.
async function compressOne(file, settings) {
  if (needsLocal(file)) return processLocal(file, settings);
  const body = new FormData();
  body.append("images", file);
  for (const [key, value] of Object.entries(settings)) body.append(key, value);
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetch("/api/compress-image", {
        method: "POST", body, signal: AbortSignal.timeout(65000),
      });
      if (response.ok && response.headers.get("Content-Type")?.startsWith("image/")) {
        const blob = await response.blob();
        if (!blob.size) throw new Error("Empty response");
        return imageResult(file, blob);
      }
      if (response.status === 413) return processLocal(file, settings);
      if (response.status !== 429 && response.status < 500) {
        const error = await response.json().catch(() => ({}));
        return { success: false, error: error.error || `Request failed (${response.status})` };
      }
    } catch (error) {
      if (attempt === 2) return { success: false, error: error.message };
    }
    if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 1000 * 2 ** attempt));
  }
  return { success: false, error: "Service temporarily unavailable" };
}

async function handleCompress() {
  const total = state.files.length;
  if (!total || state.isCompressing) return;
  const settings = getCompressionSettings();
  state.isCompressing = true;
  updateSizeEstimate();
  discardResults();
  elements.filesSection.inert = elements.settingsSection.inert = true;
  elements.compressBtn.disabled = true;
  elements.progressSection.style.display = "block";
  updateProgress(0, total);
  elements.progressSection.scrollIntoView({ block: "nearest" });

  let next = 0, completed = 0;
  async function worker() {
    while (next < total) {
      const index = next++;
      const { file, thumbnail } = state.files[index];
      const result = await compressOne(file, settings);
      state.results[index] = {
        ...result, originalThumbnail: thumbnail, originalName: file.name, originalSize: file.size,
      };
      updateProgress(++completed, total);
    }
  }

  try {
    const concurrency = state.files.some(needsLocal) ? 1 : Math.min(3, total);
    await Promise.all(Array.from({ length: concurrency }, worker));
    const good = state.results.filter(result => result.success);
    showResults({
      totalOriginalSize: good.reduce((sum, r) => sum + r.originalSize, 0),
      totalCompressedSize: good.reduce((sum, r) => sum + r.compressedSize, 0),
    });
    const above = settings.targetSizeKB > 0
      ? good.filter(r => r.compressedSize > settings.targetSizeKB * 1024).length : 0;
    const message = `${good.length} of ${total} compressed · ${total - good.length} failed` +
      (above ? ` · ${above} above target` : "");
    setEstimateMessage(message);
    showToast(message, good.length === total ? "success" : "warning");
  } finally {
    elements.progressSection.style.display = "none";
    state.isCompressing = false;
    elements.filesSection.inert = elements.settingsSection.inert = false;
    elements.compressBtn.disabled = false;
  }
}

/**
 * Update progress bar
 */
function updateProgress(current, total, label) {
  const percent = Math.round((current / total) * 100);
  elements.progressFill.style.width = `${percent}%`;
  elements.progressCount.textContent = label || `${current}/${total}`;
}

// =============================================================================
// Results Display
// =============================================================================

/**
 * Show compression results
 */
function showResults(data) {
  elements.resultsSection.style.display = "block";

  // Update summary stats
  elements.totalOriginal.textContent = formatFileSize(data.totalOriginalSize);
  elements.totalCompressed.textContent = formatFileSize(
    data.totalCompressedSize,
  );

  const savedPercent =
    ((data.totalOriginalSize - data.totalCompressedSize) /
      (data.totalOriginalSize || 1)) *
    100;
  elements.totalSaved.textContent =
    savedPercent < 0
      ? `${Math.abs(savedPercent).toFixed(1)}% larger`
      : `${savedPercent.toFixed(1)}%`;

  // Render result cards
  elements.resultsGrid.innerHTML = state.results
    .map((result, index) => {
      if (!result.success) {
        return `
                <div class="result-card">
                    <div class="result-info">
                        <div class="result-name">${escapeHTML(result.originalName)}</div>
                        <div class="result-stats">
                            <span style="color: var(--color-error)">Compression failed: ${escapeHTML(result.error)}</span>
                        </div>
                    </div>
                </div>
            `;
      }

      return `
            <div class="result-card">
                <div class="result-preview" onclick="openPreview(${index})">
                    <img loading="lazy" decoding="async" src="${result.preview || getPreviewSource(result)}" alt="${escapeHTML(
        result.originalName,
      )}">
                    <div class="result-preview-overlay">
                        <span>Click to compare</span>
                    </div>
                </div>
                <div class="result-info">
                    <div class="result-name">${escapeHTML(result.originalName)}</div>
                    <div class="result-stats">
                        <span class="result-original">${formatFileSize(
                          result.originalSize,
                        )}</span>
                        <span class="result-compressed">${formatFileSize(
                          result.compressedSize,
                        )}</span>
                        <span class="result-savings ${
                          result.savingsPercent < 0
                            ? "result-savings-negative"
                            : ""
                        }">${formatSavingsBadge(result.savingsPercent)}</span>
                    </div>
                    <div class="result-actions">
                        <button class="btn btn-success" onclick="downloadSingle(${index})">
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
                                <polyline points="7,10 12,15 17,10"/>
                                <line x1="12" y1="15" x2="12" y2="3"/>
                            </svg>
                            Download
                        </button>
                        <button class="btn btn-secondary" onclick="openPreview(${index})">
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/>
                                <circle cx="12" cy="12" r="3"/>
                            </svg>
                            Preview
                        </button>
                    </div>
                </div>
            </div>
        `;
    })
    .join("");

  // Scroll to results
  elements.resultsSection.scrollIntoView({
    behavior: "smooth",
    block: "start",
  });
}

// =============================================================================
// Download Functions
// =============================================================================

/**
 * Download a single compressed image
 */
function downloadSingle(index) {
  const result = state.results[index];
  if (!result || !result.success) return;

  const link = document.createElement("a");
  // Use original filename with new extension (if format changed)
  const originalBaseName = result.originalName.replace(/\.[^.]+$/, "");
  const downloadName = originalBaseName + getExtension(result.outputFormat);
  link.href = result.url;
  link.download = downloadName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

/**
 * Get file extension from format
 */
function getExtension(format) {
  const extensions = {
    jpeg: ".jpg",
    png: ".png",
    gif: ".gif",
    webp: ".webp",
  };
  return extensions[format] || ".jpg";
}

/**
 * Download all compressed images as ZIP
 */
async function downloadAll() {
  const successfulResults = state.results.filter((r) => r.success);
  if (successfulResults.length === 0) {
    showToast("No files to download", "warning");
    return;
  }

  elements.downloadAllBtn.disabled = true;
  elements.downloadAllBtn.innerHTML = `
        <div class="spinner"></div>
        Preparing downloads...
    `;

  try {
    const bytes = successfulResults.reduce((sum, r) => sum + r.blob.size, 0);
    // Open the picker while the download click still has user activation.
    const handle = bytes > 256 * 1024 * 1024 && window.showSaveFilePicker
      ? await window.showSaveFilePicker({
          suggestedName: `compressed-images-${Date.now()}.zip`,
          types: [{ description: "ZIP archive", accept: { "application/zip": [".zip"] } }],
        })
      : null;
    const { downloadZip } = await import("./client-zip.js");
    const used = new Set();
    const files = successfulResults.map(result => {
      const base = result.originalName.replace(/\.[^.]+$/, "").replace(/[\\/:*?"<>|]/g, "_");
      const ext = getExtension(result.outputFormat);
      let name = base + ext;
      let suffix = 2;
      while (used.has(name.toLowerCase())) name = `${base} (${suffix++})${ext}`;
      used.add(name.toLowerCase());
      return { name, input: result.blob };
    });
    if (handle) {
      await downloadZip(files).body.pipeTo(await handle.createWritable());
      showToast("ZIP saved", "success");
      return;
    }
    const blob = await downloadZip(files).blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `compressed-images-${Date.now()}.zip`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 60000);

    showToast("Download started", "success");
  } catch (error) {
    if (error.name === "AbortError") return;
    console.error("Download error:", error);
    showToast("Failed to download files", "error");
  } finally {
    elements.downloadAllBtn.disabled = false;
    elements.downloadAllBtn.innerHTML = `
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
                <polyline points="7,10 12,15 17,10"/>
                <line x1="12" y1="15" x2="12" y2="3"/>
            </svg>
            Download All
        `;
  }
}

// =============================================================================
// Preview Modal
// =============================================================================

/**
 * Open preview modal
 */
function openPreview(index) {
  const result = state.results[index];
  if (!result || !result.success) return;

  elements.previewOriginal.src = result.originalThumbnail;
  elements.previewCompressed.src = getPreviewSource(result);
  elements.previewOriginalSize.textContent = formatFileSize(
    result.originalSize,
  );
  elements.previewCompressedSize.textContent = `${formatFileSize(
    result.compressedSize,
  )} (${formatSavingsBadge(result.savingsPercent)})`;

  elements.previewModal.classList.add("active");
  document.body.style.overflow = "hidden";
}

/**
 * Close preview modal
 */
function closePreview() {
  elements.previewOriginal.removeAttribute("src");
  elements.previewCompressed.removeAttribute("src");
  elements.previewModal.classList.remove("active");
  document.body.style.overflow = "";
}

// =============================================================================
// Reset
// =============================================================================

/**
 * Reset application state
 */
function reset() {
  // Reset state
  clearAllFiles();

  // Reset UI
  elements.resultsSection.style.display = "none";
  elements.progressSection.style.display = "none";

  // Scroll to top
  window.scrollTo({ top: 0, behavior: "smooth" });
}

// =============================================================================
// Event Listeners
// =============================================================================

// Drag and drop
elements.uploadArea.addEventListener("dragover", (e) => {
  e.preventDefault();
  elements.uploadArea.classList.add("dragover");
});

elements.uploadArea.addEventListener("dragleave", (e) => {
  e.preventDefault();
  elements.uploadArea.classList.remove("dragover");
});

elements.uploadArea.addEventListener("drop", (e) => {
  e.preventDefault();
  elements.uploadArea.classList.remove("dragover");
  handleFiles(e.dataTransfer.files);
});

// Click to upload
elements.uploadArea.addEventListener("click", () => {
  elements.fileInput.click();
});

elements.fileInput.addEventListener("change", (e) => {
  handleFiles(e.target.files);
  e.target.value = ""; // Reset input
});

// Quality slider
elements.qualitySlider.addEventListener("input", (e) => {
  elements.qualityValue.textContent = e.target.value;
  updateSizeEstimate();
});

elements.outputFormat.addEventListener("change", updateSizeEstimate);
elements.targetSizeKB.addEventListener("input", updateSizeEstimate);
elements.resizeWidth.addEventListener("input", updateSizeEstimate);
elements.resizeHeight.addEventListener("input", updateSizeEstimate);

// Buttons
elements.compressBtn.addEventListener("click", handleCompress);
elements.clearFilesBtn.addEventListener("click", clearAllFiles);
elements.downloadAllBtn.addEventListener("click", downloadAll);
elements.resetBtn.addEventListener("click", reset);

// Modal
elements.modalClose.addEventListener("click", closePreview);
elements.modalOverlay.addEventListener("click", closePreview);

// Keyboard
document.addEventListener("keydown", (e) => {
  if (
    e.key === "Escape" &&
    elements.previewModal.classList.contains("active")
  ) {
    closePreview();
  }
});

// Prevent default drag behavior on window
window.addEventListener("dragover", (e) => e.preventDefault());
window.addEventListener("drop", (e) => e.preventDefault());

// =============================================================================
// Initialize
// =============================================================================

console.log("Compress-It initialized");
