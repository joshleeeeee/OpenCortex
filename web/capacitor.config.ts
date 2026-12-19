import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'dev.opencortex.app',
  appName: 'OpenCortex',
  webDir: 'dist',
  server: {
    // Allow HTTP connections to local LAN / Tailscale hosts when running on Android.
    // Prefer Tailscale HTTPS when available; see SECURITY.md.
    androidScheme: 'http',
    cleartext: true,
  },
  plugins: {
    LocalNotifications: {
      smallIcon: 'ic_stat_icon_config_sample',
      iconColor: '#3B82F6',
    },
  },
};

export default config;
