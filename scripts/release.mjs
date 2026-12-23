// Builds the Windows installer into dist. With --publish it also puts it on GitHub Releases, where installed copies find it.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8')), { owner, repo } = pkg.build.publish, tag = `v${pkg.version}`, slug = `${owner}/${repo}`;
const publish = process.argv.includes('--publish'), keep = process.argv.includes('--keep');
const run = (cmd, args, o = {}) => execFileSync(cmd, args, { stdio: 'inherit', ...o });
const gh = (...a) => execFileSync('gh', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
if (publish) {
  if (gh('repo', 'view', slug, '--json', 'visibility', '-q', '.visibility').trim() !== 'PUBLIC') throw new Error(`${slug} is not public, so installed copies could not see the release.`);
  let there = true; try { gh('release', 'view', tag, '-R', slug); } catch { there = false; }
  if (there) throw new Error(`${tag} is already released. Raise the version in package.json first.`);
}
// A very long folder path breaks the installer build, so it happens in a short one.
const dir = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'fgb-'));
try {
  for (const f of ['src', 'build', 'resources', 'package.json', 'package-lock.json', 'node_modules']) fs.cpSync(f, path.join(dir, f), { recursive: true });
  run(process.execPath, [path.join(dir, 'node_modules/electron-builder/cli.js'), '--win', 'nsis', '--publish', 'never'], { cwd: dir });
  const exe = `ForeGPT-Setup-${pkg.version}.exe`, files = [exe, `${exe}.blockmap`, 'latest.yml'];
  fs.mkdirSync('dist', { recursive: true });
  for (const f of files) fs.copyFileSync(path.join(dir, 'dist', f), path.join('dist', f));
  if (publish) run('gh', ['release', 'create', tag, ...files.map(f => path.join('dist', f)), '-R', slug, '--title', `ForeGPT ${pkg.version}`, '--generate-notes']);
  console.log(`Done: dist/${exe}${publish ? `, released as ${tag}` : ''}${keep ? `\nBuild folder: ${dir}` : ''}`);
} finally { if (!keep) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
