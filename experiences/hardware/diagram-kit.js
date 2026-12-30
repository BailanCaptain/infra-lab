const ROLE_CHANNEL = {
  gold: 'weight',
  violet: 'kv',
  sage: 'token',
  copper: 'comm',
  jade: 'token',
  paper: 'neutral',
};

/**
 * Architectural Hierarchy Stepper (replaces legacy brown-oval 2D SVG flowchart).
 * Preserves full interactive node picking (`onPick(id)`), keyboard navigation, and
 * dual-theme Archival Alabaster / Anodized Obsidian legibility.
 */
export function drawDiagram(host, { title, note, nodes, selected, onPick }) {
  if (!host) return;
  host.replaceChildren();

  const isScaleIndex = nodes.some((n) => typeof n.code === 'string' && /^\d{2}$/.test(n.code));
  const heading = document.createElement('div');
  heading.className = 'diagram-heading';
  const headingText = document.createElement('span');
  headingText.textContent = title || '硬件拆解层级';
  const countTag = document.createElement('span');
  countTag.className = 'diagram-count';
  countTag.textContent = isScaleIndex ? `${nodes.length} 级直达` : `${nodes.length} 项部件`;
  heading.append(headingText, countTag);
  host.append(heading);

  const list = document.createElement('div');
  list.className = isScaleIndex ? 'arch-stepper is-compact-scale' : 'arch-stepper';
  list.setAttribute('role', 'list');
  list.setAttribute('aria-label', title || '硬件层级结构');

  for (let idx = 0; idx < nodes.length; idx += 1) {
    const n = nodes[idx];
    const isSel = n.id === selected?.id;
    const ch = ROLE_CHANNEL[n.role] || 'neutral';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `diagram-node arch-step-row${isSel ? ' is-selected' : ''}`;
    btn.dataset.diagramId = n.id;
    btn.dataset.channel = ch;
    btn.setAttribute('role', 'listitem');
    btn.setAttribute('aria-label', n.label);
    if (isSel) btn.setAttribute('aria-current', 'step');

    const indexEl = document.createElement('span');
    indexEl.className = 'arch-step-idx';
    indexEl.textContent = n.code ?? String(idx + 1).padStart(2, '0');

    const body = document.createElement('span');
    body.className = 'arch-step-body';

    const titleEl = document.createElement('b');
    titleEl.className = 'arch-step-title';
    titleEl.textContent = n.label;
    body.append(titleEl);

    if (n.sub) {
      const subEl = document.createElement('small');
      subEl.className = 'arch-step-sub';
      subEl.textContent = n.sub;
      body.append(subEl);
    }

    const arrowEl = document.createElement('span');
    arrowEl.className = 'arch-step-arrow';
    arrowEl.setAttribute('aria-hidden', 'true');
    arrowEl.textContent = isSel ? '●' : '→';

    btn.append(indexEl, body, arrowEl);
    btn.addEventListener('click', () => onPick?.(n.id));
    list.append(btn);
  }

  host.append(list);

  if (note) {
    const p = document.createElement('p');
    p.className = 'diagram-note';
    p.textContent = note;
    host.append(p);
  }
}
