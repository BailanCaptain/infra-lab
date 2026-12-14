import { expect, it } from "vitest";
import { extractHtml, fetchDrop, publicAddress } from "./drop-fetch";

it("extracts static content, code and tables while reporting unread media", () => {
  const result = extractHtml(
    "<html><nav>menu</nav><main><h1>缓存资料</h1><p>这是足够长的正文，解释缓存和队列之间的关系。".repeat(1) +
      '缓存需要版本条件和明确的来源，不能因为上传时间较晚就推翻现有结论。阅读材料后需要保存实际正文和链接。</p><pre>run --cache</pre><table><tr><th>版本</th><th>值</th></tr><tr><td>v1</td><td>2</td></tr></table><img src="x.png" alt="分组图"><script>secret()</script><a href="/docs">官方文档</a></main></html>',
    "https://example.com/page",
  );
  expect(result.text).toContain("| 版本 | 值 |\n| --- | --- |\n| v1 | 2 |");
  expect(result.text).toContain("run --cache");
  expect(result.text).not.toContain("secret()");
  expect(result.text).not.toContain("menu");
  expect(result.text).toContain("https://example.com/docs");
  expect(result.omissions.join()).toContain("未解析");
  expect(() => extractHtml('<div id="app"></div>', "https://example.com")).toThrow("正文不足");
});

