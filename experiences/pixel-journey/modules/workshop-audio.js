// Optional, gesture-activated sound. All buffers are short and reused.
// Nothing is allocated or downloaded when the workshop is muted.
export function workshopAudio(button, icon) {
  let context,
    steps,
    bed,
    ambience,
    enabled = false,
    quiet = false,
    night = false,
    last = -1;
  const Audio = window.AudioContext;
  button.hidden = !Audio;
  function label() {
    const title = enabled ? "关闭工坊声音" : "开启工坊声音";
    button.title = title;
    button.setAttribute("aria-label", title);
    button.setAttribute("aria-pressed", String(enabled));
    button.innerHTML = icon(enabled ? "volume" : "silent");
  }
  label();
  function buffer(duration, fn) {
    const hz = 24000,
      b = context.createBuffer(1, Math.ceil(hz * duration), hz);
    const a = b.getChannelData(0);
    for (let i = 0; i < a.length; i++) a[i] = fn(i / hz);
    return b;
  }
  function shoe(frequency, amplitude) {
    let low = 0;
    return buffer(0.17, (t) => {
      low += (Math.random() * 2 - 1 - low) * 0.3;
      const phase = 2 * Math.PI * frequency * (t + 0.008 * (1 - Math.exp(-35 * t)));
      const envelope = Math.min(1, t / 0.006) * Math.exp(-37 * t);
      return amplitude * envelope * (Math.sin(phase) + 0.16 * Math.sin(1.66 * phase) + low * 1.33);
    });
  }
  function weather(rain) {
    let low = 0,
      slow = 0,
      high = 0;
    return buffer(4, (t) => {
      const a = Math.random() * 2 - 1;
      low += (a - low) * 0.065;
      slow += (low - slow) * 0.011;
      high += (a - high) * 0.48;
      return (
        ((low - slow) * 0.033 + (high - low) * (rain ? 0.012 : 0.003)) *
        (0.8 + 0.2 * Math.sin((Math.PI * t) / 2)) *
        Math.min(1, t * 40, (4 - t) * 40)
      );
    });
  }
  function sync() {
    if (!context) return;
    if (!enabled || quiet) {
      context.suspend().catch(() => {});
      return;
    }
    context.resume().catch(() => {});
    if (bed?.buffer === ambience[Number(night)]) return;
    bed?.stop();
    bed = context.createBufferSource();
    bed.loop = true;
    bed.buffer = ambience[Number(night)];
    bed.connect(context.destination);
    bed.start();
  }
  button.addEventListener("click", () => {
    if (!context) {
      context = new Audio();
      // Short wood transients. Stairs are attenuated 12.4 dB from the original
      // foley with no sustained metallic overtone.
      steps = { upper: shoe(100, 0.022), lower: shoe(86, 0.02), stairs: shoe(138, 0.035 * 0.24) };
      ambience = [weather(false), weather(true)];
    }
    enabled = !enabled;
    label();
    sync();
  });
  return {
    setTheme(dark) {
      night = dark;
      sync();
    },
    pause(value) {
      if (quiet !== value) {
        quiet = value;
        sync();
      }
    },
    step(floor) {
      if (!enabled || quiet || context.currentTime - last < 0.137) return;
      last = context.currentTime;
      const node = context.createBufferSource();
      node.buffer = steps[floor];
      node.playbackRate.value = 0.95 + 0.1 * Math.random();
      node.connect(context.destination);
      node.start();
    },
    dispose() {
      bed?.stop();
      context?.close().catch(() => {});
    },
  };
}
