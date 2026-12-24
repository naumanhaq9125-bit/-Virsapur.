// The Media library owns reusable assets. Content-form uploads stay in studio.js
// and continue attaching each image directly to its selected content record.
window.VirsapurMediaEditor = async function (panel, { data, save, request, hosted = false }) {
  const esc = value => String(value ?? "").replace(/[&<>\"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;"
  })[char]);

  let page = 1;
  let selected = null;
  let items = Array.isArray(data.media) ? data.media : [];
  const url = item => {
    const path = item.derivatives?.webp640 || (item.optimizedStem
      ? `assets/optimized/${item.optimizedStem}-${Math.min(item.width || 640, 640)}.webp`
      : item.src || "");
    return /^https?:\/\//.test(path) || path.startsWith("/") ? path : (hosted ? "/" : "/preview/") + path;
  };

  panel.innerHTML = `
    <div class="media-library">
      <section class="media-library-intro">
        <div>
          <p class="overline">IMAGE LIBRARY</p>
          <h2>Find and manage images</h2>
          <p>Search images, update their descriptions and credits, and record publication clearance.</p>
        </div>
        <p class="media-upload-guidance"><strong>Adding an image to a story, project, programme, person or other record?</strong> Use that record’s own <em>Upload from computer</em> field. It attaches the image directly to the record; this library upload only adds a reusable media item.</p>
      </section>

      <section class="surface media-upload-section" aria-labelledby="media-upload-title">
        <div class="media-section-heading">
          <div><p class="overline">ADD IMAGE</p><h2 id="media-upload-title">Upload to the library</h2></div>
          <span class="media-step">JPG, PNG or WebP; original up to 12 MB, optimized before upload</span>
        </div>
        <form data-media-upload class="media-upload-form">
          <label>Choose an image<input name="file" type="file" accept="image/jpeg,image/png,image/webp" required><small data-media-file-name>No image selected</small></label>
          <label>Image description (alt text)<input name="alt" required maxlength="180" placeholder="Describe what is visible in the image"><small>Screen readers use this description. Keep it under 180 characters.</small></label>
          <div class="media-upload-actions"><button type="submit" class="primary">Upload image</button><span data-upload-message role="status" aria-live="polite"></span></div>
        </form>
      </section>

      <section class="surface media-library-section" aria-labelledby="media-list-title">
        <div class="media-section-heading">
          <div><p class="overline">YOUR MEDIA</p><h2 id="media-list-title">Image library</h2></div>
          <p class="media-library-total" data-media-total></p>
        </div>
        <form data-media-filters class="media-library-filters">
          <label>Search images<input name="query" type="search" placeholder="Alt text, credit, file name or ID"></label>
          <label>Publication status<select name="clearance"><option value="">All images</option><option value="cleared">Cleared for release</option><option value="pending">Needs rights review</option></select></label>
          <button type="reset" class="media-clear-filters">Clear filters</button>
        </form>
        <p class="media-results-count" data-media-count role="status" aria-live="polite"></p>
        <div class="media-library-grid" data-media-list></div>
        <nav class="media-pagination" data-media-pages aria-label="Media library pages"></nav>
      </section>

      <section class="surface media-editor-section" data-media-editor aria-live="polite" hidden></section>
    </div>`;

  const filters = panel.querySelector("[data-media-filters]");
  const list = panel.querySelector("[data-media-list]");
  const pages = panel.querySelector("[data-media-pages]");
  const editor = panel.querySelector("[data-media-editor]");

  function draw() {
    const query = filters.elements.query.value.trim().toLowerCase();
    const clearance = filters.elements.clearance.value;
    const matches = items.filter(item => {
      const haystack = [item.alt, item.caption, item.credit, item.creator, item.id, item.src].join(" ").toLowerCase();
      return (!query || haystack.includes(query)) && (!clearance || Boolean(item.productionCleared) === (clearance === "cleared"));
    });
    const pageCount = Math.max(1, Math.ceil(matches.length / 12));
    page = Math.min(page, pageCount);
    panel.querySelector("[data-media-total]").textContent = `${items.length} ${items.length === 1 ? "image" : "images"}`;
    panel.querySelector("[data-media-count]").textContent = matches.length
      ? `Showing ${(page - 1) * 12 + 1}–${Math.min(page * 12, matches.length)} of ${matches.length}`
      : "No images match these filters.";
    list.innerHTML = matches.slice((page - 1) * 12, page * 12).map(item => `
      <article class="media-library-card${item.id === selected ? " is-selected" : ""}">
        <button type="button" class="media-library-card-select" data-edit-media="${esc(item.id)}" aria-label="Edit details for ${esc(item.alt || item.id)}" aria-pressed="${item.id === selected}">
          <img src="${esc(url(item))}" alt="${esc(item.alt || "Image preview")}" width="${item.width || 640}" height="${item.height || 480}" loading="lazy">
          <span class="media-library-card-copy"><strong>${esc(item.alt || "Description needed")}</strong><small>${esc(item.src || item.id)}</small></span>
          <span class="media-card-action">Edit image details</span>
          <span class="media-clearance-badge${item.productionCleared ? " is-cleared" : ""}">${item.productionCleared ? "Cleared for release" : "Needs rights review"}</span>
        </button>
      </article>`).join("") || `<div class="media-empty-state"><strong>${items.length ? "No matching images" : "Your library is empty"}</strong><p>${items.length ? "Try a different search or clear the filters." : "Upload an image above. You can add descriptions and publication details afterward."}</p></div>`;
    pages.hidden = pageCount <= 1;
    pages.innerHTML = `<button type="button" data-page="${page - 1}" ${page === 1 ? "disabled" : ""}>Previous</button><span>Page ${page} of ${pageCount}</span><button type="button" data-page="${page + 1}" ${page === pageCount ? "disabled" : ""}>Next</button>`;
  }

  function edit(id) {
    const item = items.find(candidate => candidate.id === id);
    if (!item) return;
    selected = id;
    editor.hidden = false;
    const fields = [
      ["alt", "Image description (alt text)", "text", true],
      ["caption", "Caption"], ["creator", "Creator / photographer"], ["credit", "Credit line"],
      ["sourceUrl", "Source URL", "url"], ["license", "Licence / permission details"],
      ["licenseUrl", "Licence URL", "url"], ["downloadDate", "Download date", "date"],
      ["approvedUsage", "Approved usage"], ["changes", "Changes made to original"],
      ["focalX", "Focal point X (0–100)", "number"], ["focalY", "Focal point Y (0–100)", "number"]
    ];
    editor.innerHTML = `
      <div class="media-section-heading"><div><p class="overline">IMAGE DETAILS</p><h2 tabindex="-1">Edit image information</h2></div><button type="button" class="media-close-editor" data-close-media-editor>Back to images</button></div>
      <p class="media-editor-file">${esc(item.src || item.id)}</p>
      <form data-media-edit class="media-metadata-form">
        <div class="media-metadata-grid">${fields.map(([key, label, type = "text", required = false]) => `<label>${label}<input name="${key}" type="${type}" value="${esc(item[key] ?? (key.startsWith("focal") ? 50 : ""))}" ${required ? "required maxlength=\"180\"" : ""} ${type === "number" ? "min=\"0\" max=\"100\" step=\"1\"" : ""}></label>`).join("")}</div>
        <label class="media-clearance-control"><input type="checkbox" name="productionCleared" ${item.productionCleared ? "checked" : ""}><span><strong>Cleared for public release</strong><small>Only select this after confirming the rights. A source URL and credit or creator are required.</small></span></label>
        <div class="media-metadata-actions"><button type="submit" class="primary">Save image details</button><p data-media-feedback role="status" aria-live="polite"></p></div>
      </form>`;
    draw();
    editor.querySelector("h2").focus();
    editor.querySelector("[data-close-media-editor]").onclick = () => {
      selected = null;
      editor.hidden = true;
      editor.replaceChildren();
      draw();
    };
    editor.querySelector("form").onsubmit = async event => {
      event.preventDefault();
      const form = event.currentTarget;
      const feedback = form.querySelector("[data-media-feedback]");
      const button = form.querySelector('[type="submit"]');
      const values = Object.fromEntries(new FormData(form));
      const next = {
        ...item, ...values,
        focalX: Number(values.focalX), focalY: Number(values.focalY),
        productionCleared: form.elements.productionCleared.checked
      };
      try {
        if (!next.alt.trim()) throw Error("Add a short description of the image.");
        if (next.productionCleared && (!next.license || !/^https?:\/\//.test(next.sourceUrl) || !(next.credit || next.creator))) {
          throw Error("To clear this image, add its licence, source URL and credit or creator first.");
        }
        button.disabled = true;
        feedback.textContent = "Saving image details…";
        const updated = items.map(candidate => candidate.id === id ? next : candidate);
        if (!await save("media", updated)) throw Error("The image details were not saved. Check the Studio save message and try again.");
        items = updated;
        data.media = updated;
        feedback.textContent = "Image details saved.";
        draw();
      } catch (error) {
        feedback.textContent = error.message;
      } finally {
        button.disabled = false;
      }
    };
  }

  filters.onsubmit = event => event.preventDefault();
  filters.oninput = () => { page = 1; draw(); };
  filters.onchange = () => { page = 1; draw(); };
  filters.onreset = () => setTimeout(() => { page = 1; draw(); }, 0);
  list.onclick = event => {
    const button = event.target.closest("[data-edit-media]");
    if (button) edit(button.dataset.editMedia);
  };
  pages.onclick = event => {
    const button = event.target.closest("[data-page]");
    if (button && !button.disabled) { page = Number(button.dataset.page); draw(); }
  };

  const uploadForm = panel.querySelector("[data-media-upload]");
  const fileName = panel.querySelector("[data-media-file-name]");
  const uploadMessage = panel.querySelector("[data-upload-message]");
  uploadForm.elements.file.addEventListener("change", () => {
    fileName.textContent = uploadForm.elements.file.files[0]?.name || "No image selected";
  });
  uploadForm.onsubmit = async event => {
    event.preventDefault();
    const file = uploadForm.elements.file.files[0];
    const alt = uploadForm.elements.alt.value.trim();
    const button = uploadForm.querySelector('[type="submit"]');
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      uploadMessage.textContent = "Choose a JPG, PNG or WebP image.";
      return;
    }
    if (file.size > 12_000_000) {
      uploadMessage.textContent = "Choose an image up to 12 MB.";
      return;
    }
    if (!alt) {
      uploadMessage.textContent = "Add a short description so people using screen readers know what the image shows.";
      uploadForm.elements.alt.focus();
      return;
    }
    button.disabled = true;
    uploadMessage.textContent = "Optimizing and uploading image…";
    try {
      let upload = file;
      if (typeof createImageBitmap === "function") {
        const bitmap = await createImageBitmap(file);
        const ratio = Math.min(1, 1920 / Math.max(bitmap.width, bitmap.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
        canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
        canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        bitmap.close?.();
        for (const quality of [.85, .7, .55]) {
          upload = await new Promise(resolve => canvas.toBlob(resolve, "image/webp", quality));
          if (upload?.size <= 2_800_000) break;
        }
      }
      if (!upload || upload.size > 2_800_000) throw Error("This image could not be optimized below 3 MB. Choose a smaller image and try again.");
      const encoded = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error("The selected image could not be read. Try another file."));
        reader.readAsDataURL(upload);
      });
      const result = await request("/api/media", {
        method: "POST",
        body: JSON.stringify({ name: upload.type === "image/webp" ? file.name.replace(/\.[^.]+$/, ".webp") : file.name, mime: upload.type, data: encoded, alt, productionCleared: false })
      });
      if (!result.item?.id) throw Error("The upload completed without returning a saved media record. Refresh the library before trying again.");
      items = [result.item, ...items.filter(item => item.id !== result.item.id)];
      data.media = items;
      page = 1;
      filters.reset();
      uploadForm.reset();
      fileName.textContent = "No image selected";
      uploadMessage.textContent = "Image uploaded to the library. Add its source and rights details below before public release.";
      draw();
      edit(result.item.id);
    } catch (error) {
      uploadMessage.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  };

  draw();
};
