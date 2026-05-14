"""
PDF cover spread generator using ReportLab.
Produces a single-page PDF with back cover + spine + front cover + bleed.

Professional cover design:
- Hebrew title positioned in top third
- Spine text sized to spine width (rule: text height <= spine_width / 2)
- Golden ratio positioning for supporting text
- Decorative ornament dividers (selectable)
- RTL support for Hebrew via python-bidi
"""

import io
import math
import os
import tempfile
import textwrap

from PIL import Image as PILImage, ImageDraw

from reportlab.lib.units import inch
from reportlab.lib.colors import Color, black, white, HexColor
from reportlab.pdfgen import canvas as rl_canvas
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont

from cover_config import calculate_spread, BLEED, SAFETY_MARGIN
from fonts import register_font_for_reportlab

# Bundled sRGB ICC profile. Embedded as a PDF OutputIntent so print services
# (Lulu in particular) interpret RGB values via a known profile instead of
# silently reassigning them in their own color space — the symptom is a cover
# that looks correct locally but shifts hue/saturation in the print preview.
_ICC_PROFILE_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)),
                                 "color_profiles", "sRGB_IEC61966-2-1.icc")
# CMYK profile for print. GRACoL TR006 Coated is the current US print
# specification — what Lulu and most US POD presses target. We use it to
# convert RGB images to CMYK at PDF time so the embedded image bytes are
# unambiguous ink amounts, removing any opportunity for the preview pipeline
# to "enhance" device colors.
_CMYK_PROFILE_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)),
                                  "color_profiles", "GRACoL2006_Coated1v2.icc")


def _embed_pdfx3_conformance(c, spread_data):
    """Make the PDF claim PDF/X-3:2003 conformance.

    Tags the file with the sRGB IEC61966-2.1 OutputIntent + ICC profile,
    sets the version to 1.4 (X-3:2003 allows transparency at that version,
    which we use via opacity sliders and gradients), defines TrimBox and
    BleedBox derived from the spread geometry, and attaches an XMP metadata
    stream with the pdfxid:GTS_PDFXVersion marker.

    The Trapped key is already emitted as /False by reportlab's PDFInfo
    default, which satisfies the X-3 requirement.
    """
    from reportlab.pdfbase.pdfdoc import (
        PDFCatalog, PDFStream, PDFDictionary, PDFArray, PDFName, PDFString,
    )

    # ── 1. PDF version 1.4 ────────────────────────────────────────────
    # Required for X-3:2003 (X-3:2002 was 1.3 and forbade transparency).
    # PDFDocument writes the version at format() time, so setting this
    # after Canvas() creation is fine.
    c._doc._pdfVersion = (1, 4)

    # ── 2. ICC profile + OutputIntent ─────────────────────────────────
    try:
        with open(_ICC_PROFILE_PATH, "rb") as f:
            icc_bytes = f.read()
    except OSError as e:
        print(f"[ICC] could not read sRGB profile at {_ICC_PROFILE_PATH}: {e}")
        icc_bytes = None

    if icc_bytes:
        # PDFCatalog only emits keys listed in __NoDefault__; register the
        # ones we need on first use. __Refs__ is the same list, so entries
        # become indirect references — which is what we want.
        for key in ("OutputIntents", "Metadata"):
            if key not in PDFCatalog.__NoDefault__:
                PDFCatalog.__NoDefault__.append(key)

        icc_stream = PDFStream(
            dictionary=PDFDictionary({
                "N": 3,
                "Alternate": PDFName("DeviceRGB"),
            }),
            content=icc_bytes,
            filters=None,
        )
        icc_ref = c._doc.Reference(icc_stream, "sRGBICCProfile")

        output_intent = PDFDictionary({
            "Type": PDFName("OutputIntent"),
            "S": PDFName("GTS_PDFX"),
            "OutputConditionIdentifier": PDFString("sRGB IEC61966-2.1"),
            "Info": PDFString("sRGB IEC61966-2.1"),
            "RegistryName": PDFString("http://www.color.org"),
            "DestOutputProfile": icc_ref,
        })
        c._doc.Catalog.OutputIntents = PDFArray([output_intent])

        # Force every DeviceRGB color (vectors, fills, AND embedded JPEGs which
        # reportlab tags /ColorSpace /DeviceRGB) to be interpreted through our
        # sRGB profile by setting /DefaultRGB on each page's Resources. Without
        # this, some print pipelines (Lulu) apply their own "device color"
        # enhancement and your saturation / brightness adjustments get visually
        # cancelled out in the preview. We hook addPage so the entry lands on
        # every page reportlab produces.
        icc_based_ref_array = PDFArray([PDFName("ICCBased"), icc_ref])
        orig_add_page = c._doc.addPage

        def _add_page_with_default_rgb(page):
            from reportlab.pdfbase.pdfdoc import PDFResourceDictionary
            # If reportlab hasn't built Resources yet (the normal case),
            # pre-build them so we can inject DefaultRGB. Mirror the lazy-init
            # logic from PDFPage.check_format so we don't lose fonts/XObjects.
            if not page.Resources:
                resources = PDFResourceDictionary()
                resources.basicFonts()
                if page.hasImages:
                    resources.allProcs()
                else:
                    resources.basicProcs()
                if page.XObjects:
                    resources.XObject = page.XObjects
                if getattr(page, "ExtGState", None):
                    resources.ExtGState = page.ExtGState
                resources.setShading(page._shadingsUsed)
                resources.setColorSpace(page._colorsUsed)
                page.Resources = resources
            page.Resources.ColorSpace["DefaultRGB"] = icc_based_ref_array
            orig_add_page(page)

        c._doc.addPage = _add_page_with_default_rgb

    # ── 3. TrimBox + BleedBox ─────────────────────────────────────────
    # MediaBox covers the full spread (the canvas pagesize). BleedBox is
    # the same (the entire spread is bleed allowance). TrimBox excludes
    # the bleed margin so a press knows where to cut.
    # reportlab's Canvas.showPage() reads _trimBox/_bleedBox from `c` and
    # writes them onto the page object automatically.
    bleed_pt = spread_data["bleed"] * inch
    spread_w_pt = spread_data["spread_width"] * inch
    spread_h_pt = spread_data["spread_height"] * inch
    c._trimBox = [bleed_pt, bleed_pt,
                  spread_w_pt - bleed_pt, spread_h_pt - bleed_pt]
    c._bleedBox = [0, 0, spread_w_pt, spread_h_pt]

    # ── 4. XMP metadata with PDF/X-3:2003 identifier ──────────────────
    import uuid
    from datetime import datetime, timezone
    doc_id = uuid.uuid4().hex
    inst_id = uuid.uuid4().hex
    now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    xmp = f"""<?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
<rdf:Description rdf:about=""
    xmlns:dc="http://purl.org/dc/elements/1.1/"
    xmlns:xmp="http://ns.adobe.com/xap/1.0/"
    xmlns:xmpMM="http://ns.adobe.com/xap/1.0/mm/"
    xmlns:pdf="http://ns.adobe.com/pdf/1.3/"
    xmlns:pdfx="http://ns.adobe.com/pdfx/1.3/"
    xmlns:pdfxid="http://www.npes.org/pdfx/ns/id/">
  <dc:format>application/pdf</dc:format>
  <dc:title><rdf:Alt><rdf:li xml:lang="x-default">Book Cover Spread</rdf:li></rdf:Alt></dc:title>
  <dc:creator><rdf:Seq><rdf:li>Cover Maker</rdf:li></rdf:Seq></dc:creator>
  <xmp:CreatorTool>Cover Maker</xmp:CreatorTool>
  <xmp:CreateDate>{now}</xmp:CreateDate>
  <xmp:ModifyDate>{now}</xmp:ModifyDate>
  <xmp:MetadataDate>{now}</xmp:MetadataDate>
  <xmpMM:DocumentID>uuid:{doc_id}</xmpMM:DocumentID>
  <xmpMM:InstanceID>uuid:{inst_id}</xmpMM:InstanceID>
  <xmpMM:RenditionClass>default</xmpMM:RenditionClass>
  <pdf:Producer>ReportLab PDF Library</pdf:Producer>
  <pdf:Trapped>False</pdf:Trapped>
  <pdfxid:GTS_PDFXVersion>PDF/X-3:2003</pdfxid:GTS_PDFXVersion>
</rdf:Description>
</rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>
"""
    xmp_stream = PDFStream(
        dictionary=PDFDictionary({
            "Type": PDFName("Metadata"),
            "Subtype": PDFName("XML"),
        }),
        content=xmp.encode("utf-8"),
        filters=None,  # XMP must not be filtered/encoded
    )
    c._doc.Catalog.Metadata = xmp_stream

PHI = 1.618033988749895

try:
    from bidi.algorithm import get_display
    HAS_BIDI = True
except ImportError:
    HAS_BIDI = False
    def get_display(text, **kwargs):
        return text


def _bidi(text):
    if not text:
        return text
    return get_display(text) if HAS_BIDI else text


