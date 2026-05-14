/**
 * InteractionManager — handles mouse/keyboard interaction on the canvas.
 * Provides hit testing, selection UI, dragging, resizing, rotation,
 * multi-select with marquee, slot image pan/zoom, and font-scale-on-resize.
 */

class InteractionManager {
    constructor(canvasEl, options) {
        this.canvas = canvasEl;
        this.opts = options;
        // { getElements, getSpread, getDpi, getZoom, onChange, onSelect,
        //   hitTestSlot, onSlotPan, onSlotZoom, getSlotBounds }

        this.selectedElements = [];
        this.selectedSlot = null;  // currently selected slot image name
        this._dragState = null;
        this._hoveredHandle = null;
        this._activeSnaps = null;
        this._marqueeRect = null;  // {x1,y1,x2,y2} in inches

        this.HANDLE_SIZE = 8;
        this.ROTATION_OFFSET = 20;
        this.locked = false;  // when true, mouse/wheel interactions are inert so the
                              // user can scroll the preview without nudging images

        this._bindEvents();
    }

    // Backward-compat getters/setters
    get selectedElement() { return this.selectedElements[0] || null; }
    set selectedElement(v) { this.selectedElements = v ? [v] : []; }

    // ─── Coordinate Conversion ──────────────────────────────────

    screenToInches(clientX, clientY) {
        const rect = this.canvas.getBoundingClientRect();
        const scale = this.opts.getDpi() * this.opts.getZoom();
        return { x: (clientX - rect.left) / scale, y: (clientY - rect.top) / scale };
    }

    inchesToScreen(ix, iy) {
        const scale = this.opts.getDpi() * this.opts.getZoom();
        return { x: ix * scale, y: iy * scale };
    }

    // ─── Hit Testing ────────────────────────────────────────────

    hitTest(ix, iy, skipElement) {
        const elements = this.opts.getElements();
        const sorted = [...elements].sort((a, b) => b.zIndex - a.zIndex);
        for (const el of sorted) {
            if (!el.visible || el.locked) continue;
            if (el === skipElement) continue;
            if (this._pointInElement(ix, iy, el)) return el;
        }
        return null;
    }

    /**
     * Return all elements at a point, sorted by zIndex descending.
     */
    hitTestAll(ix, iy) {
        const elements = this.opts.getElements();
        const sorted = [...elements].sort((a, b) => b.zIndex - a.zIndex);
        return sorted.filter(el => el.visible && !el.locked && this._pointInElement(ix, iy, el));
    }

    _pointInElement(px, py, el) {
        const cx = el.x + el.width / 2;
        const cy = el.y + el.height / 2;
        let tx = px, ty = py;
        if (el.rotation) {
            const rad = -el.rotation * Math.PI / 180;
            const cos = Math.cos(rad), sin = Math.sin(rad);
            const dx = px - cx, dy = py - cy;
            tx = cx + dx * cos - dy * sin;
            ty = cy + dx * sin + dy * cos;
        }
        return tx >= el.x && tx <= el.x + el.width &&
               ty >= el.y && ty <= el.y + el.height;
    }

    // ─── Handle Hit Testing ─────────────────────────────────────

    hitTestHandles(clientX, clientY) {
        // Only show handles for single selection
        if (this.selectedElements.length !== 1) return null;
        const el = this.selectedElements[0];
        const handles = this._getHandlePositions(el);
        const rect = this.canvas.getBoundingClientRect();
        const mx = clientX - rect.left;
        const my = clientY - rect.top;
        const hs = this.HANDLE_SIZE;

        // Rotation handle
        const rh = handles.rotation;
        if ((mx - rh.x) ** 2 + (my - rh.y) ** 2 <= (hs + 2) ** 2) {
            return { type: 'rotate', cursor: 'crosshair' };
        }

        // Resize handles
        const cursors = ['nw-resize', 'n-resize', 'ne-resize', 'w-resize', 'e-resize', 'sw-resize', 's-resize', 'se-resize'];
        for (let i = 0; i < handles.resize.length; i++) {
            const h = handles.resize[i];
            if (Math.abs(mx - h.x) <= hs && Math.abs(my - h.y) <= hs) {
                return { type: 'resize', index: i, cursor: cursors[i] };
            }
        }
        return null;
    }

