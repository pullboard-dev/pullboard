/** Refuse a submit run in a seat's own checkout while the item's work sits in its item folder [B5,C7,#63]. */
import { resolve } from 'node:path';
import { checkoutHead } from '../../../../../packages/git/index.js';
import { tryGit } from '../../../../../packages/git/index.js';
import { Refused } from '../../../../../packages/kernel/index.js';
import { itemFolderPath } from '../item/folder/identity.js';
import { trunkBranch } from '../item/folder.js';
import { fileSystemAdapter } from '../../../../../packages/fs/index.js';

const fs = fileSystemAdapter();

/**
 * Refuse NOT_YOURS when `root` is the seat checkout and the item's item folder beside it holds commits that neither the
 * seat's HEAD nor the trunk has: the item's own work.
 * Why: submit gates the HEAD of the checkout it runs in, so a builder who ran it from the seat folder had the seat's old
 * main gated instead of the item branch (#63). A seat that builds in its own checkout still submits from there: its item
 * folder, if claim opened one, is left at the claim's base. That base is the trunk at claim time, which a seat that has
 * not merged the trunk since lacks, so a folder holding only trunk commits holds no work and is not refused.
 *
 * @param {string} root - The checkout submit runs in.
 * @param {string} seatPath - The holder seat's registered checkout.
 * @param {number} id - The item being submitted.
 * @returns {void}
 */
export function refuseSeatFolderSubmit(root, seatPath, id) {
  if (!seatPath || resolve(root) !== resolve(seatPath)) return;
  const folder = itemFolderPath(seatPath, id);
  if (!fs.exists(folder)) return;
  const itemHead = checkoutHead(folder);
  const seatHead = checkoutHead(root);
  if (!itemHead || !seatHead || itemHead === seatHead) return;
  if (tryGit(root, ['merge-base', '--is-ancestor', itemHead, seatHead]).status === 0) return;
  const trunk = `refs/heads/${trunkBranch(root)}`;
  if (tryGit(root, ['merge-base', '--is-ancestor', itemHead, trunk]).status === 0) return;
  throw new Refused('NOT_YOURS', `this is the seat folder, whose HEAD lacks #${id}'s work; #${id} is built in its item folder ${folder} at ${itemHead.slice(0, 12)}`,
    `submit it from the item folder: cd '${folder.replaceAll("'", "'\\''")}' && pullboard submit ${id}`);
}
