// Runs the pose model away from the page's main thread, so the camera keeps capturing smoothly.
// Classic worker on purpose: the MediaPipe loader needs importScripts.
let lm = null;
onmessage = async e => {
  const { id, init, bmp } = e.data;
  try {
    if (init) {
      const lib = await import(init.lib);
      lm = await lib.PoseLandmarker.createFromOptions({ wasmLoaderPath: init.loader, wasmBinaryPath: init.wasm },
        { baseOptions: { modelAssetBuffer: init.model, delegate: 'CPU' }, runningMode: 'IMAGE', numPoses: 1, minPoseDetectionConfidence: .35, minPosePresenceConfidence: .35 });
      return postMessage({ id, ok: true });
    }
    const L = lm.detect(bmp).landmarks[0]; bmp.close();
    postMessage({ id, ok: true, L: L ? L.map(p => [p.x, p.y, p.visibility ?? 1]) : null });
  } catch (err) { bmp?.close?.(); postMessage({ id, ok: false, error: String(err && err.message || err) }); }
};