    _getHandlePositions(el) {
        const scale = this.opts.getDpi() * this.opts.getZoom();
        const cx = (el.x + el.width / 2) * scale;
        const cy = (el.y + el.height / 2) * scale;
        const hw = el.width / 2 * scale;
        const hh = el.height / 2 * scale;
        const rad = (el.rotation || 0) * Math.PI / 180;
        const cos = Math.cos(rad), sin = Math.sin(rad);
        const rot = (lx, ly) => ({ x: cx + lx * cos - ly * sin, y: cy + lx * sin + ly * cos });

        return {
            resize: [
                rot(-hw, -hh), rot(0, -hh), rot(hw, -hh),
                rot(-hw, 0), rot(hw, 0),
                rot(-hw, hh), rot(0, hh), rot(hw, hh),
            ],
            rotation: rot(0, -hh - this.ROTATION_OFFSET),
        };
    }

    // ─── Event Binding ──────────────────────────────────────────

    _bindEvents() {
        this.canvas.addEventListener('mousedown', (e) => this._onMouseDown(e));
        this.canvas.addEventListener('mousemove', (e) => this._onMouseMove(e));
        this.canvas.addEventListener('mouseup', (e) => this._onMouseUp(e));
        this.canvas.addEventListener('mouseleave', (e) => this._onMouseUp(e));
        this.canvas.addEventListener('wheel', (e) => this._onWheel(e), { passive: false });
        this._keyHandler = (e) => this._onKeyDown(e);
        window.addEventListener('keydown', this._keyHandler);
    }

    destroy() {
        window.removeEventListener('keydown', this._keyHandler);
    }

    // ─── Mouse Down ─────────────────────────────────────────────

    _onMouseDown(e) {
        if (this.locked) return;
        if (e.button !== 0) return;
        const { clientX, clientY } = e;

        // Check handles first (single selection only)
        if (this.selectedElements.length === 1) {
            const handle = this.hitTestHandles(clientX, clientY);
            if (handle) {
                e.preventDefault();
                const pos = this.screenToInches(clientX, clientY);
                this._dragState = {
                    mode: handle.type,
                    startX: clientX, startY: clientY,
                    startInchX: pos.x, startInchY: pos.y,
                    origEl: { ...this.selectedElements[0] },
                    handle,
                };
                return;
            }
        }

        const pos = this.screenToInches(clientX, clientY);
        let hit = this.hitTest(pos.x, pos.y);

        // Alt+click or click on already-selected element: cycle to next element underneath
        if (hit && (e.altKey || (this.selectedElements.length === 1 && this.selectedElements[0] === hit))) {
            const allHits = this.hitTestAll(pos.x, pos.y);
            if (allHits.length > 1) {
                const curIdx = allHits.indexOf(this.selectedElements[0]);
                if (curIdx >= 0) {
                    hit = allHits[(curIdx + 1) % allHits.length];
                }
            }
        }

        if (hit) {
            e.preventDefault();
            if (e.shiftKey) {
                // Shift-click: toggle element in/out of selection
                const idx = this.selectedElements.indexOf(hit);
                if (idx >= 0) {
                    this.selectedElements.splice(idx, 1);
                } else {
                    this.selectedElements.push(hit);
                }
                this.opts.onSelect(this.selectedElement);
                this.opts.onChange(this.selectedElement);
                return;
            }

            this.selectedElements = [hit];
            this.selectedSlot = null;
            this.opts.onSelect(this.selectedElement);

            // Store originals for all selected elements (for group move)
            this._dragState = {
                mode: 'move',
                startX: clientX, startY: clientY,
                startInchX: pos.x, startInchY: pos.y,
                origEl: { ...hit },
                origEls: this.selectedElements.map(el => ({ ref: el, x: el.x, y: el.y })),
                handle: null,
            };
            this.opts.onChange(this.selectedElement);
        } else {
            // Check slot image hit
            if (this.opts.hitTestSlot) {
                const slot = this.opts.hitTestSlot(pos.x, pos.y);
                if (slot) {
                    e.preventDefault();
                    this.selectedElements = [];
                    this.opts.onSelect(null);

                    // Check handles on currently selected slot
                    if (this.selectedSlot === slot && this.opts.getSlotBounds) {
                        const slotHandle = this._hitTestSlotHandles(clientX, clientY);
                        if (slotHandle) {
                            this._dragState = {
                                mode: 'slot-resize',
                                startX: clientX, startY: clientY,
                                startInchX: pos.x, startInchY: pos.y,
                                lastInchX: pos.x, lastInchY: pos.y,
                                slot,
                                handle: slotHandle,
                            };
                            this.canvas.style.cursor = slotHandle.cursor;
                            return;
                        }
                    }

                    this.selectedSlot = slot;
                    this._dragState = {
                        mode: 'slot-pan',
                        startX: clientX, startY: clientY,
                        slot,
                    };
                    this.canvas.style.cursor = 'grabbing';
                    this.opts.onChange(null);
                    return;
                }
            }

            // Start marquee selection
            e.preventDefault();
            this.selectedSlot = null;
            this.selectedElements = [];
            this.opts.onSelect(null);
            this._dragState = {
                mode: 'marquee',
                startInchX: pos.x, startInchY: pos.y,
            };
            this.opts.onChange(null);
        }
    }

