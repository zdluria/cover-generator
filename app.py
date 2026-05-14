#!/usr/bin/env python3
"""
Lulu Book Cover Maker — Flask web application.
Run: python3 app.py
Open: http://localhost:5050
"""

import json
import os
import subprocess
import uuid

from dotenv import load_dotenv
load_dotenv()

from flask import Flask, render_template, request, jsonify, send_file, send_from_directory, abort

from cover_config import (
    calculate_spread, get_trim_size_options, get_paper_type_options,
    PAPER_TYPES, BINDING_TYPES, LULU_TRIM_SIZES,
)
from pdf_generator import generate_cover_pdf, get_ornament_options
from fonts import get_all_font_choices, get_font_family_info, get_local_font_families, DEFAULT_FONTS, FONTS_DIR
from shopify_client import ShopifyClient

app = Flask(__name__)

COVERS_DIR = os.path.dirname(os.path.abspath(__file__))
UPLOADS_DIR = os.path.join(COVERS_DIR, "uploads")
OUTPUT_DIR = os.path.join(COVERS_DIR, "output")
CONFIG_PATH = os.path.join(COVERS_DIR, "config.json")
PROJECTS_DIR = os.path.join(COVERS_DIR, "projects")
STYLE_TEMPLATES_DIR = os.path.join(COVERS_DIR, "style_templates")
PROJECT_DIR = os.path.dirname(COVERS_DIR)

os.makedirs(UPLOADS_DIR, exist_ok=True)
os.makedirs(OUTPUT_DIR, exist_ok=True)
os.makedirs(PROJECTS_DIR, exist_ok=True)
os.makedirs(STYLE_TEMPLATES_DIR, exist_ok=True)


# Field groups by template kind. The same list drives both "save"
# (which fields to extract from the current config) and "apply"
# (which fields to overlay on top of the current state).
STYLE_TEMPLATE_FIELDS = {
    "spine-only": [
        "spine-text", "spine-hebrew",
        "spine-font", "spine-hebrew-font",
        "spine-text-color", "spine-text-color-hex",
        "spine-hebrew-color", "spine-hebrew-color-hex",
        "spine-size", "spine-hebrew-size",
        "spine-weight", "spine-hebrew-weight",
        "spine-italic", "spine-hebrew-italic",
        "spine-opacity", "spine-hebrew-opacity",
        "spine-offset-x", "spine-offset-y",
        "spine-eng-offset-x", "spine-eng-offset-y",
        "spine-heb-offset-x", "spine-heb-offset-y",
        "spine-separator", "spine-separator-size", "spine-separator-gap",
        "spine-lang-mode",
        "spine-letterspacing", "spine-hebrew-letterspacing",
    ],
    "effects": ["_fades", "_elements"],
}


def _safe_template_name(name):
    safe = "".join(c for c in (name or "") if c.isalnum() or c in " _-").strip()
    return safe

# Initialize Shopify client (auto-loads from .env)
shopify = ShopifyClient()


def load_config():
    if os.path.isfile(CONFIG_PATH):
        with open(CONFIG_PATH) as f:
            return json.load(f)
    return {}


def save_config(data):
    with open(CONFIG_PATH, "w") as f:
        json.dump(data, f, indent=2)


# ─── Routes ─────────────────────────────────────────────────────────────────

@app.route("/")
def index():
    return render_template("index.html")


@app.route("/api/font-faces.css")
def api_font_faces_css():
    """Dynamically generate @font-face CSS for all local fonts."""
    from fonts import get_local_font_info
    families = get_local_font_info()
    rules = []
    for fam in families:
        rules.extend(fam["css_rules"])
    css = "\n".join(rules)
    return css, 200, {"Content-Type": "text/css"}


@app.route("/api/trim-sizes")
def api_trim_sizes():
    return jsonify(get_trim_size_options())


@app.route("/api/paper-types")
def api_paper_types():
    return jsonify(get_paper_type_options())


@app.route("/api/fonts")
def api_fonts():
    from fonts import get_local_font_info
    local_info = get_local_font_info()
    # Build id → css_family map so the frontend knows the correct font-family name
    css_map = {f["id"]: f["css_family"] for f in local_info}
    # Build id → available styles map
    styles_map = {f["id"]: {
        "weights": f["available_weights"],
        "italic": f["has_italic"],
        "boldItalic": f.get("has_bold_italic", False),
    } for f in local_info}
    return jsonify({
        "fonts": get_all_font_choices(),
        "defaults": DEFAULT_FONTS,
        "css_map": css_map,
        "styles_map": styles_map,
    })


@app.route("/api/upload-font", methods=["POST"])
def api_upload_font():
    """Upload one or more TTF/OTF font files to the fonts directory."""
    if "files" not in request.files and "file" not in request.files:
        return jsonify({"error": "No files provided"}), 400

    files = request.files.getlist("files") or [request.files["file"]]
    os.makedirs(FONTS_DIR, exist_ok=True)

    saved = []
    for f in files:
        if not f.filename:
            continue
        ext = os.path.splitext(f.filename)[1].lower()
        if ext not in (".ttf", ".otf"):
            continue
        # Save with original filename (font naming convention matters)
        save_path = os.path.join(FONTS_DIR, f.filename)
        f.save(save_path)
        saved.append(f.filename)

    if not saved:
        return jsonify({"error": "No valid .ttf/.otf files found"}), 400

    # Re-scan fonts directory and return updated info
    families = get_local_font_families()
    # Find which families were affected by the upload
    new_families = []
    for fname in saved:
        base = os.path.splitext(fname)[0]
        from fonts import _SUFFIXES
        for suffix in _SUFFIXES:
            if base.endswith(suffix):
                base = base[:-len(suffix)]
                break
        if base not in [f["id"] for f in new_families]:
            new_families.append(get_font_family_info(base))

    return jsonify({
        "saved": saved,
        "new_families": new_families,
        "all_fonts": get_all_font_choices(),
    })


