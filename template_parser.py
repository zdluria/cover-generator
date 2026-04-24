"""
Lulu Cover Template Parser
==========================
Extracts book specs from a Lulu cover template PDF by parsing the
text labels embedded in the template guide.

Expected text format (from Lulu's template generator):
    BOOK TRIM SIZE
    5.75" x 9" (146.05mm x 228.6mm)
    SPINE AREA
    Page count: 287
    Spine width: 0.938" (23.83mm)
    TOTAL DOCUMENT SIZE (with wrap)
    13.688" x 10.25" (347.67mm x 260.35mm)
    WRAP AREA (from wrap edge)
    0.625" (15.87mm)
"""

import re

from cover_config import LULU_TRIM_SIZES, PAPER_TYPES, BLEED


def parse_lulu_template(pdf_path):
    """Parse a Lulu cover template PDF and return extracted specs.

    Returns a dict with trim_name, trim_width, trim_height, page_count,
    spine_width, binding, wrap, paper_type, etc.  Returns None on failure.
    """
    import fitz

    doc = fitz.open(pdf_path)
    text = doc.load_page(0).get_text()
    doc.close()

    if not text.strip():
        return None

    result = {}

    # Normalize curly/smart quotes to straight quotes
    text = text.replace("\u201c", '"').replace("\u201d", '"')
    text = text.replace("\u2018", "'").replace("\u2019", "'")

    # Page count
    m = re.search(r'Page count:\s*(\d+)', text)
    if m:
        result["page_count"] = int(m.group(1))

    # Spine width
    m = re.search(r'Spine width:\s*([\d.]+)"', text)
    if m:
        result["spine_width"] = float(m.group(1))

    # Wrap area (present = hardcover)
    m = re.search(r'WRAP AREA.*?\n\s*([\d.]+)"', text)
    if m:
        result["wrap"] = float(m.group(1))
        result["binding"] = "hardcover"
    else:
        result["wrap"] = 0
        result["binding"] = "paperback"

    # Total document size
    m = re.search(
        r'TOTAL DOCUMENT SIZE.*?\n\s*([\d.]+)"\s*[×x]\s*([\d.]+)"', text)
    if m:
        result["total_width"] = float(m.group(1))
        result["total_height"] = float(m.group(2))

    # Book trim size (Lulu states this WITH bleed included)
    m = re.search(
        r'BOOK TRIM SIZE\s*\n\s*([\d.]+)"\s*[×x]\s*([\d.]+)"', text)
    if m:
        stated_w = float(m.group(1))
        stated_h = float(m.group(2))
        result["stated_trim_width"] = stated_w
        result["stated_trim_height"] = stated_h

        # Derive actual trim by subtracting bleed (0.125" each side)
        actual_w = round(stated_w - 2 * BLEED, 4)
        actual_h = round(stated_h - 2 * BLEED, 4)
        result["trim_width"] = actual_w
        result["trim_height"] = actual_h
    elif "total_width" in result and "spine_width" in result:
        # Fall back: derive from total size
        wrap = result.get("wrap", 0)
        spine = result["spine_width"]
        tw = result["total_width"]
        th = result["total_height"]
        actual_w = round((tw - spine - 2 * wrap) / 2, 4)
        actual_h = round(th - 2 * wrap, 4)
        result["trim_width"] = actual_w
        result["trim_height"] = actual_h

    # Derive actual page trim from total document size.
    # Lulu's "BOOK TRIM SIZE" for hardcover is the cover/board size, which
    # includes overhang past the pages — not the page trim we need.
    # The total document formula is:
    #   total_w = 2 * stated_trim_w + spine + 2 * wrap
    #   total_h = stated_trim_h + 2 * wrap
    # We need to find which LULU_TRIM_SIZES entry produces the stated
    # dimensions for the given binding.
    if "stated_trim_width" in result:
        sw = result["stated_trim_width"]
        sh = result["stated_trim_height"]
        # For each known trim size, compute what Lulu's stated trim would be
        # and pick the closest match
        match = _match_lulu_stated(sw, sh, result["binding"])
        if match:
            result["trim_name"] = match
            mw, mh = LULU_TRIM_SIZES[match]
            result["trim_width"] = mw
            result["trim_height"] = mh
        else:
            result["trim_name"] = None
            result["trim_width"] = sw
            result["trim_height"] = sh
    elif "trim_width" in result:
        result["trim_name"] = _match_trim_size(
            result["trim_width"], result["trim_height"])

    # Infer paper type from spine width and page count
    if "spine_width" in result and "page_count" in result:
        pt, confident = _infer_paper_type(
            result["spine_width"], result["page_count"],
            result["binding"])
        result["paper_type"] = pt
        result["paper_type_confident"] = confident

    # Validate: need at least page count + spine to be useful
    if "page_count" not in result or "spine_width" not in result:
        return None

    return result


