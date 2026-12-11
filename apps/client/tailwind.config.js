/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        ink: {
          950: '#0a0f1c',
          900: '#0f172a',
          // ink-850 is the modal dark panel surface (Modal.jsx) — cards use ink-900.
          850: '#131c31',
          800: '#1a2438',
          700: '#243145',
          600: '#334155',
        },
        chart: {
          violet: '#7c3aed',
          sky: '#0ea5e9',
          amber: '#f59e0b',
          red: '#ef4444',
          green: '#22c55e',
          slate: '#64748b',
          pink: '#ec4899',
        },
        brand: {
          50: '#ecfdf5',
          100: '#d1fae5',
          200: '#a7f3d0',
          300: '#6ee7b7',
          400: '#34d399',
          500: '#10b981',
          600: '#059669', // display/large-text use only (3.8:1) — see UX-06
          700: '#047857', // primary actions + links (5.0:1, AA)
          800: '#065f46', // hover state for brand-700
        },
      },
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
        // font-mono: order numbers, SKUs, codes — tabular, never proportional.
        mono: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'Consolas', 'monospace'],
      },
      boxShadow: {
        card: '0 1px 2px rgb(0 0 0 / 0.06), 0 1px 3px rgb(0 0 0 / 0.08)',
        // Named shadows — same values the Modal (shadow-xl) and dropdown
        // panels (shadow-lg) already used inline; no new shadow is invented.
        modal: '0 20px 25px -5px rgb(0 0 0 / 0.1), 0 8px 10px -6px rgb(0 0 0 / 0.1)',
        dropdown: '0 10px 15px -3px rgb(0 0 0 / 0.1), 0 4px 6px -4px rgb(0 0 0 / 0.1)',
      },
    },
  },
  plugins: [],
}
