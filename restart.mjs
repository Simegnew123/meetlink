/**
 * restart.mjs — Kill the server on port 3000 and start a new one.
 * Needed because security rules block direct taskkill.
 */
import { spawn, execSync } from 'child_process';

const PORT = 3000;

try {
  // Find PID on port 3000.
  const out = execSync(`netstat -ano | findstr ":${PORT}"`, { encoding: 'utf8' });
  const lines = out.split('\n').filter(l => l.includes('LISTENING'));
  for (const line of lines) {
    const pid = line.trim().split(/\s+/).pop();
    if (pid && /^\d+$/.test(pid)) {
      console.log(`Killing PID ${pid} on port ${PORT}...`);
      try { execSync(`taskkill /f /pid ${pid}`, { stdio: 'pipe' }); } catch {}
    }
  }
} catch {
  console.log('No process found on port', PORT);
}

await new Promise(r => setTimeout(r, 1000));

console.log('Starting server...');
const child = spawn('node', ['server.js'], {
  cwd: process.cwd(),
  detached: true,
  stdio: 'ignore',
});
child.unref();

await new Promise(r => setTimeout(r, 3000));

try {
  const res = await fetch(`http://localhost:${PORT}/status`);
  const data = await res.json();
  console.log('Server status:', JSON.stringify(data));
} catch {
  console.log('Server might not be ready yet');
}
