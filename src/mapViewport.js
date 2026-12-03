// Runs inside the map webview. All inputs are local DOM events and SVG bounds.
function initializeMapViewport() {
  const plot = document.querySelector('.plot');
  const canvas = plot.closest('.canvas');
  const bounds = plot.viewBox.baseVal;
  const graphWidth = bounds.width, graphHeight = bounds.height;
  let centerX = graphWidth / 2, centerY = graphHeight / 2, zoom = 1;
  let scale = 1, drag, suppressClick = false;
  const clamp = (n, low, high) => Math.max(low, Math.min(n, high));

  function paint() {
    const { width, height } = canvas.getBoundingClientRect();
    if (!width || !height) return;
    scale = Math.min(width / graphWidth, height / graphHeight) * zoom;
    centerX = clamp(centerX, 0, graphWidth);
    centerY = clamp(centerY, 0, graphHeight);
    const w = width / scale, h = height / scale;
    plot.setAttribute('viewBox', [centerX - w / 2, centerY - h / 2, w, h].join(' '));
  }

  function zoomAt(factor, clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const x = (clientX ?? rect.left + rect.width / 2) - rect.left - rect.width / 2;
    const y = (clientY ?? rect.top + rect.height / 2) - rect.top - rect.height / 2;
    const next = clamp(zoom * factor, .25, Math.max(8, 4 * zoom / scale));
    // Keep the graph point under the pointer fixed as its scale changes.
    centerX += x / scale * (1 - zoom / next);
    centerY += y / scale * (1 - zoom / next);
    zoom = next;
    paint();
  }

  function reset() {
    centerX = graphWidth / 2;
    centerY = graphHeight / 2;
    zoom = 1;
    paint();
  }

  new ResizeObserver(paint).observe(canvas);
  document.getElementById('zoom-in').addEventListener('click', () => zoomAt(1.4));
  document.getElementById('zoom-out').addEventListener('click', () => zoomAt(1 / 1.4));
  document.getElementById('zoom-reset').addEventListener('click', reset);
  canvas.addEventListener('wheel', event => {
    event.preventDefault();
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? canvas.clientHeight : 1;
    zoomAt(Math.exp(-clamp(event.deltaY * unit, -300, 300) / 420), event.clientX, event.clientY);
  }, { passive: false });

  canvas.addEventListener('pointerdown', event => {
    if (!event.isPrimary || (event.button !== 0 && event.button !== 1)) return;
    suppressClick = false;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
    if (event.button === 1) event.preventDefault();
  });
  canvas.addEventListener('dragstart', event => event.preventDefault());
  canvas.addEventListener('pointermove', event => {
    if (drag?.id !== event.pointerId || !event.buttons) return;
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    if (!drag.moved) {
      canvas.setPointerCapture(event.pointerId);
      canvas.focus({ preventScroll: true });
      canvas.classList.add('panning');
      drag.moved = true;
    }
    centerX -= dx / scale;
    centerY -= dy / scale;
    drag.x = event.clientX;
    drag.y = event.clientY;
    paint();
  });
  function endDrag(event) {
    if (drag?.id !== event.pointerId) return;
    suppressClick = drag.moved;
    drag = undefined;
    canvas.classList.remove('panning');
  }
  window.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('lostpointercapture', event => {
    if (event.target === canvas) endDrag(event);
  });
  canvas.addEventListener('click', event => {
    if (!suppressClick || !event.detail) return;
    event.preventDefault();
    event.stopPropagation();
  }, true);

  canvas.addEventListener('keydown', event => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    switch (event.key) {
      case '+': case '=': zoomAt(1.4); break;
      case '-': zoomAt(1 / 1.4); break;
      case '0': case 'Home': reset(); break;
      case 'ArrowLeft': centerX -= 48 / scale; break;
      case 'ArrowRight': centerX += 48 / scale; break;
      case 'ArrowUp': centerY -= 48 / scale; break;
      case 'ArrowDown': centerY += 48 / scale; break;
      default: return;
    }
    event.preventDefault();
    paint();
  });
  canvas.addEventListener('focusin', event => {
    const card = event.target.closest('.card:focus-visible');
    if (!card) return;
    const r = card.getBoundingClientRect(), view = canvas.getBoundingClientRect();
    if (r.left < view.left || r.top < view.top || r.right > view.right || r.bottom > view.bottom) {
      const box = card.closest('foreignObject').getBBox();
      centerX = box.x + box.width / 2;
      centerY = box.y + box.height / 2;
      paint();
    }
  });
  paint();
}

module.exports = { initializeMapViewport };
