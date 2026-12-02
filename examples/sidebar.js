import { gloperate, initialize, Visualization } from 'treemap-renderer';
import { defaultTreemap } from './defaultTreemap';
import './sidebar.css';

const element = document.querySelector('canvas');
const status = document.getElementById('status');
const vscode = acquireVsCodeApi();

function showError(message) {
  element.hidden = true;
  status.textContent = message;
}

function render() {
  const attributes = { alpha: true, antialias: false, depth: false, stencil: false };
  if (!element.getContext('webgl2', attributes)) {
    showError('WebGL 2 is unavailable. Enable graphics acceleration in VS Code to view the treemap.');
    return;
  }

  element.addEventListener('webglcontextlost', event => {
    event.preventDefault();
    showError('WebGL 2 context lost. Waiting for graphics to recover…');
  });
  element.addEventListener('webglcontextrestored', event => {
    // The renderer caches GPU buffers across restores. Start it in a fresh document.
    event.stopImmediatePropagation();
    vscode.postMessage({ type: 'contextRestored' });
  });

  const canvas = initialize(element, attributes, new gloperate.Color([0, 0, 0, 0]));
  const visualization = new Visualization();
  visualization.configuration = defaultTreemap();
  const { renderer } = visualization;
  canvas.renderer = renderer;
  renderer.setCameraLookAt(1.3, 2.95, 2, 0, 0, 0.1);
  renderer.setCameraFovy(41);
  visualization.update();
  renderer.invalidate();

  // Wheel zoom needs a point on the map to anchor the camera.
  element.addEventListener('wheel', event => {
    const scale = window.devicePixelRatio;
    if (renderer.idAt(event.offsetX * scale, event.offsetY * scale) === undefined) {
      event.stopImmediatePropagation();
    }
  }, { capture: true, passive: true });
}

try {
  render();
} catch (error) {
  console.error('Software treemap initialization failed', error);
  showError('The software treemap could not be rendered. See the webview developer console for details.');
}