    // ─── Mouse Move ─────────────────────────────────────────────

    _onMouseMove(e) {
        const { clientX, clientY } = e;

        if (this._dragState) {
            e.preventDefault();
            const state = this._dragState;

            if (state.mode === 'move') {
                const pos = this.screenToInches(clientX, clientY);
                const dx = pos.x - state.startInchX;
                const dy = pos.y - state.startInchY;
                // Move all selected elements
                for (const orig of state.origEls) {
                    orig.ref.x = orig.x + dx;
                    orig.ref.y = orig.y + dy;
                }
                // Snap the primary element
                if (this.selectedElements.length === 1) {
                    this.snapToZones(this.selectedElements[0]);
                }
                this.opts.onChange(this.selectedElement);

            } else if (state.mode === 'resize') {
                this._handleResize(e, state);

            } else if (state.mode === 'rotate') {
                this._handleRotation(e, state);

            } else if (state.mode === 'slot-pan') {
                const scale = this.opts.getDpi() * this.opts.getZoom();
                const dx = (clientX - state.startX) / scale * this.opts.getDpi();
                const dy = (clientY - state.startY) / scale * this.opts.getDpi();
                state.startX = clientX;
                state.startY = clientY;
                if (this.opts.onSlotPan) this.opts.onSlotPan(state.slot, dx, dy);

            } else if (state.mode === 'slot-resize') {
                this._handleSlotResize(e, state);

            } else if (state.mode === 'marquee') {
                const pos = this.screenToInches(clientX, clientY);
                this._marqueeRect = {
                    x1: Math.min(state.startInchX, pos.x),
                    y1: Math.min(state.startInchY, pos.y),
                    x2: Math.max(state.startInchX, pos.x),
                    y2: Math.max(state.startInchY, pos.y),
                };
                this.opts.onChange(null);
            }
            return;
        }

        // Hover cursor
        if (this.selectedElements.length === 1) {
            const handle = this.hitTestHandles(clientX, clientY);
            if (handle) {
                this.canvas.style.cursor = handle.cursor;
                return;
            }
        }

        // Slot handle hover
        if (this.selectedSlot && this.opts.getSlotBounds) {
            const slotHandle = this._hitTestSlotHandles(clientX, clientY);
            if (slotHandle) {
                this.canvas.style.cursor = slotHandle.cursor;
                return;
            }
        }

        const pos = this.screenToInches(clientX, clientY);
        const hit = this.hitTest(pos.x, pos.y);
        if (hit) {
            this.canvas.style.cursor = this.selectedElements.includes(hit) ? 'grab' : 'pointer';
        } else {
            this.canvas.style.cursor = 'default';
        }
    }

