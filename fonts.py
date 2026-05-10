"""
Font discovery and registration for the cover maker.
Reuses font patterns from the parent project's paginate.py.
"""

import os
import subprocess
from reportlab.lib.fonts import addMapping
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont

_HERE = os.path.dirname(os.path.abspath(__file__))
# Bundled font files live in `cover-generator/fonts/`. (Before the spinoff
# from the latext monorepo, FONTS_DIR pointed at the parent's fonts/ — that
# resolved to /home/zvi/fonts after the move and silently broke font lookup.)
FONTS_DIR = os.path.join(_HERE, "fonts")

# Suffixes to strip when identifying font families
_SUFFIXES = [
    "-BoldItalic", "-BoldOblique", "-Bold", "-Italic", "-Oblique",
    "-Regular", "-Light", "-Medium", "-SemiBold", "-ExtraBold",
    "BoldItalic", "BoldOblique", "Bold", "Italic", "Oblique",
    "Regular", "Light", "Medium", "SemiBold", "ExtraBold",
]

_registered_fonts = set()


def get_local_font_families():
    """Scan fonts/ directory and return sorted list of family names."""
    if not os.path.isdir(FONTS_DIR):
        return []
    families = set()
    for fname in os.listdir(FONTS_DIR):
        if not fname.lower().endswith((".ttf", ".otf")):
            continue
        base = os.path.splitext(fname)[0]
        for suffix in _SUFFIXES:
            if base.endswith(suffix):
                base = base[:-len(suffix)]
                break
        families.add(base)
    return sorted(families)


def get_system_fonts():
    """Query system fonts via fc-list."""
    try:
        result = subprocess.run(
            ["fc-list", "--format=%{family[0]}\\n"],
            capture_output=True, text=True, timeout=10
        )
        families = set()
        for line in result.stdout.strip().split("\n"):
            name = line.strip()
            if name:
                families.add(name)
        return sorted(families)
    except (subprocess.SubprocessError, FileNotFoundError):
        return []


def get_all_font_choices():
    """Return combined local + system font list with locals first."""
    local = get_local_font_families()
    system = get_system_fonts()
    # Deduplicate by normalized name (no spaces), local fonts first
    seen = set(local)
    seen_normalized = {f.replace(' ', '') for f in local}
    combined = list(local)
    for f in system:
        normalized = f.replace(' ', '')
        if f not in seen and normalized not in seen_normalized:
            combined.append(f)
            seen.add(f)
            seen_normalized.add(normalized)
    return combined


def _find_font_file(family_name, style="Regular"):
    """Find a .ttf/.otf file for the given family and style in fonts/ dir."""
    if not os.path.isdir(FONTS_DIR):
        return None
    # Try exact match patterns
    candidates = [
        f"{family_name}-{style}.ttf",
        f"{family_name}{style}.ttf",
        f"{family_name}-{style}.otf",
        f"{family_name}{style}.otf",
    ]
    if style == "Regular":
        candidates.extend([
            f"{family_name}.ttf",
            f"{family_name}.otf",
        ])
    for c in candidates:
        path = os.path.join(FONTS_DIR, c)
        if os.path.isfile(path):
            return path
    # Fallback only for Regular: find any file starting with family name
    if style == "Regular":
        for fname in os.listdir(FONTS_DIR):
            if fname.startswith(family_name) and fname.lower().endswith((".ttf", ".otf")):
                return os.path.join(FONTS_DIR, fname)
    return None


_WEIGHT_STYLES = [
    ("Thin", 100),
    ("ExtraLight", 200),
    ("Light", 300),
    ("Regular", 400),
    ("Medium", 500),
    ("SemiBold", 600),
    ("Bold", 700),
    ("ExtraBold", 800),
    ("Black", 900),
]


