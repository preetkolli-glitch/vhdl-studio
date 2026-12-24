import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

const rootDir = path.resolve('.');
const distDir = path.join(rootDir, 'dist');
const androidDir = path.join(rootDir, 'android');
const resDir = path.join(androidDir, 'res');
const buildDir = path.join(androidDir, 'build');
const assetsDir = path.join(androidDir, 'assets');
const assetsWwwDir = path.join(assetsDir, 'www');
const releaseDir = path.join(rootDir, 'release');

const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
const version = pkg.version || '1.0.0';
const finalApk = path.join(releaseDir, `VHDL-Studio-${version}.apk`);

if (!fs.existsSync(distDir)) {
  console.error('dist/ not found. Run "npm run build" first.');
  process.exit(1);
}

// Resolve Android SDK & build tools
function findSdkDir() {
  const candidates = [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    path.join(process.env.LOCALAPPDATA || '', 'Android', 'Sdk'),
    path.join(os.homedir(), 'Android', 'Sdk'),
  ].filter(Boolean);
  for (const c of candidates) {
    if (fs.existsSync(path.join(c, 'platforms')) && fs.existsSync(path.join(c, 'build-tools'))) {
      return c;
    }
  }
  throw new Error('Android SDK not found. Set ANDROID_HOME or install Android SDK platform & build-tools.');
}

const sdkDir = findSdkDir();
const platformDir = path.join(sdkDir, 'platforms', 'android-34');
const androidJar = fs.existsSync(path.join(platformDir, 'android.jar'))
  ? path.join(platformDir, 'android.jar')
  : (() => {
      const dirs = fs.readdirSync(path.join(sdkDir, 'platforms')).sort();
      return path.join(sdkDir, 'platforms', dirs[dirs.length - 1], 'android.jar');
    })();

const buildToolsRoot = path.join(sdkDir, 'build-tools');
const availableBuildTools = fs.readdirSync(buildToolsRoot).sort();
const buildToolsDir = path.join(buildToolsRoot, availableBuildTools[availableBuildTools.length - 1]);

const isWin = process.platform === 'win32';
const exe = (name) => path.join(buildToolsDir, isWin ? `${name}.exe` : name);
const bat = (name) => path.join(buildToolsDir, isWin ? `${name}.bat` : name);

const aapt2 = exe('aapt2');
const zipalign = exe('zipalign');
const d8Jar = path.join(buildToolsDir, 'lib', 'd8.jar');
const apksignerJar = path.join(buildToolsDir, 'lib', 'apksigner.jar');
const javac = 'javac';
const java = 'java';
const keytool = 'keytool';

function run(cmd, args, opts = {}) {
  console.log(`> ${path.basename(cmd)} ${args.join(' ')}`);
  execFileSync(cmd, args, { stdio: 'inherit', ...opts });
}