    // ─── Mouse Up ───────────────────────────────────────────────

    _onMouseUp(e) {
        if (!this._dragState) return;
        const state = this._dragState;

        if (state.mode === 'marquee' && this._marqueeRect) {
            // Select all elements within marquee bounds
            const r = this._marqueeRect;
            const elements = this.opts.getElements();
            this.selectedElements = elements.filter(el => {
                if (!el.visible || el.locked) return false;
                return el.x < r.x2 && el.x + el.width > r.x1 &&
                       el.y < r.y2 && el.y + el.height > r.y1;
            });
            this._marqueeRect = null;
            this.opts.onSelect(this.selectedElement);
            this.opts.onChange(this.selectedElement);
        } else if (state.mode === 'move') {
            this.canvas.style.cursor = 'grab';
            this.opts.onChange(this.selectedElement);
        } else if (state.mode === 'slot-pan') {
            this.canvas.style.cursor = 'default';
        } else if (state.mode === 'slot-resize') {
            this.canvas.style.cursor = 'default';
        }

        this._dragState = null;
        this._activeSnaps = null;
    }

    // ─── Wheel (Slot Image Zoom) ────────────────────────────────

    _onWheel(e) {
        if (this.locked) return;  // pass-through so two-finger scroll moves the preview
        if (!this.opts.hitTestSlot || !this.opts.onSlotZoom) return;
        const pos = this.screenToInches(e.clientX, e.clientY);
        const slot = this.opts.hitTestSlot(pos.x, pos.y);
        if (!slot) return;

        e.preventDefault();
        let delta = e.deltaY;
        if (e.deltaMode === 1) delta *= 16;
        delta = Math.max(-60, Math.min(60, delta));
        const factor = 1 - delta * 0.003;
        this.opts.onSlotZoom(slot, factor, pos.x, pos.y);
    }

    // ─── Resize (with font scaling for text) ─────────────────────

    _handleResize(e, state) {
        const el = this.selectedElements[0];
        if (!el) return;
        const orig = state.origEl;
        const pos = this.screenToInches(e.clientX, e.clientY);
        const idx = state.handle.index;
        const dx = pos.x - state.startInchX;
        const dy = pos.y - state.startInchY;

        const isLeft = idx === 0 || idx === 3 || idx === 5;
        const isRight = idx === 2 || idx === 4 || idx === 7;
        const isTop = idx === 0 || idx === 1 || idx === 2;
        const isBottom = idx === 5 || idx === 6 || idx === 7;
        const isCorner = idx === 0 || idx === 2 || idx === 5 || idx === 7;

        let newX = orig.x, newY = orig.y, newW = orig.width, newH = orig.height;

        if (isRight) newW = Math.max(0.1, orig.width + dx);
        if (isLeft) { newW = Math.max(0.1, orig.width - dx); newX = orig.x + dx; }
        if (isBottom) newH = Math.max(0.1, orig.height + dy);
        if (isTop) { newH = Math.max(0.1, orig.height - dy); newY = orig.y + dy; }

        if (isCorner && !e.shiftKey) {
            const aspect = orig.width / orig.height;
            if (Math.abs(dx) > Math.abs(dy)) {
                newH = newW / aspect;
                if (isTop) newY = orig.y + orig.height - newH;
            } else {
                newW = newH * aspect;
                if (isLeft) newX = orig.x + orig.width - newW;
            }
        }

        el.x = newX;
        el.y = newY;
        el.width = newW;
        el.height = newH;

        // Scale font size proportionally for text elements
        if (el.type === 'text' && orig.fontSize) {
            const scaleFactor = newW / orig.width;
            el.fontSize = Math.max(6, Math.round(orig.fontSize * scaleFactor * 10) / 10);
        }

        this.opts.onChange(el);
    }

