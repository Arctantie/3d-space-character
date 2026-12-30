const SVG_NS = 'http://www.w3.org/2000/svg';

function degToRad(deg) {
  return (deg * Math.PI) / 180;
}

function polarToCartesian(cx, cy, r, angleDeg) {
  const rad = degToRad(angleDeg);
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

/** Builds a donut-wedge SVG path spanning counter-clockwise from startDeg to endDeg (screen coords). */
function describeWedgePath(cx, cy, innerR, outerR, startDeg, endDeg) {
  const outerStart = polarToCartesian(cx, cy, outerR, startDeg);
  const outerEnd = polarToCartesian(cx, cy, outerR, endDeg);
  const innerEnd = polarToCartesian(cx, cy, innerR, endDeg);
  const innerStart = polarToCartesian(cx, cy, innerR, startDeg);

  const sweepDeg = Math.abs(endDeg - startDeg);
  const largeArc = sweepDeg > 180 ? 1 : 0;
  // Counter-clockwise in screen coordinates (+y down) uses sweep-flag = 0
  return [
    `M ${outerStart.x.toFixed(2)} ${outerStart.y.toFixed(2)}`,
    `A ${outerR} ${outerR} 0 ${largeArc} 0 ${outerEnd.x.toFixed(2)} ${outerEnd.y.toFixed(2)}`,
    `L ${innerEnd.x.toFixed(2)} ${innerEnd.y.toFixed(2)}`,
    `A ${innerR} ${innerR} 0 ${largeArc} 1 ${innerStart.x.toFixed(2)} ${innerStart.y.toFixed(2)}`,
    'Z',
  ].join(' ');
}

function normalizeAngleDeg(deg) {
  let a = deg % 360;
  if (a > 180) a -= 360;
  if (a <= -180) a += 360;
  return a;
}

export class ActionWheel {
  constructor({
    overlayParent = document.body,
    triggerButton,
    fireButton,
    actions = [],
    holdDelayMs = 100,
    dragOpenThreshold = 10,
    deadzoneRadius = 34,
    innerRadius = 42,
    outerRadius = 118,
    onFire = null,
    onOpenChange = null,
  }) {
    this.overlayParent = overlayParent;
    this.triggerButton = triggerButton;
    this.fireButton = fireButton;
    this.actions = [];
    this.activeActionIds = new Set();

    this.holdDelayMs = holdDelayMs;
    this.dragOpenThreshold = dragOpenThreshold;
    this.deadzoneRadius = deadzoneRadius;
    this.innerRadius = innerRadius;
    this.outerRadius = outerRadius;
    this.onFire = onFire;
    this.onOpenChange = onOpenChange;

    this.isOpen = false;
    this._selectedIndex = -1;
    this._wheelPointerId = null;
    this._firePointerId = null;
    this._originX = 0;
    this._originY = 0;
    this._holdTimer = null;
    this._wheelSize = 276;
    this._wedgeLayout = [];
    this._wedgeEls = [];
    this._itemEls = [];
    this._bound = [];

    this._buildOverlayDOM();
    this.setActions(actions);
    this._bindEvents();
  }

  _buildOverlayDOM() {
    this.backdropEl = document.createElement('div');
    this.backdropEl.className = 'action-wheel-backdrop';
    this.backdropEl.setAttribute('aria-hidden', 'true');

    this.wheelEl = document.createElement('div');
    this.wheelEl.className = 'action-wheel';
    this.wheelEl.setAttribute('role', 'menu');
    this.wheelEl.setAttribute('aria-hidden', 'true');

    const size = this._wheelSize;
    this.wheelEl.style.width = `${size}px`;
    this.wheelEl.style.height = `${size}px`;

    this.svgEl = document.createElementNS(SVG_NS, 'svg');
    this.svgEl.setAttribute('class', 'action-wheel-svg');
    this.svgEl.setAttribute('viewBox', `0 0 ${size} ${size}`);
    this.svgEl.setAttribute('aria-hidden', 'true');

    this.deadzoneEl = document.createElement('div');
    this.deadzoneEl.className = 'action-wheel-deadzone';
    this.deadzoneEl.style.width = `${this.deadzoneRadius * 2}px`;
    this.deadzoneEl.style.height = `${this.deadzoneRadius * 2}px`;
    this.deadzoneEl.innerHTML =
      '<span class="action-wheel-cancel" aria-hidden="true">&times;</span>';

    this.thumbIndicatorEl = document.createElement('div');
    this.thumbIndicatorEl.className = 'action-wheel-indicator';

    this.itemsContainerEl = document.createElement('div');
    this.itemsContainerEl.className = 'action-wheel-items';

    this.wheelEl.append(this.svgEl, this.deadzoneEl, this.thumbIndicatorEl, this.itemsContainerEl);
    this.overlayParent.append(this.backdropEl, this.wheelEl);
  }

  /** Replace the radial menu actions (extensible: each has { id, label, icon, onTrigger }). */
  setActions(actions) {
    this.actions = Array.isArray(actions) ? [...actions] : [];
    this._rebuildWedges();
  }

  /** Append a new action object dynamically and rebuild the radial wedges. */
  addAction(action) {
    if (!action || !action.id) return;
    this.actions.push(action);
    this._rebuildWedges();
  }

  /** Highlight toggleable actions (e.g., Handgun while equipped). */
  setActionActive(id, active) {
    if (active) {
      this.activeActionIds.add(id);
    } else {
      this.activeActionIds.delete(id);
    }
    this._syncActiveStates();
    if (this.triggerButton) {
      this.triggerButton.classList.toggle('has-active', this.activeActionIds.size > 0);
    }
  }

  setFireVisible(visible) {
    if (!this.fireButton) return;
    this.fireButton.classList.toggle('is-visible', Boolean(visible));
    this.fireButton.setAttribute('aria-hidden', visible ? 'false' : 'true');
    this.fireButton.tabIndex = visible ? 0 : -1;
    if (!visible) {
      this._releaseFireState();
    }
  }

  _rebuildWedges() {
    this.svgEl.innerHTML = '';
    this.itemsContainerEl.innerHTML = '';
    this._wedgeLayout = [];
    this._wedgeEls = [];
    this._itemEls = [];

    const count = this.actions.length;
    if (count === 0) return;

    const size = this._wheelSize;
    const cx = size / 2;
    const cy = size / 2;

    // Inward-facing radial arc centered toward upper-left so wedges never clip off
    // the right/bottom edges of compact mobile viewports while staying centered on the button.
    const centerDeg = -156;
    const totalSweep =
      count === 1 ? 82 : count === 2 ? 132 : count === 3 ? 182 : Math.min(208, 52 * count);
    const gapDeg = count > 1 ? 4 : 0;
    const slotSweep = totalSweep / count;
    const startArcDeg = centerDeg + totalSweep / 2; // goes clockwise-to-CCW starting up-right
    const labelRadius = (this.innerRadius + this.outerRadius) / 2 + 2;

    // Subtle backing arc rail behind all wedges
    const railPath = document.createElementNS(SVG_NS, 'path');
    railPath.setAttribute(
      'd',
      describeWedgePath(
        cx,
        cy,
        this.innerRadius - 3,
        this.outerRadius + 3,
        startArcDeg + 2,
        startArcDeg - totalSweep - 2
      )
    );
    railPath.setAttribute('class', 'action-wheel-rail');
    this.svgEl.appendChild(railPath);

    this.actions.forEach((action, idx) => {
      const slotStart = startArcDeg - idx * slotSweep;
      const slotEnd = slotStart - slotSweep;
      const wedgeStart = slotStart - gapDeg / 2;
      const wedgeEnd = slotEnd + gapDeg / 2;
      const midDeg = (slotStart + slotEnd) / 2;
      const midRad = degToRad(midDeg);

      const path = document.createElementNS(SVG_NS, 'path');
      path.setAttribute(
        'd',
        describeWedgePath(cx, cy, this.innerRadius, this.outerRadius, wedgeStart, wedgeEnd)
      );
      path.setAttribute('class', 'action-wheel-wedge');
      path.dataset.actionId = action.id;
      this.svgEl.appendChild(path);

      const pos = polarToCartesian(cx, cy, labelRadius, midDeg);
      const itemEl = document.createElement('div');
      itemEl.className = 'action-wheel-item';
      itemEl.dataset.actionId = action.id;
      itemEl.style.left = `${pos.x.toFixed(1)}px`;
      itemEl.style.top = `${pos.y.toFixed(1)}px`;

      const iconWrap = document.createElement('span');
      iconWrap.className = 'action-wheel-icon';
      iconWrap.innerHTML = action.icon || '';

      const labelEl = document.createElement('span');
      labelEl.className = 'action-wheel-label';
      labelEl.textContent = action.label || action.id;

      const dotEl = document.createElement('span');
      dotEl.className = 'action-wheel-active-dot';
      dotEl.setAttribute('aria-hidden', 'true');

      itemEl.append(iconWrap, labelEl, dotEl);
      this.itemsContainerEl.appendChild(itemEl);

      this._wedgeLayout.push({
        startDeg: slotStart,
        endDeg: slotEnd,
        midDeg,
        cos: Math.cos(midRad),
        sin: Math.sin(midRad),
      });
      this._wedgeEls.push(path);
      this._itemEls.push(itemEl);
    });

    this._syncActiveStates();
  }

  _syncActiveStates() {
    this.actions.forEach((action, idx) => {
      const active = this.activeActionIds.has(action.id);
      this._wedgeEls[idx]?.classList.toggle('is-active', active);
      this._itemEls[idx]?.classList.toggle('is-active', active);
    });
  }

  _on(target, type, handler, options) {
    if (!target) return;
    target.addEventListener(type, handler, options);
    this._bound.push(() => target.removeEventListener(type, handler, options));
  }

  _bindEvents() {
    // 1. Hold-to-open Actions button (multi-touch safe via pointerId + capture)
    this._on(this.triggerButton, 'pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (this._wheelPointerId !== null) return;

      this._wheelPointerId = e.pointerId;
      try {
        this.triggerButton.setPointerCapture(e.pointerId);
      } catch {
        // Ignore browsers that reject synthetic pointer capture
      }

      const rect = this.triggerButton.getBoundingClientRect();
      this._originX = rect.left + rect.width / 2;
      this._originY = rect.top + rect.height / 2;
      this.triggerButton.classList.add('is-pressed');

      this._clearHoldTimer();
      this._holdTimer = window.setTimeout(() => {
        if (this._wheelPointerId !== null && !this.isOpen) {
          this._openWheel();
        }
      }, this.holdDelayMs);
    });

    this._on(this.triggerButton, 'pointermove', (e) => {
      if (e.pointerId !== this._wheelPointerId) return;
      e.preventDefault();
      e.stopPropagation();

      const dx = e.clientX - this._originX;
      const dy = e.clientY - this._originY;
      const dist = Math.hypot(dx, dy);

      if (!this.isOpen && dist >= this.dragOpenThreshold) {
        this._clearHoldTimer();
        this._openWheel();
      }
      if (this.isOpen) {
        this._updateSelection(dx, dy, dist);
      }
    });

    const finishWheel = (e, shouldTrigger) => {
      if (e.pointerId !== this._wheelPointerId) return;
      e.preventDefault();
      e.stopPropagation();

      const triggerIdx = shouldTrigger && this.isOpen ? this._selectedIndex : -1;
      this._closeAndReleasePointer(e.pointerId);

      if (triggerIdx >= 0 && this.actions[triggerIdx]) {
        const action = this.actions[triggerIdx];
        if (typeof action.onTrigger === 'function') {
          action.onTrigger(action);
        }
      }
    };

    this._on(this.triggerButton, 'pointerup', (e) => finishWheel(e, true));
    this._on(this.triggerButton, 'pointercancel', (e) => finishWheel(e, false));
    this._on(this.triggerButton, 'lostpointercapture', (e) => {
      if (e.pointerId !== this._wheelPointerId) return;
      this._closeAndReleasePointer(e.pointerId);
    });

    // 2. Fire button (visible only while Handgun is equipped)
    if (this.fireButton) {
      this._on(this.fireButton, 'pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!this.fireButton.classList.contains('is-visible')) return;
        if (this._firePointerId !== null) return;

        this._firePointerId = e.pointerId;
        try {
          this.fireButton.setPointerCapture(e.pointerId);
        } catch {
          // Ignore synthetic capture failures
        }
        this.fireButton.classList.add('is-pressed');
        if (typeof this.onFire === 'function') {
          this.onFire();
        }
      });

      const releaseFire = (e) => {
        if (e.pointerId !== this._firePointerId) return;
        e.stopPropagation();
        this._releaseFireState(e.pointerId);
      };
      this._on(this.fireButton, 'pointerup', releaseFire);
      this._on(this.fireButton, 'pointercancel', releaseFire);
      this._on(this.fireButton, 'lostpointercapture', releaseFire);
    }

    // 3. Safety resets on app switch / blur so touch states never get stuck
    const resetAll = () => {
      this._closeAndReleasePointer(this._wheelPointerId);
      this._releaseFireState(this._firePointerId);
    };
    this._on(window, 'blur', resetAll);
    this._on(document, 'visibilitychange', () => {
      if (document.hidden) resetAll();
    });
  }

  _clearHoldTimer() {
    if (this._holdTimer !== null) {
      window.clearTimeout(this._holdTimer);
      this._holdTimer = null;
    }
  }

  _openWheel() {
    this.isOpen = true;
    this._selectedIndex = -1;

    // Position the radial wheel cleanly centered around the Actions button
    this.wheelEl.style.left = `${this._originX.toFixed(1)}px`;
    this.wheelEl.style.top = `${this._originY.toFixed(1)}px`;
    this.wheelEl.classList.add('is-open');
    this.wheelEl.setAttribute('aria-hidden', 'false');
    this.backdropEl.classList.add('is-open');
    this.triggerButton.classList.add('is-wheel-open');
    this.triggerButton.setAttribute('aria-expanded', 'true');

    this._setHighlightedIndex(-1);
    this.deadzoneEl.classList.add('is-cancel');
    this.thumbIndicatorEl.style.transform = 'translate3d(-50%, -50%, 0)';

    if (typeof this.onOpenChange === 'function') {
      this.onOpenChange(true);
    }
  }

  _closeAndReleasePointer(pointerId) {
    this._clearHoldTimer();
    if (pointerId !== null && this.triggerButton) {
      try {
        if (this.triggerButton.hasPointerCapture(pointerId)) {
          this.triggerButton.releasePointerCapture(pointerId);
        }
      } catch {
        // Ignore if already released
      }
    }
    this._wheelPointerId = null;
    this.triggerButton?.classList.remove('is-pressed', 'is-wheel-open');
    this.triggerButton?.setAttribute('aria-expanded', 'false');

    if (this.isOpen) {
      this.isOpen = false;
      this._selectedIndex = -1;
      this._setHighlightedIndex(-1);
      this.wheelEl.classList.remove('is-open');
      this.wheelEl.setAttribute('aria-hidden', 'true');
      this.backdropEl.classList.remove('is-open');
      this.deadzoneEl.classList.remove('is-cancel');
      this.thumbIndicatorEl.style.transform = 'translate3d(-50%, -50%, 0)';

      if (typeof this.onOpenChange === 'function') {
        this.onOpenChange(false);
      }
    }
  }

  _releaseFireState(pointerId = null) {
    if (pointerId !== null && this.fireButton) {
      try {
        if (this.fireButton.hasPointerCapture(pointerId)) {
          this.fireButton.releasePointerCapture(pointerId);
        }
      } catch {
        // Ignore if already released
      }
    }
    this._firePointerId = null;
    this.fireButton?.classList.remove('is-pressed');
  }

  _updateSelection(dx, dy, dist) {
    const clamped = Math.min(dist, this.deadzoneRadius + 6);
    const nx = dist > 0.001 ? dx / dist : 0;
    const ny = dist > 0.001 ? dy / dist : 0;
    this.thumbIndicatorEl.style.transform = `translate3d(calc(-50% + ${(nx * clamped).toFixed(1)}px), calc(-50% + ${(ny * clamped).toFixed(1)}px), 0)`;

    if (dist < this.deadzoneRadius) {
      this.deadzoneEl.classList.add('is-cancel');
      this._setHighlightedIndex(-1);
      return;
    }

    this.deadzoneEl.classList.remove('is-cancel');

    const pointerAngleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
    let matched = -1;
    let closestEdgeDist = Infinity;
    const edgeMarginDeg = 14;

    for (let i = 0; i < this._wedgeLayout.length; i += 1) {
      const slot = this._wedgeLayout[i];
      const halfSpan = (slot.startDeg - slot.endDeg) / 2;
      const diff = Math.abs(normalizeAngleDeg(pointerAngleDeg - slot.midDeg));

      if (diff <= halfSpan) {
        matched = i;
        break;
      }
      if (diff <= halfSpan + edgeMarginDeg && diff - halfSpan < closestEdgeDist) {
        closestEdgeDist = diff - halfSpan;
        matched = i;
      }
    }

    this._setHighlightedIndex(matched);
  }

  _setHighlightedIndex(index) {
    if (index === this._selectedIndex) return;
    this._selectedIndex = index;

    if (index >= 0 && typeof navigator !== 'undefined' && navigator.vibrate) {
      try {
        navigator.vibrate(8);
      } catch {
        // Ignore vibration API restrictions
      }
    }

    for (let i = 0; i < this._wedgeEls.length; i += 1) {
      const isHighlighted = i === index;
      const layout = this._wedgeLayout[i];
      const wedge = this._wedgeEls[i];
      const item = this._itemEls[i];

      wedge.classList.toggle('is-highlighted', isHighlighted);
      item.classList.toggle('is-highlighted', isHighlighted);

      if (isHighlighted && layout) {
        const tx = (layout.cos * 6).toFixed(1);
        const ty = (layout.sin * 6).toFixed(1);
        wedge.style.transform = `translate3d(${tx}px, ${ty}px, 0)`;
        item.style.transform = `translate3d(calc(-50% + ${tx}px), calc(-50% + ${ty}px), 0) scale(1.06)`;
      } else {
        wedge.style.transform = 'translate3d(0px, 0px, 0px)';
        item.style.transform = 'translate3d(-50%, -50%, 0) scale(1)';
      }
    }
  }

  dispose() {
    this._clearHoldTimer();
    this._closeAndReleasePointer(this._wheelPointerId);
    this._releaseFireState(this._firePointerId);
    for (const unbind of this._bound) unbind();
    this._bound.length = 0;
    this.backdropEl?.remove();
    this.wheelEl?.remove();
  }
}
