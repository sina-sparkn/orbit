// scripts/run_tests.mjs — Reproducible test runner separating infrastructure setup from test failures.

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const EXIT_APP_FAILURE = 1;
const EXIT_INFRA_FAILURE = 2;

function ensureSdkMock() {
  const mockSrc = path.resolve('tools/sdk_mock');
  const nodeModulesDir = path.resolve('node_modules');
  const targetSdkDir = path.join(nodeModulesDir, 'sdk');

  if (!fs.existsSync(mockSrc)) {
    throw new Error(`Missing tracked SDK mock at ${mockSrc}`);
  }

  fs.mkdirSync(nodeModulesDir, { recursive: true });

  const requiredFiles = ['package.json', 'index.js', 'db.js'];
  const needsCopy = requiredFiles.some(
    (f) => !fs.existsSync(path.join(targetSdkDir, f)),
  );

  if (needsCopy) {
    fs.mkdirSync(targetSdkDir, { recursive: true });
    for (const file of requiredFiles) {
      fs.copyFileSync(path.join(mockSrc, file), path.join(targetSdkDir, file));
    }
  }
}

function collectTestFiles(dirs) {
  const files = [];
  for (const dir of dirs) {
    const absDir = path.resolve(dir);
    if (!fs.existsSync(absDir)) {
      throw new Error(`Required test directory not found: ${dir}`);
    }
    const entries = fs.readdirSync(absDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isFile() && entry.name.endsWith('.test.js')) {
        files.push(path.join(dir, entry.name));
      }
    }
  }
  return files.sort();
}

try {
  const [major] = process.versions.node.split('.').map(Number);
  if (!Number.isFinite(major) || major < 22) {
    throw new Error(`Node.js >= 22 is required (found v${process.versions.node}) for node:sqlite and registerHooks.`);
  }
  ensureSdkMock();
} catch (err) {
  console.error(`[INFRASTRUCTURE ERROR] Test environment setup failed: ${err.message}`);
  process.exit(EXIT_INFRA_FAILURE);
}

let testFiles;
try {
  testFiles = collectTestFiles(['tests_tgcloud', 'relay/test']);
  if (testFiles.length === 0) {
    throw new Error('No *.test.js files discovered.');
  }
} catch (err) {
  console.error(`[INFRASTRUCTURE ERROR] Test discovery failed: ${err.message}`);
  process.exit(EXIT_INFRA_FAILURE);
}

const result = spawnSync(
  process.execPath,
  ['--test', ...testFiles],
  { stdio: 'inherit' },
);

if (result.error) {
  console.error(`[INFRASTRUCTURE ERROR] Could not spawn node --test: ${result.error.message}`);
  process.exit(EXIT_INFRA_FAILURE);
}

if (result.status !== 0) {
  console.error(`[APPLICATION TEST FAILURE] ${testFiles.length} test files executed; node --test exited with code ${result.status}.`);
  process.exit(result.status || EXIT_APP_FAILURE);
}
