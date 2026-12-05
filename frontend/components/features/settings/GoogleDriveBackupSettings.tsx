"use client";

import {
  AlertTriangle,
  CalendarClock,
  Cloud,
  CloudOff,
  CloudUpload,
  DatabaseBackup,
  Loader2,
  RefreshCw,
  RotateCcw,
  Trash2,
  Unplug,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Skeleton,
} from "@/components/ui/index";
import { Switch } from "@/components/ui/switch";
import {
  connectGoogleDrive,
  createWorkspaceBackup,
  deleteGoogleDriveBackups,
  disconnectGoogleDrive,
  getBackupOperation,
  getGoogleDriveBackupStatus,
  listWorkspaceBackups,
  restoreWorkspaceBackup,
  setBackupSchedule,
  type BackupStatus,
  type GoogleDriveBackupStatus,
  type WorkspaceBackup,
} from "@/lib/api/backups";
import {
  applyTerminalBackupOperation,
  loadBackupSettingsData,
  pollBackupOperation,
} from "@/lib/api/backupLifecycle";
import { APIRequestError } from "@/lib/api/client";

import { RestoreBackupDialog } from "./RestoreBackupDialog";
import { SettingsGroup, SettingsRow, StatusPill } from "./SettingsRows";

const ACTIVE_BACKUP_STATUSES = new Set<BackupStatus>(["pending", "exporting", "uploading"]);
const EMPTY_BACKUP_STATUS: GoogleDriveBackupStatus = {
  configured: true,
  enabled: false,
  connection_status: null,
  google_email: null,
  last_attempt_at: null,
  last_success_at: null,
  next_due_at: null,
  consecutive_failures: 0,
  active_operation: null,
  restore_points: [],
};

export function shouldPollBackupOperation(status: BackupStatus): boolean {
  return ACTIVE_BACKUP_STATUSES.has(status);
}

function formatDateTime(value: string | null): string {
  if (!value) return "Not yet";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Unavailable";
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

function formatBytes(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes) || bytes < 0) return "Size unavailable";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatItemCounts(counts: Record<string, number>): string[] {
  return Object.entries(counts)
    .filter(([, count]) => count > 0)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([name, count]) => {
      const normalized = name.replaceAll("_", " ");
      const singular = normalized.endsWith("s") ? normalized.slice(0, -1) : normalized;
      return `${count.toLocaleString()} ${count === 1 ? singular : normalized}`;
    });
}

function operationLabel(operation: WorkspaceBackup): string {
  const noun = operation.operation_kind === "restore" ? "restore" : "backup";
  if (operation.status === "pending") return `Preparing ${noun}`;
  if (operation.status === "exporting") return "Exporting workspace";
  if (operation.status === "uploading") {
    return operation.operation_kind === "restore" ? "Restoring workspace" : "Uploading backup";
  }
  if (operation.status === "failed") return `${noun[0].toUpperCase()}${noun.slice(1)} failed`;
  return `${noun[0].toUpperCase()}${noun.slice(1)} complete`;
}

function isNotConfigured(error: unknown): boolean {
  return error instanceof APIRequestError && error.errorCode === "GOOGLE_DRIVE_NOT_CONFIGURED";
}

/**
 * The error for a failed status refresh, or null when the card already says it: "not
 * configured" shown next to the "Backup is unavailable" panel. Any other failure, or a
 * stale configured status on screen, still gets its message.
 */
export function statusErrorMessage(error: unknown, shown: Pick<GoogleDriveBackupStatus, "configured">): string | null {
  return isNotConfigured(error) && !shown.configured ? null : safeBackupError(error);
}

function safeBackupError(error: unknown): string {
  if (error instanceof APIRequestError) {
    if (error.errorCode === "GOOGLE_DRIVE_REAUTHORIZATION_REQUIRED") {
      return "Google Drive authorization has expired. Reconnect to continue.";
    }
    if (error.errorCode === "GOOGLE_DRIVE_NOT_CONFIGURED") {
      return "Google Drive backup is not configured for this installation.";
    }
    if (error.errorCode === "BACKUP_OPERATION_ACTIVE") {
      return "Another backup or restore is already running.";
    }
    if (error.errorCode === "GOOGLE_DRIVE_RETRYABLE") {
      return "Google Drive is temporarily unavailable. Try again shortly.";
    }
  }
  return "The backup request could not be completed. Refresh and try again.";
}

