// 真机相机能力探测：加载到 App 里通过 CDP 调用
window.__probeCaps = async () => {
  const out = {};
  // 1) 枚举设备
  try {
    const devs = await navigator.mediaDevices.enumerateDevices();
    out.devices = devs.map((d) => ({ kind: d.kind, label: d.label, id: d.deviceId.slice(0, 12) }));
  } catch (e) { out.devicesErr = String(e); }

  // 2) 打开前置，读 track 能力
  let stream = null;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 960 }, frameRate: { ideal: 30 } },
    });
    const t = stream.getVideoTracks()[0];
    const s = t.getSettings ? t.getSettings() : {};
    out.settings = { w: s.width, h: s.height, fps: s.frameRate, facing: s.facingMode, aspect: s.aspectRatio };
    const c = t.getCapabilities ? t.getCapabilities() : {};
    out.caps = {
      width: c.width, height: c.height, aspectRatio: c.aspectRatio,
      frameRate: c.frameRate,
      zoom: c.zoom,                      // {min,max,step}
      facingMode: c.facingMode,
      focusMode: c.focusMode,
      exposureMode: c.exposureMode,
      whiteBalanceMode: c.whiteBalanceMode,
      torch: c.torch,
      resizeMode: c.resizeMode,
    };
    out.label = t.label;
    out.readyState = t.readyState;
  } catch (e) {
    out.openErr = String(e && e.message || e);
  } finally {
    if (stream) stream.getTracks().forEach((x) => x.stop());
  }
  return out;
};
