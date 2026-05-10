/**
 * Element data model for freeform canvas items.
 * Every visual item on the canvas is an element object with position, size, rotation, etc.
 */

let _elementCounter = 0;

function _nextId() {
    return 'el-' + (++_elementCounter) + '-' + Math.random().toString(36).slice(2, 8);
}

const ELEMENT_DEFAULTS = {
    id: '',
    type: 'text',
    name: 'Element',
    x: 0,
    y: 0,
    width: 1,
    height: 1,
    rotation: 0,
    opacity: 1,
    locked: false,
    visible: true,
    zIndex: 0,
};

const TEXT_DEFAULTS = {
    text: '',
    fontFamily: '"EB Garamond", Georgia, serif',
    fontSize: 12,
    fontWeight: 400,
    color: '#ffffff',
    align: 'center',
    rtl: false,
    letterSpacing: 0,
    lineHeight: 1.3,
    uppercase: false,
};

const IMAGE_DEFAULTS = {
    src: '',
    filename: '',
    fit: 'cover',
    brightness: 100,    // 0-200, default 100 (no change)
    contrast: 100,      // 0-200, default 100
    saturate: 100,      // 0-200, default 100
    blackPoint: 0,      // 0-100, maps to a levels adjustment
    shadows: 0,         // -100 to 100
    extendEdges: false, // if true: stretch the image's edge pixels to fill the full spread width/height outside the element bounds (wrap-extend effect)
};

const SHAPE_DEFAULTS = {
    shapeType: 'rect',
    fillColor: '#ffffff',
    strokeColor: 'transparent',
    strokeWidth: 0,
    cornerRadius: 0,
};

const FADE_DEFAULTS = {
    fadeMode: 'bottom-up',  // 'bottom-up', 'band', 'radial-oval'
    fadeColor: '#ffffff',
    fadeSpread: 50,         // 0-100, how far the gradient extends
    fadeStart: 0,           // 0-100, solid color portion before gradient begins
    fadeDensity: 80,        // 0-100, peak alpha of the gradient core
    fadeTarget: 'front',    // 'front', 'back', 'spine', 'wrap', 'wrap_no_spine'
    fadeScaleX: 100,        // 0-200, X scale of oval (100 = normal)
    fadeScaleY: 100,        // 0-200, Y scale of oval (100 = normal)
};

function createTextElement(props = {}) {
    return {
        ...ELEMENT_DEFAULTS,
        ...TEXT_DEFAULTS,
        type: 'text',
        id: _nextId(),
        name: props.name || 'Text',
        ...props,
    };
}

function createImageElement(props = {}) {
    return {
        ...ELEMENT_DEFAULTS,
        ...IMAGE_DEFAULTS,
        type: 'image',
        id: _nextId(),
        name: props.name || 'Image',
        ...props,
    };
}

function createShapeElement(props = {}) {
    return {
        ...ELEMENT_DEFAULTS,
        ...SHAPE_DEFAULTS,
        type: 'shape',
        id: _nextId(),
        name: props.name || 'Shape',
        ...props,
    };
}

function createFadeElement(props = {}) {
    return {
        ...ELEMENT_DEFAULTS,
        ...FADE_DEFAULTS,
        type: 'fade',
        id: _nextId(),
        name: props.name || 'Fade',
        ...props,
    };
}

function createElement(type, props = {}) {
    switch (type) {
        case 'text': return createTextElement(props);
        case 'image': return createImageElement(props);
        case 'shape': return createShapeElement(props);
        case 'fade': return createFadeElement(props);
        default: return { ...ELEMENT_DEFAULTS, type, id: _nextId(), ...props };
    }
}

/**
 * Build default elements from the current spread geometry and content form values.
 * This bridges the form-based content into positioned element objects,
 * mirroring the hardcoded positioning math from CoverCanvas.draw().
 */
