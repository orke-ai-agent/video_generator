const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

function log(message, meta) {
  if (meta === undefined) {
    console.log(`[start] ${message}`);
    return;
  }
  console.log(`[start] ${message}`, meta);
}

function fail(message, error) {
  console.error(`[start] ${message}`, error?.stack || error?.message || error);
  process.exit(1);
}

function runCommand(command, args) {
  return new Promise((resolve, reject) => {
    log(`Running: ${command} ${args.join(' ')}`);
    const child = spawn(command, args, {
      cwd: path.join(__dirname, '..'),
      stdio: 'inherit',
      shell: false,
    });

    child.on('error', reject);
    child.on('exit', (code) => {
      if (code === 0) {
        resolve();
        return;
      }
      reject(new Error(`${command} exited with code ${code}`));
    });
  });
}

function pickLanAddress() {
  const nets = os.networkInterfaces();
  for (const entries of Object.values(nets)) {
    for (const item of entries || []) {
      if (item.family === 'IPv4' && !item.internal) {
        return item.address;
      }
    }
  }
  return '127.0.0.1';
}

async function main() {
  const repoRoot = path.join(__dirname, '..');
  const buildDir = path.join(repoRoot, 'build', 'web');
  log('Building Flutter web application.');
  await runCommand('flutter', ['build', 'web']);

  const port = String(
    process.env.PORT ||
      process.env.VIDEO_MAKER_PORT ||
      '3013',
  );
  const host =
    process.env.HOST ||
    process.env.VIDEO_MAKER_HOST ||
    '0.0.0.0';
  const lanAddress = pickLanAddress();

  log(`Flutter build is ready at ${buildDir}`);
  log(`Starting server on ${host}:${port}`);
  log(`Local URL: http://127.0.0.1:${port}`);
  log(`LAN URL: http://${lanAddress}:${port}`);

  const child = spawn(process.execPath, ['server.js'], {
    cwd: repoRoot,
    stdio: 'inherit',
    env: {
      ...process.env,
      PORT: port,
      HOST: host,
    },
  });

  const shutdown = (signal) => {
    if (!child.killed) {
      child.kill(signal);
    }
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  child.on('error', (error) => fail('Failed to start server.', error));
  child.on('exit', (code, signal) => {
    if (signal) {
      process.exit(0);
      return;
    }
    if (code === 0) {
      process.exit(0);
      return;
    }
    fail(`Server exited with code ${code}.`);
  });
}

main().catch((error) => fail('Startup failed.', error));
