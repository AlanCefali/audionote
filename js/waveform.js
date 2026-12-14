/* AudioNote waveform — a zoomable hairline waveform with note pins and ranges. */
(function () {
  'use strict';

  const RULER = 20;       // px reserved for the time ruler under the waveform
  const PIN_ZONE = 18;    // px at the top where note pins can be clicked
  const BAR = 2;          // px per waveform hairline (1px line + 1px gap)
  const TICKS = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];

  function fmtTick(t, step) {
    const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60);
    const s = t % 60;
    const ss = step < 1 ? s.toFixed(1).padStart(4, '0') : String(Math.round(s) % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
  }

  class Waveform {
    /**
     * @param {object} o
     * canvas, overview, hoverEl, format(t), onSeek(t), onSelect(sel|null, final), onNoteClick(note)
     */
    constructor(o) {
      Object.assign(this, o);
      this.peaks = null; this.rate = 1; this.duration = 0;
      this.notes = []; this.selection = null; this.draft = null;
      this.activeIds = new Set(); this.focusId = null;
      this.time = 0; this.viewStart = 0; this.viewSpan = 1;
      this.ctx = this.canvas.getContext('2d');
      this.octx = this.overview.getContext('2d');
      this.refreshColors();
      this._raf = 0;
      const ro = new ResizeObserver(() => this.resize());
      ro.observe(this.canvas); ro.observe(this.overview);
      this._bind();
    }

    refreshColors() {
      const cs = getComputedStyle(document.documentElement);
      const v = (n) => cs.getPropertyValue(n).trim();
      this.c = {
        wave: v('--wave'), played: v('--wave-played'), ink: v('--ink'), ink3: v('--ink-3'),
        line: v('--line'), sel: v('--sel'), surface: v('--surface'), font: v('--font-ui'),
      };
      this.draw();
    }

    resize() {
      const dpr = window.devicePixelRatio || 1;
      for (const cv of [this.canvas, this.overview]) {
        const w = Math.max(1, Math.round(cv.clientWidth * dpr));
        const h = Math.max(1, Math.round(cv.clientHeight * dpr));
        if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
      }
      this.draw();
    }

    setData(peaks, rate, duration) {
      this.peaks = peaks; this.rate = rate || 1; this.duration = duration || 0;
      this.viewStart = 0; this.viewSpan = Math.max(this.duration, 0.5);
      this.draw();
    }
    setDuration(d) {
      if (!d || !isFinite(d)) return;
      const wasFull = this.viewSpan >= this.duration - 0.01;
      this.duration = d;
      if (wasFull) { this.viewStart = 0; this.viewSpan = d; }
      this._clamp(); this.draw();
    }
    setNotes(notes) { this.notes = notes || []; this.draw(); }
    setSelection(sel) { this.selection = sel; this.draw(); }
    setDraft(d) { this.draft = d; this.draw(); }
    setTime(t) { this.time = t; }

    get isZoomed() { return this.viewSpan < this.duration - 0.01; }
    _minSpan() { return Math.min(2, Math.max(this.duration, 0.5)); }
    _clamp() {
      const max = Math.max(this.duration, 0.5);
      this.viewSpan = Math.min(Math.max(this.viewSpan, this._minSpan()), max);
      this.viewStart = Math.min(Math.max(this.viewStart, 0), Math.max(0, this.duration - this.viewSpan));
    }

    zoomBy(factor, centerT) {
      if (!this.duration) return;
      if (centerT == null) {
        const inView = this.time >= this.viewStart && this.time <= this.viewStart + this.viewSpan;
        centerT = inView ? this.time : this.viewStart + this.viewSpan / 2;
      }
      const rel = (centerT - this.viewStart) / this.viewSpan;
      this.viewSpan *= factor; this._clamp();
      this.viewStart = centerT - rel * this.viewSpan; this._clamp();
      this.draw();
    }
    /** Show a time range, with a little breathing room. */
    reveal(start, end) {
      if (!this.isZoomed) return;
      end = end == null ? start : end;
      const vs = this.viewStart, ve = vs + this.viewSpan;
      if (start >= vs && end <= ve) return;
      if (end - start > this.viewSpan * 0.8) this.viewSpan = (end - start) / 0.8;
      this.viewStart = start - this.viewSpan * 0.1; this._clamp(); this.draw();
    }
    /** Keep the playhead in view while playing, paging forward. */
    follow() {
      if (!this.isZoomed) return;
      const t = this.time, vs = this.viewStart, span = this.viewSpan;
      if (t > vs + span * 0.94 || t < vs) { this.viewStart = t - span * 0.06; this._clamp(); }
    }

    xToT(x) { return this.viewStart + (x / this.canvas.clientWidth) * this.viewSpan; }
    tToX(t) { return ((t - this.viewStart) / this.viewSpan) * this.canvas.clientWidth; }

    _peak(t0, t1, data, rate) {
      const n = data.length;
      let i0 = Math.floor(t0 * rate), i1 = Math.max(i0 + 1, Math.ceil(t1 * rate));
      if (i0 >= n) return 0;
      i0 = Math.max(0, i0); i1 = Math.min(n, i1);
      // Blend the loudest and the average sample so quiet and loud passages read differently.
      let m = 0, sum = 0;
      for (let i = i0; i < i1; i++) { const v = data[i]; if (v > m) m = v; sum += v; }
      return (m * 0.45 + (sum / (i1 - i0)) * 0.55) / 255;
    }

    /* ——— Drawing ——— */
    draw() {
      cancelAnimationFrame(this._raf);
      this._raf = requestAnimationFrame(() => { this._drawMain(); this._drawOverview(); });
    }
    drawNow() { cancelAnimationFrame(this._raf); this._drawMain(); this._drawOverview(); }

    _noteShape(ctx, n, wh, active, focus) {
      const color = n.hex;
      const x0 = this.tToX(n.start);
      if (n.end != null && n.end > n.start) {
        const x1 = this.tToX(n.end);
        const cw = this.canvas.clientWidth;
        if (x1 < 0 || x0 > cw) return;
        ctx.globalAlpha = active || focus ? 0.24 : 0.13;
        ctx.fillStyle = color;
        ctx.fillRect(x0, 0, Math.max(1, x1 - x0), wh);
        ctx.globalAlpha = 1;
        ctx.fillRect(x0, 0, Math.max(2, x1 - x0), focus ? 5 : 3);
        ctx.globalAlpha = 0.7;
        ctx.fillRect(x0, 0, 1, wh);
        ctx.fillRect(x1 - 1, 0, 1, wh);
        ctx.globalAlpha = 1;
      } else {
        if (x0 < -8 || x0 > this.canvas.clientWidth + 8) return;
        ctx.strokeStyle = color; ctx.fillStyle = color;
        ctx.lineWidth = focus ? 2 : 1.5;
        ctx.beginPath(); ctx.moveTo(x0, 8); ctx.lineTo(x0, wh); ctx.stroke();
        ctx.beginPath(); ctx.arc(x0, 8, active || focus ? 5.5 : 4.5, 0, Math.PI * 2); ctx.fill();
      }
    }

    _drawMain() {
      const ctx = this.ctx, cv = this.canvas;
      const dpr = window.devicePixelRatio || 1;
      const cw = cv.clientWidth, ch = cv.clientHeight;
      if (!cw || !ch) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cw, ch);
      const wh = ch - RULER, mid = wh / 2 + 4, amp = wh / 2 - 12;
      const c = this.c;

      // Selection behind everything.
      const sel = this.selection;
      if (sel) {
        const x0 = this.tToX(sel.start), x1 = this.tToX(sel.end);
        ctx.fillStyle = c.sel; ctx.fillRect(x0, 0, Math.max(1, x1 - x0), wh);
        ctx.fillStyle = c.ink; ctx.globalAlpha = 0.55;
        ctx.fillRect(x0, 0, 1, wh); ctx.fillRect(Math.max(x0, x1 - 1), 0, 1, wh);
        ctx.globalAlpha = 1;
      }

      // Range notes sit behind the waveform; moment pins on top.
      const ranges = [], moments = [];
      for (const n of this.notes) (n.end != null && n.end > n.start ? ranges : moments).push(n);
      for (const n of ranges) this._noteShape(ctx, n, wh, this.activeIds.has(n.id), this.focusId === n.id);
      if (this.draft && this.draft.end != null && this.draft.end > this.draft.start) this._noteShape(ctx, this.draft, wh, true, true);

      // Waveform hairlines.
      const played = new Path2D(), rest = new Path2D();
      if (this.peaks && this.duration) {
        const pxSec = cw / this.viewSpan;
        for (let x = 0; x < cw; x += BAR) {
          const t0 = this.xToT(x), t1 = this.xToT(x + BAR);
          if (t0 >= this.duration) break;
          const p = this._peak(t0, t1, this.peaks, this.rate);
          const h = Math.max(0.5, p * amp);
          (t0 < this.time ? played : rest).rect(x, mid - h, 1, h * 2);
        }
        void pxSec;
      } else {
        rest.rect(0, mid, cw, 1);
      }
      ctx.fillStyle = c.wave; ctx.fill(rest);
      ctx.fillStyle = c.played; ctx.fill(played);

      for (const n of moments) this._noteShape(ctx, n, wh, this.activeIds.has(n.id), this.focusId === n.id);
      if (this.draft && !(this.draft.end != null && this.draft.end > this.draft.start)) this._noteShape(ctx, this.draft, wh, true, true);

      // Playhead.
      if (this.duration) {
        const px = this.tToX(this.time);
        if (px >= -2 && px <= cw + 2) {
          ctx.fillStyle = c.ink; ctx.fillRect(Math.round(px) - 0.75, 0, 1.5, wh);
        }
      }

      // Ruler.
      ctx.fillStyle = c.line; ctx.fillRect(0, wh, cw, 1);
      if (this.duration) {
        const pxSec = cw / this.viewSpan;
        const step = TICKS.find((s) => s * pxSec >= 84) || 3600;
        ctx.font = `11px ${c.font}`; ctx.textBaseline = 'top';
        const first = Math.ceil(this.viewStart / step) * step;
        for (let t = first; t <= this.viewStart + this.viewSpan + 1e-6; t += step) {
          const x = Math.round(this.tToX(t)) + 0.5;
          ctx.fillStyle = c.line; ctx.fillRect(x - 0.5, wh, 1, 5);
          ctx.fillStyle = c.ink3;
          const label = fmtTick(Math.round(t * 10) / 10, step);
          const w = ctx.measureText(label).width;
          if (x + 4 + w < cw) ctx.fillText(label, x + 4, wh + 5);
        }
      }
    }

    _drawOverview() {
      const ctx = this.octx, cv = this.overview;
      const dpr = window.devicePixelRatio || 1;
      const cw = cv.clientWidth, ch = cv.clientHeight;
      if (!cw || !ch) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cw, ch);
      const c = this.c, d = this.duration;
      const mid = (ch - 6) / 2, amp = mid - 1;
      const tx = (t) => (t / d) * cw;
      if (this.peaks && d) {
        const p = new Path2D();
        for (let x = 0; x < cw; x += BAR) {
          const v = this._peak((x / cw) * d, ((x + BAR) / cw) * d, this.peaks, this.rate);
          const h = Math.max(0.5, v * amp);
          p.rect(x, mid - h, 1, h * 2);
        }
        ctx.fillStyle = c.wave; ctx.fill(p);
      } else {
        ctx.fillStyle = c.wave; ctx.fillRect(0, mid, cw, 1);
      }
      if (!d) return;
      // Notes as colored ticks along the bottom.
      for (const n of this.notes) {
        const x0 = tx(n.start);
        const w = n.end != null && n.end > n.start ? Math.max(2, tx(n.end) - x0) : 2;
        ctx.fillStyle = n.hex; ctx.fillRect(x0, ch - 4, w, 4);
      }
      // Playhead.
      ctx.fillStyle = c.ink; ctx.fillRect(tx(this.time) - 0.5, 0, 1, ch - 5);
      // Visible window when zoomed.
      if (this.isZoomed) {
        const x0 = tx(this.viewStart), x1 = tx(this.viewStart + this.viewSpan);
        ctx.fillStyle = c.surface; ctx.globalAlpha = 0.6;
        ctx.fillRect(0, 0, x0, ch - 5); ctx.fillRect(x1, 0, cw - x1, ch - 5);
        ctx.globalAlpha = 1;
        ctx.strokeStyle = c.ink3; ctx.lineWidth = 1;
        ctx.strokeRect(Math.round(x0) + 0.5, 0.5, Math.max(3, x1 - x0) - 1, ch - 6);
      }
    }

    /* ——— Interaction ——— */
    _noteAt(x, y) {
      if (y > PIN_ZONE) return null;
      let best = null, bestD = 8;
      for (const n of this.notes) {
        const x0 = this.tToX(n.start);
        if (n.end != null && n.end > n.start) {
          const x1 = this.tToX(n.end);
          if (x >= x0 - 2 && x <= x1 + 2) { const dd = 0; if (dd < bestD) { best = n; bestD = dd; } }
        } else {
          const dd = Math.abs(x - x0);
          if (dd < bestD) { best = n; bestD = dd; }
        }
      }
      return best;
    }

    _bind() {
      const cv = this.canvas;
      let drag = null;
      // Two fingers on a touch screen: pinch to zoom, move to pan.
      const touches = new Map();
      let pinch = null;
      const pinchState = () => {
        const [a, b] = [...touches.values()];
        return { dist: Math.max(10, Math.abs(a.x - b.x)), mid: (a.x + b.x) / 2 };
      };

      cv.addEventListener('pointerdown', (e) => {
        if (!this.duration || e.button !== 0) return;
        cv.setPointerCapture(e.pointerId);
        const x = e.offsetX;
        if (e.pointerType === 'touch') {
          touches.set(e.pointerId, { x });
          if (touches.size === 2) {
            // Second finger: cancel any selection in progress and start pinching.
            if (drag && drag.moved) { this.selection = drag.prevSel; this.draw(); this.onSelect && this.onSelect(this.selection, true); }
            drag = null; this.hoverEl.hidden = true;
            const st = pinchState();
            pinch = { dist: st.dist, span: this.viewSpan, t: this.xToT(st.mid) };
            return;
          }
          if (touches.size > 2) return;
        }
        drag = { x, t: this._clampT(this.xToT(x)), note: this._noteAt(x, e.offsetY), moved: false, prevSel: this.selection, touch: e.pointerType === 'touch' };
      });
      cv.addEventListener('pointermove', (e) => {
        const x = e.offsetX;
        if (e.pointerType === 'touch' && touches.has(e.pointerId)) {
          touches.get(e.pointerId).x = x;
          if (pinch && touches.size === 2) {
            const st = pinchState();
            this.viewSpan = pinch.span * (pinch.dist / st.dist); this._clamp();
            this.viewStart = pinch.t - (st.mid / cv.clientWidth) * this.viewSpan; this._clamp();
            this.draw();
            return;
          }
        }
        if (e.pointerType !== 'touch' || drag) this._hover(x, e.offsetY);
        if (!drag) return;
        if (!drag.moved && Math.abs(x - drag.x) < 4) return;
        drag.moved = true;
        const t = this._clampT(this.xToT(x));
        this.selection = { start: Math.min(drag.t, t), end: Math.max(drag.t, t) };
        // Pan when dragging past the edges of a zoomed view.
        if (this.isZoomed && (x < 0 || x > cv.clientWidth)) {
          this.viewStart += (x < 0 ? -1 : 1) * this.viewSpan * 0.02; this._clamp();
        }
        this.draw();
        this.onSelect && this.onSelect(this.selection, false);
      });
      const end = (e) => {
        if (e.pointerType === 'touch') {
          touches.delete(e.pointerId);
          this.hoverEl.hidden = true;
          if (pinch) { if (!touches.size) pinch = null; return; }
        }
        if (!drag) return;
        const d = drag; drag = null;
        try { cv.releasePointerCapture(e.pointerId); } catch (_) { /* already released */ }
        if (d.moved) {
          const sel = this.selection;
          if (sel && sel.end - sel.start < 0.05) this.selection = null;
          this.draw();
          this.onSelect && this.onSelect(this.selection, true);
        } else if (d.note) {
          this.onNoteClick && this.onNoteClick(d.note);
        } else {
          this.onSeek && this.onSeek(d.t);
        }
      };
      cv.addEventListener('pointerup', end);
      cv.addEventListener('pointercancel', end);
      cv.addEventListener('pointerleave', () => { if (!drag) this.hoverEl.hidden = true; cv.classList.remove('over-note'); });

      cv.addEventListener('wheel', (e) => {
        if (!this.duration) return;
        e.preventDefault();
        const horizontal = Math.abs(e.deltaX) > Math.abs(e.deltaY) || e.shiftKey;
        if (horizontal) {
          const delta = e.deltaX || e.deltaY;
          this.viewStart += (delta / cv.clientWidth) * this.viewSpan; this._clamp(); this.draw();
        } else {
          this.zoomBy(Math.exp(e.deltaY * 0.0022), this.xToT(e.offsetX));
        }
      }, { passive: false });

      // Overview: drag to move the visible window, or click to seek when not zoomed.
      const ov = this.overview;
      let ovDrag = false;
      const ovMove = (e) => {
        const t = (Math.min(Math.max(e.offsetX, 0), ov.clientWidth) / ov.clientWidth) * this.duration;
        if (this.isZoomed) { this.viewStart = t - this.viewSpan / 2; this._clamp(); this.draw(); }
        return t;
      };
      ov.addEventListener('pointerdown', (e) => {
        if (!this.duration) return;
        ov.setPointerCapture(e.pointerId); ovDrag = true;
        const t = ovMove(e);
        if (!this.isZoomed) this.onSeek && this.onSeek(t);
      });
      ov.addEventListener('pointermove', (e) => { if (ovDrag) ovMove(e); });
      ov.addEventListener('pointerup', () => { ovDrag = false; });
      ov.addEventListener('dblclick', (e) => {
        const t = (e.offsetX / ov.clientWidth) * this.duration;
        this.onSeek && this.onSeek(t);
      });
    }

    _clampT(t) { return Math.min(Math.max(t, 0), this.duration); }

    _hover(x, y) {
      if (!this.duration) return;
      const t = this._clampT(this.xToT(x));
      const note = this._noteAt(x, y);
      this.canvas.classList.toggle('over-note', !!note);
      const el = this.hoverEl;
      el.hidden = false;
      el.textContent = note && note.text ? this.format(t) + '  ' + note.text.split('\n')[0].slice(0, 48) : this.format(t);
      const w = el.offsetWidth, cw = this.canvas.clientWidth;
      el.style.left = Math.min(Math.max(x, w / 2), cw - w / 2) + 'px';
    }
  }

  window.Waveform = Waveform;
})();
