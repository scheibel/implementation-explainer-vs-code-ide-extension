const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runInNewContext } = require('node:vm');
const { initializeMapViewport } = require('../src/mapViewport');

test('viewport fits both pane dimensions and preserves the zoom anchor and pan across a resize', () => {
  const size = { width: 200, height: 400, left: 0, top: 0 };
  const handlers = new Map(), buttons = new Map();
  const canvas = {
    addEventListener: (type, fn) => handlers.set(type, fn),
    getBoundingClientRect: () => size,
    classList: { add() {}, remove() {} },
    setPointerCapture() {}, focus() {}
  };
  let view, resize;
  const plot = { closest: () => canvas, viewBox: { baseVal: { width: 400, height: 200 } },
    setAttribute(name, value) { assert.equal(name, 'viewBox'); view = value.split(' ').map(Number); } };
  runInNewContext('(' + initializeMapViewport.toString() + ')()', {
    document: { querySelector: () => plot, getElementById: id => ({ addEventListener: (_, fn) => buttons.set(id, fn) }) },
    window: { addEventListener: (type, fn) => handlers.set(type, fn) },
    ResizeObserver: class { constructor(fn) { resize = fn; } observe() {} }
  });
  const world = (x, y) => [view[0] + x / size.width * view[2], view[1] + y / size.height * view[3]];
  assert.deepEqual(view, [0, -300, 400, 800]);
  size.width = 800;
  size.height = 200;
  resize();
  assert.deepEqual(view, [-200, 0, 800, 200]);

  const anchor = world(310, 80);
  handlers.get('wheel')({ deltaY: -120, deltaMode: 0, clientX: 310, clientY: 80, preventDefault() {} });
  const after = world(310, 80);
  assert.ok(Math.hypot(anchor[0] - after[0], anchor[1] - after[1]) < 1e-8);
  assert.ok(view[2] < 800);
  const old = [...view];
  const mouse = { pointerId: 1, isPrimary: true, button: 0, buttons: 1, clientX: 310, clientY: 80 };
  handlers.get('pointerdown')(mouse);
  handlers.get('pointermove')({ ...mouse, clientX: 340 });
  handlers.get('pointerup')(mouse);
  assert.ok(view[0] < old[0]);
  assert.equal(view[2], old[2]);
  let suppressed = false;
  const click = { detail: 1, preventDefault() { suppressed = true; }, stopPropagation() {} };
  handlers.get('click')(click);
  assert.ok(suppressed);
  suppressed = false;
  handlers.get('pointerdown')(mouse);
  handlers.get('pointerup')(mouse);
  handlers.get('click')(click);
  assert.equal(suppressed, false);

  const center = world(400, 100);
  size.height = 400;
  resize();
  assert.deepEqual(world(400, 200), center);
  buttons.get('zoom-reset')();
  assert.deepEqual(view, [0, 0, 400, 200]);
});