@app.route("/api/delete-font", methods=["POST"])
def api_delete_font():
    """Delete all files for a font family from the fonts directory."""
    data = request.get_json()
    family_id = data.get("family_id", "")
    if not family_id:
        return jsonify({"error": "No family_id provided"}), 400

    # Prevent deleting built-in favorites
    builtins = set(list(DEFAULT_FONTS.values()))
    if family_id in builtins:
        return jsonify({"error": "Cannot delete built-in font"}), 400

    deleted = []
    if os.path.isdir(FONTS_DIR):
        for fname in os.listdir(FONTS_DIR):
            if fname.startswith(family_id) and fname.lower().endswith((".ttf", ".otf")):
                os.remove(os.path.join(FONTS_DIR, fname))
                deleted.append(fname)

    return jsonify({
        "deleted": deleted,
        "all_fonts": get_all_font_choices(),
    })


@app.route("/api/calculate", methods=["POST"])
def api_calculate():
    data = request.get_json()
    trim_name = data.get("trim_size") or "US Trade (6×9)"
    page_count = int(data.get("page_count") or 200)
    paper_type = data.get("paper_type") or "bw_standard"
    binding = data.get("binding") or "paperback"

    # Validate trim name - handle both × and x
    if trim_name not in LULU_TRIM_SIZES:
        for key in LULU_TRIM_SIZES:
            if trim_name.replace("×", "x") == key.replace("×", "x"):
                trim_name = key
                break

    spine_override = data.get("spine_override")
    if spine_override is not None:
        spine_override = float(spine_override)
    spread = calculate_spread(trim_name, page_count, paper_type, binding,
                              spine_override=spine_override)
    return jsonify(spread)


@app.route("/api/upload-template", methods=["POST"])
def api_upload_template():
    """Parse a Lulu cover template PDF and return extracted specs."""
    if "file" not in request.files:
        return jsonify({"error": "No file provided"}), 400
    f = request.files["file"]
    if not f.filename:
        return jsonify({"error": "No file selected"}), 400

    # Save to uploads dir
    save_path = os.path.join(UPLOADS_DIR, f"template_{uuid.uuid4().hex[:8]}.pdf")
    f.save(save_path)

    try:
        from template_parser import parse_lulu_template
        result = parse_lulu_template(save_path)
    except Exception as e:
        import traceback
        traceback.print_exc()
        return jsonify({"error": f"Failed to parse template: {e}"}), 400
    finally:
        # Clean up — we don't need to keep the template file
        try:
            os.unlink(save_path)
        except OSError:
            pass

    if not result:
        print(f"[upload-template] parse_lulu_template returned empty result for {f.filename}")
        return jsonify({"error": "Could not extract specs from template PDF. "
                        "Make sure this is a Lulu cover template."}), 400

    return jsonify(result)


@app.route("/api/upload-image", methods=["POST"])
def api_upload_image():
    if "file" not in request.files:
        return jsonify({"error": "No file provided"}), 400
    f = request.files["file"]
    if not f.filename:
        return jsonify({"error": "No file selected"}), 400

    ext = os.path.splitext(f.filename)[1].lower()
    if ext not in (".jpg", ".jpeg", ".png", ".tiff", ".tif", ".pdf"):
        return jsonify({"error": f"Unsupported file type: {ext}"}), 400

    filename = f"{uuid.uuid4().hex[:8]}_{f.filename}"
    save_path = os.path.join(UPLOADS_DIR, filename)
    f.save(save_path)

    # Check image PPI
    dpi_info = None
    ppi_warning = None
    try:
        from PIL import Image as PILImage
        img = PILImage.open(save_path)
        dpi_val = img.info.get('dpi', (72, 72))
        width_px, height_px = img.size
        dpi_info = {"x": round(dpi_val[0]), "y": round(dpi_val[1]),
                    "width_px": width_px, "height_px": height_px}
        if dpi_val[0] < 300 or dpi_val[1] < 300:
            ppi_warning = f"Image is {round(dpi_val[0])} PPI. 300+ PPI recommended for print."
    except Exception:
        pass

    result = {
        "filename": filename,
        "path": save_path,
        "url": f"/uploads/{filename}",
    }
    if dpi_info:
        result["dpi"] = dpi_info
    if ppi_warning:
        result["ppi_warning"] = ppi_warning

    return jsonify(result)


@app.route("/api/upload-cropped", methods=["POST"])
def api_upload_cropped():
    """Receive a cropped image blob from the image cropper."""
    if "file" not in request.files:
        return jsonify({"error": "No file provided"}), 400
    f = request.files["file"]
    filename = f"crop_{uuid.uuid4().hex[:8]}.jpg"
    save_path = os.path.join(UPLOADS_DIR, filename)
    f.save(save_path)

    return jsonify({
        "filename": filename,
        "path": save_path,
        "url": f"/uploads/{filename}",
    })