    _handleRotation(e, state) {
        const el = this.selectedElements[0];
        if (!el) return;
        const orig = state.origEl;
        const scale = this.opts.getDpi() * this.opts.getZoom();
        const rect = this.canvas.getBoundingClientRect();
        const cx = (orig.x + orig.width / 2) * scale;
        const cy = (orig.y + orig.height / 2) * scale;
        const mx = e.clientX - rect.left;
        const my = e.clientY - rect.top;
        let angle = Math.atan2(my - cy, mx - cx) * 180 / Math.PI + 90;
        if (e.shiftKey) angle = Math.round(angle / 15) * 15;
        el.rotation = ((angle % 360) + 360) % 360;
        this.opts.onChange(el);
    }

    // ─── Slot Image Resize ──────────────────────────────────────

    _getSlotHandlePositions() {
        if (!this.selectedSlot || !this.opts.getSlotBounds) return null;
        const bounds = this.opts.getSlotBounds(this.selectedSlot);
        if (!bounds) return null;
        const scale = this.opts.getDpi() * this.opts.getZoom();
        const x = bounds.x * scale;
        const y = bounds.y * scale;
        const w = bounds.width * scale;
        const h = bounds.height * scale;
        return [
            { x: x, y: y, cursor: 'nw-resize' },
            { x: x + w, y: y, cursor: 'ne-resize' },
            { x: x, y: y + h, cursor: 'sw-resize' },
            { x: x + w, y: y + h, cursor: 'se-resize' },
        ];
    }

    _hitTestSlotHandles(clientX, clientY) {
        const handles = this._getSlotHandlePositions();
        if (!handles) return null;
        const rect = this.canvas.getBoundingClientRect();
        const mx = clientX - rect.left;
        const my = clientY - rect.top;
        const hs = this.HANDLE_SIZE + 2;
        for (const h of handles) {
            if (Math.abs(mx - h.x) <= hs && Math.abs(my - h.y) <= hs) {
                return h;
            }
        }
        return null;
    }

    _handleSlotResize(e, state) {
        const bounds = this.opts.getSlotBounds && this.opts.getSlotBounds(state.slot);
        if (!bounds) return;
        const cx = bounds.x + bounds.width / 2;
        const cy = bounds.y + bounds.height / 2;
        const pos = this.screenToInches(e.clientX, e.clientY);
        const prevDist = Math.hypot(state.lastInchX - cx, state.lastInchY - cy);
        const curDist = Math.hypot(pos.x - cx, pos.y - cy);
        if (prevDist > 0.01) {
            const factor = curDist / prevDist;
            if (this.opts.onSlotZoom) this.opts.onSlotZoom(state.slot, factor, pos.x, pos.y);
        }
        state.lastInchX = pos.x;
        state.lastInchY = pos.y;
    }

    // ─── Smart Snapping ──────────────────────────────────────────

    get SNAP_TOLERANCE() { return 0.06; }

    /**
     * Build snap lines for both front and back cover panels.
     * Each snap line has: { pos, label, scope: 'full'|'front'|'back',
     *                       rangeMin, rangeMax } (range = draw extent)
     */
    _getSnapLines() {
        const s = this.opts.getSpread();
        if (!s) return { xLines: [], yLines: [] };

        const bleed = s.bleed;
        const wrap = s.wrap || 0;
        const trimW = s.trim_width;
        const trimH = s.trim_height;
        const safety = s.safety_margin;
        const spineX = s.spine_x;
        const spineW = s.spine_width;
        const frontX = s.front_cover_x;
        const backX = s.back_cover_x;
        const topTrim = bleed + wrap;
        const bottomTrim = topTrim + trimH;

        // Vertical (X) snap lines
        const xLines = [
            // Structural
            { pos: 0, label: '' },
            { pos: bleed + wrap, label: '' },
            { pos: spineX, label: '' },
            { pos: spineX + spineW, label: '' },
            { pos: frontX, label: '' },
            { pos: frontX + trimW, label: '' },
            { pos: s.spread_width, label: '' },
            // Back cover: center, safety edges
            { pos: backX + trimW / 2, label: 'center', scope: 'back', rangeMin: topTrim, rangeMax: bottomTrim },
            { pos: backX + safety, label: '', scope: 'back' },
            { pos: backX + trimW - safety, label: '', scope: 'back' },
            // Front cover: center, safety edges
            { pos: frontX + trimW / 2, label: 'center', scope: 'front', rangeMin: topTrim, rangeMax: bottomTrim },
            { pos: frontX + safety, label: '', scope: 'front' },
            { pos: frontX + trimW - safety, label: '', scope: 'front' },
        ];

        // Horizontal (Y) snap lines
        const yLines = [
            { pos: 0, label: '' },
            { pos: topTrim, label: '' },
            { pos: bottomTrim, label: '' },
            { pos: s.spread_height, label: '' },
            // Vertical center
            { pos: topTrim + trimH / 2, label: 'center' },
            // Safety edges
            { pos: topTrim + safety, label: '' },
            { pos: bottomTrim - safety, label: '' },
            // Thirds
            { pos: topTrim + trimH / 3, label: '⅓' },
            { pos: topTrim + trimH * 2 / 3, label: '⅔' },
            // Golden ratio
            { pos: topTrim + safety + (trimH - 2 * safety) / 1.618, label: 'φ' },
        ];

        return { xLines, yLines };
    }

