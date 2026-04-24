"""
Cover spread geometry calculator for Lulu print-on-demand.
All dimensions in inches unless noted.
"""

import os
import sys

# Import trim sizes from parent project
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
try:
    from paginate import LULU_TRIM_SIZES, BLEED_IN
except ImportError:
    BLEED_IN = 0.125
    LULU_TRIM_SIZES = {
        "Pocket Book (4.25x6.875)":       (4.25, 6.875),
        "Digest (5.5x8.5)":               (5.5, 8.5),
        "A5 (5.83x8.27)":                 (5.83, 8.27),
        "US Trade (6x9)":                 (6.0, 9.0),
        "Royal (6.14x9.21)":              (6.14, 9.21),
        "Comic Book (6.63x10.25)":        (6.63, 10.25),
        "Executive (7x10)":               (7.0, 10.0),
        "Small Square (7.5x7.5)":         (7.5, 7.5),
        "Crown Quarto (7.44x9.68)":       (7.44, 9.68),
        "A4 (8.27x11.69)":               (8.27, 11.69),
        "US Letter (8.5x11)":             (8.5, 11.0),
        "Square (8.5x8.5)":              (8.5, 8.5),
        "Small Landscape (9x7)":          (9.0, 7.0),
        "A4 Landscape (11.69x8.27)":      (11.69, 8.27),
        "US Letter Landscape (11x8.5)":   (11.0, 8.5),
    }

# Paper thickness per page (inches)
PAPER_TYPES = {
    "bw_standard": {
        "thickness": 0.00243,
        "label": "B&W Standard (White)",
    },
    "bw_cream": {
        "thickness": 0.00285,
        "label": "B&W Standard (Cream)",
    },
    "color_standard": {
        "thickness": 0.00256,
        "label": "Color Standard",
    },
    "color_premium": {
        "thickness": 0.00280,
        "label": "Color Premium",
    },
}

BLEED = BLEED_IN  # 0.125"
SAFETY_MARGIN = 0.625  # from wrap/trim edge
BARCODE_WIDTH = 3.622   # inches
BARCODE_HEIGHT = 1.26   # inches
BARCODE_OFFSET = 0.625  # from spine edge on back cover

BINDING_TYPES = {
    "paperback": {"label": "Perfect Bound (Paperback)", "min_pages": 24},
    "hardcover": {
        "label": "Case Wrap (Hardcover)",
        "min_pages": 24,
        "wrap": 0.625,            # fold area around board edges
        "board_thickness": 0.12,  # added to spine for rigid boards
        "overhang_w": 0.25,       # board extends past pages (fore-edge)
        "overhang_h": 0.50,       # board extends past pages (top + bottom)
    },
}


def calculate_spine_width(page_count: int, paper_type: str = "bw_standard") -> float:
    """Return spine width in inches."""
    thickness = PAPER_TYPES.get(paper_type, PAPER_TYPES["bw_standard"])["thickness"]
    return round(page_count * thickness, 4)


def calculate_spread(trim_name: str, page_count: int,
                     paper_type: str = "bw_standard",
                     binding: str = "paperback",
                     spine_override: float = None) -> dict:
    """Return complete cover spread geometry as a dict."""
    trim_w, trim_h = LULU_TRIM_SIZES[trim_name]
    spine = spine_override if spine_override else calculate_spine_width(page_count, paper_type)

    is_hardcover = binding == "hardcover"
    hc = BINDING_TYPES["hardcover"]
    wrap = hc["wrap"] if is_hardcover else 0

    if is_hardcover:
        # Hardcover spine includes board thickness
        if not spine_override:
            spine = round(spine + hc["board_thickness"], 4)

        # Board (cover) is larger than page trim — board overhangs pages
        # on fore-edge, top, and bottom. The spread is built around boards.
        board_w = trim_w + hc["overhang_w"]
        board_h = trim_h + hc["overhang_h"]

        # Hardcover spread: wrap folds around board edges, no separate bleed
        # Layout: [wrap][board(back)][spine][board(front)][wrap]
        spread_width = 2 * board_w + spine + 2 * wrap
        spread_height = board_h + 2 * wrap
        bleed = 0  # no bleed for hardcover; wrap replaces it

        # For zone calculations, the "trim" is the board area
        zone_w = board_w
        zone_h = board_h
    else:
        # Paperback: bleed extends beyond trim, gets cut off
        spread_width = 2 * trim_w + spine + 2 * BLEED
        spread_height = trim_h + 2 * BLEED
        bleed = BLEED
        zone_w = trim_w
        zone_h = trim_h

    # Zone x-coordinates from left edge
    # Layout: [bleed/wrap] [back board] [spine] [front board] [bleed/wrap]
    # Wrap (hardcover) or bleed (paperback) is at the outer edges only,
    # NOT between board and spine.
    back_x = bleed + wrap
    spine_x = back_x + zone_w
    front_x = spine_x + spine
    right_edge = front_x + zone_w

    # Zone y-coordinates from top/bottom edge
    bottom_trim_y = bleed + wrap
    top_trim_y = bottom_trim_y + zone_h

    return {
        "spread_width": round(spread_width, 4),
        "spread_height": round(spread_height, 4),
        "trim_width": zone_w,
        "trim_height": zone_h,
        "page_trim_width": trim_w,
        "page_trim_height": trim_h,
        "spine_width": round(spine, 4),
        "bleed": bleed,
        "wrap": wrap,
        "binding": binding,
        "page_count": page_count,
        "paper_type": paper_type,
        "paper_label": PAPER_TYPES.get(paper_type, {}).get("label", paper_type),
        # Zone boundaries (x from left, y from bottom)
        "back_cover_x": round(back_x, 4),
        "back_cover_w": zone_w,
        "spine_x": round(spine_x, 4),
        "front_cover_x": round(front_x, 4),
        "front_cover_w": zone_w,
        "right_edge_x": round(right_edge, 4),
        "bottom_trim_y": round(bottom_trim_y, 4),
        "top_trim_y": round(top_trim_y, 4),
        # Safety zones (inset from trim edges)
        "safety_margin": SAFETY_MARGIN,
        # Barcode area (on back cover, near bottom-right)
        "barcode": {
            "width": BARCODE_WIDTH,
            "height": BARCODE_HEIGHT,
            "offset_from_spine": BARCODE_OFFSET,
        },
        # Points (72 pt/in for ReportLab)
        "spread_width_pt": round(spread_width * 72, 2),
        "spread_height_pt": round(spread_height * 72, 2),
    }


def get_trim_size_options():
    """Return list of trim size options for the UI."""
    return [
        {"name": name, "width": w, "height": h}
        for name, (w, h) in LULU_TRIM_SIZES.items()
    ]


def get_paper_type_options():
    """Return list of paper type options for the UI."""
    return [
        {"id": key, "label": info["label"], "thickness": info["thickness"]}
        for key, info in PAPER_TYPES.items()
    ]