def _resolve_font(font_name, fallback="Helvetica", bold=False, italic=False):
    # Extract family from CSS font string: '"Great Vibes", serif' → 'Great Vibes'
    if font_name and ',' in font_name:
        font_name = font_name.split(',')[0].strip().strip('"').strip("'")
    elif font_name:
        font_name = font_name.strip().strip('"').strip("'")
    # Normalize: strip spaces from name (e.g. "Great Vibes" → "GreatVibes")
    normalized = font_name.replace(' ', '') if font_name else font_name
    # Try to register system font if not found locally
    def _try_system_font(name):
        """Attempt to register a system font by searching common paths."""
        import subprocess
        try:
            result = subprocess.run(
                ["fc-list", name, "--format=%{file}\\n"],
                capture_output=True, text=True, timeout=5
            )
            for line in result.stdout.strip().split('\n'):
                path = line.strip()
                if not path:
                    continue
                try:
                    if path.lower().endswith('.ttc'):
                        pdfmetrics.registerFont(TTFont(name, path, subfontIndex=0))
                    elif path.lower().endswith(('.ttf', '.otf')):
                        pdfmetrics.registerFont(TTFont(name, path))
                    else:
                        continue
                    print(f"[Font] Registered system font '{name}' from {path}")
                    return name
                except Exception as e:
                    print(f"[Font] Failed to register {path}: {e}")
                    continue
        except (subprocess.SubprocessError, FileNotFoundError):
            pass
        return None
    # Register the family (regular + variants)
    for name in dict.fromkeys([font_name, normalized]):  # try original, then normalized
        result = register_font_for_reportlab(name)
        if result:
            # Try bold+italic, then bold, then italic, then regular
            if bold and italic:
                bi_name = f"{result}-BoldItalic"
                try:
                    pdfmetrics.getFont(bi_name)
                    return bi_name
                except KeyError:
                    pass
            if bold:
                bold_name = f"{result}-Bold"
                try:
                    pdfmetrics.getFont(bold_name)
                    return bold_name
                except KeyError:
                    pass
            if italic:
                italic_name = f"{result}-Italic"
                try:
                    pdfmetrics.getFont(italic_name)
                    return italic_name
                except KeyError:
                    pass
            return result
    try:
        pdfmetrics.getFont(font_name)
        return font_name
    except KeyError:
        pass
    # Try system font as last resort
    for name in dict.fromkeys([font_name, normalized]):
        sys_result = _try_system_font(name)
        if sys_result:
            return sys_result
    print(f"[Font] Could not resolve '{font_name}', using '{fallback}'")
    return fallback


def _vcenter_baseline(font_name, font_size, text=None):
    """Baseline Y so the font's em-box is centered at y=0.

    Matches the canvas's textBaseline='middle' rendering exactly so the PDF
    output is visually identical to the on-screen preview. The em-box center
    is the typographic standard for cross-script alignment — Hebrew and
    English fonts share an em-box midpoint, so when both are rendered with
    em-box-centered baselines they line up consistently. Outliers (Latin
    descenders, Hebrew lamed ascender) extend beyond the centerline as the
    font designer intended; the per-language Y-offset sliders are available
    for fine-tuning when a specific font pair needs an adjustment.

    `text` is accepted for signature compatibility but ignored — em-box
    centering is text-independent by design.
    """
    try:
        face = pdfmetrics.getFont(font_name).face
        ascent = face.ascent * font_size / 1000.0
        descent = face.descent * font_size / 1000.0  # usually negative
        return -(ascent + descent) / 2.0
    except Exception:
        return -font_size / 3.0


def _draw_centered_text(c, text, center_x, y, font_name, font_size,
                        color=black, rtl=False, letter_spacing=0):
    """Draw a single line centered. letter_spacing in pt adds space between chars."""
    if not text:
        return y
    display_text = _bidi(text) if rtl else text
    c.setFont(font_name, font_size)
    c.setFillColor(color)

    if letter_spacing > 0:
        # Manual letter spacing
        chars = list(display_text)
        total_w = sum(pdfmetrics.stringWidth(ch, font_name, font_size) for ch in chars)
        total_w += letter_spacing * (len(chars) - 1)
        x = center_x - total_w / 2
        for ch in chars:
            c.drawString(x, y, ch)
            x += pdfmetrics.stringWidth(ch, font_name, font_size) + letter_spacing
    else:
        tw = pdfmetrics.stringWidth(display_text, font_name, font_size)
        c.drawString(center_x - tw / 2, y, display_text)
    return y


def _draw_wrapped_text(c, text, x, y, width, font_name, font_size,
                       color=black, align="center", leading=None, rtl=False,
                       letter_spacing=0):
    if not text:
        return y
    if leading is None:
        leading = font_size * 1.45
    c.setFont(font_name, font_size)
    c.setFillColor(color)

    def _line_width(line_text):
        """Calculate width of a line accounting for letter spacing."""
        w = pdfmetrics.stringWidth(line_text, font_name, font_size)
        if letter_spacing > 0 and len(line_text) > 1:
            w += letter_spacing * (len(line_text) - 1)
        return w

    def _draw_line_with_spacing(lx, ly, line_text):
        """Draw a line, applying letter spacing if needed."""
        if letter_spacing > 0 and len(line_text) > 1:
            for ch in line_text:
                c.drawString(lx, ly, ch)
                lx += pdfmetrics.stringWidth(ch, font_name, font_size) + letter_spacing
        else:
            c.drawString(lx, ly, line_text)

    lines = []
    for paragraph in text.split("\n"):
        if not paragraph.strip():
            lines.append("")
            continue
        words = paragraph.split()
        current_line = ""
        for word in words:
            test = (current_line + " " + word).strip() if current_line else word
            tw = _line_width(test)
            if tw > width and current_line:
                lines.append(current_line)
                current_line = word
            else:
                current_line = test
        if current_line:
            lines.append(current_line)

    for line in lines:
        if not line:
            y -= leading * 0.6
            continue
        display_line = _bidi(line) if rtl else line
        tw = _line_width(display_line)
        if align == "center":
            _draw_line_with_spacing(x + (width - tw) / 2, y, display_line)
        elif align == "right":
            _draw_line_with_spacing(x + width - tw, y, display_line)
        else:
            _draw_line_with_spacing(x, y, display_line)
        y -= leading
    return y


# ─── Ornament Dividers ──────────────────────────────────────────────────────

ORNAMENTS = {
    "diamond-rule": "Diamond Rule",
    "double-rule": "Double Rule",
    "fleuron": "Fleuron",
    "dots": "Three Dots",
    "wave": "Wave",
    "stars": "Stars",
    "simple-rule": "Simple Rule",
    "none": "None",
}


def _draw_ornament(c, style, center_x, y, width, color, thickness=0.5):
    """Draw a decorative divider ornament."""
    c.saveState()
    c.setStrokeColor(color)
    c.setFillColor(color)
    c.setLineWidth(thickness)
    half = width / 2

    if style == "diamond-rule":
        c.line(center_x - half, y, center_x + half, y)
        d = 2.8
        path = c.beginPath()
        path.moveTo(center_x, y + d)
        path.lineTo(center_x + d, y)
        path.lineTo(center_x, y - d)
        path.lineTo(center_x - d, y)
        path.close()
        c.drawPath(path, fill=1, stroke=0)
        c.circle(center_x - half, y, 1.0, fill=1, stroke=0)
        c.circle(center_x + half, y, 1.0, fill=1, stroke=0)

    elif style == "double-rule":
        c.setLineWidth(thickness * 0.7)
        c.line(center_x - half, y + 1.5, center_x + half, y + 1.5)
        c.line(center_x - half, y - 1.5, center_x + half, y - 1.5)

    elif style == "fleuron":
        # Center fleuron character (❧) with lines
        line_w = half * 0.6
        c.line(center_x - half, y, center_x - half + line_w, y)
        c.line(center_x + half - line_w, y, center_x + half, y)
        c.setFont("Helvetica", 12)
        sym = "\u2766"  # floral heart / fleuron
        tw = pdfmetrics.stringWidth(sym, "Helvetica", 12)
        c.drawString(center_x - tw / 2, y - 4, sym)

    elif style == "dots":
        spacing = 8
        for i in range(-1, 2):
            c.circle(center_x + i * spacing, y, 1.8, fill=1, stroke=0)

    elif style == "wave":
        import math as m
        c.setLineWidth(thickness * 0.8)
        path = c.beginPath()
        steps = 40
        amp = 2.5
        for i in range(steps + 1):
            px = center_x - half + (width * i / steps)
            py = y + amp * m.sin(i * m.pi * 4 / steps)
            if i == 0:
                path.moveTo(px, py)
            else:
                path.lineTo(px, py)
        c.drawPath(path, fill=0, stroke=1)

    elif style == "stars":
        spacing = 12
        c.setFont("Helvetica", 7)
        for i in range(-1, 2):
            star = "\u2726" if i == 0 else "\u2727"
            tw = pdfmetrics.stringWidth(star, "Helvetica", 7)
            c.drawString(center_x + i * spacing - tw / 2, y - 3, star)

    elif style == "simple-rule":
        c.line(center_x - half, y, center_x + half, y)

    # "none" draws nothing

    c.restoreState()


