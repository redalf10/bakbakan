import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMultiplayerRelay, getLanIpv4Addresses, MAX_PLAYERS } from './mp-relay.mjs';

const __dirname = resolve(fileURLToPath(import.meta.url), '..');
const DIST_DIR = resolve(__dirname, '..', 'dist');
const PORT = Number(process.env.PORT || 4173);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.wasm': 'application/wasm',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
};

if (!existsSync(join(DIST_DIR, 'index.html'))) {
  console.error('Missing dist/index.html — run "npm run build" first (or use "npm run lan:build").');
  process.exit(1);
}

const relay = createMultiplayerRelay();

const server = createServer((req, res) => {
  if (relay.handleInfoRequest(req, res, PORT)) return;

  const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
  let relPath = decodeURIComponent(url.pathname);
  if (relPath === '/' || relPath === '') relPath = '/index.html';

  const safePath = normalize(relPath).replace(/^(\.\.(\/|\\|$))+/, '');
  let filePath = join(DIST_DIR, safePath);

  if (!filePath.startsWith(DIST_DIR) || !existsSync(filePath) || statSync(filePath).isDirectory()) {
    filePath = join(DIST_DIR, 'index.html');
  }

  const ext = extname(filePath).toLowerCase();
  res.statusCode = 200;
  res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
  if (ext === '.html' || safePath.endsWith('sw.js')) {
    res.setHeader('Cache-Control', 'no-cache');
  }
  createReadStream(filePath).pipe(res);
});

server.on('upgrade', (req, socket, head) => {
  if (!relay.handleUpgrade(req, socket, head)) {
    socket.destroy();
  }
});

server.listen(PORT, '0.0.0.0', () => {
  const ips = getLanIpv4Addresses();
  console.log('');
  console.log('======================================================');
  console.log(`  RAKRAKAN — SAME-WIFI MULTIPLAYER SERVER (MAX ${MAX_PLAYERS})`);
  console.log('======================================================');
  console.log(`  Host PC : http://localhost:${PORT}`);
  if (ips.length > 0) {
    for (const ip of ips) {
      console.log(`  WiFi URL: http://${ip}:${PORT}`);
    }
    console.log('');
    console.log('  Open the WiFi URL above on phones/PCs on the SAME WiFi.');
  } else {
    console.log('  No LAN IPv4 address detected. Connect to a WiFi network.');
  }
  console.log('======================================================');
  console.log('');
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    relay.close();
    server.close(() => process.exit(0));
  });
}
