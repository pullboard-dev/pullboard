/** Keep one compatibility setup move recoverable without stealing an interrupted work result [S1]. */
import { loadConfig } from '../../../../config/index.js';
import { captureSpecApprovalBaseline } from '../approval.js';

/** Establish cold local authority inside the checkout lease; a Git-synced board keeps its shared authority. */
export function ensureSpecApprovalCoordinator(ctx, board, baseline, { gitSyncLinked, ensureCoordinator }) {
  if (!baseline || !ctx.info.isMain || gitSyncLinked(ctx.info.root)) return;
  ensureCoordinator(board, ctx.info.root);
}

/** Capture the setup payload once; only a main-checkout command can establish it. */
export function initialSpecApprovalBaseline(ctx, board, operation, { specApprovalBaselineExists }) {
  if (!ctx.info.isMain || operation === 'recordSpecApprovalBaseline') return null;
  return specApprovalBaselineExists(board) ? null : captureSpecApprovalBaseline(ctx.info.root, loadConfig(ctx.info.root));
}
