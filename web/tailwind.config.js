/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        oc: {
          bg: 'rgb(var(--oc-bg) / <alpha-value>)',
          sidebar: 'rgb(var(--oc-sidebar) / <alpha-value>)',
          rail: 'rgb(var(--oc-rail) / <alpha-value>)',
          elevated: 'rgb(var(--oc-elevated) / <alpha-value>)',
          border: 'rgb(var(--oc-border) / <alpha-value>)',
          text: 'rgb(var(--oc-text) / <alpha-value>)',
          muted: 'rgb(var(--oc-muted) / <alpha-value>)',
          accent: 'rgb(var(--oc-accent) / <alpha-value>)',
          'accent-hover': 'rgb(var(--oc-accent-hover) / <alpha-value>)',
          code: 'rgb(var(--oc-code) / <alpha-value>)',
        },
      },
    },
  },
  plugins: [],
};