    snapToZones(el) {
        const { xLines, yLines } = this._getSnapLines();
        const tol = this.SNAP_TOLERANCE;
        const snaps = []; // array of { axis, pos, label, scope, rangeMin, rangeMax }

        const elCX = el.x + el.width / 2;
        const elCY = el.y + el.height / 2;
        const elRight = el.x + el.width;
        const elBottom = el.y + el.height;

        // X snapping: check left edge, center, right edge
        let bestXDist = tol;
        let bestXSnap = null;
        for (const line of xLines) {
            const checks = [
                { ref: el.x, adjust: (v) => { el.x = v; } },
                { ref: elCX, adjust: (v) => { el.x = v - el.width / 2; } },
                { ref: elRight, adjust: (v) => { el.x = v - el.width; } },
            ];
            for (const c of checks) {
                const dist = Math.abs(c.ref - line.pos);
                if (dist < bestXDist) {
                    bestXDist = dist;
                    bestXSnap = { ...line, axis: 'x', adjust: c.adjust };
                }
            }
        }
        if (bestXSnap) {
            bestXSnap.adjust(bestXSnap.pos);
            snaps.push(bestXSnap);
        }

        // Y snapping: check top edge, center, bottom edge
        let bestYDist = tol;
        let bestYSnap = null;
        for (const line of yLines) {
            const checks = [
                { ref: el.y, adjust: (v) => { el.y = v; } },
                { ref: elCY, adjust: (v) => { el.y = v - el.height / 2; } },
                { ref: elBottom, adjust: (v) => { el.y = v - el.height; } },
            ];
            for (const c of checks) {
                const dist = Math.abs(c.ref - line.pos);
                if (dist < bestYDist) {
                    bestYDist = dist;
                    bestYSnap = { ...line, axis: 'y', adjust: c.adjust };
                }
            }
        }
        if (bestYSnap) {
            bestYSnap.adjust(bestYSnap.pos);
            snaps.push(bestYSnap);
        }

        this._activeSnaps = snaps.length > 0 ? snaps : null;
        return snaps;
    }

