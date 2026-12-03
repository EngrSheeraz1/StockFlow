import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import {
  app,
  dialog,
  shell,
  type BrowserWindow,
  type OpenDialogOptions,
  type SaveDialogOptions
} from 'electron'
import type { BackupDialogs } from './services/backup.service'
import type { PdfDialogs } from './services/document-print'
import type { RecoveryDialogs } from './services/startup-recovery'
import type { InstallerLauncher } from './services/updates/update.service'

/*
 * The Electron side of Settings → Backup & Restore, of recovery mode, of Save as PDF and of Restart & Install: the file
 * dialogs, message boxes, opening the backup folder, relaunching and starting a downloaded installer. Only the main
 * process calls these, with paths it chose itself; nothing here is reachable from the renderer except through the
 * fixed backup, PDF and update calls of the IPC contract.
 */

const BACKUP_FILTERS = [{ name: 'StockFlow backup', extensions: ['db'] }]

/** The Save and Open dialogs of manual backups and restores, modal to the main window. */
export function createBackupDialogs(getWindow: () => BrowserWindow | null): BackupDialogs {
  return {
    async chooseBackupFile(defaultPath) {
      const options: SaveDialogOptions = {
        title: 'Save a StockFlow backup',
        defaultPath,
        buttonLabel: 'Save backup',
        filters: BACKUP_FILTERS
      }
      const window = getWindow()
      const result = window
        ? await dialog.showSaveDialog(window, options)
        : await dialog.showSaveDialog(options)
      return result.canceled || !result.filePath ? null : result.filePath
    },
    async chooseRestoreFile(defaultFolder) {
      const options: OpenDialogOptions = {
        title: 'Choose a StockFlow backup to restore',
        defaultPath: defaultFolder,
        buttonLabel: 'Choose backup',
        filters: BACKUP_FILTERS,
        properties: ['openFile']
      }
      const window = getWindow()
      const result = window
        ? await dialog.showOpenDialog(window, options)
        : await dialog.showOpenDialog(options)
      return result.canceled || result.filePaths.length !== 1 ? null : result.filePaths[0]
    }
  }
}

/**
 * The Save dialog of a PDF (an invoice or a statement), modal to the main window. Windows asks before it replaces an
 * existing file.
 */
export function createPdfDialogs(getWindow: () => BrowserWindow | null): PdfDialogs {
  return {
    async choosePdfFile(defaultPath) {
      const options: SaveDialogOptions = {
        title: 'Save as PDF',
        defaultPath,
        buttonLabel: 'Save PDF',
        filters: [{ name: 'PDF document', extensions: ['pdf'] }]
      }
      const window = getWindow()
      const result = window
        ? await dialog.showSaveDialog(window, options)
        : await dialog.showSaveDialog(options)
      return result.canceled || !result.filePath ? null : result.filePath
    }
  }
}

/** The native dialogs of recovery mode (startup-recovery.ts). There is no window yet, so they have no parent. */
export function createRecoveryDialogs(): RecoveryDialogs {
  return {
    async showMessage(message) {
      const result = await dialog.showMessageBox({
        type: message.type,
        title: message.title,
        message: message.message,
        detail: message.detail,
        buttons: [...message.buttons],
        defaultId: message.defaultId,
        cancelId: message.cancelId,
        noLink: true,
        ...(message.checkboxLabel === undefined
          ? {}
          : { checkboxLabel: message.checkboxLabel, checkboxChecked: false })
      })
      return { response: result.response, checkboxChecked: result.checkboxChecked }
    },
    chooseRestoreFile: createBackupDialogs(() => null).chooseRestoreFile
  }
}

/** Opens a folder the main process chose (the automatic backup folder) in File Explorer. */
export async function openFolderInExplorer(folder: string): Promise<void> {
  const failure = await shell.openPath(folder)
  if (failure !== '') throw new Error(`The folder could not be opened: ${failure}`)
}

/**
 * Restarts StockFlow: a new instance starts once this one has exited. app.exit skips `will-quit`, so no shutdown
 * backup is made; the caller has already closed the database.
 */
export function relaunchApp(): void {
  app.relaunch()
  app.exit(0)
}

/**
 * Starts a downloaded, verified StockFlow installer (Restart & Install). The installed StockFlow has electron-builder's
 * elevation helper, `resources\elevate.exe`: it asks Windows for administrator rights (the UAC prompt) and then
 * starts the installer with its normal, visible wizard. `--updated` tells the installer that it updates the installed
 * StockFlow, so it keeps the install folder; its last page offers to open StockFlow again. It is never run silently.
 * The installer runs in its own process: StockFlow has already closed its database and quits right after.
 */
export function createInstallerLauncher(resourcesPath: string): InstallerLauncher {
  const helper = join(resourcesPath, 'elevate.exe')
  return {
    available: () => existsSync(helper),
    launch(installerPath) {
      const child = spawn(helper, [installerPath, '--updated'], { detached: true, stdio: 'ignore' })
      // A failure to start shows as a missing pid; the error event must still have a listener.
      child.once('error', () => undefined)
      if (child.pid === undefined) throw new Error('the elevation helper could not be started')
      child.unref()
    }
  }
}