// Render the exact same anti-aliased NOT-gate icon as scripts/generate-icon.mjs
function renderNotGateRgba(size, roundMask = false) {
  const buf = Buffer.alloc(size * size * 4);
  const setPixel = (x, y, r, g, b, a) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    const idx = (y * size + x) * 4;
    const alpha = a / 255;
    const inv = 1 - alpha;
    buf[idx] = Math.round(r * alpha + buf[idx] * inv);
    buf[idx + 1] = Math.round(g * alpha + buf[idx + 1] * inv);
    buf[idx + 2] = Math.round(b * alpha + buf[idx + 2] * inv);
    buf[idx + 3] = Math.min(255, Math.round(a + buf[idx + 3] * inv));
  };
  const sdRoundedRect = (px, py, cx, cy, hw, hh, r) => {
    const dx = Math.abs(px - cx) - hw + r;
    const dy = Math.abs(py - cy) - hh + r;
    return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r;
  };
  const sdSegment = (px, py, ax, ay, bx, by) => {
    const pax = px - ax, pay = py - ay;
    const bax = bx - ax, bay = by - ay;
    const h = Math.max(0, Math.min(1, (pax * bax + pay * bay) / (bax * bax + bay * bay)));
    return Math.hypot(pax - bax * h, pay - bay * h);
  };
  const sdTriangle = (px, py, p0x, p0y, p1x, p1y, p2x, p2y) => {
    const e0x = p1x - p0x, e0y = p1y - p0y;
    const e1x = p2x - p1x, e1y = p2y - p1y;
    const e2x = p0x - p2x, e2y = p0y - p2y;
    const v0x = px - p0x, v0y = py - p0y;
    const v1x = px - p1x, v1y = py - p1y;
    const v2x = px - p2x, v2y = py - p2y;
    const t0 = Math.max(0, Math.min(1, (v0x * e0x + v0y * e0y) / (e0x * e0x + e0y * e0y)));
    const t1 = Math.max(0, Math.min(1, (v1x * e1x + v1y * e1y) / (e1x * e1x + e1y * e1y)));
    const t2 = Math.max(0, Math.min(1, (v2x * e2x + v2y * e2y) / (e2x * e2x + e2y * e2y)));
    const pq0x = v0x - e0x * t0, pq0y = v0y - e0y * t0;
    const pq1x = v1x - e1x * t1, pq1y = v1y - e1y * t1;
    const pq2x = v2x - e2x * t2, pq2y = v2y - e2y * t2;
    const s = Math.sign(e0x * e2y - e0y * e2x);
    const minX = Math.min(pq0x * pq0x + pq0y * pq0y, pq1x * pq1x + pq1y * pq1y, pq2x * pq2x + pq2y * pq2y);
    const minY = Math.min(s * (v0x * e0y - v0y * e0x), s * (v1x * e1y - v1y * e1x), s * (v2x * e2y - v2y * e2x));
    return -Math.sqrt(minX) * Math.sign(minY);
  };

  const scale = size / 256;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = (x + 0.5) / scale;
      const py = (y + 0.5) / scale;

      const bgDist = roundMask
        ? Math.hypot(px - 128, py - 128) - 118
        : sdRoundedRect(px, py, 128, 128, 114, 114, 28);
      if (bgDist <= 1) {
        const aa = Math.max(0, Math.min(1, 1 - bgDist));
        const isBorder = bgDist > -5;
        setPixel(x, y, isBorder ? 66 : 23, isBorder ? 62 : 22, isBorder ? 54 : 20, Math.round(aa * 255));
      }
      const dWire = Math.min(sdSegment(px, py, 30, 128, 70, 128), sdSegment(px, py, 198, 128, 214, 128)) - 7.5;
      if (dWire <= 1) {
        setPixel(x, y, 224, 219, 209, Math.round(Math.max(0, Math.min(1, 1 - dWire)) * 255));
      }
      const dTri = sdTriangle(px, py, 68, 64, 166, 128, 68, 192);
      if (dTri <= 1) {
        const aa = Math.max(0, Math.min(1, 1 - dTri));
        if (dTri > -11) setPixel(x, y, 240, 237, 230, Math.round(aa * 255));
        else setPixel(x, y, 36, 34, 30, Math.round(aa * 255));
      }
      const dBub = Math.hypot(px - 182, py - 128);
      if (dBub - 17 <= 1) {
        const aa = Math.max(0, Math.min(1, 1 - (dBub - 17)));
        if (dBub > 7.5) setPixel(x, y, 240, 237, 230, Math.round(aa * 255));
        else setPixel(x, y, 23, 22, 20, Math.round(aa * 255));
      }
      const dJewel = Math.hypot(px - 220, py - 128) - 10;
      if (dJewel <= 1) {
        setPixel(x, y, 110, 106, 99, Math.round(Math.max(0, Math.min(1, 1 - dJewel)) * 255));
      }
    }
  }
  return buf;
}

function encodePng(rgba, width, height) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const crc32 = (b) => {
    let c = 0xffffffff;
    for (let i = 0; i < b.length; i++) {
      c ^= b[i];
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const t = Buffer.from(type, 'ascii');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

function generateAndroidIcons() {
  const densities = [
    ['mipmap-mdpi', 48],
    ['mipmap-hdpi', 72],
    ['mipmap-xhdpi', 96],
    ['mipmap-xxhdpi', 144],
    ['mipmap-xxxhdpi', 192],
  ];
  for (const [folder, size] of densities) {
    const out = path.join(resDir, folder);
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, 'ic_launcher.png'), encodePng(renderNotGateRgba(size, false), size, size));
    fs.writeFileSync(path.join(out, 'ic_launcher_round.png'), encodePng(renderNotGateRgba(size, true), size, size));
  }
}

function copyDirRecursive(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDirRecursive(s, d);
    else fs.copyFileSync(s, d);
  }
}

console.log(`Using Android SDK: ${sdkDir}`);
console.log(`Using Platform:    ${androidJar}`);
console.log(`Using Build-Tools: ${buildToolsDir}`);