@app.route("/uploads/<filename>")
def serve_upload(filename):
    if not os.path.exists(os.path.join(UPLOADS_DIR, filename)):
        abort(404)
    return send_from_directory(UPLOADS_DIR, filename)


@app.route("/fonts/<filename>")
def serve_font(filename):
    if not os.path.isfile(os.path.join(FONTS_DIR, filename)):
        abort(404)
    return send_from_directory(FONTS_DIR, filename)


def _build_cover_pdf(data):
    """Build a cover PDF on disk from a request payload.

    Shared by /api/generate-pdf and /api/preview-print. Returns
    (output_name, output_path, spread). The output PNG endpoint rasterizes
    the same file rather than re-running the pipeline so the preview matches
    the eventual download byte-for-byte.
    """
    # Calculate spread geometry
    trim_name = data.get("trim_size", "US Trade (6×9)")
    if trim_name not in LULU_TRIM_SIZES:
        for key in LULU_TRIM_SIZES:
            if trim_name.replace("×", "x") == key.replace("×", "x"):
                trim_name = key
                break

    page_count = int(data.get("page_count", 200))
    paper_type = data.get("paper_type", "bw_standard")
    binding = data.get("binding", "paperback")
    spine_override = data.get("spine_override")
    if spine_override is not None:
        spine_override = float(spine_override)

    spread = calculate_spread(trim_name, page_count, paper_type, binding,
                              spine_override=spine_override)

    # Content for the cover
    content = {
        # Front cover
        "hebrew_title": data.get("hebrew_title", ""),
        "hebrew_title_size": int(data.get("hebrew_title_size", 54)),
        "hebrew_font": data.get("hebrew_font", "FrankRuhlLibre"),
        "title": data.get("title", ""),
        "title_font": data.get("title_font", "EBGaramond"),
        "title_size": int(data.get("title_size", 42)),
        "subtitle": data.get("subtitle", ""),
        "subtitle_font": data.get("subtitle_font", "EBGaramond"),
        "subtitle_size": int(data.get("subtitle_size", 16)),
        "author": data.get("author", ""),
        "author_font": data.get("author_font", "EBGaramond"),
        "author_size": int(data.get("author_size", 14)),
        # Spine
        "spine_text": data.get("spine_text", ""),
        "spine_hebrew": data.get("spine_hebrew", ""),
        "spine_font": data.get("spine_font", "EBGaramond"),
        "spine_hebrew_font": data.get("spine_hebrew_font", "FrankRuhlLibre"),
        "spine_size": int(data.get("spine_size", 9)),
        "spine_hebrew_size": int(data.get("spine_hebrew_size", 9)),
        "spine_weight": int(data.get("spine_weight", 400)),
        "spine_italic": data.get("spine_italic", False),
        "spine_hebrew_weight": int(data.get("spine_hebrew_weight", 700)),
        "spine_hebrew_italic": data.get("spine_hebrew_italic", False),
        "spine_opacity": min(1.0, float(data.get("spine_opacity", 1.0) or 1.0)),
        "spine_hebrew_opacity": min(1.0, float(data.get("spine_hebrew_opacity", 1.0) or 1.0)),
        "spine_hebrew_color": data.get("spine_hebrew_color"),
        "spine_offset_x": int(data.get("spine_offset_x", 0) or 0),
        "spine_offset_y": int(data.get("spine_offset_y", 0) or 0),
        "spine_eng_offset_x": int(data.get("spine_eng_offset_x", 0) or 0),
        "spine_eng_offset_y": int(data.get("spine_eng_offset_y", 0) or 0),
        "spine_heb_offset_x": int(data.get("spine_heb_offset_x", 0) or 0),
        "spine_heb_offset_y": int(data.get("spine_heb_offset_y", 0) or 0),
        "spine_separator": data.get("spine_separator", "bullet"),
        "spine_separator_gap": int(data.get("spine_separator_gap", 10)),
        "spine_separator_size": int(data.get("spine_separator_size", 9) or 9),
        "spine_lang_mode": data.get("spine_lang_mode", "auto") or "auto",
        "spine_letterspacing": float(data.get("spine_letterspacing", 0) or 0),
        "spine_hebrew_letterspacing": float(data.get("spine_hebrew_letterspacing", 0) or 0),
        # Back cover
        "back_title": data.get("back_title", ""),
        "back_title_font": data.get("back_title_font", "EBGaramond"),
        "back_title_size": int(data.get("back_title_size", 18)),
        "back_text": data.get("back_text", ""),
        "back_text_font": data.get("back_text_font", "EBGaramond"),
        "back_text_size": int(data.get("back_text_size", 10)),
        "back_hebrew": data.get("back_hebrew", ""),
        "back_hebrew_font": data.get("back_hebrew_font", "FrankRuhlLibre"),
        "back_hebrew_size": int(data.get("back_hebrew_size", 13)),
        "isbn": data.get("isbn", ""),
        "ornament": data.get("ornament", "diamond-rule"),
        "show_barcode_area": data.get("show_barcode_area", False),
        # Letter spacing
        "hebrew_title_letterspacing": float(data.get("hebrew_title_letterspacing", 0)),
        "title_letterspacing": float(data.get("title_letterspacing", 0)),
        "subtitle_letterspacing": float(data.get("subtitle_letterspacing", 0)),
        "author_letterspacing": float(data.get("author_letterspacing", 3)),
        "back_title_letterspacing": float(data.get("back_title_letterspacing", 0)),
        "back_text_letterspacing": float(data.get("back_text_letterspacing", 0)),
        "back_hebrew_letterspacing": float(data.get("back_hebrew_letterspacing", 0)),
        # Line height
        "hebrew_title_lineheight": float(data.get("hebrew_title_lineheight", 1.3)),
        "title_lineheight": float(data.get("title_lineheight", 1.2)),
        "subtitle_lineheight": float(data.get("subtitle_lineheight", 1.5)),
        "author_lineheight": float(data.get("author_lineheight", 1.3)),
        "back_title_lineheight": float(data.get("back_title_lineheight", 1.3)),
        "back_text_lineheight": float(data.get("back_text_lineheight", 1.65)),
        "back_hebrew_lineheight": float(data.get("back_hebrew_lineheight", 1.8)),
        # Colors
        "bg_color": data.get("bg_color", "#0e1526"),
        "text_color": data.get("text_color", "#d4af37"),
        "accent_color": data.get("accent_color", "#d4af37"),
        "spine_color": data.get("spine_color", "#0a0f1a"),
        "spine_text_color": data.get("spine_text_color", "#d4af37"),
        # Per-field colors
        "hebrew_title_color": data.get("hebrew_title_color"),
        "title_color": data.get("title_color"),
        "subtitle_color": data.get("subtitle_color"),
        "author_color": data.get("author_color"),
        "back_title_color": data.get("back_title_color"),
        "back_text_color": data.get("back_text_color"),
        "back_hebrew_color": data.get("back_hebrew_color"),
        # Spine band
        "spine_band_enabled": data.get("spine_band_enabled", False),
        "spine_band_left": float(data.get("spine_band_left", 0.5)),
        "spine_band_right": float(data.get("spine_band_right", 0.5)),
        "spine_band_gradient": data.get("spine_band_gradient", True),
    }


    # Resolve image paths
    def resolve_image(key):
        name = data.get(key)
        if name:
            path = os.path.join(UPLOADS_DIR, name)
            if os.path.isfile(path):
                return path
        return None

    cover_image = resolve_image("cover_image")
    back_image = resolve_image("back_image")
    spine_image = resolve_image("spine_image")
    wrap_image = resolve_image("wrap_image")
    wrap_no_spine_image = resolve_image("wrap_no_spine_image")

    # Generate PDF
    output_name = f"cover_{uuid.uuid4().hex[:8]}.pdf"
    output_path = os.path.join(OUTPUT_DIR, output_name)

    # Image adjustments
    front_adj = data.get("front_image_adj", {})
    back_adj = data.get("back_image_adj", {})
    spine_adj = data.get("spine_image_adj", {})
    wrap_adj = data.get("wrap_image_adj", {})
    wrap_no_spine_adj = data.get("wrap_no_spine_image_adj", {})

    # Fade overlays
    fades = data.get("fades", [])

    # Freeform image/text/shape elements (from the canvas toolbar)
    freeform_elements = data.get("elements") or []
    # Resolve image paths for freeform images
    for el in freeform_elements:
        if el.get("type") == "image" and el.get("filename"):
            path = os.path.join(UPLOADS_DIR, el["filename"])
            el["_path"] = path if os.path.isfile(path) else None

    # Text position overrides from canvas drag/resize
    element_positions = data.get("element_positions") or {}

    generate_cover_pdf(
        spread, content, output_path,
        cover_image_path=cover_image,
        back_image_path=back_image,
        spine_image_path=spine_image,
        wrap_image_path=wrap_image,
        wrap_no_spine_image_path=wrap_no_spine_image,
        front_image_adj=front_adj,
        back_image_adj=back_adj,
        spine_image_adj=spine_adj,
        wrap_image_adj=wrap_adj,
        wrap_no_spine_image_adj=wrap_no_spine_adj,
        fades=fades,
        freeform_elements=freeform_elements,
        element_positions=element_positions,
    )

    return output_name, output_path, spread


