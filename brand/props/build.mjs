// Rebuilds the solid props from their drawings with VectorCraft (3D) and PhotoCraft (ink).
// VECTORCRAFT_CLI=<path> PHOTOCRAFT_CLI=<path> node brand/props/build.mjs [name …]
import { execFile } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { ART } from '../../studio/draw.mjs';
import { inkSteps } from '../../lib/craft.mjs';

const run = promisify(execFile), here = dirname(fileURLToPath(import.meta.url)), work = mkdtempSync(join(tmpdir(), 'props-'));
const V = process.env.VECTORCRAFT_CLI || 'vectorcraft-cli', P = process.env.PHOTOCRAFT_CLI || 'photocraft-cli';
const lights = [{ color: '#ffffff', intensity: 92, rotation: 128, height: 42, softness: 25, behind: false }, { color: '#ffffff', intensity: 45, rotation: -20, height: 8, softness: 40, behind: false }];
const DARK = '#2c2c2c', MID = '#969696', PALE = '#f2f2f2';

const steps = () => { const list = [], add = (command, params) => (list.push({ command, params }), `$${list.length - 1}`); return { list, add }; };
/** Everything drawn in one flat picture becomes one block with depth. */
function block(name, depth = 130, turn = [-14, -26, 5]) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 480" width="1200" height="960"><style>path,circle{stroke:${DARK};stroke-width:12;fill:none;stroke-linecap:round;stroke-linejoin:round}.f{fill:${MID};stroke:none}.w{fill:${PALE};stroke:none}.b{fill:#3a3a3a;stroke:none}</style>${(SHAPES[name] || ART[name]).replace(/var\([^)]*\)/g, PALE)}</svg>`;
  const { list, add } = steps();
  add('select.all', {}); add('object.group', {});
  add('effect.apply', { effect: 'threeD.extrude', params: { depth, bevel: 'rounded', bevelWidth: 7, bevelHeight: 7, rotationX: turn[0], rotationY: turn[1], rotationZ: turn[2], perspectiveAngle: 30, ambient: 30, lights, material: { metallic: 0, roughness: .45 }, render: { mode: 'shaded' } } });
  return { svg, list };
}
/** Profiles spun round one upright axis at x 540. Each group is its own solid, back to front. */
function spun(...groups) {
  const { list, add } = steps();
  add('file.new', { width: 1080, height: 1080, colorMode: 'rgb' });
  for (const [parts, look = {}] of groups) {
    const ids = parts.map(([d, color]) => { const id = add('path.create', { anchors: [], d }) + '.id'; add('paint.setFill', { ids: [id], color }); add('paint.setStroke', { ids: [id], none: true }); return id; });
    const id = parts.length > 1 ? add('object.group', { ids }) + '.id' : ids[0];
    add('effect.apply', { ids: [id], effect: 'threeD.revolve', params: { edge: 'left', rotationX: -18, rotationY: 0, rotationZ: 0, perspectiveAngle: 28, segments: 128, ambient: 26, lights, material: { metallic: 0, roughness: .35 }, render: { mode: 'rendered', quality: 'high' }, ...look } });
  }
  return { list, add };
}
const line = (kit, d, width = 13, color = DARK) => { const id = kit.add('path.create', { anchors: [], d }) + '.id'; kit.add('paint.setFill', { ids: [id], none: true }); kit.add('paint.setStroke', { ids: [id], color }); kit.add('stroke.set', { ids: [id], weight: width, cap: 'round' }); return kit; };
/** The seams of a ball are drawn where they fall on the sphere, then turned with it. */
function seams(r = 330) {
  const turn = ([x, y, z], a, b, c) => { [y, z] = [y * Math.cos(a) - z * Math.sin(a), y * Math.sin(a) + z * Math.cos(a)]; [x, z] = [x * Math.cos(b) + z * Math.sin(b), z * Math.cos(b) - x * Math.sin(b)]; return [x * Math.cos(c) - y * Math.sin(c), x * Math.sin(c) + y * Math.cos(c), z]; };
  const curves = [t => [Math.cos(t), Math.sin(t), 0], t => [0, Math.cos(t), Math.sin(t)], ...[1, -1].map(s => t => { const v = [s * (.62 + .3 * Math.cos(2 * t)), Math.cos(t), Math.sin(t)], l = Math.hypot(...v); return v.map(n => n / l); })];
  return curves.map(curve => { let d = '', on = false; for (let i = 0; i <= 160; i++) { const [x, y, z] = turn(curve(i / 80 * Math.PI), .5, .62, -.42); if (z > .02) { d += `${on ? 'L' : 'M'}${(540 + x * r).toFixed(1)} ${(540 - y * r).toFixed(1)}`; on = true; } else on = false; } return d; }).join('');
}
// Pictures that need more body than their line drawing has.
const SHAPES = {
  flops: '<path class="f" d="M120 90c60-46 130-14 134 70 3 66-18 96-14 160 4 74-28 122-78 122s-84-44-82-118c2-70-34-168 40-234z"/><path d="M172 110c-4 60-46 84-78 98M172 110c10 60 44 80 78 88" stroke-width="26"/><path class="f" d="M480 90c-60-46-130-14-134 70-3 66 18 96 14 160-4 74 28 122 78 122s84-44 82-118c-2-70 34-168-40-234z"/><path d="M428 110c4 60 46 84 78 98M428 110c-10 60-44 80-78 88" stroke-width="26"/>',
  whistle: '<path class="f" d="M70 130h330c100 10 140 80 140 150 0 90-70 150-150 150-86 0-150-60-150-146v-34H70z"/><circle class="b" cx="390" cy="284" r="70"/><circle class="w" cx="404" cy="296" r="40"/><path d="M250 130V84h70v46" stroke-width="20"/>',
  jersey: '<path class="f" d="M190 40c14 70 40 104 110 104S396 110 410 40l70 22c-6 80 14 120 50 150v238H70V212c36-30 56-70 50-150z"/><path d="M190 40c14 70 40 104 110 104S396 110 410 40M70 420h460" stroke="#f2f2f2" stroke-width="16"/><path d="M262 210h76v44l-34 60v66h-40v-72l32-58h-34z" class="w"/>',
  clock: `<circle class="b" cx="300" cy="244" r="206"/><circle class="w" cx="300" cy="244" r="176"/>${Array.from({ length: 12 }, (_, i) => `<path d="M300 86v${i % 3 ? 14 : 30}" transform="rotate(${i * 30} 300 244)"/>`).join('')}<path d="M300 244V130" stroke-width="20"/><path d="M300 244l-78 52" stroke-width="20"/><circle class="b" cx="300" cy="244" r="18"/>`,
  rack: '<path class="b" d="M130 440h180v30H130z"/><path class="f" d="M196 30h40v412h-40z"/>' + Array.from({ length: 11 }, (_, i) => `<path class="${i % 2 ? 'f' : 'w'}" d="M236 ${36 + i * 25}h${190}v17h-190z"/>`).join(''),
  phone: '<path class="f" d="M110 200h380l40 240H70z"/><path class="b" d="M60 60c150-60 330-60 480 0l10 90-110 16-20-60c-80-20-160-20-240 0l-20 60L50 150z"/><circle class="w" cx="300" cy="320" r="88"/>' + Array.from({ length: 10 }, (_, i) => { const a = (i * 30 - 60) * Math.PI / 180; return `<circle class="b" cx="${(300 + 60 * Math.cos(a)).toFixed(1)}" cy="${(320 + 60 * Math.sin(a)).toFixed(1)}" r="11"/>`; }).join('') + '<circle class="b" cx="300" cy="320" r="24"/>',
  hoop: '<path class="b" d="M84 24h432v262H84z"/><path style="fill:#c4c4c4;stroke:none" d="M104 44h392v222H104z"/><path d="M225 125h150v110H225z" stroke-width="14"/><path d="M190 300h220" stroke-width="26"/><path d="M200 316l36 134M400 316l-36 134M250 316l76 134M350 316l-76 134M222 374h156M236 440h128" stroke="#f2f2f2" stroke-width="9"/>',
};
const PROPS = {
  ball: () => line(spun([[['M540 210 A330 330 0 0 1 540 870z', '#b9b9b9']], { perspectiveAngle: 0, material: { metallic: 0, roughness: .6 } }]), seams(), 14),
  cup: () => spun([[['M540 742 L650 742 Q740 730 752 400 L728 400 Q716 700 640 716 L540 716z', PALE], ['M540 440 L726 440 L726 446 L540 446z', '#4a4a4a'], ['M540 770 L700 766 Q800 756 860 726 L866 738 Q800 780 700 790 L540 790z', PALE]], { rotationX: -30 }]),
  trophy: () => spun([[['M540 930 L720 930 L720 850 L540 850z', '#3a3a3a'], ['M540 850 L640 850 Q590 820 580 740 Q572 690 610 660 Q770 560 780 230 L752 230 Q740 540 600 630 L540 640z', '#d5d5d5']], { rotationX: -14, material: { metallic: .2, roughness: .25 } }]),
  mic: () => spun([[['M540 160 A150 150 0 0 1 690 310 L690 330 L540 330z', '#8f8f8f'], ['M540 330 L698 330 L698 366 L540 366z', '#ededed'], ['M540 366 L672 366 Q640 640 622 900 L540 900z', '#3c3c3c']], { rotationZ: 32 }]),
  record: () => spun([[['M540 520 L920 520 L920 534 L540 534z', DARK], ...[860, 790, 720].map(x => [`M${x} 512 L${x + 10} 512 L${x + 10} 521 L${x} 521z`, '#6a6a6a']), ['M540 510 L664 510 L664 521 L540 521z', '#dedede'], ['M540 504 L560 504 L560 511 L540 511z', DARK]], { rotationX: -58, rotationZ: 12 }]),
  bell: () => spun([[['M540 250 Q560 210 580 250 L580 300 Q690 320 700 480 Q712 660 820 740 L820 772 L540 772z', '#c9c9c9'], ['M540 772 L590 772 Q600 830 540 836z', '#444444']], { rotationX: -14, material: { metallic: .2, roughness: .25 } }]),
  ring: () => spun([[['M700 640 A34 48 0 1 1 700 736 A34 48 0 1 1 700 640z', '#cfcfcf']], { offset: 190, rotationX: -72, material: { metallic: .5, roughness: .25 } }], [[['M540 250 L640 250 L700 310 L540 480z', PALE]], { rotationX: -16, segments: 8, material: { metallic: .2, roughness: .2 } }]),
  lamp: () => spun([[['M540 330 L640 330 L800 610 L780 614 L628 350 L540 350z', '#d8d8d8'], ['M540 560 A70 70 0 0 1 540 700z', PALE], ['M540 120 L552 120 L552 330 L540 330z', DARK]], { rotationX: 14 }]),
  coin: () => block('coin', 40, [-22, -26, 10]),
  suitcase: () => block('suitcase', 200), bus: () => block('bus', 220, [-14, 28, -3]), hoop: () => block('hoop', 40), banner: () => block('banner', 40),
  sneaker: () => block('sneaker', 170), boat: () => block('boat', 110), accordion: () => block('accordion', 180), plane: () => block('plane', 60),
  phone: () => block('phone', 190), whistle: () => block('whistle', 150), jersey: () => block('jersey', 60), clock: () => block('clock', 90), flops: () => block('flops', 46, [-34, -22, 14]), rack: () => block('rack', 90),
  ticket: () => block('ticket', 26, [-20, -30, 10]), chair: () => block('chair', 60), key: () => block('key', 60, [-16, -30, 16]), cassette: () => block('cassette', 90), megaphone: () => block('megaphone', 150),
  car: () => block('car', 230, [-14, 28, -2]), tv: () => block('tv', 200), newspaper: () => block('newspaper', 40, [-24, -26, 8]), scissors: () => block('scissors', 34, [-20, -22, 12]), letter: () => block('letter', 40, [-22, -28, 8]), cap: () => block('cap', 190),
  bottle: () => spun([[['M540 120 L604 120 L604 200 L540 200z', '#3a3a3a'], ['M540 200 L590 200 Q596 270 646 330 L650 460 L540 460z', PALE], ['M540 460 L652 460 L652 660 L540 660z', '#8a8a8a'], ['M540 660 L650 660 L650 700 L640 716 L650 732 L650 880 Q646 910 610 910 L540 910z', PALE]], { rotationX: -12, rotationZ: 10, material: { metallic: 0, roughness: .25 } }]),
};