it("collapses multi-paragraph HTML table cells into contiguous GFM rows with header separator", () => {
  const html =
    "<html><main><h1>Mooncake Hybrid Attention 配置表</h1><p>" +
    "本文说明混合注意力逐层卸载时的参数约束、连接器角色与块对齐条件，确保表格在提取后仍保持有效 GFM 结构。" +
    "</p><table><thead><tr><th><p>参数名</p></th><th><p>默认值与约束</p></th></tr></thead>" +
    "<tbody><tr><td><p>use_layerwise</p><p>布尔开关</p></td><td><p>true</p><p>需配合 A|B 管道转义</p></td></tr></tbody></table></main></html>";
  const result = extractHtml(html, "https://docs.vllm.ai/projects/ascend/en/latest/guide.html");
  expect(result.text).toContain(
    [
      "| 参数名 | 默认值与约束 |",
      "| --- | --- |",
      "| use_layerwise 布尔开关 | true 需配合 A\\|B 管道转义 |",
    ].join("\n"),
  );

  const captioned = extractHtml(
    "<html><main><p>" +
      "这是一段超过八十个字符的说明正文，用于验证表格标题在静态提取后仍然保留，同时隐藏行和隐藏单元格不会混入提取证据链条中去。" +
      "</p><table><caption>A3 only</caption><tr><th>Limit</th></tr><tr hidden><td>999</td></tr><tr><td>8</td></tr></table></main></html>",
    "https://docs.vllm.ai/projects/ascend/en/latest/limits.html",
  );
  expect(captioned.text).toContain("A3 only");
  expect(captioned.text).toContain("| Limit |\n| --- |\n| 8 |");
  expect(captioned.text).not.toContain("999");

  // Round-5 P2-6: Literal A\|B keeps odd backslash count (A\\\|B) so GFM stays 2 columns, and rowspan="2" preserves column alignment
  const spanAndSlash = extractHtml(
    "<html><main><p>" +
      "这是一段超过八十个字符的说明正文，用于验证包含反斜杠加竖线的单元格在生成表格后不会裂成三列，同时跨行合并单元格不会将下一行数据整体左移。" +
      "</p><table><tr><th>Card</th><th>Pattern</th><th>Limit</th></tr>" +
      '<tr><td rowspan="2">A3</td><td>A\\|B</td><td>8</td></tr>' +
      "<tr><td>W8A8</td><td>16</td></tr></table></main></html>",
    "https://docs.vllm.ai/projects/ascend/en/latest/matrix.html",
  );
  expect(spanAndSlash.text).toContain("| Card | Pattern | Limit |");
  expect(spanAndSlash.text).toContain("| A3 | A\\\\\\|B | 8 |");
  expect(spanAndSlash.text).toContain("| A3 | W8A8 | 16 |");

  // Round-6 P2-6 & Round-7 P2-4/P2-5: HTML rowspan="0"/"00" spans >=129 rows in tbody, and occupied empty <tr></tr> does not shift next row
  const body129 = Array.from({ length: 128 }, (_, i) => `<tr><td>W8A8</td><td>${i + 2}</td></tr>`).join("");
  for (const zeroAttr of ["0", "00"]) {
    const rowSpanZero = extractHtml(
      "<html><main><p>" +
        "这是一段超过八十个字符的说明正文，用于验证标准零值跨行合并属性在超过一百二十八行的表格组内覆盖剩余全部行且不会丢失首列取值。" +
        "</p><table><thead><tr><th>Card</th><th>Precision</th><th>Limit</th></tr></thead>" +
        `<tbody><tr><td rowspan="${zeroAttr}">A3</td><td>BF16</td><td>1</td></tr>` +
        `${body129}</tbody></table></main></html>`,
      "https://docs.vllm.ai/projects/ascend/en/latest/matrix.html",
    );
    expect(rowSpanZero.text).toContain("| Card | Precision | Limit |");
    expect(rowSpanZero.text).toContain("| A3 | BF16 | 1 |");
    expect(rowSpanZero.text).toContain("| A3 | W8A8 | 129 |");
  }

  const occupiedEmptyTr = extractHtml(
    "<html><main><p>" +
      "这是一段超过八十个字符的说明正文，用于验证被跨行单元格占据的空白表格行不会把下一条真实记录挤到扩展出的额外列中。" +
      "</p><table><tr><th>Card</th><th>Precision</th><th>Limit</th></tr>" +
      '<tr><td rowspan="2" colspan="3">A3</td></tr><tr></tr>' +
      "<tr><td>B</td><td>FP16</td><td>20</td></tr></table></main></html>",
    "https://docs.vllm.ai/projects/ascend/en/latest/matrix.html",
  );
  expect(occupiedEmptyTr.text).toContain(
    ["| Card | Precision | Limit |", "| --- | --- | --- |", "| A3 |  |  |", "| B | FP16 | 20 |"].join("\n"),
  );

  // Round-8 P2-6 & P2-8: Hidden physical <tr aria-hidden="true"> consumes its rowspan position without shifting next visible row, and pathological table expansion fails closed before allocation blowup
  const hiddenSpannedTr = extractHtml(
    "<html><main><p>" +
      "这是一段超过八十个字符的说明正文，用于验证带隐藏属性的物理表格行在跨行合并计数中消耗自身行槽，同时不会输出隐藏内容或挤宽下一行。" +
      "</p><table><tr><th>Card</th><th>Precision</th><th>Limit</th></tr>" +
      '<tr><td rowspan="2">A3</td><td>BF16</td><td>8</td></tr>' +
      '<tr aria-hidden="true"><td>SECRET</td><td>999</td></tr>' +
      "<tr><td>B</td><td>FP16</td><td>20</td></tr></table></main></html>",
    "https://docs.vllm.ai/projects/ascend/en/latest/matrix.html",
  );
  expect(hiddenSpannedTr.text).not.toContain("SECRET");
  expect(hiddenSpannedTr.text).toContain(
    ["| Card | Precision | Limit |", "| --- | --- | --- |", "| A3 | BF16 | 8 |", "| B | FP16 | 20 |"].join(
      "\n",
    ),
  );

  const hugeSpanRows = Array.from({ length: 400 }, () => '<tr><td colspan="64">cell</td></tr>').join("");
  expect(() =>
    extractHtml(
      `<html><main><p>${"正文说明段落。".repeat(20)}</p><table>${hugeSpanRows}</table></main></html>`,
      "https://example.com/huge-table",
    ),
  ).toThrow("表格展开规模超过 1 MiB 安全预算");

  // Round-9 P2-4: Rectangular GFM padding & separator bytes are charged against both cell and byte caps
  expect(() =>
    extractHtml(
      `<html><main><p>${"正文说明段落。".repeat(20)}</p><table><tr><td colspan="4">H</td></tr><tr><td>a</td></tr><tr><td>b</td></tr><tr><td>c</td></tr></table></main></html>`,
      "https://example.com/jagged-pad-cells",
      { maxTableCells: 12 },
    ),
  ).toThrow("安全预算");
  expect(() =>
    extractHtml(
      `<html><main><p>${"正文说明段落。".repeat(12)}</p><table><tr><td colspan="6">Header</td></tr><tr><td>1</td></tr><tr><td>2</td></tr></table></main></html>`,
      "https://example.com/jagged-pad-bytes",
      { maxBytes: 128 },
    ),
  ).toThrow("安全预算");

  // Round-10 P2-4: Exact GFM table byte accounting (caption `甲乙` + 8x4 `x` cells = 181 UTF-8 bytes including framing newlines)
  const cap8x4Rows = Array.from(
    { length: 8 },
    () => "<tr><td>x</td><td>x</td><td>x</td><td>x</td></tr>",
  ).join("");
  const cap8x4Html = `<html><main><p>${"正文说明段落。".repeat(12)}</p><table><caption>甲乙</caption>${cap8x4Rows}</table></main></html>`;
  expect(() => extractHtml(cap8x4Html, "https://example.com/exact-181", { maxBytes: 180 })).toThrow(
    "安全预算",
  );
  const exact181 = extractHtml(cap8x4Html, "https://example.com/exact-181", { maxBytes: 500 });
  expect(exact181.text).toContain("甲乙\n\n| x | x | x | x |\n| --- | --- | --- | --- |");
  const exactPara = "一".repeat(80);
  const exactTotalHtml = `<html><main><p>${exactPara}</p><table><caption>甲乙</caption>${cap8x4Rows}</table></main></html>`;
  expect(() => extractHtml(exactTotalHtml, "https://example.com/exact-419", { maxBytes: 418 })).toThrow(
    "安全预算",
  );
  expect(extractHtml(exactTotalHtml, "https://example.com/exact-419", { maxBytes: 419 }).text).toContain(
    "甲乙",
  );
  const compactCap8x4Html = `<html><main><table><caption>甲乙</caption>${cap8x4Rows}</table></main></html>`;
  expect(() =>
    extractHtml(compactCap8x4Html, "https://example.com/exact-181-only", { maxBytes: 180 }),
  ).toThrow("安全预算");
  expect(
    extractHtml(compactCap8x4Html, "https://example.com/exact-181-only", { maxBytes: 181 }).text,
  ).toContain("甲乙");

  // Round-11 P2-3: Wide colspan > 64 (e.g. colspan="65" + 1 trailing column) preserves exact column alignment up to HTML5 1000 limit
  const row66Cells = Array.from({ length: 66 }, (_, idx) => `<td>${idx + 1}</td>`).join("");
  const wide66Html = `<html><main><table><tr><th colspan="65">A</th><th>B</th></tr><tr>${row66Cells}</tr></table></main></html>`;
  const wide66 = extractHtml(wide66Html, "https://example.com/wide-colspan-65");
  const wideLines = wide66.text.split("\n").filter((l) => l.startsWith("|"));
  expect(wideLines).toHaveLength(3);
  const headerCols = wideLines[0]!
    .split("|")
    .slice(1, -1)
    .map((c) => c.trim());
  const dataCols = wideLines[2]!
    .split("|")
    .slice(1, -1)
    .map((c) => c.trim());
  expect(headerCols).toHaveLength(66);
  expect(dataCols).toHaveLength(66);
  expect(headerCols[0]).toBe("A");
  expect(headerCols[64]).toBe("");
  expect(headerCols[65]).toBe("B");
  expect(dataCols[64]).toBe("65");
  expect(dataCols[65]).toBe("66");

  // Round-12 R12-T3: WHATWG HTML non-negative integer rules for colspan/rowspan (+65, +2, +0, +-2, -2)
  const plusWide66Html = `<html><main><table><tr><th colspan="+65">A</th><th>B</th></tr><tr>${row66Cells}</tr></table></main></html>`;
  const plusWide66 = extractHtml(plusWide66Html, "https://example.com/wide-colspan-plus65");
  const plusWideLines = plusWide66.text.split("\n").filter((l) => l.startsWith("|"));
  expect(plusWideLines).toHaveLength(3);
  const plusHeaderCols = plusWideLines[0]!
    .split("|")
    .slice(1, -1)
    .map((c) => c.trim());
  const plusDataCols = plusWideLines[2]!
    .split("|")
    .slice(1, -1)
    .map((c) => c.trim());
  expect(plusHeaderCols).toHaveLength(66);
  expect(plusHeaderCols[0]).toBe("A");
  expect(plusHeaderCols[64]).toBe("");
  expect(plusHeaderCols[65]).toBe("B");
  expect(plusDataCols[65]).toBe("66");

  const plus2ColRowHtml =
    "<html><main><p>" +
    "这是一段超过八十个字符的说明正文，用于验证带前导正号的跨列和跨行整数属性遵循标准解析规则而非法负号或双符号退回一。" +
    '</p><table><tr><th colspan="+2">A</th><th>B</th></tr>' +
    '<tr><td rowspan="+2">R</td><td>2</td><td>3</td></tr>' +
    "<tr><td>4</td><td>5</td></tr></table></main></html>";
  const plus2ColRow = extractHtml(plus2ColRowHtml, "https://example.com/plus2-span");
  expect(plus2ColRow.text).toContain(
    ["| A |  | B |", "| --- | --- | --- |", "| R | 2 | 3 |", "| R | 4 | 5 |"].join("\n"),
  );

  for (const fallbackSpan of ["+0", "+-2", "-2", "++2"]) {
    const invalidSpanHtml =
      "<html><main><p>" +
      "这是一段超过八十个字符的说明正文，用于验证零跨列和非法符号组合在提取表格时全部按规范回退为单列宽度一而不错位。" +
      `</p><table><tr><th colspan="${fallbackSpan}">A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></table></main></html>`;
    const invalidSpan = extractHtml(invalidSpanHtml, "https://example.com/invalid-span");
    expect(invalidSpan.text).toContain(["| A | B |", "| --- | --- |", "| 1 | 2 |"].join("\n"));
  }

  // Round-13 P2 #6: tfoot placed before tbody in source order emits footer rows LAST so tbody header stays GFM header
  const tfootBeforeTbodyHtml =
    "<html><main><p>" +
    "这是一段超过八十个字符的说明正文，用于验证网页表格脚注块放在表体块之前时仍按标准行顺序把页脚行排在最后。" +
    "</p><table>" +
    "<tfoot><tr><td>Totals</td><td>230</td></tr></tfoot>" +
    "<tbody><tr><th>Unit</th><th>Count</th></tr><tr><td>A</td><td>100</td></tr></tbody>" +
    "</table></main></html>";
  const tfootExtracted = extractHtml(tfootBeforeTbodyHtml, "https://example.com/tfoot-order");
  expect(tfootExtracted.text).toContain(
    ["| Unit | Count |", "| --- | --- |", "| A | 100 |", "| Totals | 230 |"].join("\n"),
  );

  // Round-13 P2 #7: hidden <main> followed by visible <main> extracts the visible <main>
  const hiddenMainFirstHtml =
    "<html><body>" +
    "<main hidden><p>隐藏占位壳</p></main>" +
    "<main><p>这是一段完全可见且远超过一百个字符长度要求的正式技术文章主体内容，专门用于验证当前面存在带隐藏属性的主元素占位节点时静态网页提取器仍能准确跳过隐藏节点并选中真正可见的主元素正文内容而不是误判正文不足而报错。</p></main>" +
    "</body></html>";
  const visibleMain = extractHtml(hiddenMainFirstHtml, "https://example.com/hidden-main");
  expect(visibleMain.text).toContain("正式技术文章主体内容");
  expect(visibleMain.text).not.toContain("隐藏占位壳");
});
it("rejects local/private and alternative IP encodings before any request", async () => {
  for (const address of [
    "127.0.0.1",
    "10.0.0.1",
    "172.16.1.2",
    "169.254.169.254",
    "::1",
    "::ffff:127.0.0.1",
    "fc00::1",
    "2002:7f00:1::",
  ])
    expect(publicAddress(address)).toBe(false);
  expect(publicAddress("8.8.8.8")).toBe(true);
  for (const url of [
    "http://127.1",
    "http://2130706433",
    "file:///etc/passwd",
    "http://user:pass@example.com",
  ])
    await expect(fetchDrop(url)).rejects.toThrow();
});
