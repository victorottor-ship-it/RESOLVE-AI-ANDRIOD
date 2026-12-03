// Self-hosted RESOLVE AI OTA bootstrap.
// Checks on launch, when the app returns to the foreground, and periodically
// while open. The native shell remains installed; only web assets are updated.
const native = Boolean(window.Capacitor?.isNativePlatform?.());

if (native) {
  let checking = false;
  let liveUpdate;

  async function checkForUpdate() {
    if (checking || document.visibilityState === "hidden") return;
    checking = true;

    try {
      if (!liveUpdate) {
        const module = await import("@capawesome/capacitor-live-update");
        liveUpdate = module.LiveUpdate;
        await liveUpdate.ready();
      }

      const response = await fetch(
        "https://resolve-ai-andriod.victorottor.workers.dev/ota/latest",
        {
          cache: "no-store",
          headers: {
            "Accept": "application/json",
            "Cache-Control": "no-cache"
          }
        }
      );

      if (!response.ok) return;

      const manifest = await response.json();
      if (!manifest?.bundleId || !manifest?.url) return;

      const current = await liveUpdate.getCurrentBundle();
      if (current?.bundleId === manifest.bundleId) return;

      const installed = await liveUpdate.getBundles();
      if (!installed.bundleIds.includes(manifest.bundleId)) {
        await liveUpdate.downloadBundle({
          url: manifest.url,
          bundleId: manifest.bundleId
        });
      }

      await liveUpdate.setNextBundle({ bundleId: manifest.bundleId });
      // Apply only after the complete bundle is downloaded.
      await liveUpdate.reload();
    } catch (error) {
      // OTA failures must never prevent the built-in app from opening.
      console.warn("RESOLVE AI automatic update check:", error);
    } finally {
      checking = false;
    }
  }

  // First check immediately at app startup.
  void checkForUpdate();

  // Also check when users return to RESOLVE AI after leaving it in the background.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void checkForUpdate();
  });
  window.addEventListener("pageshow", () => void checkForUpdate());

  // Catch newly published updates while the app remains open.
  window.setInterval(() => void checkForUpdate(), 5 * 60 * 1000);
}