interface GoogleDriveBackupSettingsViewProps {
  status: GoogleDriveBackupStatus;
  backups: WorkspaceBackup[];
  actionPending?: boolean;
  error?: string | null;
  message?: string | null;
  listUnavailable?: boolean;
  onBackup: () => void;
  onConnect: () => void;
  onDeleteBackups: () => void;
  onDisconnect: () => void;
  onRefresh: () => void;
  onRestore: (backup: WorkspaceBackup) => void;
  onScheduleChange: (enabled: boolean) => void;
}

export function GoogleDriveBackupSettingsView({
  status,
  backups,
  actionPending = false,
  error = null,
  message = null,
  listUnavailable = false,
  onBackup,
  onConnect,
  onDeleteBackups,
  onDisconnect,
  onRefresh,
  onRestore,
  onScheduleChange,
}: GoogleDriveBackupSettingsViewProps) {
  const connected = status.connection_status === "connected";
  const attention =
    status.connection_status === "reauthorization_required" ||
    status.connection_status === "failed";
  const active = Boolean(
    status.active_operation && shouldPollBackupOperation(status.active_operation.status)
  );
  const locked = active || actionPending;

  let statusLabel = "Not connected";
  let statusVariant: "outline" | "destructive" | "secondary" = "secondary";
  if (connected) {
    statusLabel = "Connected";
    statusVariant = "outline";
  } else if (attention) {
    statusLabel = "Authorization required";
    statusVariant = "destructive";
  } else if (!status.configured) {
    statusLabel = "Unavailable";
    statusVariant = "destructive";
  }

  return (
    <div className="flex flex-col gap-7">
      <SettingsGroup
        title="Google Drive backup"
        action={
          <StatusPill tone={statusVariant === "destructive" ? "danger" : connected ? "sage" : "mute"} dot>
            {statusLabel}
          </StatusPill>
        }
      >
        {!status.configured ? (
          <SettingsRow
            leading={<CloudOff aria-hidden="true" className="size-4 shrink-0 text-danger" />}
            label="Backup is unavailable"
            hint="Google Drive credentials have not been configured for this installation."
          />
        ) : !connected ? (
          <SettingsRow
            leading={attention ? <AlertTriangle aria-hidden="true" className="size-4 shrink-0 text-danger" /> : null}
            label={attention ? "Reconnect Google Drive" : "Google account"}
            hint={
              attention
                ? "Authorization must be renewed before automatic or manual backups can continue."
                : "Not connected. Keep five private workspace snapshots in Drive app data, made daily."
            }
          >
            <Button type="button" size="sm" variant="outline" onClick={onConnect} disabled={locked}>
              <Cloud aria-hidden="true" />
              {attention ? "Reconnect" : "Connect Google Drive"}
            </Button>
          </SettingsRow>
        ) : (
          <>
            <SettingsRow label="Google account" hint="Keeps five private workspace snapshots in Drive app data.">
              <span className="max-w-full truncate font-mono text-xs text-mute">{status.google_email ?? "Connected account"}</span>
            </SettingsRow>
            <SettingsRow
              label="Daily backup"
              hint={status.enabled ? "Retention: 5 snapshots. Older ones are deleted." : "Paused. No backups run, including Back up now."}
            >
              <Switch
                aria-label="Daily backup"
                checked={status.enabled}
                disabled={locked}
                onCheckedChange={onScheduleChange}
              />
            </SettingsRow>
            <SettingsRow
              label="Last successful"
              hint={
                active && status.active_operation ? (
                  <span aria-live="polite" className="inline-flex items-center gap-1.5">
                    <Loader2 aria-hidden="true" className="size-3 animate-spin motion-reduce:animate-none" />
                    {operationLabel(status.active_operation)}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5">
                    <CalendarClock aria-hidden="true" className="size-3" />
                    {formatDateTime(status.last_success_at)}
                    {status.enabled ? ` · Next backup ${formatDateTime(status.next_due_at)}` : null}
                  </span>
                )
              }
            >
              <Button type="button" size="sm" variant="outline" onClick={onBackup} disabled={locked || !status.enabled}>
                <CloudUpload aria-hidden="true" />
                Back up now
              </Button>
            </SettingsRow>
          </>
        )}
        {error ? (
          <p className="px-4 py-3 text-danger" role="alert">
            {error}
          </p>
        ) : null}
        {message ? (
          <p className="px-4 py-3 text-mute" role="status">
            {message}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center gap-2 px-4 py-3">
          <Button type="button" variant="ghost" size="sm" aria-label="Refresh backup status" onClick={onRefresh} disabled={actionPending}>
            <RefreshCw aria-hidden="true" />
            Refresh
          </Button>
          <span className="flex-1" />
          {connected ? (
            <>
              <Button type="button" variant="outline" size="sm" onClick={onDisconnect} disabled={locked}>
                <Unplug aria-hidden="true" />
                Disconnect
              </Button>
              <Button type="button" variant="ghost" size="sm" className="text-danger hover:bg-danger/10 hover:text-danger" onClick={onDeleteBackups} disabled={locked || backups.length === 0}>
                <Trash2 aria-hidden="true" />
                Delete cloud backups
              </Button>
            </>
          ) : null}
        </div>
      </SettingsGroup>

      {connected ? (
        <SettingsGroup
          title="Backup history"
          danger
          action={
            <span className="font-mono text-[11px] text-mute">
              {listUnavailable && status.restore_points.length > 0 ? `${status.restore_points.length} snapshots known` : `${backups.length} available`}
            </span>
          }
        >
          <p className="px-4 py-3 text-[12.5px] leading-[18px] text-mute">
            Restoring replaces everything in this workspace with the snapshot. A safety backup of your current workspace is made first.
          </p>
          {listUnavailable && backups.length === 0 && status.restore_points.length > 0 ? (
            <SettingsRow
              leading={<AlertTriangle aria-hidden="true" className="size-4 shrink-0 text-mute" />}
              label="Backup history temporarily unavailable"
              hint="Refresh when Google Drive is available again."
            />
          ) : backups.length === 0 ? (
            <SettingsRow
              leading={<DatabaseBackup aria-hidden="true" className="size-4 shrink-0 text-mute" />}
              label="No cloud snapshots yet"
              hint="Create the first backup to make this workspace restorable."
            />
          ) : (
            backups.map((backup) => {
              const counts = formatItemCounts(backup.item_counts);
              return (
                <SettingsRow
                  key={backup.backup_id}
                  label={formatDateTime(backup.completed_at ?? backup.started_at)}
                  hint={
                    <span className="font-mono text-[11.5px]">
                      {[`Schema ${backup.schema_version}`, backup.app_version ? `App ${backup.app_version}` : null, formatBytes(backup.archive_size_bytes), ...(counts.length > 0 ? counts : ["Item counts unavailable"])]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  }
                >
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="border-danger/40 text-danger hover:bg-danger/10 hover:text-danger"
                    onClick={() => onRestore(backup)}
                    disabled={locked || !backup.restore_eligible}
                    title={backup.restore_eligible ? "Preview and restore this snapshot" : "This snapshot cannot be restored by this version"}
                  >
                    <RotateCcw aria-hidden="true" />
                    Restore
                  </Button>
                </SettingsRow>
              );
            })
          )}
        </SettingsGroup>
      ) : null}
    </div>
  );
}

interface DestructiveConfirmationDialogProps {
  kind: "delete" | "disconnect" | null;
  open: boolean;
  isPending: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}

function DestructiveConfirmationDialog({
  kind,
  open,
  isPending,
  onOpenChange,
  onConfirm,
}: DestructiveConfirmationDialogProps) {
  if (!kind) return null;
  const deleting = kind === "delete";
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {deleting ? "Delete all cloud backups?" : "Disconnect Google Drive?"}
          </DialogTitle>
          <DialogDescription>
            {deleting
              ? "This permanently removes every Cognolith snapshot stored in this Google account."
              : "Automatic backups will stop. Existing cloud snapshots remain available until deleted."}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="button" variant="destructive" onClick={onConfirm} disabled={isPending}>
            {isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            {deleting ? "Delete backups" : "Disconnect"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function GoogleDriveBackupSettings() {
  const [status, setStatus] = useState<GoogleDriveBackupStatus | null>(null);
  const [backups, setBackups] = useState<WorkspaceBackup[]>([]);
  const [selectedBackup, setSelectedBackup] = useState<WorkspaceBackup | null>(null);
  const [confirmationKind, setConfirmationKind] = useState<"delete" | "disconnect" | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isActionPending, setIsActionPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const statusRef = useRef<GoogleDriveBackupStatus | null>(null);
  const backupsRef = useRef<WorkspaceBackup[]>([]);

  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  useEffect(() => {
    backupsRef.current = backups;
  }, [backups]);

  const loadBackupData = useCallback(async () => {
    setError(null);
    const result = await loadBackupSettingsData({
      getStatus: getGoogleDriveBackupStatus,
      listBackups: listWorkspaceBackups,
      previousStatus: statusRef.current,
      previousBackups: backupsRef.current,
    });

    if (result.statusError) {
      const fallbackStatus = {
        ...EMPTY_BACKUP_STATUS,
        configured: !isNotConfigured(result.statusError),
      };
      const shown = result.status ?? fallbackStatus;
      setStatus(shown);
      setBackups(result.backups);
      setError(statusErrorMessage(result.statusError, shown));
      setIsLoading(false);
      return;
    }

    setStatus(result.status);
    setBackups(result.backups);
    if (result.listError) {
      setError("Backup status loaded, but restore points could not be refreshed.");
    }
    setIsLoading(false);
  }, []);

  useEffect(() => {
    const driveResult = new URLSearchParams(window.location.search).get("drive");
    if (!driveResult) return;
    const callbackMessages: Record<string, string> = {
      connected: "Google Drive is connected. Daily backups are now enabled.",
      invalid_state: "The Google Drive connection expired. Start the connection again.",
      authorization_failed: "Google Drive could not be connected. Try again.",
      not_configured: "Google Drive backup is not configured for this installation.",
    };
    // Not cancelled on cleanup: the parameter is gone by the effect's second run (React runs it twice in development)
    window.setTimeout(() => setMessage(callbackMessages[driveResult] ?? "Google Drive connection returned."), 0);
    const url = new URL(window.location.href);
    url.searchParams.delete("drive");
    // Without it the settings page would fall back to Profile and unmount this message
    url.searchParams.set("section", "backup");
    window.history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`);
  }, []);

  useEffect(() => {
    const initialLoad = window.setTimeout(() => void loadBackupData(), 0);
    return () => window.clearTimeout(initialLoad);
  }, [loadBackupData]);

  const activeOperation = status?.active_operation ?? null;
  const pollingOperationId = useMemo(
    () =>
      activeOperation && shouldPollBackupOperation(activeOperation.status)
        ? activeOperation.backup_id
        : null,
    [activeOperation]
  );

  useEffect(() => {
    if (!pollingOperationId) return;
    const controller = new AbortController();
    void pollBackupOperation({
      operationId: pollingOperationId,
      getOperation: getBackupOperation,
      signal: controller.signal,
      onProgress: (operation) => {
        setError(null);
        setStatus((current) =>
          current ? { ...current, active_operation: operation } : current
        );
      },
      onTerminal: (operation) => {
        setStatus((current) => applyTerminalBackupOperation(current, operation));
        setMessage(
          operation.status === "completed"
            ? operation.operation_kind === "restore"
              ? "Workspace restore completed."
              : "Workspace backup completed."
            : operation.failure_message ?? "The backup operation failed."
        );
        void loadBackupData();
      },
      onTransientError: () => {
        setError("Operation status is temporarily unavailable. Retrying automatically.");
      },
      onFatalError: (pollError) => {
        setError(safeBackupError(pollError));
      },
    });

    return () => {
      controller.abort();
    };
  }, [loadBackupData, pollingOperationId]);

  const beginConnect = async () => {
    setIsActionPending(true);
    setError(null);
    setMessage(null);
    try {
      const response = await connectGoogleDrive();
      window.location.assign(response.authorization_url);
    } catch (connectError) {
      setError(safeBackupError(connectError));
      setIsActionPending(false);
    }
  };

  const beginBackup = async () => {
    setIsActionPending(true);
    setError(null);
    setMessage(null);
    try {
      const operation = await createWorkspaceBackup();
      setStatus((current) => (current ? { ...current, active_operation: operation } : current));
    } catch (backupError) {
      setError(safeBackupError(backupError));
    } finally {
      setIsActionPending(false);
    }
  };

  const changeSchedule = async (enabled: boolean) => {
    setIsActionPending(true);
    setError(null);
    setMessage(null);
    try {
      await setBackupSchedule(enabled);
      // Resuming moves the next backup a full interval out, so read it back
      await loadBackupData();
    } catch (scheduleError) {
      setError(safeBackupError(scheduleError));
    } finally {
      setIsActionPending(false);
    }
  };

  const beginRestore = async (backup: WorkspaceBackup) => {
    setIsActionPending(true);
    setError(null);
    setMessage(null);
    try {
      const operation = await restoreWorkspaceBackup(backup.backup_id, "RESTORE");
      setStatus((current) => (current ? { ...current, active_operation: operation } : current));
    } catch (restoreError) {
      setError(safeBackupError(restoreError));
      throw restoreError;
    } finally {
      setIsActionPending(false);
    }
  };

  const confirmDestructiveAction = async () => {
    if (!confirmationKind) return;
    setIsActionPending(true);
    setError(null);
    setMessage(null);
    try {
      if (confirmationKind === "delete") {
        const response = await deleteGoogleDriveBackups();
        setMessage(
          response.deleted === 1
            ? "One cloud backup was deleted."
            : `${response.deleted} cloud backups were deleted.`
        );
      } else {
        await disconnectGoogleDrive();
        setMessage("Google Drive was disconnected.");
      }
      setConfirmationKind(null);
      await loadBackupData();
    } catch (actionError) {
      setError(safeBackupError(actionError));
    } finally {
      setIsActionPending(false);
    }
  };

  return (
    <>
      {isLoading || !status ? (
        <div aria-busy="true" aria-label="Loading Google Drive backup settings" className="flex flex-col gap-2">
          <Skeleton className="h-3 w-32" />
          <Skeleton className="h-40 w-full rounded-lg" />
        </div>
      ) : (
        <GoogleDriveBackupSettingsView
          status={status}
          backups={backups}
          actionPending={isActionPending}
          error={error}
          message={message}
          listUnavailable={Boolean(error) && status.connection_status === "connected"}
          onBackup={() => void beginBackup()}
          onScheduleChange={(enabled) => void changeSchedule(enabled)}
          onConnect={() => void beginConnect()}
          onDeleteBackups={() => setConfirmationKind("delete")}
          onDisconnect={() => setConfirmationKind("disconnect")}
          onRefresh={() => {
            setIsLoading(true);
            setMessage(null);
            void loadBackupData();
          }}
          onRestore={setSelectedBackup}
        />
      )}

      <RestoreBackupDialog
        backup={selectedBackup}
        open={Boolean(selectedBackup)}
        onOpenChange={(open) => {
          if (!open) setSelectedBackup(null);
        }}
        onRestore={beginRestore}
      />

      <DestructiveConfirmationDialog
        kind={confirmationKind}
        open={Boolean(confirmationKind)}
        isPending={isActionPending}
        onOpenChange={(open) => {
          if (!open) setConfirmationKind(null);
        }}
        onConfirm={() => void confirmDestructiveAction()}
      />
    </>
  );
}
