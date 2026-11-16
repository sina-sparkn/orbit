import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

test('Syntax & Import Check — All modules in tgcloud/ pass node --check without syntax errors', () => {
  const tgcloudDir = path.resolve('tgcloud');
  
  function getJsFiles(dir) {
    let results = [];
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        results = results.concat(getJsFiles(fullPath));
      } else if (entry.isFile() && entry.name.endsWith('.js')) {
        results.push(fullPath);
      }
    }
    return results;
  }

  const jsFiles = getJsFiles(tgcloudDir);
  assert(jsFiles.length > 0, 'Must find .js files in tgcloud/');

  for (const file of jsFiles) {
    try {
      execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
    } catch (err) {
      const stderr = err.stderr ? err.stderr.toString() : err.message;
      assert.fail(`Syntax error in ${path.relative(process.cwd(), file)}:\n${stderr}`);
    }
  }
});