def _draw_fade_overlay(c, fade, spread_data):
    """Render a fade overlay element to the PDF.
    Fade modes: 'bottom-up', 'band', 'glow-rect'.
    Positions are in inches (matching canvas coordinate system at 72 dpi).
    """
    mode = fade.get('fadeMode', 'bottom-up')
    color_hex = fade.get('fadeColor', '#000000')
    spread_pct = (fade.get('fadeSpread', 50) if fade.get('fadeSpread') is not None else 50) / 100.0
    start_pct = (fade.get('fadeStart', 0) if fade.get('fadeStart') is not None else 0) / 100.0
    density = (fade.get('fadeDensity', 80) if fade.get('fadeDensity') is not None else 80) / 100.0
    opacity = fade.get('opacity', 1.0) if fade.get('opacity') is not None else 1.0
    fade_scale_x = (fade.get('fadeScaleX', 100) if fade.get('fadeScaleX') is not None else 100) / 100.0
    fade_scale_y = (fade.get('fadeScaleY', 100) if fade.get('fadeScaleY') is not None else 100) / 100.0

    # Parse color
    fade_color = _parse_color(color_hex)

    # Position: stored in inches from canvas (at 72 dpi, 1 inch = 72 px)
    fx = fade.get('x', 0) * inch
    fy_canvas = fade.get('y', 0) * inch  # canvas Y: top-down
    fw = fade.get('width', 1) * inch
    fh = fade.get('height', 1) * inch

    # Convert canvas Y (top-down) to PDF Y (bottom-up)
    sh = spread_data["spread_height"] * inch
    fy = sh - fy_canvas - fh  # PDF bottom-left of the fade rect

    # Effective alpha
    alpha = density * opacity

    c.saveState()

    if mode == 'solid':
        # Simple solid color fill — no gradient
        c.setFillColor(Color(fade_color.red, fade_color.green, fade_color.blue, alpha))
        c.rect(fx, fy, fw, fh, stroke=0, fill=1)

    elif mode in ('bottom-up', 'band'):
        # Render to raster image to avoid visible strip banding.
        # Only height matters for a horizontal gradient — width can be 1px and
        # ReportLab will stretch it across fw.
        render_dpi = 300
        img_h = max(4, int(fh / 72 * render_dpi))
        img_w = 1  # uniform horizontally, stretched by drawImage

        r = int(fade_color.red * 255)
        g = int(fade_color.green * 255)
        b = int(fade_color.blue * 255)

        img = PILImage.new('RGBA', (img_w, img_h), (0, 0, 0, 0))
        draw = ImageDraw.Draw(img)

        if mode == 'bottom-up':
            solid_rows = int(img_h * start_pct)
            grad_rows = max(int(img_h * spread_pct), 1)

            for row in range(img_h):
                from_bottom = img_h - 1 - row
                if from_bottom < solid_rows:
                    a = int(alpha * 255)
                elif from_bottom < solid_rows + grad_rows:
                    t = (from_bottom - solid_rows) / grad_rows
                    a = int(alpha * (1.0 - t) * 255)
                else:
                    a = 0
                if a > 0:
                    draw.line([(0, row), (0, row)], fill=(r, g, b, a))

        else:  # band
            start_extend = img_h * start_pct * 0.5
            fade_edge_px = max(img_h * spread_pct * 0.5, 1)
            base_core = img_h * (1 - spread_pct) * 0.5
            band_core = base_core + start_extend * 2
            cy_px = img_h / 2
            core_top_px = cy_px - band_core / 2
            core_bot_px = cy_px + band_core / 2

            for row in range(img_h):
                if core_top_px <= row <= core_bot_px:
                    a = int(alpha * 255)
                elif row < core_top_px:
                    t = min((core_top_px - row) / fade_edge_px, 1.0)
                    a = int(alpha * (1.0 - t) * 255)
                else:
                    t = min((row - core_bot_px) / fade_edge_px, 1.0)
                    a = int(alpha * (1.0 - t) * 255)
                if a > 0:
                    draw.line([(0, row), (0, row)], fill=(r, g, b, a))

        buf = io.BytesIO()
        img.save(buf, format='PNG', dpi=(300, 300))
        buf.seek(0)

        from reportlab.lib.utils import ImageReader
        img_reader = ImageReader(buf)
        c.drawImage(img_reader, fx, fy, fw, fh, mask='auto')

    elif mode in ('glow-rect', 'radial-oval', 'radial-vertical'):
        # Radial oval/vertical: render to a temporary PNG with proper radial gradient
        # using concentric filled ellipses on a raster image (no alpha stacking).
        # This matches the canvas approach exactly.
        core_stop = start_pct * 0.8
        fade_end = min(1.0, core_stop + spread_pct)

        # Render at 300 DPI (fw/fh are in points, 72pt = 1 inch)
        render_dpi = 300
        img_w = max(4, int(fw / 72 * render_dpi))
        img_h = max(4, int(fh / 72 * render_dpi))

        r = int(fade_color.red * 255)
        g = int(fade_color.green * 255)
        b = int(fade_color.blue * 255)

        # Start with transparent image
        img = PILImage.new('RGBA', (img_w, img_h), (0, 0, 0, 0))
        draw = ImageDraw.Draw(img)

        cx_px = img_w / 2
        cy_px = img_h / 2
        rx_px = img_w / 2 * fade_scale_x
        ry_px = img_h / 2 * fade_scale_y

        # Draw concentric filled ellipses from outside in.
        # On a raster image each pixel gets the LAST color drawn,
        # so inner ellipses overwrite outer ones — no alpha stacking.
        rings = max(60, int(max(rx_px, ry_px) / 2))
        for i in range(rings, -1, -1):
            t = i / rings  # 1.0 = outer edge, 0.0 = center

            if t <= core_stop:
                ring_alpha = alpha
            elif t >= fade_end:
                ring_alpha = 0.0
            else:
                frac = (t - core_stop) / (fade_end - core_stop) if fade_end > core_stop else 1.0
                ring_alpha = alpha * (1.0 - frac)

            a = int(ring_alpha * 255)
            if a < 1:
                continue

            erx = rx_px * t if t > 0 else 1
            ery = ry_px * t if t > 0 else 1

            draw.ellipse(
                [cx_px - erx, cy_px - ery, cx_px + erx, cy_px + ery],
                fill=(r, g, b, a)
            )

        # Save to in-memory buffer and place on PDF
        buf = io.BytesIO()
        img.save(buf, format='PNG', dpi=(300, 300))
        buf.seek(0)

        from reportlab.lib.utils import ImageReader
        img_reader = ImageReader(buf)
        c.drawImage(img_reader, fx, fy, fw, fh, mask='auto')

    elif mode == 'nameplate':
        # Nameplate: rectangular solid core with feathered/faded edges on all four sides.
        # Uses same core_stop/fade_end semantics as radial modes, but with
        # rectangular edge distance instead of radial distance.
        # t = 0 at center, 1 at edge; t <= core_stop → full alpha,
        # t >= fade_end → transparent, between → gradient.
        core_stop = start_pct * 0.8
        fade_end = min(1.0, core_stop + spread_pct)

        render_dpi = 300
        img_w = max(4, int(fw / 72 * render_dpi))
        img_h = max(4, int(fh / 72 * render_dpi))

        r = int(fade_color.red * 255)
        g = int(fade_color.green * 255)
        b = int(fade_color.blue * 255)

        # Pre-compute 1D alpha arrays for X and Y axes, then combine.
        # This avoids an O(w*h) Python loop — only O(w+h) iterations.
        half_w = max(img_w / 2, 1)
        half_h = max(img_h / 2, 1)
        fade_range = fade_end - core_stop if fade_end > core_stop else 1.0

        def _edge_alpha(t):
            if t <= core_stop:
                return alpha
            elif t >= fade_end:
                return 0.0
            else:
                return alpha * (1.0 - (t - core_stop) / fade_range)

        # Alpha contribution per column (based on horizontal edge distance)
        ax = []
        for px in range(img_w):
            t_x = 1.0 - min(px, img_w - 1 - px) / half_w
            ax.append(_edge_alpha(t_x))

        # Alpha contribution per row (based on vertical edge distance)
        ay = []
        for py in range(img_h):
            t_y = 1.0 - min(py, img_h - 1 - py) / half_h
            ay.append(_edge_alpha(t_y))

        # Build image: each pixel alpha = min(ax, ay) — closest edge dominates.
        # Pre-compute int alpha arrays for speed.
        ax_int = [int(a * 255) for a in ax]
        ay_int = [int(a * 255) for a in ay]

        # Build raw RGBA pixel data as bytearray
        raw = bytearray(img_w * img_h * 4)
        for py in range(img_h):
            a_y = ay_int[py]
            if a_y == 0:
                continue  # row stays transparent
            row_off = py * img_w * 4
            for px in range(img_w):
                a_px = min(a_y, ax_int[px])
                if a_px > 0:
                    off = row_off + px * 4
                    raw[off] = r
                    raw[off + 1] = g
                    raw[off + 2] = b
                    raw[off + 3] = a_px

        img = PILImage.frombytes('RGBA', (img_w, img_h), bytes(raw))

        buf = io.BytesIO()
        img.save(buf, format='PNG', dpi=(300, 300))
        buf.seek(0)

        from reportlab.lib.utils import ImageReader
        img_reader = ImageReader(buf)
        c.drawImage(img_reader, fx, fy, fw, fh, mask='auto')

    c.restoreState()




