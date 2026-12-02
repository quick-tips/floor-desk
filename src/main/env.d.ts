// Values electron-vite builds into the main process from .env (MAIN_VITE_*).
interface ImportMetaEnv {
  /**
   * Read-only GitHub token the installed app checks for and downloads its updates with (updater.ts).
   * Empty: the build does not update itself.
   */
  readonly MAIN_VITE_UPDATE_TOKEN?: string
}
