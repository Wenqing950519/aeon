// Size limits come from the place where a backup will be used.
const KILOBYTE = 1024;
const MEGABYTE = KILOBYTE * KILOBYTE;

export const formatSize = (bytes, round = Math.round) => (bytes < MEGABYTE
  ? `${Math.max(1, round(bytes / KILOBYTE))} KB`
  : `${round((bytes / MEGABYTE) * 10) / 10} MB`);

export const whyNotBack = (size, largest) => (largest == null || size <= largest
  ? null
  : `這個檔案有 ${formatSize(size, Math.ceil)}，在這裡這類檔案最多能收 ${formatSize(largest)}。`);

// Older backups and records have to be read as a whole.
export const backupFileLimit = (kind, { largest_file: largest, largest_whole: whole }) => (kind === 'lines' ? largest : whole ?? largest);
