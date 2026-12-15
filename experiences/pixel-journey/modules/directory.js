const paths = {
  benchmark: '<path d="M3 3v18h18M7 16v-4m5 4V8m5 8V6M6 8l5-5 3 2 6-3"/>',
  request: '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="m7 8 2.5 2.5L7 13m5-1h4m-4 5v3m-4 0h8"/>',
  network: '<rect x="8" y="3" width="8" height="5" rx="1"/><path d="M12 8v4m-7 4v-4h14v4"/><rect x="2" y="16" width="6" height="5" rx="1"/><rect x="16" y="16" width="6" height="5" rx="1"/>',
  hardware: '<rect x="5" y="5" width="14" height="14" rx="2"/><path d="M9 9h6v6H9zM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3"/>',
  enter: '<path d="M6 4l13 8-13 8z"/>',
  text: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/>',
  fold: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M9 4v16M16 9l-3 3 3 3"/>',
  search: '<circle cx="10.5" cy="10.5" r="7"/><path d="M16 16l4.5 4.5"/>',
  right: '<path d="m9 6 6 6-6 6"/>',
  play: '<path d="M5 10v5m4-10v14m5-12v10m4-8v6"/>',
  wiki: '<path d="M12 6.5C9.5 4 5 3.8 2.5 5v14c2.5-1.1 7-1 9.5 1 2.5-2 7-2.1 9.5-1V5C19 3.8 14.5 4 12 6.5V20"/>',
  exit: '<path d="M6 18 18 6M7 6h11v11"/>',
  pin: '<path d="M19.5 10c0 5.5-7.5 11.5-7.5 11.5S4.5 15.5 4.5 10a7.5 7.5 0 1 1 15 0Z"/><circle cx="12" cy="10" r="2.5"/>',
  layers: '<path d="m12 3 10 5-10 5L2 8l10-5ZM2 12.5l10 5 10-5M2 17l10 5 10-5"/>',
  focus: '<circle cx="12" cy="12" r="7.5"/><circle cx="12" cy="12" r="2"/><path d="M2 12h3m14 0h3M12 2v3m0 14v3"/>',
  map: '<path d="m3 5 6-2 6 2 6-2v16l-6 2-6-2-6 2zM9 3v16m6-14v16"/>',
  back: '<path d="M20 12H4m6-6-6 6 6 6"/>',
  compare: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M12 3v18"/>',
  mouse: '<rect x="5" y="2" width="14" height="20" rx="7"/><path d="M12 6v4"/>'
};

export function icon(name) {
  return `<svg class="icon ${name}" viewBox="0 0 24 24" aria-hidden="true">${paths[name]}</svg>`;
}

const padded = n => String(n).padStart(2, "0");