def _calc_spine_font_size(spine_width_in, role="title"):
    """Calculate optimal spine font size based on spine width.
    Rule: text height should be <= spine_width / 2, with 0.125" margin each side.
    """
    usable = (spine_width_in - 0.25) * 72  # usable width in points (after margins)
    if usable <= 0:
        return 0

    if role == "title":
        return min(max(round(usable * 0.45), 7), 16)
    else:
        return min(max(round(usable * 0.35), 6), 12)


def _apply_image_adjustments(image_path, adjustments, target_w_pt=None, target_h_pt=None):
    """Apply brightness/contrast/saturation/blackpoint/shadows/pan/zoom adjustments to an image.
    Returns path to a temporary adjusted image, or the original path if no adjustments needed.
    target_w_pt and target_h_pt are the target drawing area in points (for pan/zoom calculations).
    """
    brightness = adjustments.get('brightness', 100)
    contrast = adjustments.get('contrast', 100)
    saturate = adjustments.get('saturate', 100)
    black_point = adjustments.get('blackPoint', 0)
    shadows = adjustments.get('shadows', 0)
    pan_x = adjustments.get('panX', 0)
    pan_y = adjustments.get('panY', 0)
    image_zoom = adjustments.get('imageZoom', 1)

    # We used to early-return when all adjustments were at defaults, leaving
    # the source JPEG embedded as-is. That meant images with no slider tweaks
    # never went through CMYK conversion either — defeating the whole point of
    # tagging them unambiguously for the print pipeline. So always run the
    # save+convert path; the PIL enhancement calls are guarded individually
    # and become no-ops when their value is at the default.
    try:
        from PIL import Image, ImageEnhance
    except ImportError:
        return image_path

    try:
        img = Image.open(image_path)
        if img.mode not in ('RGB', 'RGBA'):
            img = img.convert('RGB')

        # Apply pan/zoom by cropping the image to match canvas rendering.
        # Canvas does: cover-fit (scale to fill), then offset by panX/panY in screen px,
        # then apply imageZoom multiplier. We replicate that as a crop.
        if target_w_pt and target_h_pt and (pan_x != 0 or pan_y != 0 or image_zoom != 1):
            iw, ih = img.size
            # Base scale: cover-fit (fill the target area)
            base_scale = max(target_w_pt / iw, target_h_pt / ih)
            scale = base_scale * image_zoom
            # Scaled image dimensions in pt
            dw = iw * scale
            dh = ih * scale
            # The image is centered, then offset by pan (in canvas px = pt at 72 dpi)
            # Center offset in image pixels:
            cx = (dw - target_w_pt) / 2 - pan_x
            cy = (dh - target_h_pt) / 2 - pan_y
            # Convert back to source image pixel coordinates
            crop_x = cx / scale
            crop_y = cy / scale
            crop_w = target_w_pt / scale
            crop_h = target_h_pt / scale
            # Clamp to image bounds
            crop_x = max(0, min(crop_x, iw - 1))
            crop_y = max(0, min(crop_y, ih - 1))
            crop_r = min(iw, crop_x + crop_w)
            crop_b = min(ih, crop_y + crop_h)
            if crop_r > crop_x + 1 and crop_b > crop_y + 1:
                img = img.crop((int(crop_x), int(crop_y), int(crop_r), int(crop_b)))

        # Brightness: 100 = no change, 0 = black, 200 = 2x bright
        if brightness != 100:
            enhancer = ImageEnhance.Brightness(img)
            img = enhancer.enhance(brightness / 100.0)

        # Contrast
        if contrast != 100:
            enhancer = ImageEnhance.Contrast(img)
            img = enhancer.enhance(contrast / 100.0)

        # Saturation
        if saturate != 100:
            enhancer = ImageEnhance.Color(img)
            img = enhancer.enhance(saturate / 100.0)

        # Shadows: adjust brightness of midtones
        if shadows != 0:
            factor = 1.0 + shadows * 0.0015
            enhancer = ImageEnhance.Brightness(img)
            img = enhancer.enhance(factor)

        # Black point: blend toward black
        if black_point > 0:
            from PIL import ImageChops
            alpha = black_point / 200.0
            black_img = Image.new(img.mode, img.size, (0, 0, 0) if img.mode == 'RGB' else (0, 0, 0, 255))
            img = Image.blend(img, black_img, alpha)

        # Save as sRGB JPEG with the sRGB ICC profile embedded inside the file.
        # We deliberately do NOT convert to CMYK here — the workflow is to keep
        # everything in sRGB (PDF/X-3:2003 with sRGB OutputIntent) and rely on
        # the flat-PDF export path (api_export_flat_pdf) to bypass any
        # downstream pipeline that would reinterpret per-glyph vector content.
        try:
            with open(_ICC_PROFILE_PATH, "rb") as _srgb_f:
                srgb_icc = _srgb_f.read()
        except OSError:
            srgb_icc = None

        suffix = os.path.splitext(image_path)[1] or '.jpg'
        if suffix.lower() in ('.tiff', '.tif'):
            suffix = '.jpg'
        fd, tmp_path = tempfile.mkstemp(suffix=suffix)
        os.close(fd)

        # Maximum-fidelity JPEG: quality=100 with subsampling=0 (4:4:4 — no
        # chroma subsampling). This is the sweet spot for fine-art photo/paint
        # content: indistinguishable-from-lossless at ~30% the size of PNG.
        # The previous q95+default(4:2:0) eats high-frequency brush stroke
        # detail and softens chroma boundaries.
        save_kwargs = {'dpi': (300, 300)}
        if srgb_icc:
            save_kwargs['icc_profile'] = srgb_icc
        if suffix.lower() == '.png':
            img.save(tmp_path, 'PNG', **save_kwargs)
        else:
            img.save(tmp_path, 'JPEG', quality=100, subsampling=0, **save_kwargs)
        return tmp_path
    except Exception:
        return image_path


def _draw_freeform_element(c, el, spread_data):
    """Render a single freeform image/text/shape element onto the PDF canvas.

    Element coordinates are in inches with Y=0 at the top (canvas convention);
    PDF uses points with Y=0 at the bottom. We convert and apply rotation
    around the element center.
    """
    sw_pt = spread_data["spread_width"] * inch
    sh_pt = spread_data["spread_height"] * inch
    x_pt = (el.get("x") or 0) * inch
    y_top_pt = (el.get("y") or 0) * inch
    w_pt = (el.get("width") or 0) * inch
    h_pt = (el.get("height") or 0) * inch
    if w_pt <= 0 or h_pt <= 0:
        return
    # Convert top-down y to PDF bottom-up y of the lower-left corner
    y_pt = sh_pt - y_top_pt - h_pt
    opacity = el.get("opacity", 1)
    rotation = el.get("rotation") or 0

    c.saveState()
    if opacity is not None and opacity < 1:
        c.setFillAlpha(opacity)
        c.setStrokeAlpha(opacity)
    if rotation:
        cx = x_pt + w_pt / 2
        cy = y_pt + h_pt / 2
        c.translate(cx, cy)
        c.rotate(-rotation)  # canvas rotation is CW with Y-down; PDF is CCW with Y-up → flip sign
        c.translate(-cx, -cy)

    etype = el.get("type")
    if etype == "image":
        _draw_freeform_image(c, el, x_pt, y_pt, w_pt, h_pt, sw_pt, sh_pt)
    elif etype == "shape":
        _draw_freeform_shape(c, el, x_pt, y_pt, w_pt, h_pt)
    elif etype == "text":
        _draw_freeform_text(c, el, x_pt, y_pt, w_pt, h_pt)

    c.restoreState()


