// For public/rtcprobe.js, where a browser hands over a connection's compressed frames only in
// a worker: each frame's kind, type and bytes are passed back to the page.
onrtctransform = (e) => {
  const reader = e.transformer.readable.getReader(), kind = (e.transformer.options || {}).kind || '';
  (async () => {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      const data = value.data.slice(0);
      postMessage({ kind, type: value.type || '', timestamp: value.timestamp || 0, data }, [data]);
    }
  })().catch(() => {});
};