export function mountDirectory(shell, spine, props, onSelect, onHover) {
  const acts = spine.ACTS_DATA;
  const total = spine.TOTAL_STOPS;
  shell.insertAdjacentHTML("afterbegin", `
    <aside id="directory" aria-label="工坊章节">
      <header class="directory-head">
        <h1>硅基算力工坊</h1>
        <button type="button" id="foldDirectory" aria-label="收起目录" title="收起目录">${icon("fold")}</button>
      </header>
      <label class="chapter-search">
        ${icon("search")}
        <input id="chapterQuery" type="search" placeholder="查找章节" aria-label="查找章节" aria-keyshortcuts="/" />
        <kbd>/</kbd>
      </label>
      <div class="directory-meta">
        <strong>章节目录</strong>
        <span id="directoryCount" role="status"></span>
      </div>
      <nav id="chapterList" aria-label="八幕四十章">
        <p id="emptySearch" hidden>没有匹配的章节</p>
      </nav>
      <footer class="chapter-foot">
        <div>本章思考 <span id="chapterPosition"></span></div>
        <p id="chapterQuestion"></p>
        <a id="readChapter">${icon("wiki")}阅读本章${icon("exit")}</a>
      </footer>
    </aside>
    <button type="button" id="openDirectory" aria-label="展开目录" title="展开目录" hidden>${icon("fold")}</button>
  `);

  const panel = shell.querySelector("#directory");
  const list = panel.querySelector("#chapterList");
  const input = panel.querySelector("#chapterQuery");
  const fold = panel.querySelector("#foldDirectory");
  const open = shell.querySelector("#openDirectory");
  const link = panel.querySelector("#readChapter");
  const count = panel.querySelector("#directoryCount");
  const empty = panel.querySelector("#emptySearch");
  let currentAct = 1;
  let expanded = 1;
  let selectedRow;
  const groups = acts.map(({act, shortName, stops}) => {
    const group = document.createElement("section");
    group.innerHTML = `
      <button type="button" class="act-heading" aria-controls="chapterGroup${act}">
        <canvas width="96" height="96" aria-hidden="true"></canvas>
        <span class="act-number">${padded(act)}</span>
        <span class="act-name">${shortName}</span>
        <span class="act-size">${stops.length} 章</span>
        ${icon("right")}
      </button>
      <div class="chapter-group" id="chapterGroup${act}"></div>`;
    const heading = group.querySelector(".act-heading");
    const body = group.querySelector(".chapter-group");
    const canvas = heading.querySelector("canvas");
    const rows = stops.map(stop => {
      const row = document.createElement("button");
      row.type = "button";
      row.className = "chapter-row";
      row.title = stop.title;
      row.innerHTML = `<small>第 ${padded(stop.num)} 章</small><span></span>${icon("enter")}${icon("play")}`;
      const name = stop.shortTitle || stop.title.split("：")[0];
      row.querySelector("span").textContent = name;
      row.addEventListener("click", () => {
        if (input.getRootNode().activeElement === input) row.focus({preventScroll: true});
        onSelect(act, stop);
      });
      body.append(row);
      const keywords = [name, stop.title, stop.id].join(" ").toLowerCase();
      return {stop, row, keywords};
    });
    group.addEventListener("mouseenter", () => onHover(act));
    group.addEventListener("mouseleave", () => onHover(null));
    heading.addEventListener("click", () => {
      const collapse = expanded === act && !input.value;
      input.value = "";
      expanded = collapse ? null : act;
      refresh();
      heading.scrollIntoView({block:"nearest"});
    });
    list.append(group);
    return {act, shortName, group, heading, body, rows, canvas};
  });

  function refresh() {
    const query = input.value.trim().toLowerCase().replace(/^第\s*(\d+)\s*章$/, "$1");
    const numeric = /^\d{1,2}$/.test(query);
    const matchesChapter = ({stop, keywords}) => numeric ? stop.num === Number(query) : keywords.includes(query);
    const byGroup = !numeric && !groups.some(g => g.rows.some(matchesChapter));
    let matches = 0;
    let visibleRows = 0;
    for (const {act, shortName, group, heading, body, rows} of groups) {
      let found = 0;
      for (const item of rows) {
        item.row.hidden = byGroup ? !shortName.toLowerCase().includes(query) : !matchesChapter(item);
        if (!item.row.hidden) found++;
      }
      matches += found;
      group.hidden = !found;
      body.hidden = !query && expanded !== act;
      heading.setAttribute("aria-expanded", String(!body.hidden));
      if (!body.hidden) visibleRows += found;
    }
    list.classList.toggle("compact", visibleRows > 5);
    empty.hidden = matches !== 0;
    count.textContent = query ? `找到 ${matches} 章` : `${acts.length} 幕 · ${total} 章`;
  }

  function revealCurrent() {
    if (!panel.hidden && !input.value && currentAct === expanded) {
      selectedRow?.scrollIntoView({block: "nearest"});
    }
  }

  function select(act, stop, reveal) {
    currentAct = act;
    if (reveal) {
      expanded = act;
      input.value = "";
      refresh();
    }
    const group = groups.find(g => g.act === act);
    const {row} = group.rows.find(r => r.stop.id === stop.id);
    selectedRow?.removeAttribute("aria-current");
    selectedRow = row;
    row.setAttribute("aria-current", "step");
    for (const g of groups) g.heading.classList.toggle("current", g === group);
    panel.querySelector("#chapterPosition").textContent = `${padded(stop.num)} / ${total}`;
    panel.querySelector("#chapterQuestion").textContent = stop.prompt || stop.coreQuestion.split("？")[0] + "？";
    link.href = "#/wiki/" + stop.id;
    link.title = stop.title;
    revealCurrent();
  }

  function toggle(show) {
    panel.hidden = !show;
    open.hidden = show;
    shell.classList.toggle("directory-closed", !show);
    (show ? fold : open).focus({preventScroll:true});
    if (show) revealCurrent();
  }

  fold.addEventListener("click", () => toggle(false));
  open.addEventListener("click", () => toggle(true));
  input.addEventListener("input", () => {
    refresh();
    list.scrollTop = 0;
  });
  input.addEventListener("keydown", event => {
    if (event.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      input.value = "";
      expanded = currentAct;
      refresh();
      input.blur();
      revealCurrent();
    } else if (event.key === "Enter") {
      event.preventDefault();
      list.querySelector(".chapter-group:not([hidden]) .chapter-row:not([hidden])")?.click();
    }
  });
  refresh();
  return {
    select,
    revealCurrent,
    focusSearch() {
      if (panel.hidden) toggle(true);
      input.focus();
      input.select();
    },
    drawIcons(atlas) {
      for (const {canvas, act} of groups) props.drawStationIcon(canvas, act, atlas);
    }
  };
}