function buildDefaultElements(spread, content) {
    if (!spread) return [];
    const elements = [];
    const s = spread;
    let z = 0;

    const bleed = s.bleed;
    const wrap = s.wrap || 0;
    const trimW = s.trim_width;
    const trimH = s.trim_height;
    const spineW = s.spine_width;
    const safety = s.safety_margin;

    const backX = s.back_cover_x;
    const spineX = s.spine_x;
    const frontX = s.front_cover_x;
    const topTrim = bleed + wrap;

    const textColor = content.text_color || '#d4af37';
    const accentColor = content.accent_color || textColor;

    // Per-field colors (from inline color pickers)
    const hebrewTitleColor = content.hebrew_title_color || accentColor;
    const titleColor = content.title_color || textColor;
    const subtitleColor = content.subtitle_color || textColor;
    const authorColor = content.author_color || textColor;
    const backTitleColor = content.back_title_color || textColor;
    const backTextColor = content.back_text_color || textColor;
    const backHebrewColor = content.back_hebrew_color || accentColor;

    // Per-field fonts (CSS font-family strings from font selectors)
    const hebrewFont = content.hebrew_title_font || '"Frank Ruhl Libre", serif';
    const titleFont = content.title_font || '"EB Garamond", Georgia, serif';
    const subtitleFont = content.subtitle_font || '"EB Garamond", Georgia, serif';
    const authorFont = content.author_font || '"EB Garamond", Georgia, serif';
    const backTitleFont = content.back_title_font || '"EB Garamond", Georgia, serif';
    const backTextFont = content.back_text_font || '"EB Garamond", Georgia, serif';
    const backHebrewFont = content.back_hebrew_font || '"Frank Ruhl Libre", serif';

    const frontCX = frontX + trimW / 2;
    const frontSafeL = frontX + safety;
    const frontSafeW = trimW - 2 * safety;
    const contentH = trimH - 2 * safety;
    const contentTop = topTrim + safety;

    // Hebrew title
    const hebrewTitle = content.hebrew_title || '';
    if (hebrewTitle) {
        const htY = contentTop + contentH * 0.18;
        const hSize = (content.hebrew_title_size || 52) / 72;
        elements.push(createTextElement({
            name: 'Hebrew Title', _layout: true,
            text: hebrewTitle,
            x: frontCX - frontSafeW / 2,
            y: htY - hSize / 2,
            width: frontSafeW,
            height: hSize * 1.5,
            fontFamily: hebrewFont,
            fontSize: content.hebrew_title_size || 52,
            fontWeight: 700,
            color: hebrewTitleColor,
            align: 'center',
            rtl: true,
            letterSpacing: content.hebrew_title_letterspacing || 0,
            lineHeight: content.hebrew_title_lineheight || 1.3,
            opacity: content.hebrew_title_opacity != null ? content.hebrew_title_opacity : 1,
            zIndex: z++,
        }));
    }

    // English title
    const titleText = content.title || '';
    if (titleText) {
        const ornY = contentTop + contentH * 0.28;
        const titleSize = (content.title_size || 36) / 72;
        elements.push(createTextElement({
            name: 'English Title', _layout: true,
            text: titleText,
            x: frontCX - frontSafeW / 2,
            y: ornY + titleSize * 0.5,
            width: frontSafeW,
            height: titleSize * 3,
            fontFamily: titleFont,
            fontSize: content.title_size || 36,
            fontWeight: 600,
            color: titleColor,
            align: 'center',
            uppercase: true,
            letterSpacing: content.title_letterspacing || 0,
            lineHeight: content.title_lineheight || 1.2,
            opacity: content.title_opacity != null ? content.title_opacity : 1,
            zIndex: z++,
        }));
    }

    // Subtitle
    const subText = content.subtitle || '';
    if (subText) {
        const ornY = contentTop + contentH * 0.28;
        const titleSizePt = content.title_size || 36;
        const tLines = titleText ? Math.ceil(titleText.length / 22) : 0;
        const subSizePt = content.subtitle_size || 16;
        const subSize = subSizePt / 72;
        const subY = ornY + (titleSizePt / 72) * 0.5 + tLines * (titleSizePt / 72) * 1.2 + subSize * 1.2;
        elements.push(createTextElement({
            name: 'Subtitle', _layout: true,
            text: subText,
            x: frontCX - frontSafeW / 2,
            y: subY,
            width: frontSafeW,
            height: subSize * 3,
            fontFamily: subtitleFont,
            fontSize: subSizePt,
            fontWeight: 400,
            color: subtitleColor,
            align: 'center',
            letterSpacing: content.subtitle_letterspacing || 0,
            lineHeight: content.subtitle_lineheight || 1.5,
            opacity: content.subtitle_opacity != null ? content.subtitle_opacity : 1,
            zIndex: z++,
        }));
    }

    // Author
    const authorText = content.author || '';
    if (authorText) {
        const bottomTrim = topTrim + trimH;
        const authorSizePt = content.author_size || 13;
        const authorSize = authorSizePt / 72;
        const authorY = bottomTrim - safety - authorSize * 2;
        elements.push(createTextElement({
            name: 'Author', _layout: true,
            text: authorText,
            x: frontCX - frontSafeW / 2,
            y: authorY,
            width: frontSafeW,
            height: authorSize * 2,
            fontFamily: authorFont,
            fontSize: authorSizePt,
            fontWeight: 500,
            color: authorColor,
            align: 'center',
            uppercase: true,
            letterSpacing: content.author_letterspacing != null ? content.author_letterspacing : 3,
            lineHeight: content.author_lineheight || 1.3,
            opacity: content.author_opacity != null ? content.author_opacity : 1,
            zIndex: z++,
        }));
    }

    // Back cover title
    const backTitle = content.back_title || '';
    if (backTitle) {
        const backCX = backX + trimW / 2;
        const backSafeW = trimW - 2 * safety;
        const PHI = 1.618033988749895;
        const backGoldenY = topTrim + safety + (trimH - 2 * safety) / PHI;
        const btSizePt = content.back_title_size || 18;
        const btSize = btSizePt / 72;
        elements.push(createTextElement({
            name: 'Back Title', _layout: true,
            text: backTitle,
            x: backCX - backSafeW / 2,
            y: backGoldenY - btSize * 2,
            width: backSafeW,
            height: btSize * 2,
            fontFamily: backTitleFont,
            fontSize: btSizePt,
            fontWeight: 600,
            color: backTitleColor,
            align: 'center',
            letterSpacing: content.back_title_letterspacing || 0,
            lineHeight: content.back_title_lineheight || 1.3,
            opacity: content.back_title_opacity != null ? content.back_title_opacity : 1,
            zIndex: z++,
        }));
    }

    // Back cover text
    const backText = content.back_text || '';
    if (backText) {
        const backCX = backX + trimW / 2;
        const backSafeW = trimW - 2 * safety;
        const PHI = 1.618033988749895;
        const backGoldenY = topTrim + safety + (trimH - 2 * safety) / PHI;
        const bTextSizePt = content.back_text_size || 10;
        const bTextSize = bTextSizePt / 72;
        elements.push(createTextElement({
            name: 'Back Text', _layout: true,
            text: backText,
            x: backCX - (backSafeW - safety * 0.8) / 2,
            y: backGoldenY + bTextSize * 0.5,
            width: backSafeW - safety * 0.8,
            height: bTextSize * 12,
            fontFamily: backTextFont,
            fontSize: bTextSizePt,
            fontWeight: 400,
            color: backTextColor,
            align: 'center',
            letterSpacing: content.back_text_letterspacing || 0,
            lineHeight: content.back_text_lineheight || 1.65,
            opacity: content.back_text_opacity != null ? content.back_text_opacity : 1,
            zIndex: z++,
        }));
    }

    // Back Hebrew verse
    const backHebrew = content.back_hebrew || '';
    if (backHebrew) {
        const backCX = backX + trimW / 2;
        const backSafeW = trimW - 2 * safety;
        const PHI = 1.618033988749895;
        const backGoldenY = topTrim + safety + (trimH - 2 * safety) / PHI;
        const bTextSizePt = content.back_text_size || 10;
        const bTextSize = bTextSizePt / 72;
        const bhSizePt = content.back_hebrew_size || 13;
        const bhSize = bhSizePt / 72;
        const blurbLines = backText ? (backText.split('\n').length + Math.ceil(backText.length / 50)) : 0;
        const bottomTrim = topTrim + trimH;
        let bhY = backGoldenY + bTextSize * 1.65 * Math.max(blurbLines, 1) + bhSize * 2;
        bhY = Math.min(bhY, bottomTrim - safety - 1.5);

        elements.push(createTextElement({
            name: 'Back Hebrew', _layout: true,
            text: backHebrew,
            x: backCX - (backSafeW - safety * 0.8) / 2,
            y: bhY,
            width: backSafeW - safety * 0.8,
            height: bhSize * 4,
            fontFamily: backHebrewFont,
            fontSize: bhSizePt,
            fontWeight: 400,
            color: backHebrewColor,
            align: 'center',
            rtl: true,
            letterSpacing: content.back_hebrew_letterspacing || 0,
            lineHeight: content.back_hebrew_lineheight || 1.8,
            opacity: content.back_hebrew_opacity != null ? content.back_hebrew_opacity : 1,
            zIndex: z++,
        }));
    }

    return elements;
}