def _match_lulu_stated(stated_w, stated_h, binding):
    """Match Lulu's stated cover/board dimensions to a known trim size.

    For hardcover, Lulu's stated "BOOK TRIM SIZE" is the board/cover size.
    The board overhangs the pages, so stated = trim + overhang on each side.
    We don't know the exact overhang, so we try each known trim size and
    see which one produces stated dimensions closest to what Lulu reports.
    """
    from cover_config import BINDING_TYPES

    is_hardcover = binding == "hardcover"
    best_name = None
    best_dist = float("inf")

    for name, (tw, th) in LULU_TRIM_SIZES.items():
        if is_hardcover:
            # Hardcover: Lulu states board size. Board = trim + overhang.
            # Overhang varies but is typically 0.125" on each open side.
            # Width overhang: 0.125" per side = 0.25" total
            # Height overhang: 0.25" per side = 0.50" total
            # But we don't know exact overhang, so try common values.
            # The stated_w and stated_h should satisfy:
            #   total_w = 2*stated_w + spine + 2*wrap
            # We'll just match by (stated_w - tw, stated_h - th) proximity
            # where the differences should be a plausible overhang pair.
            dw = stated_w - tw
            dh = stated_h - th
            # Overhang should be positive and < 0.5" per side
            if dw < 0 or dh < 0 or dw > 0.5 or dh > 1.0:
                continue
            dist = (dw ** 2 + dh ** 2) ** 0.5
        else:
            # Paperback: stated = trim + 2*bleed
            expected_w = tw + 2 * BLEED
            expected_h = th + 2 * BLEED
            dist = ((expected_w - stated_w) ** 2 +
                    (expected_h - stated_h) ** 2) ** 0.5

        if dist < best_dist:
            best_dist = dist
            best_name = name

    return best_name if best_dist < 0.6 else None


def _match_trim_size(trim_w, trim_h):
    """Find the closest LULU_TRIM_SIZES entry. Returns the key or None."""
    best_name = None
    best_dist = float("inf")
    for name, (w, h) in LULU_TRIM_SIZES.items():
        dist = ((w - trim_w) ** 2 + (h - trim_h) ** 2) ** 0.5
        if dist < best_dist:
            best_dist = dist
            best_name = name
    # Only accept if reasonably close
    if best_dist < 0.3:
        return best_name
    return None


def _infer_paper_type(spine_width, page_count, binding):
    """Guess paper type from spine width / page count.

    Returns (paper_type_key, confident: bool).
    """
    if page_count <= 0:
        return "bw_standard", False

    # Hardcover spine includes board thickness — subtract it before inferring
    effective_spine = spine_width
    if binding == "hardcover":
        from cover_config import BINDING_TYPES
        effective_spine -= BINDING_TYPES["hardcover"].get("board_thickness", 0.12)
        effective_spine = max(0, effective_spine)

    thickness_per_page = effective_spine / page_count

    best_key = "bw_standard"
    best_diff = float("inf")
    for key, info in PAPER_TYPES.items():
        diff = abs(info["thickness"] - thickness_per_page)
        if diff < best_diff:
            best_diff = diff
            best_key = key

    # Confident if within 15% of best match
    best_thickness = PAPER_TYPES[best_key]["thickness"]
    confident = best_diff / best_thickness < 0.15 if best_thickness else False

    return best_key, confident