def _draw_freeform_image(c, el, x_pt, y_pt, w_pt, h_pt, sw_pt, sh_pt):
    path = el.get("_path")
    if not path:
        return
    from reportlab.lib.utils import ImageReader

    # Reuse the slot-image adjustment pipeline (skip pan/zoom — freeform has none)
    adj = {
        "brightness": el.get("brightness", 100),
        "contrast":   el.get("contrast", 100),
        "saturate":   el.get("saturate", 100),
        "blackPoint": el.get("blackPoint", 0),
        "shadows":    el.get("shadows", 0),
    }
    adjusted_path = _apply_image_adjustments(path, adj, w_pt, h_pt)

    # Edge-extend wrap effect: stretch a 1-pixel edge slice into the area outside the
    # element bounds so the spine/back/bleed get filled by the image's edge colors
    # without distorting the cover content. Element bounds (x_pt, y_pt, w_pt, h_pt)
    # are typically the front cover; spreads outside go to spread edges.
    if el.get("extendEdges"):
        try:
            from PIL import Image as PILImage
            img = PILImage.open(adjusted_path)
            iw, ih = img.size
            tmp_files = []

            def _strip(box, dest):
                """Crop `box` from img, save as temp jpg, drawImage stretched to `dest` (x,y,w,h)."""
                strip = img.crop(box)
                fd, tp = tempfile.mkstemp(suffix='.png')
                os.close(fd)
                strip.save(tp, 'PNG')
                tmp_files.append(tp)
                dx, dy, dw, dh = dest
                if dw > 0 and dh > 0:
                    c.drawImage(ImageReader(tp), dx, dy, dw, dh, mask='auto')

            # In PDF coords, element bounds are (x_pt, y_pt) lower-left.
            # left of element (in canvas-top-down terms) = same in PDF → x < x_pt
            left_w  = x_pt
            right_w = sw_pt - (x_pt + w_pt)
            # In canvas top-down, "top" is small y; in PDF bottom-up, that's HIGH y.
            top_h    = sh_pt - (y_pt + h_pt)   # area above the element in PDF (canvas top side)
            bottom_h = y_pt                    # area below the element in PDF (canvas bottom side)

            # Edge strips
            if left_w > 0:    _strip((0,        0,  1,  ih), (0,             y_pt,    left_w,  h_pt))         # left
            if right_w > 0:   _strip((iw - 1,   0,  iw, ih), (x_pt + w_pt,   y_pt,    right_w, h_pt))         # right
            if top_h > 0:     _strip((0,        0,  iw, 1),  (x_pt,          y_pt + h_pt, w_pt, top_h))       # top (canvas-top edge of img → high PDF y)
            if bottom_h > 0:  _strip((0, ih - 1,    iw, ih), (x_pt,          0,       w_pt,    bottom_h))     # bottom
            # Corners (1px → stretched block)
            if left_w > 0 and top_h > 0:        _strip((0,      0,      1,  1),  (0,           y_pt + h_pt, left_w,  top_h))
            if right_w > 0 and top_h > 0:       _strip((iw - 1, 0,      iw, 1),  (x_pt + w_pt, y_pt + h_pt, right_w, top_h))
            if left_w > 0 and bottom_h > 0:     _strip((0,      ih - 1, 1,  ih), (0,           0,           left_w,  bottom_h))
            if right_w > 0 and bottom_h > 0:    _strip((iw - 1, ih - 1, iw, ih), (x_pt + w_pt, 0,           right_w, bottom_h))

            # Clean up temp strips at end of frame; reportlab streams them to the PDF synchronously
            for tp in tmp_files:
                try: os.unlink(tp)
                except OSError: pass
        except Exception:
            pass

    # Draw the main image with fit mode
    fit = el.get("fit", "cover")
    try:
        ir = ImageReader(adjusted_path)
        iw, ih = ir.getSize()
    except Exception:
        return

    if fit == "fill":
        c.drawImage(ir, x_pt, y_pt, w_pt, h_pt, mask='auto')
    elif fit == "contain":
        scale = min(w_pt / iw, h_pt / ih)
        dw = iw * scale; dh = ih * scale
        c.drawImage(ir, x_pt + (w_pt - dw) / 2, y_pt + (h_pt - dh) / 2, dw, dh, mask='auto')
    else:  # cover — clip to bounds, draw scaled-up image centered
        c.saveState()
        p = c.beginPath()
        p.moveTo(x_pt, y_pt); p.lineTo(x_pt + w_pt, y_pt)
        p.lineTo(x_pt + w_pt, y_pt + h_pt); p.lineTo(x_pt, y_pt + h_pt); p.close()
        c.clipPath(p, stroke=0, fill=0)
        scale = max(w_pt / iw, h_pt / ih)
        dw = iw * scale; dh = ih * scale
        c.drawImage(ir, x_pt + (w_pt - dw) / 2, y_pt + (h_pt - dh) / 2, dw, dh, mask='auto')
        c.restoreState()


def _draw_freeform_shape(c, el, x_pt, y_pt, w_pt, h_pt):
    fill_hex = el.get("fillColor") or "transparent"
    stroke_hex = el.get("strokeColor") or "transparent"
    stroke_w = float(el.get("strokeWidth") or 0)
    radius = float(el.get("cornerRadius") or 0)

    has_fill = fill_hex and fill_hex.lower() != "transparent"
    has_stroke = stroke_hex and stroke_hex.lower() != "transparent" and stroke_w > 0

    if has_fill:
        c.setFillColor(_parse_color(fill_hex))
    if has_stroke:
        c.setStrokeColor(_parse_color(stroke_hex))
        c.setLineWidth(stroke_w)
    if not has_fill and not has_stroke:
        return

    if el.get("shapeType") == "ellipse":
        cx = x_pt + w_pt / 2
        cy = y_pt + h_pt / 2
        c.ellipse(cx - w_pt / 2, cy - h_pt / 2, cx + w_pt / 2, cy + h_pt / 2,
                  stroke=int(has_stroke), fill=int(has_fill))
    else:
        if radius > 0:
            c.roundRect(x_pt, y_pt, w_pt, h_pt, min(radius, w_pt / 2, h_pt / 2),
                        stroke=int(has_stroke), fill=int(has_fill))
        else:
            c.rect(x_pt, y_pt, w_pt, h_pt, stroke=int(has_stroke), fill=int(has_fill))


def _draw_freeform_text(c, el, x_pt, y_pt, w_pt, h_pt):
    text = el.get("text") or ""
    if not text:
        return
    if el.get("uppercase"):
        text = text.upper()
    font_size = float(el.get("fontSize") or 12)
    weight = el.get("fontWeight") or 400
    italic = bool(el.get("italic"))
    family = el.get("fontFamily") or ""
    # Strip CSS fallback list ('"X", serif' → 'X')
    if family and ',' in family:
        family = family.split(',')[0].strip().strip('"').strip("'")
    font_name = _resolve_font(family or "EBGaramond", bold=int(weight) >= 600, italic=italic)
    color_hex = el.get("color") or "#ffffff"
    align = el.get("align") or "center"
    rtl = bool(el.get("rtl"))
    line_height = float(el.get("lineHeight") or 1.3)
    letter_spacing = float(el.get("letterSpacing") or 0)

    c.setFont(font_name, font_size)
    c.setFillColor(_parse_color(color_hex))

    # Text top in PDF coords = top of element bounds
    leading = font_size * line_height
    cur_y = (y_pt + h_pt) - font_size  # baseline of first line approx

    for line in text.split('\n'):
        display = _bidi(line) if rtl else line
        _draw_text_line(c, display, x_pt, cur_y, w_pt, font_name, font_size, align, letter_spacing)
        cur_y -= leading


def _draw_text_line(c, line, x, y, w, font_name, font_size, align, letter_spacing):
    if letter_spacing > 0 and len(line) > 1:
        line_w = sum(pdfmetrics.stringWidth(ch, font_name, font_size) for ch in line) + letter_spacing * (len(line) - 1)
        if   align == "center": cx = x + (w - line_w) / 2
        elif align == "right":  cx = x + w - line_w
        else:                   cx = x
        for ch in line:
            c.drawString(cx, y, ch)
            cx += pdfmetrics.stringWidth(ch, font_name, font_size) + letter_spacing
    else:
        line_w = pdfmetrics.stringWidth(line, font_name, font_size)
        if   align == "center": c.drawString(x + (w - line_w) / 2, y, line)
        elif align == "right":  c.drawString(x + w - line_w, y, line)
        else:                   c.drawString(x, y, line)


