// The print edition. New drafts use looks instead. Posts saved with these layouts keep
// them, so reopening one never redesigns it.
export const printTypes = {
  printCover: { base: 'posterCover', name: 'Cover' },
  printStory: { base: 'dispatch', name: 'Story' },
  printNumber: { base: 'ticket', name: 'Big number' },
  printDuel: { base: 'matchup', name: 'Head to head' },
  printQuote: { base: 'quote', name: 'Quote' },
};
const editions = new Map(Object.entries(printTypes).map(([type, { base }]) => [base, type]));
editions.set('outro', 'printStory');
editions.set('stat', 'printNumber');

export function printSlides(slides) {
  return slides.map(s => {
    const type = editions.get(s.type) || s.type;
    return type === s.type ? s : { ...s, type };
  });
}

const css = `
.press{--paper:#fff6df;--ink:#111326;--gold:#ffbc26;--team:var(--bg);background:var(--ink);color:var(--paper)}
.press.ink,.press.news,.press.white{--team:#224bda}
.press.yellow,.press.orange{--team:#b42718}
.press.light{background:var(--paper);color:var(--ink)}
.press .big{font-stretch:77%;letter-spacing:-.012em;word-spacing:.03em;line-height:1.09}
.press .bar{position:absolute;inset:0 0 auto;display:flex;align-items:center;gap:24px;height:116px;padding:0 64px;background:var(--ink);color:var(--paper)}
.press .brand{font-size:66px;transform:skew(-12deg);letter-spacing:-.05em}
.press .stripes{width:70px;height:47px;transform:skew(-18deg);background:repeating-linear-gradient(90deg,var(--gold) 0 15px,transparent 15px 24px)}
.press .issue{flex:1;text-align:right;line-height:50px;height:50px;white-space:nowrap;text-transform:uppercase;letter-spacing:.04em}
.press .kicker{height:64px;width:max-content;max-width:952px;padding:0 24px;background:var(--gold);color:var(--ink);font-weight:850;font-stretch:80%;line-height:64px;letter-spacing:.04em;text-transform:uppercase;white-space:nowrap}
.press .halftone{position:absolute;inset:0;background:radial-gradient(var(--ink) 3px,transparent 4px) 0 0/13px 13px;mask-image:linear-gradient(100deg,black,transparent 38%,transparent 78%,black);opacity:.45}
.press .copy{position:absolute;left:64px;right:64px;display:flex;flex-direction:column;justify-content:center;gap:24px}
.press .copy>*{flex:none}
.press .mid:not(.issue){line-height:1.1}
.press .txt{font-weight:610;line-height:1.15}
.press .play{position:absolute;inset:116px 0 auto;height:610px;background:var(--team);overflow:hidden}
.press .play .ph{inset:0;filter:saturate(.78) contrast(1.12)}
.press .lead .kicker{transform:rotate(-3deg);transform-origin:0 100%;box-shadow:6px 6px var(--ink)}
.press .lead .big{transform:skew(-4deg);padding:0 10px;letter-spacing:-.012em}
.press .cut{position:absolute;inset:auto 0 0;height:84px;background:var(--ink);clip-path:polygon(0 90%,100% 0,100% 100%,0 100%)}
.press .cut:before{content:"";position:absolute;inset:0;background:var(--gold);clip-path:polygon(0 90%,100% 0,100% 19%,0 97%)}
.press .board{position:absolute;left:64px;right:64px;border:6px solid;border-radius:22px;height:522px;overflow:hidden}
.press .board:before,.press .board:after{opacity:.26;content:"";position:absolute;width:440px;height:440px;border-radius:50%;border:6px solid;top:28px}
.press .board:before{left:-320px}.press .board:after{right:-320px}
.press .score{position:absolute;left:84px;right:84px;display:flex;justify-content:center;align-items:center;height:392px;white-space:nowrap;letter-spacing:-.016em;font-variant-numeric:tabular-nums}
`;

