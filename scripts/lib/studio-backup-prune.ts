// The hourly prune of pre-update database copies (state_backup_prune.py --prune) and the
// modules it needs beyond MAC_SERVICE_UPDATER_FILES and DISK_ROOM_FILES. They ship beside the
// agent files in each runtime's studio-updater folder, where the server runs them from its
// storage sweep (apps/server/src/homeUsage/backupRetention.ts). Kept apart from the agent list
// so installed agents, which do not carry these files, stay valid.
export const BACKUP_PRUNE_FILES = [
  "state_backup_prune.py",
  "release_retention.py",
  "release_check.py",
  "release_policy.py",
  "launcher.py",
] as const;