def generate_cover_pdf(spread_data, content, output_path,
                       cover_image_path=None,
                       back_image_path=None, spine_image_path=None,
                       wrap_image_path=None, wrap_no_spine_image_path=None,
                       front_image_adj=None, back_image_adj=None,
                       spine_image_adj=None, wrap_image_adj=None,
                       wrap_no_spine_image_adj=None, fades=None,
                       freeform_elements=None,
                       element_positions=None):
    """Generate a print-ready cover spread PDF."""
    sw = spread_data["spread_width"] * inch
    sh = spread_data["spread_height"] * inch

    c = rl_canvas.Canvas(output_path, pagesize=(sw, sh))
    c.setTitle("Book Cover Spread")
    c.setAuthor("Cover Maker")
    c.setSubject("Print-Ready Book Cover")

    _embed_pdfx3_conformance(c, spread_data)

    # Embed spread geometry as PDF metadata so the mockup tool can read it
    # back without needing to know the project settings independently.
    import json as _json
    _spread_meta = {
        "trim_width": spread_data["trim_width"],
        "trim_height": spread_data["trim_height"],
        "spine_width": spread_data["spine_width"],
        "spread_width": spread_data["spread_width"],
        "spread_height": spread_data["spread_height"],
        "bleed": spread_data["bleed"],
        "wrap": spread_data.get("wrap", 0),
        "binding": spread_data.get("binding", "paperback"),
        "page_count": spread_data.get("page_count", 0),
        "paper_type": spread_data.get("paper_type", ""),
    }
    c.setKeywords(_json.dumps(_spread_meta))

    bg_color = _parse_color(content.get("bg_color", "#0e1526"))
    text_color = _parse_color(content.get("text_color", "#d4af37"))
    accent_color = _parse_color(content.get("accent_color")) or text_color
    spine_color = _parse_color(content.get("spine_color", "#0a0f1a"))
    spine_text_color = _parse_color(content.get("spine_text_color", "#d4af37"))

    muted_color = Color(
        text_color.red * 0.7 + bg_color.red * 0.3,
        text_color.green * 0.7 + bg_color.green * 0.3,
        text_color.blue * 0.7 + bg_color.blue * 0.3,
    )

    # Per-field colors (fall back to global text/accent/muted)
    def _field_color(key, fallback):
        v = content.get(key)
        return _parse_color(v) if v else fallback

    hebrew_title_color = _field_color("hebrew_title_color", accent_color)
    title_color_field = _field_color("title_color", text_color)
    subtitle_color = _field_color("subtitle_color", muted_color)
    author_color = _field_color("author_color", text_color)
    back_title_color = _field_color("back_title_color", text_color)
    back_text_color = _field_color("back_text_color", muted_color)
    back_hebrew_color = _field_color("back_hebrew_color", accent_color)

    bleed = spread_data["bleed"] * inch
    wrap = spread_data.get("wrap", 0) * inch
    trim_w = spread_data["trim_width"] * inch
    trim_h = spread_data["trim_height"] * inch
    spine_w = spread_data["spine_width"] * inch
    safety = SAFETY_MARGIN * inch

    back_x = spread_data["back_cover_x"] * inch
    spine_x = spread_data["spine_x"] * inch
    front_x = spread_data["front_cover_x"] * inch
    bottom_y = (bleed + wrap)
    top_y = bottom_y + trim_h

    ornament_style = content.get("ornament", "diamond-rule")

    # ─── Background ──────────────────────────────────────────────
    c.setFillColor(bg_color)
    c.rect(0, 0, sw, sh, fill=1, stroke=0)

    # Full wrap (with spine) — covers entire spread
    if wrap_image_path and os.path.isfile(wrap_image_path):
        try:
            adjusted_wrap = _apply_image_adjustments(wrap_image_path, wrap_image_adj or {}, sw, sh)
            c.drawImage(adjusted_wrap, 0, 0, sw, sh,
                       preserveAspectRatio=True, anchor='c', mask='auto')
        except Exception:
            pass

    # Full wrap (without spine) — covers back + front, leaves spine for fill/image
    if wrap_no_spine_image_path and os.path.isfile(wrap_no_spine_image_path):
        try:
            adjusted_wns = _apply_image_adjustments(wrap_no_spine_image_path, wrap_no_spine_image_adj or {}, sw, sh)
            # Back cover area (clipped)
            c.saveState()
            p = c.beginPath()
            p.rect(0, 0, spine_x, sh)
            c.clipPath(p, stroke=0)
            c.drawImage(adjusted_wns, 0, 0, spine_x, sh,
                       preserveAspectRatio=True, anchor='c', mask='auto')
            c.restoreState()
            # Front cover area (clipped)
            c.saveState()
            p2 = c.beginPath()
            p2.rect(front_x, 0, sw - front_x, sh)
            c.clipPath(p2, stroke=0)
            c.drawImage(adjusted_wns, front_x, 0, sw - front_x, sh,
                       preserveAspectRatio=True, anchor='c', mask='auto')
            c.restoreState()
        except Exception:
            pass

    # Individual back/front cover images
    front_img_w = sw - front_x
    if cover_image_path and os.path.isfile(cover_image_path):
        try:
            adjusted_front = _apply_image_adjustments(cover_image_path, front_image_adj or {}, front_img_w, sh)
            c.drawImage(adjusted_front, front_x, 0,
                       front_img_w, sh,
                       preserveAspectRatio=True, anchor='c', mask='auto')
        except Exception:
            pass

    back_img_w = spine_x
    if back_image_path and os.path.isfile(back_image_path):
        try:
            adjusted_back = _apply_image_adjustments(back_image_path, back_image_adj or {}, back_img_w, sh)
            c.drawImage(adjusted_back, 0, 0,
                       back_img_w, sh,
                       preserveAspectRatio=True, anchor='c', mask='auto')
        except Exception:
            pass

    # ─── Spine band & fill ──────────────────────────────────────
    # Skip when full-wrap-with-spine image already covers the spine
    wrap_covers_spine = wrap_image_path and os.path.isfile(wrap_image_path)

    if not wrap_covers_spine:
        spine_band_enabled = content.get("spine_band_enabled", False)
        spine_band_left = content.get("spine_band_left", 0.5) * inch if spine_band_enabled else 0
        spine_band_right = content.get("spine_band_right", 0.5) * inch if spine_band_enabled else 0
        spine_band_gradient = content.get("spine_band_gradient", True)

        if spine_band_enabled and (spine_band_left > 0 or spine_band_right > 0):
            if spine_band_left > 0:
                if spine_band_gradient:
                    c.saveState()
                    p = c.beginPath()
                    p.rect(spine_x - spine_band_left, 0, spine_band_left, sh)
                    c.clipPath(p, stroke=0)
                    c.linearGradient(
                        spine_x - spine_band_left, 0, spine_x, 0,
                        [bg_color, spine_color],
                    )
                    c.restoreState()
                else:
                    c.setFillColor(spine_color)
                    c.rect(spine_x - spine_band_left, 0, spine_band_left, sh, fill=1, stroke=0)

            if spine_band_right > 0:
                if spine_band_gradient:
                    c.saveState()
                    p = c.beginPath()
                    p.rect(spine_x + spine_w, 0, spine_band_right, sh)
                    c.clipPath(p, stroke=0)
                    c.linearGradient(
                        spine_x + spine_w, 0, spine_x + spine_w + spine_band_right, 0,
                        [spine_color, bg_color],
                    )
                    c.restoreState()
                else:
                    c.setFillColor(spine_color)
                    c.rect(spine_x + spine_w, 0, spine_band_right, sh, fill=1, stroke=0)

        # Spine background
        c.setFillColor(spine_color)
        c.rect(spine_x, 0, spine_w, sh, fill=1, stroke=0)

        # Spine image (rendered on top of spine fill)
        if spine_image_path and os.path.isfile(spine_image_path):
            try:
                adjusted_spine = _apply_image_adjustments(spine_image_path, spine_image_adj or {}, spine_w, sh)
                c.drawImage(adjusted_spine, spine_x, 0, spine_w, sh,
                           preserveAspectRatio=True, anchor='c', mask='auto')
            except Exception:
                pass


    # ─── Fade Overlays (above images, below text) ────────────────
    if fades:
        for fade in fades:
            _draw_fade_overlay(c, fade, spread_data)

    # ─── Freeform image/shape elements (below text) ──────────────
    if freeform_elements:
        below_text = sorted(
            (e for e in freeform_elements if e.get("type") in ("image", "shape")),
            key=lambda e: e.get("zIndex", 0),
        )
        for el in below_text:
            _draw_freeform_element(c, el, spread_data)

    # ─── Resolve fonts ───────────────────────────────────────────
    title_font = _resolve_font(content.get("title_font", "EBGaramond"), bold=True)
    hebrew_font = _resolve_font(content.get("hebrew_font", "FrankRuhlLibre"), bold=True)
    subtitle_font = _resolve_font(content.get("subtitle_font", "EBGaramond"))
    author_font = _resolve_font(content.get("author_font", "EBGaramond"))
    spine_eng_weight = content.get("spine_weight", 400) or 400
    spine_eng_italic = content.get("spine_italic", False)
    spine_heb_weight_val = content.get("spine_hebrew_weight", 700) or 700
    spine_heb_italic = content.get("spine_hebrew_italic", False)
    spine_font = _resolve_font(content.get("spine_font", "EBGaramond"),
                               bold=spine_eng_weight >= 600, italic=spine_eng_italic)
    spine_hebrew_font = _resolve_font(content.get("spine_hebrew_font", "FrankRuhlLibre"),
                                      bold=spine_heb_weight_val >= 600, italic=spine_heb_italic)
    back_title_font = _resolve_font(content.get("back_title_font", "EBGaramond"), bold=True)
    back_text_font = _resolve_font(content.get("back_text_font", "EBGaramond"))
    title_size = content.get("title_size", 36)
    hebrew_title_size = content.get("hebrew_title_size", 52)
    subtitle_size = content.get("subtitle_size", 16)
    author_size = content.get("author_size", 13)

    # ─── Position overrides ───────────────────────────────────────
    # Canvas stores positions as inches (Y=0 at top). PDF uses points (Y=0 at bottom).
    # Override dict: { 'Element Name': { x, y, width, height } } in inches, top-down Y.
    pos = element_positions or {}

    def _get_pos(name):
        """Return (x_pt, y_top_pt, width_pt, height_pt) for an element, or None."""
        p = pos.get(name)
        if not p:
            return None
        px = p.get('x', 0) * inch
        py_canvas = p.get('y', 0) * inch  # canvas Y: top-down
        pw = p.get('width', 1) * inch
        ph = p.get('height', 1) * inch
        # Convert to PDF Y: the TOP of the text box in PDF coords
        py_pdf = sh - py_canvas - ph  # bottom of box, but _draw_wrapped_text starts from top
        # Actually for _draw_wrapped_text, y is where the first line baseline goes
        # and text flows downward. So the top of the text is py_pdf + ph (near top edge).
        return (px, sh - py_canvas, pw, ph)

    # ─── FRONT COVER ─────────────────────────────────────────────
    front_center_x = front_x + trim_w / 2
    front_safe_l = front_x + safety
    front_safe_w = trim_w - 2 * safety


    content_top = top_y - safety
    content_h = trim_h - 2 * safety

    # Hebrew title — top third of the cover
    hebrew_title = content.get("hebrew_title", "")
    if hebrew_title:
        ht_pos = _get_pos('Hebrew Title')
        if ht_pos:
            ht_cx = ht_pos[0] + ht_pos[2] / 2
            ht_y = ht_pos[1] - hebrew_title_size  # baseline offset
        else:
            ht_cx = front_center_x
            ht_y = content_top - content_h * 0.18
        _draw_centered_text(c, hebrew_title, ht_cx, ht_y,
                           hebrew_font, hebrew_title_size, hebrew_title_color, rtl=True,
                           letter_spacing=content.get("hebrew_title_letterspacing", 0))

    # Ornament below Hebrew title
    ornament_y = content_top - content_h * 0.28
    ornament_w = min(front_safe_w * 0.4, 2.2 * inch)
    _draw_ornament(c, ornament_style, front_center_x, ornament_y, ornament_w, accent_color)

    # English title below ornament
    title_text = content.get("title", "")
    title_lineheight = content.get("title_lineheight", 1.2)
    if title_text:
        et_pos = _get_pos('English Title')
        if et_pos:
            et_x = et_pos[0]
            et_y = et_pos[1] - title_size  # top of text area → first baseline
            et_w = et_pos[2]
        else:
            et_x = front_safe_l
            et_y = ornament_y - title_size * title_lineheight
            et_w = front_safe_w
        _draw_wrapped_text(c, title_text.upper(), et_x, et_y,
                          et_w, title_font, title_size,
                          title_color_field, "center",
                          leading=title_size * title_lineheight,
                          letter_spacing=content.get("title_letterspacing", 0))

    # Subtitle
    subtitle_text = content.get("subtitle", "")
    subtitle_lineheight = content.get("subtitle_lineheight", 1.5)
    if subtitle_text:
        sub_pos = _get_pos('Subtitle')
        if sub_pos:
            sub_x = sub_pos[0]
            sub_y = sub_pos[1] - subtitle_size
            sub_w = sub_pos[2]
        else:
            title_lines = max(1, len(title_text) // 25 + 1)
            sub_x = front_safe_l
            sub_y = ornament_y - title_size * title_lineheight - title_lines * title_size * title_lineheight - subtitle_size * 1.0
            sub_w = front_safe_w
        _draw_wrapped_text(c, subtitle_text, sub_x, sub_y,
                          sub_w, subtitle_font, subtitle_size,
                          subtitle_color, "center",
                          leading=subtitle_size * subtitle_lineheight,
                          letter_spacing=content.get("subtitle_letterspacing", 0))

    # Author at bottom
    author_text = content.get("author", "")
    if author_text:
        au_pos = _get_pos('Author')
        if au_pos:
            au_cx = au_pos[0] + au_pos[2] / 2
            au_y = au_pos[1] - author_size
        else:
            au_cx = front_center_x
            au_y = bottom_y + safety + author_size * 3.5
        # Small ornament above author (only when using default position)
        if not au_pos:
            author_orn_w = min(front_safe_w * 0.18, 0.9 * inch)
            _draw_ornament(c, ornament_style, front_center_x, au_y + author_size * 1.6,
                          author_orn_w, muted_color, 0.3)
        # Author in tracked uppercase
        author_ls = content.get("author_letterspacing", author_size * 0.15)
        _draw_centered_text(c, author_text.upper(), au_cx, au_y,
                           author_font, author_size, author_color,
                           letter_spacing=author_ls)

    # ─── SPINE ───────────────────────────────────────────────────
    spine_width_in = spread_data["spine_width"]

    if spine_width_in >= 0.35:  # Only render text if spine >= 0.35"
        # Auto-calculate optimal spine font sizes
        auto_title_size = _calc_spine_font_size(spine_width_in, "title")

        # Independent English/Hebrew sizes
        spine_eng_size = content.get("spine_size", 0)
        if spine_eng_size <= 0:
            spine_eng_size = auto_title_size

        spine_heb_size = content.get("spine_hebrew_size", 0)
        if spine_heb_size <= 0:
            spine_heb_size = auto_title_size
        spine_heb_size = spine_heb_size * 1.05  # Hebrew slightly larger

        # Independent colors
        spine_eng_color = spine_text_color
        spine_heb_color_hex = content.get("spine_hebrew_color", "")
        spine_heb_color = _parse_color(spine_heb_color_hex) if spine_heb_color_hex else spine_text_color

        # Independent opacities
        spine_eng_opacity = content.get("spine_opacity", 1.0)
        if spine_eng_opacity is None:
            spine_eng_opacity = 1.0
        spine_heb_opacity = content.get("spine_hebrew_opacity", 1.0)
        if spine_heb_opacity is None:
            spine_heb_opacity = 1.0

        # Position offsets (X = along spine, Y = across spine)
        spine_off_x = content.get("spine_offset_x", 0) or 0
        spine_off_y = content.get("spine_offset_y", 0) or 0
        eng_off_x = content.get("spine_eng_offset_x", 0) or 0
        eng_off_y = content.get("spine_eng_offset_y", 0) or 0
        heb_off_x = content.get("spine_heb_offset_x", 0) or 0
        heb_off_y = content.get("spine_heb_offset_y", 0) or 0

        # spine_off_x = along spine (vertical on page). Canvas Y is down, PDF Y is up → negate.
        # spine_off_y = across spine (horizontal on page). Same direction in both.
        spine_center_x = spine_x + spine_w / 2 + spine_off_y
        spine_center_y = bottom_y + trim_h / 2 - spine_off_x

        spine_text = content.get("spine_text", "")
        spine_hebrew = content.get("spine_hebrew", "")

        spine_lang_mode = content.get("spine_lang_mode", "auto") or "auto"
        if spine_lang_mode == "english_only":
            spine_hebrew = ""
        elif spine_lang_mode == "hebrew_only":
            spine_text = ""

        # Letter spacing (tracking) in points — applied as gap between glyphs
        spine_eng_ls = float(content.get("spine_letterspacing", 0) or 0)
        spine_heb_ls = float(content.get("spine_hebrew_letterspacing", 0) or 0)

        def _measure_tracked(text, font, size, ls):
            if not text:
                return 0
            w = sum(pdfmetrics.stringWidth(ch, font, size) for ch in text)
            return w + ls * max(0, len(text) - 1)

        def _draw_tracked(text, x, y, font, size, ls):
            cur = x
            for i, ch in enumerate(text):
                c.drawString(cur, y, ch)
                cur += pdfmetrics.stringWidth(ch, font, size)
                if i < len(text) - 1:
                    cur += ls

        c.saveState()
        c.translate(spine_center_x, spine_center_y)
        c.rotate(90)

        if spine_text and spine_hebrew:
            # Separator config
            sep_map = {'bullet': '\u2022', 'dash': '\u2014', 'dot': '\u00B7', 'pipe': '|',
                       'diamond': '\u25C6', 'star': '\u2726', 'fleur': '\u269B', 'none': ''}
            sep_char = sep_map.get(content.get('spine_separator', 'bullet'), '\u2022')
            gap_pt = content.get('spine_separator_gap', 10)
            if gap_pt is None:
                gap_pt = 10
            sep_size = content.get('spine_separator_size', spine_eng_size)
            if sep_size is None or sep_size <= 0:
                sep_size = spine_eng_size

            # Measure English (with tracking)
            c.setFont(spine_font, spine_eng_size)
            eng_tw = _measure_tracked(spine_text, spine_font, spine_eng_size, spine_eng_ls)

            # Measure separator at its own size (no tracking on a single glyph)
            if sep_char:
                sep_char_tw = pdfmetrics.stringWidth(sep_char, spine_font, sep_size)
                sep_tw = sep_char_tw + gap_pt * 2
            else:
                sep_tw = gap_pt  # just gap, no symbol

            # Measure Hebrew (with tracking, on the bidi-resolved visual string)
            hebrew_display = _bidi(spine_hebrew)
            c.setFont(spine_hebrew_font, spine_heb_size)
            heb_tw = _measure_tracked(hebrew_display, spine_hebrew_font, spine_heb_size, spine_heb_ls)

            total_tw = eng_tw + sep_tw + heb_tw
            start_x = -total_tw / 2

            # Draw English (with per-language offset)
            c.setFillColor(Color(spine_eng_color.red, spine_eng_color.green, spine_eng_color.blue, spine_eng_opacity))
            c.setFont(spine_font, spine_eng_size)
            _draw_tracked(spine_text, start_x + eng_off_x, _vcenter_baseline(spine_font, spine_eng_size, spine_text) - eng_off_y, spine_font, spine_eng_size, spine_eng_ls)

            # Separator (own size, no tracking)
            if sep_char:
                c.setFont(spine_font, sep_size)
                c.drawString(start_x + eng_tw + gap_pt, _vcenter_baseline(spine_font, sep_size, sep_char), sep_char)

            # Draw Hebrew (with per-language offset)
            c.setFillColor(Color(spine_heb_color.red, spine_heb_color.green, spine_heb_color.blue, spine_heb_opacity))
            c.setFont(spine_hebrew_font, spine_heb_size)
            _draw_tracked(hebrew_display, start_x + eng_tw + sep_tw + heb_off_x, _vcenter_baseline(spine_hebrew_font, spine_heb_size, hebrew_display) - heb_off_y, spine_hebrew_font, spine_heb_size, spine_heb_ls)

        elif spine_text:
            c.setFillColor(Color(spine_eng_color.red, spine_eng_color.green, spine_eng_color.blue, spine_eng_opacity))
            c.setFont(spine_font, spine_eng_size)
            tw = _measure_tracked(spine_text, spine_font, spine_eng_size, spine_eng_ls)
            _draw_tracked(spine_text, -tw / 2 + eng_off_x, _vcenter_baseline(spine_font, spine_eng_size, spine_text) - eng_off_y, spine_font, spine_eng_size, spine_eng_ls)

        elif spine_hebrew:
            hebrew_display = _bidi(spine_hebrew)
            c.setFillColor(Color(spine_heb_color.red, spine_heb_color.green, spine_heb_color.blue, spine_heb_opacity))
            c.setFont(spine_hebrew_font, spine_heb_size)
            tw = _measure_tracked(hebrew_display, spine_hebrew_font, spine_heb_size, spine_heb_ls)
            _draw_tracked(hebrew_display, -tw / 2 + heb_off_x, _vcenter_baseline(spine_hebrew_font, spine_heb_size, hebrew_display) - heb_off_y, spine_hebrew_font, spine_heb_size, spine_heb_ls)

        c.restoreState()


    # ─── BACK COVER ──────────────────────────────────────────────
    back_center_x = back_x + trim_w / 2
    back_safe_l = back_x + safety
    back_safe_w = trim_w - 2 * safety


    back_golden_y = top_y - safety - (trim_h - 2 * safety) / PHI

    back_title = content.get("back_title", "")
    back_title_size = content.get("back_title_size", 18)

    if back_title:
        bt_pos = _get_pos('Back Title')
        if bt_pos:
            bt_cx = bt_pos[0] + bt_pos[2] / 2
            bt_y = bt_pos[1] - back_title_size
        else:
            bt_cx = back_center_x
            bt_y = back_golden_y + back_title_size * 2
        _draw_centered_text(c, back_title, bt_cx, bt_y,
                           back_title_font, back_title_size, back_title_color,
                           letter_spacing=content.get("back_title_letterspacing", 0))
        if not bt_pos:
            _draw_ornament(c, ornament_style, back_center_x,
                          back_golden_y + back_title_size * 0.5,
                          min(back_safe_w * 0.3, 1.5 * inch), accent_color, 0.3)

    back_text = content.get("back_text", "")
    back_text_size = content.get("back_text_size", 10)

    back_text_lineheight = content.get("back_text_lineheight", 1.65)
    if back_text:
        btxt_pos = _get_pos('Back Text')
        if btxt_pos:
            btxt_x = btxt_pos[0]
            btxt_y = btxt_pos[1] - back_text_size
            btxt_w = btxt_pos[2]
        else:
            blurb_margin = safety * 0.4
            btxt_x = back_safe_l + blurb_margin
            btxt_y = back_golden_y - back_text_size * 0.5
            btxt_w = back_safe_w - 2 * blurb_margin
        _draw_wrapped_text(c, back_text, btxt_x, btxt_y,
                          btxt_w, back_text_font, back_text_size,
                          back_text_color, "center",
                          leading=back_text_size * back_text_lineheight,
                          letter_spacing=content.get("back_text_letterspacing", 0))

    # Hebrew verse on back
    back_hebrew = content.get("back_hebrew", "")
    if back_hebrew:
        back_hebrew_font = _resolve_font(content.get("back_hebrew_font", "FrankRuhlLibre"))
        back_hebrew_size = content.get("back_hebrew_size", 13)
        back_hebrew_lineheight = content.get("back_hebrew_lineheight", 1.8)

        bh_pos = _get_pos('Back Hebrew')
        if bh_pos:
            bh_x = bh_pos[0]
            bh_y = bh_pos[1] - back_hebrew_size
            bh_w = bh_pos[2]
        else:
            blurb_lines = (len(back_text.split('\n')) + len(back_text) // 50) if back_text else 0
            bh_y = back_golden_y - back_text_size * back_text_lineheight * max(blurb_lines, 1) - back_hebrew_size * 2
            bh_y = max(bh_y, bottom_y + safety + 100)
            bh_x = back_safe_l + safety * 0.4
            bh_w = back_safe_w - safety * 0.8

        _draw_wrapped_text(c, back_hebrew, bh_x, bh_y,
                          bh_w, back_hebrew_font, back_hebrew_size,
                          back_hebrew_color,
                          "center", leading=back_hebrew_size * back_hebrew_lineheight,
                          rtl=True,
                          letter_spacing=content.get("back_hebrew_letterspacing", 0))

    # ─── Barcode area ────────────────────────────────────────────
    if content.get("show_barcode_area", False):
        bc = spread_data["barcode"]
        bc_w = bc["width"] * inch
        bc_h = bc["height"] * inch
        bc_x = spine_x - bc["offset_from_spine"] * inch - bc_w
        bc_y = bottom_y + safety * 0.7

        c.setFillColor(white)
        c.setStrokeColor(Color(0.85, 0.85, 0.85))
        c.setLineWidth(0.5)
        c.roundRect(bc_x, bc_y, bc_w, bc_h, 3, fill=1, stroke=1)

        isbn = content.get("isbn", "")
        if isbn:
            c.setFillColor(black)
            c.setFont("Helvetica", 8)
            tw = pdfmetrics.stringWidth(isbn, "Helvetica", 8)
            c.drawString(bc_x + (bc_w - tw) / 2, bc_y + 6, isbn)
            # Simulated barcode lines
            c.setStrokeColor(black)
            import random
            random.seed(hash(isbn))
            x = bc_x + 15
            bar_end = bc_x + bc_w - 15
            bar_y_start = bc_y + 18
            bar_h = bc_h - 26
            while x < bar_end:
                w = random.choice([0.5, 1, 1.5, 0.7, 1.2])
                c.setLineWidth(w)
                c.line(x, bar_y_start, x, bar_y_start + bar_h)
                x += w + random.choice([0.5, 1, 1.5, 2])
        else:
            c.setFillColor(Color(0.6, 0.6, 0.6))
            c.setFont("Helvetica", 7)
            label = "BARCODE / ISBN"
            tw = pdfmetrics.stringWidth(label, "Helvetica", 7)
            c.drawString(bc_x + (bc_w - tw) / 2, bc_y + bc_h / 2 - 3, label)

    # ─── Freeform text elements (above form text) ────────────────
    if freeform_elements:
        above_text = sorted(
            (e for e in freeform_elements if e.get("type") == "text"),
            key=lambda e: e.get("zIndex", 0),
        )
        for el in above_text:
            _draw_freeform_element(c, el, spread_data)

    c.showPage()
    c.save()
    return output_path



def _parse_color(color_str):
    if not color_str:
        return black
    try:
        return HexColor(color_str)
    except (ValueError, AttributeError):
        return black


def get_ornament_options():
    """Return ornament choices for the UI."""
    return [{"id": k, "label": v} for k, v in ORNAMENTS.items()]