def get_font_family_info(family_name):
    """Return metadata for a local font family: display name, available styles, CSS."""
    import re
    # Derive display name by inserting spaces before capitals: "EBGaramond" → "EB Garamond"
    display = re.sub(r'(?<=[a-z])(?=[A-Z])', ' ', family_name)
    display = re.sub(r'(?<=[A-Z])(?=[A-Z][a-z])', ' ', display)

    # Detect all available weights
    available_weights = []
    for style_name, weight_num in _WEIGHT_STYLES:
        if _find_font_file(family_name, style_name) is not None:
            available_weights.append(weight_num)

    has_regular = 400 in available_weights
    has_bold = 700 in available_weights
    has_italic = _find_font_file(family_name, "Italic") is not None
    has_bold_italic = _find_font_file(family_name, "BoldItalic") is not None

    # Build @font-face CSS rules
    css_rules = []

    # Generate rules for each available weight
    for style_name, weight_num in _WEIGHT_STYLES:
        font_file = _find_font_file(family_name, style_name)
        if not font_file:
            continue
        fname = os.path.basename(font_file)
        if weight_num == 400 and len(available_weights) == 1:
            # Single-weight font: use weight range so browser matches any requested weight
            css_rules.append(
                f"@font-face {{ font-family: '{display}'; font-weight: 1 999; "
                f"font-display: swap; src: url('/fonts/{fname}') format('truetype'); }}"
            )
        else:
            css_rules.append(
                f"@font-face {{ font-family: '{display}'; font-weight: {weight_num}; "
                f"font-display: swap; src: url('/fonts/{fname}') format('truetype'); }}"
            )

    # Italic variants
    if has_italic:
        fname = os.path.basename(_find_font_file(family_name, "Italic"))
        css_rules.append(
            f"@font-face {{ font-family: '{display}'; font-weight: 400; font-style: italic; "
            f"font-display: swap; src: url('/fonts/{fname}') format('truetype'); }}"
        )
    if has_bold_italic:
        fname = os.path.basename(_find_font_file(family_name, "BoldItalic"))
        css_rules.append(
            f"@font-face {{ font-family: '{display}'; font-weight: 700; font-style: italic; "
            f"font-display: swap; src: url('/fonts/{fname}') format('truetype'); }}"
        )

    return {
        "id": family_name,
        "display_name": display,
        "has_regular": has_regular,
        "has_bold": has_bold,
        "has_italic": has_italic,
        "has_bold_italic": has_bold_italic,
        "available_weights": available_weights,
        "css_family": f'"{display}", serif',
        "css_rules": css_rules,
    }


def get_local_font_info():
    """Return font info for all local font families."""
    return [get_font_family_info(f) for f in get_local_font_families()]


def register_font_for_reportlab(family_name):
    """Register a local font family with ReportLab. Returns the registered name or None."""
    if family_name in _registered_fonts:
        return family_name

    regular = _find_font_file(family_name, "Regular")
    if not regular:
        return None

    try:
        pdfmetrics.registerFont(TTFont(family_name, regular))
        _registered_fonts.add(family_name)

        # Try to register bold/italic variants
        bold = _find_font_file(family_name, "Bold")
        italic = _find_font_file(family_name, "Italic")
        bold_italic = _find_font_file(family_name, "BoldItalic")

        if bold:
            bold_name = f"{family_name}-Bold"
            pdfmetrics.registerFont(TTFont(bold_name, bold))
            _registered_fonts.add(bold_name)

        if italic:
            italic_name = f"{family_name}-Italic"
            pdfmetrics.registerFont(TTFont(italic_name, italic))
            _registered_fonts.add(italic_name)

        if bold_italic:
            bi_name = f"{family_name}-BoldItalic"
            pdfmetrics.registerFont(TTFont(bi_name, bold_italic))
            _registered_fonts.add(bi_name)

        addMapping(family_name, 0, 0, family_name)
        if bold:
            addMapping(family_name, 1, 0, f"{family_name}-Bold")
        if italic:
            addMapping(family_name, 0, 1, f"{family_name}-Italic")
        if bold_italic:
            addMapping(family_name, 1, 1, f"{family_name}-BoldItalic")

        return family_name
    except Exception as e:
        print(f"Warning: Could not register font {family_name}: {e}")
        return None


# Default fonts for the cover maker
DEFAULT_FONTS = {
    "hebrew": "FrankRuhlLibre",
    "title": "EBGaramond",
    "subtitle": "EBGaramond",
    "author": "EBGaramond",
    "spine": "EBGaramond",
    "spine_hebrew": "FrankRuhlLibre",
    "back_title": "EBGaramond",
    "back_text": "EBGaramond",
    "back_hebrew": "FrankRuhlLibre",
}
