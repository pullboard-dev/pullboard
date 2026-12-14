/** Extract a released client from the committed release fixture without racing a short-reading tar process [C7]. */
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import {
  basename,
  dirname,
  join,
  resolve,
} from 'node:path';
import RELEASES from './releases.json' with { type: 'json' };

const REPOSITORY = resolve(import.meta.dirname, '../../../../..');

/**
 * The released clients the replay tests run, carried in a git bundle beside this file so a checkout with no history or
 * tags still has them. Each bundle tag holds, at their original blob ids, the files the tests import from that release:
 * the import closure of src/board.js, src/engine.js, src/exchange.js and src/machine.js, the doctrine text they read and
 * package.json. releases.json records each release's source commit and every file's blob id, checked on every unpack.
 */
const BUNDLE = join(import.meta.dirname, 'releases.bundle');

/** The bundle tag for a release named by its tag or its full source commit, or null for any other revision. */
function bundleTag(reference) {
  for (const [tag, release] of Object.entries(RELEASES)) if (reference === tag || reference === release.commit) return tag;
  return null;
}

/** Git with no inherited repository, index or work tree. */
function git(args, options) {
  const env = { ...process.env };
  for (const name of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_COMMON_DIR']) delete env[name];
  return spawnSync('git', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, ...options, env });
}

/** Throw when a git step refused. */
function refused(result, step, reference, directory) {
  if (result.status === 0 && !result.error) return;
  throw new Error(`${step} ${reference} failed for ${directory}: status ${result.status}; ${result.stderr || result.error?.message || ''}`);
}

/**
 * Write the tar archive of a release to `archive`: a pinned release from the committed bundle, after checking its files
 * against the recorded blob ids; any other revision (such as HEAD) from this checkout.
 *
 * @param {string} reference
 * @param {string} archive
 * @returns {void}
 */
export function releaseArchive(reference, archive) {
  const tag = bundleTag(reference);
  if (!tag) {
    refused(git(['archive', `--output=${archive}`, reference], { cwd: REPOSITORY }), 'git archive', reference, archive);
    return;
  }
  const scratch = `${archive}.git`;
  try {
    refused(git(['clone', '-q', '--bare', BUNDLE, scratch]), 'git clone of bundled', reference, archive);
    const listed = git(['--git-dir', scratch, 'ls-tree', '-r', `refs/tags/${tag}`]);
    refused(listed, 'git ls-tree of bundled', reference, archive);
    const files = Object.fromEntries(listed.stdout.trim().split('\n').map(line => {
      const [meta, path] = line.split('\t');
      return [path, meta.split(' ')[2]];
    }));
    const expected = RELEASES[tag].files;
    if (JSON.stringify(Object.entries(files).sort()) !== JSON.stringify(Object.entries(expected).sort())) {
      throw new Error(`the bundled ${reference} differs from the blob ids releases.json records for release commit ${RELEASES[tag].commit}`);
    }
    refused(git(['--git-dir', scratch, 'archive', `--output=${archive}`, `refs/tags/${tag}`]), 'git archive', reference, archive);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/**
 * Archive a release to a file, then ask tar to read that file so an early tar exit cannot break Git's pipe.
 *
 * @param {string} tag
 * @param {string} directory
 * @returns {void}
 */
export function unpackRelease(tag, directory) {
  const archive = join(dirname(directory), `${basename(directory)}-${randomUUID()}.tar`);
  try {
    releaseArchive(tag, archive);
    const extracted = spawnSync('tar', ['-x', '-f', archive, '-C', directory], { encoding: 'utf8' });
    if (extracted.status !== 0 || extracted.error) {
      throw new Error(`tar failed to unpack ${tag} into ${directory}: status ${extracted.status}; stderr: ${extracted.stderr || extracted.error?.message || ''}`);
    }
  } finally {
    rmSync(archive, { force: true });
  }
}