    drawSnapGuides(ctx) {
        if (!this._activeSnaps || this._activeSnaps.length === 0) return;

        const spread = this.opts.getSpread();
        if (!spread) return;
        const dpi = this.opts.getDpi();
        const zoom = this.opts.getZoom();
        const sw = spread.spread_width * dpi;
        const sh = spread.spread_height * dpi;

        ctx.save();

        for (const snap of this._activeSnaps) {
            const isCenter = snap.label === 'center';
            ctx.strokeStyle = isCenter ? '#4a90d9' : '#ff6b35';
            ctx.lineWidth = (isCenter ? 1.2 : 0.8) / zoom;
            ctx.setLineDash(isCenter ? [] : [4 / zoom, 3 / zoom]);
            ctx.globalAlpha = isCenter ? 0.8 : 0.6;

            if (snap.axis === 'x') {
                const x = snap.pos * dpi;
                const y1 = snap.rangeMin != null ? snap.rangeMin * dpi : 0;
                const y2 = snap.rangeMax != null ? snap.rangeMax * dpi : sh;
                ctx.beginPath(); ctx.moveTo(x, y1); ctx.lineTo(x, y2); ctx.stroke();
            } else {
                const y = snap.pos * dpi;
                ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(sw, y); ctx.stroke();
            }

            // Draw label
            if (snap.label) {
                ctx.globalAlpha = 0.55;
                ctx.fillStyle = isCenter ? '#4a90d9' : '#ff6b35';
                ctx.font = `${9 / zoom}px "SF Mono", Menlo, monospace`;
                ctx.textBaseline = 'bottom';
                if (snap.axis === 'x') {
                    ctx.textAlign = 'left';
                    const y = snap.rangeMin != null ? snap.rangeMin * dpi : 0;
                    ctx.fillText(snap.label, snap.pos * dpi + 3 / zoom, y + 12 / zoom);
                } else {
                    ctx.textAlign = 'right';
                    ctx.fillText(snap.label, sw - 3 / zoom, snap.pos * dpi - 2 / zoom);
                }
            }
        }

        ctx.restore();
    }

    // ─── Keyboard ───────────────────────────────────────────────

    _onKeyDown(e) {
        if (this.selectedElements.length === 0) return;
        if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT') return;

        const nudge = 0.01;

        switch (e.key) {
            case 'Delete':
            case 'Backspace':
                e.preventDefault();
                // Delete via the host's onDelete callback so it can remove from
                // the right underlying array (form vs freeform). The previous
                // approach spliced the result of getElements() — which is a
                // freshly-spread copy, so nothing actually got removed.
                if (this.opts.onDelete) {
                    for (const el of [...this.selectedElements]) {
                        this.opts.onDelete(el);
                    }
                }
                this.selectedElements = [];
                this.opts.onSelect(null);
                this.opts.onChange(null);
                break;
            case 'ArrowLeft':
                e.preventDefault();
                this.selectedElements.forEach(el => el.x -= nudge);
                this.opts.onChange(this.selectedElement);
                break;
            case 'ArrowRight':
                e.preventDefault();
                this.selectedElements.forEach(el => el.x += nudge);
                this.opts.onChange(this.selectedElement);
                break;
            case 'ArrowUp':
                e.preventDefault();
                this.selectedElements.forEach(el => el.y -= nudge);
                this.opts.onChange(this.selectedElement);
                break;
            case 'ArrowDown':
                e.preventDefault();
                this.selectedElements.forEach(el => el.y += nudge);
                this.opts.onChange(this.selectedElement);
                break;
            case 'Escape':
                this.selectedElements = [];
                this.selectedSlot = null;
                this.opts.onSelect(null);
                this.opts.onChange(null);
                break;
        }
    }

    // ─── Selection UI Drawing ───────────────────────────────────