async function build(name) {
  const { svg, list } = PROPS[name](), jobs = join(work, name + '.jsonl'), grey = join(work, name + '.png'), open = [];
  if (svg) { writeFileSync(join(work, name + '.svg'), svg); open.push('--in', join(work, name + '.svg')); }
  writeFileSync(jobs, list.map(s => JSON.stringify(s)).join('\n'));
  await run(V, ['--safe-mode', 'run', ...open, '--commands', jobs, '--export', grey, '--scale', '1.4', '--background', 'none'], { timeout: 60000 });
  await run('magick', [grey, '-trim', '+repage', '-resize', '640x640', '-bordercolor', 'none', '-border', '6', grey]);
  await Promise.all(['solid', 'pen', 'conte', 'dots'].map(async finish => {
    const out = join(work, `${name}.${finish}.png`);
    await run(P, ['run', grey, '--no-gpu', '--metadata', 'none', ...inkSteps(finish, { prop: true }).flatMap(([id, p]) => ['--cmd', id, '--params', JSON.stringify(p)]), '--out', out], { timeout: 60000 });
    await run('magick', [out, '-colorspace', 'Gray', '-define', 'webp:lossless=false', '-quality', finish === 'solid' ? '86' : '48', '-define', 'webp:method=6', join(here, `${name}.${finish}.webp`)]);
  }));
}
const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(PROPS), wait = [...names];
await Promise.all(Array.from({ length: 6 }, async () => { for (let n; (n = wait.shift());) await build(n).catch(e => { console.error(n, String(e.stderr || e).slice(0, 500)); process.exitCode = 1; }); }));
rmSync(work, { recursive: true, force: true });
