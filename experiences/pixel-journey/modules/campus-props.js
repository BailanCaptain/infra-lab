// Cut lines in the world atlas. The same silhouettes also supply the small
// directory pictures, so the foreground and the guide agree at either hour.
const machines = [
  [
    1092, 462, 1131, 445, 1131, 409, 1142, 403, 1142, 376, 1161, 362, 1235, 393, 1235, 448, 1257, 456, 1257,
    490, 1230, 504, 1220, 525, 1092, 480,
  ],
  [
    868, 333, 926, 306, 964, 298, 1027, 312, 1066, 331, 1066, 400, 1046, 410, 1002, 393, 1002, 411, 962, 431,
    920, 411, 920, 395, 889, 400, 868, 391,
  ],
  [
    727, 286, 745, 278, 745, 248, 759, 236, 759, 181, 777, 176, 840, 203, 840, 251, 865, 262, 865, 307, 824,
    298, 824, 317, 774, 336, 727, 314,
  ],
  [
    288, 567, 314, 554, 333, 567, 333, 597, 368, 594, 388, 602, 388, 611, 433, 635, 433, 647, 399, 667, 288,
    622,
  ],
  [533, 594, 618, 537, 691, 558, 691, 604, 667, 616, 667, 632, 644, 645, 644, 661, 608, 673, 533, 644],
  [912, 700, 976, 667, 1065, 704, 1065, 753, 1004, 795, 912, 752],
  [
    735, 809, 767, 790, 794, 802, 794, 753, 834, 727, 873, 750, 873, 775, 900, 760, 940, 780, 940, 858, 867,
    892, 838, 866, 791, 899, 735, 869,
  ],
  [
    483, 663, 508, 650, 533, 663, 533, 720, 558, 729, 558, 707, 579, 702, 632, 728, 632, 753, 677, 771, 677,
    806, 646, 824, 527, 772, 527, 742, 506, 750, 481, 730,
  ],
];

function trace(ctx, points) {
  ctx.beginPath();
  ctx.moveTo(points[0], points[1]);
  for (let i = 2; i < points.length; i += 2) ctx.lineTo(points[i], points[i + 1]);
  ctx.closePath();
}

function drawStationIcon(canvas, act, atlas) {
  const contour = machines[act - 1];
  const xs = contour.filter((_, i) => i % 2 === 0),
    ys = contour.filter((_, i) => i % 2 === 1);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2,
    cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) + 5;
  const k = canvas.width / span;
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.save();
  ctx.setTransform(k, 0, 0, k, canvas.width / 2 - cx * k, canvas.height / 2 - cy * k);
  trace(ctx, contour);
  ctx.clip();
  ctx.drawImage(atlas, 0, 0);
  ctx.restore();
}

// Only the small actor canvas needs depth masking. Do not composite another
// full-resolution copy of the world on every step.
const obstacles = [
  [
    561,
    532,
    [
      483, 493, 492, 475, 484, 464, 516, 445, 538, 441, 549, 426, 581, 431, 608, 448, 628, 475, 618, 494, 598,
      497, 563, 526, 567, 537, 594, 540, 594, 556, 565, 568, 530, 562, 527, 535, 552, 529, 544, 512, 522, 500,
      500, 512,
    ],
  ],
  [593, 607, machines[4]],
  [763, 673, [691, 666, 780, 607, 848, 637, 848, 690, 761, 744, 692, 715]],
  [990, 739, machines[5]],
  [839, 811, machines[6]],
  [587, 761, machines[7]],
];

function cutout(ctx, hero, under) {
  const { x, y, floor } = hero;
  ctx.save();
  ctx.globalCompositeOperation = "destination-out";
  ctx.fillStyle = "black";
  if (floor === "lower") {
    for (const [cx, cy, shape] of obstacles) {
      if (Math.abs(cx - x) > 146 || y > cy || y < cy - 120) continue;
      trace(ctx, shape);
      ctx.fill();
    }
    if (under) {
      for (const [px, py] of [
        [635, 520],
        [790, 583],
        [945, 656],
        [1108, 734],
      ]) {
        if (y >= py || y < py - 98 || Math.abs(x - px) > 44) continue;
        ctx.fillRect(px - 13, py - 86, 26, 82);
        ctx.fillRect(px - 21, py - 18, 42, 23);
        ctx.fillRect(px - 20, py - 93, 40, 14);
      }
    }
  } else {
    ctx.lineWidth = 3;
    ctx.beginPath();
    if (floor === "stairs") {
      ctx.moveTo(353, 553);
      ctx.lineTo(571, 320);
    } else {
      ctx.moveTo(572, 321);
      ctx.lineTo(1143, 570);
    }
    ctx.stroke();
  }
  ctx.restore();
}

export function registerCampusProps(pj) {
  pj.CampusProps = { drawStationIcon, cutout };
}