export function printLayouts({ esc, br, fit, photo, art, folio }) {
  const kicker = text => text ? `<div class="kicker box" ${fit(38, 26)}>${esc(text)}</div>` : '';
  const title = (text, height, size) => `<div class="big box" style="max-height:${height}px" ${fit(size, 60)}>${br(text)}</div>`;
  const copy = (text, height = 242) => text ? `<div class="txt box" style="max-height:${height}px" ${fit(60, 38)}>${br(text)}</div>` : '';
  const dots = '<div class="halftone"></div>';
  const illustration = (c, name) => `<img class="abs" alt="" src="${esc(c.asset('brand/print/' + name + '.png'))}" style="inset:0;width:100%;height:100%;object-fit:contain">`;
  const page = (d, c, content, light = false) => `<style>${css}</style><div class="s press ${c.tone}${light ? ' light' : ''}">
    <div class="bar"><i class="stripes"></i><b class="big brand">Buckets</b>
      <div class="mid box issue" ${fit(34, 24)}>${esc(c.series)}</div></div>
    ${content}${folio(d, c)}</div>`;

  function cover(d, c) {
    return page(d, c, `<div class="play" style="height:652px">
        ${d.photo ? photo(d, c, '') : illustration(c, 'flight')}${dots}<div class="cut"></div>
      </div>
      <div class="copy lead" style="top:720px;height:444px;gap:6px">
        ${kicker(d.tag)}${title(d.headline, d.tag ? 355 : 422, 194)}
      </div>`);
  }

  function story(d, c) {
    const pause = !d.tag && !d.body;
    const media = d.photo || d.art;
    if (!media && !c.last) {
      // Give the closing hoop its own reveal. Use the actual exported page as a chapter marker.
      return page(d, c, `<div class="play" style="height:292px">${dots}
          <div class="abs big" style="left:64px;color:var(--paper);font-size:254px;transform:skew(-8deg)">${esc(String(c.page || 1).padStart(2, '0'))}</div>
          <div class="abs" style="right:64px;top:120px;width:560px;height:52px;border-block:14px solid var(--gold)"></div>
        </div>
        <div class="copy" style="top:430px;bottom:194px">
          ${kicker(d.tag)}${title(d.headline, d.body ? 350 : 560, 194)}${copy(d.body)}
        </div>`, true);
    }
    const height = media ? (pause ? 828 : 526) : 420;
    const titleHeight = media ? (pause ? 202 : 188) : (pause ? 510 : 302);
    const shot = d.photo ? photo(d, c, '') : d.art
      ? art(d.art, 'inset:0;width:100%;height:100%;color:var(--fg)') : illustration(c, 'buzzer');
    return page(d, c, `<div class="play" style="height:${height}px;background:${d.art ? 'var(--bg)' : 'var(--team)'}">
        ${shot}${dots}
      </div>
      <div class="copy" style="top:${116 + height}px;bottom:194px;gap:16px">
        ${kicker(d.tag)}${title(d.headline, titleHeight, media ? 118 : 212)}
        ${copy(d.body, media ? 192 : 210)}
      </div>`, !c.last);
  }

  function number(d, c) {
    const flipped = c.page % 2 === 0;
    return page(d, c, `
      <div class="board" style="top:${flipped ? 614 : 168}px;background:${flipped ? 'var(--gold)' : 'var(--team)'};color:${flipped ? 'var(--ink)' : 'var(--paper)'}">
        ${dots}<div class="big score box" style="top:64px" ${fit(406, 60)}>${esc(d.number)}</div>
      </div>
      <div class="copy" style="top:${flipped ? 134 : 698}px;height:456px;gap:16px">
        ${kicker(d.tag)}${title(d.label, 164, 94)}${copy(d.body, 190)}
      </div>`, !flipped);
  }

  function duel(d, c) {
    const side = (value, name, i) => `<div class="abs" style="top:${400 + i * 266}px;left:0;right:0;height:258px;display:flex;align-items:center;gap:78px;padding:0 64px;background:${i ? 'var(--gold)' : 'var(--team)'};color:${i ? 'var(--ink)' : 'var(--paper)'}">
      <div class="abs" style="inset:0 51% 0 0;transform:skew(-7deg);border-right:13px double;opacity:.35">${dots}</div>
      <div class="big box" style="position:relative;width:408px;height:238px;display:grid;align-items:center;white-space:nowrap" ${fit(222, 58)}>${esc(value)}</div>
      <div class="mid box" style="position:relative;flex:1;max-height:216px;text-align:right;font-stretch:76%" ${fit(78, 38)}>${br(name)}</div>
    </div>`;
    return page(d, c, `
      <div class="copy" style="top:126px;height:260px">${title(d.headline, 242, 138)}</div>
      ${side(d.left, d.leftName, 0)}${side(d.right, d.rightName, 1)}
      <div class="copy" style="top:936px;height:214px">${copy(d.body, 204)}</div>`);
  }

  function quote(d, c) {
    return page(d, c, `
      <div class="play" style="height:${d.photo ? 426 : 168}px">${d.photo ? photo(d, c, '') : ''}${dots}
        <div class="abs big" style="left:64px;bottom:-126px;font-size:300px;color:var(--gold);-webkit-text-stroke:16px var(--ink);paint-order:stroke fill">“</div>
      </div>
      <div class="copy" style="top:${d.photo ? 550 : 294}px;bottom:188px">
        <div class="mid box" style="max-height:${(d.photo ? 470 : 720) - (d.body ? 190 : 0)}px" ${fit(126, 40)}>${br(d.quote)}</div>
        ${kicker(d.name)}${copy(d.body, 174)}
      </div>`, true);
  }

  return { printCover: cover, printStory: story, printDuel: duel, printNumber: number, printQuote: quote };
}
