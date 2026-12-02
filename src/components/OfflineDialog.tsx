import { useState } from "react";
import type {
  OfflineProvisionProgress,
  OfflineStatus,
} from "../offline/cacheManager";
import { ModalDialog } from "./ModalDialog";

export interface OfflineDialogProps {
  open: boolean;
  status: OfflineStatus | null;
  loading: boolean;
  provisionProgress: OfflineProvisionProgress | null;
  actionError: string | null;
  verifiedSha256: Record<string, string> | null;
  onRefresh: () => Promise<void>;
  onProvision: () => Promise<void>;
  onClearCache: () => Promise<void>;
  onDismiss: () => void;
}

export function OfflineDialog({
  open,
  status,
  loading,
  provisionProgress,
  actionError,
  verifiedSha256,
  onRefresh,
  onProvision,
  onClearCache,
  onDismiss,
}: OfflineDialogProps) {
  const [showAssetDetails, setShowAssetDetails] = useState(false);

  const isReady = status?.offlineReady === true;
  const cachedCount = status?.cachedAssets.length ?? 0;
  const totalCount = status?.totalAssets ?? 0;

  return (
    <ModalDialog
      open={open}
      onDismiss={onDismiss}
      title="Offline Bundle & Verification"
      closedBy="any"
      maxWidthClass="max-w-xl"
    >
      <div className="flex flex-col gap-4">
        <div className="border border-rules bg-paper-alt p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-medium uppercase tracking-wider text-graphite">
                Offline Status
              </p>
              <p
                className={`mt-0.5 text-sm font-semibold ${
                  isReady ? "text-ink" : "text-warning"
                }`}
              >
                {status === null
                  ? "Checking Cache Storage..."
                  : !status.supported
                    ? "Cache Storage unavailable in this browser"
                    : isReady
                      ? "Offline Ready (all required assets verified in Cache Storage)"
                      : "Not Offline Ready"}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void onRefresh()}
              disabled={loading}
              className="min-h-11 border border-rules bg-paper px-3 py-1.5 font-mono text-xs text-ink transition-colors hover:border-ink disabled:opacity-50 md:min-h-9"
            >
              Recheck
            </button>
          </div>

          {status?.supported ? (
            <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 border-t border-rules pt-3 text-xs sm:grid-cols-4">
              <div>
                <dt className="text-graphite">Cached Assets</dt>
                <dd className="font-mono font-medium tabular-nums text-ink">
                  {cachedCount} / {totalCount}
                </dd>
              </div>
              <div>
                <dt className="text-graphite">Service Worker</dt>
                <dd className="font-mono font-medium text-ink">
                  {status.registered ? "Registered" : "Not Registered"}
                </dd>
              </div>
              <div>
                <dt className="text-graphite">Recognizer Model</dt>
                <dd
                  className={`font-mono font-medium ${
                    status.recWeightsAvailable ? "text-ink" : "text-warning"
                  }`}
                >
                  {status.recWeightsAvailable ? "Cached" : "Missing"}
                </dd>
              </div>
              <div>
                <dt className="text-graphite">Bundle Version</dt>
                <dd className="font-mono font-medium text-ink">
                  {status.bundleVersion ?? "Unknown"}
                </dd>
              </div>
            </dl>
          ) : null}
        </div>

        {provisionProgress ? (
          <div className="border border-rules bg-paper-alt p-3">
            <div className="flex items-center justify-between gap-2 font-mono text-xs text-ink">
              <span>Downloading &amp; verifying SHA-256...</span>
              <span className="tabular-nums">
                {provisionProgress.completed} / {provisionProgress.total}
              </span>
            </div>
            <progress
              value={provisionProgress.completed}
              max={Math.max(1, provisionProgress.total)}
              className="mt-2 h-2 w-full accent-cobalt"
            />
            <p className="mt-1.5 truncate font-mono text-xs text-graphite">
              {provisionProgress.currentAsset}
            </p>
          </div>
        ) : null}

        {actionError || status?.error ? (
          <div
            role="alert"
            className="border border-danger bg-paper-alt p-3 text-xs text-danger"
          >
            {actionError ?? status?.error}
          </div>
        ) : null}

        {verifiedSha256 && Object.keys(verifiedSha256).length > 0 ? (
          <div className="border border-rules bg-paper-alt p-3">
            <p className="text-xs font-medium uppercase tracking-wider text-graphite">
              SHA-256 Verified Artifacts
            </p>
            <ul className="mt-2 flex flex-col gap-1 font-mono text-xs text-ink">
              {Object.entries(verifiedSha256).map(([url, digest]) => (
                <li key={url} className="flex flex-wrap justify-between gap-2">
                  <span>{url}</span>
                  <span className="text-graphite">{digest.slice(0, 16)}...</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {status && (status.missingAssets.length > 0 || status.cachedAssets.length > 0) ? (
          <div className="border-t border-rules pt-2">
            <button
              type="button"
              onClick={() => setShowAssetDetails((prev) => !prev)}
              aria-expanded={showAssetDetails}
              className="inline-flex min-h-11 items-center font-mono text-xs text-cobalt-deep underline-offset-2 hover:underline md:min-h-0"
            >
              {showAssetDetails
                ? "Hide asset inventory"
                : `Inspect asset inventory (${status.missingAssets.length} missing, ${status.cachedAssets.length} cached)`}
            </button>

            {showAssetDetails ? (
              <div className="mt-2 grid gap-3 sm:grid-cols-2">
                <div className="border border-rules bg-paper-alt p-2.5">
                  <p className="text-xs font-semibold text-ink">
                    Missing ({status.missingAssets.length})
                  </p>
                  {status.missingAssets.length === 0 ? (
                    <p className="mt-1 text-xs text-graphite">None</p>
                  ) : (
                    <ul className="mt-1 max-h-36 overflow-y-auto font-mono text-[11px] text-warning">
                      {status.missingAssets.map((url) => (
                        <li key={url} className="truncate py-0.5">
                          {url}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <div className="border border-rules bg-paper-alt p-2.5">
                  <p className="text-xs font-semibold text-ink">
                    Cached ({status.cachedAssets.length})
                  </p>
                  {status.cachedAssets.length === 0 ? (
                    <p className="mt-1 text-xs text-graphite">None</p>
                  ) : (
                    <ul className="mt-1 max-h-36 overflow-y-auto font-mono text-[11px] text-graphite">
                      {status.cachedAssets.map((url) => (
                        <li key={url} className="truncate py-0.5">
                          {url}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-rules pt-3">
          <button
            type="button"
            onClick={() => void onClearCache()}
            disabled={loading || !status?.supported}
            className="min-h-11 border border-rules bg-paper px-3.5 py-2 text-sm font-medium text-danger transition-colors hover:border-danger disabled:opacity-50 md:min-h-10"
          >
            Clear Offline Cache
          </button>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onDismiss}
              className="min-h-11 border border-rules bg-paper px-4 py-2 text-sm font-medium text-ink transition-colors hover:bg-paper-alt md:min-h-10"
            >
              Close
            </button>
            <button
              type="button"
              onClick={() => void onProvision()}
              disabled={loading || !status?.supported}
              className="min-h-11 border border-ink bg-ink px-4 py-2 text-sm font-medium text-paper transition-colors hover:border-cobalt-deep hover:bg-cobalt-deep disabled:opacity-50 md:min-h-10"
            >
              {loading && provisionProgress
                ? "Downloading..."
                : "Download for Offline Use"}
            </button>
          </div>
        </div>
      </div>
    </ModalDialog>
  );
}
