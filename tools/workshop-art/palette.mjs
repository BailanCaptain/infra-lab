// Limit the number of near-identical colours introduced by lighting passes.
// Split at the weighted mean in sRGB, giving more weight to rare details like
// signal lamps. No dithering, and never touch transparency or collision masks.
export function indexColors({ snap: { buf } }, count) {
  const histogram = new Map();
  for (const c of buf) {
    if (c >>> 24 === 255) histogram.set(c, (histogram.get(c) ?? 0) + 1);
  }
  if (histogram.size <= count) return;
  function box(colors) {
    const sum = [0, 0, 0],
      squares = [0, 0, 0];
    let total = 0;
    for (const { rgb, weight } of colors) {
      total += weight;
      for (let i = 0; i < 3; i++) {
        const f = weight * rgb[i];
        sum[i] += f;
        squares[i] += rgb[i] * f;
      }
    }
    const mean = sum.map((value) => value / total);
    const error = squares.map((v, i) => v - mean[i] * sum[i]);
    const cost = Math.max(...error);
    return { colors, cost, axis: error.indexOf(cost), mean };
  }
  const items = Array.from(histogram, ([word, frequency]) => ({
    word,
    rgb: [word & 255, (word >> 8) & 255, (word >> 16) & 255],
    weight: frequency ** 0.65,
  }));
  const groups = [box(items.slice())];
  while (groups.length < count) {
    let highest = 0;
    for (let i = 1; i < groups.length; i++) {
      if (groups[i].cost > groups[highest].cost) highest = i;
    }
    const { colors, axis, mean } = groups[highest];
    const left = [],
      right = [];
    for (const color of colors) {
      (color.rgb[axis] < mean[axis] ? left : right).push(color);
    }
    groups[highest] = box(left);
    groups.push(box(right));
  }
  const palette = groups.map(({ mean }) => mean.map(Math.round));
  for (const {
    word,
    rgb: [r, g, b],
  } of items) {
    let error = Infinity,
      best = 0;
    for (const [red, green, blue] of palette) {
      const distance = (r - red) ** 2 + (g - green) ** 2 + (b - blue) ** 2;
      if (distance < error) {
        best = 0xff000000 + (blue << 16) + (green << 8) + red;
        error = distance;
        if (error === 0) break;
      }
    }
    histogram.set(word, best);
  }
  for (let i = 0; i < buf.length; i++) {
    if (buf[i] >>> 24 === 255) buf[i] = histogram.get(buf[i]);
  }
}