// 1. Clean & prepare dirs
fs.rmSync(buildDir, { recursive: true, force: true });
fs.rmSync(assetsWwwDir, { recursive: true, force: true });
fs.mkdirSync(path.join(buildDir, 'gen'), { recursive: true });
fs.mkdirSync(path.join(buildDir, 'classes'), { recursive: true });
fs.mkdirSync(path.join(buildDir, 'dex'), { recursive: true });
fs.mkdirSync(releaseDir, { recursive: true });

// 2. Generate NOT-gate mipmap icons & copy built web app into assets/www/
generateAndroidIcons();
copyDirRecursive(distDir, assetsWwwDir);
// Service worker isn't needed inside bundled offline WebView assets
fs.rmSync(path.join(assetsWwwDir, 'sw.js'), { force: true });

// 3. Compile Android resources with aapt2
const compiledResZip = path.join(buildDir, 'compiled_res.zip');
run(aapt2, ['compile', '--dir', resDir, '-o', compiledResZip]);

// 4. Link resources + manifest into unsigned APK and generate R.java
// (Assets are added below via `jar` so ZIP entries always use POSIX forward slashes on Windows!)
const unsignedApk = path.join(buildDir, 'app-unsigned.apk');
run(aapt2, [
  'link',
  '-o', unsignedApk,
  '-I', androidJar,
  '--manifest', path.join(androidDir, 'AndroidManifest.xml'),
  '--java', path.join(buildDir, 'gen'),
  '--auto-add-overlay',
  compiledResZip,
]);

// 5. Compile MainActivity.java + generated R.java
const javaFiles = [];
const walkJava = (dir) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkJava(p);
    else if (e.name.endsWith('.java')) javaFiles.push(p);
  }
};
walkJava(path.join(androidDir, 'src'));
walkJava(path.join(buildDir, 'gen'));

run(javac, [
  '--release', '11',
  '-encoding', 'UTF-8',
  '-cp', androidJar,
  '-d', path.join(buildDir, 'classes'),
  ...javaFiles,
]);

// 6. Dex bytecode with d8
const classFiles = [];
const walkClass = (dir) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkClass(p);
    else if (e.name.endsWith('.class')) classFiles.push(p);
  }
};
walkClass(path.join(buildDir, 'classes'));

// Invoke d8.jar directly via java to avoid Windows cmd.exe space-quoting bugs in .bat wrappers
run(java, [
  '-cp', d8Jar,
  'com.android.tools.r8.D8',
  '--release',
  '--min-api', '24',
  '--lib', androidJar,
  '--output', path.join(buildDir, 'dex'),
  ...classFiles,
]);

// 7. Insert classes.dex and assets/www/* using `jar` (forces POSIX '/' paths inside ZIP on Windows)
run('jar', ['uf', unsignedApk, '-C', path.join(buildDir, 'dex'), 'classes.dex']);
run('jar', ['uf', unsignedApk, '-C', androidDir, 'assets/www']);

// 8. Zipalign APK on 4-byte boundaries
const alignedApk = path.join(buildDir, 'app-aligned.apk');
run(zipalign, ['-f', '-p', '4', unsignedApk, alignedApk]);

// 9. Resolve signing keystore (env vars or standard ~/.android/debug.keystore)
let keystore = process.env.VHDL_KEYSTORE || path.join(os.homedir(), '.android', 'debug.keystore');
let ksPass = process.env.VHDL_KEYSTORE_PASS || 'android';
let keyAlias = process.env.VHDL_KEY_ALIAS || 'androiddebugkey';

if (!fs.existsSync(keystore)) {
  fs.mkdirSync(path.dirname(keystore), { recursive: true });
  run(keytool, [
    '-genkeypair', '-v',
    '-keystore', keystore,
    '-storepass', ksPass,
    '-alias', keyAlias,
    '-keypass', ksPass,
    '-keyalg', 'RSA',
    '-keysize', '2048',
    '-validity', '10000',
    '-dname', 'CN=Android Debug,O=Android,C=US',
  ]);
}

// 10. Sign & verify APK via apksigner.jar directly (immune to spaces in paths)
fs.rmSync(finalApk, { force: true });
run(java, [
  '-jar', apksignerJar,
  'sign',
  '--ks', keystore,
  '--ks-pass', `pass:${ksPass}`,
  '--ks-key-alias', keyAlias,
  '--out', finalApk,
  alignedApk,
]);

run(java, ['-jar', apksignerJar, 'verify', '--verbose', finalApk]);

const sizeBytes = fs.statSync(finalApk).size;
console.log(`\nBuilt signed APK successfully: ${finalApk} (${(sizeBytes / 1024).toFixed(1)} KB / ${sizeBytes} bytes)`);
