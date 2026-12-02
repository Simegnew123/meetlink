/**
 * make-cert.mjs — Generate a self-signed TLS certificate for MeetLink.
 * Run: node make-cert.mjs
 * Outputs: certs/server.key, certs/server.crt
 */
import { mkdirSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { execSync } from 'child_process';
import { generate } from 'selfsigned';

const __dirname = dirname(fileURLToPath(import.meta.url));

// The hostnames/IPs the cert will be valid for.
const altNames = [
  { type: 2, value: 'localhost' },
  { type: 7, ip: '127.0.0.1' },
];

// Also include the user's current LAN IPs if detectable.
try {
  const out = execSync('ipconfig', { encoding: 'utf8' });
  const lines = out.split(/\r?\n/);
  for (const line of lines) {
    const m = line.match(/IPv4 Address[^:]*:\s*([\d.]+)/);
    if (m && !altNames.some(n => n.ip === m[1])) altNames.push({ type: 7, ip: m[1] });
  }
} catch { /* ignore */ }

const attributes = [
  { name: 'commonName', value: 'MeetLink' },
  { name: 'organizationName', value: 'MeetLink' },
];

const pems = await generate(attributes, {
  days: 398,                    // Chrome limit
  keySize: 2048,
  algorithm: 'sha256',
  extensions: [
    { name: 'subjectAltName', altNames },
  ],
});

mkdirSync(join(__dirname, 'certs'), { recursive: true });
writeFileSync(join(__dirname, 'certs', 'server.key'), pems.private);
writeFileSync(join(__dirname, 'certs', 'server.crt'), pems.cert);

const ips = altNames.filter(n => n.type === 7).map(n => n.ip).join(', ');
console.log('✅ Self-signed certificate created:');
console.log('   certs/server.key');
console.log('   certs/server.crt');
console.log(`   Valid for: ${ips}, localhost`);