    drawSelectionUI(ctx) {
        const zoom = this.opts.getZoom();
        const dpi = this.opts.getDpi();

        // Marquee rectangle
        if (this._marqueeRect) {
            const r = this._marqueeRect;
            ctx.save();
            ctx.fillStyle = 'rgba(74, 144, 217, 0.1)';
            ctx.strokeStyle = 'rgba(74, 144, 217, 0.6)';
            ctx.lineWidth = 1 / zoom;
            ctx.setLineDash([4 / zoom, 3 / zoom]);
            ctx.fillRect(r.x1 * dpi, r.y1 * dpi, (r.x2 - r.x1) * dpi, (r.y2 - r.y1) * dpi);
            ctx.strokeRect(r.x1 * dpi, r.y1 * dpi, (r.x2 - r.x1) * dpi, (r.y2 - r.y1) * dpi);
            ctx.restore();
        }

        // Draw selection for each selected element
        for (const el of this.selectedElements) {
            if (!el.visible) continue;
            this._drawElementSelection(ctx, el, this.selectedElements.length === 1);
        }

        // Slot selection handles
        if (this.selectedSlot && this.opts.getSlotBounds) {
            const bounds = this.opts.getSlotBounds(this.selectedSlot);
            if (bounds) {
                const bx = bounds.x * dpi;
                const by = bounds.y * dpi;
                const bw = bounds.width * dpi;
                const bh = bounds.height * dpi;
                ctx.save();
                ctx.strokeStyle = 'rgba(74, 144, 217, 0.5)';
                ctx.lineWidth = 1.5 / zoom;
                ctx.setLineDash([6 / zoom, 4 / zoom]);
                ctx.strokeRect(bx, by, bw, bh);
                ctx.setLineDash([]);
                // Corner handles
                const hs = this.HANDLE_SIZE / zoom / 2;
                const corners = [
                    [bx, by], [bx + bw, by],
                    [bx, by + bh], [bx + bw, by + bh],
                ];
                for (const [cx, cy] of corners) {
                    ctx.fillStyle = '#ffffff';
                    ctx.strokeStyle = '#4a90d9';
                    ctx.lineWidth = 1.5 / zoom;
                    ctx.fillRect(cx - hs, cy - hs, hs * 2, hs * 2);
                    ctx.strokeRect(cx - hs, cy - hs, hs * 2, hs * 2);
                }
                ctx.restore();
            }
        }

        // Group bounding box when multiple selected
        if (this.selectedElements.length > 1) {
            let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
            for (const el of this.selectedElements) {
                minX = Math.min(minX, el.x);
                minY = Math.min(minY, el.y);
                maxX = Math.max(maxX, el.x + el.width);
                maxY = Math.max(maxY, el.y + el.height);
            }
            ctx.save();
            ctx.strokeStyle = 'rgba(74, 144, 217, 0.4)';
            ctx.lineWidth = 1 / zoom;
            ctx.setLineDash([6 / zoom, 4 / zoom]);
            ctx.strokeRect(minX * dpi, minY * dpi, (maxX - minX) * dpi, (maxY - minY) * dpi);
            ctx.setLineDash([]);
            ctx.restore();
        }
    }

    _drawElementSelection(ctx, el, showHandles) {
        const dpi = this.opts.getDpi();
        const zoom = this.opts.getZoom();
        const px = dpi;
        const handleSizeCanvas = this.HANDLE_SIZE / zoom;

        ctx.save();
        const cx = el.x * px + (el.width * px) / 2;
        const cy = el.y * px + (el.height * px) / 2;
        const hw = (el.width * px) / 2;
        const hh = (el.height * px) / 2;

        ctx.translate(cx, cy);
        if (el.rotation) ctx.rotate(el.rotation * Math.PI / 180);

        // Bounding box
        ctx.strokeStyle = '#4a90d9';
        ctx.lineWidth = 1.5 / zoom;
        ctx.setLineDash([]);
        ctx.strokeRect(-hw, -hh, hw * 2, hh * 2);

        if (showHandles) {
            const hs = handleSizeCanvas / 2;
            const positions = [
                [-hw, -hh], [0, -hh], [hw, -hh],
                [-hw, 0], [hw, 0],
                [-hw, hh], [0, hh], [hw, hh],
            ];
            for (const [hx, hy] of positions) {
                ctx.fillStyle = '#ffffff';
                ctx.strokeStyle = '#4a90d9';
                ctx.lineWidth = 1.5 / zoom;
                ctx.fillRect(hx - hs, hy - hs, hs * 2, hs * 2);
                ctx.strokeRect(hx - hs, hy - hs, hs * 2, hs * 2);
            }

            // Rotation handle
            const rotY = -hh - this.ROTATION_OFFSET / zoom;
            ctx.beginPath(); ctx.moveTo(0, -hh); ctx.lineTo(0, rotY);
            ctx.strokeStyle = '#4a90d9'; ctx.lineWidth = 1 / zoom; ctx.stroke();
            ctx.beginPath(); ctx.arc(0, rotY, hs, 0, Math.PI * 2);
            ctx.fillStyle = '#ffffff'; ctx.fill();
            ctx.strokeStyle = '#4a90d9'; ctx.lineWidth = 1.5 / zoom; ctx.stroke();
        }

        ctx.restore();
    }
}
