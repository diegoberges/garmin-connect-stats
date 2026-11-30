declare namespace App {
  interface Locals {
    settings: import('./lib/settings').UserSettings;
    flash?: import('./lib/flash').Flash;
    /** Parámetros de la vista: los de la URL o los guardados en la cookie `gcs_vista`. */
    query: URLSearchParams;
  }
}
