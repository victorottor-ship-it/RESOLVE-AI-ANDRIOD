// Self-hosted RESOLVE AI OTA bootstrap. Web-only changes update through the native Live Update plugin.
const native = Boolean(window.Capacitor?.isNativePlatform?.());
if (native) {
  (async () => {
    try {
      const { LiveUpdate } = await import("@capawesome/capacitor-live-update");
      await LiveUpdate.ready();
      const response = await fetch("https://resolve-ai-andriod.victorottor.workers.dev/ota/latest", {
        cache: "no-store",
        headers: { "Accept": "application/json" }
      });
      if (!response.ok) return;
      const manifest = await response.json();
      if (!manifest?.bundleId || !manifest?.url) return;
      const current = await LiveUpdate.getCurrentBundle();
      if (current?.bundleId === manifest.bundleId) return;
      const installed = await LiveUpdate.getBundles();
      if (!installed.bundleIds.includes(manifest.bundleId)) {
        await LiveUpdate.downloadBundle({ url: manifest.url, bundleId: manifest.bundleId });
      }
      await LiveUpdate.setNextBundle({ bundleId: manifest.bundleId });
      // Apply at startup, before the user begins a conversation.
      await LiveUpdate.reload();
    } catch (error) {
      // OTA failures must never prevent the built-in app from opening.
      console.warn("RESOLVE AI automatic update check:", error);
    }
  })();
}
