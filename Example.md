```js
const attributes = { alpha: true, antialias: false, depth: false, stencil: false };
  if (!element.getContext('webgl2', attributes)) {
    showError('WebGL 2 is unavailable. Enable graphics acceleration in VS Code to view the treemap.');
    return;
  }

  element.addEventListener('webglcontextlost', event => {
    event.preventDefault();
    showError('WebGL 2 context lost. Waiting for graphics to recover…');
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
```

Explanations:
`webgl2`: Hardware-accelerated Rendering API ...
`addEventListener`: EventListener, Events
`event => { }`: Lambda
`setCameraLookAt`: Virtual Camera Model
`defaultTreemap`: Treemap
`Color`: Color Model