@app.route("/api/generate-pdf", methods=["POST"])
def api_generate_pdf():
    output_name, _output_path, spread = _build_cover_pdf(request.get_json())
    return jsonify({
        "filename": output_name,
        "url": f"/output/{output_name}",
        "spread": spread,
    })


def _rasterize_pdf_to_pil(pdf_path, dpi):
    """Render the PDF to a PNG and load it as a PIL.Image (sRGB).

    Prefers Ghostscript over pdftoppm because Ghostscript is 10-15× faster on
    image-heavy PDFs (typical for the flat-PDF + fine-art paths): we measured
    ~8s vs ~120s at 600 DPI on a representative cover. pdftoppm renders via
    cairo, which is slow when the page is a single high-res JPEG/PNG image.
    Ghostscript's own rasterizer is much better optimized for this case and
    produces visually equivalent output with -dGraphicsAlphaBits=4
    -dTextAlphaBits=4. Falls back to pdftoppm if gs isn't installed.
    """
    import subprocess, tempfile
    from PIL import Image as PILImage
    work = tempfile.mkdtemp(prefix="flatten_")
    png_path = os.path.join(work, "page.png")

    # 600 DPI on a complex cover can produce 50+ megapixels; cap timeout high
    # enough that even slow hardware completes, but not so high that a real
    # hang takes 10 minutes to surface.
    timeout = max(180, dpi // 2)

    gs_bin = None
    for cand in ("gs", "/usr/bin/gs"):
        try:
            subprocess.run([cand, "--version"], check=True, capture_output=True, timeout=5)
            gs_bin = cand
            break
        except (subprocess.SubprocessError, FileNotFoundError):
            continue

    if gs_bin:
        subprocess.run(
            [gs_bin, "-dNOPAUSE", "-dBATCH", "-dQUIET",
             "-sDEVICE=png16m",
             f"-r{dpi}",
             "-dGraphicsAlphaBits=4", "-dTextAlphaBits=4",
             f"-sOutputFile={png_path}",
             pdf_path],
            check=True, capture_output=True, timeout=timeout,
        )
    else:
        prefix = os.path.join(work, "page")
        subprocess.run(
            ["pdftoppm", "-png", "-r", str(dpi), "-singlefile", pdf_path, prefix],
            check=True, capture_output=True, timeout=timeout,
        )
        png_path = prefix + ".png"

    return PILImage.open(png_path).convert("RGB")


def _build_flat_pdf(flat_img, spread, output_path, lossless=False):
    """Write a minimal PDF whose page is a single sRGB image — no vector text,
    no layered structure, nothing for downstream pipelines (Lulu) to "reprocess"
    into per-character image-fills or font-substitute fallbacks.

    When lossless=True, the embedded image is a Flate-compressed PNG — zero
    compression artifacts, ideal for fine-art brush stroke fidelity. Otherwise
    embeds JPEG quality=100 subsampling=0 (4:4:4): visually indistinguishable
    from lossless at ~30% the size.

    Stays in sRGB end-to-end. PDF/X-3:2003 conformance + sRGB OutputIntent are
    re-attached via _embed_pdfx3_conformance, and the image carries the sRGB
    ICC profile inside its bytes for any consumer that ignores page-level
    color management.
    """
    from reportlab.pdfgen import canvas as rl_canvas
    from reportlab.lib.units import inch
    import tempfile

    sw_pt = spread["spread_width"] * inch
    sh_pt = spread["spread_height"] * inch

    from pdf_generator import _embed_pdfx3_conformance, _ICC_PROFILE_PATH
    with open(_ICC_PROFILE_PATH, "rb") as f:
        srgb_icc = f.read()

    suffix = ".png" if lossless else ".jpg"
    fd, tmp_img = tempfile.mkstemp(suffix=suffix)
    os.close(fd)
    try:
        if lossless:
            # PNG with Flate compression; reportlab passes it through as
            # /FlateDecode in the PDF — fully lossless round-trip.
            flat_img.save(tmp_img, "PNG", dpi=(300, 300), icc_profile=srgb_icc,
                          compress_level=6)
        else:
            flat_img.save(tmp_img, "JPEG", quality=100, subsampling=0,
                          dpi=(300, 300), icc_profile=srgb_icc)

        c = rl_canvas.Canvas(output_path, pagesize=(sw_pt, sh_pt))
        c.setTitle("Book Cover Spread (Flattened)")
        c.setAuthor("Cover Maker")
        c.setSubject("Print-Ready Flattened Book Cover")
        # Mirror the same spread-geometry JSON the regular PDF embeds in its
        # Keywords field. Downstream tools (the latext mockup generator) read
        # this to derive book mockup dimensions without needing the project
        # source. Without it the flat PDF carries no machine-readable geometry.
        import json as _json
        _spread_meta = {
            "trim_width": spread["trim_width"],
            "trim_height": spread["trim_height"],
            "spine_width": spread["spine_width"],
            "spread_width": spread["spread_width"],
            "spread_height": spread["spread_height"],
            "bleed": spread["bleed"],
            "wrap": spread.get("wrap", 0),
            "binding": spread.get("binding", "paperback"),
            "page_count": spread.get("page_count", 0),
            "paper_type": spread.get("paper_type", ""),
            "flattened": True,
        }
        c.setKeywords(_json.dumps(_spread_meta))
        _embed_pdfx3_conformance(c, spread)
        c.drawImage(tmp_img, 0, 0, sw_pt, sh_pt, mask=None)
        c.save()
    finally:
        try: os.unlink(tmp_img)
        except OSError: pass


@app.route("/api/export-flat-pdf", methods=["POST"])
def api_export_flat_pdf():
    """Build the regular PDF then re-emit it as a one-image PDF.

    The whole cover (background + spine band + freeform elements + fades +
    every text run) is pre-flattened to a raster at the chosen DPI before
    being placed into the PDF. Nothing is left as vector text or layered
    content for a downstream pipeline to reinterpret.

    Two presets:
      - default ("print"): 300 DPI, JPEG q100 4:4:4. Matches Lulu's printable
        gamut, ~10-15 MB, visually indistinguishable from lossless.
      - fine_art=True: 600 DPI, lossless PNG inside the PDF. ~50-80 MB. Use
        when you need to preserve brush-stroke / fine-texture detail beyond
        what JPEG quantization tables can store.
    """
    import uuid
    data = request.get_json() or {}
    fine_art = bool(data.pop("fine_art", False))
    default_dpi = 600 if fine_art else 300
    dpi = int(data.pop("flatten_dpi", default_dpi))

    src_name, src_path, spread = _build_cover_pdf(data)
    try:
        flat_img = _rasterize_pdf_to_pil(src_path, dpi)
    except Exception as e:
        return jsonify({"error": f"rasterize failed: {e}"}), 500

    suffix = "_fineart" if fine_art else "_flat"
    flat_name = f"cover_{uuid.uuid4().hex[:8]}{suffix}.pdf"
    flat_path = os.path.join(OUTPUT_DIR, flat_name)
    try:
        _build_flat_pdf(flat_img, spread, flat_path, lossless=fine_art)
    except Exception as e:
        return jsonify({"error": f"flat-pdf build failed: {e}"}), 500

    return jsonify({
        "filename": flat_name,
        "url": f"/output/{flat_name}",
        "raster_dpi": dpi,
        "raster_size": list(flat_img.size),
        "fine_art": fine_art,
        "spread": spread,
        "source_pdf": f"/output/{src_name}",
    })


@app.route("/api/export-image", methods=["POST"])
def api_export_image():
    """Rasterize the cover and return it as a downloadable PNG or TIFF.

    Both formats stay in sRGB. PNG is universally readable; TIFF (LZW-compressed
    sRGB) is the press-ready hand-off when a vendor wants a single image
    instead of a PDF. PDF/X-3:2003 + sRGB is the chosen color stack.
    """
    import uuid
    data = request.get_json() or {}
    fmt = (data.pop("flat_format", "png") or "png").lower()
    dpi = int(data.pop("flatten_dpi", 300))
    if fmt not in ("png", "tiff"):
        return jsonify({"error": f"unsupported format '{fmt}'"}), 400

    src_name, src_path, spread = _build_cover_pdf(data)
    try:
        flat_img = _rasterize_pdf_to_pil(src_path, dpi)
    except Exception as e:
        return jsonify({"error": f"rasterize failed: {e}"}), 500

    out_name = f"cover_{uuid.uuid4().hex[:8]}_flat.{fmt}"
    out_path = os.path.join(OUTPUT_DIR, out_name)

    from pdf_generator import _ICC_PROFILE_PATH
    with open(_ICC_PROFILE_PATH, "rb") as f:
        srgb_icc = f.read()

    if fmt == "tiff":
        flat_img.save(out_path, "TIFF", compression="tiff_lzw",
                      dpi=(dpi, dpi), icc_profile=srgb_icc)
    else:
        flat_img.save(out_path, "PNG", dpi=(dpi, dpi), icc_profile=srgb_icc)

    return jsonify({
        "filename": out_name,
        "url": f"/output/{out_name}",
        "format": fmt,
        "raster_dpi": dpi,
        "raster_size": list(flat_img.size),
        "spread": spread,
    })


@app.route("/api/preview-soft-proof", methods=["POST"])
def api_preview_soft_proof():
    """Build PDF, rasterize, then round-trip through GRACoL CMYK and back to
    sRGB. The result simulates what the CMYK print will look like on screen —
    saturated colors get gamut-compressed, blacks shift, vivid blues/golds
    desaturate. This is the "soft proof" view a press-prep tool would show.
    """
    import uuid, io
    from PIL import ImageCms
    data = request.get_json() or {}
    dpi = int(data.pop("flatten_dpi", 150))

    src_name, src_path, spread = _build_cover_pdf(data)
    try:
        flat_img = _rasterize_pdf_to_pil(src_path, dpi)
    except Exception as e:
        return jsonify({"error": f"rasterize failed: {e}"}), 500

    # sRGB → CMYK (GRACoL) → sRGB. Each step uses ImageCms with explicit
    # rendering intent; perceptual is the right choice for photographic content
    # because it gracefully compresses out-of-gamut colors instead of clipping.
    from pdf_generator import _CMYK_PROFILE_PATH, _ICC_PROFILE_PATH
    try:
        with open(_ICC_PROFILE_PATH, "rb") as f: srgb_icc = f.read()
        with open(_CMYK_PROFILE_PATH, "rb") as f: cmyk_icc = f.read()
        srgb_profile = ImageCms.ImageCmsProfile(io.BytesIO(srgb_icc))
        cmyk_profile = ImageCms.ImageCmsProfile(io.BytesIO(cmyk_icc))
        cmyk_img = ImageCms.profileToProfile(
            flat_img, srgb_profile, cmyk_profile,
            outputMode="CMYK", renderingIntent=ImageCms.Intent.PERCEPTUAL,
        )
        proofed = ImageCms.profileToProfile(
            cmyk_img, cmyk_profile, srgb_profile,
            outputMode="RGB", renderingIntent=ImageCms.Intent.PERCEPTUAL,
        )
    except Exception as e:
        return jsonify({"error": f"soft-proof transform failed: {e}"}), 500

    out_name = f"cover_{uuid.uuid4().hex[:8]}_softproof.png"
    out_path = os.path.join(OUTPUT_DIR, out_name)
    proofed.save(out_path, "PNG", dpi=(dpi, dpi), icc_profile=srgb_icc)

    return jsonify({
        "pdf_url": f"/output/{src_name}",
        "png_url": f"/output/{out_name}",
        "raster_dpi": dpi,
        "raster_size": list(proofed.size),
        "spread": spread,
        "soft_proof_profile": "GRACoL TR006 Coated (US press)",
    })


@app.route("/api/preview-print", methods=["POST"])
def api_preview_print():
    """Build the PDF then rasterize to PNG so the user can see the actual
    print-bound output (with CMYK image conversion applied) before downloading
    or uploading. Same payload shape as /api/generate-pdf.
    """
    import subprocess
    output_name, output_path, spread = _build_cover_pdf(request.get_json())

    # 150 DPI for a 12-ish-inch spread → ~1900px wide. Enough detail to spot
    # color shifts and typography issues without producing a 20MB PNG.
    dpi = int(request.args.get("dpi", 150))
    png_name = output_name.replace(".pdf", f"_p{dpi}.png")
    png_path = os.path.join(OUTPUT_DIR, png_name)
    prefix = os.path.splitext(png_path)[0]
    try:
        subprocess.run(
            ["pdftoppm", "-png", "-r", str(dpi), "-singlefile",
             output_path, prefix],
            check=True, capture_output=True, timeout=60,
        )
    except subprocess.CalledProcessError as e:
        return jsonify({"error": "rasterize failed",
                        "stderr": e.stderr.decode("utf-8", "replace")[:500]}), 500
    except subprocess.TimeoutExpired:
        return jsonify({"error": "rasterize timed out"}), 500

    return jsonify({
        "pdf_url": f"/output/{output_name}",
        "png_url": f"/output/{png_name}",
        "spread": spread,
    })


@app.route("/output/<filename>")
def serve_output(filename):
    return send_file(os.path.join(OUTPUT_DIR, filename))


@app.route("/api/save-config", methods=["POST"])
def api_save_config():
    data = request.get_json()
    save_config(data)
    return jsonify({"status": "saved"})


@app.route("/api/load-config")
def api_load_config():
    return jsonify(load_config())


# ─── Project Save/Load Routes ─────────────────────────────────────────────

@app.route("/api/projects")
def api_list_projects():
    """List all saved projects."""
    projects = []
    for fname in sorted(os.listdir(PROJECTS_DIR)):
        if not fname.endswith(".json"):
            continue
        path = os.path.join(PROJECTS_DIR, fname)
        name = os.path.splitext(fname)[0]
        mtime = os.path.getmtime(path)
        projects.append({"name": name, "filename": fname, "mtime": mtime})
    # Most recently modified first
    projects.sort(key=lambda p: p["mtime"], reverse=True)
    return jsonify(projects)


@app.route("/api/projects/save", methods=["POST"])
def api_save_project():
    """Save config under a project name."""
    data = request.get_json()
    name = data.get("project_name", "").strip()
    if not name:
        return jsonify({"error": "Project name is required"}), 400
    # Sanitize filename
    safe_name = "".join(c for c in name if c.isalnum() or c in " _-").strip()
    if not safe_name:
        return jsonify({"error": "Invalid project name"}), 400
    config = data.get("config", {})
    config["_project_name"] = name
    path = os.path.join(PROJECTS_DIR, f"{safe_name}.json")
    with open(path, "w") as f:
        json.dump(config, f, indent=2)
    # Also save as current config
    save_config(config)
    return jsonify({"status": "saved", "name": name, "filename": f"{safe_name}.json"})


@app.route("/api/projects/load", methods=["POST"])
def api_load_project():
    """Load a saved project by name."""
    data = request.get_json()
    name = data.get("name", "").strip()
    safe_name = "".join(c for c in name if c.isalnum() or c in " _-").strip()
    path = os.path.join(PROJECTS_DIR, f"{safe_name}.json")
    if not os.path.isfile(path):
        return jsonify({"error": "Project not found"}), 404
    with open(path) as f:
        config = json.load(f)
    # Also set as current config
    save_config(config)
    return jsonify(config)


@app.route("/api/projects/delete", methods=["POST"])
def api_delete_project():
    """Delete a saved project."""
    data = request.get_json()
    name = data.get("name", "").strip()
    safe_name = "".join(c for c in name if c.isalnum() or c in " _-").strip()
    path = os.path.join(PROJECTS_DIR, f"{safe_name}.json")
    if os.path.isfile(path):
        os.remove(path)
    return jsonify({"status": "deleted"})


# ─── Style Templates (spine-only / effects / etc.) ────────────────────────────

@app.route("/api/templates/list")
def api_list_templates():
    """List style templates (built-ins + user-saved)."""
    templates = []
    for fname in sorted(os.listdir(STYLE_TEMPLATES_DIR)):
        if not fname.endswith(".json"):
            continue
        try:
            with open(os.path.join(STYLE_TEMPLATES_DIR, fname)) as f:
                data = json.load(f)
        except (OSError, ValueError):
            continue
        templates.append({
            "filename": fname,
            "name": data.get("name") or os.path.splitext(fname)[0],
            "kind": data.get("kind", ""),
            "builtin": bool(data.get("builtin")),
            "description": data.get("description", ""),
        })
    # Built-ins first, then alphabetical
    templates.sort(key=lambda t: (not t["builtin"], t["name"].lower()))
    return jsonify(templates)


@app.route("/api/templates/save", methods=["POST"])
def api_save_template():
    """Save a partial config as a named template under a `kind`."""
    data = request.get_json() or {}
    name = (data.get("name") or "").strip()
    kind = data.get("kind") or ""
    fields = data.get("fields") or {}
    if not name:
        return jsonify({"error": "Template name is required"}), 400
    if kind not in STYLE_TEMPLATE_FIELDS:
        return jsonify({"error": f"Unknown template kind '{kind}'"}), 400
    safe = _safe_template_name(name)
    if not safe:
        return jsonify({"error": "Invalid template name"}), 400
    path = os.path.join(STYLE_TEMPLATES_DIR, f"{safe}.json")
    payload = {
        "name": name,
        "kind": kind,
        "description": data.get("description", ""),
        "fields": fields,
    }
    with open(path, "w") as f:
        json.dump(payload, f, indent=2)
    return jsonify({"status": "saved", "filename": f"{safe}.json", "name": name})


@app.route("/api/templates/load", methods=["POST"])
def api_load_template():
    """Return a template's contents by filename."""
    data = request.get_json() or {}
    filename = data.get("filename", "")
    # Only allow simple filenames to avoid traversal
    if "/" in filename or "\\" in filename or not filename.endswith(".json"):
        return jsonify({"error": "Invalid filename"}), 400
    path = os.path.join(STYLE_TEMPLATES_DIR, filename)
    if not os.path.isfile(path):
        return jsonify({"error": "Template not found"}), 404
    with open(path) as f:
        return jsonify(json.load(f))


@app.route("/api/templates/delete", methods=["POST"])
def api_delete_template():
    """Delete a user-saved template (built-ins are protected)."""
    data = request.get_json() or {}
    filename = data.get("filename", "")
    if "/" in filename or "\\" in filename or not filename.endswith(".json"):
        return jsonify({"error": "Invalid filename"}), 400
    path = os.path.join(STYLE_TEMPLATES_DIR, filename)
    if not os.path.isfile(path):
        return jsonify({"error": "Template not found"}), 404
    try:
        with open(path) as f:
            existing = json.load(f)
        if existing.get("builtin"):
            return jsonify({"error": "Built-in templates cannot be deleted"}), 403
    except (OSError, ValueError):
        pass
    os.remove(path)
    return jsonify({"status": "deleted"})


@app.route("/api/templates/field-groups")
def api_template_field_groups():
    """Return the canonical field groups by kind so the client filters consistently."""
    return jsonify(STYLE_TEMPLATE_FIELDS)


# ─── Shopify Routes ─────────────────────────────────────────────────────────

@app.route("/api/shopify/status")
def api_shopify_status():
    return jsonify({"configured": shopify.configured})


@app.route("/api/shopify/configure", methods=["POST"])
def api_shopify_configure():
    global shopify
    data = request.get_json()
    store_domain = data.get("store_domain", "") or data.get("store_url", "")
    storefront_token = data.get("storefront_token", "") or data.get("access_token", "")
    shopify = ShopifyClient(store_domain, storefront_token)

    config = load_config()
    config["shopify_store_domain"] = store_domain
    config["shopify_storefront_token"] = storefront_token
    save_config(config)

    return jsonify({"configured": shopify.configured})


@app.route("/api/shopify/search")
def api_shopify_search():
    query = request.args.get("q", "")
    if not query:
        return jsonify([])
    result = shopify.search_products(query)
    if isinstance(result, dict) and "error" in result:
        return jsonify(result), 400
    return jsonify(result)


@app.route("/api/shopify/product/images", methods=["POST"])
def api_shopify_product_images():
    data = request.get_json()
    product_id = data.get("id", "")
    result = shopify.get_product_images(product_id)
    if isinstance(result, dict) and "error" in result:
        return jsonify(result), 400
    return jsonify(result)


@app.route("/api/shopify/download-image", methods=["POST"])
def api_shopify_download_image():
    data = request.get_json()
    image_url = data.get("url", "")
    if not image_url:
        return jsonify({"error": "No URL provided"}), 400

    result = shopify.download_image(image_url, UPLOADS_DIR)
    if isinstance(result, dict) and "error" in result:
        return jsonify(result), 400

    filename = os.path.basename(result)
    return jsonify({
        "filename": filename,
        "path": result,
        "url": f"/uploads/{filename}",
    })


# ─── Utility Routes ─────────────────────────────────────────────────────────

@app.route("/api/open-iterm", methods=["POST"])
def api_open_iterm():
    """Open iTerm2 to the project directory."""
    try:
        # Use AppleScript to open iTerm2 to the project dir
        script = f'''
        tell application "iTerm"
            activate
            create window with default profile
            tell current session of current window
                write text "cd {PROJECT_DIR}"
            end tell
        end tell
        '''
        subprocess.run(["osascript", "-e", script], timeout=5)
        return jsonify({"status": "opened"})
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@app.route("/api/open-pdf", methods=["POST"])
def api_open_pdf():
    """Open a generated PDF in Preview."""
    data = request.get_json()
    filename = data.get("filename", "")
    path = os.path.join(OUTPUT_DIR, filename)
    if os.path.isfile(path):
        subprocess.Popen(["open", path])
        return jsonify({"status": "opened"})
    return jsonify({"error": "File not found"}), 404


# ─── Main ───────────────────────────────────────────────────────────────────

if __name__ == "__main__":
    # Shopify auto-connects from .env via ShopifyClient __init__
    print(f"  Shopify: {'connected' if shopify.configured else 'not configured (add .env)'}")

    print("╔══════════════════════════════════════════╗")
    print("║   Lulu Book Cover Maker                  ║")
    print("║   http://localhost:5050                   ║")
    print("╚══════════════════════════════════════════╝")
    app.run(debug=True, port=5050)
